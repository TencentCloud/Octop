"""Pair two local Octop servers, switch a cloud conversation between workspaces."""

from __future__ import annotations

import asyncio
import socket
from pathlib import Path

import pytest
import uvicorn

from octop.infra.bridge.local_workspace import lookup_peer_target
from tests.support.app import octop_client
from tests.support.auth import auth_header, bootstrap_admin, create_agent, seed_openai_provider
from tests.support.fakes import FakeHarnessAgent
from tests.support.http import chat_ws_path, ws_connect


async def test_computer_chat(tmp_octop_home: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    device = tmp_octop_home / "device"
    device.mkdir()
    fake = FakeHarnessAgent(chunks=[{"type": "token", "node": "agent", "content": "cloud reply"}])
    async with (
        octop_client(tmp_octop_home, fake_agent=fake) as (hub, cloud_server),
        octop_client(device, patch_llm=False) as (pc, desktop),
    ):
        desktop.app_runtime.bridge_manager.devices.is_computer = True
        await bootstrap_admin(hub, tmp_octop_home)
        await bootstrap_admin(pc, device)
        owner = await auth_header(hub)
        local = await auth_header(pc)
        assert (await pc.post("/api/bridge/devices/invite", headers=local)).status_code == 403
        wrong_role = await hub.post(
            "/api/bridge/devices/pair",
            headers=owner,
            json={
                "name": "PC",
                "server_url": "https://example.com",
                "code": "a" * 24,
                "directory": str(device),
            },
        )
        assert wrong_role.status_code == 403
        await seed_openai_provider(hub, owner)
        aid = await create_agent(hub, owner)
        hub_app = hub._octop_app  # type: ignore[attr-defined]
        schema = hub_app.openapi()
        assert schema["paths"]["/api/bridge/devices/pair"]["post"]["summary"]
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            url = f"http://127.0.0.1:{sock.getsockname()[1]}"
            host = uvicorn.Server(
                uvicorn.Config(hub_app, lifespan="off", log_config=None, access_log=False)
            )
            task = asyncio.create_task(host.serve(sockets=[sock]))
            try:
                async with asyncio.timeout(20):
                    while not host.started:
                        await asyncio.sleep(0.02)
                    invite = await hub.post("/api/bridge/devices/invite", headers=owner)
                    assert invite.status_code == 200
                    paired = await pc.post(
                        "/api/bridge/devices/pair",
                        headers=local,
                        json={
                            "name": "Test PC",
                            "server_url": url,
                            "code": invite.json()["code"],
                        },
                    )
                    assert paired.status_code == 201, paired.text
                    cid = paired.json()["connection_id"]
                    assert cid == invite.json()["connection_id"]
                    workspace = Path(paired.json()["device_directory"])
                    assert workspace.parent == (device / "device-workspaces").resolve()
                    assert paired.json()["device_execute"] is False
                    base = f"/api/bridge/connections/{cid}"
                    assert "device_agents" not in paired.json()
                    assert (await hub.get(f"{base}/agents", headers=owner)).status_code >= 400
                    # Keep the title model call and its async frame out of the relay test.
                    monkeypatch.setattr(
                        "octop.infra.gateway.process.thread_title.should_autotitle",
                        lambda *_args, **_kwargs: False,
                    )
                    async with ws_connect(hub_app, chat_ws_path(aid, owner)) as ws:

                        async def turn(**options: str) -> dict[str, object]:
                            await ws.send_json({"type": "user_turn", "text": "hello", **options})
                            while True:
                                frame = await ws.receive_json()
                                assert frame["type"] != "error", frame
                                if frame["type"] == "turn.ended":
                                    break
                            fake = cloud_server.app_runtime.agent_registry.get_agent(aid)
                            assert fake.last_request
                            return {
                                **fake.last_request["configurable"],
                                "thread_id": frame["thread_id"],
                            }

                        for options in (
                            {"workspace_id": "project"},
                            {"surface": "live_control"},
                            {"target_agent_ids": ["member"]},
                            {"local_directory": "folder"},
                        ):
                            await ws.send_json(
                                {
                                    "type": "user_turn",
                                    "text": "unsupported",
                                    "device_id": cid,
                                    **options,
                                }
                            )
                            assert (await ws.receive_json())["type"] == "error"
                            assert (await ws.receive_json())["type"] == "done"

                        cloud = await turn()
                        assert "octop_bridge_file_target" not in cloud
                        tid = str(cloud["thread_id"])
                        selected = await turn(thread_id=tid, device_id=cid)
                        assert selected["thread_id"] == tid
                        target = lookup_peer_target(str(selected["octop_bridge_file_target"]))
                        assert target is not None and not target.execute
                        await target.call_text(
                            "write_file", {"file_path": "from-cloud.txt", "content": "test"}
                        )
                        assert (workspace / "from-cloud.txt").read_text() == "test"
                        assert not (device / "from-cloud.txt").exists()
                        restored = await turn(thread_id=tid)
                        assert restored["thread_id"] == tid
                        assert "octop_bridge_file_target" not in restored
                        assert (await pc.delete(base, headers=local)).status_code == 204
                        await ws.send_json(
                            {
                                "type": "user_turn",
                                "thread_id": tid,
                                "text": "offline",
                                "device_id": cid,
                            }
                        )
                        assert (await ws.receive_json())["type"] == "error"
            finally:
                host.should_exit = True
                await task
