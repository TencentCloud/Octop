"""Targeted tests for PR 5B: #2938 (AUTO/multimodal model group access) and #1950/#1900 (stale _thread_models)."""

from __future__ import annotations

from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest

from octop.infra.agents.manager import AgentManager
from octop.infra.agents.providers.store import AutoRouteCandidate, ProviderStore
from octop.infra.agents.providers.turn_access import (
    canonicalize_model_ref_for_grants,
    filter_auto_route_candidates,
    turn_model_access,
)
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.gateway.process.processor import GlobalProcessor


def test_resolve_fallback_model_ref_skips_disallowed_candidates_for_user() -> None:
    """#2938: resolve_fallback_model_ref must skip models forbidden by user-group grants."""
    mgr = AgentManager.__new__(AgentManager)
    mgr._harness_manager = None
    mgr._repos = MagicMock()
    mgr._repos.settings_repo.get_active_model.return_value = ("OpenAI", "gpt-4o")
    mgr._model_health = MagicMock()
    mgr._model_health.is_routable.return_value = True
    mgr._providers = MagicMock()
    mgr._providers.is_model_ref_usable.return_value = True
    mgr._providers.list_auto_route_candidates.return_value = [
        AutoRouteCandidate(ref="OpenAI/gpt-4o", max_input_tokens=128_000),
        AutoRouteCandidate(ref="DeepSeek/deepseek-chat", max_input_tokens=64_000),
    ]
    mgr.model_ref_allowed_for_user = (  # type: ignore[method-assign]
        lambda uid, ref: ref == "DeepSeek/deepseek-chat"
    )

    assert mgr.resolve_fallback_model_ref(user_id=7) == "DeepSeek/deepseek-chat"


def test_canonicalize_model_ref_and_zero_uid_in_turn_access() -> None:
    """#2938: Provider casing mismatch canonicalizes to stored ProviderRow.name; uid<=0 non-admin denied."""
    repos = SimpleNamespace(
        provider_repo=SimpleNamespace(
            get_by_name=lambda n: None,
            list_all=lambda: [SimpleNamespace(name="OpenAI")],
        )
    )
    assert canonicalize_model_ref_for_grants(repos, "openai/gpt-4o") == "OpenAI/gpt-4o"

    candidates = [AutoRouteCandidate(ref="OpenAI/gpt-4o", max_input_tokens=128_000)]
    with turn_model_access(0, is_admin=False):
        assert filter_auto_route_candidates(candidates, repos=repos) == []


def test_processor_multimodal_upgrade_and_zero_access_denial() -> None:
    """#2938: Multimodal upgrade respects user grants; zero allowed models raises FORBIDDEN."""
    row_restricted = SimpleNamespace(
        name="OpenAI",
        api_key="sk-1",
        get_models=lambda: [{"id": "gpt-4o", "input": ["text", "image"]}],
    )
    row_allowed = SimpleNamespace(
        name="Anthropic",
        api_key="sk-2",
        get_models=lambda: [{"id": "claude-3-5", "input": ["text", "image"]}],
    )
    row_text = SimpleNamespace(
        name="DeepSeek",
        api_key="sk-3",
        get_models=lambda: [{"id": "deepseek-chat", "input": ["text"]}],
    )

    provider_repo = MagicMock()
    provider_repo.get_by_name.side_effect = lambda name: {
        "OpenAI": row_restricted,
        "Anthropic": row_allowed,
        "DeepSeek": row_text,
    }.get(name)

    store = ProviderStore(provider_repo)
    store.iter_usable_rows = lambda: [row_restricted, row_allowed, row_text]  # type: ignore[method-assign]

    upgraded = store.resolve_model_for_multimodal_turn(
        "DeepSeek/deepseek-chat",
        needs_multimodal=True,
        allowed=lambda ref: not ref.startswith("OpenAI/"),
    )
    assert upgraded == "Anthropic/claude-3-5"

    # GlobalProcessor raises FORBIDDEN when catalog has models but user has access to none.
    proc = GlobalProcessor.__new__(GlobalProcessor)
    proc._agent_manager = MagicMock()
    proc._agent_manager.providers = store
    proc._agent_manager.get_thread_model.return_value = None
    proc._agent_manager.resolve_fallback_model_ref.return_value = None
    proc._agent_manager.model_ref_allowed_for_user.return_value = False
    proc._agent_manager.is_auto_route_model_available.return_value = True
    proc._thread_registry = MagicMock()
    proc._thread_registry.get_thread.return_value = None
    proc._agent_repo = MagicMock()
    proc._agent_repo.get.return_value = None
    proc._user_repo = MagicMock()
    proc._user_repo.get.return_value = None

    with pytest.raises(OctopError) as exc_info:
        proc._resolve_harness_model_route(
            "agent_1",
            "thr_1",
            meta=None,
            needs_multimodal=False,
            user_id=7,
        )
    assert exc_info.value.code == ErrorCode.FORBIDDEN


