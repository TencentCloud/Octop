"""Expert avatar file helpers."""

from __future__ import annotations

import asyncio

import pytest
from octop_harness.backends.utils import BackendOperationNotSupportedError

from octop.infra.agents.experts.avatar import (
    DEFAULT_EXPERT_AVATAR_URL,
    MAX_AVATAR_BYTES,
    agent_avatar_api_path,
    delete_workspace_avatar,
    display_agent_icon_url,
    display_published_expert_icon_url,
    materialize_remote_icon_url,
    read_snapshot_avatar,
    read_workspace_avatar,
    sniff_avatar_media_type,
    write_workspace_avatar,
)
from octop.infra.errors import ErrorCode, OctopError

PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 8
JPEG = b"\xff\xd8\xff\xe0" + b"\x00" * 8


class _MemoryWorkspace:
    def __init__(self) -> None:
        self.files: dict[str, bytes] = {}

    async def aupload_bytes(self, path: str, data: bytes) -> None:
        self.files[path] = data

    async def adownload_bytes(self, path: str) -> bytes | None:
        return self.files.get(path)

    async def adelete(self, path: str) -> None:
        self.files.pop(path, None)


def test_sniff_and_reject() -> None:
    assert sniff_avatar_media_type(PNG) == "image/png"
    assert sniff_avatar_media_type(JPEG) == "image/jpeg"
    with pytest.raises(OctopError) as raised:
        sniff_avatar_media_type(b"")
    assert raised.value.code is ErrorCode.AVATAR_INVALID
    with pytest.raises(OctopError) as raised:
        sniff_avatar_media_type(b"not-an-image")
    assert raised.value.code is ErrorCode.AVATAR_INVALID
    with pytest.raises(OctopError) as raised:
        sniff_avatar_media_type(b"\x89PNG\r\n\x1a\n" + b"x" * (MAX_AVATAR_BYTES + 1))
    assert raised.value.code is ErrorCode.AVATAR_TOO_LARGE


@pytest.mark.asyncio
async def test_write_read_delete_roundtrip() -> None:
    workspace = _MemoryWorkspace()
    assert await write_workspace_avatar(workspace, JPEG) == ".octop/avatar.jpg"
    found = await read_workspace_avatar(workspace)
    assert found is not None
    data, media_type = found
    assert media_type == "image/jpeg"
    assert data == JPEG
    assert workspace.files == {".octop/avatar.jpg": JPEG}
    assert agent_avatar_api_path("agent01") == "/api/agents/agent01/avatar"
    await write_workspace_avatar(workspace, PNG)
    assert set(workspace.files) == {".octop/avatar.png"}
    await delete_workspace_avatar(workspace)
    assert await read_workspace_avatar(workspace) is None


@pytest.mark.asyncio
async def test_failed_upload_keeps_previous_avatar() -> None:
    class _FailingUpload(_MemoryWorkspace):
        async def aupload_bytes(self, path: str, data: bytes) -> None:
            raise OSError("backend unavailable")

    workspace = _FailingUpload()
    workspace.files[".octop/avatar.jpg"] = JPEG
    with pytest.raises(OSError):
        await write_workspace_avatar(workspace, PNG)
    assert workspace.files == {".octop/avatar.jpg": JPEG}


class _YieldingWorkspace(_MemoryWorkspace):
    """Gives control back to the loop on every I/O call, like a real backend."""

    async def aupload_bytes(self, path: str, data: bytes) -> None:
        await asyncio.sleep(0)
        await super().aupload_bytes(path, data)

    async def adelete(self, path: str) -> None:
        await asyncio.sleep(0)
        await super().adelete(path)


@pytest.mark.asyncio
async def test_concurrent_png_and_jpeg_uploads_leave_one_avatar() -> None:
    # Without per-workspace serialization: A writes avatar.png, B writes
    # avatar.jpg, A's cleanup deletes the JPEG, B's cleanup deletes the PNG.
    workspace = _YieldingWorkspace()
    first, second = await asyncio.gather(
        write_workspace_avatar(workspace, PNG),
        write_workspace_avatar(workspace, JPEG),
    )
    assert (first, second) == (".octop/avatar.png", ".octop/avatar.jpg")
    assert list(workspace.files) == [".octop/avatar.jpg"]
    found = await read_workspace_avatar(workspace)
    assert found is not None and found[0] == JPEG


