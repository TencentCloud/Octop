"""PR 3 search service: scope, batching, files, and history anchors."""

from __future__ import annotations

import sqlite3
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from langchain_core.messages import AIMessage, HumanMessage
from tests.unit.search.fakes import FakeSearchStore, FakeSearchWorker
from tests.unit.search.harness import (
    add_message,
    insert_thread,
    make_search,
    make_services,
    migrate,
    seed_user_agent,
    set_artifacts,
)

from octop.api.deps import current_user, get_server
from octop.api.routers.chat.history import router as history_router
from octop.api.routers.chat.search import router as search_router
from octop.infra.db.pool import SqlitePool
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.history.projection import message_inputs
from octop.infra.search.cursors import decode_cursor, encode_cursor
from octop.infra.search.scope import resolve_search_scope
from octop.infra.search.snapshot import read_snapshot
from octop.infra.users.groups import RESOURCE_EXPERT, GroupAccess
from octop.infra.users.identity import User


@pytest.fixture
def env(tmp_path: Path):
    pool = SqlitePool(tmp_path / "octop.db")
    repos = migrate(pool)
    services = make_services(pool, tmp_path)
    owner = seed_user_agent(repos, username="owner", role="user", agent_id="agt")
    store = FakeSearchStore()
    worker = FakeSearchWorker(store)
    search = make_search(services, worker)
    try:
        yield {
            "pool": pool,
            "repos": repos,
            "services": services,
            "owner": owner,
            "store": store,
            "worker": worker,
            "search": search,
            "tmp": tmp_path,
        }
    finally:
        pool.close()


def _activate(env: dict) -> None:
    env["worker"].warmup(scope=resolve_search_scope(env["services"], actor_user_id=env["owner"]))


def test_scope_regular_shared_and_admin_rules(env: dict) -> None:
    repos = env["repos"]
    other = repos.user_repo.create(username="other", password_hash="h", role="user")
    admin = repos.user_repo.create(username="root", password_hash="h", role="admin")
    repos.agent_repo.create(agent_id="shared", user_id=other, name="Shared")
    repos.agent_repo.set_shared("shared", True)
    insert_thread(
        repos,
        thread_id="own",
        agent_id="agt",
        user_id=env["owner"],
        title="mine",
        last_active=10,
        store=env["store"],
    )
    insert_thread(
        repos,
        thread_id="priv",
        agent_id="shared",
        user_id=other,
        title="secret-title",
        last_active=20,
        store=env["store"],
    )
    insert_thread(
        repos,
        thread_id="contrib",
        agent_id="shared",
        user_id=other,
        title="shared-title",
        last_active=30,
        store=env["store"],
    )
    repos.thread_repo.set_contributed("contrib", True)
    env["store"].set_contributed("contrib", True)

    scope = resolve_search_scope(env["services"], actor_user_id=env["owner"])
    assert "agt" in (scope.visible_agent_ids or [])
    assert "shared" in (scope.visible_agent_ids or [])

    env["search"].warmup(actor_user_id=env["owner"])
    page = env["search"].search(
        actor_user_id=env["owner"], query="secret-title", scope="conversations"
    )
    assert page.items == ()

    page = env["search"].search(
        actor_user_id=env["owner"], query="shared-title", scope="conversations"
    )
    assert [item.thread_id for item in page.items] == ["contrib"]

    repos.thread_repo.set_contributed("contrib", False)
    env["store"].set_contributed("contrib", False)
    page = env["search"].search(
        actor_user_id=env["owner"], query="shared-title", scope="conversations"
    )
    assert page.items == ()

    admin_scope = resolve_search_scope(env["services"], actor_user_id=admin)
    assert admin_scope.is_admin_view is True
    self_scope = resolve_search_scope(env["services"], actor_user_id=admin, as_user=admin)
    assert self_scope.effective_user_id == admin
    assert self_scope.is_admin_view is True
    proxy = resolve_search_scope(env["services"], actor_user_id=admin, as_user=other)
    assert proxy.effective_user_id == other
    assert proxy.visible_agent_ids == frozenset({"shared"})

    with pytest.raises(OctopError):
        resolve_search_scope(env["services"], actor_user_id=env["owner"], as_user=other)


def test_group_revoke_hides_shared_expert(env: dict) -> None:
    repos = env["repos"]
    other = repos.user_repo.create(username="owner2", password_hash="h", role="user")
    repos.agent_repo.create(agent_id="gagt", user_id=other, name="Grouped")
    repos.agent_repo.set_shared("gagt", True)
    group = repos.user_group_repo.create(name="g", description=None)
    repos.user_group_member_repo.add(group.user_group_id, env["owner"])
    GroupAccess(repos).set_visibility(RESOURCE_EXPERT, "gagt", "groups", [group.user_group_id])
    insert_thread(
        repos,
        thread_id="gt",
        agent_id="gagt",
        user_id=other,
        title="grouped-title",
        last_active=5,
        store=env["store"],
    )
    repos.thread_repo.set_contributed("gt", True)
    env["store"].set_contributed("gt", True)
    _activate(env)
    page = env["search"].search(
        actor_user_id=env["owner"], query="grouped-title", scope="conversations"
    )
    assert [item.thread_id for item in page.items] == ["gt"]
    assert [item.thread_id for item in env["search"].recent(actor_user_id=env["owner"])] == ["gt"]
    first = env["search"].search(actor_user_id=env["owner"], query="grouped-title", limit=1)
    assert first.next_cursor
    repos.user_group_member_repo.remove(group.user_group_id, env["owner"])
    stale = env["search"].search(
        actor_user_id=env["owner"], query="grouped-title", cursor=first.next_cursor
    )
    assert stale.cursor_stale and not stale.items and stale.next_cursor is None
    assert env["search"].recent(actor_user_id=env["owner"]) == ()
    page = env["search"].search(
        actor_user_id=env["owner"], query="grouped-title", scope="conversations"
    )
    assert page.items == ()