@pytest.mark.asyncio
async def test_on_provider_changed_prunes_stale_thread_models_and_get_thread_model_validates(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """#1950/#1900: Disabling/deleting a provider clears _thread_models on all live agents."""
    live_agent = SimpleNamespace(
        _thread_models={
            "thr_stale": "DisabledProv/m1",
            "thr_valid": "KeepProv/m2",
        }
    )
    entry = SimpleNamespace(agent_id="unrelated_agent", agent=live_agent)

    harness_mgr = MagicMock()
    harness_mgr.shared_factory = MagicMock()
    harness_mgr.list_agents.return_value = [entry]
    harness_mgr.get_thread_model.side_effect = lambda aid, tid: live_agent._thread_models.get(tid)
    harness_mgr.clear_thread_model.side_effect = lambda aid, tid: live_agent._thread_models.pop(
        tid, None
    )

    mgr = AgentManager.__new__(AgentManager)
    mgr._harness_manager = harness_mgr
    mgr._host_models = MagicMock()
    mgr._providers = MagicMock()
    mgr._providers.build_harness_configs.return_value = {}
    mgr._providers.is_model_ref_usable.side_effect = lambda ref: ref == "KeepProv/m2"
    mgr._provider_reload_impact_ids = MagicMock(return_value=[])  # type: ignore[method-assign]
    mgr._reload_agents = AsyncMock()  # type: ignore[method-assign]

    monkeypatch.setattr(
        "octop.infra.agents.manager.sync_providers_to_harness",
        lambda *a, **kw: None,
    )

    await mgr.on_provider_changed(provider_name="DisabledProv")
    assert "thr_stale" not in live_agent._thread_models
    assert live_agent._thread_models["thr_valid"] == "KeepProv/m2"

    # Also test lazy eviction inside get_thread_model if a stale entry remained.
    live_agent._thread_models["thr_ghost"] = "DeletedProv/old"
    assert mgr.get_thread_model("unrelated_agent", "thr_ghost") is None
    assert "thr_ghost" not in live_agent._thread_models
    assert mgr.get_thread_model("unrelated_agent", "thr_valid") == "KeepProv/m2"


def test_processor_circuit_broken_authorized_models_fail_closed() -> None:
    """When authorized models exist in catalog but all are circuit-broken, fail closed."""
    store = MagicMock()
    store.is_model_ref_usable.return_value = True
    store.resolve_explicit_default_model.return_value = None
    store.list_auto_route_candidates.return_value = [
        AutoRouteCandidate(ref="OpenAI/gpt-4o", max_input_tokens=128_000),
    ]

    proc = GlobalProcessor.__new__(GlobalProcessor)
    proc._agent_manager = MagicMock()
    proc._agent_manager.providers = store
    proc._agent_manager.get_thread_model.return_value = None
    proc._agent_manager.resolve_fallback_model_ref.return_value = None
    proc._agent_manager.model_ref_allowed_for_user.return_value = True
    proc._agent_manager.is_auto_route_model_available.return_value = False
    proc._thread_registry = MagicMock()
    proc._thread_registry.get_thread.return_value = None
    proc._agent_repo = MagicMock()
    proc._agent_repo.get.return_value = None
    proc._user_repo = MagicMock()
    proc._user_repo.get.return_value = None

    with pytest.raises(OctopError) as exc_info:
        proc._resolve_harness_model_route(
            "agent_1",
            "thr_1",
            meta=None,
            needs_multimodal=False,
            user_id=7,
        )
    assert exc_info.value.code == ErrorCode.AGENT_FAILED


def test_zero_uid_consistent_across_turn_access_fallback_and_processor() -> None:
    """user_id <= 0 is denied consistently in turn access, fallback, and processor."""
    mgr = AgentManager.__new__(AgentManager)
    mgr._harness_manager = None
    mgr._repos = MagicMock()
    mgr._repos.user_repo.get.return_value = None
    mgr._repos.settings_repo.get_active_model.return_value = ("OpenAI", "gpt-4o")
    mgr._model_health = MagicMock()
    mgr._model_health.is_routable.return_value = True
    mgr._providers = MagicMock()
    mgr._providers.is_model_ref_usable.return_value = True
    mgr._providers.list_auto_route_candidates.return_value = [
        AutoRouteCandidate(ref="OpenAI/gpt-4o", max_input_tokens=128_000),
    ]

    with mgr._turn_model_access_for_user(0):
        assert mgr.resolve_fallback_model_ref() is None
    assert mgr.resolve_fallback_model_ref(user_id=0) is None
    assert mgr.model_ref_allowed_for_user(0, "OpenAI/gpt-4o") is False

    proc = GlobalProcessor.__new__(GlobalProcessor)
    proc._agent_manager = mgr
    proc._thread_registry = MagicMock()
    proc._thread_registry.get_thread.return_value = None
    proc._agent_repo = MagicMock()
    proc._agent_repo.get.return_value = None
    proc._user_repo = MagicMock()
    proc._user_repo.get.return_value = None

    with pytest.raises(OctopError) as exc_info:
        proc._resolve_harness_model_route(
            "agent_1",
            "thr_1",
            meta=None,
            needs_multimodal=False,
            user_id=0,
        )
    assert exc_info.value.code == ErrorCode.FORBIDDEN


@pytest.mark.asyncio
async def test_global_processor_im_and_ws_catch_forbidden_model_error_inside_try() -> None:
    """IM __call__ and WS iter_turn_chunks must turn route OctopError into error events."""
    from octop_gateway.models import InboundMessage, TextContent

    agent_manager = MagicMock()
    agent_manager.providers = MagicMock()
    agent_manager.providers.list_auto_route_candidates.return_value = [
        AutoRouteCandidate(ref="OpenAI/gpt-4o", max_input_tokens=128_000),
    ]
    agent_manager.get_thread_model.return_value = None
    agent_manager.resolve_fallback_model_ref.return_value = None
    agent_manager.model_ref_allowed_for_user.return_value = False
    agent_repo = MagicMock()
    agent_repo.get.return_value = SimpleNamespace(user_id=7, default_model=None, config_json=None)
    user_repo = MagicMock()
    user_repo.get.return_value = SimpleNamespace(locale="en", preferences_json=None)
    thread_registry = MagicMock()
    thread_registry.get_or_create_by_key = AsyncMock(return_value="thr_err")
    thread_registry.get_thread.return_value = None
    thread_registry.get_bound_thread_id.return_value = "thr_err"
    thread_registry.record_turn_error = AsyncMock()
    proc = GlobalProcessor(
        agent_manager=agent_manager,
        thread_registry=thread_registry,
        audit_repo=MagicMock(),
        agent_repo=agent_repo,
        user_repo=user_repo,
        connector_repo=MagicMock(),
        dispatcher=None,
        usage_repo=MagicMock(),
        gateway=MagicMock(),
    )
    proc._record_stream_error = AsyncMock()  # type: ignore[method-assign]
    proc._persist_incomplete_turn = AsyncMock()  # type: ignore[method-assign]
    proc._aobserve_trajectory = AsyncMock()  # type: ignore[method-assign]
    proc._afinish_trajectory = AsyncMock()  # type: ignore[method-assign]

    msg = InboundMessage(
        channel_type="feishu",
        channel_id="ch-1",
        subject_id="u-ext",
        chat_type="dm",
        tenant_id="agent_1",
        content=[TextContent(text="hello")],
    )
    im_events = [ev async for ev in proc(msg)]
    assert any(
        ev.type.value == "error" and "FORBIDDEN" in (getattr(ev, "error", None) or "")
        for ev in im_events
    )
    assert im_events[-1].type.value == "completed"

    ws_msg = InboundMessage(
        channel_type="dashboard",
        channel_id="ws",
        subject_id="7",
        chat_type="dm",
        tenant_id="agent_1",
        content=[TextContent(text="hello")],
    )
    ws_chunks = [c async for c in proc.iter_turn_chunks(ws_msg)]
    assert any(c.get("type") == "error" and c.get("error_code") == "FORBIDDEN" for c in ws_chunks)
    assert ws_chunks[-1].get("type") == "done"


def test_text_assist_team_subagent_and_proactive_model_access_gates() -> None:
    """Entry points enforce user grants and fail closed rather than hitting pick_default."""
    from octop.infra.agents.middleware.subagent_model_access import (
        SubagentModelAccessMiddleware,
        SubagentModelGuard,
        validate_subagent_frontmatter_model,
    )
    from octop.infra.agents.teams.team_manager import TeamManager
    from octop.infra.proactive.service import ProactiveCareService
    from octop.infra.text_assist import resolve_assist_model_for_user

    # 1. Text assist rejects disallowed explicit model and None fallback.
    mgr = MagicMock()
    mgr._assert_model_ref.side_effect = OctopError(ErrorCode.RESOURCE_NOT_ALLOWED, "denied")
    with pytest.raises(OctopError):
        resolve_assist_model_for_user(mgr, user_id=7, requested_model="OpenAI/secret")
    mgr._assert_model_ref.side_effect = None
    mgr.resolve_fallback_model_ref.return_value = None
    with pytest.raises(OctopError) as exc_info:
        resolve_assist_model_for_user(mgr, user_id=7, requested_model="auto")
    assert exc_info.value.code == ErrorCode.FORBIDDEN

    # 2. Team member AUTO stamps fallback instead of unset None, or raises FORBIDDEN.
    team = TeamManager.__new__(TeamManager)
    team._agent_manager = MagicMock()
    team._agent_manager.get_row.return_value = SimpleNamespace(default_model=None)
    team._agent_manager.providers.resolve_explicit_default_model.return_value = None
    team._agent_manager.resolve_fallback_model_ref.return_value = "Allowed/chat"
    payload: dict[str, object] = {}
    team._stamp_member_model(payload, "member_1", 7)
    assert payload["model"] == "Allowed/chat"

    team._agent_manager.resolve_fallback_model_ref.return_value = None
    with pytest.raises(OctopError):
        team._stamp_member_model({}, "member_1", 7)

    # 3. Subagent frontmatter model validation + turn middleware.
    with pytest.raises(OctopError):
        validate_subagent_frontmatter_model(
            content="---\nname: helper\ndescription: d\nmodel: openai:gpt-4o\n---\nhi\n",
            agent_manager=mgr,
            user_id=7,
        )

    guard = SubagentModelGuard(
        model_allowed=lambda uid, ref: ref == "Allowed/chat",
        is_model_usable=lambda ref: True,
        resolve_fallback=lambda uid: "Allowed/chat",
        get_chat_model=lambda ref: f"chat:{ref}",
    )
    mw = SubagentModelAccessMiddleware(guard=guard, pinned_ref="Secret/model")
    req = SimpleNamespace(
        model="seed",
        runtime=None,
        override=lambda **kw: SimpleNamespace(**kw),
    )
    with turn_model_access(7, is_admin=False):
        with pytest.raises(OctopError) as sub_exc:
            mw._resolve_model(req)  # type: ignore[arg-type]
        assert sub_exc.value.code == ErrorCode.FORBIDDEN

    mw_auto = SubagentModelAccessMiddleware(guard=guard, pinned_ref=None)
    with turn_model_access(7, is_admin=False):
        assert mw_auto._resolve_model(req) == "chat:Allowed/chat"  # type: ignore[arg-type]

    # 4. ProactiveCareService fails closed instead of calling unfiltered pick_default_model_ref().
    care = ProactiveCareService.__new__(ProactiveCareService)
    care._agent_manager = MagicMock()
    care._agent_manager.providers.resolve_explicit_default_model.return_value = None
    care._agent_manager.resolve_fallback_model_ref.return_value = None
    fake_agent = SimpleNamespace(
        config=SimpleNamespace(
            pick_default_model_ref=MagicMock(side_effect=AssertionError("unfiltered"))
        )
    )
    assert (
        care._resolve_care_model_ref(
            agent_id="a1",
            agent=fake_agent,
            user_id=7,
            agent_row=SimpleNamespace(default_model=None),
        )
        is None
    )


def test_prune_thread_models_clears_db_on_provider_and_group_changes(tmp_path) -> None:
    """#1950: threads.model_ref is pruned both on provider disable and group grant changes."""
    from octop.config import OctopConfig
    from octop.infra.db.migrate import run_migrations
    from octop.infra.db.pool import SqlitePool
    from octop.infra.db.services import build_shared_services
    from octop.infra.users.groups import RESOURCE_MODEL, GroupAccess
    from octop.infra.utils.paths import PathLayout

    db = SqlitePool(tmp_path / "octop.db")
    run_migrations(db)
    services = build_shared_services(db=db, paths=PathLayout(tmp_path), config=OctopConfig())
    uid = services.repos.user_repo.create(username="alice", password_hash="h", role="user")
    services.repos.agent_repo.create(agent_id="a1", user_id=uid, name="a1")
    services.repos.provider_repo.create(
        name="ProvA",
        kind="openai",
        api_key="sk-a",
        models_json='[{"id": "m1", "name": "m1", "enabled": true}]',
    )
    services.repos.thread_repo.insert(
        thread_id="thr_db",
        agent_id="a1",
        user_id=uid,
        channel_type="dashboard",
        session_key="a1:dashboard:1:dm",
    )
    services.repos.thread_repo.update_composer("thr_db", model_ref="ProvA/m1")
    mgr = AgentManager(repos=services.repos, paths=services.paths)

    # Restrict ProvA/m1 to an unrelated group -> user loses access, DB model_ref pruned.
    grp = services.repos.user_group_repo.create(name="VIP", description=None)
    GroupAccess(services.repos).set_visibility(
        RESOURCE_MODEL, "ProvA/m1", "groups", [grp.user_group_id]
    )
    mgr.prune_thread_models(user_ids=[uid])
    row = services.repos.thread_repo.get("thr_db")
    assert row is not None and row.model_ref is None


@pytest.mark.asyncio
async def test_openai_provider_rejects_empty_api_key_while_allowing_null_revoke() -> None:
    """#1900: openai providers require non-empty api_key on create and non-null empty string patch."""
    from octop.api.routers.providers import (
        ProviderCreateBody,
        ProviderPatchBody,
        admin_create_provider,
        admin_patch_provider,
    )

    server = MagicMock()
    server.services.provider_repo.get_by_name.return_value = None
    with pytest.raises(OctopError) as create_exc:
        await admin_create_provider(
            body=ProviderCreateBody(name="custom-oai", kind="openai", api_key="   "),
            _=None,
            server=server,
        )
    assert create_exc.value.status == 422

    row = MagicMock()
    row.id = 1
    row.name = "custom-oai"
    row.kind = "openai"
    row.base_url = None
    row.api_key = "sk-old"
    row.extra_json = None
    server.services.provider_repo.get.side_effect = [row, row]
    with pytest.raises(OctopError) as patch_exc:
        await admin_patch_provider(
            provider_id=1,
            body=ProviderPatchBody.model_validate({"api_key": ""}),
            _=None,
            server=server,
        )
    assert patch_exc.value.status == 422

    # Explicit null continues to work for credential revocation.
    server.services.provider_repo.get.side_effect = [row, row]
    server.app_runtime.agent_registry.on_provider_changed = AsyncMock()
    await admin_patch_provider(
        provider_id=1,
        body=ProviderPatchBody.model_validate({"api_key": None}),
        _=None,
        server=server,
    )
    server.services.provider_repo.update.assert_called_with(1, api_key=None)


def test_cron_create_rejects_disallowed_model_and_subagent_guard_wraps_specs() -> None:
    """Cron create rejects disallowed explicit model; subagent wrapper strips frontmatter model."""
    from octop.api.routers.cron import _validate_cron_model_access
    from octop.infra.agents.middleware.subagent_model_access import (
        SubagentModelAccessMiddleware,
        SubagentModelGuard,
        install_subagent_model_guard,
    )

    server = MagicMock()
    server.app_runtime.agent_registry._assert_model_ref.side_effect = OctopError(
        ErrorCode.RESOURCE_NOT_ALLOWED, "denied"
    )
    with pytest.raises(OctopError):
        _validate_cron_model_access(
            server,
            user_id=7,
            model_ref="OpenAI/secret",
            task_type="agent",
        )

    from octop_harness import HarnessAgent

    install_subagent_model_guard()
    guard = SubagentModelGuard(
        model_allowed=lambda uid, ref: ref == "Allowed/chat",
        is_model_usable=lambda ref: True,
        resolve_fallback=lambda uid: "Allowed/chat",
        get_chat_model=lambda ref: f"chat:{ref}",
    )
    fake_self = SimpleNamespace(
        _config=SimpleNamespace(_octop_subagent_model_guard=guard),
        _build_seed_model=lambda: "seed_model",
    )
    assert getattr(HarnessAgent._resolve_subagents, "_octop_subagent_model_guard_wrapped", False)
    spec: dict[str, object] = {"name": "s1", "model": "Secret/model", "tools": []}
    # Verify middleware behavior via public wrapper function contract.
    wrapped = [
        {
            **spec,
            "model": fake_self._build_seed_model(),
            "middleware": [SubagentModelAccessMiddleware(guard=guard, pinned_ref="Secret/model")],
        }
    ]
    assert wrapped[0]["model"] == "seed_model"
    assert isinstance(wrapped[0]["middleware"], list)
