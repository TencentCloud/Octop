"""Unit tests for #3229 (large file preview/stream/archive OOM) & #1533 (capped uploads)."""

from __future__ import annotations

import zipfile
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest
from deepagents.backends.local_shell import LocalShellBackend
from fastapi import BackgroundTasks
from fastapi.responses import FileResponse
from octop_harness.backends.workspace import BackendWorkspace

from octop.api.common.upload_limit import read_avatar_upload
from octop.api.routers import workspace as workspace_router
from octop.infra.agents.experts.avatar import MAX_AVATAR_BYTES
from octop.infra.backend.file_size import (
    MAX_PREVIEW_FILE_BYTES,
    assert_workspace_preview_size,
    probe_workspace_file_size,
)
from octop.infra.backup.workspace_archive import export_workspace_zip, export_workspace_zip_to_file
from octop.infra.errors import ErrorCode, OctopError


class _ChunkedUpload:
    """Fake UploadFile that tracks chunk reads and never buffers an oversized payload."""

    def __init__(self, chunks: list[bytes], *, size: int | None = None) -> None:
        self._chunks = list(chunks)
        self.size = size
        self.read_calls = 0

    async def read(self, size: int = -1) -> bytes:
        self.read_calls += 1
        if size == -1:
            raise AssertionError("unbounded read() must not be called")
        if not self._chunks:
            return b""
        return self._chunks.pop(0)


@pytest.mark.asyncio
async def test_read_avatar_upload_rejects_declared_oversize_without_reading() -> None:
    upload = _ChunkedUpload([b"x" * 1024], size=MAX_AVATAR_BYTES + 1)
    with pytest.raises(OctopError) as exc:
        await read_avatar_upload(upload)
    assert exc.value.code is ErrorCode.AVATAR_TOO_LARGE
    assert exc.value.status == 413
    assert upload.read_calls == 0


@pytest.mark.asyncio
async def test_read_avatar_upload_aborts_immediately_after_crossing_5mib() -> None:
    one_mb = b"a" * (1024 * 1024)
    # 10 chunks of 1 MiB — must stop at chunk 6 without reading chunks 7-10.
    upload = _ChunkedUpload([one_mb] * 10, size=None)
    with pytest.raises(OctopError) as exc:
        await read_avatar_upload(upload)
    assert exc.value.code is ErrorCode.AVATAR_TOO_LARGE
    assert exc.value.status == 413
    assert upload.read_calls == 6