def test_cjk_body_and_ascii_single_char_title_only(env: dict) -> None:
    repos = env["repos"]
    insert_thread(
        repos,
        thread_id="t1",
        agent_id="agt",
        user_id=env["owner"],
        title="alpha title",
        last_active=9,
        store=env["store"],
    )
    add_message(
        repos,
        env["store"],
        thread_id="t1",
        agent_id="agt",
        user_id=env["owner"],
        seq_text="请尽快回滚这次发布 alpha",
        last_active=9,
        message_id="m1",
    )
    _activate(env)
    body = env["search"].search(actor_user_id=env["owner"], query="滚", scope="conversations")
    assert body.items
    assert body.single_char_title_only is False
    ascii_q = env["search"].search(
        actor_user_id=env["owner"], query="a", scope="conversations", limit=1
    )
    assert ascii_q.next_cursor is None
    assert ascii_q.items[0].msg_seq is None
    assert ascii_q.single_char_title_only is True
    assert [item.thread_id for item in ascii_q.items] == ["t1"]


@pytest.mark.parametrize(
    ("scope", "title_only", "field", "expected"),
    [
        ("conversations", True, "thread_id", "t1"),
        ("files", False, "filename", "plan.txt"),
    ],
)
def test_single_char_title_only_is_conversation_specific(
    env: dict, scope: str, title_only: bool, field: str, expected: str
) -> None:
    repos = env["repos"]
    insert_thread(
        repos, thread_id="t1", agent_id="agt", user_id=env["owner"], title="alpha", last_active=1
    )
    set_artifacts(repos.thread_repo, "t1", ["docs/plan.txt"])
    client, _ = _http_server(env)
    response = client.get("/api/threads/search", params={"q": "a", "scope": scope})
    assert response.status_code == 200
    body = response.json()
    assert [item[field] for item in body["items"]] == [expected]
    assert body["single_char_title_only"] is title_only


@pytest.fixture
def fetched_rows(env: dict, monkeypatch: pytest.MonkeyPatch) -> list[dict]:
    """Count actual rows returned by SQLite, before Python filters any out."""
    fetched: list[dict] = []

    def record(cursor, values):
        row = sqlite3.Row(cursor, values)
        fetched.append(dict(row))
        return row

    with env["pool"].connect() as conn:
        monkeypatch.setattr(conn, "row_factory", record)
    return fetched


def test_recheck_reads_exact_message_pairs(env: dict, fetched_rows: list[dict]) -> None:
    for i in range(3):
        thread = {"thread_id": str(i), "agent_id": "agt", "user_id": env["owner"], "last_active": i}
        insert_thread(env["repos"], **thread, title="other")
        for j in range(3):
            add_message(
                env["repos"],
                env["store"],
                **thread,
                message_id=f"{i}:{j}",
                seq_text="match" if i == j else "unrelated",
            )
    _activate(env)
    fetched_rows.clear()
    page = env["search"].search(actor_user_id=env["owner"], query="match")
    assert len(page.items) == 3
    assert sorted(row["message_id"] for row in fetched_rows if "message_json" in row) == [
        "0:0",
        "1:1",
        "2:2",
    ]


def test_scattered_grams_501st_hit_and_empty_batches(env: dict) -> None:
    repos = env["repos"]
    insert_thread(
        repos,
        thread_id="noise",
        agent_id="agt",
        user_id=env["owner"],
        title="noise",
        last_active=1000,
        store=env["store"],
    )
    for i in range(500):
        add_message(
            repos,
            env["store"],
            thread_id="noise",
            agent_id="agt",
            user_id=env["owner"],
            seq_text="ab xx bc xx cd",
            last_active=1000,
            message_id=f"n{i}",
        )
    insert_thread(
        repos,
        thread_id="real",
        agent_id="agt",
        user_id=env["owner"],
        title="real",
        last_active=1,
        store=env["store"],
    )
    add_message(
        repos,
        env["store"],
        thread_id="real",
        agent_id="agt",
        user_id=env["owner"],
        seq_text="the abcd token",
        last_active=1,
        message_id="hit",
    )
    _activate(env)
    page = env["search"].search(
        actor_user_id=env["owner"], query="abcd", scope="conversations", limit=20
    )
    assert [(item.thread_id, item.anchor_key) for item in page.items] == [("real", "msg:hit")]
    assert page.next_cursor is None
    assert page.scan_pending is False


def test_one_thread_1001_hits_keeps_older_thread(env: dict) -> None:
    repos = env["repos"]
    insert_thread(
        repos,
        thread_id="big",
        agent_id="agt",
        user_id=env["owner"],
        title="big",
        last_active=50,
        store=env["store"],
    )
    for i in range(1001):
        add_message(
            repos,
            env["store"],
            thread_id="big",
            agent_id="agt",
            user_id=env["owner"],
            seq_text="match-token here",
            last_active=50,
            message_id=f"b{i}",
        )
    insert_thread(
        repos,
        thread_id="old",
        agent_id="agt",
        user_id=env["owner"],
        title="old",
        last_active=1,
        store=env["store"],
    )
    add_message(
        repos,
        env["store"],
        thread_id="old",
        agent_id="agt",
        user_id=env["owner"],
        seq_text="match-token there",
        last_active=1,
        message_id="o1",
    )
    _activate(env)
    search = env["search"]
    store = env["store"]
    with (
        patch.object(store, "search_candidates", wraps=store.search_candidates) as candidates,
        patch.object(search, "_recheck_loaded", wraps=search._recheck_loaded) as recheck,
    ):
        page = search.search(actor_user_id=env["owner"], query="match-token")
    assert len(page.items) == 20
    assert recheck.call_count == 20
    assert [
        (call.kwargs["kind"], call.kwargs["thread_id"]) for call in candidates.call_args_list
    ] == [("title", None), ("message", None)]
    assert page.next_cursor
    payload = decode_cursor(page.next_cursor)
    assert payload is not None and payload["tier"] == "phrase"
    assert payload["store_cursor"] == next(doc.cursor() for doc in store.docs if doc.msg_seq == 982)

    hits = list(page.items)
    for _ in range(50):
        assert page.next_cursor and not page.scan_pending
        page = search.search(
            actor_user_id=env["owner"], query="match-token", cursor=page.next_cursor
        )
        hits.extend(page.items)
    assert page.next_cursor is None
    assert [(hit.thread_id, hit.msg_seq, hit.anchor_key) for hit in hits] == [
        ("big", i + 1, f"msg:b{i}") for i in reversed(range(1001))
    ] + [("old", 1, "msg:o1")]


