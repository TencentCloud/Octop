"""PR 1 search contracts, outbox hooks, lease, and projection CAS."""

from __future__ import annotations

import json
import sqlite3
from contextlib import closing, contextmanager
from dataclasses import fields, replace
from inspect import Parameter, signature
from pathlib import Path
from types import SimpleNamespace
from typing import get_args, get_type_hints

import pytest
from langchain_core.messages import AIMessage, HumanMessage, message_to_dict

from octop.config import OctopConfig, load_config, parse_database_config
from octop.infra import search
from octop.infra.db.lease import LEASE_SECONDS
from octop.infra.db.migrate import run_migrations
from octop.infra.db.pool import SqlitePool
from octop.infra.db.repos.agents import AgentRepo
from octop.infra.db.repos.search_outbox import SearchOutboxRepo
from octop.infra.db.repos.thread_messages import ThreadMessageInput
from octop.infra.db.repos.threads import ThreadRepo
from octop.infra.db.repos.users import UserRepo
from octop.infra.db.services import RepoBundle
from octop.infra.db.sqlite_doctor import discover_sqlite_files
from octop.infra.history.projection import message_inputs
from octop.infra.history.retire_v2 import ARCHIVE_NAME, MARKER_NAME, migrate_history_v2
from octop.infra.search import contracts
from octop.infra.search.contracts import sidecar_db_path
from octop.infra.utils.paths import PathLayout


def _seed(tmp_path: Path) -> tuple[SqlitePool, RepoBundle, int, str]:
    db = SqlitePool(tmp_path / "octop.db")
    run_migrations(db)
    repos = RepoBundle.from_pool(db)
    user_id = repos.user_repo.create(username="owner", password_hash="h", role="user")
    repos.agent_repo.create(agent_id="agt", user_id=user_id, name="Agent")
    return db, repos, user_id, "agt"


def _insert_thread(
    repos: RepoBundle, user_id: int, thread_id: str = "thr", title: str | None = "Hello"
) -> None:
    repos.thread_repo.insert(
        thread_id=thread_id,
        agent_id="agt",
        user_id=user_id,
        channel_type="dashboard",
        session_key=thread_id,
        title=title,
    )


def _ops(repo: SearchOutboxRepo) -> list[str]:
    return [row.op for row in repo.fetch_outbox_batch(limit=100)]


def test_search_scopes_default_to_conversations() -> None:
    assert get_args(search.SearchScope) == ("conversations", "files")
    params = signature(search.GlobalSearchServiceProtocol.search).parameters
    assert params["scope"].default == "conversations"
    assert params["limit"].default == 20


def test_recent_conversations_protocol() -> None:
    recent = search.GlobalSearchServiceProtocol.recent
    params = signature(recent).parameters
    assert tuple(params) == ("self", "actor_user_id", "agent_id", "as_user", "limit")
    assert all(
        param.kind == Parameter.KEYWORD_ONLY for name, param in params.items() if name != "self"
    )
    assert params["actor_user_id"].default is Parameter.empty
    assert params["agent_id"].default is None
    assert params["as_user"].default is None
    assert params["limit"].default == 8
    assert get_type_hints(recent) == {
        "actor_user_id": int,
        "agent_id": str | None,
        "as_user": int | None,
        "limit": int,
        "return": tuple[search.ConversationHitItem, ...],
    }


def test_conversation_hit_role_is_exported() -> None:
    assert search.ConversationHitRole is contracts.ConversationHitRole
    assert get_args(search.ConversationHitRole) == ("title", "user", "assistant")
    assert get_type_hints(search.ConversationHitItem)["role"] == search.ConversationHitRole
    for module in (contracts, search):
        assert "ConversationHitRole" in module.__all__


def test_search_does_not_export_removed_contracts() -> None:
    for module in (contracts, search):
        names = set(vars(module)) | set(module.__all__)
        assert not any(name.startswith("SEARCH_ALL_") for name in names)
        assert names.isdisjoint({"ConversationGroupItem", "ExpertHitItem", "ExpertsPage"})


