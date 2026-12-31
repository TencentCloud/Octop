"""Portable ``.hmpkg`` packing for non-SQLite memory backends.

``octop-memory``'s portable ``pack()`` is a SQLite-file mechanism: it probes a
``memory.sqlite`` file and re-exports one namespace from it. PostgreSQL memory
has no per-agent file — every agent shares one set of tables isolated by a
``namespace`` column — so ``pack()`` cannot handle it.

This module reuses the backend-agnostic ``export_namespace()`` API to serialize
just the requested namespace, then assembles the same ``.hmpkg`` container
(``manifest.json`` + ``data.jsonl.gz``) that ``adopt()`` and ``doctor()``
already read. Exporting by namespace is what keeps other agents' memory out of
the package; the DSN and credentials are never written to the manifest.
"""

from __future__ import annotations

import logging
import zipfile
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from octop_memory.operations.migration import EXPORT_VERSION
from octop_memory.operations.migration.export import export_namespace
from octop_memory.operations.migration.portable.models import PKG_VERSION, PackSummary

logger = logging.getLogger(__name__)

try:
    from octop_memory._version import __version__ as _HM_VERSION
except ImportError:  # pragma: no cover - source tree without installed metadata
    _HM_VERSION = "unknown"

_TOOL_VERSION = f"octop_memory.portable/{_HM_VERSION}"


def _schema_version(memory: Any) -> int:
    try:
        raw = memory.get_meta("schema_version")
    except Exception:  # noqa: BLE001 - schema_version is informational only
        logger.warning("failed to read memory schema_version", exc_info=True)
        return 0
    try:
        return int(raw) if raw is not None else 0
    except (TypeError, ValueError):
        return 0


def pack_memory_to_hmpkg(
    memory: Any,
    out: Path | str,
    *,
    agent_name: str,
    host_kind: str = "agent",
) -> PackSummary:
    """Export one namespace from ``memory`` into a portable ``.hmpkg`` file.

    ``memory`` is an ``octop_memory.core.Memory`` bound to a single namespace;
    only that namespace's rows are exported. The caller owns ``memory`` and is
    responsible for closing it.
    """
    packed_at = datetime.now(UTC)
    out_path = Path(out).expanduser()
    out_path.parent.mkdir(parents=True, exist_ok=True)

    tmp_jsonl_gz = out_path.with_suffix(".tmp.jsonl.gz")
    try:
        export_summary = export_namespace(memory, tmp_jsonl_gz, gzip_compress=True)

        if export_summary.total_rows == 0:
            raise ValueError(
                f"nothing to migrate: namespace {memory.namespace!r} has no memory data."
            )

        manifest: dict[str, Any] = {
            "pkg_version": PKG_VERSION,
            "export_version": EXPORT_VERSION,
            "source_host_kind": host_kind,
            "source_namespace": memory.namespace,
            "source_db_path": None,
            "agent_name": agent_name,
            "packed_at": packed_at.isoformat(),
            "tool_version": _TOOL_VERSION,
            "schema_version": _schema_version(memory),
            "row_counts": export_summary.counts,
            "total_rows": export_summary.total_rows,
        }

        with zipfile.ZipFile(out_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            import json  # noqa: PLC0415

            zf.writestr("manifest.json", json.dumps(manifest, indent=2, ensure_ascii=False))
            zf.write(tmp_jsonl_gz, "data.jsonl.gz")
    finally:
        tmp_jsonl_gz.unlink(missing_ok=True)

    return PackSummary(
        source_namespace=memory.namespace,
        out_path=str(out_path),
        total_rows=export_summary.total_rows,
        file_size_bytes=out_path.stat().st_size,
        row_counts=export_summary.counts,
        packed_at=packed_at,
        tool_version=_TOOL_VERSION,
        schema_version=_schema_version(memory),
        pkg_version=PKG_VERSION,
    )


def pack_postgres_memory(
    *,
    namespace: str,
    backend_config: dict[str, Any],
    agent_name: str,
    out: Path | str,
) -> PackSummary:
    """Pack a PostgreSQL-backed namespace by opening a scoped ``Memory``."""
    from octop_memory.core import Memory  # noqa: PLC0415

    memory = Memory(namespace=namespace, backend="postgres", backend_config=backend_config)
    try:
        return pack_memory_to_hmpkg(memory, out, agent_name=agent_name)
    finally:
        close = getattr(memory, "close", None)
        if close is not None:
            close()


__all__ = ["pack_memory_to_hmpkg", "pack_postgres_memory"]
