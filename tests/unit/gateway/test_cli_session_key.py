"""Session-key resolution for CLI turns."""

from __future__ import annotations

from pathlib import Path

import pytest

from octop.infra.db.migrate import run_migrations
from octop.infra.db.pool import SqlitePool
from octop.infra.db.repos.agents import AgentRepo
from octop.infra.db.repos.sessions import SessionRepo
from octop.infra.db.repos.threads import ThreadRepo
from octop.infra.db.repos.users import UserRepo
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.gateway.cli.turn import prepare_cli_turn
from octop.infra.gateway.threads import ThreadRegistry


@pytest.fixture
def registry(tmp_path: Path) -> ThreadRegistry:
    db = SqlitePool(tmp_path / "octop.db")
    run_migrations(db)
    UserRepo(db).create(username="testuser", password_hash="x", role="user")
    AgentRepo(db).create(agent_id="a1", user_id=1, name="Agent 1")
    AgentRepo(db).create(agent_id="a2", user_id=1, name="Agent 2")
    return ThreadRegistry(session_repo=SessionRepo(db), thread_repo=ThreadRepo(db))


@pytest.mark.asyncio
async def test_default_session_key_is_scoped_to_the_agent(registry: ThreadRegistry) -> None:
    """Without an explicit key every agent must land on its own thread."""
    tid_a1, sk_a1 = await prepare_cli_turn(
        registry, agent_id="a1", user_id=1, thread_id=None, session_key=None
    )
    tid_a2, sk_a2 = await prepare_cli_turn(
        registry, agent_id="a2", user_id=1, thread_id=None, session_key=None
    )

    assert sk_a1 == ThreadRegistry.cli_key(agent_id="a1", user_id=1)
    assert sk_a1 != sk_a2
    assert tid_a1 != tid_a2


@pytest.mark.asyncio
async def test_reuses_the_agents_own_binding(registry: ThreadRegistry) -> None:
    tid, sk = await prepare_cli_turn(
        registry, agent_id="a1", user_id=1, thread_id=None, session_key=None
    )
    tid_again, sk_again = await prepare_cli_turn(
        registry, agent_id="a1", user_id=1, thread_id=None, session_key=sk
    )

    assert (tid_again, sk_again) == (tid, sk)


@pytest.mark.asyncio
async def test_rejects_a_key_bound_to_another_agent(registry: ThreadRegistry) -> None:
    """A key rebound by one agent must not receive another agent's turn.

    Sending with an explicit ``--thread-id`` rebinds that key to the sender's
    thread. Every later turn on the same key must not fall into it.
    """
    tid_a1, _ = await prepare_cli_turn(
        registry, agent_id="a1", user_id=1, thread_id=None, session_key=None
    )
    await prepare_cli_turn(
        registry, agent_id="a1", user_id=1, thread_id=tid_a1, session_key="shared"
    )

    with pytest.raises(OctopError) as exc_info:
        await prepare_cli_turn(
            registry, agent_id="a2", user_id=1, thread_id=None, session_key="shared"
        )

    assert exc_info.value.code == ErrorCode.FORBIDDEN
    assert "a1" in exc_info.value.message


@pytest.mark.asyncio
async def test_explicit_thread_id_still_pins_the_agents_own_thread(
    registry: ThreadRegistry,
) -> None:
    tid_a1, _ = await prepare_cli_turn(
        registry, agent_id="a1", user_id=1, thread_id=None, session_key=None
    )

    pinned, sk = await prepare_cli_turn(
        registry, agent_id="a1", user_id=1, thread_id=tid_a1, session_key="shared"
    )

    assert pinned == tid_a1
    assert sk == "shared"
    assert registry.get_bound_thread_id("shared") == tid_a1
