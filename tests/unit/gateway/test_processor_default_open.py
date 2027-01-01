"""GlobalProcessor injects default_open connectors on IM turns."""

from __future__ import annotations

from collections.abc import AsyncIterator
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from octop_gateway.models import ChannelSubject, InboundMessage, MessageEvent, TextContent

from octop.infra.errors import ErrorCode, OctopError
from octop.infra.gateway.process.processor import GlobalProcessor
from octop.infra.gateway.slash.dispatcher import SlashDispatcher


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("allowed_tools", "has_allowed_tools"),
    [(None, False), (None, True), ([], True), (["web_fetch"], True)],
    ids=["missing-field", "unrestricted", "deny-all", "allow-list"],
)
async def test_im_call_merges_default_open_mcp_servers(
    allowed_tools: list[str] | None, has_allowed_tools: bool
) -> None:
    captured: dict[str, dict[str, object]] = {}

    async def fake_project_stream(
        _mgr: object, _aid: str, request: dict[str, object], **_kwargs: object
    ) -> AsyncIterator[MessageEvent]:
        captured["request"] = request
        yield MessageEvent.completed()

    agent_manager = MagicMock()
    agent_manager.ensure_expert_runtime = AsyncMock()
    agent_manager.merge_turn_mcp_servers = MagicMock(return_value=["docs__1"])
    agent_manager.default_mcp_servers = MagicMock(return_value=[])
    agent_manager.default_knowledge_base_ids = MagicMock(return_value=[])
    agent_manager.prepare_chat_mcp = AsyncMock(return_value=[])
    agent_manager.get_row = MagicMock(return_value=None)
    agent_manager.providers = MagicMock()
    agent_manager.providers.is_model_ref_usable = MagicMock(return_value=False)
    agent_manager.providers.resolve_explicit_default_model = MagicMock(return_value=None)
    agent_manager.providers.resolve_model_for_multimodal_turn = MagicMock(
        side_effect=lambda ref, **_k: ref
    )
    agent_manager.get_thread_model = MagicMock(return_value=None)

    thread_registry = MagicMock()
    thread_registry.get_or_create_by_key = AsyncMock(return_value="thr-im")
    thread_registry.touch_last_active = MagicMock()
    thread_registry.set_title_if_null = MagicMock()

    agent_repo = MagicMock()
    agent_repo.get = MagicMock(return_value=MagicMock(user_id=7, default_model=None))

    processor = GlobalProcessor(
        agent_manager=agent_manager,
        thread_registry=thread_registry,
        audit_repo=MagicMock(),
        agent_repo=agent_repo,
        user_repo=MagicMock(),
        connector_repo=MagicMock(),
        dispatcher=SlashDispatcher(),
        usage_repo=None,
        gateway=None,
    )

    msg = InboundMessage(
        channel_id="feishu",
        channel_type="feishu",
        tenant_id="agent-1",
        channel_subject=ChannelSubject(subject_id="u1"),
        content=[TextContent(text="hello")],
        allowed_tools=allowed_tools,
    )
    if not has_allowed_tools:
        msg.__dict__.pop("allowed_tools", None)
        assert not hasattr(msg, "allowed_tools")

    with patch(
        "octop.infra.gateway.process.processor.project_stream",
        new=fake_project_stream,
    ):
        events = [ev async for ev in processor(msg)]

    assert events
    agent_manager.merge_turn_mcp_servers.assert_called_once_with(
        7, None, apply_defaults=True, extra_defaults=[], agent_owner_id=None
    )
    agent_manager.prepare_chat_mcp.assert_awaited_once()
    assert captured["request"]["mcp_servers"] == ["docs__1"]
    if allowed_tools is None:
        assert "allowed_tools" not in captured["request"]
    else:
        assert captured["request"]["allowed_tools"] == allowed_tools


