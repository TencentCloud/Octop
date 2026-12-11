"""Verify attachment workspace-path behaviour for LLM filesystem tools.

Documents the gap between inbound attachment storage (BackendWorkspace) and
deepagents filesystem tools under Octop's default backend (root_dir='/').
"""

from __future__ import annotations

import base64
import os
import re
import tempfile
from pathlib import Path

import pytest
from deepagents.backends.local_shell import LocalShellBackend
from deepagents.backends.utils import validate_path
from octop_gateway.models import ImageContent, InboundMessage
from octop_harness.backends import DEFAULT_BACKEND_SPEC, resolve_backend
from octop_harness.backends.workspace import BackendWorkspace

from octop.api.common.attachments import save_attachment
from octop.infra.agents.middleware.binary_read_guard import read_file_block_reason
from octop.infra.backend.resolver import default_agent_backend_spec
from octop.infra.gateway.media.attachment_hints import format_attachment_path_hint
from octop.infra.gateway.media.inbound_store import resolve_inbound_attachment_path, write_inbound
from octop.infra.gateway.media.ingress import AgentBackedMediaBackend
from octop.infra.gateway.process.harness_request import build_content_from_message
from octop.infra.gateway.threads import ThreadRegistry
from octop.infra.gateway.ws import WS_CHANNEL_ID


def _octop_default_agent_workspace(ws_dir: str) -> BackendWorkspace:
    """Mirror production default backend for BackendWorkspace I/O."""
    ws_path = Path(ws_dir)
    backend = resolve_backend(default_agent_backend_spec(ws_path), workspace_dir=ws_dir)
    return BackendWorkspace(backend, ws_dir)


def _storage_only_workspace(ws_dir: str) -> BackendWorkspace:
    """Existing attachment unit tests: local backend without virtual path semantics."""
    backend = LocalShellBackend(root_dir=ws_dir, virtual_mode=False)
    return BackendWorkspace(backend, ws_dir)


@pytest.mark.asyncio
async def test_upload_stores_timestamped_path_keeps_display_filename() -> None:
    with tempfile.TemporaryDirectory() as ws_dir:
        workspace = _storage_only_workspace(ws_dir)
        stored = await save_attachment(
            workspace,
            owner_id=1,
            filename="我的报告.pdf",
            media_type="application/pdf",
            data=b"%PDF-1.4",
        )
        assert stored.data_path.startswith("inbound/")
        assert re.search(r"/\d{10,}_我的报告\.pdf$", stored.data_path)
        assert stored.filename == "我的报告.pdf"


@pytest.mark.asyncio
async def test_hint_uses_agent_facing_absolute_path() -> None:
    with tempfile.TemporaryDirectory() as ws_dir:
        workspace = _storage_only_workspace(ws_dir)
        stored = await write_inbound(
            workspace,
            b"%PDF-1.4",
            filename="report.pdf",
            media_type="application/pdf",
        )
        resolved = resolve_inbound_attachment_path(workspace, stored.path)
        hint = format_attachment_path_hint(
            filename="report.pdf",
            path=resolved,
            media_type="application/pdf",
        )
        assert f"Workspace path: {resolved}" in hint
        # Agent-facing absolute under the workspace (no rewrite through root_dir).
        assert resolved.replace("\\", "/").endswith(f"/{stored.path}")
        # Canonicalize ws_dir: tempfile may yield an 8.3 short path on Windows
        # while the resolved attachment path uses the long form.
        ws_root = str(Path(ws_dir).resolve()).replace("\\", "/")
        assert resolved.replace("\\", "/").startswith(ws_root)


def test_hint_uses_remote_virtual_root_for_cloud_backend(monkeypatch: pytest.MonkeyPatch) -> None:
    """Postgres/S3 store the file under /.octop/workspaces/<id>, not the host dir."""
    monkeypatch.setattr(
        "octop_harness.backends.workspace.is_cloud_storage_backend",
        lambda _backend: True,
    )
    with tempfile.TemporaryDirectory() as root_dir:
        host_ws = Path(root_dir) / "C10WX7"
        host_ws.mkdir()
        backend = LocalShellBackend(root_dir=str(host_ws), virtual_mode=False)
        workspace = BackendWorkspace(backend, host_ws)
        rel = "inbound/1793068857_page.html"
        resolved = resolve_inbound_attachment_path(workspace, rel)
        assert resolved == f"/.octop/workspaces/C10WX7/{rel}"
        host_hint = resolve_inbound_attachment_path(workspace, f"{host_ws.as_posix()}/{rel}")
        assert host_hint == resolved
        assert not resolved.startswith(str(host_ws))


@pytest.mark.asyncio
async def test_hint_remaps_scoped_root_to_agent_facing() -> None:
    with tempfile.TemporaryDirectory() as root_dir:
        host_ws = Path(root_dir) / ".octop" / "workspaces" / "ABC123"
        host_ws.mkdir(parents=True)
        backend = LocalShellBackend(root_dir=root_dir, virtual_mode=True)
        workspace = BackendWorkspace(backend, host_ws)
        stored = await write_inbound(
            workspace,
            b"%PDF-1.4",
            filename="report.pdf",
            media_type="application/pdf",
        )
        resolved = resolve_inbound_attachment_path(workspace, stored.path)
        assert resolved == f"/.octop/workspaces/ABC123/{stored.path}"
        assert not resolved.startswith(root_dir)


