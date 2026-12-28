from __future__ import annotations

import json
from types import SimpleNamespace

import pytest
from deepagents.backends.local_shell import LocalShellBackend
from octop_harness.backends.workspace import BackendWorkspace

from octop.infra.gateway.media.ingress import AgentBackedMediaBackend
from octop.infra.gateway.process.agent_resolve import media_backend_for_agent
from octop.infra.gateway.process.stream_project import _project_chunks


class _ColdManager:
    def __init__(self, workspace: BackendWorkspace) -> None:
        self._workspace = workspace
        self.live = False
        self.ensure_calls = 0
        self.octop_config = SimpleNamespace(max_upload_bytes=20_000_000)

    async def ensure_expert_runtime(self, agent_id: str) -> None:
        assert agent_id == "agent-1"
        self.ensure_calls += 1
        self.live = True

    def get_agent(self, agent_id: str) -> SimpleNamespace:
        assert agent_id == "agent-1"
        if not self.live:
            raise RuntimeError("cold")
        return SimpleNamespace(workspace=self._workspace)


@pytest.mark.asyncio
async def test_cold_agent_media_backend_resolves_workspace_on_first_io(tmp_path) -> None:
    workspace = BackendWorkspace(LocalShellBackend(root_dir=tmp_path), tmp_path)
    manager = _ColdManager(workspace)
    backend = media_backend_for_agent(manager, "agent-1")

    assert isinstance(backend, AgentBackedMediaBackend)
    assert backend.get_local_path("qq/channel/test.docx") is None

    await backend.save(b"docx", "qq/channel/test.docx")
    assert manager.ensure_calls == 1
    assert await backend.read("qq/channel/test.docx") == b"docx"
    assert await backend.exists("qq/channel/test.docx")
    assert backend.get_local_path("qq/channel/test.docx") == (
        tmp_path / "inbound" / "qq/channel/test.docx"
    )


async def _project(chunks, manager):
    async def source():
        for chunk in chunks:
            yield chunk

    return [
        event
        async for event in _project_chunks(
            source(),
            agent_manager=manager,
            agent_id="agent-1",
            locale="en",
            usage_tracker=None,
            history_tracker=None,
            projection_state=None,
            hitl_coordinator=None,
            hitl_ctx=None,
        )
    ]


@pytest.mark.asyncio
async def test_single_tool_result_without_call_chunk_emits_media_once(tmp_path) -> None:
    workspace = BackendWorkspace(LocalShellBackend(root_dir=tmp_path), tmp_path)
    manager = _ColdManager(workspace)
    manager.live = True
    path = tmp_path / "outbound" / "report.docx"
    path.parent.mkdir(parents=True)
    path.write_bytes(b"docx")
    block = {
        "type": "file",
        "path": str(path),
        "source": {"type": "url", "url": path.as_uri(), "media_type": "application/octet-stream"},
        "filename": path.name,
    }
    chunk = {
        "type": "tool_result",
        "name": "send_file_to_user",
        "messages": [
            {
                "tool_call_id": "new-result",
                "name": "send_file_to_user",
                "content": json.dumps(block),
            }
        ],
    }

    events = await _project([chunk, chunk], manager)
    assert len(events) == 1
    assert events[0].content[0].filename == "report.docx"


@pytest.mark.asyncio
async def test_history_replay_without_call_chunk_still_does_not_emit_media(tmp_path) -> None:
    workspace = BackendWorkspace(LocalShellBackend(root_dir=tmp_path), tmp_path)
    manager = _ColdManager(workspace)
    manager.live = True
    path = tmp_path / "outbound" / "report.docx"
    path.parent.mkdir(parents=True)
    path.write_bytes(b"docx")
    block = {
        "type": "file",
        "path": str(path),
        "source": {"type": "url", "url": path.as_uri(), "media_type": "application/octet-stream"},
        "filename": path.name,
    }
    chunk = {
        "type": "tool_result",
        "messages": [
            {
                "tool_call_id": "old-result",
                "name": "send_file_to_user",
                "content": json.dumps(block),
            },
            {"tool_call_id": "old-other", "name": "write_file", "content": "old"},
        ],
    }

    assert await _project([chunk], manager) == []