def test_conversations_page_serializes_same_thread_hits_as_separate_rows() -> None:
    assert (
        get_type_hints(search.ConversationsPage)["items"] == tuple[search.ConversationHitItem, ...]
    )
    title_hit = search.ConversationHitItem(
        thread_id="thr",
        agent_id="agt",
        title="Project notes",
        snippet="Project notes",
        highlights=(search.SearchHighlightSpan(0, 7),),
        msg_seq=None,
        anchor_key=None,
        last_active=123,
        generation=2,
    )
    message_hit = replace(
        title_hit,
        snippet="Project update",
        msg_seq=4,
        anchor_key="m4",
        role="assistant",
        agent_name="Planner",
    )
    page = search.ConversationsPage(
        items=(title_hit, message_hit), next_cursor="next", scan_pending=False
    )
    rows = page.to_dict()["items"]
    assert rows == [title_hit.to_dict(), message_hit.to_dict()]
    assert rows[0]["role"] == "title"
    assert rows[0]["agent_name"] is None
    assert rows[1]["role"] == "assistant"
    assert rows[1]["agent_name"] == "Planner"
    assert replace(message_hit, role="user").to_dict()["role"] == "user"


def test_search_response_has_only_single_scope_fields() -> None:
    hit = search.FileHitItem(
        thread_id="thr",
        agent_id="agt",
        producer_agent_id="agt",
        title="Project notes",
        filename="notes.md",
        relative_path="docs/notes.md",
        last_active=123,
        highlights=(search.SearchHighlightSpan(0, 5),),
    )
    assert hit.to_dict()["producer_agent_name"] is None
    hit = replace(hit, producer_agent_name="Writer")
    response = search.SearchResponse(
        items=(hit,),
        next_cursor="next",
        scan_pending=True,
        index_state="backfilling",
        build_epoch=7,
        truncated=False,
        single_char_title_only=False,
        cursor_stale=False,
    )
    expected = {
        "items": [hit.to_dict()],
        "next_cursor": "next",
        "scan_pending": True,
        "index_state": "backfilling",
        "build_epoch": 7,
        "truncated": False,
        "single_char_title_only": False,
        "cursor_stale": False,
    }
    assert {field.name for field in fields(response)} == expected.keys()
    payload = response.to_dict()
    assert payload == expected
    assert payload["items"][0]["producer_agent_name"] == "Writer"


def test_sidecar_db_path_keeps_full_primary_filename() -> None:
    assert sidecar_db_path(Path("octop.db")) == Path("octop.db.search.db")
    assert sidecar_db_path(Path("/data/a.db")) == Path("/data/a.db.search.db")
    assert sidecar_db_path(Path("/data/a.sqlite")) == Path("/data/a.sqlite.search.db")
    assert sidecar_db_path(Path("/data/a.db")) != sidecar_db_path(Path("/data/a.sqlite"))


def test_unactivated_writes_produce_zero_outbox(tmp_path: Path) -> None:
    db, repos, user_id, _agent = _seed(tmp_path)
    _insert_thread(repos, user_id)
    repos.thread_repo.update_title("thr", "Renamed")
    repos.thread_repo.touch_last_active("thr")
    repos.thread_repo.set_contributed("thr", True)
    repos.thread_message_repo.append_if_ready(
        "thr",
        [ThreadMessageInput("m1", "human", '{"text":"hi"}', 1)],
    )
    repos.thread_repo.delete("thr")
    assert repos.search_outbox_repo.fetch_outbox_batch() == []
    db.close()


def test_activation_is_visible_across_repo_instances(tmp_path: Path) -> None:
    path = tmp_path / "octop.db"
    first = SqlitePool(path)
    run_migrations(first)
    second = SqlitePool(path)
    user_id = UserRepo(first).create(username="owner", password_hash="h", role="user")
    AgentRepo(first).create(agent_id="agt", user_id=user_id, name="Agent")
    repo_a = SearchOutboxRepo(first)
    repo_b = SearchOutboxRepo(second)
    assert repo_b.is_any_user_activated() is False
    assert repo_a.activate_user(user_id) is True
    assert repo_b.is_any_user_activated() is True
    assert user_id in repo_b.list_activated_user_ids()
    ThreadRepo(second).insert(
        thread_id="thr",
        agent_id="agt",
        user_id=user_id,
        channel_type="dashboard",
        session_key="sk",
        title="From B",
    )
    assert _ops(repo_b) == ["upsert_title"]
    first.close()
    second.close()


