"""PR 3 search service: scope, batching, files, and history anchors."""

from __future__ import annotations

from pathlib import Path

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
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
from octop.api.routers.chat.search import router as search_router
from octop.infra.db.pool import SqlitePool
from octop.infra.errors import OctopError
from octop.infra.search.scope import resolve_search_scope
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
    )
    insert_thread(
        repos,
        thread_id="priv",
        agent_id="shared",
        user_id=other,
        title="secret-title",
        last_active=20,
    )
    insert_thread(
        repos,
        thread_id="contrib",
        agent_id="shared",
        user_id=other,
        title="shared-title",
        last_active=30,
    )
    repos.thread_repo.set_contributed("contrib", True)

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
    )
    repos.thread_repo.set_contributed("gt", True)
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


def test_scattered_grams_501st_hit_and_empty_batches(env: dict) -> None:
    repos = env["repos"]
    insert_thread(
        repos,
        thread_id="noise",
        agent_id="agt",
        user_id=env["owner"],
        title="noise",
        last_active=1000,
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
    )
    repos.thread_repo.set_contributed("sh", True)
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


def test_all_scope_returns_three_blocks(env: dict) -> None:
    repos = env["repos"]
    repos.agent_repo.update_config("agt", name="block-title expert")
    insert_thread(
        repos,
        thread_id="a1",
        agent_id="agt",
        user_id=env["owner"],
        title="block-title",
        last_active=6,
    )
    set_artifacts(repos.thread_repo, "a1", ["docs/block-title.txt"])
    result = env["search"].search(actor_user_id=env["owner"], query="block-title", scope="all")
    payload = result.to_dict()
    assert "experts" in payload and "files" in payload and "conversations" in payload
    assert payload["experts"]
    assert payload["files"]["items"]
    assert payload["conversations"]["items"]


def test_http_endpoints_use_runtime_service(env: dict) -> None:
    repos = env["repos"]
    insert_thread(
        repos,
        thread_id="http1",
        agent_id="agt",
        user_id=env["owner"],
        title="http-title",
        last_active=11,
    )
    app = FastAPI()
    app.include_router(search_router, prefix="/api")
    user = User(id=env["owner"], username="owner", role="user", display_name=None)
    server = type(
        "S",
        (),
        {"app_runtime": type("R", (), {"search_service": env["search"]})()},
    )()
    app.dependency_overrides[current_user] = lambda: user
    app.dependency_overrides[get_server] = lambda: server
    client = TestClient(app)
    warm = client.post("/api/threads/search/warmup", json={})
    assert warm.status_code == 200
    assert warm.json()["activated"] is True
    status = client.get("/api/threads/search/status")
    assert status.status_code == 200
    found = client.get("/api/threads/search", params={"q": "http-title", "scope": "conversations"})
    assert found.status_code == 200
    body = found.json()
    assert body["items"][0]["thread_id"] == "http1"
    assert "next_cursor" in body
