"""Cross-host memory migration service REST endpoint (requirements 1, 2, 3, 5, 8).

Mounted routes:
  GET  /api/memory/portable/sources
  POST /api/agents/{agent_id}/memory/portable/pack
  POST /api/agents/{agent_id}/memory/portable/adopt
  POST /api/agents/{agent_id}/memory/portable/doctor
"""

from __future__ import annotations

import asyncio
import json
import logging
import tempfile
import zipfile
from contextlib import closing
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Literal

from fastapi import APIRouter, Depends, File, Form, Query, UploadFile
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel, Field

from octop.api.common.agent import require_agent_owner_row
from octop.api.common.agent_workspace import resolve_agent_workspace_dir
from octop.api.common.content_disposition import content_disposition
from octop.api.common.memory_client import memory_db_path_for_cfg, memory_namespace
from octop.api.deps import current_user, get_server, require_permission
from octop.infra.agents.memory.backend import open_memory_kwargs
from octop.infra.errors import ErrorCode, OctopError

logger = logging.getLogger(__name__)

router = APIRouter(dependencies=[Depends(require_permission("memory"))])


def _agent_config_dict(server: Any, agent_id: str) -> dict[str, Any]:
    import json  # noqa: PLC0415

    row = server.services.agent_repo.get(agent_id)
    if row is None or not row.config_json:
        return {}
    try:
        parsed = json.loads(row.config_json)
    except json.JSONDecodeError:
        return {}
    return parsed if isinstance(parsed, dict) else {}


def _refuse_postgres_portable(server: Any, agent_id: str) -> None:
    """Portable pack/adopt is a SQLite-file mechanism; PostgreSQL memory has a
    different migration model.

    SQLite: one file per agent — pack/adopt moves that file's contents between
    hosts (Octop / OpenClaw / hermes).

    PostgreSQL: all agents share fixed tables in the ``octop_memory`` schema,
    isolated by a ``namespace`` column. There is no per-agent file to pack, and
    ``pg_dump`` of the schema must NOT be suggested as a substitute — it would
    export every agent's memory, not just this one. The supported way to give
    another host (e.g. OpenClaw) access is to point it at the same DSN and
    namespace, where the memory is simply shared rather than migrated.
    """
    workspace = resolve_agent_workspace_dir(server, agent_id)
    _ns, backend, _cfg = open_memory_kwargs(
        agent_id=agent_id,
        cfg=_agent_config_dict(server, agent_id),
        octop_config=server.services.config,
        workspace_dir=workspace,
    )
    if backend == "postgres":
        raise OctopError(
            ErrorCode.WORKSPACE_OP_UNSUPPORTED,
            "portable memory adopt/doctor only supports sqlite memory backends; "
            "this agent's memory lives in shared PostgreSQL tables (isolated by "
            "namespace), so there is no per-agent file to adopt into or inspect.",
            status=501,
        )


# ---------------------------------------------------------------------------
# Request / response models
# ---------------------------------------------------------------------------


class _AdoptRequest(BaseModel):
    target_host: str = Field(description="目标宿主：agent / openclaw / hermes，可带 namespace")
    target_namespace: str | None = Field(default=None, description="目标 namespace（可选）")
    on_conflict: str = Field(default="skip", description="冲突策略：skip / replace / raise")
    host_rewrite: str = Field(default="keep", description="host 重写策略：keep / target")
    dry_run: bool = Field(default=False, description="仅预检，不实际写入")


# ---------------------------------------------------------------------------
# GET /api/memory/portable/sources
# ---------------------------------------------------------------------------


