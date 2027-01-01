"""Thread-scoped HITL bypass policy."""

from __future__ import annotations

from pathlib import Path
from types import SimpleNamespace
from typing import Any
from unittest.mock import MagicMock

import pytest
from octop_harness.security.models import SecurityPolicy

from octop.config import OctopConfig
from octop.infra.agents.manager import AgentManager
from octop.infra.agents.security.hitl_session import (
    HitlSessionPolicy,
    HitlSessionPolicyStore,
    apply_session_bypass,
    current_hitl_thread_id,
    ephemeral_hitl_policy,
    hitl_thread_scope,
    parse_hitl_session_policy,
    thread_id_from_interrupt_request,
    thread_id_from_request,
)


@pytest.fixture
def manager(tmp_path: Path) -> AgentManager:
    from octop.infra.db.migrate import run_migrations
    from octop.infra.db.pool import SqlitePool
    from octop.infra.db.services import build_shared_services
    from octop.infra.utils.paths import PathLayout

    paths = PathLayout(tmp_path / ".octop")
    paths.ensure_root()
    db = SqlitePool(paths.db)
    run_migrations(db)
    services = build_shared_services(db=db, paths=paths, config=OctopConfig())
    return AgentManager(repos=services.repos, paths=services.paths)


def test_parse_modes() -> None:
    assert parse_hitl_session_policy(None).mode == "ask"
    assert parse_hitl_session_policy('{"mode":"allow_all"}').mode == "allow_all"
    policy = parse_hitl_session_policy({"mode": "allow_tools", "tools": ["execute"]})
    assert policy == HitlSessionPolicy(mode="allow_tools", tools=("execute",))
    assert parse_hitl_session_policy({"mode": "allow_tools", "tools": []}).mode == "ask"


def test_allows_never_skips_ask_user() -> None:
    policy = HitlSessionPolicy(mode="allow_all")
    assert policy.allows("execute")
    assert not policy.allows("ask_user_question")
    tools = HitlSessionPolicy(mode="allow_tools", tools=("execute",))
    assert tools.allows("execute")
    assert not tools.allows("write_file")


def test_smart_allows_readonly_tools_and_shell_only() -> None:
    policy = HitlSessionPolicy(mode="smart")
    assert policy.allows("read_file")
    assert policy.allows("ls")
    assert not policy.allows("execute")
    assert not policy.allows("write_file")
    assert not policy.allows("ask_user_question")
    # Shell classification ships with octop-harness; on an older wheel the
    # policy falls back to asking, which these assertions also accept.
    try:
        from octop_harness.security.tool_guard.readonly import (  # noqa: F401
            is_readonly_shell_command,
        )
    except ImportError:
        assert not policy.allows("execute", {"command": "ls -la"})
        return
    assert policy.allows("execute", {"command": "ls -la"})
    assert policy.allows("bash", {"command": "git status"})
    assert not policy.allows("execute", {"command": "rm -rf /tmp/x"})
    assert not policy.allows("execute", {"command": "ls; rm x"})


def test_smart_parse_round_trip_and_extra_tools() -> None:
    policy = parse_hitl_session_policy({"mode": "smart", "tools": ["write_file"]})
    assert policy.mode == "smart"
    assert policy.allows("write_file")
    assert parse_hitl_session_policy(policy.to_dict()) == policy
    assert policy.without_tools(["write_file"]).mode == "smart"


def test_smart_wrap_skips_readonly_execute_via_interrupt_args() -> None:
    pytest.importorskip("octop_harness.security.tool_guard.readonly")
    store = HitlSessionPolicyStore()
    store.set("thr_1", HitlSessionPolicy(mode="smart"))
    wrapped = apply_session_bypass({"execute": {}}, store)
    assert wrapped is not None
    readonly_req = SimpleNamespace(
        tool_call={"args": {"command": "ls -la"}},
        runtime=SimpleNamespace(config={"configurable": {"thread_id": "thr_1"}}),
    )
    write_req = SimpleNamespace(
        tool_call={"args": {"command": "rm file"}},
        runtime=SimpleNamespace(config={"configurable": {"thread_id": "thr_1"}}),
    )
    assert wrapped["execute"]["when"](readonly_req) is False
    assert wrapped["execute"]["when"](write_req) is True