def test_forty_one_hits_page_20_20_1(env: dict) -> None:
    repos = env["repos"]
    for i in range(41):
        tid = f"t{i:02d}"
        insert_thread(
            repos,
            thread_id=tid,
            agent_id="agt",
            user_id=env["owner"],
            title=f"thread {i}",
            last_active=100 - i,
            store=env["store"],
        )
        add_message(
            repos,
            env["store"],
            thread_id=tid,
            agent_id="agt",
            user_id=env["owner"],
            seq_text="hello body",
            last_active=100 - i,
            message_id=f"m{i}",
        )
    _activate(env)
    first = env["search"].search(
        actor_user_id=env["owner"], query="hello", scope="conversations", limit=20
    )
    assert len(first.items) == 20
    second = env["search"].search(
        actor_user_id=env["owner"],
        query="hello",
        scope="conversations",
        limit=20,
        cursor=first.next_cursor,
    )
    assert len(second.items) == 20
    third = env["search"].search(
        actor_user_id=env["owner"],
        query="hello",
        scope="conversations",
        limit=20,
        cursor=second.next_cursor,
    )
    assert len(third.items) == 1
    seen = [item.thread_id for item in (*first.items, *second.items, *third.items)]
    assert seen == [f"t{i:02d}" for i in range(41)]
    assert third.next_cursor is None


def test_title_ranks_above_newer_body_without_hiding_its_messages(env: dict) -> None:
    repos = env["repos"]
    insert_thread(
        repos,
        thread_id="new",
        agent_id="agt",
        user_id=env["owner"],
        title="recent",
        last_active=90,
        store=env["store"],
    )
    add_message(
        repos,
        env["store"],
        thread_id="new",
        agent_id="agt",
        user_id=env["owner"],
        seq_text="unique-phrase in body",
        last_active=90,
        message_id="n1",
    )
    insert_thread(
        repos,
        thread_id="old",
        agent_id="agt",
        user_id=env["owner"],
        title="unique-phrase title",
        last_active=2,
        store=env["store"],
    )
    add_message(
        repos,
        env["store"],
        thread_id="old",
        agent_id="agt",
        user_id=env["owner"],
        seq_text="unique-phrase also body",
        last_active=2,
        message_id="o1",
    )
    _activate(env)
    page = env["search"].search(
        actor_user_id=env["owner"], query="unique-phrase", scope="conversations"
    )
    assert [(item.thread_id, item.msg_seq, item.anchor_key) for item in page.items] == [
        ("old", None, None),
        ("new", 1, "msg:n1"),
        ("old", 1, "msg:o1"),
    ]
    assert page.items[0].snippet == "unique-phrase title"
    assert page.items[1].snippet == "unique-phrase in body"
    assert [span.to_dict() for span in page.items[1].highlights] == [{"start": 0, "end": 13}]
    assert page.next_cursor is None


def test_cursor_stale_on_epoch_change(env: dict) -> None:
    repos = env["repos"]
    for i in range(21):
        insert_thread(
            repos,
            thread_id=f"c{i}",
            agent_id="agt",
            user_id=env["owner"],
            title="cursor-title",
            last_active=50 - i,
            store=env["store"],
        )
    _activate(env)
    first = env["search"].search(
        actor_user_id=env["owner"], query="cursor-title", scope="conversations", limit=20
    )
    assert first.next_cursor
    payload = decode_cursor(first.next_cursor)
    assert payload is not None
    for change in ({"tier": "unknown"}, {"store_cursor": [1]}, {"q": "other"}, {"k": "files"}):
        invalid = env["search"].search(
            actor_user_id=env["owner"],
            query="cursor-title",
            cursor=encode_cursor({**payload, **change}),
        )
        assert invalid.cursor_stale and not invalid.items and invalid.next_cursor is None
    env["worker"].build_epoch = 2
    stale = env["search"].search(
        actor_user_id=env["owner"],
        query="cursor-title",
        scope="conversations",
        cursor=first.next_cursor,
    )
    assert stale.cursor_stale is True
    assert stale.items == ()


def test_files_match_name_ext_path_and_hide_escape(env: dict) -> None:
    repos = env["repos"]
    insert_thread(
        repos,
        thread_id="ft",
        agent_id="agt",
        user_id=env["owner"],
        title="files",
        last_active=8,
        store=env["store"],
    )
    set_artifacts(
        repos.thread_repo,
        "ft",
        ["reports/summary.xlsx", "nested/path/readme.md", "../secret.txt", "/etc/passwd"],
    )
    page = env["search"].search(actor_user_id=env["owner"], query="summary", scope="files")
    assert [item.filename for item in page.items] == ["summary.xlsx"]
    ext = env["search"].search(actor_user_id=env["owner"], query=".xlsx", scope="files")
    assert ext.items[0].relative_path == "reports/summary.xlsx"
    path = env["search"].search(actor_user_id=env["owner"], query="nested/path", scope="files")
    assert path.items[0].filename == "readme.md"
    leaked = env["search"].search(actor_user_id=env["owner"], query="secret", scope="files")
    assert leaked.items == ()
    leaked2 = env["search"].search(actor_user_id=env["owner"], query="passwd", scope="files")
    assert leaked2.items == ()


def test_team_producer_and_protected_shared_path(env: dict) -> None:
    repos = env["repos"]
    member_owner = repos.user_repo.create(username="mem", password_hash="h", role="user")
    repos.agent_repo.create(agent_id="team", user_id=env["owner"], name="Team", kind="team")
    repos.agent_repo.create(agent_id="member", user_id=member_owner, name="Member")
    insert_thread(
        repos,
        thread_id="room",
        agent_id="team",
        user_id=env["owner"],
        title="room",
        last_active=4,
        store=env["store"],
    )
    set_artifacts(
        repos.thread_repo,
        "room",
        [{"path": "out/result.txt", "agent_id": "member"}],
    )
    hidden = env["search"].search(actor_user_id=env["owner"], query="result.txt", scope="files")
    # Producer is a private expert owned by someone else, so the file stays hidden.
    assert hidden.items == ()

    repos.agent_repo.set_shared("member", True)
    agent_repo = env["services"].repos.agent_repo
    with patch.object(agent_repo, "get", wraps=agent_repo.get) as get_agent:
        visible = env["search"].search(
            actor_user_id=env["owner"], query="result.txt", scope="files"
        )
    get_agent.assert_called_once_with("member")
    (hit,) = visible.items
    assert hit.agent_id == "team"
    assert hit.producer_agent_id == "member"
    assert hit.to_dict()["producer_agent_name"] == "Member"

    stranger = repos.user_repo.create(username="str", password_hash="h", role="user")
    repos.agent_repo.set_shared("agt", True)
    insert_thread(
        repos,
        thread_id="sh",
        agent_id="agt",
        user_id=env["owner"],
        title="shared-files",
        last_active=3,
        store=env["store"],
    )
    repos.thread_repo.set_contributed("sh", True)
    env["store"].set_contributed("sh", True)
    set_artifacts(repos.thread_repo, "sh", ["skills/hidden.md", "notes/ok.md"])
    visible = env["search"].search(actor_user_id=stranger, query="ok.md", scope="files")
    assert [item.filename for item in visible.items] == ["ok.md"]
    blocked = env["search"].search(actor_user_id=stranger, query="hidden.md", scope="files")
    assert blocked.items == ()


