"""Unit tests for cross-replica Thread Turn Lease."""

from __future__ import annotations

from pathlib import Path

import pytest

from octop.infra.db.migrate import run_migrations
from octop.infra.db.pool import SqlitePool
from octop.infra.db.repos.threads import ThreadRepo
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.gateway.process.turn_lease import acquire_thread_turn_lease


@pytest.fixture()
def thread_repo(tmp_path: Path) -> ThreadRepo:
    pool = SqlitePool(tmp_path / "lease_test.db")
    run_migrations(pool)
    with pool.transaction() as conn:
        conn.execute(
            "INSERT INTO users(username, password_hash, role, created_at) VALUES (?, ?, ?, ?)",
            ("alice", "h", "admin", 1),
        )
    repo = ThreadRepo(pool)
    repo.insert(
        thread_id="thr_lease_1",
        agent_id="ws_lease_1",
        user_id=1,
        channel_type="dashboard",
        session_key="ws_lease_1:dashboard:1:dm",
        last_active=0,
    )
    return repo


def test_turn_lease_mutual_exclusion_renew_release_and_expiry(thread_repo: ThreadRepo) -> None:
    tok_a = thread_repo.claim_turn_lease("thr_lease_1", owner="pod-a", lease_seconds=60)
    assert tok_a is not None

    # Second replica cannot steal while active.
    assert thread_repo.claim_turn_lease("thr_lease_1", owner="pod-b", lease_seconds=60) is None

    # Wrong token cannot renew or release.
    assert thread_repo.renew_turn_lease("thr_lease_1", token="bad-token", lease_seconds=60) is False
    assert thread_repo.release_turn_lease("thr_lease_1", token="bad-token") is False

    # Right token renews and releases cleanly.
    assert thread_repo.renew_turn_lease("thr_lease_1", token=tok_a, lease_seconds=60) is True
    assert thread_repo.release_turn_lease("thr_lease_1", token=tok_a) is True

    # Pod B can now claim.
    tok_b = thread_repo.claim_turn_lease("thr_lease_1", owner="pod-b", lease_seconds=60)
    assert tok_b is not None

    # Simulate expiry -> Pod C takes over.
    with thread_repo._db.transaction() as conn:
        conn.execute("UPDATE threads SET turn_lease_until = 1 WHERE thread_id = 'thr_lease_1'")
    tok_c = thread_repo.claim_turn_lease("thr_lease_1", owner="pod-c", lease_seconds=60)
    assert tok_c is not None
    assert tok_c != tok_b


async def test_acquire_thread_turn_lease_context_manager(thread_repo: ThreadRepo) -> None:
    async with acquire_thread_turn_lease(
        thread_repo, "thr_lease_1", owner="pod-a", lease_seconds=60, renew_seconds=30
    ) as tok:
        assert tok
        with pytest.raises(OctopError) as exc_info:
            async with acquire_thread_turn_lease(
                thread_repo, "thr_lease_1", owner="pod-b", lease_seconds=60, renew_seconds=30
            ):
                pass
        assert exc_info.value.code == ErrorCode.THREAD_TURN_ACTIVE

    # Released on exit -> another replica can acquire immediately.
    async with acquire_thread_turn_lease(
        thread_repo, "thr_lease_1", owner="pod-b", lease_seconds=60, renew_seconds=30
    ) as tok_b:
        assert tok_b

    # Released even when body raises.
    with pytest.raises(RuntimeError, match="boom"):
        async with acquire_thread_turn_lease(
            thread_repo, "thr_lease_1", owner="pod-c", lease_seconds=60, renew_seconds=30
        ):
            raise RuntimeError("boom")
    assert thread_repo.claim_turn_lease("thr_lease_1", owner="pod-d", lease_seconds=60) is not None
