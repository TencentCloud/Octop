"""tests/unit/test_repo_agents.py"""

from __future__ import annotations

import sqlite3
import threading
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pytest

from octop.infra.db.migrate import run_migrations
from octop.infra.db.pool import SqlitePool
from octop.infra.db.repos.agents import AgentRepo, AgentRow
from octop.infra.db.repos.users import UserRepo
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.utils.ulid import new_ulid


@pytest.fixture
def db(tmp_path: Path) -> SqlitePool:
    pool = SqlitePool(tmp_path / "x.db")
    run_migrations(pool)
    return pool


@pytest.fixture
def user_id(db: SqlitePool) -> int:
    return UserRepo(db).create(username="alice", password_hash="h", role="admin")


@pytest.fixture
def repo(db: SqlitePool) -> AgentRepo:
    return AgentRepo(db)


def test_create_and_get(repo: AgentRepo, user_id: int):
    aid = new_ulid()
    repo.create(agent_id=aid, user_id=user_id, name="bot")
    row = repo.get(aid)
    assert isinstance(row, AgentRow)
    assert row.agent_id == aid
    assert isinstance(row.id, int)
    assert row.user_id == user_id
    assert row.name == "bot"
    assert row.enabled == 1


@pytest.mark.parametrize("kind", ["expert", "managed"])
def test_create_enforces_max_agents(repo: AgentRepo, user_id: int, kind: str) -> None:
    for index in range(2):
        repo.create(
            agent_id=f"managed{index}",
            user_id=user_id,
            name=f"managed-{index}",
            kind="managed",
            max_agents=1,
        )
    repo.create(agent_id="expert", user_id=user_id, name="expert", max_agents=1)
    repo.set_enabled("expert", False)
    with pytest.raises(OctopError) as exc_info:
        repo.create(agent_id="rejected", user_id=user_id, name="rejected", kind=kind, max_agents=1)
    assert exc_info.value.code is ErrorCode.AGENT_QUOTA_EXCEEDED
    assert exc_info.value.details == {"used": 1, "quota": 1}
    assert repo.get("rejected") is None
    repo.create(agent_id="team", user_id=user_id, name="team", kind="team", max_agents=1)
    # Existing callers that omit max_agents retain their unrestricted insert.
    repo.create(agent_id="legacy", user_id=user_id, name="legacy")


def test_create_max_agents_zero_and_unowned(repo: AgentRepo, user_id: int) -> None:
    with pytest.raises(OctopError) as exc_info:
        repo.create(agent_id="rejected", user_id=user_id, name="rejected", max_agents=0)
    assert exc_info.value.details == {"used": 0, "quota": 0}
    repo.create(agent_id="system", user_id=None, name="system", max_agents=0)
    assert repo.get("system") is not None


def test_create_max_agents_missing_user(repo: AgentRepo, user_id: int) -> None:
    with pytest.raises(sqlite3.IntegrityError, match="FOREIGN KEY"):
        repo.create(agent_id="orphan", user_id=user_id + 1, name="orphan", max_agents=1)
    assert repo.get("orphan") is None


def test_concurrent_create_enforces_max_agents(db: SqlitePool, user_id: int) -> None:
    second = SqlitePool(db.path)
    repos = (AgentRepo(db), AgentRepo(second))
    ready = threading.Barrier(2)

    def create(index: int) -> str | OctopError:
        ready.wait(timeout=10)
        try:
            return repos[index].create(
                agent_id=f"quota{index}", user_id=user_id, name=f"expert-{index}", max_agents=1
            )
        except OctopError as exc:
            return exc

    try:
        with ThreadPoolExecutor(max_workers=2) as workers:
            results = list(workers.map(create, range(2)))
        assert sum(isinstance(result, str) for result in results) == 1
        errors = [result for result in results if isinstance(result, OctopError)]
        assert len(errors) == 1
        assert errors[0].code is ErrorCode.AGENT_QUOTA_EXCEEDED
        assert errors[0].details == {"used": 1, "quota": 1}
        assert repos[0].count_by_user(user_id, kind="expert") == 1
    finally:
        second.close()


def test_unique_name_per_user(repo: AgentRepo, user_id: int):
    # Partial unique index: per-user names must differ; system agents (user_id NULL) are exempt.
    repo.create(agent_id=new_ulid(), user_id=user_id, name="bot-a")
    repo.create(agent_id=new_ulid(), user_id=user_id, name="bot-b")
    rows = repo.list_by_user(user_id)
    assert len(rows) == 2


def test_duplicate_name_same_user_raises(repo: AgentRepo, user_id: int):
    repo.create(agent_id=new_ulid(), user_id=user_id, name="bot")
    with pytest.raises(sqlite3.IntegrityError):
        repo.create(agent_id=new_ulid(), user_id=user_id, name="bot")


