"""Tests for /model slash command resolution, validation, and persistence (#3357)."""

from __future__ import annotations

import json
from pathlib import Path
from unittest.mock import MagicMock

import pytest

from octop.config import OctopConfig
from octop.infra.agents.manager import AgentManager
from octop.infra.db.migrate import run_migrations
from octop.infra.db.pool import SqlitePool
from octop.infra.db.repos.agents import AgentRepo
from octop.infra.db.repos.providers import ProviderRepo
from octop.infra.db.repos.sessions import SessionRepo
from octop.infra.db.repos.threads import ThreadRepo
from octop.infra.db.repos.users import UserRepo
from octop.infra.db.services import build_shared_services
from octop.infra.gateway.slash import BufferSink, SlashCommand, build_default_dispatcher
from octop.infra.gateway.slash.ctx import SlashCtx
from octop.infra.gateway.slash.dispatcher import SlashDispatcher
from octop.infra.gateway.threads import ThreadRegistry
from octop.infra.utils.paths import PathLayout


def _seed_provider(
    provider_repo: ProviderRepo,
    name: str,
    model_ids: list[str],
    *,
    kind: str = "openai",
    enabled: bool = True,
) -> int:
    pid = provider_repo.create(
        name=name,
        kind=kind,
        base_url="https://api.example.com/v1",
        api_key="sk-test",
        models_json=json.dumps([{"id": mid, "enabled": True} for mid in model_ids]),
    )
    if not enabled:
        provider_repo.update(pid, enabled=False)
    return pid


@pytest.fixture
def env(tmp_path: Path):
    db = SqlitePool(tmp_path / "slash_model.db")
    run_migrations(db)
    UserRepo(db).create(username="u", password_hash="h", role="user")
    agent_repo = AgentRepo(db)
    agent_repo.create(agent_id="a1", user_id=1, name="bot")
    thread_repo = ThreadRepo(db)
    registry = ThreadRegistry(session_repo=SessionRepo(db), thread_repo=thread_repo)
    services = build_shared_services(db=db, paths=PathLayout(tmp_path), config=OctopConfig())
    manager = AgentManager(repos=services.repos, paths=services.paths)
    harness = MagicMock()
    harness.get_thread_model.return_value = None
    manager._harness_manager = harness
    sk = ThreadRegistry.make_key(agent_id="a1", channel_type="ui", channel_subject_id="1")
    ctx = SlashCtx(
        agent_id="a1",
        user_id=1,
        channel_type="ui",
        session_key=sk,
        thread_registry=registry,
        agent_repo=agent_repo,
        agent_manager=manager,
    )
    return ctx, build_default_dispatcher(), manager, services.repos.provider_repo, thread_repo


async def test_model_rejects_unknown_or_disabled_model(
    env: tuple[SlashCtx, SlashDispatcher, AgentManager, ProviderRepo, ThreadRepo],
) -> None:
    ctx, dispatcher, _manager, provider_repo, thread_repo = env
    _seed_provider(provider_repo, "disabled-prov", ["gpt-4o"], enabled=False)
    tid = await ctx.thread_registry.get_or_create_by_key(
        session_key=ctx.session_key,
        agent_id=ctx.agent_id,
        user_id=ctx.user_id,
        channel_type=ctx.channel_type,
    )
    sink = BufferSink()
    await dispatcher.handle(SlashCommand("model", "disabled-prov/gpt-4o"), ctx, sink)
    assert not any(a.get("action") == "set_model" for a in sink.actions)
    row = thread_repo.get(tid)
    assert row is not None
    assert row.model_ref is None
    assert any("disabled-prov/gpt-4o" in line for line in sink.lines)


async def test_model_persists_canonical_ref_and_reads_from_db(
    env: tuple[SlashCtx, SlashDispatcher, AgentManager, ProviderRepo, ThreadRepo],
) -> None:
    ctx, dispatcher, manager, provider_repo, thread_repo = env
    _seed_provider(provider_repo, "openai", ["gpt-4o"])
    tid = await ctx.thread_registry.get_or_create_by_key(
        session_key=ctx.session_key,
        agent_id=ctx.agent_id,
        user_id=ctx.user_id,
        channel_type=ctx.channel_type,
    )
    sink = BufferSink()
    await dispatcher.handle(SlashCommand("model", "openai/gpt-4o"), ctx, sink)
    assert any(
        a.get("action") == "set_model" and a.get("model") == "openai/gpt-4o" for a in sink.actions
    )
    row = thread_repo.get(tid)
    assert row is not None
    assert row.model_ref == "openai/gpt-4o"
    # Even when the in-memory harness override is empty, get_thread_model falls back to DB.
    assert manager.get_thread_model("a1", tid) == "openai/gpt-4o"