def test_write_hooks_enqueue_when_owner_activated(tmp_path: Path) -> None:
    db, repos, user_id, _agent = _seed(tmp_path)
    repos.search_outbox_repo.activate_user(user_id)
    _insert_thread(repos, user_id, title="Hello")
    repos.thread_repo.update_title("thr", "Renamed")
    repos.thread_repo.touch_last_active("thr")
    repos.thread_repo.set_contributed("thr", True)
    repos.thread_message_repo.append_if_ready(
        "thr",
        [
            ThreadMessageInput("m1", "human", '{"text":"one"}', 1),
            ThreadMessageInput("m2", "ai", '{"text":"two"}', 2),
        ],
    )
    repos.search_outbox_repo.upsert_thread_state("thr", status="ready")
    repos.thread_repo.set_contributed("thr", False)
    repos.thread_repo.delete("thr")
    assert _ops(repos.search_outbox_repo) == [
        "upsert_title",
        "upsert_title",
        "sync_thread_meta",
        "sync_thread_meta",
        "upsert_msg_range",
        "sync_thread_meta",
        "delete_thread",
    ]
    ranges = [
        row for row in repos.search_outbox_repo.fetch_outbox_batch() if row.op == "upsert_msg_range"
    ]
    assert ranges[0].seq_start == 1
    assert ranges[0].seq_end == 2
    db.close()


def test_pending_append_bumps_write_version_for_replace_all_cas(tmp_path: Path) -> None:
    db, repos, user_id, _agent = _seed(tmp_path)
    _insert_thread(repos, user_id)
    messages = repos.thread_message_repo
    messages.mark_projection("thr", "running")
    _status, _generation, before = messages.get_projection_state("thr")
    assert (
        messages.append_if_ready("thr", [ThreadMessageInput("m1", "human", '{"text":"x"}', 1)]) == 0
    )
    _status, _generation, after = messages.get_projection_state("thr")
    assert after == before + 1
    db.close()


def test_contributed_enqueue_requires_activated_viewer(tmp_path: Path) -> None:
    db, repos, owner_id, _agent = _seed(tmp_path)
    stranger = repos.user_repo.create(username="stranger", password_hash="h", role="user")
    repos.agent_repo.create(agent_id="shared", user_id=owner_id, name="Shared")
    with db.transaction() as conn:
        conn.execute("UPDATE agents SET is_shared = 1 WHERE agent_id = 'shared'")
    repos.thread_repo.insert(
        thread_id="pub",
        agent_id="shared",
        user_id=owner_id,
        channel_type="dashboard",
        session_key="pub",
        title="Shared title",
    )
    repos.thread_repo.set_contributed("pub", True)
    repos.search_outbox_repo.activate_user(stranger)
    repos.thread_repo.update_title("pub", "Visible")
    assert _ops(repos.search_outbox_repo) == ["upsert_title"]

    hidden_owner = repos.user_repo.create(username="other", password_hash="h", role="user")
    repos.agent_repo.create(agent_id="private", user_id=hidden_owner, name="Private")
    repos.thread_repo.insert(
        thread_id="priv",
        agent_id="private",
        user_id=hidden_owner,
        channel_type="dashboard",
        session_key="priv",
        title="Secret",
    )
    repos.thread_repo.set_contributed("priv", True)
    repos.thread_repo.update_title("priv", "Still secret")
    assert _ops(repos.search_outbox_repo) == ["upsert_title"]
    db.close()


def test_contributed_enqueue_respects_group_visibility(tmp_path: Path) -> None:
    db, repos, owner_id, _agent = _seed(tmp_path)
    outsider = repos.user_repo.create(username="outsider", password_hash="h", role="user")
    member = repos.user_repo.create(username="member", password_hash="h", role="user")
    repos.agent_repo.create(agent_id="gated", user_id=owner_id, name="Gated")
    repos.agent_repo.set_shared("gated", True)
    group = repos.user_group_repo.create(name="design", description=None)
    repos.user_group_member_repo.add(group.user_group_id, member)
    repos.resource_group_grant_repo.replace("expert", "gated", [group.user_group_id])
    repos.thread_repo.insert(
        thread_id="gated-thr",
        agent_id="gated",
        user_id=owner_id,
        channel_type="dashboard",
        session_key="gated-thr",
        title="Gated title",
    )
    repos.thread_repo.set_contributed("gated-thr", True)

    repos.search_outbox_repo.activate_user(outsider)
    repos.thread_repo.update_title("gated-thr", "Still hidden")
    assert _ops(repos.search_outbox_repo) == []

    repos.search_outbox_repo.activate_user(member)
    repos.thread_repo.update_title("gated-thr", "Visible to member")
    assert _ops(repos.search_outbox_repo) == ["upsert_title"]
    db.close()


def test_agent_and_user_delete_enqueue_when_activated(tmp_path: Path) -> None:
    db, repos, user_id, _agent = _seed(tmp_path)
    repos.search_outbox_repo.activate_user(user_id)
    repos.agent_repo.delete("agt")
    repos.user_repo.delete(user_id)
    assert _ops(repos.search_outbox_repo) == ["delete_agent", "delete_user"]
    db.close()


