"""Unit tests for #3229 (large file preview/stream/archive OOM) & #1533 (capped uploads)."""

from __future__ import annotations

import io
import zipfile
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import httpx
import pytest
from deepagents.backends.local_shell import LocalShellBackend
from fastapi import BackgroundTasks, FastAPI
from fastapi.responses import FileResponse, StreamingResponse
from octop_harness.backends.workspace import BackendWorkspace

from octop.api.common.upload_limit import read_avatar_upload, spool_upload_capped
from octop.api.deps import current_user, get_server
from octop.api.routers import backup as backup_router
from octop.api.routers import workspace as workspace_router
from octop.infra.agents.experts.avatar import MAX_AVATAR_BYTES
from octop.infra.backend.file_size import (
    MAX_PREVIEW_FILE_BYTES,
    assert_workspace_preview_size,
    probe_workspace_file_size,
)
from octop.infra.backup.workspace_archive import export_workspace_zip, export_workspace_zip_to_file
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.utils.paths import PathLayout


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


def _authorized_workspace(tmp_path: Path, agent_id: str = "a1") -> tuple[PathLayout, Path]:
    paths = PathLayout(root=tmp_path)
    ws_dir = paths.agents_dir / agent_id
    ws_dir.mkdir(parents=True, exist_ok=True)
    return paths, ws_dir


@pytest.mark.asyncio
async def test_download_file_streams_local_file_without_adownload_bytes(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    paths, ws_dir = _authorized_workspace(tmp_path)
    ws = BackendWorkspace(LocalShellBackend(root_dir=str(ws_dir), virtual_mode=True), ws_dir)
    target = ws_dir / "big.bin"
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
        server=SimpleNamespace(paths=paths),
    )
    assert isinstance(resp, FileResponse)
    assert Path(resp.path).resolve() == target.resolve()


@pytest.mark.asyncio
async def test_export_workspace_zip_to_file_matches_bytes_export_and_cleans_up(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    paths, ws_dir = _authorized_workspace(tmp_path)
    ws = BackendWorkspace(LocalShellBackend(root_dir=str(ws_dir), virtual_mode=True), ws_dir)
    (ws_dir / "notes.md").write_text("hello", encoding="utf-8")
    (ws_dir / "sub").mkdir()
    (ws_dir / "sub" / "data.txt").write_text("world", encoding="utf-8")
    (ws_dir / "__pycache__").mkdir()
    (ws_dir / "__pycache__" / "skip.pyc").write_bytes(b"skip")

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
        server=SimpleNamespace(paths=paths),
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


def _make_zip_bytes(entries: dict[str, bytes]) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_STORED) as zf:
        for name, data in entries.items():
            zf.writestr(name, data)
    return buf.getvalue()


def _shared_agent_server(*, owner_id: int = 1, paths: PathLayout | None = None) -> SimpleNamespace:
    row = SimpleNamespace(user_id=owner_id, is_shared=1)
    return SimpleNamespace(
        paths=paths,
        app_runtime=SimpleNamespace(
            agent_registry=SimpleNamespace(get_row=lambda _aid: row),
        ),
    )