@pytest.mark.asyncio
async def test_im_call_skips_default_open_mcp_for_team_host() -> None:
    captured: dict[str, dict[str, object]] = {}

    async def fake_project_stream(
        _mgr: object, _aid: str, request: dict[str, object], **_kwargs: object
    ) -> AsyncIterator[MessageEvent]:
        captured["request"] = request
        yield MessageEvent.completed()

    agent_manager = MagicMock()
    agent_manager.ensure_expert_runtime = AsyncMock()
    agent_manager.merge_turn_mcp_servers = MagicMock(return_value=None)
    agent_manager.default_mcp_servers = MagicMock(return_value=["docs__1"])
    agent_manager.default_knowledge_base_ids = MagicMock(return_value=[])
    agent_manager.prepare_chat_mcp = AsyncMock(return_value=[])
    agent_manager.get_row = MagicMock(return_value=MagicMock(kind="team"))
    agent_manager.providers = MagicMock()
    agent_manager.providers.is_model_ref_usable = MagicMock(return_value=False)
    agent_manager.providers.resolve_explicit_default_model = MagicMock(return_value=None)
    agent_manager.providers.resolve_model_for_multimodal_turn = MagicMock(
        side_effect=lambda ref, **_k: ref
    )
    agent_manager.get_thread_model = MagicMock(return_value=None)

    thread_registry = MagicMock()
    thread_registry.get_or_create_by_key = AsyncMock(return_value="thr-im")
    thread_registry.touch_last_active = MagicMock()
    thread_registry.set_title_if_null = MagicMock()

    processor = GlobalProcessor(
        agent_manager=agent_manager,
        thread_registry=thread_registry,
        audit_repo=MagicMock(),
        agent_repo=MagicMock(get=MagicMock(return_value=MagicMock(user_id=7, default_model=None))),
        user_repo=MagicMock(),
        connector_repo=MagicMock(),
        dispatcher=SlashDispatcher(),
        usage_repo=None,
        gateway=None,
    )

    msg = InboundMessage(
        channel_id="feishu",
        channel_type="feishu",
        tenant_id="host-1",
        channel_subject=ChannelSubject(subject_id="u1"),
        content=[TextContent(text="hello")],
    )

    with patch(
        "octop.infra.gateway.process.processor.project_stream",
        new=fake_project_stream,
    ):
        events = [ev async for ev in processor(msg)]

    assert events
    agent_manager.merge_turn_mcp_servers.assert_not_called()
    agent_manager.prepare_chat_mcp.assert_not_awaited()
    assert "mcp_servers" not in captured["request"]


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("allowed_tools", "has_allowed_tools"),
    [(None, False), (None, True), ([], True), (["web_fetch"], True)],
    ids=["missing-field", "unrestricted", "deny-all", "allow-list"],
)
async def test_dashboard_request_ignores_explicit_mcp_for_team_host(
    allowed_tools: list[str] | None, has_allowed_tools: bool
) -> None:
    """Team hosts never attach connectors, even when the client sends picks."""
    agent_manager = MagicMock()
    agent_manager.ensure_expert_runtime = AsyncMock()
    agent_manager.merge_turn_mcp_servers = MagicMock(return_value=["docs__1"])
    agent_manager.prepare_chat_mcp = AsyncMock(return_value=[])
    agent_manager.get_row = MagicMock(return_value=MagicMock(kind="team"))
    agent_manager.default_mcp_servers = MagicMock(return_value=["docs__1"])
    agent_manager.default_knowledge_base_ids = MagicMock(return_value=[])
    agent_manager.providers = MagicMock()
    agent_manager.providers.is_model_ref_usable = MagicMock(return_value=False)
    agent_manager.providers.resolve_explicit_default_model = MagicMock(return_value=None)
    agent_manager.providers.resolve_model_for_multimodal_turn = MagicMock(
        side_effect=lambda ref, **_k: ref
    )
    agent_manager.get_thread_model = MagicMock(return_value=None)

    processor = GlobalProcessor(
        agent_manager=agent_manager,
        thread_registry=MagicMock(),
        audit_repo=MagicMock(),
        agent_repo=MagicMock(get=MagicMock(return_value=MagicMock(default_model=None))),
        user_repo=MagicMock(),
        connector_repo=MagicMock(),
        dispatcher=SlashDispatcher(),
        usage_repo=None,
        gateway=None,
    )

    msg = InboundMessage(
        channel_id="ws",
        channel_type="dashboard",
        tenant_id="host-1",
        channel_subject=ChannelSubject(subject_id="1"),
        content=[TextContent(text="hi")],
        metadata={"mcp_servers": ["docs__1"]},
        allowed_tools=allowed_tools,
    )
    if not has_allowed_tools:
        msg.__dict__.pop("allowed_tools", None)
        assert not hasattr(msg, "allowed_tools")
    request = await processor._build_dashboard_request(
        msg,
        agent_id="host-1",
        user_id=1,
        session_key="sk",
        thread_id="thr",
        meta=msg.metadata or {},
    )
    assert "mcp_servers" not in request
    if allowed_tools is None:
        assert "allowed_tools" not in request
    else:
        assert request["allowed_tools"] == allowed_tools
    agent_manager.merge_turn_mcp_servers.assert_not_called()
    agent_manager.prepare_chat_mcp.assert_not_awaited()