def test_ack_outbox_ids_does_not_skip_late_lower_ids(tmp_path: Path) -> None:
    db, repos, user_id, _agent = _seed(tmp_path)
    repos.search_outbox_repo.activate_user(user_id)
    with db.transaction() as conn:
        repos.search_outbox_repo.enqueue_in_tx(conn, "upsert_title", thread_id="late")
    first_id = repos.search_outbox_repo.fetch_outbox_batch()[0].id
    with db.transaction() as conn:
        repos.search_outbox_repo.enqueue_in_tx(conn, "sync_thread_meta", thread_id="later")
    later_id = repos.search_outbox_repo.fetch_outbox_batch()[-1].id
    assert later_id > first_id
    deleted = repos.search_outbox_repo.ack_outbox_ids([later_id])
    assert deleted == 1
    remaining = repos.search_outbox_repo.fetch_outbox_batch()
    assert [row.id for row in remaining] == [first_id]
    db.close()


def test_search_worker_lease_claim_renew_expire_release(tmp_path: Path) -> None:
    path = tmp_path / "octop.db"
    first = SqlitePool(path)
    run_migrations(first)
    second = SqlitePool(path)
    repo_a = SearchOutboxRepo(first)
    repo_b = SearchOutboxRepo(second)
    held = repo_a.claim_lease("owner-a", "token-a", seconds=LEASE_SECONDS)
    assert held is not None
    assert held.owner == "owner-a"
    assert repo_b.claim_lease("owner-b", "token-b") is None
    assert repo_a.renew_lease("token-a") is True
    assert repo_b.renew_lease("token-b") is False
    with first.transaction() as conn:
        conn.execute(
            "UPDATE search_worker_lease SET lease_until = 1 WHERE lease_name = 'search_index_worker'"
        )
    taken = repo_b.claim_lease("owner-b", "token-b")
    assert taken is not None
    assert taken.owner == "owner-b"
    repo_a.release_lease("token-a")
    still = repo_b.claim_lease("owner-c", "token-c")
    assert still is None
    repo_b.release_lease("token-b")
    again = repo_a.claim_lease("owner-a", "token-a2")
    assert again is not None
    first.close()
    second.close()


def test_bump_build_epoch_resets_thread_state(tmp_path: Path) -> None:
    db, repos, user_id, _agent = _seed(tmp_path)
    _insert_thread(repos, user_id)
    repos.search_outbox_repo.upsert_thread_state(
        "thr",
        build_epoch=1,
        status="ready",
        indexed_generation=3,
        indexed_max_seq=12,
        title_synced_at=99,
        error="stale sidecar",
    )
    seeded = repos.search_outbox_repo.get_thread_state("thr")
    assert seeded is not None
    assert seeded.indexed_generation == 3
    assert seeded.indexed_max_seq == 12
    assert seeded.title_synced_at == 99
    assert seeded.error == "stale sidecar"
    assert repos.search_outbox_repo.get_build_epoch() == 1
    nxt = repos.search_outbox_repo.bump_build_epoch()
    assert nxt == 2
    state = repos.search_outbox_repo.get_thread_state("thr")
    assert state is not None
    assert state.status == "pending"
    assert state.build_epoch == 2
    assert state.indexed_generation == 0
    assert state.indexed_max_seq == 0
    assert state.title_synced_at == 0
    assert state.error is None
    db.close()


def test_replace_all_cas_detects_write_version_bump(tmp_path: Path) -> None:
    db, repos, user_id, _agent = _seed(tmp_path)
    repos.search_outbox_repo.activate_user(user_id)
    _insert_thread(repos, user_id)
    messages = repos.thread_message_repo
    first = [
        ThreadMessageInput("m1", "human", '{"text":"one"}', 1),
        ThreadMessageInput("m2", "ai", '{"text":"two"}', 2),
    ]
    assert messages.replace_all("thr", first) == 2
    status, generation, write_version = messages.get_projection_state("thr")
    assert status == "ready"
    assert generation == 2
    assert write_version >= 1

    original = db.transaction
    bumped = {"done": False}

    @contextmanager
    def racing_transaction():
        with original() as conn:
            yield conn
        if not bumped["done"]:
            # After the start transaction marks running, simulate a concurrent turn.
            state = messages.get_projection_state("thr")
            if state[0] == "running":
                bumped["done"] = True
                messages.bump_write_version("thr")

    db.transaction = racing_transaction  # type: ignore[method-assign]
    try:
        messages.replace_all(
            "thr",
            [
                ThreadMessageInput("m1", "human", '{"text":"one"}', 1),
                ThreadMessageInput("m2", "ai", '{"text":"two"}', 2),
                ThreadMessageInput("m3", "human", '{"text":"three"}', 3),
            ],
        )
    finally:
        db.transaction = original  # type: ignore[method-assign]
    status, generation_after, _wv = messages.get_projection_state("thr")
    assert bumped["done"] is True
    assert status == "pending"
    assert generation_after == generation
    db.close()


