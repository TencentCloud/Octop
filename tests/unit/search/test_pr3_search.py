"""PR 3 search service: scope, batching, files, and history anchors."""

from __future__ import annotations

from pathlib import Path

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
    repos.user_group_member_repo.remove(group.user_group_id, env["owner"])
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
        seq_text="请尽快回滚这次发布",
        last_active=9,
        message_id="m1",
    )
    _activate(env)
    body = env["search"].search(actor_user_id=env["owner"], query="滚", scope="conversations")
    assert body.items
    assert body.single_char_title_only is False
    ascii_q = env["search"].search(actor_user_id=env["owner"], query="a", scope="conversations")
    assert ascii_q.single_char_title_only is True
    assert [item.thread_id for item in ascii_q.items] == ["t1"]


@pytest.mark.parametrize(
    ("scope", "title_only", "field", "expected"),
    [
        ("conversations", True, "thread_id", "t1"),
        ("files", False, "filename", "plan.txt"),
        ("experts", False, "description", "data"),
    ],
)
def test_single_char_title_only_is_conversation_specific(
    env: dict, scope: str, title_only: bool, field: str, expected: str
) -> None:
    repos = env["repos"]
    repos.agent_repo.update_config("agt", name="Guide", description="data")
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
    assert [item.thread_id for item in page.items] == ["real"]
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
    page = env["search"].search(
        actor_user_id=env["owner"], query="match-token", scope="conversations", limit=20
    )
    ids = [item.thread_id for item in page.items]
    assert ids == ["big", "old"]
    expanded = env["search"].search(
        actor_user_id=env["owner"],
        query="match-token",
        scope="conversations",
        thread_id="big",
        limit=20,
    )
    assert len(expanded.items) == 20
    assert expanded.next_cursor