async def test_model_parses_provider_with_spaces(
    env: tuple[SlashCtx, SlashDispatcher, AgentManager, ProviderRepo, ThreadRepo],
) -> None:
    ctx, dispatcher, _manager, provider_repo, thread_repo = env
    _seed_provider(provider_repo, "My OpenAI", ["gpt-4o"])
    tid = await ctx.thread_registry.get_or_create_by_key(
        session_key=ctx.session_key,
        agent_id=ctx.agent_id,
        user_id=ctx.user_id,
        channel_type=ctx.channel_type,
    )
    for arg in ("My OpenAI:gpt-4o", "My OpenAI/gpt-4o"):
        sink = BufferSink()
        await dispatcher.handle(SlashCommand("model", arg), ctx, sink)
        assert any(
            a.get("action") == "set_model" and a.get("model") == "My OpenAI/gpt-4o"
            for a in sink.actions
        )
        row = thread_repo.get(tid)
        assert row is not None
        assert row.model_ref == "My OpenAI/gpt-4o"


async def test_model_parses_model_id_with_colons(
    env: tuple[SlashCtx, SlashDispatcher, AgentManager, ProviderRepo, ThreadRepo],
) -> None:
    ctx, dispatcher, _manager, provider_repo, thread_repo = env
    _seed_provider(provider_repo, "ollama", ["qwen2.5:7b"], kind="ollama")
    tid = await ctx.thread_registry.get_or_create_by_key(
        session_key=ctx.session_key,
        agent_id=ctx.agent_id,
        user_id=ctx.user_id,
        channel_type=ctx.channel_type,
    )
    sink = BufferSink()
    await dispatcher.handle(SlashCommand("model", "ollama:qwen2.5:7b"), ctx, sink)
    assert any(
        a.get("action") == "set_model" and a.get("model") == "ollama/qwen2.5:7b"
        for a in sink.actions
    )
    row = thread_repo.get(tid)
    assert row is not None
    assert row.model_ref == "ollama/qwen2.5:7b"


async def test_model_resolves_unique_bare_id(
    env: tuple[SlashCtx, SlashDispatcher, AgentManager, ProviderRepo, ThreadRepo],
) -> None:
    ctx, dispatcher, _manager, provider_repo, thread_repo = env
    _seed_provider(provider_repo, "openai", ["gpt-4o"])
    tid = await ctx.thread_registry.get_or_create_by_key(
        session_key=ctx.session_key,
        agent_id=ctx.agent_id,
        user_id=ctx.user_id,
        channel_type=ctx.channel_type,
    )
    sink = BufferSink()
    await dispatcher.handle(SlashCommand("model", "gpt-4o"), ctx, sink)
    assert any(
        a.get("action") == "set_model" and a.get("model") == "openai/gpt-4o" for a in sink.actions
    )
    row = thread_repo.get(tid)
    assert row is not None
    assert row.model_ref == "openai/gpt-4o"


async def test_model_rejects_ambiguous_bare_id(
    env: tuple[SlashCtx, SlashDispatcher, AgentManager, ProviderRepo, ThreadRepo],
) -> None:
    ctx, dispatcher, _manager, provider_repo, thread_repo = env
    _seed_provider(provider_repo, "prov-a", ["gpt-4o"])
    _seed_provider(provider_repo, "prov-b", ["gpt-4o"])
    tid = await ctx.thread_registry.get_or_create_by_key(
        session_key=ctx.session_key,
        agent_id=ctx.agent_id,
        user_id=ctx.user_id,
        channel_type=ctx.channel_type,
    )
    sink = BufferSink()
    await dispatcher.handle(SlashCommand("model", "gpt-4o"), ctx, sink)
    assert not any(a.get("action") == "set_model" for a in sink.actions)
    row = thread_repo.get(tid)
    assert row is not None
    assert row.model_ref is None
    joined = "\n".join(sink.lines)
    assert "prov-a/gpt-4o" in joined
    assert "prov-b/gpt-4o" in joined


async def test_model_reset_clears_harness_and_db(
    env: tuple[SlashCtx, SlashDispatcher, AgentManager, ProviderRepo, ThreadRepo],
) -> None:
    ctx, dispatcher, manager, provider_repo, thread_repo = env
    _seed_provider(provider_repo, "openai", ["gpt-4o"])
    tid = await ctx.thread_registry.get_or_create_by_key(
        session_key=ctx.session_key,
        agent_id=ctx.agent_id,
        user_id=ctx.user_id,
        channel_type=ctx.channel_type,
    )
    await dispatcher.handle(SlashCommand("model", "openai/gpt-4o"), ctx, BufferSink())
    row = thread_repo.get(tid)
    assert row is not None
    assert row.model_ref == "openai/gpt-4o"

    sink = BufferSink()
    await dispatcher.handle(SlashCommand("model", "reset"), ctx, sink)
    assert any(a.get("action") == "clear_model" for a in sink.actions)
    row = thread_repo.get(tid)
    assert row is not None
    assert row.model_ref is None
    manager._harness_manager.clear_thread_model.assert_called_with("a1", tid)