def test_history_around_missing_id_duplicate_rebuild_and_revoke(env: dict) -> None:
    repos = env["repos"]
    insert_thread(
        repos,
        thread_id="h1",
        agent_id="agt",
        user_id=env["owner"],
        title="hist",
        last_active=7,
        store=env["store"],
    )
    add_message(
        repos,
        env["store"],
        thread_id="h1",
        agent_id="agt",
        user_id=env["owner"],
        seq_text="same body",
        last_active=7,
        message_id=None,
    )
    add_message(
        repos,
        env["store"],
        thread_id="h1",
        agent_id="agt",
        user_id=env["owner"],
        seq_text="same body",
        last_active=7,
        message_id="dup",
    )
    around = env["search"].history_around(
        actor_user_id=env["owner"],
        agent_id="agt",
        thread_id="h1",
        anchor="seq:1:1",
    )
    assert around.anchor_stale is False
    assert around.target_anchor_key == "seq:1:1"
    assert around.messages[0].anchor_key == "seq:1:1"
    dup = env["search"].history_around(
        actor_user_id=env["owner"],
        agent_id="agt",
        thread_id="h1",
        anchor="msg:dup",
    )
    assert dup.target_anchor_key == "msg:dup"

    with repos.db.transaction() as conn:
        conn.execute(
            "UPDATE thread_history_projection SET generation = 2 WHERE thread_id = ?",
            ("h1",),
        )
    stale = env["search"].history_around(
        actor_user_id=env["owner"],
        agent_id="agt",
        thread_id="h1",
        anchor="seq:1:1",
    )
    assert stale.anchor_stale is True

    other = repos.user_repo.create(username="x", password_hash="h", role="user")
    with pytest.raises(OctopError):
        env["search"].history_around(
            actor_user_id=other,
            agent_id="agt",
            thread_id="h1",
            anchor="msg:dup",
        )


def test_default_search_and_independent_scope_responses(env: dict) -> None:
    repos = env["repos"]
    insert_thread(
        repos,
        thread_id="a1",
        agent_id="agt",
        user_id=env["owner"],
        title="block-title",
        last_active=6,
        store=env["store"],
    )
    set_artifacts(repos.thread_repo, "a1", ["docs/block-title.txt"])
    search = env["search"].search
    result = search(actor_user_id=env["owner"], query="block-title")
    assert [item.thread_id for item in result.items] == ["a1"]
    assert result == search(actor_user_id=env["owner"], query="block-title", scope="conversations")

    client, _ = _http_server(env)
    for scope, expected in (
        ("conversations", {"thread_id": "a1", "role": "title", "agent_name": "Agent agt"}),
        ("files", {"filename": "block-title.txt", "producer_agent_name": "Agent agt"}),
    ):
        response = client.get("/api/threads/search", params={"q": "block-title", "scope": scope})
        assert response.status_code == 200
        payload = response.json()
        assert set(payload) == {
            "items",
            "next_cursor",
            "scan_pending",
            "index_state",
            "build_epoch",
            "truncated",
            "single_char_title_only",
            "cursor_stale",
        }
        assert len(payload["items"]) == 1
        assert expected.items() <= payload["items"][0].items()
    empty = search(actor_user_id=env["owner"], query="  ").to_dict()
    assert empty["items"] == []
    assert empty.keys() == result.to_dict().keys()


@pytest.mark.parametrize("scope", ["all", "experts"])
@pytest.mark.parametrize("query", ["foo", "   "])
def test_removed_search_scopes_are_rejected(env: dict, scope: str, query: str) -> None:
    with pytest.raises(ValueError, match=f"unsupported search scope: {scope!r}"):
        env["search"].search(actor_user_id=env["owner"], query=query, scope=scope)
    client, _ = _http_server(env)
    response = client.get("/api/threads/search", params={"q": query, "scope": scope})
    assert response.status_code == 422
    assert response.json()["detail"][0]["loc"] == ["query", "scope"]


def test_http_endpoints_use_runtime_service(env: dict) -> None:
    repos = env["repos"]
    insert_thread(
        repos,
        thread_id="http1",
        agent_id="agt",
        user_id=env["owner"],
        title="http-title",
        last_active=11,
        store=env["store"],
    )
    app = FastAPI()
    app.include_router(search_router, prefix="/api")
    user = User(id=env["owner"], username="owner", role="user", display_name=None)
    server = type(
        "S",
        (),
        {
            "services": env["services"],
            "app_runtime": type(
                "R",
                (),
                {
                    "search_service": env["search"],
                    "agent_registry": type(
                        "A", (), {"get_row": staticmethod(env["repos"].agent_repo.get)}
                    )(),
                },
            )(),
        },
    )()
    app.dependency_overrides[current_user] = lambda: user
    app.dependency_overrides[get_server] = lambda: server
    client = TestClient(app)
    warm = client.post("/api/threads/search/warmup", json={})
    assert warm.status_code == 200
    assert warm.json()["activated"] is True
    status = client.get("/api/threads/search/status")
    assert status.status_code == 200
    found = client.get("/api/threads/search", params={"q": "http-title"})
    assert found.status_code == 200
    body = found.json()
    (hit,) = body["items"]
    assert hit["thread_id"] == "http1"
    assert hit["snippet"] == "http-title"
    assert hit["highlights"] == [{"start": 0, "end": 10}]
    assert hit["msg_seq"] is None and hit["anchor_key"] is None
    assert {"best_hit", "hit_count"}.isdisjoint(hit)
    assert {"conversations", "files"}.isdisjoint(body)
    assert "next_cursor" in body