def test_replace_all_generation_is_monotonic(tmp_path: Path) -> None:
    db, repos, user_id, _agent = _seed(tmp_path)
    _insert_thread(repos, user_id)
    messages = repos.thread_message_repo
    payload = [ThreadMessageInput("m1", "human", '{"text":"one"}', 1)]
    messages.replace_all("thr", payload)
    _status, gen1, _wv1 = messages.get_projection_state("thr")
    messages.replace_all("thr", payload)
    _status, gen2, _wv2 = messages.get_projection_state("thr")
    assert gen1 == 2
    assert gen2 == 3
    db.close()


def test_read_rows_if_ready_requires_ready_matching_generation(tmp_path: Path) -> None:
    db, repos, user_id, _agent = _seed(tmp_path)
    _insert_thread(repos, user_id)
    messages = repos.thread_message_repo
    messages.append_if_ready(
        "thr",
        [
            ThreadMessageInput("m1", "human", '{"text":"one"}', 1),
            ThreadMessageInput("m2", "ai", '{"text":"two"}', 2),
        ],
    )
    _status, generation, _wv = messages.get_projection_state("thr")
    rows = messages.read_rows_if_ready("thr", [1, 2], expected_generation=generation)
    assert rows is not None
    assert [row.message_id for row in rows] == ["m1", "m2"]
    assert messages.read_rows_if_ready("thr", [1], expected_generation=generation + 1) is None
    messages.mark_projection("thr", "running")
    assert messages.read_rows_if_ready("thr", [1], expected_generation=generation) is None
    db.close()


def test_read_rows_if_ready_uses_connect_snapshot(tmp_path: Path) -> None:
    db, repos, user_id, _agent = _seed(tmp_path)
    _insert_thread(repos, user_id)
    messages = repos.thread_message_repo
    messages.append_if_ready(
        "thr",
        [
            ThreadMessageInput("m1", "human", '{"text":"one"}', 1),
            ThreadMessageInput("m2", "ai", '{"text":"two"}', 2),
        ],
    )
    _status, generation, _wv = messages.get_projection_state("thr")
    original_transaction = db.transaction

    def _forbid_write_transaction() -> None:
        raise AssertionError("read_rows_if_ready must not start a write transaction")

    db.transaction = _forbid_write_transaction  # type: ignore[method-assign]
    try:
        matched = messages.read_rows_if_ready("thr", [1, 2], expected_generation=generation)
        assert matched is not None
        assert [row.message_id for row in matched] == ["m1", "m2"]
        empty = messages.read_rows_if_ready("thr", [], expected_generation=generation)
        assert empty == []
        missing = messages.read_rows_if_ready("thr", [1, 99], expected_generation=generation)
        assert missing is not None
        assert [row.seq for row in missing] == [1]
        assert messages.read_rows_if_ready("thr", [1], expected_generation=generation + 1) is None
        assert messages.read_rows_if_ready("missing", [1]) is None
    finally:
        db.transaction = original_transaction  # type: ignore[method-assign]
    messages.mark_projection("thr", "running")
    db.transaction = _forbid_write_transaction  # type: ignore[method-assign]
    try:
        assert messages.read_rows_if_ready("thr", [1], expected_generation=generation) is None
        assert messages.read_rows_if_ready("thr", [], expected_generation=generation) is None
    finally:
        db.transaction = original_transaction  # type: ignore[method-assign]
    db.close()