def test_forty_one_threads_page_20_20_1(env: dict) -> None:
    repos = env["repos"]
    for i in range(41):
        tid = f"t{i:02d}"
        insert_thread(
            repos,
            thread_id=tid,
            agent_id="agt",
            user_id=env["owner"],
            title=f"hello {i}",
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


def test_title_ranks_above_newer_body_and_dedupes_thread(env: dict) -> None:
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
    assert [item.thread_id for item in page.items] == ["old", "new"]
    assert page.items[0].best_hit.msg_seq is None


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
    repos.agent_repo.update_config("agt", name="block-title expert")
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
        ("conversations", {"thread_id": "a1"}),
        ("files", {"filename": "block-title.txt"}),
        ("experts", {"name": "block-title expert"}),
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


def test_all_scope_is_rejected(env: dict) -> None:
    for query in ("foo", "   "):
        with pytest.raises(ValueError, match="unsupported search scope: 'all'"):
            env["search"].search(actor_user_id=env["owner"], query=query, scope="all")
    client, _ = _http_server(env)
    assert client.get("/api/threads/search?q=foo&scope=all").status_code == 422


def test_experts_paginate_all_matches_across_tiers(env: dict) -> None:
    agents = env["repos"].agent_repo
    ids = [f"expert-{i:02d}" for i in range(24)]
    for agent_id in reversed(ids):
        agents.create(agent_id=agent_id, user_id=env["owner"], name=f"星图助手 {agent_id}")
    agents.create(agent_id="z-exact", user_id=env["owner"], name="星图")
    search = env["search"].search
    first = search(actor_user_id=env["owner"], scope="experts", query="星图", limit=20)
    assert len(first.items) == 20
    assert first.next_cursor and not first.cursor_stale
    assert not first.scan_pending and not first.truncated
    payload = decode_cursor(first.next_cursor)
    assert payload is not None
    assert payload["pos"] == {"tier": 1, "agent_id": ids[18]}
    second = search(
        actor_user_id=env["owner"],
        scope="experts",
        query="星图",
        limit=20,
        cursor=first.next_cursor,
    )
    assert len(second.items) == 5
    assert second.next_cursor is None and not second.cursor_stale
    assert [item.agent_id for item in first.items + second.items] == ["z-exact", *ids]


def test_experts_rank_names_before_descriptions_and_resume_by_tier(env: dict) -> None:
    for agent_id, name, description in (
        ("a", "Analyst", "red sky"),
        ("b", "Red", "Sky"),
        ("c", "Sky over Red", None),
        ("e", "The red sky", None),
        ("d", "Red Sky Guide", None),
        ("f", "ＲＥＤ   Sky", None),
        ("g", "Red Sun", None),
    ):
        env["repos"].agent_repo.create(
            agent_id=agent_id, user_id=env["owner"], name=name, description=description
        )
    search = env["search"].search
    first = search(actor_user_id=env["owner"], scope="experts", query="red sky", limit=3)
    assert [item.agent_id for item in first.items] == ["f", "d", "e"]
    assert first.next_cursor
    second = search(
        actor_user_id=env["owner"], scope="experts", query="red sky", cursor=first.next_cursor
    )
    assert [item.agent_id for item in second.items] == ["c", "a", "b"]
    assert second.next_cursor is None


def test_experts_reject_invalid_or_stale_cursors(env: dict) -> None:
    repos = env["repos"]
    other = repos.user_repo.create(username="other", password_hash="h", role="user")
    repos.agent_repo.create(agent_id="shared", user_id=other, name="Agent shared")
    repos.agent_repo.set_shared("shared", True)
    search = env["search"].search
    first = search(actor_user_id=env["owner"], scope="experts", query="agent", limit=1)
    assert first.next_cursor
    payload = decode_cursor(first.next_cursor)
    assert payload is not None

    def assert_stale(cursor: str, query: str = "agent") -> None:
        stale = search(actor_user_id=env["owner"], scope="experts", query=query, cursor=cursor)
        assert stale.cursor_stale is True
        assert stale.items == () and stale.next_cursor is None

    assert_stale("not-a-cursor")
    assert_stale("")
    assert_stale(first.next_cursor, query="shared")
    assert_stale(encode_cursor({**payload, "k": "files"}))
    for pos in (
        None,
        [],
        {},
        {"tier": -1, "agent_id": "agt"},
        {"tier": 4, "agent_id": "agt"},
        {"tier": True, "agent_id": "agt"},
        {"tier": "1", "agent_id": "agt"},
        {"tier": 1, "agent_id": ""},
        {"tier": 1, "agent_id": 2},
    ):
        assert_stale(encode_cursor({**payload, "pos": pos}))
    env["worker"].build_epoch += 1
    assert_stale(first.next_cursor)
    env["worker"].build_epoch -= 1
    repos.agent_repo.set_shared("shared", False)
    assert_stale(first.next_cursor)
    fresh = search(actor_user_id=env["owner"], scope="experts", query="agent")
    assert [item.agent_id for item in fresh.items] == ["agt"]


def test_expert_highlights_use_full_fields_and_include_kind(env: dict) -> None:
    agents = env["repos"].agent_repo
    description = "星" * 100 + "采购合同复核" + "图" * 30
    agents.update_config("agt", name="天文助手", description=description)
    agents.create(
        agent_id="team",
        user_id=env["owner"],
        kind="team",
        name="星" * 100 + "采购小组",
        description="财务审计",
    )
    client, _ = _http_server(env)
    response = client.get("/api/threads/search", params={"q": "采购", "scope": "experts"})
    assert response.status_code == 200
    team, expert = response.json()["items"]
    assert expert == {
        "agent_id": "agt",
        "name": "天文助手",
        "description": description,
        "name_highlights": [],
        "description_highlights": [{"start": 100, "end": 102}],
        "kind": "expert",
    }
    assert team["kind"] == "team"
    assert team["name_highlights"] == [{"start": 100, "end": 102}]
    assert team["description_highlights"] == []

    split = env["search"].search(actor_user_id=env["owner"], scope="experts", query="审计 采购")
    (hit,) = split.to_dict()["items"]
    assert hit["name_highlights"] == [{"start": 100, "end": 102}]
    assert hit["description_highlights"] == [{"start": 2, "end": 4}]


def test_expert_highlights_map_phrases_and_merge_overlaps(env: dict) -> None:
    env["repos"].agent_repo.update_config(
        "agt", name="  Straße   Guide  ", description="Guide Straße"
    )
    search = env["search"].search
    phrase = search(actor_user_id=env["owner"], scope="experts", query="strasse guide")
    (hit,) = phrase.to_dict()["items"]
    assert hit["name_highlights"] == [{"start": 2, "end": 16}]
    assert hit["description_highlights"] == [{"start": 0, "end": 5}, {"start": 6, "end": 12}]
    overlap = search(actor_user_id=env["owner"], scope="experts", query="asse stra guide")
    (hit,) = overlap.to_dict()["items"]
    assert hit["name_highlights"] == [{"start": 2, "end": 8}, {"start": 11, "end": 16}]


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
    assert body["items"][0]["thread_id"] == "http1"
    assert {"conversations", "files", "experts"}.isdisjoint(body)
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


def test_expand_lists_title_and_all_body_hits(env: dict) -> None:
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
        seq_text="sky ocean 灰度回滚",
        last_active=10,
        message_id="aa1",
    )
    add_message(
        repos,
        env["store"],
        thread_id="aa",
        agent_id="agt",
        user_id=env["owner"],
        seq_text="sky and ocean",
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
    grouped = env["search"].search(
        actor_user_id=env["owner"], query="sky ocean", scope="conversations"
    )
    counts = {item.thread_id: item.hit_count for item in grouped.items}
    assert counts["aa"] == 3
    assert counts["b"] == 2
    expanded_aa = env["search"].search(
        actor_user_id=env["owner"],
        query="sky ocean",
        scope="conversations",
        thread_id="aa",
    )
    assert len(expanded_aa.items) == 3
    expanded_b = env["search"].search(
        actor_user_id=env["owner"],
        query="sky ocean",
        scope="conversations",
        thread_id="b",
    )
    assert len(expanded_b.items) == 2


def test_budget_interrupt_resumes_open_group(env: dict) -> None:
    repos = env["repos"]
    insert_thread(
        repos,
        thread_id="bulk",
        agent_id="agt",
        user_id=env["owner"],
        title="long thread",
        last_active=5,
        store=env["store"],
    )
    for i in range(500):
        add_message(
            repos,
            env["store"],
            thread_id="bulk",
            agent_id="agt",
            user_id=env["owner"],
            seq_text="budgetterm",
            last_active=5,
            message_id=f"bb{i}",
        )
    _activate(env)
    env["search"]._time_budget_s = 0.00001
    cursor = None
    hits: list[str] = []
    counts: dict[str, int] = {}
    for _ in range(60):
        page = env["search"].search(
            actor_user_id=env["owner"],
            query="budgetterm",
            scope="conversations",
            cursor=cursor,
        )
        for item in page.items:
            hits.append(item.thread_id)
            counts[item.thread_id] = item.hit_count
        cursor = page.next_cursor
        if not cursor:
            break
    assert hits == ["bulk"]
    assert counts["bulk"] == 500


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
    second = env["search"].search(
        actor_user_id=env["owner"],
        query="cross-tier token",
        scope="conversations",
        limit=1,
        cursor=first.next_cursor,
    )
    assert [item.thread_id for item in second.items] == ["body1"]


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


def _collect_groups(env: dict, query: str, *, budget: float) -> list:
    env["search"]._time_budget_s = budget
    cursor = None
    groups = []
    for _ in range(60):
        page = env["search"].search(
            actor_user_id=env["owner"],
            query=query,
            scope="conversations",
            cursor=cursor,
        )
        assert page.cursor_stale is False
        groups.extend(page.items)
        cursor = page.next_cursor
        if not cursor:
            break
    return groups


def test_short_budget_keeps_full_hit_count_and_order(env: dict) -> None:
    repos = env["repos"]
    insert_thread(
        repos,
        thread_id="long",
        agent_id="agt",
        user_id=env["owner"],
        title="title",
        last_active=100,
        store=env["store"],
    )
    for i in range(1001):
        add_message(
            repos,
            env["store"],
            thread_id="long",
            agent_id="agt",
            user_id=env["owner"],
            seq_text=f"keyword {i}",
            last_active=100,
            message_id=f"k{i}",
        )
    insert_thread(
        repos,
        thread_id="titlehit",
        agent_id="agt",
        user_id=env["owner"],
        title="titleterm",
        last_active=10,
        store=env["store"],
    )
    add_message(
        repos,
        env["store"],
        thread_id="titlehit",
        agent_id="agt",
        user_id=env["owner"],
        seq_text="titleterm 0",
        last_active=10,
        message_id="t0",
    )
    add_message(
        repos,
        env["store"],
        thread_id="titlehit",
        agent_id="agt",
        user_id=env["owner"],
        seq_text="titleterm 1",
        last_active=10,
        message_id="t1",
    )
    insert_thread(
        repos,
        thread_id="older",
        agent_id="agt",
        user_id=env["owner"],
        title="title",
        last_active=2,
        store=env["store"],
    )
    add_message(
        repos,
        env["store"],
        thread_id="older",
        agent_id="agt",
        user_id=env["owner"],
        seq_text="keyword old",
        last_active=2,
        message_id="old1",
    )
    _activate(env)
    full = _collect_groups(env, "keyword", budget=10.0)
    short = _collect_groups(env, "keyword", budget=0.00001)
    assert [(item.thread_id, item.hit_count) for item in full] == [("long", 1001), ("older", 1)]
    assert [(item.thread_id, item.hit_count) for item in short] == [("long", 1001), ("older", 1)]
    title_groups = _collect_groups(env, "titleterm", budget=0.00001)
    assert [(item.thread_id, item.hit_count) for item in title_groups] == [("titlehit", 3)]
    expanded = env["search"].search(
        actor_user_id=env["owner"],
        query="keyword",
        scope="conversations",
        thread_id="long",
        limit=100,
    )
    anchors = {item.anchor_key for item in expanded.items}
    cursor = expanded.next_cursor
    while cursor:
        expanded = env["search"].search(
            actor_user_id=env["owner"],
            query="keyword",
            scope="conversations",
            thread_id="long",
            limit=100,
            cursor=cursor,
        )
        anchors.update(item.anchor_key for item in expanded.items)
        cursor = expanded.next_cursor
    assert len(anchors) == 1001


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
    groups = _collect_groups(env, "cloud stone", budget=10.0)
    assert [item.thread_id for item in groups] == [f"row{i:03d}" for i in reversed(range(41))]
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
    _activate(env)
    bad_conv = env["search"].search(
        actor_user_id=env["owner"],
        query="cursor-title",
        scope="conversations",
        cursor=encode_cursor(
            {
                "k": "conversations",
                "tier": "title",
                "open": {"thread_id": "d1", "msg_seq": "nope", "generation": 1},
            }
        ),
    )
    assert bad_conv.cursor_stale is True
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