def _http_server(env: dict) -> tuple[TestClient, User]:
    app = FastAPI()
    app.include_router(search_router, prefix="/api")
    app.include_router(history_router, prefix="/api")

    @app.exception_handler(OctopError)
    async def _octop_error(_request: object, exc: OctopError):
        from fastapi.responses import JSONResponse

        return JSONResponse({"code": exc.code, "message": str(exc)}, status_code=exc.status or 400)

    user = User(id=env["owner"], username="owner", role="user", display_name=None)
    server = type(
        "S",
        (),
        {
            "services": env["services"],
            "user_manager": SimpleNamespace(get_by_id=env["repos"].user_repo.get),
            "app_runtime": type(
                "R",
                (),
                {
                    "search_service": env["search"],
                    "agent_registry": type(
                        "A", (), {"get_row": staticmethod(env["repos"].agent_repo.get)}
                    )(),
                },
            )(),
        },
    )()
    app.dependency_overrides[current_user] = lambda: user
    app.dependency_overrides[get_server] = lambda: server
    return TestClient(app), user


def test_http_search_roles_and_agent_names(env: dict) -> None:
    repos = env["repos"]
    repos.agent_repo.create(agent_id="second", user_id=env["owner"], name="Second")
    for agent_id in ("agt", "second"):
        insert_thread(
            repos,
            thread_id=agent_id,
            agent_id=agent_id,
            user_id=env["owner"],
            title="match",
            last_active=10,
            store=env["store"],
        )
        for i in (1, 2):
            add_message(
                repos,
                env["store"],
                thread_id=agent_id,
                agent_id=agent_id,
                user_id=env["owner"],
                seq_text="match",
                last_active=10,
                message_id=f"{agent_id}{i}",
            )
    # The projected role is authoritative even when the serialized payload differs.
    with repos.db.transaction() as conn:
        for mid, role in (("agt2", "ai"), ("second1", " USER "), ("second2", "assistant")):
            conn.execute("UPDATE thread_messages SET role = ? WHERE message_id = ?", (role, mid))
    _activate(env)
    client, _ = _http_server(env)
    response = client.get("/api/threads/search", params={"q": "match"})
    assert response.status_code == 200
    assert [
        (row["thread_id"], row["msg_seq"], row["role"], row["agent_name"])
        for row in response.json()["items"]
    ] == [
        ("second", None, "title", "Second"),
        ("agt", None, "title", "Agent agt"),
        ("second", 2, "assistant", "Second"),
        ("second", 1, "user", "Second"),
        ("agt", 2, "assistant", "Agent agt"),
        ("agt", 1, "user", "Agent agt"),
    ]


def test_http_recent_visibility_order_and_revocation(env: dict) -> None:
    repos = env["repos"]
    other = seed_user_agent(repos, username="other", role="user", agent_id="shared")
    repos.agent_repo.set_shared("shared", True)
    for tid, agent_id, user_id, active in (
        ("mine", "agt", env["owner"], 10),
        ("own-shared", "shared", env["owner"], 10),
        ("contrib", "shared", other, 20),
        ("private", "shared", other, 30),
    ):
        insert_thread(
            repos, thread_id=tid, agent_id=agent_id, user_id=user_id, title=tid, last_active=active
        )
    repos.thread_repo.set_contributed("contrib", True)
    with repos.db.transaction() as conn:
        conn.execute(
            "UPDATE thread_history_projection SET generation = 7 WHERE thread_id = ?", ("contrib",)
        )
    client, _ = _http_server(env)
    path = "/api/threads/search/recent"
    response = client.get(path)
    assert response.status_code == 200
    assert set(response.json()) == {"items"}
    items = response.json()["items"]
    assert [(row["thread_id"], row["agent_name"]) for row in items] == [
        ("contrib", "Agent shared"),
        ("own-shared", "Agent shared"),
        ("mine", "Agent agt"),
    ]
    assert items[0] == {
        "thread_id": "contrib",
        "agent_id": "shared",
        "agent_name": "Agent shared",
        "title": "contrib",
        "role": "title",
        "snippet": "",
        "highlights": [],
        "msg_seq": None,
        "anchor_key": None,
        "last_active": 20,
        "generation": 7,
        "archived": False,
        "archived_at": None,
    }
    assert client.get(path, params={"limit": 2}).json()["items"] == items[:2]
    assert client.get(path, params={"agent_id": "shared"}).json()["items"] == items[:2]
    assert client.get(path, params={"agent_id": "unknown"}).status_code == 404
    assert client.get(path, params={"as_user": other}).status_code == 403
    assert not env["worker"].activated

    # Archived threads stay hidden from recent() but remain searchable with archived=True.
    repos.thread_repo.set_archived("own-shared", True)
    recent_after_archive = client.get(path).json()["items"]
    assert "own-shared" not in [row["thread_id"] for row in recent_after_archive]
    search_hits = client.get("/api/threads/search", params={"q": "own-shared"}).json()["items"]
    hit = next(row for row in search_hits if row["thread_id"] == "own-shared")
    assert hit["archived"] is True
    assert isinstance(hit["archived_at"], int)
    repos.thread_repo.set_archived("own-shared", False)

    repos.thread_repo.set_contributed("contrib", False)
    assert client.get(path).json()["items"] == items[1:]
    repos.agent_repo.set_shared("shared", False)
    assert client.get(path).json()["items"] == items[2:]
    assert client.get(path, params={"agent_id": "shared"}).status_code == 403

    admin = repos.user_repo.create(username="root", password_hash="h", role="admin")
    client.app.dependency_overrides[current_user] = lambda: User(admin, "root", "admin", None)
    proxy = client.get(path, params={"as_user": other, "agent_id": "shared"})
    assert proxy.status_code == 200
    assert [row["thread_id"] for row in proxy.json()["items"]] == ["private", "contrib"]
    assert client.get(path, params={"as_user": other, "agent_id": "agt"}).status_code == 403