@pytest.mark.asyncio
@pytest.mark.skipif(os.name != "posix", reason="Documents POSIX default root_dir=/ behavior")
async def test_octop_default_backend_tool_path_misses_uploaded_file() -> None:
    """Production: file on disk under workspace, but ls/read_file use host /inbound/…"""
    with tempfile.TemporaryDirectory() as ws_dir:
        workspace = _octop_default_agent_workspace(ws_dir)
        stored = await write_inbound(
            workspace,
            b"%PDF-1.4",
            filename="report.pdf",
            media_type="application/pdf",
        )
        disk_path = os.path.join(ws_dir, stored.path)
        assert os.path.isfile(disk_path), "BackendWorkspace should persist under agent workspace"

        tool_path = validate_path(stored.path)
        assert tool_path == f"/{stored.path}"

        backend = workspace.backend
        ls_result = backend.ls(tool_path)
        assert ls_result.entries in (None, [])

        read_result = backend.read(tool_path, offset=0, limit=100)
        assert read_result.error is not None or read_result.file_data is None

        # Octop ingress layer can still read the same attachment
        data = await workspace.adownload_bytes(stored.path)
        assert data == b"%PDF-1.4"


@pytest.mark.asyncio
async def test_workspace_scoped_backend_tool_path_hits_uploaded_file() -> None:
    """Windows default (and any scoped ``root_dir``) maps ``/inbound/…`` onto the workspace."""
    with tempfile.TemporaryDirectory() as ws_dir:
        ws_path = Path(ws_dir).resolve()
        backend = resolve_backend(
            {
                "type": "local_shell",
                "root_dir": str(ws_path),
                "virtual_mode": True,
            },
            workspace_dir=ws_path,
        )
        workspace = BackendWorkspace(backend, ws_path)
        stored = await write_inbound(
            workspace,
            b"%PDF-1.4",
            filename="report.pdf",
            media_type="application/pdf",
        )
        disk_path = ws_path / stored.path
        assert disk_path.is_file()

        tool_path = validate_path(stored.path)
        assert tool_path == f"/{stored.path}"
        read_result = backend.read(tool_path, offset=0, limit=100)
        assert read_result.error is None
        assert read_result.file_data is not None


@pytest.mark.asyncio
async def test_ai_guessing_original_filename_fails_on_disk() -> None:
    with tempfile.TemporaryDirectory() as ws_dir:
        workspace = _storage_only_workspace(ws_dir)
        await write_inbound(
            workspace,
            b"%PDF-1.4",
            filename="report.pdf",
            media_type="application/pdf",
        )
        assert not os.path.isfile(os.path.join(ws_dir, "inbound", "report.pdf"))


def test_read_file_allows_pdf_inbound_with_correct_path() -> None:
    # deepagents returns PDFs as base64 file blocks, so an inbound PDF with a
    # resolvable path stays readable instead of being pushed to a shell skill.
    assert read_file_block_reason("inbound/1783510288_report.pdf") is None


@pytest.mark.asyncio
@pytest.mark.skipif(os.name != "posix", reason="Documents POSIX default root_dir=/ behavior")
async def test_default_backend_execute_cwd_is_host_root_not_workspace() -> None:
    with tempfile.TemporaryDirectory() as ws_dir:
        workspace = BackendWorkspace(
            resolve_backend(DEFAULT_BACKEND_SPEC, workspace_dir=ws_dir), ws_dir
        )
        assert str(workspace.backend.cwd) == "/"


@pytest.mark.asyncio
async def test_image_materialize_keeps_workspace_path_for_history() -> None:
    with tempfile.TemporaryDirectory() as ws_dir:
        workspace = _storage_only_workspace(ws_dir)
        stored = await write_inbound(
            workspace,
            b"png-bytes",
            filename="chart.png",
            media_type="image/png",
        )
        backend = AgentBackedMediaBackend(workspace)
        msg = InboundMessage(
            channel_id=WS_CHANNEL_ID,
            channel_type=ThreadRegistry.CHANNEL_DASHBOARD,
            content=[
                ImageContent(
                    local_path=stored.path,
                    mime_type="image/png",
                    alt_text="chart.png",
                )
            ],
        )
        content = await build_content_from_message(msg, media_backend=backend)
        assert isinstance(content, list)
        img = next(b for b in content if b.get("type") == "image_url")
        assert img["workspace_path"] == stored.path
        assert img["image_url"]["url"] == f"workspace://{stored.path}"
        from octop.infra.gateway.media.attachment_hints import expand_workspace_image_ref

        expanded = await expand_workspace_image_ref(img, workspace=workspace)
        url = expanded["image_url"]["url"]
        assert base64.b64decode(url.split(",", 1)[1]) == b"png-bytes"


@pytest.mark.parametrize("sandbox_dir", ["/workspace", "/data/ws"])
def test_hint_uses_sandbox_workspace_dir_for_cubesandbox(sandbox_dir: str) -> None:
    from octop_harness.backends import MountedCompositeBackend

    with tempfile.TemporaryDirectory() as root_dir:
        host_ws = Path(root_dir) / "C10WX7"
        host_ws.mkdir()

        class _SandboxStub:
            sandbox_fs = True
            virtual_mode = True
            sandbox_workspace_dir = sandbox_dir

        rel = "inbound/1783510288_report.pdf"
        direct_ws = BackendWorkspace(_SandboxStub(), host_ws)  # type: ignore[arg-type]
        assert resolve_inbound_attachment_path(direct_ws, rel) == f"{sandbox_dir}/{rel}"
        assert (
            resolve_inbound_attachment_path(direct_ws, f"{host_ws.as_posix()}/{rel}")
            == f"{sandbox_dir}/{rel}"
        )

        composite_ws = BackendWorkspace(
            MountedCompositeBackend(default=_SandboxStub(), routes={}),  # type: ignore[arg-type]
            host_ws,
        )
        assert resolve_inbound_attachment_path(composite_ws, rel) == f"{sandbox_dir}/{rel}"
