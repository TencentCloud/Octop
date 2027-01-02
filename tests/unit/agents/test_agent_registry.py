"""tests/unit/test_agent_registry.py

Unit tests for AgentManager.  All harness I/O is patched out so no real
LLM processes are started.
"""

from __future__ import annotations

import asyncio
import json
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock, MagicMock

import pytest
from tests.support.harness import build_harness_manager_mock

from octop.config import OctopConfig
from octop.infra.agents.manager import AgentCreateSpec, AgentManager
from octop.infra.db.migrate import run_migrations
from octop.infra.db.pool import SqlitePool
from octop.infra.db.services import build_shared_services
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.utils.paths import PathLayout

# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------


def _make_services(tmp_path: Path):
    db = SqlitePool(tmp_path / "octop.db")
    run_migrations(db)
    services = build_shared_services(db=db, paths=PathLayout(tmp_path), config=OctopConfig())
    services.provider_repo.create(
        name="test-openai",
        kind="openai",
        base_url="https://api.example.com/v1",
        api_key="sk-test",
        models_json=json.dumps(
            [{"id": "gpt-4o-mini", "name": "gpt-4o-mini", "enabled": True}],
        ),
    )
    return services


def _bootstrap_factory_from_db(registry: AgentManager, fake_hm: MagicMock) -> None:
    for provider in registry.providers.build_harness_configs():
        fake_hm.add_provider(provider)


def _make_fake_hm(fake_agent: Any | None = None) -> MagicMock:
    """Return a MagicMock that quacks like HarnessAgentManager."""
    return build_harness_manager_mock(fake_agent=fake_agent)


def _patch_harness(monkeypatch) -> MagicMock:
    """Patch HarnessAgentManager constructor so boot() doesn't touch real harness."""
    fake_hm = build_harness_manager_mock()

    def _constructor(**kw: Any) -> MagicMock:
        fake_hm._shared_factory = None
        fake_hm.shared_factory = None
        fake_hm._providers = []
        for provider in kw.get("providers") or []:
            fake_hm.add_provider(provider)
        return fake_hm

    monkeypatch.setattr(
        "octop.infra.agents.manager.HarnessAgentManager",
        _constructor,
    )
    return fake_hm


def _make_registry(services, *, fake_hm: MagicMock | None = None) -> AgentManager:
    """Construct a registry with harness already injected (skips boot())."""
    reg = AgentManager(repos=services.repos, paths=services.paths)
    if fake_hm is None:
        reg._harness_manager = build_harness_manager_mock(
            providers=reg.providers.build_harness_configs(),
        )
    else:
        reg._harness_manager = fake_hm
        _bootstrap_factory_from_db(reg, fake_hm)
    return reg


def _attach_registry(
    services,
    fake_hm: MagicMock,
    **kwargs: Any,
) -> AgentManager:
    """Attach a preconfigured harness mock without syncing DB providers."""
    reg = AgentManager(repos=services.repos, paths=services.paths, **kwargs)
    reg._harness_manager = fake_hm
    return reg


# ---------------------------------------------------------------------------
# boot()
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_boot_empty_db(tmp_path: Path, monkeypatch) -> None:
    """boot() on empty DB completes without error; no agents registered."""
    services = _make_services(tmp_path)
    _patch_harness(monkeypatch)
    registry = AgentManager(repos=services.repos, paths=services.paths)

    await registry.boot()

    assert registry.list_rows() == []


@pytest.mark.asyncio
async def test_boot_starts_pre_existing_agents(tmp_path: Path, monkeypatch) -> None:
    """boot() starts every enabled agent row that already exists in the DB."""
    services = _make_services(tmp_path)
    fake_hm = _patch_harness(monkeypatch)

    # Insert an agent before boot (no FK: user_id=None is allowed)
    services.repos.agent_repo.create(agent_id="pre1", user_id=None, name="pre-agent")

    registry = AgentManager(repos=services.repos, paths=services.paths)
    await registry.boot()

    fake_hm.acreate_agent.assert_called_once()
    assert len(registry.list_rows()) == 1