def test_recent_limits_and_batched_names(env: dict) -> None:
    env["repos"].agent_repo.create(agent_id="second", user_id=env["owner"], name="Second")
    for i in range(21):
        insert_thread(
            env["repos"],
            thread_id=f"recent{i}",
            agent_id="agt" if i % 2 else "second",
            user_id=env["owner"],
            title="recent",
            last_active=i,
        )
    client, _ = _http_server(env)
    path = "/api/threads/search/recent"
    assert len(client.get(path).json()["items"]) == 8
    for limit in (0, 21):
        assert client.get(path, params={"limit": limit}).status_code == 422
    assert client.get("/api/threads/search", params={"q": " "}).json()["items"] == []
    assert client.get("/api/threads/search", params={"q": ""}).status_code == 422
    search = env["search"]
    assert len(search.recent(actor_user_id=env["owner"], limit=0)) == 1
    statements: list[str] = []
    with env["pool"].connect() as conn:
        conn.set_trace_callback(statements.append)
        try:
            recent = search.recent(actor_user_id=env["owner"], limit=21)
            page = search.search(actor_user_id=env["owner"], query="recent")
        finally:
            conn.set_trace_callback(None)
    assert len(recent) == len(page.items) == 20
    assert (
        {hit.agent_name for hit in recent}
        == {hit.agent_name for hit in page.items}
        == {
            "Agent agt",
            "Second",
        }
    )
    # One lookup per snapshot even though every row needs a name.
    assert sum("SELECT agent_id, name FROM agents" in sql for sql in statements) == 2


def test_http_around_serializes_dashboard_history(env: dict) -> None:
    repos = env["repos"]
    insert_thread(
        repos,
        thread_id="aa",
        agent_id="agt",
        user_id=env["owner"],
        title="sky ocean",
        last_active=10,
        store=env["store"],
    )
    rows = message_inputs(
        [
            HumanMessage(
                content="sky ocean 灰度回滚",
                id="aa1",
                additional_kwargs={"internal_debug": "REVIEW_ONLY_KW"},
            ),
            AIMessage(
                content="sky and ocean",
                id="aa2",
                response_metadata={"internal_debug": "REVIEW_ONLY_META"},
            ),
        ]
    )
    repos.thread_message_repo.append_if_ready("aa", rows)
    client, _user = _http_server(env)
    response = client.get("/api/agents/agt/threads/aa/history/around", params={"anchor": "msg:aa1"})
    assert response.status_code == 200
    payload = response.json()
    assert [row["role"] for row in payload["messages"]] == ["user", "assistant"]
    assert "REVIEW_ONLY" not in response.text
    assert payload["target_anchor_key"] == "msg:aa1"
    assert payload["messages"][0]["seq"] == 1
    assert payload["messages"][0]["message"]["role"] == "user"


def test_around_rejects_bad_cursor_and_missing_target(env: dict) -> None:
    repos = env["repos"]
    insert_thread(
        repos,
        thread_id="h2",
        agent_id="agt",
        user_id=env["owner"],
        title="hist",
        last_active=7,
        store=env["store"],
    )
    add_message(
        repos,
        env["store"],
        thread_id="h2",
        agent_id="agt",
        user_id=env["owner"],
        seq_text="one",
        last_active=7,
        message_id="m1",
    )
    add_message(
        repos,
        env["store"],
        thread_id="h2",
        agent_id="agt",
        user_id=env["owner"],
        seq_text="two",
        last_active=7,
        message_id="m2",
    )
    around = env["search"].history_around(
        actor_user_id=env["owner"],
        agent_id="agt",
        thread_id="h2",
        anchor="msg:m1",
        after=0,
    )
    assert around.newer_cursor
    with pytest.raises(OctopError) as mismatch:
        env["search"].history_around(
            actor_user_id=env["owner"],
            agent_id="agt",
            thread_id="h2",
            direction="older",
            cursor=around.newer_cursor,
        )
    assert mismatch.value.status == 400
    with pytest.raises(OctopError) as bad:
        env["search"].history_around(
            actor_user_id=env["owner"],
            agent_id="agt",
            thread_id="h2",
            direction="newer",
            cursor="%%%",
        )
    assert bad.value.status == 400
    missing = env["search"].history_around(
        actor_user_id=env["owner"],
        agent_id="agt",
        thread_id="h2",
        anchor="msg:nope",
    )
    assert missing.anchor_stale is True


def test_invalid_search_cursor_is_stale_not_500(env: dict) -> None:
    insert_thread(
        env["repos"],
        thread_id="c1",
        agent_id="agt",
        user_id=env["owner"],
        title="cursor-title",
        last_active=4,
        store=env["store"],
    )
    _activate(env)
    stale = env["search"].search(
        actor_user_id=env["owner"],
        query="cursor-title",
        scope="conversations",
        cursor="not-a-cursor",
    )
    assert stale.cursor_stale is True
    weird = env["search"].search(
        actor_user_id=env["owner"],
        query="cursor-title",
        scope="conversations",
        cursor=encode_cursor({"k": "conversations", "tier": 12, "store_cursor": ["x"]}),
    )
    assert weird.cursor_stale is True


def test_flat_tiers_across_threads_and_with_thread_filter(env: dict) -> None:
    repos = env["repos"]
    insert_thread(
        repos,
        thread_id="aa",
        agent_id="agt",
        user_id=env["owner"],
        title="sky ocean",
        last_active=10,
        store=env["store"],
    )
    add_message(
        repos,
        env["store"],
        thread_id="aa",
        agent_id="agt",
        user_id=env["owner"],
        seq_text="sky and ocean",
        last_active=10,
        message_id="aa1",
    )
    add_message(
        repos,
        env["store"],
        thread_id="aa",
        agent_id="agt",
        user_id=env["owner"],
        seq_text="sky ocean 灰度回滚",
        last_active=10,
        message_id="aa2",
    )
    insert_thread(
        repos,
        thread_id="b",
        agent_id="agt",
        user_id=env["owner"],
        title="untitled",
        last_active=10,
        store=env["store"],
    )
    add_message(
        repos,
        env["store"],
        thread_id="b",
        agent_id="agt",
        user_id=env["owner"],
        seq_text="sky ocean 灰度回滚",
        last_active=10,
        message_id="b1",
    )
    add_message(
        repos,
        env["store"],
        thread_id="b",
        agent_id="agt",
        user_id=env["owner"],
        seq_text="sky and ocean",
        last_active=10,
        message_id="b2",
    )
    _activate(env)
    search = env["search"].search
    first = search(actor_user_id=env["owner"], query="sky ocean", limit=2)
    assert first.next_cursor
    second = search(
        actor_user_id=env["owner"], query="sky ocean", limit=2, cursor=first.next_cursor
    )
    assert second.next_cursor
    third = search(
        actor_user_id=env["owner"], query="sky ocean", limit=1, cursor=second.next_cursor
    )
    assert third.next_cursor is None
    hits = first.items + second.items + third.items
    assert [(item.thread_id, item.msg_seq, item.anchor_key) for item in hits] == [
        ("aa", None, None),
        ("b", 1, "msg:b1"),
        ("aa", 2, "msg:aa2"),
        ("b", 2, "msg:b2"),
        ("aa", 1, "msg:aa1"),
    ]
    assert hits[-1].snippet == "sky and ocean"
    assert [(span.start, span.end) for span in hits[-1].highlights] == [(0, 3), (8, 13)]
    for thread_id in ("aa", "b"):
        filtered = search(
            actor_user_id=env["owner"], query="sky ocean", thread_id=thread_id, limit=1
        )
        assert filtered.next_cursor
        rest = search(
            actor_user_id=env["owner"],
            query="sky ocean",
            thread_id=thread_id,
            cursor=filtered.next_cursor,
        )
        assert rest.next_cursor is None
        assert filtered.items + rest.items == tuple(
            hit for hit in hits if hit.thread_id == thread_id
        )


