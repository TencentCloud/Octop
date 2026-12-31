"""Octop-specific storage backend probes (docker + row → harness probe)."""

from __future__ import annotations

import contextlib
import json
import logging
import shlex
import shutil
import tempfile
import uuid
from typing import Any

from octop_harness.backends.probe import probe_backend

from octop.infra.backend.adapter import row_to_backend_spec
from octop.infra.backend.docker_spec import (
    DEFAULT_SANDBOX_PREFIX,
    enrich_docker_backend_spec,
)
from octop.infra.db.repos.backends import BackendRow

logger = logging.getLogger(__name__)

_PROBE_CONTENT = "octop-docker-probe"
_PROBE_TEST_ID = "test"


def row_for_probe(
    *,
    kind: str,
    endpoint: str | None = None,
    access_key: str | None = None,
    secret_key: str | None = None,
    bucket: str | None = None,
    region: str | None = None,
    config_json: str | None = None,
    base: BackendRow | None = None,
) -> BackendRow:
    """Build a :class:`BackendRow` for probing from form fields (+ optional stored row)."""
    if base is None:
        return BackendRow(
            id=0,
            name="probe",
            kind=kind,
            endpoint=endpoint,
            access_key=access_key,
            secret_key=secret_key,
            bucket=bucket,
            region=region,
            config_json=config_json,
            note=None,
            enabled=1,
            created_at=0,
            updated_at=0,
        )
    return BackendRow(
        id=base.id,
        name=base.name,
        kind=kind or base.kind,
        endpoint=endpoint if endpoint is not None else base.endpoint,
        access_key=access_key if access_key else base.access_key,
        secret_key=secret_key if secret_key else base.secret_key,
        bucket=bucket if bucket is not None else base.bucket,
        region=region if region is not None else base.region,
        config_json=config_json if config_json is not None else base.config_json,
        note=base.note,
        enabled=base.enabled,
        created_at=base.created_at,
        updated_at=base.updated_at,
    )


async def probe_webdav_backend(row: BackendRow) -> dict[str, Any]:
    """Async connectivity probe for WebDAV (backup remote; not agent-resolvable).

    Does not require the row to be enabled — admins may test before re-enabling.
    """
    from octop.infra.backup.remote.registry import get_provider
    from octop.infra.backup.remote.resolve import provider_kwargs_from_backend
    from octop.infra.errors import OctopError

    try:
        provider = get_provider("webdav", **provider_kwargs_from_backend(row))
        await provider.test()
    except OctopError as exc:
        return {"ok": False, "message": str(exc.message)}
    except Exception as exc:  # noqa: BLE001 — probe must never raise
        return {"ok": False, "message": f"WebDAV probe failed: {exc}"}
    return {"ok": True}


def probe_storage_backend(row: BackendRow) -> dict[str, Any]:
    """Return ``{ok: bool, message?: str, message_key?: str}`` after a probe."""
    kind = (row.kind or "").lower()

    if kind == "docker":
        return _probe_docker(row)

    if kind == "opensandbox":
        return _probe_opensandbox(row)

    if kind == "cubesandbox":
        return _probe_cubesandbox(row)

    if kind == "e2b_compat":
        return _probe_e2b_compat(row)

    if kind == "tos":
        spec = row_to_backend_spec(row)
        if spec is None:
            return {"ok": False, "message": "configuration incomplete"}
        return _probe_tos(spec)

    if kind == "webdav":
        return {
            "ok": False,
            "message": "WebDAV probe requires the async probe_webdav_backend helper",
        }

    spec = row_to_backend_spec(row)
    if spec is None:
        return {"ok": False, "message": "configuration incomplete"}

    if kind == "postgres" and not spec.get("host"):
        return {"ok": False, "message": "host/endpoint not configured"}

    return probe_backend(spec)


def _docker_probe_spec(row: BackendRow) -> dict[str, Any] | None:
    """Build a docker harness spec with probe test ids (``agent_id`` / ``username`` = test)."""
    spec = row_to_backend_spec(row)
    if spec is None:
        return None
    scope = str(spec.get("sandbox_scope") or "agent").strip().lower() or "agent"
    if scope == "user":
        return enrich_docker_backend_spec(
            {**spec, "sandbox_scope": "user"},
            agent_id=_PROBE_TEST_ID,
            username=str(spec.get("username") or _PROBE_TEST_ID),
        )
    if scope == "fixed":
        out = enrich_docker_backend_spec(
            {**spec, "sandbox_scope": "fixed"},
            agent_id=_PROBE_TEST_ID,
        )
        out.setdefault("sandbox_id", str(spec.get("sandbox_id") or _PROBE_TEST_ID))
        return out
    return enrich_docker_backend_spec(
        {**spec, "sandbox_scope": "agent"},
        agent_id=_PROBE_TEST_ID,
    )


