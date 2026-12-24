"""Workspace archive uploads authorize before bounded reads."""

from __future__ import annotations

import io
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, call

import pytest
from fastapi import UploadFile
from starlette.requests import Request

from octop.api.routers import workspace
from octop.infra.errors import ErrorCode, OctopError


@pytest.fixture
def server(monkeypatch: pytest.MonkeyPatch) -> SimpleNamespace:
    registry = MagicMock()
    registry.get_row.return_value = SimpleNamespace(user_id=1, is_shared=1, last_state="running")
    monkeypatch.setattr(workspace, "_guard_workspace_target", MagicMock())
    return SimpleNamespace(app_runtime=SimpleNamespace(agent_registry=registry))


@pytest.mark.parametrize("failure", ["non_owner", "missing", "stopped", "target"])
async def test_import_rejects_before_reading(
    server: SimpleNamespace, monkeypatch: pytest.MonkeyPatch, failure: str
) -> None:
    registry = server.app_runtime.agent_registry
    user = SimpleNamespace(id=1, is_admin=False)
    code = ErrorCode.FORBIDDEN
    if failure == "non_owner":
        user.id = 2  # Shared access still cannot import another owner's archive.
    elif failure == "missing":
        registry.get_row.return_value = None
        code = ErrorCode.AGENT_NOT_FOUND
    elif failure == "stopped":
        registry.get_row.return_value.last_state = "stopped"
        code = ErrorCode.AGENT_NOT_RUNNING
        registry.get_agent.side_effect = OctopError(code, "stopped")
    elif failure == "target":
        monkeypatch.setattr(
            workspace, "_guard_workspace_target", MagicMock(side_effect=OctopError(code, "denied"))
        )
    upload = UploadFile(io.BytesIO(b"not read"))
    read = AsyncMock(wraps=upload.read)
    monkeypatch.setattr(upload, "read", read)

    with pytest.raises(OctopError) as exc_info:
        await workspace.import_workspace_archive(
            "A1",
            Request({"type": "http", "headers": []}),
            file=upload,
            mode="merge",
            as_user=None,
            user=user,
            server=server,
        )

    assert exc_info.value.code is code
    read.assert_not_awaited()


@pytest.mark.parametrize("declared_size", [None, 3 * 1024 * 1024])
async def test_import_caps_upload_and_keeps_bad_args_status(
    server: SimpleNamespace, monkeypatch: pytest.MonkeyPatch, declared_size: int | None
) -> None:
    monkeypatch.setattr(workspace, "_MAX_WORKSPACE_ARCHIVE_BYTES", 1024)
    body = io.BytesIO(b"x" * (3 * 1024 * 1024))
    upload = UploadFile(body, size=declared_size)
    read = AsyncMock(wraps=upload.read)
    monkeypatch.setattr(upload, "read", read)

    with pytest.raises(OctopError) as exc_info:
        await workspace.import_workspace_archive(
            "A1",
            Request({"type": "http", "headers": []}),
            file=upload,
            mode="merge",
            as_user=None,
            user=SimpleNamespace(id=1, is_admin=False),
            server=server,
        )

    assert exc_info.value.code is ErrorCode.SLASH_BAD_ARGS
    assert exc_info.value.status == 400
    if declared_size is None:
        assert read.await_args_list == [call(1024 * 1024)]
        assert body.tell() == 1024 * 1024
    else:
        read.assert_not_awaited()
        assert body.tell() == 0