def test_budget_interrupt_resumes_after_last_checked_candidate(env: dict) -> None:
    repos = env["repos"]
    store = env["store"]
    insert_thread(
        repos,
        thread_id="bulk",
        agent_id="agt",
        user_id=env["owner"],
        title="long thread",
        last_active=5,
        store=store,
    )
    for i in range(501):
        add_message(
            repos,
            store,
            thread_id="bulk",
            agent_id="agt",
            user_id=env["owner"],
            seq_text="abcd" if i in (0, 500) else "ab xx bc xx cd",
            last_active=5,
            message_id=f"m{i}",
        )
    _activate(env)
    # A zero budget still permits one candidate batch per request.
    env["search"]._time_budget_s = 0
    search = env["search"].search
    first = search(actor_user_id=env["owner"], query="abcd")
    assert [item.msg_seq for item in first.items] == [501]
    assert first.scan_pending and first.next_cursor
    payload = decode_cursor(first.next_cursor)
    assert payload is not None and payload["tier"] == "phrase"
    assert payload["store_cursor"] == next(doc.cursor() for doc in store.docs if doc.msg_seq == 2)
    second = search(actor_user_id=env["owner"], query="abcd", cursor=first.next_cursor)
    assert [item.msg_seq for item in second.items] == [1]
    assert not second.scan_pending and second.next_cursor is None

    # With a full page, stop at the emitted hit, not the end of the fetched batch.
    full = search(actor_user_id=env["owner"], query="abcd", limit=1)
    assert full.items == first.items and full.next_cursor and not full.scan_pending
    payload = decode_cursor(full.next_cursor)
    assert payload is not None and payload["store_cursor"] == store.docs[-1].cursor()
    last = search(actor_user_id=env["owner"], query="abcd", limit=1, cursor=full.next_cursor)
    assert last.items == second.items
    assert last.next_cursor is None and not last.scan_pending


def test_cross_tier_pagination(env: dict) -> None:
    repos = env["repos"]
    insert_thread(
        repos,
        thread_id="title1",
        agent_id="agt",
        user_id=env["owner"],
        title="cross-tier token",
        last_active=20,
        store=env["store"],
    )
    insert_thread(
        repos,
        thread_id="body1",
        agent_id="agt",
        user_id=env["owner"],
        title="other",
        last_active=10,
        store=env["store"],
    )
    add_message(
        repos,
        env["store"],
        thread_id="body1",
        agent_id="agt",
        user_id=env["owner"],
        seq_text="cross-tier token in body",
        last_active=10,
        message_id="bm1",
    )
    _activate(env)
    first = env["search"].search(
        actor_user_id=env["owner"],
        query="cross-tier token",
        scope="conversations",
        limit=1,
    )
    assert [item.thread_id for item in first.items] == ["title1"]
    assert first.next_cursor and not first.scan_pending
    second = env["search"].search(
        actor_user_id=env["owner"],
        query="cross-tier token",
        scope="conversations",
        limit=1,
        cursor=first.next_cursor,
    )
    assert [item.thread_id for item in second.items] == ["body1"]

    env["search"]._time_budget_s = 0
    interrupted = env["search"].search(actor_user_id=env["owner"], query="cross-tier token")
    assert interrupted.items == first.items and interrupted.scan_pending
    assert interrupted.next_cursor
    payload = decode_cursor(interrupted.next_cursor)
    assert payload is not None and payload["tier"] == "phrase"
    assert payload["store_cursor"] is None
    resumed = env["search"].search(
        actor_user_id=env["owner"], query="cross-tier token", cursor=interrupted.next_cursor
    )
    assert resumed.items == second.items and resumed.scan_pending
    assert resumed.next_cursor
    end = env["search"].search(
        actor_user_id=env["owner"], query="cross-tier token", cursor=resumed.next_cursor
    )
    assert not end.items and not end.scan_pending and end.next_cursor is None


@pytest.mark.parametrize("limit", [1, 3])
def test_file_cursor_scans_each_thread_at_most_once_per_page(
    env: dict, fetched_rows: list[dict], monkeypatch: pytest.MonkeyPatch, limit: int
) -> None:
    monkeypatch.setattr("octop.infra.search.files._ARTIFACT_BATCH", 1)
    for tid, paths in {
        "b": ["log/recent.txt", "recent.log", "last-log.md"],
        "aa": ["z/log", "a/log", "m/log", "m/./log", "report.log"],
        "a": ["f/log", "log/old.txt", "old-log.md"],
    }.items():
        insert_thread(
            env["repos"],
            thread_id=tid,
            agent_id="agt",
            user_id=env["owner"],
            title=tid,
            last_active=2 if tid == "b" else 1,
        )
        set_artifacts(env["repos"].thread_repo, tid, paths)
    search = env["search"].search
    fetched_rows.clear()
    assert not search(actor_user_id=env["owner"], scope="files", query="absent").items
    assert [row["thread_id"] for row in fetched_rows if "artifacts" in row] == [
        "b",
        "aa",
        "a",
    ]

    expected = [
        "a/log",
        "m/log",
        "z/log",
        "f/log",
        "recent.log",
        "report.log",
        "last-log.md",
        "old-log.md",
        "log/recent.txt",
        "log/old.txt",
    ]
    cursor = None
    for start in range(0, len(expected), limit):
        fetched_rows.clear()
        page = search(
            actor_user_id=env["owner"], scope="files", query="log", limit=limit, cursor=cursor
        )
        assert [hit.relative_path for hit in page.items] == expected[start : start + limit]
        seen = [row["thread_id"] for row in fetched_rows if "artifacts" in row]
        assert len(seen) == len(set(seen))
        if start == 1:
            assert seen == ["aa"]  # Resume inside the same thread without reading newer ones.
        cursor = page.next_cursor
    assert cursor is None