def _probe_docker(row: BackendRow) -> dict[str, Any]:
    """Ensure image, then write→read a probe file inside a real container."""
    image: str | None = None
    if row.config_json:
        try:
            cfg = json.loads(row.config_json)
            if isinstance(cfg, dict) and cfg.get("image"):
                image = str(cfg["image"])
        except Exception:
            pass
    if not image and row.bucket:
        image = str(row.bucket)
    if not image:
        return {"ok": False, "message": "docker image not configured"}

    try:
        import importlib  # noqa: PLC0415

        importlib.import_module("docker")
    except ImportError:
        return {
            "ok": False,
            "message": (
                "docker Python package not installed (pip install 'octop-harness[docker]')"
            ),
        }

    spec = _docker_probe_spec(row)
    try:
        from octop_harness.backends.docker_sandbox import connect_docker_client

        client = connect_docker_client(
            base_url=None if spec is None else str(spec.get("base_url") or "") or None,
            tls_cert_path=None if spec is None else str(spec.get("tls_cert_path") or "") or None,
            tls_verify=None if spec is None else spec.get("tls_verify"),
        )
        client.ping()
    except Exception as exc:
        return {"ok": False, "message": f"docker daemon unreachable: {exc}"}

    try:
        from octop_harness.backends import resolve_backend
        from octop_harness.backends.docker_sandbox import ensure_docker_image
    except ImportError:
        return {
            "ok": False,
            "message": ("docker sandbox helpers unavailable (pip install 'octop-harness[docker]')"),
        }

    try:
        pulled = ensure_docker_image(image, client=client)
    except Exception as exc:
        return {"ok": False, "message": str(exc)}

    if spec is None:
        return {"ok": False, "message": "configuration incomplete"}
    spec.setdefault("sandbox_prefix", DEFAULT_SANDBOX_PREFIX)
    # Ephemeral probe container: close() removes it.
    spec["auto_remove"] = True

    workspace = tempfile.mkdtemp(prefix="octop-docker-probe-")
    test_name = f".octop-probe-{uuid.uuid4().hex}.txt"
    test_path = f"/{test_name}"
    backend: Any = None
    try:
        backend = resolve_backend(spec, workspace_dir=workspace)
        write_result = backend.write(test_path, _PROBE_CONTENT)
        if getattr(write_result, "error", None):
            return {"ok": False, "message": f"write failed: {write_result.error}"}
        read_result = backend.read(test_path)
        if getattr(read_result, "error", None):
            return {"ok": False, "message": f"read failed: {read_result.error}"}
        file_data = getattr(read_result, "file_data", None) or {}
        content = file_data.get("content") if isinstance(file_data, dict) else None
        if content != _PROBE_CONTENT:
            return {"ok": False, "message": "read content mismatch"}
        with contextlib.suppress(Exception):
            execute = getattr(backend, "execute", None)
            if callable(execute):
                execute(f"rm -f -- {test_path}")
        return {
            "ok": True,
            "message": (
                f"docker probe ok (image pulled: {image})"
                if pulled
                else f"docker probe ok (image={image})"
            ),
            "message_key": "docker_probe_roundtrip_ok",
        }
    except Exception as exc:
        logger.info("docker storage probe failed: %s", exc)
        return {"ok": False, "message": str(exc)}
    finally:
        if backend is not None:
            destroy = getattr(backend, "destroy", None)
            if callable(destroy):
                with contextlib.suppress(Exception):
                    destroy()
            else:
                close = getattr(backend, "close", None)
                if callable(close):
                    with contextlib.suppress(Exception):
                        close()
        shutil.rmtree(workspace, ignore_errors=True)


def _probe_opensandbox(row: BackendRow) -> dict[str, Any]:
    """Install the SDK if needed, then run harness write→read and destroy the sandbox."""
    from octop.infra.backend.opensandbox_deps import ensure_opensandbox_deps

    try:
        ensure_opensandbox_deps(allow_install=True)
    except RuntimeError as exc:
        return {"ok": False, "message": str(exc)}

    spec = row_to_backend_spec(row)
    if spec is None:
        return {"ok": False, "message": "configuration incomplete"}
    probe_spec = dict(spec)
    probe_spec["lifecycle"] = "ephemeral"
    probe_spec.pop("sandbox_id", None)
    result = probe_backend(probe_spec)
    if result.get("ok"):
        result["message_key"] = "opensandbox_probe_ok"
    return result