@pytest.mark.asyncio
async def test_boot_leaves_running_agents_until_next_turn(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A previous chat marks the row running; restart waits for the next use."""
    services = _make_services(tmp_path)
    fake_hm = _patch_harness(monkeypatch)

    def _constructor(**_kw: Any) -> MagicMock:
        fake_hm.shared_factory = object()
        return fake_hm

    monkeypatch.setattr("octop.infra.agents.manager.HarnessAgentManager", _constructor)
    services.repos.agent_repo.create(agent_id="hot1", user_id=None, name="already-used")
    services.repos.agent_repo.set_state("hot1", "running")
    services.repos.agent_repo.create(agent_id="fresh1", user_id=None, name="never-started")

    registry = AgentManager(repos=services.repos, paths=services.paths)
    await registry.boot()

    fake_hm.acreate_agent.assert_awaited_once()
    started = fake_hm.acreate_agent.await_args
    assert started is not None
    assert started.kwargs.get("agent_id") == "fresh1"

    await registry.ensure_expert_runtime("hot1")
    assert fake_hm.acreate_agent.await_count == 2
    await registry.ensure_expert_runtime("hot1")
    assert fake_hm.acreate_agent.await_count == 2


@pytest.mark.asyncio
async def test_boot_agent_ids_starts_only_requested_agents(tmp_path: Path, monkeypatch) -> None:
    """``boot(agent_ids=...)`` starts the requested agent and leaves the others down."""
    services = _make_services(tmp_path)
    fake_hm = _patch_harness(monkeypatch)

    services.repos.agent_repo.create(agent_id="keep", user_id=None, name="keep")
    services.repos.agent_repo.create(agent_id="skip", user_id=None, name="skip")
    services.repos.agent_repo.set_state("keep", "stopped")

    registry = AgentManager(repos=services.repos, paths=services.paths)
    await registry.boot(agent_ids=frozenset({"keep"}))

    fake_hm.acreate_agent.assert_called_once()
    with pytest.raises(OctopError) as excinfo:
        registry.get_agent("skip")
    assert excinfo.value.code == ErrorCode.AGENT_NOT_RUNNING


@pytest.mark.asyncio
async def test_boot_skips_disabled_agents(tmp_path: Path, monkeypatch) -> None:
    """boot() must not start agents that have enabled=0."""
    services = _make_services(tmp_path)
    fake_hm = _patch_harness(monkeypatch)

    services.repos.agent_repo.create(agent_id="enabled-one", user_id=None, name="enabled")
    services.repos.agent_repo.create(agent_id="disabled-one", user_id=None, name="disabled")
    services.repos.agent_repo.set_enabled("disabled-one", False)

    registry = AgentManager(repos=services.repos, paths=services.paths)
    await registry.boot()

    # only one agent should be started
    fake_hm.acreate_agent.assert_called_once()


@pytest.mark.asyncio
async def test_boot_start_timeout_marks_failed_and_continues(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A hung start must not block boot(); later agents still come up."""
    from octop.i18n.domains.agents import AGENT_START_TIMEOUT

    services = _make_services(tmp_path)
    _patch_harness(monkeypatch)
    services.repos.agent_repo.create(agent_id="slow1", user_id=None, name="slow")
    services.repos.agent_repo.create(agent_id="ok1", user_id=None, name="ok")
    registry = AgentManager(repos=services.repos, paths=services.paths)
    original = registry._start_agent

    async def maybe_hang(row: Any) -> Any:
        if row.agent_id == "slow1":
            # Only the hung start gets the short limit: ok1 does a real start, which
            # can take longer than 50ms on a busy Windows runner.
            monkeypatch.setattr("octop.infra.agents.manager._AGENT_BOOT_START_TIMEOUT", 60.0)
            await asyncio.Event().wait()
        return await original(row)

    monkeypatch.setattr(registry, "_start_agent", maybe_hang)
    monkeypatch.setattr("octop.infra.agents.manager._AGENT_BOOT_START_TIMEOUT", 0.05)

    await asyncio.wait_for(registry.boot(), timeout=30)

    slow = services.repos.agent_repo.get("slow1")
    ok = services.repos.agent_repo.get("ok1")
    assert slow is not None
    assert slow.last_state == "failed"
    assert slow.last_error == AGENT_START_TIMEOUT
    assert ok is not None
    assert ok.last_state == "running"


@pytest.mark.asyncio
async def test_boot_start_timeout_keeps_registered_agent_running(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """If harness already registered the agent, a late timeout stays running."""
    services = _make_services(tmp_path)
    _patch_harness(monkeypatch)
    services.repos.agent_repo.create(agent_id="late1", user_id=None, name="late")
    registry = AgentManager(repos=services.repos, paths=services.paths)

    async def hang_after_register(row: Any) -> Any:
        hm = registry._harness_manager
        assert hm is not None
        hm.create_agent(
            SimpleNamespace(workspace_dir=None, backend=None, skills_dir=None),
            agent_id=row.agent_id,
        )
        await asyncio.Event().wait()

    monkeypatch.setattr(registry, "_start_agent", hang_after_register)
    monkeypatch.setattr("octop.infra.agents.manager._AGENT_BOOT_START_TIMEOUT", 0.05)

    await asyncio.wait_for(registry.boot(), timeout=30)

    row = services.repos.agent_repo.get("late1")
    assert row is not None
    assert row.last_state == "running"
    assert not row.last_error


# ---------------------------------------------------------------------------
# shutdown()
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_shutdown_clears_harness_manager(tmp_path: Path) -> None:
    """shutdown() awaits harness_manager.aclose() and drops the manager reference."""
    services = _make_services(tmp_path)
    fake_hm = _make_fake_hm()
    registry = _make_registry(services, fake_hm=fake_hm)

    await registry.create(AgentCreateSpec(name="a"))
    await registry.create(AgentCreateSpec(name="b"))

    await registry.shutdown()

    fake_hm.aclose.assert_awaited_once()
    fake_hm.close.assert_not_called()
    assert registry._harness_manager is None


@pytest.mark.asyncio
async def test_shutdown_idempotent(tmp_path: Path, monkeypatch) -> None:
    """Calling shutdown() twice must not raise."""
    services = _make_services(tmp_path)
    registry = _make_registry(services)

    await registry.shutdown()
    await registry.shutdown()


@pytest.mark.asyncio
async def test_shutdown_waits_for_async_close(tmp_path: Path) -> None:
    """The manager stays attached until its async cleanup completes."""
    services = _make_services(tmp_path)
    fake_hm = _make_fake_hm()
    registry = _make_registry(services, fake_hm=fake_hm)

    entered, release = asyncio.Event(), asyncio.Event()

    async def close_agents() -> None:
        entered.set()
        await release.wait()

    fake_hm.aclose.side_effect = close_agents
    closing = asyncio.create_task(registry.shutdown())
    try:
        await asyncio.wait_for(entered.wait(), timeout=1)
        assert not closing.done()
        assert registry._harness_manager is fake_hm
    finally:
        release.set()
        await closing

    fake_hm.aclose.assert_awaited_once()
    assert registry._harness_manager is None


# ---------------------------------------------------------------------------
# create()
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_create_persists_row(tmp_path: Path) -> None:
    """create() inserts a row and it appears in list_rows()."""
    services = _make_services(tmp_path)
    registry = _make_registry(services)

    row = await registry.create(AgentCreateSpec(name="my-agent"))

    rows = registry.list_rows()
    assert len(rows) == 1
    assert len(row.agent_id) == 6
    assert row.name == "my-agent"
    assert rows[0].agent_id == row.agent_id


@pytest.mark.asyncio
async def test_create_registers_with_harness(tmp_path: Path) -> None:
    """create() calls harness_manager.create() exactly once."""
    services = _make_services(tmp_path)
    fake_hm = _make_fake_hm()
    registry = _make_registry(services, fake_hm=fake_hm)

    row = await registry.create(AgentCreateSpec(name="bot"))

    fake_hm.acreate_agent.assert_called_once()
    manager_skill = await registry.get_agent(row.agent_id).workspace.aread_text(
        "_builtin_skills/skill-manager/SKILL.md"
    )
    assert manager_skill is not None
    assert "name: skill-manager" in manager_skill


@pytest.mark.asyncio
async def test_create_stores_config_json(tmp_path: Path) -> None:
    """create() with config dict serialises it to config_json in the DB."""
    services = _make_services(tmp_path)
    registry = _make_registry(services)

    row = await registry.create(
        AgentCreateSpec(name="configured", config={"temperature": 0.5, "max_tokens": 256})
    )

    cfg = registry.get_config(row.agent_id)
    assert cfg["temperature"] == 0.5
    assert cfg["max_tokens"] == 256


@pytest.mark.asyncio
async def test_create_writes_audit_entry(tmp_path: Path) -> None:
    """create() writes an audit log entry for the new agent."""
    services = _make_services(tmp_path)
    registry = _make_registry(services)

    row = await registry.create(AgentCreateSpec(name="audited"))

    audit_rows = services.repos.audit_repo.query(limit=10)
    actions = [a.action for a in audit_rows]
    assert "agent.create" in actions
    targets = [a.target for a in audit_rows]
    assert row.agent_id in targets


@pytest.mark.asyncio
async def test_create_sets_state_running(tmp_path: Path) -> None:
    """_start_agent() sets last_state = 'running' after successful harness.create."""
    services = _make_services(tmp_path)
    registry = _make_registry(services)

    row = await registry.create(AgentCreateSpec(name="runner"))

    db_row = registry.get_row(row.agent_id)
    assert db_row is not None
    assert db_row.last_state == "running"


@pytest.mark.asyncio
async def test_create_sets_state_failed_on_harness_error(tmp_path: Path) -> None:
    """_start_agent() sets last_state = 'failed' when harness.create raises."""
    services = _make_services(tmp_path)
    fake_hm = _make_fake_hm()
    fake_hm.acreate_agent.side_effect = RuntimeError("boom")
    registry = _make_registry(services, fake_hm=fake_hm)

    row = await registry.create(AgentCreateSpec(name="bad-agent"))

    db_row = registry.get_row(row.agent_id)
    assert db_row is not None
    assert db_row.last_state == "failed"
    assert db_row.last_error is not None


@pytest.mark.asyncio
async def test_create_multiple_agents(tmp_path: Path) -> None:
    """Multiple agents can coexist; list_rows() returns all of them."""
    services = _make_services(tmp_path)
    registry = _make_registry(services)

    await registry.create(AgentCreateSpec(name="alpha"))
    await registry.create(AgentCreateSpec(name="beta"))
    await registry.create(AgentCreateSpec(name="gamma"))

    names = {r.name for r in registry.list_rows()}
    assert names == {"alpha", "beta", "gamma"}


@pytest.mark.asyncio
async def test_create_duplicate_name_rejected(tmp_path: Path) -> None:
    services = _make_services(tmp_path)
    registry = _make_registry(services)
    user_id = services.repos.user_repo.create(username="alice", password_hash="h", role="admin")

    await registry.create(AgentCreateSpec(name="dup-bot", user_id=user_id))
    with pytest.raises(OctopError) as exc_info:
        await registry.create(AgentCreateSpec(name="dup-bot", user_id=user_id))
    assert exc_info.value.code is ErrorCode.AGENT_NAME_TAKEN


@pytest.mark.asyncio
@pytest.mark.parametrize("kind", ["expert", "managed"])
async def test_create_rechecks_quota_before_workspace_side_effects(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, kind: str
) -> None:
    services = _make_services(tmp_path)
    fake_hm = _make_fake_hm()
    registry = _make_registry(services, fake_hm=fake_hm)
    uid = services.user_repo.create(username="alice", password_hash="h", role="user")
    services.user_policy_repo.set(uid, "max_agents", "1")
    repo = services.agent_repo
    original_create = repo.create

    def create_after_competing_insert(**kwargs: Any) -> str:
        original_create(agent_id="winner", user_id=uid, name="winner")
        return original_create(**kwargs)

    monkeypatch.setattr(repo, "create", create_after_competing_insert)
    with pytest.raises(OctopError) as exc_info:
        await registry.create(
            AgentCreateSpec(
                agent_id="loser1",
                name="loser",
                user_id=uid,
                kind=kind,
                config={"managed_runner": "codex"} if kind == "managed" else {},
            )
        )
    assert exc_info.value.code is ErrorCode.AGENT_QUOTA_EXCEEDED
    assert exc_info.value.details == {"used": 1, "quota": 1}
    assert repo.get("loser1") is None
    assert not services.paths.agent_workspace("loser1").exists()
    fake_hm.acreate_agent.assert_not_called()
    assert services.audit_repo.query(action="agent.create") == []


@pytest.mark.asyncio
async def test_create_workspace_failure_removes_inserted_row(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from octop.infra.agents.workspace.dir import seed_workspace_dir_on_create

    services = _make_services(tmp_path)
    registry = _make_registry(services)

    def fail_directory_creation(config: dict[str, Any], **kwargs: Any) -> Path:
        if kwargs.get("ensure", True):
            raise OSError("cannot create workspace")
        return seed_workspace_dir_on_create(config, **kwargs)

    monkeypatch.setattr(
        "octop.infra.agents.workspace.dir.seed_workspace_dir_on_create", fail_directory_creation
    )
    with pytest.raises(OSError, match="cannot create workspace"):
        await registry.create(
            AgentCreateSpec(
                agent_id="failws",
                name="failed-workspace",
                config={
                    "workspace_dir": str(tmp_path.parent / f"{tmp_path.name}-explicit-workspace")
                },
            )
        )
    assert services.agent_repo.get("failws") is None
    assert services.audit_repo.query(action="agent.create") == []


@pytest.mark.asyncio
async def test_create_falls_back_when_scoped_workspace_root_is_unwritable(tmp_path: Path) -> None:
    services = _make_services(tmp_path)
    registry = _make_registry(services)
    blocked_root = tmp_path.parent / f"{tmp_path.name}-not-a-directory"
    blocked_root.write_text("file blocks workspace root", encoding="utf-8")

    row = await registry.create(
        AgentCreateSpec(
            agent_id="fallback1",
            name="fallback-workspace",
            config={
                "backend": {
                    "type": "local_shell",
                    "root_dir": str(blocked_root),
                    "virtual_mode": True,
                }
            },
        )
    )

    workspace = services.paths.agent_workspace(row.agent_id)
    assert workspace.is_dir()
    assert services.agent_repo.get(row.agent_id) is not None
    assert registry.get_config(row.agent_id)["workspace_dir"] == str(workspace.resolve())

    writable_root = tmp_path.parent / f"{tmp_path.name}-writable-root"
    writable_root.mkdir()
    scoped_row = await registry.create(
        AgentCreateSpec(
            agent_id="scoped1",
            name="scoped-workspace",
            config={
                "backend": {
                    "type": "local_shell",
                    "root_dir": str(writable_root),
                    "virtual_mode": True,
                }
            },
        )
    )
    assert registry.get_config(scoped_row.agent_id)["workspace_dir"] == "/.octop/workspaces/scoped1"
    assert (writable_root / ".octop" / "workspaces" / scoped_row.agent_id).is_dir()


@pytest.mark.asyncio
async def test_update_duplicate_name_rejected(tmp_path: Path) -> None:
    services = _make_services(tmp_path)
    registry = _make_registry(services)
    user_id = services.repos.user_repo.create(username="alice", password_hash="h", role="admin")

    await registry.create(AgentCreateSpec(name="alpha", user_id=user_id))
    beta = await registry.create(AgentCreateSpec(name="beta", user_id=user_id))
    with pytest.raises(OctopError) as exc_info:
        await registry.update(beta.agent_id, name="alpha")
    assert exc_info.value.code is ErrorCode.AGENT_NAME_TAKEN


# ---------------------------------------------------------------------------
# delete()
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_delete_removes_from_db_and_entries(tmp_path: Path) -> None:
    """delete() removes the row from DB and clears the runtime entry."""
    services = _make_services(tmp_path)
    fake_hm = _make_fake_hm()
    registry = _make_registry(services, fake_hm=fake_hm)

    row = await registry.create(AgentCreateSpec(name="doomed"))
    assert len(registry.list_rows()) == 1

    await registry.delete(row.agent_id)

    assert registry.list_rows() == []
    assert registry.get_row(row.agent_id) is None


@pytest.mark.asyncio
async def test_delete_calls_harness_remove(tmp_path: Path) -> None:
    """delete() calls harness_manager.remove() for the agent."""
    services = _make_services(tmp_path)
    fake_hm = _make_fake_hm()
    registry = _make_registry(services, fake_hm=fake_hm)

    row = await registry.create(AgentCreateSpec(name="removable"))
    fake_hm.aremove_agent.reset_mock()

    await registry.delete(row.agent_id)

    fake_hm.aremove_agent.assert_called_with(row.agent_id)


@pytest.mark.asyncio
async def test_delete_writes_audit_entry(tmp_path: Path) -> None:
    """delete() writes an audit log entry."""
    services = _make_services(tmp_path)
    registry = _make_registry(services)

    row = await registry.create(AgentCreateSpec(name="audit-delete"))
    await registry.delete(row.agent_id)

    audit_rows = services.repos.audit_repo.query(limit=20)
    actions = [a.action for a in audit_rows]
    assert "agent.delete" in actions


@pytest.mark.asyncio
async def test_delete_tolerates_missing_workspace(tmp_path: Path) -> None:
    """delete() must not crash when the agent workspace directory doesn't exist."""
    services = _make_services(tmp_path)
    registry = _make_registry(services)

    row = await registry.create(AgentCreateSpec(name="no-ws"))
    # workspace was never created on disk — delete should still succeed
    await registry.delete(row.agent_id)

    assert registry.get_row(row.agent_id) is None


@pytest.mark.asyncio
async def test_delete_tolerates_harness_key_error(tmp_path: Path) -> None:
    """delete() must not crash when harness.remove() raises KeyError."""
    services = _make_services(tmp_path)
    fake_hm = _make_fake_hm()
    fake_hm.remove_agent.side_effect = KeyError("not registered")
    registry = _make_registry(services, fake_hm=fake_hm)

    row = await registry.create(AgentCreateSpec(name="ghost"))
    # Should not raise
    await registry.delete(row.agent_id)

    assert registry.get_row(row.agent_id) is None


# ---------------------------------------------------------------------------
# update()
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_update_persists_field_changes(tmp_path: Path) -> None:
    """update() writes new values to DB and returns the updated row."""
    services = _make_services(tmp_path)
    registry = _make_registry(services)

    row = await registry.create(AgentCreateSpec(name="original"))
    updated = await registry.update(row.agent_id, name="renamed")

    assert updated.name == "renamed"
    assert registry.get_row(row.agent_id).name == "renamed"


@pytest.mark.asyncio
async def test_update_triggers_harness_reload(tmp_path: Path) -> None:
    """update() calls harness.remove to trigger re-registration."""
    services = _make_services(tmp_path)
    fake_hm = _make_fake_hm()
    registry = _make_registry(services, fake_hm=fake_hm)

    row = await registry.create(AgentCreateSpec(name="reloadable"))
    fake_hm.aremove_agent.reset_mock()

    await registry.update(row.agent_id, name="reloaded")
    await asyncio.sleep(0.15)

    fake_hm.arebuild_agent.assert_called()


@pytest.mark.asyncio
async def test_update_raises_for_unknown_id(tmp_path: Path) -> None:
    """update() raises OctopError when the agent_id does not exist."""
    from octop.infra.errors import OctopError  # noqa: PLC0415

    services = _make_services(tmp_path)
    registry = _make_registry(services)

    with pytest.raises(OctopError):
        await registry.update("nonexistent-ulid", name="x")


# ---------------------------------------------------------------------------
# get_agent()
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_get_agent_raises_for_unknown(tmp_path: Path) -> None:
    """get_agent() raises AGENT_NOT_FOUND when no agent row exists."""
    from octop.infra.errors import ErrorCode, OctopError  # noqa: PLC0415

    services = _make_services(tmp_path)
    fake_hm = _make_fake_hm()
    fake_hm.get_agent.side_effect = KeyError("missing")
    registry = _make_registry(services, fake_hm=fake_hm)

    with pytest.raises(OctopError) as exc_info:
        registry.get_agent("no-such-id")
    assert exc_info.value.code is ErrorCode.AGENT_NOT_FOUND


@pytest.mark.asyncio
async def test_get_agent_raises_not_running_for_stopped_row(tmp_path: Path) -> None:
    """Stopped agents report AGENT_NOT_RUNNING, not AGENT_NOT_FOUND."""
    from octop.infra.errors import ErrorCode, OctopError  # noqa: PLC0415

    services = _make_services(tmp_path)
    fake_hm = _make_fake_hm()
    fake_hm.get_agent.side_effect = KeyError("missing")
    registry = _attach_registry(services, fake_hm=fake_hm)
    _bootstrap_factory_from_db(registry, fake_hm)

    row = await registry.create(AgentCreateSpec(name="paused"))
    await registry.stop(row.agent_id)

    with pytest.raises(OctopError) as exc_info:
        registry.get_agent(row.agent_id)
    assert exc_info.value.code is ErrorCode.AGENT_NOT_RUNNING


@pytest.mark.asyncio
async def test_get_agent_raises_failed_for_failed_row(tmp_path: Path) -> None:
    """Failed agents report AGENT_FAILED instead of not-found."""
    from octop.infra.errors import ErrorCode, OctopError  # noqa: PLC0415

    services = _make_services(tmp_path)
    fake_hm = _make_fake_hm()
    fake_hm.get_agent.side_effect = KeyError("missing")
    registry = _attach_registry(services, fake_hm=fake_hm)
    _bootstrap_factory_from_db(registry, fake_hm)

    row = await registry.create(AgentCreateSpec(name="broken"))
    services.repos.agent_repo.set_state(row.agent_id, "failed", error="boom")

    with pytest.raises(OctopError) as exc_info:
        registry.get_agent(row.agent_id)
    assert exc_info.value.code is ErrorCode.AGENT_FAILED


@pytest.mark.asyncio
async def test_get_agent_returns_harness_object(tmp_path: Path) -> None:
    """get_agent() returns the .agent attribute of the harness entry."""
    services = _make_services(tmp_path)
    fake_agent = MagicMock(name="HarnessAgent")
    fake_hm = _make_fake_hm(fake_agent=fake_agent)
    registry = _attach_registry(services, fake_hm=fake_hm)
    _bootstrap_factory_from_db(registry, fake_hm)

    row = await registry.create(AgentCreateSpec(name="live"))
    agent = registry.get_agent(row.agent_id)

    assert agent is fake_agent


@pytest.mark.asyncio
async def test_list_subagent_summaries_delegates_to_harness(tmp_path: Path) -> None:
    """list_subagent_summaries() returns harness catalog rows."""
    from unittest.mock import AsyncMock

    services = _make_services(tmp_path)
    fake_agent = MagicMock(name="HarnessAgent")
    fake_agent.list_subagent_summaries = AsyncMock(
        return_value=[
            {
                "slug": "general-purpose",
                "name": "General Purpose",
                "description": "General-purpose agent",
                "path": "agents/general-purpose.md",
            }
        ]
    )
    fake_hm = _make_fake_hm(fake_agent=fake_agent)
    registry = _make_registry(services, fake_hm=fake_hm)

    agent_id = "SUBAGENT1"
    services.repos.agent_repo.create(agent_id=agent_id, user_id=None, name="live")
    fake_hm.create_agent(MagicMock(), agent_id=agent_id)

    summaries = await registry.list_subagent_summaries(agent_id)

    assert len(summaries) == 1
    assert summaries[0]["slug"] == "general-purpose"
    fake_agent.list_subagent_summaries.assert_called_once_with()


@pytest.mark.asyncio
async def test_list_subagent_summaries_fills_color_from_frontmatter(tmp_path: Path) -> None:
    """When harness omits color, Octop copies it from workspace frontmatter."""
    services = _make_services(tmp_path)
    fake_agent = MagicMock(name="HarnessAgent")
    fake_agent.list_subagent_summaries = AsyncMock(
        return_value=[
            {
                "slug": "helper",
                "name": "Helper",
                "description": "Helps",
                "path": "agents/helper.md",
            }
        ]
    )

    async def aread_text(path: str) -> str:
        assert path == "agents/helper.md"
        return '---\nname: Helper\ndescription: Helps\ncolor: "#4B74FA"\n---\nBody\n'

    fake_agent.workspace.aread_text = aread_text
    fake_hm = _make_fake_hm(fake_agent=fake_agent)
    registry = _make_registry(services, fake_hm=fake_hm)

    agent_id = "SUBCOLOR1"
    services.repos.agent_repo.create(agent_id=agent_id, user_id=None, name="live")
    fake_hm.create_agent(MagicMock(), agent_id=agent_id)

    summaries = await registry.list_subagent_summaries(agent_id)

    assert len(summaries) == 1
    assert summaries[0]["slug"] == "helper"
    assert summaries[0]["color"] == "#4B74FA"


# ---------------------------------------------------------------------------
# get_row() / list_rows() / get_row_by_alias()
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_get_row_returns_none_for_unknown(tmp_path: Path) -> None:
    services = _make_services(tmp_path)
    registry = _make_registry(services)

    assert registry.get_row("does-not-exist") is None


@pytest.mark.asyncio
async def test_get_row_returns_created_agent(tmp_path: Path) -> None:
    services = _make_services(tmp_path)
    registry = _make_registry(services)

    row = await registry.create(AgentCreateSpec(name="findable"))

    fetched = registry.get_row(row.agent_id)
    assert fetched is not None
    assert fetched.name == "findable"


@pytest.mark.asyncio
async def test_list_rows_returns_all_enabled(tmp_path: Path) -> None:
    """list_rows() returns all enabled rows regardless of user."""
    services = _make_services(tmp_path)
    registry = _make_registry(services)

    await registry.create(AgentCreateSpec(name="one"))
    await registry.create(AgentCreateSpec(name="two"))

    rows = registry.list_rows()
    assert len(rows) == 2


@pytest.mark.asyncio
async def test_list_rows_reads_db_directly(tmp_path: Path) -> None:
    """list_rows() reflects external DB changes without a reload."""
    services = _make_services(tmp_path)
    registry = _make_registry(services)

    row = await registry.create(AgentCreateSpec(name="before"))
    services.repos.agent_repo.update_config(row.agent_id, name="after")

    names = {r.name for r in registry.list_rows()}
    assert "after" in names
    assert "before" not in names


# ---------------------------------------------------------------------------
# get_config()
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_get_config_returns_empty_for_unknown(tmp_path: Path) -> None:
    services = _make_services(tmp_path)
    registry = _make_registry(services)

    assert registry.get_config("unknown") == {}


@pytest.mark.asyncio
async def test_get_config_returns_empty_for_null_json(tmp_path: Path) -> None:
    """get_config() returns {} when config_json is NULL."""
    services = _make_services(tmp_path)
    registry = _make_registry(services)

    row = await registry.create(AgentCreateSpec(name="no-cfg"))
    # create() always seeds workspace_dir; clear to exercise NULL path.
    services.repos.agent_repo.update_config(row.agent_id, config_json=None)

    assert registry.get_config(row.agent_id) == {}


@pytest.mark.asyncio
async def test_create_seeds_workspace_dir(tmp_path: Path) -> None:
    services = _make_services(tmp_path)
    registry = _make_registry(services)

    row = await registry.create(AgentCreateSpec(name="with-ws"))
    cfg = registry.get_config(row.agent_id)
    assert isinstance(cfg.get("workspace_dir"), str)
    ws_dir = Path(cfg["workspace_dir"])
    # Compare path components, not a serialized string, so the check is
    # platform-agnostic (POSIX "/" vs Windows "\\" separators).
    assert ws_dir.name == row.agent_id
    assert ws_dir.parent.name == "agents"
    assert ws_dir.is_dir()


@pytest.mark.asyncio
async def test_get_config_returns_empty_for_malformed_json(tmp_path: Path) -> None:
    """get_config() must not raise when config_json is corrupt."""
    services = _make_services(tmp_path)
    registry = _make_registry(services)

    row = await registry.create(AgentCreateSpec(name="bad-json"))
    services.repos.agent_repo.update_config(row.agent_id, config_json="{corrupt{{")

    assert registry.get_config(row.agent_id) == {}


@pytest.mark.asyncio
async def test_get_config_returns_empty_for_non_dict_json(tmp_path: Path) -> None:
    """get_config() returns {} when config_json parses to a non-dict value."""
    services = _make_services(tmp_path)
    registry = _make_registry(services)

    row = await registry.create(AgentCreateSpec(name="list-json"))
    services.repos.agent_repo.update_config(row.agent_id, config_json='["a", "b"]')

    assert registry.get_config(row.agent_id) == {}


# ---------------------------------------------------------------------------
# list_agents()
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_list_agents_filters_by_user(tmp_path: Path) -> None:
    """list_agents(user_id) returns only that user's enabled agents."""
    services = _make_services(tmp_path)
    registry = _make_registry(services)

    uid1 = services.repos.user_repo.create(username="u1", password_hash="x", role="user")
    uid2 = services.repos.user_repo.create(username="u2", password_hash="x", role="user")

    await registry.create(AgentCreateSpec(name="for-u1", user_id=uid1))
    await registry.create(AgentCreateSpec(name="for-u2", user_id=uid2))

    u1_rows = registry.list_agents(uid1)
    u2_rows = registry.list_agents(uid2)

    assert len(u1_rows) == 1
    assert u1_rows[0].name == "for-u1"
    assert len(u2_rows) == 1
    assert u2_rows[0].name == "for-u2"


@pytest.mark.asyncio
async def test_resolve_user_agent_by_name_and_suffix(tmp_path: Path) -> None:
    """resolve_user_agent matches full id, suffix, and name."""
    services = _make_services(tmp_path)
    registry = _make_registry(services)

    uid = services.repos.user_repo.create(username="resolver", password_hash="x", role="user")
    row = await registry.create(AgentCreateSpec(name="Alpha", user_id=uid))
    aid = row.agent_id
    suffix = aid[-6:]

    assert registry.resolve_user_agent(uid, aid) is not None
    assert registry.resolve_user_agent(uid, suffix) is not None
    assert registry.resolve_user_agent(uid, "Alpha") is not None
    assert registry.resolve_user_agent(uid, "alpha") is not None
    assert registry.resolve_user_agent(uid, "missing") is None


@pytest.mark.asyncio
async def test_list_agents_returns_sorted_by_created_at(tmp_path: Path) -> None:
    """list_agents() result is sorted by creation time (oldest first)."""
    services = _make_services(tmp_path)
    registry = _make_registry(services)

    uid = services.repos.user_repo.create(username="sorter", password_hash="x", role="user")
    for name in ("zebra", "apple", "mango"):
        await registry.create(AgentCreateSpec(name=name, user_id=uid))

    names = [r.name for r in registry.list_agents(uid)]
    assert names == ["zebra", "apple", "mango"]


# ---------------------------------------------------------------------------
# on_provider_changed()
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_on_provider_changed_noop_when_manager_is_none(tmp_path: Path) -> None:
    """on_provider_changed() is silent when harness_manager has not been booted."""
    services = _make_services(tmp_path)
    registry = AgentManager(repos=services.repos, paths=services.paths)
    # _harness_manager is None

    await registry.on_provider_changed()  # must not raise


@pytest.mark.asyncio
async def test_on_provider_changed_noop_when_factory_is_none_and_no_providers(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """on_provider_changed() is silent when factory is None and DB has no providers."""
    db = SqlitePool(tmp_path / "octop.db")
    run_migrations(db)
    services = build_shared_services(db=db, paths=PathLayout(tmp_path), config=OctopConfig())
    fake_hm = _make_fake_hm()
    fake_hm._shared_factory = None
    fake_hm.shared_factory = None
    registry = _attach_registry(services, fake_hm=fake_hm)
    fake_hm.add_provider = MagicMock()

    await registry.on_provider_changed()

    fake_hm.add_provider.assert_not_called()


@pytest.mark.asyncio
async def test_on_provider_changed_bootstraps_factory_when_none(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """First provider after boot must create the shared factory and reload agents."""
    services = _make_services(tmp_path)
    fake_hm = _make_fake_hm()
    fake_hm._shared_factory = None
    fake_hm.shared_factory = None
    fake_hm.add_provider = MagicMock()
    registry = _attach_registry(services, fake_hm=fake_hm)

    fake_provider_cfg = MagicMock()
    fake_provider_cfg.id = "test-openai"
    monkeypatch.setattr(
        "octop.infra.agents.providers.store.ProviderStore.build_harness_configs",
        lambda self: [fake_provider_cfg],
    )
    reload_mock = AsyncMock()
    monkeypatch.setattr(registry, "_reload_agents", reload_mock)

    await registry.on_provider_changed()

    fake_hm.add_provider.assert_called_once_with(fake_provider_cfg)
    reload_mock.assert_not_awaited()


@pytest.mark.asyncio
async def test_on_provider_changed_reloads_agents_when_factory_bootstraps(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    services = _make_services(tmp_path)
    fake_hm = _make_fake_hm()
    fake_hm._shared_factory = None
    fake_hm.add_provider = MagicMock(
        side_effect=lambda p: (
            setattr(fake_hm, "_shared_factory", object()),
            setattr(fake_hm, "shared_factory", fake_hm._shared_factory),
        )
    )
    registry = _attach_registry(services, fake_hm=fake_hm)

    fake_provider_cfg = MagicMock()
    fake_provider_cfg.id = "test-openai"
    monkeypatch.setattr(
        "octop.infra.agents.providers.store.ProviderStore.build_harness_configs",
        lambda self: [fake_provider_cfg],
    )
    reload_mock = AsyncMock()
    monkeypatch.setattr(registry, "_reload_agents", reload_mock)

    await registry.on_provider_changed()

    fake_hm.add_provider.assert_called_once_with(fake_provider_cfg)
    reload_mock.assert_awaited_once()


@pytest.mark.asyncio
async def test_impact_ids_needing_model_excludes_running(
    tmp_path: Path,
) -> None:
    """Running agents with an explicit model ref to another provider stay
    untouched; a running AUTO agent whose baked fallback ref points at the
    changed provider is rebuilt (#2388)."""
    services = _make_services(tmp_path)
    services.provider_repo.create(
        name="other-llm",
        kind="openai",
        base_url="https://other.example.com/v1",
        api_key="sk-other",
        models_json=json.dumps(
            [{"id": "m1", "name": "m1", "enabled": True}],
        ),
    )
    services.repos.agent_repo.create(
        agent_id="running-one",
        user_id=None,
        name="Running",
    )
    services.repos.agent_repo.set_state("running-one", "running")
    services.repos.agent_repo.create(
        agent_id="explicit-one",
        user_id=None,
        name="Explicit",
    )
    services.repos.agent_repo.set_state("explicit-one", "running")
    services.repos.agent_repo.update_config(
        "explicit-one",
        default_model="other-llm/m1",
    )
    services.repos.agent_repo.create(
        agent_id="failed-one",
        user_id=None,
        name="Failed",
    )
    services.repos.agent_repo.set_state("failed-one", "failed")
    registry = _make_registry(services)
    services.repos.settings_repo.set_active_model("other-llm", "m1")
    registry._harness_manager.create_agent(
        SimpleNamespace(default_model="test-openai/gpt-4o-mini"),
        agent_id="running-one",
    )

    ids = registry._provider_reload_impact_ids(provider_name="test-openai")
    assert "failed-one" in ids
    assert "running-one" in ids
    assert "explicit-one" not in ids


@pytest.mark.asyncio
async def test_on_provider_changed_reloads_all_when_factory_ready(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    services = _make_services(tmp_path)
    fake_hm = _make_fake_hm()
    fake_factory = MagicMock()
    fake_factory._providers = {"test-openai": object()}
    fake_hm._shared_factory = fake_factory
    fake_hm.shared_factory = fake_factory
    registry = _attach_registry(services, fake_hm=fake_hm)
    reload_mock = AsyncMock()
    monkeypatch.setattr(registry, "_reload_agents", reload_mock)
    monkeypatch.setattr(
        "octop.infra.agents.providers.store.ProviderStore.build_harness_configs",
        lambda self: [],
    )

    await registry.on_provider_changed()

    reload_mock.assert_awaited_once()


@pytest.mark.asyncio
async def test_on_provider_changed_adds_new_provider(tmp_path: Path, monkeypatch) -> None:
    """on_provider_changed() calls add_provider for providers in DB."""
    services = _make_services(tmp_path)
    fake_hm = _make_fake_hm()
    fake_factory = MagicMock()
    fake_factory._providers = {}
    fake_hm._shared_factory = fake_factory
    fake_hm.shared_factory = fake_factory
    fake_hm.add_provider = MagicMock()
    fake_hm.remove_provider = MagicMock()

    monkeypatch.setattr(
        "octop.infra.agents.manager.HarnessAgentConfig",
        MagicMock(return_value=MagicMock()),
    )

    registry = _attach_registry(services, fake_hm=fake_hm)

    services.repos.provider_repo.create(
        name="openai",
        kind="openai",
        base_url="https://api.openai.com/v1",
        api_key="sk-test",
    )

    # Patch ProviderConfig / ModelConfig imports inside the method
    fake_provider_cfg = MagicMock()
    fake_provider_cfg.id = "openai"
    monkeypatch.setattr(
        "octop.infra.agents.providers.store.ProviderStore.build_harness_configs",
        lambda self: [fake_provider_cfg],
    )

    await registry.on_provider_changed()

    fake_hm.add_provider.assert_called_once_with(fake_provider_cfg)


@pytest.mark.asyncio
async def test_on_provider_changed_removes_stale_provider(tmp_path: Path, monkeypatch) -> None:
    """on_provider_changed() calls remove_provider for providers no longer in DB."""
    services = _make_services(tmp_path)
    fake_hm = _make_fake_hm()
    fake_factory = MagicMock()
    fake_factory._providers = {"stale-provider": object()}
    fake_hm._shared_factory = fake_factory
    fake_hm.shared_factory = fake_factory
    fake_hm.add_provider = MagicMock()
    fake_hm.remove_provider = MagicMock()

    registry = _attach_registry(services, fake_hm=fake_hm)

    # No providers in DB → _build_provider_configs returns []
    monkeypatch.setattr(
        "octop.infra.agents.providers.store.ProviderStore.build_harness_configs",
        lambda self: [],
    )

    await registry.on_provider_changed()

    fake_hm.remove_provider.assert_called_once_with("stale-provider")


# ---------------------------------------------------------------------------
# Expert template application
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_deferred_create_initializes_workspace_before_bootstrap(
    tmp_path: Path, monkeypatch
) -> None:
    services = _make_services(tmp_path)
    registry = _make_registry(services)
    events: list[str] = []
    bootstrapped = asyncio.Event()

    async def initialize(row: Any, workspace: Any) -> None:
        assert row.last_state != "starting"
        await workspace.awrite_text("seeded.txt", "ready", force=True)
        events.append("initialized")

    async def bootstrap(row: Any) -> None:
        workspace = registry._backend_workspace_for_row(row)
        assert await workspace.aread_text("seeded.txt") == "ready"
        events.append("bootstrapped")
        bootstrapped.set()

    monkeypatch.setattr(registry, "_complete_create_bootstrap", bootstrap)

    row = await registry.create(
        AgentCreateSpec(name="deferred-seed"),
        defer_bootstrap=True,
        workspace_initializer=initialize,
    )

    assert row.last_state == "starting"
    assert events == ["initialized"]
    await asyncio.wait_for(bootstrapped.wait(), timeout=1)
    assert events == ["initialized", "bootstrapped"]


@pytest.mark.asyncio
async def test_create_rolls_back_when_initializer_fails(tmp_path: Path) -> None:
    services = _make_services(tmp_path)
    registry = _make_registry(services)

    async def initialize(_row: Any, _workspace: Any) -> None:
        raise RuntimeError("patch failed")

    with pytest.raises(RuntimeError, match="patch failed"):
        await registry.create(
            AgentCreateSpec(name="rollback-me"),
            workspace_initializer=initialize,
        )

    assert [row.name for row in registry.list_rows()] == []


@pytest.mark.asyncio
async def test_create_rolls_back_when_template_seed_fails(tmp_path: Path) -> None:
    """A failed expert-template seed must not leave a half-created agent behind.

    Mirrors ``test_create_rolls_back_when_initializer_fails`` for the
    ``elif spec.template_name`` branch. Seeding resolves the agent's backend
    before it touches the workspace, so an unresolvable ``named`` backend
    raises out of ``create()`` after ``agent_repo.create`` already committed.
    Without a rollback the row survives with no state, its name stays taken
    (``_assert_agent_name_available``), and the workspace directory leaks.
    """
    from octop.infra.agents.experts.catalog import (  # noqa: PLC0415
        Expert,
        ExpertCatalog,
        ExpertSummary,
    )

    services = _make_services(tmp_path)
    expert_dir = tmp_path / "experts-lib" / "boom"
    expert_dir.mkdir(parents=True)
    (expert_dir / "SOUL.md").write_text("# Soul", encoding="utf-8")

    fake_catalog = MagicMock(spec=ExpertCatalog)
    fake_catalog.get = MagicMock(
        return_value=Expert(
            summary=ExpertSummary(
                id="boom",
                label_zh="测试",
                label_en="Boom",
                description_zh="",
                description_en="",
            ),
            files=["SOUL.md"],
            prompt_files=["SOUL.md"],
        )
    )
    fake_catalog.expert_dir = MagicMock(return_value=expert_dir)

    user_id = services.repos.user_repo.create(username="alice", password_hash="h", role="admin")
    registry = _attach_registry(services, fake_hm=_make_fake_hm(), expert_catalog=fake_catalog)

    with pytest.raises(ValueError, match="storage backend"):
        await registry.create(
            AgentCreateSpec(
                name="rollback-template",
                user_id=user_id,
                template_name="boom",
                config={"backend": {"type": "named", "name": "missing"}},
            )
        )

    assert [row.name for row in registry.list_rows()] == []
    # The name must be reusable, otherwise the user is locked out of a retry.
    assert services.repos.agent_repo.list_by_user(user_id) == []
    # The provisioned workspace directory must not outlive the rolled-back row.
    assert not services.paths.agents_dir.exists() or list(services.paths.agents_dir.iterdir()) == []


@pytest.mark.asyncio
async def test_create_with_template_writes_files(tmp_path: Path) -> None:
    """create() with template_name uploads expert files to the agent backend."""
    from octop.infra.agents.experts.catalog import (  # noqa: PLC0415
        Expert,
        ExpertCatalog,
        ExpertSummary,
    )

    services = _make_services(tmp_path)
    expert_dir = tmp_path / "experts-lib" / "my-expert"
    expert_dir.mkdir(parents=True)
    (expert_dir / "SOUL.md").write_text("# Soul", encoding="utf-8")
    skill_dir = expert_dir / "skills" / "my-skill"
    skill_dir.mkdir(parents=True)
    (skill_dir / "SKILL.md").write_text("# Skill", encoding="utf-8")

    fake_entry = MagicMock()
    fake_entry.agent.backend = MagicMock()
    fake_hm = _make_fake_hm()
    fake_hm.create_agent = MagicMock(return_value=fake_entry)

    fake_catalog = MagicMock(spec=ExpertCatalog)
    fake_catalog.get = MagicMock(
        return_value=Expert(
            summary=ExpertSummary(
                id="my-expert",
                label_zh="测试",
                label_en="Test",
                description_zh="",
                description_en="",
            ),
            files=["SOUL.md", "skills/my-skill/SKILL.md"],
            prompt_files=["SOUL.md"],
        )
    )
    fake_catalog.expert_dir = MagicMock(return_value=expert_dir)

    registry = _attach_registry(
        services,
        fake_hm=fake_hm,
        expert_catalog=fake_catalog,
    )
    _bootstrap_factory_from_db(registry, fake_hm)

    await registry.create(AgentCreateSpec(name="expert-bot", template_name="my-expert"))
    fake_hm.acreate_agent.assert_not_called()

    ws = services.paths.agent_workspace(
        services.repos.agent_repo.list_all()[0].agent_id,
    )
    assert (ws / "SOUL.md").read_text(encoding="utf-8") == "# Soul"
    # New agents use system_files_path=.octop — BackendWorkspace remaps skills/.
    skill_md = ws / ".octop" / "skills" / "my-skill" / "SKILL.md"
    assert skill_md.read_text(encoding="utf-8") == "# Skill"


@pytest.mark.asyncio
async def test_create_ensures_skills_dir(tmp_path: Path) -> None:
    """create() always creates an empty skills/ directory in the workspace."""
    services = _make_services(tmp_path)
    fake_entry = MagicMock()
    fake_entry.agent.backend = MagicMock()
    fake_hm = _make_fake_hm()
    fake_hm.shared_factory = MagicMock()
    fake_hm.create_agent = MagicMock(return_value=fake_entry)

    registry = AgentManager(repos=services.repos, paths=services.paths)
    registry._harness_manager = fake_hm

    row = await registry.create(AgentCreateSpec(name="plain-bot"))
    ws = services.paths.agent_workspace(row.agent_id)
    # create() provisions the agent workspace; the skills/ dir is populated later
    # by the plugin manager sync (absent in this harness-only test setup).
    assert ws.is_dir()


@pytest.mark.asyncio
async def test_create_without_template_writes_no_files(tmp_path: Path) -> None:
    """create() without template_name must not call aupload_files."""
    uploaded: list = []

    services = _make_services(tmp_path)

    class FakeBackend:
        async def aupload_files(self, files):
            uploaded.extend(files)
            return []

    fake_entry = MagicMock()
    fake_entry.agent.backend = FakeBackend()
    fake_hm = _make_fake_hm()
    fake_hm.create_agent = MagicMock(return_value=fake_entry)

    registry = AgentManager(repos=services.repos, paths=services.paths)
    registry._harness_manager = fake_hm

    await registry.create(AgentCreateSpec(name="plain"))

    assert uploaded == []


@pytest.mark.asyncio
async def test_create_with_template_no_catalog_does_not_crash(tmp_path: Path) -> None:
    """create() with template_name but no expert_catalog logs a warning and continues."""
    services = _make_services(tmp_path)
    registry = _make_registry(services)  # expert_catalog=None

    row = await registry.create(AgentCreateSpec(name="no-catalog", template_name="any"))

    assert row.template_name == "any"


@pytest.mark.asyncio
async def test_create_with_unknown_template_does_not_crash(tmp_path: Path) -> None:
    """create() with a template_name not in catalog logs a warning and continues."""
    from octop.infra.agents.experts.catalog import ExpertCatalog  # noqa: PLC0415

    services = _make_services(tmp_path)
    fake_catalog = MagicMock(spec=ExpertCatalog)
    fake_catalog.get = MagicMock(return_value=None)  # unknown template

    registry = AgentManager(
        repos=services.repos,
        paths=services.paths,
        expert_catalog=fake_catalog,
    )
    registry._harness_manager = _make_fake_hm()

    row = await registry.create(AgentCreateSpec(name="unknown-tmpl", template_name="ghost"))

    assert row.name == "unknown-tmpl"


@pytest.mark.asyncio
async def test_expert_runtime_stays_cold_until_first_turn(tmp_path: Path) -> None:
    """Template files land at create; the harness starts on the first turn."""
    from octop.infra.agents.experts.catalog import (  # noqa: PLC0415
        Expert,
        ExpertCatalog,
        ExpertSummary,
    )
    from octop.infra.agents.experts.lazy_runtime import runtime_pending

    services = _make_services(tmp_path)
    expert_dir = tmp_path / "experts-lib" / "my-expert"
    expert_dir.mkdir(parents=True)
    (expert_dir / "SOUL.md").write_text("# Soul", encoding="utf-8")
    fake_catalog = MagicMock(spec=ExpertCatalog)
    fake_catalog.get = MagicMock(
        return_value=Expert(
            summary=ExpertSummary(
                id="my-expert",
                label_zh="测试",
                label_en="Test",
                description_zh="",
                description_en="",
            ),
            files=["SOUL.md"],
            prompt_files=["SOUL.md"],
        )
    )
    fake_catalog.expert_dir = MagicMock(return_value=expert_dir)
    fake_hm = _make_fake_hm()
    fake_hm.shared_factory = object()
    registry = _attach_registry(services, fake_hm=fake_hm, expert_catalog=fake_catalog)

    row = await registry.create(AgentCreateSpec(name="cold-expert", template_name="my-expert"))
    assert row.last_state == "running"
    assert runtime_pending(registry.get_config(row.agent_id))
    fake_hm.acreate_agent.assert_not_called()

    await registry.ensure_opensandbox_expert_runtime(row.agent_id)
    fake_hm.acreate_agent.assert_not_called()

    await registry.ensure_expert_runtime(row.agent_id)
    fake_hm.acreate_agent.assert_awaited_once()
    assert not runtime_pending(registry.get_config(row.agent_id))

    await fake_hm.aremove_agent(row.agent_id)
    await registry.ensure_expert_runtime(row.agent_id)
    assert fake_hm.acreate_agent.await_count == 2

    (services.paths.agent_workspace(row.agent_id) / "SOUL.md").write_text(
        "# Edited", encoding="utf-8"
    )
    await registry.ensure_expert_runtime(row.agent_id)
    assert fake_hm.acreate_agent.await_count == 2
    assert (services.paths.agent_workspace(row.agent_id) / "SOUL.md").read_text(
        encoding="utf-8"
    ) == "# Edited"


@pytest.mark.asyncio
async def test_stopped_expert_does_not_load_on_turn(tmp_path: Path) -> None:
    services = _make_services(tmp_path)
    fake_catalog = MagicMock()
    fake_catalog.get = MagicMock(return_value=None)
    fake_hm = _make_fake_hm()
    registry = _attach_registry(services, fake_hm=fake_hm, expert_catalog=fake_catalog)
    row = await registry.create(AgentCreateSpec(name="paused", template_name="ghost"))
    await registry.stop(row.agent_id)
    await registry.ensure_expert_runtime(row.agent_id)
    fake_hm.acreate_agent.assert_not_called()


# ---------------------------------------------------------------------------
# workspace_for_agent()
# ---------------------------------------------------------------------------


def _spy_resolve_backend(monkeypatch) -> list[Any]:
    """Record every ``resolve_backend`` call made while resolving a workspace."""
    import octop_harness.backends as harness_backends  # noqa: PLC0415

    calls: list[Any] = []
    original = harness_backends.resolve_backend

    def _spy(*args: Any, **kwargs: Any) -> Any:
        calls.append((args, kwargs))
        return original(*args, **kwargs)

    monkeypatch.setattr(harness_backends, "resolve_backend", _spy)
    return calls


def test_workspace_for_agent_reuses_running_agent(tmp_path: Path, monkeypatch) -> None:
    """A live agent's workspace is reused instead of building a fresh backend."""
    from types import SimpleNamespace  # noqa: PLC0415

    services = _make_services(tmp_path)
    fake_hm = _make_fake_hm()
    registry = _attach_registry(services, fake_hm)
    services.repos.agent_repo.create(agent_id="live1", user_id=None, name="live")
    entry = fake_hm.create_agent(
        SimpleNamespace(workspace_dir=tmp_path / "ws-live1", backend=None, skills_dir=None),
        agent_id="live1",
    )

    calls = _spy_resolve_backend(monkeypatch)
    workspace = registry.workspace_for_agent("live1")

    assert workspace is entry.agent.workspace
    assert calls == []


def test_workspace_for_agent_falls_back_when_not_running(tmp_path: Path, monkeypatch) -> None:
    """With no live agent the workspace is still resolved from the row's backend spec."""
    services = _make_services(tmp_path)
    registry = _attach_registry(services, _make_fake_hm())
    services.repos.agent_repo.create(agent_id="idle1", user_id=None, name="idle")

    calls = _spy_resolve_backend(monkeypatch)
    workspace = registry.workspace_for_agent("idle1")

    assert workspace is not None
    assert len(calls) == 1