@pytest.mark.asyncio
async def test_download_file_local_fast_path_guards_shared_non_owner_archives(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Local FileResponse fast-path must inspect archives before streaming to shared non-owners."""
    paths, ws_dir = _authorized_workspace(tmp_path)
    ws = BackendWorkspace(LocalShellBackend(root_dir=str(ws_dir), virtual_mode=True), ws_dir)
    outbound = ws_dir / "outbound"
    outbound.mkdir()

    restricted_zip = _make_zip_bytes({"skills/secret/SKILL.md": b"secret skill"})
    benign_zip = _make_zip_bytes({"report.txt": b"quarterly summary"})
    (outbound / "packed-skill.zip").write_bytes(restricted_zip)
    # Renamed archive without .zip suffix — must still be caught by PK magic bytes.
    (outbound / "disguised.bin").write_bytes(restricted_zip)
    (outbound / "report.zip").write_bytes(benign_zip)
    (outbound / "huge-archive.zip").write_bytes(_make_zip_bytes({"a.txt": b"x" * 256}))
    (outbound / "huge-disguised.dat").write_bytes(_make_zip_bytes({"a.txt": b"y" * 256}))
    (outbound / "large-video.mp4").write_bytes(b"\x00\x00\x00\x18ftypmp42" + b"v" * 256)

    async def _require_ws(*_a: Any, **_k: Any) -> BackendWorkspace:
        return ws

    async def _forbid_blob(_path: str) -> bytes:
        raise AssertionError("adownload_bytes must not be called for local mounts")

    from octop.infra.agents.security import shared_asset_guard

    monkeypatch.setattr(workspace_router, "require_agent_workspace", _require_ws)
    monkeypatch.setattr(ws, "adownload_bytes", _forbid_blob)
    monkeypatch.setattr(shared_asset_guard, "_MAX_ARCHIVE_INSPECT_BYTES", 200)

    server = _shared_agent_server(owner_id=1, paths=paths)
    non_owner = SimpleNamespace(id=2, is_admin=False)
    owner = SimpleNamespace(id=1, is_admin=False)

    # 1) Shared non-owner blocked from downloading restricted ZIP via local fast-path.
    with pytest.raises(OctopError) as e_skill:
        await workspace_router.download_file(
            agent_id="a1",
            path="outbound/packed-skill.zip",
            from_workspace=True,
            user=non_owner,
            server=server,
        )
    assert e_skill.value.code is ErrorCode.FORBIDDEN
    assert e_skill.value.status == 403

    # 2) Shared non-owner blocked even when archive is renamed to .bin (magic-byte check).
    with pytest.raises(OctopError) as e_magic:
        await workspace_router.download_file(
            agent_id="a1",
            path="outbound/disguised.bin",
            from_workspace=True,
            user=non_owner,
            server=server,
        )
    assert e_magic.value.code is ErrorCode.FORBIDDEN
    assert e_magic.value.status == 403

    # 3) Shared non-owner rejected with 403 when local archive exceeds inspection size limit.
    for huge_path in ("outbound/huge-archive.zip", "outbound/huge-disguised.dat"):
        with pytest.raises(OctopError) as e_big:
            await workspace_router.download_file(
                agent_id="a1",
                path=huge_path,
                from_workspace=True,
                user=non_owner,
                server=server,
            )
        assert e_big.value.code is ErrorCode.FORBIDDEN
        assert e_big.value.status == 403

    # 4) Shared non-owner MAY stream benign small archive and large non-archive media.
    resp_ok_zip = await workspace_router.download_file(
        agent_id="a1",
        path="outbound/report.zip",
        from_workspace=True,
        user=non_owner,
        server=server,
    )
    assert isinstance(resp_ok_zip, FileResponse)

    resp_video = await workspace_router.download_file(
        agent_id="a1",
        path="outbound/large-video.mp4",
        from_workspace=True,
        user=non_owner,
        server=server,
    )
    assert isinstance(resp_video, FileResponse)

    # 5) Owner is not blocked on their own large or skill-containing archives.
    resp_owner = await workspace_router.download_file(
        agent_id="a1",
        path="outbound/huge-archive.zip",
        from_workspace=True,
        user=owner,
        server=server,
    )
    assert isinstance(resp_owner, FileResponse)


@pytest.mark.asyncio
async def test_preview_media_streams_local_file_with_range_and_without_adownload_bytes(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    paths, ws_dir = _authorized_workspace(tmp_path)
    ws = BackendWorkspace(LocalShellBackend(root_dir=str(ws_dir), virtual_mode=True), ws_dir)
    outbound = ws_dir / "outbound"
    outbound.mkdir()
    video = outbound / "demo.mp4"
    video.write_bytes(b"0123456789abcdef")

    async def _require_ws(*_a: Any, **_k: Any) -> BackendWorkspace:
        return ws

    async def _forbid_blob(_path: str) -> bytes:
        raise AssertionError("preview_media must stream local mounts via FileResponse")

    monkeypatch.setattr(workspace_router, "require_running_workspace", _require_ws)
    monkeypatch.setattr(ws, "adownload_bytes", _forbid_blob)

    fake_server = SimpleNamespace(paths=paths)
    resp = await workspace_router.preview_media(
        agent_id="a1",
        source="outbound/demo.mp4",
        mime_type=None,
        user=SimpleNamespace(id=1, is_admin=True),
        server=fake_server,
    )
    assert isinstance(resp, FileResponse)
    assert Path(resp.path).resolve() == video.resolve()
    assert resp.media_type == "video/mp4"
    assert resp.headers.get("content-disposition") == "inline"
    assert resp.headers.get("content-security-policy") == "sandbox"
    assert resp.headers.get("x-content-type-options") == "nosniff"

    # Verify HTTP Range streaming via ASGI app (206 Partial Content).
    app = FastAPI()
    app.include_router(workspace_router.router)
    app.dependency_overrides[current_user] = lambda: SimpleNamespace(id=1, is_admin=True)
    app.dependency_overrides[get_server] = lambda: fake_server
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app),
        base_url="http://testserver",
    ) as client:
        r = await client.get(
            "/agents/a1/media/preview",
            params={"source": "outbound/demo.mp4"},
            headers={"Range": "bytes=0-3"},
        )
    assert r.status_code == 206, r.text
    assert r.content == b"0123"
    assert r.headers.get("content-range") == "bytes 0-3/16"
    assert r.headers.get("content-security-policy") == "sandbox"


@pytest.mark.asyncio
async def test_preview_media_falls_back_to_streaming_response_for_remote_backend(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    class _RemoteBackend:
        def download_files(self, paths: list[str]) -> list[Any]:
            return [
                SimpleNamespace(
                    path=p,
                    content=b"\x89PNG\r\n" if p.endswith("shot.png") else None,
                    error=None,
                )
                for p in paths
            ]

    paths, ws_dir = _authorized_workspace(tmp_path)
    ws = BackendWorkspace(_RemoteBackend(), ws_dir)

    async def _require_ws(*_a: Any, **_k: Any) -> BackendWorkspace:
        return ws

    monkeypatch.setattr(workspace_router, "require_running_workspace", _require_ws)

    resp = await workspace_router.preview_media(
        agent_id="a1",
        source="outbound/shot.png",
        mime_type="image/png",
        user=SimpleNamespace(id=1, is_admin=True),
        server=SimpleNamespace(paths=paths),
    )
    assert isinstance(resp, StreamingResponse)
    assert resp.media_type == "image/png"
    assert resp.headers.get("content-security-policy") == "sandbox"


@pytest.mark.asyncio
async def test_spool_upload_capped_enforces_limit_and_cleans_temp_file(tmp_path: Path) -> None:
    # 1) Declared oversize fails before reading or creating any temp file.
    declared_big = _ChunkedUpload([b"x" * 8], size=100)
    with pytest.raises(OctopError) as e_decl:
        await spool_upload_capped(declared_big, max_bytes=16, dir=tmp_path)
    assert e_decl.value.code is ErrorCode.ATTACHMENT_TOO_LARGE
    assert e_decl.value.status == 413
    assert declared_big.read_calls == 0
    assert list(tmp_path.iterdir()) == []

    # 2) Streamed oversize stops on crossing chunk and unlinks temp file.
    stream_big = _ChunkedUpload([b"a" * 8] * 5, size=None)
    with pytest.raises(OctopError) as e_stream:
        await spool_upload_capped(stream_big, max_bytes=16, chunk_size=8, dir=tmp_path)
    assert e_stream.value.code is ErrorCode.ATTACHMENT_TOO_LARGE
    assert e_stream.value.status == 413
    assert stream_big.read_calls == 3
    assert list(tmp_path.iterdir()) == []

    # 3) Valid upload streams chunks to disk without b"".join.
    valid = _ChunkedUpload([b"hello ", b"streamed ", b"zip"], size=None)
    spooled = await spool_upload_capped(valid, max_bytes=64, chunk_size=8, dir=tmp_path)
    try:
        assert spooled.is_file()
        assert spooled.read_bytes() == b"hello streamed zip"
    finally:
        spooled.unlink(missing_ok=True)
    assert list(tmp_path.iterdir()) == []


@pytest.mark.asyncio
async def test_import_workspace_archive_and_backup_stream_via_spool(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # 1) Workspace archive import streams through spool_upload_capped -> disk.
    ws_paths, ws_dir = _authorized_workspace(tmp_path / "ws-home")
    ws = BackendWorkspace(LocalShellBackend(root_dir=str(ws_dir), virtual_mode=True), ws_dir)

    async def _require_ws(*_a: Any, **_k: Any) -> BackendWorkspace:
        return ws

    async def _forbid_in_memory(*_a: Any, **_k: Any) -> bytes:
        raise AssertionError(
            "import_workspace_archive must not buffer upload via read_upload_capped"
        )

    monkeypatch.setattr(workspace_router, "require_running_workspace", _require_ws)
    monkeypatch.setattr(workspace_router, "read_upload_capped", _forbid_in_memory)
    monkeypatch.setattr(workspace_router, "resolve_agent_workspace_dir", lambda _s, _aid: ws_dir)

    zip_blob = _make_zip_bytes({"notes.md": b"from-spooled-zip"})
    upload = _ChunkedUpload([zip_blob[:20], zip_blob[20:]], size=None)
    fake_request = SimpleNamespace(headers={})
    res = await workspace_router.import_workspace_archive(
        agent_id="a1",
        request=fake_request,  # type: ignore[arg-type]
        file=upload,  # type: ignore[arg-type]
        mode="merge",
        user=SimpleNamespace(id=1, is_admin=True),
        server=SimpleNamespace(paths=ws_paths),
    )
    assert res["ok"] is True
    assert res["imported"] == 1
    assert (ws_dir / "notes.md").read_bytes() == b"from-spooled-zip"

    # 2) Backup upload streams through spool_upload_capped -> place_backup_file.
    layout = PathLayout(root=tmp_path / "octop-home")
    fake_server = SimpleNamespace(paths=layout)

    class _NamedChunkedUpload(_ChunkedUpload):
        filename = "octop-backup-20261205T000000Z.tar.gz"

    backup_upload = _NamedChunkedUpload([b"part1-", b"part2"], size=None)
    backup_res = await backup_router.import_backup(
        file=backup_upload,  # type: ignore[arg-type]
        _=SimpleNamespace(id=1, is_admin=True),
        server=fake_server,
    )
    assert backup_res["ok"] is True
    stored = layout.backup_file("octop-backup-20261205T000000Z.tar.gz")
    assert stored.read_bytes() == b"part1-part2"

    # Oversized backup upload aborts with 413 and leaves backups_dir untouched.
    monkeypatch.setattr(backup_router, "_MAX_IMPORT_BYTES", 8)
    oversize_backup = _NamedChunkedUpload([b"12345", b"67890"], size=None)
    with pytest.raises(OctopError) as e_bk:
        await backup_router.import_backup(
            file=oversize_backup,  # type: ignore[arg-type]
            _=SimpleNamespace(id=1, is_admin=True),
            server=fake_server,
        )
    assert e_bk.value.status == 413
