from __future__ import annotations

from typing import Any

from octop_gateway.models import ChannelSubject, InboundMessage, TextContent

from octop.i18n.domains.slash import field_label, tr
from tests.support.auth import create_agent, create_user, seed_openai_provider


async def _send(
    srv: Any, agent_id: str, user_id: int, text: str, channel: str = "dashboard"
) -> str:
    message = InboundMessage(
        channel_id=channel,
        channel_type=channel,
        tenant_id=agent_id,
        channel_subject=ChannelSubject(subject_id=str(user_id), chat_type="dm", metadata={}),
        channel_session_id="s",
        content=[TextContent(text=text)],
        metadata={},
        timestamp=0,
    )
    chunks = [c async for c in srv.app_runtime.gateway.processor.iter_turn_chunks(message)]
    return "".join(str(c.get("content") or "") for c in chunks if c.get("type") == "token")


async def test_cron_command_lists_jobs_for_the_owner_only(env) -> None:
    client, srv, admin_auth = env
    await seed_openai_provider(client, admin_auth)
    owner_auth = await create_user(client, admin_auth, username="cron_owner")
    peer_auth = await create_user(client, admin_auth, username="cron_peer")
    owner_id = (await client.get("/api/auth/me", headers=owner_auth)).json()["id"]
    peer_id = (await client.get("/api/auth/me", headers=peer_auth)).json()["id"]
    agent_id = await create_agent(client, owner_auth, name="shared-cron-bot")
    shared = await client.patch(
        f"/api/agents/{agent_id}", headers=owner_auth, json={"is_shared": True}
    )
    assert shared.status_code == 200, shared.text
    created = await client.post(
        f"/api/agents/{agent_id}/cron",
        headers=owner_auth,
        json={
            "name": "Water",
            "trigger": "cron:0 9 * * *",
            "prompt": "Drink water",
            "task_type": "text",
        },
    )
    assert created.status_code == 201, created.text

    assert "Drink water" in await _send(srv, agent_id, owner_id, "/cron list")
    assert tr("cron.empty", "zh") in await _send(srv, agent_id, peer_id, "/cron list")
    assert "Drink water" not in await _send(srv, agent_id, peer_id, "/cron list", "telegram")

    label = field_label("cron_jobs", "zh")
    assert f"{label}**: 1" in await _send(srv, agent_id, owner_id, "/status")
    assert f"{label}**: 0" in await _send(srv, agent_id, peer_id, "/status")