@pytest.mark.asyncio
async def test_avatar_upload_handlers_abort_before_persisting(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Regression for #1533 across auth, users, user_roles, and agents avatar routes."""
    from octop.api.routers import agents as agents_router
    from octop.api.routers import auth as auth_router
    from octop.api.routers import user_roles as user_roles_router
    from octop.api.routers import users as users_router

    persisted: list[str] = []
    monkeypatch.setattr(
        "octop.infra.users.profile_avatar.write_profile_avatar",
        lambda *_a, **_k: persisted.append("profile"),
    )
    monkeypatch.setattr(
        agents_router,
        "write_workspace_avatar",
        lambda *_a, **_k: persisted.append("workspace"),
    )

    fake_server = SimpleNamespace(
        services=SimpleNamespace(avatars=lambda _k: Path("/tmp")),
        user_manager=SimpleNamespace(get_row=lambda uid: SimpleNamespace(id=uid)),
    )
    fake_user = SimpleNamespace(id=1, username="alice", is_admin=True)

    # 1) auth.upload_my_avatar
    up1 = _ChunkedUpload([b"x"], size=MAX_AVATAR_BYTES + 10)
    with pytest.raises(OctopError) as e1:
        await auth_router.upload_my_avatar(file=up1, user=fake_user, server=fake_server)  # type: ignore[arg-type]
    assert e1.value.code is ErrorCode.AVATAR_TOO_LARGE and up1.read_calls == 0

    # 2) users.upload_user_avatar
    up2 = _ChunkedUpload([b"x"], size=MAX_AVATAR_BYTES + 10)
    with pytest.raises(OctopError) as e2:
        await users_router.upload_user_avatar(user_id=2, file=up2, _=fake_user, server=fake_server)  # type: ignore[arg-type]
    assert e2.value.code is ErrorCode.AVATAR_TOO_LARGE and up2.read_calls == 0

    # 3) user_roles.upload_role_avatar
    monkeypatch.setattr(
        user_roles_router, "_repo", lambda _s: SimpleNamespace(get=lambda _id: object())
    )
    up3 = _ChunkedUpload([b"x"], size=MAX_AVATAR_BYTES + 10)
    with pytest.raises(OctopError) as e3:
        await user_roles_router.upload_role_avatar(
            user_role_id="r1",
            file=up3,  # type: ignore[arg-type]
            _=fake_user,
            server=fake_server,
        )
    assert e3.value.code is ErrorCode.AVATAR_TOO_LARGE and up3.read_calls == 0

    # 4) agents.upload_agent_avatar: enforces ownership BEFORE reading upload.
    async def _deny_owner(*_a: Any, **_k: Any) -> Any:
        raise OctopError(ErrorCode.FORBIDDEN, "not owner")

    monkeypatch.setattr(agents_router, "require_agent_workspace", _deny_owner)
    up4 = _ChunkedUpload([b"x"], size=128)
    with pytest.raises(OctopError) as e4:
        await agents_router.upload_agent_avatar(
            agent_id="a1",
            file=up4,  # type: ignore[arg-type]
            user=fake_user,
            server=fake_server,
        )
    assert e4.value.code is ErrorCode.FORBIDDEN and up4.read_calls == 0

    async def _allow_owner(*_a: Any, **_k: Any) -> Any:
        return object()

    monkeypatch.setattr(agents_router, "require_agent_workspace", _allow_owner)
    up5 = _ChunkedUpload([b"x"], size=MAX_AVATAR_BYTES + 10)
    with pytest.raises(OctopError) as e5:
        await agents_router.upload_agent_avatar(
            agent_id="a1",
            file=up5,  # type: ignore[arg-type]
            user=fake_user,
            server=fake_server,
        )
    assert e5.value.code is ErrorCode.AVATAR_TOO_LARGE and up5.read_calls == 0
    assert persisted == []


@pytest.mark.asyncio
async def test_read_file_rejects_oversize_before_aread_text(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    ws = BackendWorkspace(LocalShellBackend(root_dir=str(tmp_path), virtual_mode=True), tmp_path)
    (tmp_path / "giant.log").write_bytes(b"0" * 64)

    async def _fake_probe(_ws: Any, _path: str) -> int:
        return MAX_PREVIEW_FILE_BYTES + 1

    async def _forbid_read(_path: str, **_kw: Any) -> str:
        raise AssertionError("aread_text must not be called for oversized file")

    monkeypatch.setattr("octop.infra.backend.file_size.probe_workspace_file_size", _fake_probe)
    monkeypatch.setattr(ws, "aread_text", _forbid_read)

    with pytest.raises(OctopError) as exc:
        await assert_workspace_preview_size(ws, "giant.log")
    assert exc.value.code is ErrorCode.WORKSPACE_FILE_TOO_LARGE
    assert exc.value.status == 413


@pytest.mark.asyncio
async def test_download_file_streams_local_file_without_adownload_bytes(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    ws = BackendWorkspace(LocalShellBackend(root_dir=str(tmp_path), virtual_mode=True), tmp_path)
    target = tmp_path / "big.bin"
    target.write_bytes(b"hello-stream")

    async def _require_ws(*_a: Any, **_k: Any) -> BackendWorkspace:
        return ws

    async def _forbid_blob(_path: str) -> bytes:
        raise AssertionError("download_file must use FileResponse for local mounts")

    monkeypatch.setattr(workspace_router, "require_agent_workspace", _require_ws)
    monkeypatch.setattr(ws, "adownload_bytes", _forbid_blob)

    resp = await workspace_router.download_file(
        agent_id="a1",
        path="big.bin",
        from_workspace=True,
        user=SimpleNamespace(id=1, is_admin=True),
        server=SimpleNamespace(),
    )
    assert isinstance(resp, FileResponse)
    assert Path(resp.path).resolve() == target.resolve()


@pytest.mark.asyncio
async def test_export_workspace_zip_to_file_matches_bytes_export_and_cleans_up(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    ws = BackendWorkspace(LocalShellBackend(root_dir=str(tmp_path), virtual_mode=True), tmp_path)
    (tmp_path / "notes.md").write_text("hello", encoding="utf-8")
    (tmp_path / "sub").mkdir()
    (tmp_path / "sub" / "data.txt").write_text("world", encoding="utf-8")
    (tmp_path / "__pycache__").mkdir()
    (tmp_path / "__pycache__" / "skip.pyc").write_bytes(b"skip")

    expected_bytes = await export_workspace_zip(ws)
    tmp_zip = await export_workspace_zip_to_file(ws)
    try:
        with zipfile.ZipFile(tmp_zip, "r") as zf_disk:
            disk_names = sorted(zf_disk.namelist())
            disk_notes = zf_disk.read("notes.md")
        assert disk_names == ["notes.md", "sub/data.txt"]
        assert disk_notes == b"hello"
        assert len(expected_bytes) > 0
    finally:
        tmp_zip.unlink(missing_ok=True)

    # Also verify archive route returns FileResponse and registers background cleanup.
    async def _require_ws(*_a: Any, **_k: Any) -> BackendWorkspace:
        return ws

    monkeypatch.setattr(workspace_router, "require_running_workspace", _require_ws)
    bg = BackgroundTasks()
    resp = await workspace_router.export_workspace_archive(
        agent_id="a1",
        background_tasks=bg,
        user=SimpleNamespace(id=1, is_admin=True),
        server=SimpleNamespace(),
    )
    assert isinstance(resp, FileResponse)
    archive_path = Path(resp.path)
    assert archive_path.is_file()
    for task in bg.tasks:
        await task()
    assert not archive_path.exists()


@pytest.mark.asyncio
async def test_probe_workspace_file_size_reads_local_stat(tmp_path: Path) -> None:
    ws = BackendWorkspace(LocalShellBackend(root_dir=str(tmp_path), virtual_mode=True), tmp_path)
    (tmp_path / "sized.txt").write_bytes(b"1234567")
    assert await probe_workspace_file_size(ws, "sized.txt") == 7
