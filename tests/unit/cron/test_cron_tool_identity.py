"""Unit tests for the cron tools' identity fallback.

``_tool_ctx`` used to raise ``missing configurable.agent_id`` whenever the
ambient run config carried no identity. The config is rebuilt from several
places, and the failure was intermittent: a turn whose config lost the
identity could not list or manage its own cron jobs.

The fallback resolves the owner from the thread id in the config:
thread id -> agent row -> owner user id.
"""

from __future__ import annotations

from pathlib import Path

import pytest
from tests.unit.cron.test_cron_tools import _configurable, _make_manager, _make_services

from octop.infra.cron.tools import _tool_ctx
from octop.infra.utils.ulid import new_ulid


def _seed(services, tmp_path: Path):
    agent_id = new_ulid()
    user_id = services.repos.user_repo.create(username="u1", password_hash="x", role="user")
    services.repos.agent_repo.create(agent_id=agent_id, user_id=user_id, name="a1")
    thread_id = new_ulid()
    services.repos.thread_repo.insert(
        thread_id=thread_id,
        agent_id=agent_id,
        user_id=user_id,
        channel_type="dashboard",
        session_key=f"{agent_id}:dashboard:1:dm",
    )
    return agent_id, user_id, thread_id


def test_tool_ctx_uses_the_ambient_identity(tmp_path: Path) -> None:
    services = _make_services(tmp_path)
    agent_id, user_id, _thread_id = _seed(services, tmp_path)
    mgr = _make_manager(services)
    with _configurable(agent_id=agent_id, user=str(user_id)):
        got_agent, got_user, _session_key = _tool_ctx(mgr)
    assert got_agent == agent_id
    assert got_user == user_id


def test_tool_ctx_falls_back_to_the_thread_owner(tmp_path: Path) -> None:
    """A config with only a thread id still identifies the owning agent."""
    services = _make_services(tmp_path)
    agent_id, user_id, thread_id = _seed(services, tmp_path)
    mgr = _make_manager(services)
    with _configurable(thread_id=thread_id):
        got_agent, got_user, _session_key = _tool_ctx(mgr)
    assert got_agent == agent_id
    assert got_user == user_id


def test_tool_ctx_raises_without_any_identity(tmp_path: Path) -> None:
    """The failure must not become silent."""
    services = _make_services(tmp_path)
    mgr = _make_manager(services)
    with (
        _configurable(),
        pytest.raises(ValueError, match=r"missing configurable\.agent_id"),
    ):
        _tool_ctx(mgr)
