"""Deleting agents must keep live IM channels consistent with their DB rows."""

from __future__ import annotations

from unittest.mock import AsyncMock, MagicMock

import pytest
from octop_gateway.channel import BaseChannel

from octop.infra.gateway.cli import CLI_CHANNEL_ID
from octop.infra.gateway.ws import WS_CHANNEL_ID
from tests.support.auth import create_user


async def _attach_channel(server, agent_id, channel_id):
    gateway = server.app_runtime.gateway
    row = server.services.agent_repo.get(agent_id)
    server.services.channel_repo.create(
        channel_id=channel_id,
        agent_id=agent_id,
        user_id=row.user_id,
        kind="weixin",
        name=channel_id,
        config_json="{}",
    )
    channel = MagicMock(
        spec=BaseChannel, channel_id=channel_id, tenant_id=agent_id, channel_type="weixin"
    )
    channel.stopped_with_rows = []

    async def stop():
        # The agent delete cascades channel rows: collect/stop channels first.
        channel.stopped_with_rows.append(
            (
                server.services.agent_repo.get(agent_id) is not None,
                server.services.channel_repo.get(channel_id) is not None,
            )
        )

    channel.stop = AsyncMock(side_effect=stop)
    await gateway.channel_manager.add_channel(channel)
    gateway._set_runtime_status(channel_id, connected=True)
    return channel


@pytest.mark.parametrize("entry", ["agent", "team", "user"])
async def test_delete_stops_only_owned_channels_before_db_cascade(env, entry):
    client, server, auth = env
    survivor = server.services.agent_repo.list_all()[0]
    await create_user(client, auth, username="channel-owner")
    owner = server.services.user_repo.get_by_username("channel-owner")
    server.services.agent_repo.create(
        agent_id="delete-me",
        user_id=owner.id,
        name="Delete me",
        kind="team" if entry == "team" else "expert",
    )
    gateway = server.app_runtime.gateway
    first = await _attach_channel(server, "delete-me", "first")
    second = await _attach_channel(server, "delete-me", "second")
    kept = await _attach_channel(server, survivor.agent_id, "kept")
    server.services.channel_repo.create(
        channel_id="disabled",
        agent_id="delete-me",
        user_id=owner.id,
        kind="weixin",
        name="disabled",
        config_json="{}",
    )
    server.services.channel_repo.update("disabled", enabled=False)
    gateway._set_runtime_status("disabled", connected=False, reason="disabled")
    thread_id = await gateway.thread_registry.get_or_create(
        agent_id="delete-me",
        user_id=owner.id,
        channel_type="weixin",
        channel_subject_id="wx-user",
        channel_id="first",
    )

    url = {
        "agent": "/api/agents/delete-me",
        "team": "/api/teams/delete-me",
        "user": f"/api/users/{owner.id}",
    }[entry]
    response = await client.delete(url, headers=auth)

    assert response.status_code == 204, response.text
    assert server.services.agent_repo.get("delete-me") is None
    assert server.services.thread_repo.get(thread_id) is None
    assert server.services.session_repo.list_by_thread(thread_id) == []
    for channel in (first, second):
        channel.stop.assert_awaited_once()
        assert channel.stopped_with_rows == [(True, True)]
    for channel_id in ("first", "second", "disabled"):
        assert server.services.channel_repo.get(channel_id) is None
        assert gateway.channel_manager.get_channel(channel_id) is None
        assert gateway.get_runtime_status(channel_id) is None
    kept.stop.assert_not_awaited()
    assert gateway.channel_manager.get_channel("kept") is kept
    assert gateway.get_runtime_status("kept").connected
    assert gateway.channel_manager.get_channel(WS_CHANNEL_ID) is not None
    assert gateway.channel_manager.get_channel(CLI_CHANNEL_ID) is not None


@pytest.mark.parametrize("purge_fails", [False, True])
async def test_reconcile_during_delete_does_not_reconnect_channel(env, monkeypatch, purge_fails):
    _, server, _ = env
    gateway = server.app_runtime.gateway
    registry = server.app_runtime.agent_registry
    owner_id = server.services.agent_repo.list_all()[0].user_id
    server.services.agent_repo.create(agent_id="delete-me", user_id=owner_id, name="Delete me")
    server.services.channel_repo.create(
        channel_id="first",
        agent_id="delete-me",
        user_id=owner_id,
        kind="weixin",
        name="first",
        config_json="{}",
    )
    connected = []

    async def connect(row):
        connected.append(row.channel_id)
        channel = MagicMock(
            spec=BaseChannel,
            channel_id=row.channel_id,
            tenant_id=row.agent_id,
            channel_type=row.kind,
        )
        channel.stop = AsyncMock()
        await gateway.channel_manager.add_channel(channel)

    monkeypatch.setattr(gateway, "_register_channel", connect)
    monkeypatch.setattr(gateway, "_claim_channels", True)
    await gateway.reconcile_channels()
    assert connected == ["first"]

    remove_agent = registry._harness_manager.aremove_agent
    during_delete = []

    async def remove_agent_while_reconciling(agent_id):
        await gateway.reconcile_channels()
        during_delete.append(
            (
                gateway.channel_manager.get_channel("first"),
                server.services.channel_repo.claim_runtime_lease(
                    "first", owner="other-instance", lease_seconds=90
                ),
            )
        )
        await remove_agent(agent_id)

    monkeypatch.setattr(registry._harness_manager, "aremove_agent", remove_agent_while_reconciling)
    if purge_fails:
        monkeypatch.setattr(
            "octop.infra.agents.memory.thread_cleanup.delete_agent_memory_and_checkpoints",
            MagicMock(side_effect=RuntimeError("purge failed")),
        )
        with pytest.raises(RuntimeError, match="purge failed"):
            await registry.delete("delete-me")
    else:
        await registry.delete("delete-me")

    assert during_delete == [(None, None)]
    assert gateway.channel_manager.get_channel("first") is None
    assert connected == ["first"]
    # A failed delete keeps the rows, so the next reconcile may connect the channel again.
    await gateway.reconcile_channels()
    assert connected == (["first", "first"] if purge_fails else ["first"])


@pytest.mark.parametrize("reason", ["forbidden", "busy"])
async def test_rejected_delete_keeps_live_channels(env, reason):
    client, server, auth = env
    owner_auth = await create_user(client, auth, username="channel-owner")
    owner = server.services.user_repo.get_by_username("channel-owner")
    server.services.agent_repo.create(agent_id="keep-me", user_id=owner.id, name="Keep me")
    channel = await _attach_channel(server, "keep-me", "kept")
    registry = server.app_runtime.agent_registry
    if reason == "forbidden":
        auth = await create_user(client, auth, username="other-user")
    else:
        auth = owner_auth
        registry.teams.jobs.begin("host", "keep-me")
    try:
        response = await client.delete("/api/agents/keep-me", headers=auth)
        assert response.status_code == (403 if reason == "forbidden" else 409), response.text
        assert server.services.agent_repo.get("keep-me") is not None
        assert server.services.channel_repo.get("kept") is not None
        assert server.app_runtime.gateway.channel_manager.get_channel("kept") is channel
        channel.stop.assert_not_awaited()
    finally:
        if reason == "busy":
            registry.teams.jobs.end("host", "keep-me")