@pytest.mark.asyncio
async def test_write_skips_unsupported_mkdir() -> None:
    class _NoMkdir(_MemoryWorkspace):
        async def amkdir(self, path: str) -> None:
            raise BackendOperationNotSupportedError("mkdir", "CosBackend")

    workspace = _NoMkdir()
    assert await write_workspace_avatar(workspace, PNG) == ".octop/avatar.png"
    assert workspace.files[".octop/avatar.png"] == PNG


@pytest.mark.asyncio
async def test_read_legacy_root_avatar() -> None:
    workspace = _MemoryWorkspace()
    workspace.files["avatar.png"] = PNG
    found = await read_workspace_avatar(workspace)
    assert found is not None
    assert found[0] == PNG


def test_display_agent_icon_url_drops_stored_version() -> None:
    local = "/api/agents/agt1/avatar"
    assert display_agent_icon_url(agent_id="agt1", stored=local, updated_at=42) == local
    assert display_agent_icon_url(agent_id="agt1", stored=f"{local}?v=7", updated_at=99) == local
    assert display_agent_icon_url(agent_id="agt1", stored="https://cdn/x.png", updated_at=42) == (
        "https://cdn/x.png"
    )
    assert display_agent_icon_url(agent_id="agt1", stored=None) == DEFAULT_EXPERT_AVATAR_URL


def test_display_agent_icon_url_ignores_non_numeric_updated_at() -> None:
    local = "/api/agents/agt1/avatar"
    assert (
        display_agent_icon_url(
            agent_id="agt1",
            stored=local,
            updated_at="2026-10-08 17:56:48",
        )
        == local
    )
    assert display_agent_icon_url(agent_id="agt1", stored=local, updated_at="not-a-date") == local
    assert display_agent_icon_url(agent_id="agt1", stored=local, updated_at=None) == local


def test_read_snapshot_avatar_and_display_url(tmp_path) -> None:
    assert read_snapshot_avatar(tmp_path) is None
    assert (
        display_published_expert_icon_url(
            expert_id="pexp1",
            snapshot_dir=tmp_path,
            updated_at="2026-01-01T00:00:00Z",
        )
        == DEFAULT_EXPERT_AVATAR_URL
    )
    assert (
        display_published_expert_icon_url(
            expert_id="pexp1",
            snapshot_dir=tmp_path,
            fallback_icon_url="/experts/avatars/cvm-ai-doctor.svg",
        )
        == "/experts/avatars/cvm-ai-doctor.svg"
    )
    assert (
        display_published_expert_icon_url(
            expert_id="pexp1",
            snapshot_dir=tmp_path,
            fallback_icon_url="/api/agents/agt1/avatar?v=1",
        )
        == DEFAULT_EXPERT_AVATAR_URL
    )

    avatar = tmp_path / ".octop" / "avatar.png"
    avatar.parent.mkdir(parents=True)
    avatar.write_bytes(PNG)
    found = read_snapshot_avatar(tmp_path)
    assert found is not None
    assert found[0] == PNG
    assert found[1] == "image/png"
    assert (
        display_published_expert_icon_url(
            expert_id="pexp1",
            snapshot_dir=tmp_path,
            updated_at="2026-01-01T00:00:00Z",
            fallback_icon_url="/experts/avatars/cvm-ai-doctor.svg",
        )
        == "/api/experts/published/pexp1/avatar"
    )


@pytest.mark.asyncio
async def test_materialize_remote_icon_url_writes_workspace_avatar(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    class _Resp:
        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def read(self, _n: int) -> bytes:
            return PNG

    monkeypatch.setattr(
        "urllib.request.urlopen",
        lambda *args, **kwargs: _Resp(),
    )

    class _Registry:
        def __init__(self) -> None:
            self.icon_url: str | None = None

        def set_icon_url(self, agent_id: str, icon_url: str | None) -> None:
            self.icon_url = icon_url

    workspace = _MemoryWorkspace()
    registry = _Registry()
    ok = await materialize_remote_icon_url(
        registry,
        "agt1",
        workspace,
        "https://cdn.example.com/a.png",
    )
    assert ok is True
    assert workspace.files[".octop/avatar.png"] == PNG
    assert registry.icon_url == "/api/agents/agt1/avatar"

    assert (
        await materialize_remote_icon_url(
            registry,
            "agt1",
            workspace,
            "/experts/avatars/cvm-ai-doctor.svg",
        )
        is False
    )