def test_without_tools_returns_ask_when_empty() -> None:
    policy = HitlSessionPolicy(mode="allow_tools", tools=("execute", "write_file"))
    assert policy.without_tools(["write_file"]).tools == ("execute",)
    assert policy.without_tools(["execute", "write_file"]).mode == "ask"


def test_thread_id_from_request() -> None:
    assert thread_id_from_request({"thread_id": " thr_1 "}) == "thr_1"
    assert thread_id_from_request({"configurable": {"thread_id": "thr_2"}}) == "thr_2"
    assert thread_id_from_request({}) is None


def test_thread_id_from_interrupt_request_reads_runtime_config() -> None:
    assert current_hitl_thread_id() is None
    req = SimpleNamespace(runtime=SimpleNamespace(config={"configurable": {"thread_id": "thr_lg"}}))
    assert thread_id_from_interrupt_request(req) == "thr_lg"
    with hitl_thread_scope("thr_bound"):
        assert thread_id_from_interrupt_request(req) == "thr_bound"


def test_thread_id_from_interrupt_request_reads_langgraph_config(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import langgraph.config as lg_config

    monkeypatch.setattr(
        lg_config,
        "get_config",
        lambda: {"configurable": {"thread_id": "thr_cfg"}},
    )
    assert current_hitl_thread_id() is None
    assert thread_id_from_interrupt_request(None) == "thr_cfg"


def test_current_thread_id_is_unbound_outside_scope() -> None:
    assert current_hitl_thread_id() is None
    with hitl_thread_scope("thr_1"):
        assert current_hitl_thread_id() == "thr_1"
    assert current_hitl_thread_id() is None


def test_wrap_skips_when_thread_allows_all() -> None:
    store = HitlSessionPolicyStore()
    store.set("thr_1", HitlSessionPolicy(mode="allow_all"))
    wrapped = apply_session_bypass({"execute": {}, "ask_user_question": {}}, store)
    assert wrapped is not None
    assert "when" not in wrapped["ask_user_question"]
    with hitl_thread_scope("thr_1"):
        assert wrapped["execute"]["when"](None) is False
    with hitl_thread_scope("other"):
        assert wrapped["execute"]["when"](None) is True


def test_wrap_skips_execute_from_langgraph_config_without_scope() -> None:
    store = HitlSessionPolicyStore()
    store.set("thr_1", HitlSessionPolicy(mode="allow_all"))
    wrapped = apply_session_bypass({"execute": {}}, store)
    assert wrapped is not None
    assert current_hitl_thread_id() is None
    req = SimpleNamespace(runtime=SimpleNamespace(config={"configurable": {"thread_id": "thr_1"}}))
    assert wrapped["execute"]["when"](req) is False
    other = SimpleNamespace(
        runtime=SimpleNamespace(config={"configurable": {"thread_id": "other"}})
    )
    assert wrapped["execute"]["when"](other) is True


def test_wrap_respects_original_when() -> None:
    store = HitlSessionPolicyStore()
    store.set("thr_1", HitlSessionPolicy(mode="ask"))
    wrapped = apply_session_bypass(
        {"write_file": {"when": lambda _req: False}},
        store,
    )
    assert wrapped is not None
    with hitl_thread_scope("thr_1"):
        assert wrapped["write_file"]["when"](None) is False


def test_store_set_persists_and_reloads_shared_db() -> None:
    saved: dict[str, str | None] = {"thr_1": None}

    def _update(tid: str, *, hitl_policy: str) -> None:
        saved[tid] = hitl_policy

    repo = MagicMock()
    repo.update_composer.side_effect = _update
    repo.get.side_effect = lambda tid: SimpleNamespace(hitl_policy=saved.get(tid))
    store_a = HitlSessionPolicyStore(repo)
    store_b = HitlSessionPolicyStore(repo)
    assert store_b.get("thr_1").allows("bash") is False
    store_a.set("thr_1", {"mode": "allow_tools", "tools": ["bash"]})
    repo.update_composer.assert_called_once_with(
        "thr_1", hitl_policy='{"mode": "allow_tools", "tools": ["bash"]}'
    )
    assert store_a.get("thr_1").allows("bash")
    assert store_b.get("thr_1").allows("bash")


@pytest.mark.asyncio
async def test_resume_hitl_binds_thread_scope() -> None:
    seen: list[str | None] = []

    async def fake_resume(agent_id: str, thread_id: str, decisions: list[dict[str, Any]]) -> Any:
        seen.append(current_hitl_thread_id())
        if False:
            yield {}

    manager = AgentManager.__new__(AgentManager)
    manager._harness_manager = SimpleNamespace(resume_hitl=fake_resume)
    manager._history_backfills = {}
    manager._reclaim_pending = set()
    manager._maintenance_holds = {}
    manager._reload_dirty = {}
    manager._reclaim_task = None
    manager._reclaim_wake = None
    manager._invocation_waiters = {}
    manager._active_invocations = {}
    manager._archive_tasks = {}
    manager._thread_execution_locks = {}
    manager._bootstrap_graph_refresh_pending = set()

    chunks = [item async for item in manager.resume_hitl("agt", "thr_live", [{"type": "approve"}])]
    assert chunks == []
    assert seen == ["thr_live"]
    assert current_hitl_thread_id() is None


def test_build_harness_config_skips_interrupt_for_allowed_thread(
    manager: AgentManager,
) -> None:
    from tests.unit.agents.test_agent_manager import _row, _seed_test_provider

    _seed_test_provider(manager)
    manager._security.save(
        SecurityPolicy.from_dict({"hitl": {"enabled": True, "tools": ["write_file"]}})
    )
    store = HitlSessionPolicyStore()
    store.set("thr_1", HitlSessionPolicy(mode="allow_all"))
    manager.set_hitl_session_store(store)
    cfg = manager._build_harness_config(_row())
    assert cfg.interrupt_on is not None
    write_cfg = cfg.interrupt_on["write_file"]
    assert callable(write_cfg.get("when"))
    with hitl_thread_scope("thr_1"):
        assert write_cfg["when"](None) is False
    with hitl_thread_scope("other"):
        assert write_cfg["when"](None) is True


def test_team_member_inherits_room_policy_without_copying_it() -> None:
    saved: dict[str, str | None] = {
        "thr_room": '{"mode": "allow_all"}',
        "thr_room~agt": None,
    }

    def _update(tid: str, *, hitl_policy: str) -> None:
        saved[tid] = hitl_policy

    repo = MagicMock()
    repo.update_composer.side_effect = _update
    repo.get.side_effect = lambda tid: SimpleNamespace(hitl_policy=saved.get(tid))
    store = HitlSessionPolicyStore(repo)
    wrapped = apply_session_bypass({"execute": {}, "ask_user_question": {}}, store)
    assert wrapped is not None
    member = SimpleNamespace(
        tool_call={"args": {"command": "ls"}},
        runtime=SimpleNamespace(config={"configurable": {"thread_id": "thr_room~agt"}}),
    )

    assert store.allows("thr_room~agt", "execute")
    assert store.allows("thr_room~agt", "ask_user_question") is False
    assert wrapped["execute"]["when"](member) is False
    assert "when" not in wrapped["ask_user_question"]
    repo.update_composer.assert_not_called()

    store.set("thr_room", {"mode": "ask"})
    assert saved["thr_room~agt"] is None
    assert store.allows("thr_room~agt", "execute") is False
    assert wrapped["execute"]["when"](member) is True


def test_explicit_member_policy_beats_the_room() -> None:
    store = HitlSessionPolicyStore()
    store.set("thr_room", HitlSessionPolicy(mode="allow_all"))
    store.set("thr_room~agt", HitlSessionPolicy(mode="ask"))
    assert store.allows("thr_room~agt", "execute") is False


def test_ephemeral_allow_all_does_not_persist() -> None:
    repo = MagicMock()
    repo.get.return_value = SimpleNamespace(hitl_policy=None)
    store = HitlSessionPolicyStore(repo)
    store.get("thr_1")
    with ephemeral_hitl_policy(store, "thr_1", {"mode": "allow_all"}):
        assert store.allows("thr_1", "bash")
    assert store.allows("thr_1", "bash") is False
    repo.update_composer.assert_not_called()


class _MemRepo:
    """ThreadRepo double that keeps the persisted hitl_policy in memory."""

    def __init__(self) -> None:
        self.rows: dict[str, str] = {}
        self.persisted: list[tuple[str, str]] = []

    def get(self, thread_id: str) -> Any:
        raw = self.rows.get(thread_id)
        return SimpleNamespace(hitl_policy=raw) if raw is not None else None

    def update_composer(self, thread_id: str, *, hitl_policy: str | None = None) -> None:
        self.rows[thread_id] = hitl_policy or ""
        self.persisted.append((thread_id, hitl_policy or ""))


def test_compare_set_refuses_when_revision_moved() -> None:
    repo = _MemRepo()
    store = HitlSessionPolicyStore(repo)
    store.set("thr_1", {"mode": "ask"})
    stale = store.revision("thr_1")
    store.set("thr_1", {"mode": "allow_all"})  # newer user choice lands
    assert store.compare_set("thr_1", {"mode": "ask"}, stale) is False
    assert store.get("thr_1").mode == "allow_all"  # newer choice preserved
    assert len(repo.persisted) == 2  # only the two real sets persisted


def test_compare_set_applies_and_persists() -> None:
    repo = _MemRepo()
    store = HitlSessionPolicyStore(repo)
    store.set("thr_1", {"mode": "ask"})
    current = store.revision("thr_1")
    expected_policy = HitlSessionPolicy(mode="allow_tools", tools=("bash",))
    assert store.compare_set("thr_1", expected_policy, current) is True
    assert store.get("thr_1").allows("bash")
    assert store.revision("thr_1") == current + 1
    assert repo.persisted[-1] == ("thr_1", expected_policy.to_json())


def test_ephemeral_is_dropped_when_a_real_set_lands() -> None:
    repo = MagicMock()
    store = HitlSessionPolicyStore(repo)
    with ephemeral_hitl_policy(store, "thr_1", {"mode": "allow_all"}):
        assert store.get("thr_1").mode == "allow_all"
        store.set("thr_1", {"mode": "ask"})  # user writes during the run
    assert store.get("thr_1").mode == "ask"  # the real set is kept
    repo.update_composer.assert_called_once()


def test_concurrent_set_and_compare_set_keep_revision_consistent() -> None:
    import threading

    store = HitlSessionPolicyStore()
    applied = []
    applied_lock = threading.Lock()

    def writer() -> None:
        for _ in range(2000):
            store.set("thr_1", {"mode": "allow_all"})

    def caser() -> None:
        for _ in range(2000):
            expected = store.revision("thr_1")
            if store.compare_set("thr_1", {"mode": "ask"}, expected):
                with applied_lock:
                    applied.append(expected)

    threads = [threading.Thread(target=writer) for _ in range(2)]
    threads += [threading.Thread(target=caser) for _ in range(2)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    # Every mutation is accounted for exactly once in the revision counter.
    assert store.revision("thr_1") == 2 * 2000 + len(applied)
    assert len(applied) == len(set(applied))  # no CAS wrote the same revision twice
