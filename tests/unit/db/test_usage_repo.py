"""Unit tests for ``UsageRepo.total_tokens_for_user`` ``since`` filter."""

from __future__ import annotations

from pathlib import Path

from octop.infra.db.migrate import run_migrations
from octop.infra.db.pool import SqlitePool
from octop.infra.db.repos.agents import AgentRepo
from octop.infra.db.repos.usage import UsageRepo
from octop.infra.db.repos.users import UserRepo


def _repo(tmp_path: Path) -> tuple[SqlitePool, UsageRepo, int]:
    db = SqlitePool(tmp_path / "octop.db")
    run_migrations(db)
    user_id = UserRepo(db).create(username="u", password_hash="hash", role="user")
    AgentRepo(db).create(agent_id="agt", user_id=user_id, name="Agent")
    return db, UsageRepo(db), user_id


def test_total_tokens_for_user_without_since_returns_all(tmp_path: Path) -> None:
    _db, repo, uid = _repo(tmp_path)
    repo.record(agent_id="agt", user_id=uid, input_tokens=100, output_tokens=50, ts=1000)
    repo.record(agent_id="agt", user_id=uid, input_tokens=200, output_tokens=100, ts=2000)

    assert repo.total_tokens_for_user(uid) == 450


def test_total_tokens_for_user_with_since_filter(tmp_path: Path) -> None:
    _db, repo, uid = _repo(tmp_path)
    old_tokens = 100 + 50  # input + output
    recent_tokens = 200 + 100
    repo.record(agent_id="agt", user_id=uid, input_tokens=100, output_tokens=50, ts=1000)
    repo.record(agent_id="agt", user_id=uid, input_tokens=200, output_tokens=100, ts=5000)

    # No since → all rows
    assert repo.total_tokens_for_user(uid) == old_tokens + recent_tokens
    # since=2000 → only the recent row
    assert repo.total_tokens_for_user(uid, since=2000) == recent_tokens
    # since=6000 → no rows match, returns 0
    assert repo.total_tokens_for_user(uid, since=6000) == 0


def test_total_tokens_for_user_since_boundary_inclusive(tmp_path: Path) -> None:
    _db, repo, uid = _repo(tmp_path)
    repo.record(agent_id="agt", user_id=uid, input_tokens=10, output_tokens=0, ts=3000)
    repo.record(agent_id="agt", user_id=uid, input_tokens=20, output_tokens=0, ts=3000)

    # ts >= since is inclusive
    assert repo.total_tokens_for_user(uid, since=3000) == 30


def test_total_tokens_for_user_empty_returns_zero(tmp_path: Path) -> None:
    _db, repo, uid = _repo(tmp_path)
    assert repo.total_tokens_for_user(uid) == 0
    assert repo.total_tokens_for_user(uid, since=1000) == 0