@pytest.mark.asyncio
async def test_dashboard_request_trusts_explicit_opt_out() -> None:
    """Dashboard mcp_servers=[] must not re-inject default_open connectors."""
    agent_manager = MagicMock()
    agent_manager.ensure_expert_runtime = AsyncMock()
    agent_manager.merge_turn_mcp_servers = MagicMock(return_value=None)
    agent_manager.prepare_chat_mcp = AsyncMock(return_value=[])
    agent_manager.get_row = MagicMock(return_value=None)
    agent_manager.default_mcp_servers = MagicMock(return_value=[])
    agent_manager.default_knowledge_base_ids = MagicMock(return_value=[])
    agent_manager.providers = MagicMock()
    agent_manager.providers.is_model_ref_usable = MagicMock(return_value=False)
    agent_manager.providers.resolve_explicit_default_model = MagicMock(return_value=None)
    agent_manager.providers.resolve_model_for_multimodal_turn = MagicMock(
        side_effect=lambda ref, **_k: ref
    )
    agent_manager.get_thread_model = MagicMock(return_value=None)

    processor = GlobalProcessor(
        agent_manager=agent_manager,
        thread_registry=MagicMock(),
        audit_repo=MagicMock(),
        agent_repo=MagicMock(get=MagicMock(return_value=MagicMock(default_model=None))),
        user_repo=MagicMock(),
        connector_repo=MagicMock(),
        dispatcher=SlashDispatcher(),
        usage_repo=None,
        gateway=None,
    )

    msg = InboundMessage(
        channel_id="ws",
        channel_type="dashboard",
        tenant_id="agent-1",
        channel_subject=ChannelSubject(subject_id="1"),
        content=[TextContent(text="hi")],
        metadata={"mcp_servers": []},
    )
    request = await processor._build_dashboard_request(
        msg,
        agent_id="agent-1",
        user_id=1,
        session_key="sk",
        thread_id="thr",
        meta=msg.metadata or {},
    )
    assert "mcp_servers" not in request
    agent_manager.merge_turn_mcp_servers.assert_called_once_with(
        1, [], apply_defaults=False, extra_defaults=[], agent_owner_id=None
    )