def _probe_cubesandbox(row: BackendRow) -> dict[str, Any]:
    """Check the command and file APIs in a disposable sandbox."""
    spec = row_to_backend_spec(row)
    if spec is None:
        return {"ok": False, "message": "CubeSandbox template ID is required"}
    from octop.infra.backend.cube_spec import apply_cube_ssl_cert

    spec = apply_cube_ssl_cert(spec)
    result = _probe_cube_sandbox_with_connection(spec)
    if result.get("ok"):
        result["message_key"] = "cubesandbox_probe_ok"
    return result


def _probe_cube_sandbox_with_connection(spec: dict[str, Any]) -> dict[str, Any]:
    """Probe CubeSandbox with per-backend connection settings.

    The harness disposable probe currently constructs ``CubeSandbox`` from the
    template alone, so Octop passes API URL and key from the named backend.
    """
    template = str(spec.get("template") or "").strip()
    if not template:
        return {"ok": False, "message": "CubeSandbox template ID is required"}
    sandbox: Any = None
    try:
        from octop_harness.backends.cube_sandbox import CubeSandbox

        kwargs: dict[str, Any] = {
            "template": template,
            "timeout": 120,
            "command_timeout": 15,
        }
        api_url = str(spec.get("api_url") or "").strip()
        api_key = str(spec.get("api_key") or "").strip()
        if api_url:
            kwargs["api_url"] = api_url
        if api_key:
            kwargs["api_key"] = api_key
        sandbox = CubeSandbox(**kwargs)
        raw_ws = getattr(sandbox, "sandbox_workspace_dir", None)
        workspace_root = (
            raw_ws.strip().rstrip("/")
            if isinstance(raw_ws, str) and raw_ws.strip()
            else "/workspace"
        )
        probe_path = f"{workspace_root}/.octop-cube-probe-{uuid.uuid4().hex}.txt"
        content = b"octop-cube-probe"
        uploaded = sandbox.upload_files([(probe_path, content)])[0]
        if getattr(uploaded, "error", None):
            return {"ok": False, "message": f"CubeSandbox upload failed: {uploaded.error}"}
        exec_result = sandbox.execute(f"test -s {shlex.quote(probe_path)}")
        if getattr(exec_result, "exit_code", 1):
            return {"ok": False, "message": "CubeSandbox command probe failed"}
        downloaded = sandbox.download_files([probe_path])[0]
        if getattr(downloaded, "error", None) or getattr(downloaded, "content", None) != content:
            return {"ok": False, "message": "CubeSandbox read-back failed"}
        return {"ok": True}
    except Exception as exc:
        logger.info("CubeSandbox probe failed: %s", exc)
        return {"ok": False, "message": str(exc)}
    finally:
        if sandbox is not None:
            try:
                sandbox.destroy()
            except Exception:
                logger.warning("Could not destroy CubeSandbox probe sandbox", exc_info=True)
            close = getattr(sandbox, "close", None)
            if callable(close):
                with contextlib.suppress(Exception):
                    close()


def _probe_e2b_compat(row: BackendRow) -> dict[str, Any]:
    """Verify command and file APIs in a disposable E2B-compatible sandbox."""
    spec = row_to_backend_spec(row)
    if spec is None:
        return {"ok": False, "message": "configuration incomplete"}
    result = probe_backend(spec)
    if result.get("ok"):
        result["message_key"] = "e2b_compat_probe_ok"
    return result


def _probe_tos(spec: dict[str, Any]) -> dict[str, Any]:
    """Write, read, and delete one object. TOS is not a harness builtin."""
    from octop.infra.backend.tos_backend import tos_backend_from_spec

    try:
        backend = tos_backend_from_spec(spec)
    except (ImportError, ValueError) as exc:
        return {"ok": False, "message": str(exc)}

    test_path = f"/.octop-probe-{uuid.uuid4().hex}.txt"
    try:
        write_result = backend.write(test_path, _PROBE_CONTENT)
        if getattr(write_result, "error", None):
            return {"ok": False, "message": f"write failed: {write_result.error}"}
        read_result = backend.read(test_path)
        if getattr(read_result, "error", None):
            return {"ok": False, "message": f"read failed: {read_result.error}"}
        file_data = getattr(read_result, "file_data", None) or {}
        content = file_data.get("content") if isinstance(file_data, dict) else None
        if content != _PROBE_CONTENT:
            return {"ok": False, "message": "read content mismatch"}
        backend.delete_object(test_path)
        return {"ok": True, "message_key": "tos_probe_ok"}
    except Exception as exc:
        logger.info("tos storage probe failed: %s", exc)
        return {"ok": False, "message": str(exc)}
    finally:
        close = getattr(backend, "close", None)
        if callable(close):
            with contextlib.suppress(Exception):
                close()