def test_system_agents_allow_duplicate_names(repo: AgentRepo):
    repo.create(agent_id=new_ulid(), user_id=None, name="system")
    repo.create(agent_id=new_ulid(), user_id=None, name="system")
    rows = repo.list_all()
    assert sum(1 for r in rows if r.name == "system" and r.user_id is None) == 2


def test_list_by_user(repo: AgentRepo, user_id: int, db: SqlitePool):
    other_uid = UserRepo(db).create(username="bob", password_hash="h", role="user")
    repo.create(agent_id=new_ulid(), user_id=user_id, name="a1")
    repo.create(agent_id=new_ulid(), user_id=user_id, name="a2")
    repo.create(agent_id=new_ulid(), user_id=other_uid, name="b1")
    rows = repo.list_by_user(user_id)
    assert len(rows) == 2
    assert all(r.user_id == user_id for r in rows)


def test_set_state(repo: AgentRepo, user_id: int):
    aid = new_ulid()
    repo.create(agent_id=aid, user_id=user_id, name="bot")
    repo.set_state(aid, "running")
    row = repo.get(aid)
    assert row.last_state == "running"
    assert row.last_error is None
    repo.set_state(aid, "error", error="oops")
    row = repo.get(aid)
    assert row.last_state == "error"
    assert row.last_error == "oops"


def test_update_config(repo: AgentRepo, user_id: int):
    aid = new_ulid()
    repo.create(agent_id=aid, user_id=user_id, name="bot")
    repo.update_config(aid, description="my agent", default_model="gpt-4")
    row = repo.get(aid)
    assert row.description == "my agent"
    assert row.default_model == "gpt-4"
    assert row.name == "bot"  # unchanged


def test_update_config_can_clear_default_model(repo: AgentRepo, user_id: int):
    aid = new_ulid()
    repo.create(agent_id=aid, user_id=user_id, name="bot", default_model="gpt-4")
    repo.update_config(aid, default_model=None)
    row = repo.get(aid)
    assert row.default_model is None


def test_delete_removes_care_push_records(repo: AgentRepo, user_id: int, db: SqlitePool):
    aid = new_ulid()
    repo.create(agent_id=aid, user_id=user_id, name="bot")
    with db.transaction() as conn:
        conn.execute(
            "INSERT INTO care_push_records(id, agent_id, session_key, episode_id, pushed_at) "
            "VALUES ('push-1', ?, 'sess', 'ep', 1)",
            (aid,),
        )
    repo.delete(aid)
    with db.connect() as conn:
        left = conn.execute(
            "SELECT COUNT(*) FROM care_push_records WHERE agent_id = ?",
            (aid,),
        ).fetchone()
    assert left[0] == 0


def test_cascade_delete_on_user(repo: AgentRepo, user_id: int, db: SqlitePool):
    aid = new_ulid()
    repo.create(agent_id=aid, user_id=user_id, name="bot")
    assert repo.get(aid) is not None
    with db.transaction() as conn:
        conn.execute("DELETE FROM users WHERE id = ?", (user_id,))
    assert repo.get(aid) is None


def test_from_row_coerces_text_datetime_timestamps(repo: AgentRepo, user_id: int, db: SqlitePool):
    aid = new_ulid()
    repo.create(agent_id=aid, user_id=user_id, name="bot")
    with db.transaction() as conn:
        conn.execute(
            "UPDATE agents SET created_at = ?, updated_at = ? WHERE agent_id = ?",
            ("2026-10-08 16:00:00", "2026-10-08 17:56:48", aid),
        )
    row = repo.get(aid)
    assert row is not None
    assert isinstance(row.created_at, int)
    assert isinstance(row.updated_at, int)
    assert row.created_at > 0
    assert row.updated_at > row.created_at


def test_create_and_update_profile_fields(repo: AgentRepo, user_id: int):
    aid = new_ulid()
    repo.create(
        agent_id=aid,
        user_id=user_id,
        name="bot",
        color="#6366f1",
        icon_name="zap",
        icon_url="https://cdn.example.com/a.png",
        skill_package_ids='["PACK01"]',
        published_expert_id="exp_1",
        welcome_message="你好",
        template_name="general-assistant",
    )
    row = repo.get(aid)
    assert row is not None
    assert row.color == "#6366f1"
    assert row.icon_name == "zap"
    assert row.icon_url == "https://cdn.example.com/a.png"
    assert row.skill_package_ids == '["PACK01"]'
    assert row.published_expert_id == "exp_1"
    assert row.welcome_message == "你好"
    repo.update_config(aid, color="#111111", welcome_message="改")
    updated = repo.get(aid)
    assert updated is not None
    assert updated.color == "#111111"
    assert updated.welcome_message == "改"
    assert updated.icon_name == "zap"