@pytest.mark.asyncio
async def test_dashboard_request_attaches_knowledge_base_ids_without_prepending() -> None:
    agent_manager = MagicMock()
    agent_manager.ensure_expert_runtime = AsyncMock()
    agent_manager.merge_turn_mcp_servers = MagicMock(return_value=None)
    agent_manager.get_row = MagicMock(return_value=None)
    agent_manager.default_mcp_servers = MagicMock(return_value=[])
    agent_manager.default_knowledge_base_ids = MagicMock(return_value=[])
    agent_manager.providers = MagicMock()
    agent_manager.providers.is_model_ref_usable = MagicMock(return_value=False)
    agent_manager.providers.resolve_explicit_default_model = MagicMock(return_value=None)
    agent_manager.providers.resolve_model_for_multimodal_turn = MagicMock(
        side_effect=lambda ref, **_k: ref
    )
    agent_manager.get_thread_model = MagicMock(return_value=None)

    base = SimpleNamespace(
        id="kb-1",
        owner_user_id=1,
        name="Refund policy",
        description="Retail refund rules",
        default_open=False,
        shared=False,
    )
    processor = GlobalProcessor(
        agent_manager=agent_manager,
        thread_registry=MagicMock(),
        audit_repo=MagicMock(),
        agent_repo=MagicMock(get=MagicMock(return_value=MagicMock(default_model=None))),
        user_repo=MagicMock(),
        connector_repo=MagicMock(),
        knowledge_repo=MagicMock(list_visible=MagicMock(return_value=[base])),
        settings_repo=MagicMock(),
        dispatcher=SlashDispatcher(),
        usage_repo=None,
        gateway=None,
    )
    msg = InboundMessage(
        channel_id="ws",
        channel_type="dashboard",
        tenant_id="agent-1",
        channel_subject=ChannelSubject(subject_id="1"),
        content=[TextContent(text="question")],
        metadata={"knowledge_base_ids": ["kb-1"], "user_is_admin": False},
    )

    request = await processor._build_dashboard_request(
        msg,
        agent_id="agent-1",
        user_id=1,
        session_key="sk",
        thread_id="thr",
        meta=msg.metadata or {},
    )

    content = request["messages"][0].content
    assert content == "question"
    configurable = request.get("configurable") or {}
    assert configurable["knowledge_base_ids"] == ["kb-1"]
    assert configurable["knowledge_base_catalog"] == [
        {
            "id": "kb-1",
            "name": "Refund policy",
            "description": "Retail refund rules",
        }
    ]
    assert configurable["user_is_admin"] is False
    assert "locale" in configurable


@pytest.mark.asyncio
async def test_resolve_turn_mcp_servers_raises_when_prepare_fails() -> None:
    agent_manager = MagicMock()
    agent_manager.ensure_expert_runtime = AsyncMock()
    agent_manager.merge_turn_mcp_servers = MagicMock(return_value=["bad__1"])
    agent_manager.prepare_chat_mcp = AsyncMock(return_value=["bad__1"])
    agent_manager.default_mcp_servers = MagicMock(return_value=[])
    agent_manager.connector_auth_blocked = AsyncMock(return_value=[])

    processor = GlobalProcessor(
        agent_manager=agent_manager,
        thread_registry=MagicMock(),
        audit_repo=MagicMock(),
        agent_repo=MagicMock(),
        user_repo=MagicMock(),
        connector_repo=MagicMock(),
        dispatcher=SlashDispatcher(),
        usage_repo=None,
        gateway=None,
    )

    with pytest.raises(OctopError) as ei:
        await processor._resolve_turn_mcp_servers(
            agent_id="a1",
            user_id=1,
            explicit=None,
        )
    assert ei.value.code == ErrorCode.CONNECTOR_MCP_LOAD_FAILED


@pytest.mark.asyncio
async def test_resolve_turn_mcp_servers_names_connectors_that_need_authorization() -> None:
    blocked = [
        {
            "server": "notion__1",
            "display_name": "Notion",
            "auth_status": "expired",
            "can_authorize": True,
            "target": {"type": "catalog", "kind": "notion", "instance_id": "1"},
        }
    ]
    agent_manager = MagicMock()
    agent_manager.ensure_expert_runtime = AsyncMock()
    agent_manager.merge_turn_mcp_servers = MagicMock(return_value=["notion__1", "ok"])
    agent_manager.prepare_chat_mcp = AsyncMock(return_value=["notion__1"])
    agent_manager.default_mcp_servers = MagicMock(return_value=[])
    agent_manager.connector_auth_blocked = AsyncMock(return_value=blocked)

    processor = GlobalProcessor(
        agent_manager=agent_manager,
        thread_registry=MagicMock(),
        audit_repo=MagicMock(),
        agent_repo=MagicMock(),
        user_repo=MagicMock(),
        connector_repo=MagicMock(),
        dispatcher=SlashDispatcher(),
        usage_repo=None,
        gateway=None,
    )

    with pytest.raises(OctopError) as ei:
        await processor._resolve_turn_mcp_servers(agent_id="a1", user_id=1, explicit=None)

    assert ei.value.code == ErrorCode.CONNECTOR_AUTH_REQUIRED
    assert ei.value.status == 409
    assert ei.value.details["connectors"] == blocked
    agent_manager.connector_auth_blocked.assert_awaited_once_with(1, ["notion__1"])
    assert ei.value.localized_message("zh") == "以下连接器需要授权后才能使用：Notion"