def test_file_order_prefix_ids_and_thread_recheck(env: dict) -> None:
    repos = env["repos"]
    for tid in ("b", "aa", "a"):
        insert_thread(
            repos,
            thread_id=tid,
            agent_id="agt",
            user_id=env["owner"],
            title="untitled",
            last_active=100,
            store=env["store"],
        )
        set_artifacts(repos.thread_repo, tid, ["folder/abc.txt"])
    page = env["search"].search(actor_user_id=env["owner"], query="abc.txt", scope="files")
    assert [item.thread_id for item in page.items] == ["b", "aa", "a"]
    scoped = env["search"].search(
        actor_user_id=env["owner"],
        query="abc.txt",
        scope="files",
        thread_id="aa",
    )
    assert len(scoped.items) == 1
    assert scoped.items[0].producer_agent_id == "agt"
    assert scoped.items[0].relative_path == "folder/abc.txt"


def test_file_symlink_escape_and_missing_file_stay_distinct(env: dict, tmp_path: Path) -> None:
    repos = env["repos"]
    workspace = tmp_path / "agents" / "agt"
    workspace.mkdir(parents=True)
    outside = tmp_path / "outside.txt"
    outside.write_text("secret", encoding="utf-8")
    (workspace / "link.txt").symlink_to(outside)
    insert_thread(
        repos,
        thread_id="fs",
        agent_id="agt",
        user_id=env["owner"],
        title="files",
        last_active=3,
        store=env["store"],
    )
    set_artifacts(repos.thread_repo, "fs", ["link.txt", "gone.txt"])
    leaked = env["search"].search(actor_user_id=env["owner"], query="link.txt", scope="files")
    assert leaked.items == ()
    missing = env["search"].search(actor_user_id=env["owner"], query="gone.txt", scope="files")
    assert [item.filename for item in missing.items] == ["gone.txt"]


def test_sqlite_snapshot_releases_and_stays_consistent(env: dict) -> None:
    insert_thread(
        env["repos"],
        thread_id="snap",
        agent_id="agt",
        user_id=env["owner"],
        title="untitled",
        last_active=1,
        store=env["store"],
    )
    with read_snapshot(env["pool"]) as conn:
        first = conn.execute("SELECT title FROM threads WHERE thread_id = ?", ("snap",)).fetchone()
        assert first[0] == "untitled"
    with env["pool"].transaction() as conn:
        conn.execute("UPDATE threads SET title = ? WHERE thread_id = ?", ("changed", "snap"))
    with read_snapshot(env["pool"]) as conn:
        second = conn.execute("SELECT title FROM threads WHERE thread_id = ?", ("snap",)).fetchone()
        assert second[0] == "changed"


def test_http_require_agent_row_on_search(env: dict) -> None:
    client, _user = _http_server(env)
    missing = client.get(
        "/api/threads/search",
        params={"q": "x", "scope": "conversations", "agent_id": "no-such"},
    )
    assert missing.status_code == 404
    assert missing.json()["code"] == ErrorCode.AGENT_NOT_FOUND


def test_cloud_stone_pages_and_blank_query(env: dict) -> None:
    repos = env["repos"]
    for i in range(41):
        tid = f"row{i:03d}"
        insert_thread(
            repos,
            thread_id=tid,
            agent_id="agt",
            user_id=env["owner"],
            title="title",
            last_active=i,
            store=env["store"],
        )
        add_message(
            repos,
            env["store"],
            thread_id=tid,
            agent_id="agt",
            user_id=env["owner"],
            seq_text=f"cloud and stone {i}",
            last_active=i,
            message_id=f"c{i}",
        )
    _activate(env)
    search = env["search"].search
    first = search(actor_user_id=env["owner"], query="cloud stone")
    assert first.next_cursor and len(first.items) == 20
    second = search(actor_user_id=env["owner"], query="cloud stone", cursor=first.next_cursor)
    assert second.next_cursor and len(second.items) == 20
    third = search(actor_user_id=env["owner"], query="cloud stone", cursor=second.next_cursor)
    assert third.next_cursor is None and len(third.items) == 1
    hits = first.items + second.items + third.items
    assert [item.thread_id for item in hits] == [f"row{i:03d}" for i in reversed(range(41))]
    empty = env["search"].search(actor_user_id=env["owner"], query="   ", scope="conversations")
    assert empty.items == ()
    assert empty.cursor_stale is False


def test_damaged_cursors_are_stale(env: dict) -> None:
    insert_thread(
        env["repos"],
        thread_id="d1",
        agent_id="agt",
        user_id=env["owner"],
        title="cursor-title",
        last_active=4,
        store=env["store"],
    )
    set_artifacts(env["repos"].thread_repo, "d1", ["docs/cursor-title.txt"])
    insert_thread(
        env["repos"],
        thread_id="d2",
        agent_id="agt",
        user_id=env["owner"],
        title="cursor-title",
        last_active=3,
        store=env["store"],
    )
    first = env["search"].search(actor_user_id=env["owner"], query="cursor-title", limit=1)
    assert first.next_cursor
    payload = decode_cursor(first.next_cursor)
    assert payload is not None
    bad_conv = env["search"].search(
        actor_user_id=env["owner"],
        query="cursor-title",
        cursor=encode_cursor({**payload, "store_cursor": "broken"}),
    )
    assert bad_conv.cursor_stale is True
    assert not bad_conv.items and bad_conv.next_cursor is None
    _activate(env)
    bad_files = env["search"].search(
        actor_user_id=env["owner"],
        query="cursor-title",
        scope="files",
        cursor=encode_cursor(
            {
                "k": "files",
                "pos": {
                    "tier": "x",
                    "last_active": 1,
                    "thread_id": "d1",
                    "producer": "agt",
                    "path": "a",
                },
            }
        ),
    )
    assert bad_files.cursor_stale is True
