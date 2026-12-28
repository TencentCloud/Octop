"""Unit tests for ProjectWorkspaceMiddleware and HITL resume configurable forwarding."""

from __future__ import annotations

from collections.abc import AsyncIterator
from contextlib import nullcontext
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock

import pytest
from langchain.agents.middleware import ModelRequest, ModelResponse
from langchain_core.messages import HumanMessage, SystemMessage

from octop.infra.agents.manager import AgentManager
from octop.infra.agents.middleware.project_workspace import (
    WORKSPACE_CWD_KEY,
    WORKSPACE_ID_KEY,
    ProjectWorkspaceMiddleware,
)


def test_project_workspace_middleware_appends_dynamic_turn_note(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(
        "octop.infra.agents.middleware.project_workspace.get_config",
        lambda: {"configurable": {"workspace_cwd": "/Users/dev/demo-repo"}},
    )
    ws = SimpleNamespace(
        workspace_dir="/Users/dev/.octop/agents/expert-1",
        backend=SimpleNamespace(root_dir="/", virtual_mode=True),
    )
    mw = ProjectWorkspaceMiddleware(workspace=ws)
    req = ModelRequest(
        model=SimpleNamespace(),  # type: ignore[arg-type]
        messages=[HumanMessage(content="check readme")],
        system_message=SystemMessage(content="Base system prompt"),
    )
    seen: list[ModelRequest[object]] = []

    def handler(updated: ModelRequest[object]) -> ModelResponse[object]:
        seen.append(updated)
        return ModelResponse(result=[])

    mw.wrap_model_call(req, handler)
    assert len(seen) == 1
    blocks = seen[0].system_message.content_blocks
    assert blocks[0]["text"] == "Base system prompt"
    assert "/Users/dev/demo-repo" in blocks[-1]["text"]
    assert "inbound" in blocks[-1]["text"]


def test_project_workspace_middleware_skips_sandbox_and_unset_cwd(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    req = ModelRequest(
        model=SimpleNamespace(),  # type: ignore[arg-type]
        messages=[HumanMessage(content="hi")],
        system_message=SystemMessage(content="Base"),
    )

    def _run(mw: ProjectWorkspaceMiddleware) -> ModelRequest[object]:
        seen: list[ModelRequest[object]] = []
        mw.wrap_model_call(
            req,
            lambda updated: (seen.append(updated), ModelResponse(result=[]))[1],
        )
        assert len(seen) == 1
        return seen[0]

    monkeypatch.setattr(
        "octop.infra.agents.middleware.project_workspace.get_config",
        lambda: {"configurable": {"workspace_cwd": "/Users/dev/demo-repo"}},
    )
    sandbox_ws = SimpleNamespace(
        workspace_dir="/workspace",
        backend=SimpleNamespace(sandbox_fs=True),
    )
    assert _run(ProjectWorkspaceMiddleware(workspace=sandbox_ws)) is req

    monkeypatch.setattr(
        "octop.infra.agents.middleware.project_workspace.get_config",
        lambda: {"configurable": {}},
    )
    local_ws = SimpleNamespace(
        workspace_dir="/Users/dev/.octop/agents/expert-1",
        backend=SimpleNamespace(root_dir="/", virtual_mode=True),
    )
    assert _run(ProjectWorkspaceMiddleware(workspace=local_ws)) is req


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("thread_row", "expect_kwargs"),
    [
        (
            SimpleNamespace(cwd=" /Users/dev/demo-repo ", workspace_id=" ws-1 "),
            {
                "configurable": {
                    WORKSPACE_CWD_KEY: "/Users/dev/demo-repo",
                    WORKSPACE_ID_KEY: "ws-1",
                }
            },
        ),
        (
            SimpleNamespace(cwd=None, workspace_id=None),
            {},
        ),
    ],
)
async def test_resume_hitl_forwards_workspace_configurable_only_when_bound(
    thread_row: SimpleNamespace,
    expect_kwargs: dict[str, Any],
) -> None:
    calls: list[tuple[str, str, list[dict[str, Any]], dict[str, Any]]] = []

    async def fake_resume(
        agent_id: str,
        thread_id: str,
        decisions: list[dict[str, Any]],
        **kwargs: Any,
    ) -> AsyncIterator[dict[str, Any]]:
        calls.append((agent_id, thread_id, decisions, kwargs))
        if False:
            yield {}

    manager = AgentManager.__new__(AgentManager)
    manager._harness_manager = SimpleNamespace(resume_hitl=fake_resume)
    manager._repos = SimpleNamespace(thread_repo=SimpleNamespace(get=lambda _tid: thread_row))
    manager._thread_execution_locks = {}
    manager._invocation_waiters = {}
    manager._active_invocations = {}
    manager._archive_tasks = {}
    manager._history_backfills = {}
    manager._maintenance_holds = {}
    manager._reload_dirty = {}
    manager._reclaim_pending = set()
    manager._reclaim_holds = {}
    manager._reclaim_task = None
    manager._reclaim_wake = None
    manager._bootstrap_graph_refresh_pending = set()
    manager.ensure_expert_runtime = AsyncMock()  # type: ignore[method-assign]
    manager._apply_pending_bootstrap_graph_refresh = lambda _aid: None  # type: ignore[method-assign]
    manager._stream_model_label = lambda *_a, **_kw: None  # type: ignore[method-assign]
    manager._turn_model_access_for_thread = lambda _tid: nullcontext()  # type: ignore[method-assign]

    decisions = [{"type": "approve"}]
    chunks = [item async for item in manager.resume_hitl("agt", "thr-1", decisions)]
    assert chunks == []
    assert calls == [("agt", "thr-1", decisions, expect_kwargs)]


def test_project_workspace_middleware_uses_custom_inbound_and_agents_md(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Any,
) -> None:
    (tmp_path / "AGENTS.md").write_text("# Repo Rule\nUse uv run pytest.", encoding="utf-8")
    monkeypatch.setattr(
        "octop.infra.agents.middleware.project_workspace.get_config",
        lambda: {"configurable": {"workspace_cwd": str(tmp_path)}},
    )
    mw = ProjectWorkspaceMiddleware(
        workspace=SimpleNamespace(workspace_dir=str(tmp_path), backend=SimpleNamespace()),
        inbound_dir="/data/project-data/ws_1/inbound",
    )
    req = ModelRequest(
        model=SimpleNamespace(),  # type: ignore[arg-type]
        messages=[HumanMessage(content="hi")],
        system_message=SystemMessage(content="Neutral base prompt"),
    )
    seen: list[ModelRequest[object]] = []

    def handler(updated: ModelRequest[object]) -> ModelResponse[object]:
        seen.append(updated)
        return ModelResponse(result=[])

    mw.wrap_model_call(req, handler)
    assert len(seen) == 1
    sys_msg = seen[0].system_message
    assert sys_msg is not None
    text = "".join(
        str(b.get("text", "")) if isinstance(b, dict) else str(b) for b in sys_msg.content_blocks
    )
    assert "Project Attachment Store" in text
    assert "/data/project-data/ws_1/inbound" in text
    assert "Use uv run pytest." in text


def test_expert_overlay_middleware_passthrough_and_injection(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from octop.infra.agents.middleware.expert_overlay import (
        EXPERT_OVERLAY_KEY,
        ExpertOverlayMiddleware,
    )

    mw = ExpertOverlayMiddleware()
    req = ModelRequest(
        model=SimpleNamespace(),  # type: ignore[arg-type]
        messages=[HumanMessage(content="review")],
        system_message=SystemMessage(content="Base"),
    )

    # No overlay -> passthrough
    monkeypatch.setattr(
        "octop.infra.agents.middleware.expert_overlay.get_config",
        lambda: {"configurable": {}},
    )
    seen: list[ModelRequest[object]] = []
    mw.wrap_model_call(
        req,
        lambda updated: (seen.append(updated), ModelResponse(result=[]))[1],
    )
    assert seen[-1] is req

    # With overlay -> injects SOUL, read-only skills, and read-only memory
    monkeypatch.setattr(
        "octop.infra.agents.middleware.expert_overlay.get_config",
        lambda: {
            "configurable": {
                EXPERT_OVERLAY_KEY: {
                    "expert_id": "reviewer",
                    "expert_name": "Code Reviewer",
                    "system_prompt": "Focus on correctness.",
                    "soul_text": "Be direct and thorough.",
                    "skills_summary": [
                        {
                            "name": "audit",
                            "description": "Security audit checklist",
                            "path": "/experts/reviewer/skills/audit/SKILL.md",
                        }
                    ],
                    "memory_snippets": ["Prefer minimal diffs."],
                }
            }
        },
    )
    mw.wrap_model_call(
        req,
        lambda updated: (seen.append(updated), ModelResponse(result=[]))[1],
    )
    sys_msg = seen[-1].system_message
    assert sys_msg is not None
    text = "".join(
        str(b.get("text", "")) if isinstance(b, dict) else str(b) for b in sys_msg.content_blocks
    )
    assert "Code Reviewer" in text
    assert "Be direct and thorough." in text
    assert "Security audit checklist" in text
    assert "Prefer minimal diffs." in text
    assert "read-only" in text.lower()