@router.get("/memory/portable/sources")
async def list_portable_sources(
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> JSONResponse:
    """List all migratable memory stores on this host."""
    try:
        from octop_memory.operations.migration.portable import list_sources

        sources = list_sources()
        return JSONResponse(content={"sources": [s.to_dict() for s in sources]})
    except ImportError:
        raise OctopError(
            ErrorCode.INTERNAL_ERROR, "octop-memory 未安装，无法使用记忆迁移功能"
        ) from None
    except Exception as exc:
        logger.exception("list_portable_sources failed")
        raise OctopError(ErrorCode.INTERNAL_ERROR, str(exc)) from exc


# ---------------------------------------------------------------------------
# POST /api/agents/{agent_id}/memory/portable/pack
# ---------------------------------------------------------------------------


def _pack_postgres_memory(
    *,
    agent_id: str,
    namespace: str,
    backend_config: dict[str, Any] | None,
    out_path: Path,
) -> int:
    """Export one PostgreSQL memory namespace into a portable v1 ``.hmpkg`` archive."""
    from octop_memory.core import Memory
    from octop_memory.operations.migration import EXPORT_VERSION
    from octop_memory.operations.migration import portable as portable_mod
    from octop_memory.operations.migration.export import export_namespace
    from octop_memory.operations.migration.portable.models import PKG_VERSION

    try:
        from octop_memory._version import __version__ as hm_version
    except ImportError:
        hm_version = "unknown"

    with closing(
        Memory(namespace=namespace, backend="postgres", backend_config=backend_config)
    ) as memory:
        pack_memory = getattr(portable_mod, "pack_memory", None)
        if callable(pack_memory):
            summary = pack_memory(
                memory,
                out=out_path,
                host_kind="agent",
                agent_name=agent_id,
                source_label="",
            )
            return int(summary.total_rows)

        packed_at = datetime.now(UTC)
        with tempfile.TemporaryDirectory(prefix="octop-pg-pack-") as tmp_dir:
            tmp_jsonl_gz = Path(tmp_dir) / "data.jsonl.gz"
            export_summary = export_namespace(memory, tmp_jsonl_gz, gzip_compress=True)
            if export_summary.total_rows == 0:
                raise ValueError(f"nothing to migrate: namespace {namespace!r} has no data.")
            manifest: dict[str, Any] = {
                "pkg_version": PKG_VERSION,
                "export_version": EXPORT_VERSION,
                "source_host_kind": "agent",
                "source_namespace": namespace,
                "source_db_path": "",
                "agent_name": agent_id,
                "packed_at": packed_at.isoformat(),
                "tool_version": f"octop_memory.portable/{hm_version}",
                "schema_version": 0,
                "row_counts": export_summary.counts,
                "total_rows": export_summary.total_rows,
            }
            with zipfile.ZipFile(out_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
                zf.writestr("manifest.json", json.dumps(manifest, indent=2, ensure_ascii=False))
                zf.write(tmp_jsonl_gz, "data.jsonl.gz")
            return int(export_summary.total_rows)


def _pack_agent_memory_file(
    *,
    agent_id: str,
    namespace: str,
    backend: str,
    backend_config: dict[str, Any] | None,
    workspace: Path,
    cfg: dict[str, Any],
    out_path: Path,
) -> int:
    if backend == "postgres":
        return _pack_postgres_memory(
            agent_id=agent_id,
            namespace=namespace,
            backend_config=backend_config,
            out_path=out_path,
        )

    from octop_memory.operations.migration.portable import pack
    from octop_memory.operations.migration.portable.models import SourceInfo
    from octop_memory.operations.migration.portable.sources import _probe_db

    db_path = memory_db_path_for_cfg(workspace, cfg)
    ns = memory_namespace(agent_id)
    sources = _probe_db(db_path, "agent")
    src = next((s for s in sources if s.namespace == ns), None)
    if src is None:
        src = SourceInfo(
            host_kind="agent",
            db_path=str(db_path),
            namespace=ns,
            agent_name=agent_id,
        )
    summary = pack(src, out=out_path)
    return int(summary.total_rows)


@router.post("/agents/{agent_id}/memory/portable/pack")
async def pack_agent_memory(
    agent_id: str,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
    as_user: int | None = Query(default=None),
) -> StreamingResponse:
    """Package the agent's memory into a .hmpkg file and serve it as a download attachment."""
    require_agent_owner_row(agent_id, user=user, as_user=as_user, server=server)
    tmp_path: Path | None = None

    try:
        workspace = resolve_agent_workspace_dir(server, agent_id)
        cfg = _agent_config_dict(server, agent_id)
        ns, backend, backend_cfg = open_memory_kwargs(
            agent_id=agent_id,
            cfg=cfg,
            octop_config=server.services.config,
            workspace_dir=workspace,
        )

        with tempfile.NamedTemporaryFile(suffix=".hmpkg", delete=False) as tmp:
            tmp.flush()
            tmp_path = Path(tmp.name)

        total_rows = await asyncio.to_thread(
            _pack_agent_memory_file,
            agent_id=agent_id,
            namespace=ns,
            backend=backend,
            backend_config=backend_cfg,
            workspace=workspace,
            cfg=cfg,
            out_path=tmp_path,
        )

        ts = datetime.now(UTC).strftime("%Y%m%d-%H%M")
        filename = f"{agent_id}-{ts}.hmpkg"
        archive_path = tmp_path

        def _iter_file() -> Any:
            try:
                with open(archive_path, "rb") as f:
                    while chunk := f.read(65536):
                        yield chunk
            finally:
                archive_path.unlink(missing_ok=True)

        return StreamingResponse(
            _iter_file(),
            media_type="application/octet-stream",
            headers={
                "Content-Disposition": content_disposition(filename),
                "X-Pack-Summary": str(total_rows),
            },
        )

    except ImportError:
        if tmp_path is not None:
            tmp_path.unlink(missing_ok=True)
        raise OctopError(ErrorCode.INTERNAL_ERROR, "octop-memory 未安装") from None
    except ValueError as exc:
        if tmp_path is not None:
            tmp_path.unlink(missing_ok=True)
        raise OctopError(ErrorCode.INTERNAL_ERROR, str(exc), status=400) from exc
    except Exception as exc:
        if tmp_path is not None:
            tmp_path.unlink(missing_ok=True)
        logger.exception("pack_agent_memory failed for agent_id=%s", agent_id)
        raise OctopError(ErrorCode.INTERNAL_ERROR, str(exc)) from exc


# ---------------------------------------------------------------------------
# POST /api/agents/{agent_id}/memory/portable/adopt
# ---------------------------------------------------------------------------


@router.post("/agents/{agent_id}/memory/portable/adopt")
async def adopt_agent_memory(
    agent_id: str,
    pkg_file: UploadFile = File(..., description=".hmpkg 文件"),
    target_host: str = Form(default="agent", description="目标宿主"),
    target_namespace: str | None = Form(default=None),
    on_conflict: Literal["skip", "replace", "raise"] = Form(default="skip"),
    host_rewrite: Literal["keep", "target"] = Form(default="keep"),
    dry_run: bool = Form(default=False),
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
    as_user: int | None = Query(default=None),
) -> JSONResponse:
    """Upload a .hmpkg file and import it into the target host."""
    require_agent_owner_row(agent_id, user=user, as_user=as_user, server=server)
    _refuse_postgres_portable(server, agent_id)

    try:
        from octop_memory.operations.migration.portable import adopt

        # Write the uploaded file to a temp file
        with tempfile.NamedTemporaryFile(suffix=".hmpkg", delete=False) as tmp:
            content = await pkg_file.read()
            tmp.write(content)
            tmp.flush()
            tmp_path = Path(tmp.name)

        try:
            summary = adopt(
                tmp_path,
                target_host,
                target_namespace=target_namespace,
                on_conflict=on_conflict,
                host_rewrite=host_rewrite,
                dry_run=dry_run,
            )
        finally:
            tmp_path.unlink(missing_ok=True)

        return JSONResponse(content=summary.to_dict())

    except ImportError:
        raise OctopError(ErrorCode.INTERNAL_ERROR, "octop-memory 未安装") from None
    except ValueError as exc:
        raise OctopError(ErrorCode.INTERNAL_ERROR, str(exc), status=400) from exc
    except Exception as exc:
        logger.exception("adopt_agent_memory failed for agent_id=%s", agent_id)
        raise OctopError(ErrorCode.INTERNAL_ERROR, str(exc)) from exc


# ---------------------------------------------------------------------------
# POST /api/agents/{agent_id}/memory/portable/doctor
# ---------------------------------------------------------------------------


@router.post("/agents/{agent_id}/memory/portable/doctor")
async def doctor_agent_memory(
    agent_id: str,
    host_spec: str = Form(default="agent", description="目标宿主，格式：host 或 host:namespace"),
    compare_pkg: UploadFile | None = File(default=None, description="可选的 .hmpkg 文件用于比对"),
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
    as_user: int | None = Query(default=None),
) -> JSONResponse:
    """Run a health check against the target db."""
    require_agent_owner_row(agent_id, user=user, as_user=as_user, server=server)
    _refuse_postgres_portable(server, agent_id)

    try:
        from octop_memory.operations.migration.portable import doctor

        # Resolve the agent's db path
        workspace = resolve_agent_workspace_dir(server, agent_id)
        db_path = memory_db_path_for_cfg(workspace, _agent_config_dict(server, agent_id))

        # Handle the optional comparison package
        compare_path: Path | None = None
        tmp_compare: Path | None = None
        if compare_pkg is not None:
            with tempfile.NamedTemporaryFile(suffix=".hmpkg", delete=False) as tmp:
                content = await compare_pkg.read()
                tmp.write(content)
                tmp.flush()
                tmp_compare = Path(tmp.name)
            compare_path = tmp_compare

        try:
            report = doctor(
                host_spec,
                db_path=str(db_path),
                compare_with=compare_path,
            )
        finally:
            if tmp_compare:
                tmp_compare.unlink(missing_ok=True)

        return JSONResponse(content=report.to_dict())

    except ImportError:
        raise OctopError(ErrorCode.INTERNAL_ERROR, "octop-memory 未安装") from None
    except Exception as exc:
        logger.exception("doctor_agent_memory failed for agent_id=%s", agent_id)
        raise OctopError(ErrorCode.INTERNAL_ERROR, str(exc)) from exc


__all__ = ["router"]