def test_pool_max_size_default_and_env_override(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    cfg = parse_database_config({"driver": "sqlite", "sqlite_path": "octop.db"})
    assert cfg.pool_max_size == 8
    path = tmp_path / "config.json"
    path.write_text(json.dumps({"database": {"driver": "sqlite", "pool_max_size": 8}}))
    loaded = load_config(path)
    assert loaded.database.pool_max_size == 8
    monkeypatch.setenv("OCTOP_DATABASE_POOL_MAX_SIZE", "12")
    overridden = load_config(path)
    assert overridden.database.pool_max_size == 12


def test_sqlite_doctor_ignores_search_sidecar(tmp_path: Path) -> None:
    control = tmp_path / "octop.db"
    sidecar = tmp_path / "octop.db.search.db"
    control.write_bytes(b"")
    sidecar.write_bytes(b"")
    found = discover_sqlite_files(tmp_path)
    assert control.resolve() in found
    assert sidecar.resolve() not in found


def test_primary_db_id_is_stable(tmp_path: Path) -> None:
    db, repos, _user_id, _agent = _seed(tmp_path)
    first = repos.search_outbox_repo.get_or_init_primary_db_id()
    second = SearchOutboxRepo(db).get_or_init_primary_db_id()
    assert first == second
    db.close()


def test_retire_v2_seq_reorder_bumps_generation_and_enqueues(tmp_path: Path) -> None:
    paths = PathLayout(tmp_path / "home")
    paths.root.mkdir(parents=True)
    pool = SqlitePool(paths.db)
    run_migrations(pool)
    repos = RepoBundle.from_pool(pool)
    user_id = repos.user_repo.create(username="owner", password_hash="h", role="user")
    repos.agent_repo.create(agent_id="agent", user_id=user_id, name="Agent")
    repos.thread_repo.insert(
        thread_id="a",
        agent_id="agent",
        user_id=user_id,
        channel_type="dashboard",
        session_key="a",
        last_active=0,
    )
    repos.search_outbox_repo.activate_user(user_id)
    prefix = HumanMessage(content="prefix", id="prefix")
    tail = HumanMessage(content="tail", id="tail")
    archived = AIMessage(content="archived", id="archived")
    repos.thread_message_repo.replace_all("a", message_inputs([prefix, tail]))
    _status, generation_before, write_before = repos.thread_message_repo.get_projection_state("a")
    with closing(sqlite3.connect(paths.root / ARCHIVE_NAME)) as conn, conn:
        conn.executescript(
            """
            CREATE TABLE archive_meta (version INTEGER, identity TEXT);
            INSERT INTO archive_meta VALUES (1, 'original-host');
            CREATE TABLE segments (
              id INTEGER PRIMARY KEY, thread_id TEXT, agent_id TEXT, format TEXT,
              legacy_start INTEGER, legacy_end INTEGER, anchor TEXT,
              trajectory_start INTEGER, trajectory_end INTEGER
            );
            CREATE TABLE turns (id TEXT PRIMARY KEY, segment_id INTEGER);
            CREATE TABLE documents (
              id TEXT PRIMARY KEY, thread_id TEXT, turn_id TEXT, kind TEXT, seq INTEGER, data TEXT
            );
            CREATE TABLE bodies (digest TEXT PRIMARY KEY, value TEXT);
            """
        )
        conn.execute("INSERT INTO segments VALUES (1,'a','agent','legacy',0,1,NULL,0,NULL)")
        conn.execute("INSERT INTO turns VALUES ('turn-1',1)")
        conn.execute("INSERT INTO segments VALUES (2,'a','agent','v2',0,NULL,NULL,0,NULL)")
        conn.execute("INSERT INTO turns VALUES ('turn-2',2)")
        conn.execute("INSERT INTO segments VALUES (3,'a','agent','legacy',1,NULL,NULL,0,NULL)")
        conn.execute("INSERT INTO turns VALUES ('turn-3',3)")
        conn.execute(
            "INSERT INTO documents VALUES (?,?,?,?,?,?)",
            (
                "message-a-1",
                "a",
                "turn-2",
                "message",
                1,
                json.dumps(["value", message_to_dict(archived)]),
            ),
        )
    (paths.root / MARKER_NAME).write_text("required", encoding="utf-8")
    registry = SimpleNamespace(
        get_row=repos.agent_repo.get,
        get_config=lambda _: {},
        octop_config=OctopConfig(),
    )
    migrate_history_v2(paths, pool, registry)
    _status, generation_after, write_after = repos.thread_message_repo.get_projection_state("a")
    assert generation_after == generation_before + 1
    assert write_after == write_before + 1
    rebuilds = [
        row for row in repos.search_outbox_repo.fetch_outbox_batch() if row.op == "rebuild_thread"
    ]
    assert rebuilds
    assert rebuilds[-1].thread_id == "a"
    assert rebuilds[-1].generation == generation_after
    pool.close()
