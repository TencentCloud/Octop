"""Two isolated Octop stores, the actual device WebSocket and a deterministic turn runner."""

from __future__ import annotations

import asyncio
import secrets
import socket
from contextlib import closing
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
import uvicorn
from fastapi import FastAPI

from octop.api.routers.bridge import router
from octop.infra.bridge.crypto import encrypt_payload
from octop.infra.bridge.devices import device_url
from octop.infra.bridge.local_workspace import lookup_peer_target
from octop.infra.bridge.manager import BridgeManager
from octop.infra.db.migrate import run_migrations
from octop.infra.db.pool import SqlitePool
from octop.infra.db.repos.bridge_connections import BridgeConnectionRepo
from octop.infra.db.repos.secrets import SecretRepo
from octop.infra.db.repos.users import UserRepo
from octop.infra.errors import OctopError


def instance(path: Path) -> tuple[FastAPI, BridgeManager, int]:
    pool = SqlitePool(path)
    run_migrations(pool)
    users = UserRepo(pool)
    uid = users.create(username="owner", password_hash="x", role="admin")
    app = FastAPI()
    app.include_router(router, prefix="/api")
    server = MagicMock()
    server.paths.root = path.parent
    app.state.octop_server = server
    manager = BridgeManager(
        bridge_repo=BridgeConnectionRepo(pool),
        user_repo=users,
        secret_repo=SecretRepo(pool),
        advertise_base_url="",
        token_signer=lambda _: "local",
    )
    server.app_runtime.bridge_manager = manager
    user = server.app_runtime.user_manager.get_by_id.return_value
    user.id = uid
    user.is_admin = True
    manager.bind_asgi_app(app, peer_turn_runner=AsyncMock())
    return app, manager, uid


def test_invitation_lifecycle(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    _, mgr, owner = instance(tmp_path / "hub.db")
    links = mgr.devices
    token = secrets.token_urlsafe(32)
    old_code, old_id = links.invite(owner)
    code, pending_id = links.invite(owner)
    links.cancel(owner, old_id)
    with pytest.raises(OctopError):
        links._enroll(old_code, "PC", token)
    cid = links._enroll(code, "PC", token)
    assert cid == pending_id
    with pytest.raises(OctopError):
        links._enroll(code, "PC", token)
    with pytest.raises(OctopError):
        links._authenticate(cid, "wrong")
    links._authenticate(cid, token)
    with pytest.raises(OctopError):
        mgr.set_shared(cid, owner_user_id=owner, shared=True)
    with pytest.raises(OctopError):
        mgr.get_usable(cid, owner + 1)
    monkeypatch.setattr("octop.infra.bridge.devices.PAIR_TTL", -1)
    with pytest.raises(OctopError):
        expired, _ = links.invite(owner)
        links._enroll(expired, "Expired", token)


def test_device_transport_requires_tls() -> None:
    for url in ("http://example.com", "https://user@example.com", "https://example.com/?token=1"):
        with pytest.raises(OctopError):
            device_url(url)
    assert (
        device_url("https://127.0.0.1/service/") == "wss://127.0.0.1/service/api/bridge/devices/ws"
    )


@pytest.mark.asyncio
async def test_legacy_expert_access_never_grants_a_workspace(tmp_path: Path) -> None:
    _, pc, owner = instance(tmp_path / "computer.db")
    pc.devices.is_computer = True
    cid = "device_" + secrets.token_hex(12)
    pc._repo.create(
        connection_id=cid,
        peer_username=cid,
        owner_user_id=owner,
        display_name="Old pairing",
        peer_base_url="https://example.com",
        auto_reconnect=False,
        credential_blob=encrypt_payload(
            pc._secrets, {"token": secrets.token_urlsafe(32), "agents": None}
        ),
    )
    assert not pc.devices.allows(cid, "read_file")
    assert not pc.devices.allows(cid, "execute")
    with pytest.raises(OctopError):
        await pc.devices.open_workspace(cid)
    with pytest.raises(OctopError):
        await pc.devices.set_access(cid, owner, str(tmp_path / "missing"), False)
    await pc.devices.set_access(cid, owner, "", False)
    first = Path(pc.devices.credentials(pc.get_owned(cid, owner))["directory"])
    assert first.parent == (tmp_path / "device-workspaces").resolve()
    assert not list(first.iterdir())
    await pc.devices.set_access(cid, owner, "  ", False)
    second = Path(pc.devices.credentials(pc.get_owned(cid, owner))["directory"])
    assert second.is_dir() and second != first
    assert pc.devices.allows(cid, "read_file")
    assert not pc.devices.allows(cid, "execute")
    assert cid not in pc._sessions


@pytest.mark.asyncio
async def test_device_relay(tmp_path: Path) -> None:
    app, hub, uid = instance(tmp_path / "hub.db")
    with patch("octop.infra.bridge.devices.desktop_shell_enabled", return_value=True):
        _, pc, local = instance(tmp_path / "computer.db")
    with pytest.raises(OctopError):
        pc.devices.invite(local)
    with pytest.raises(OctopError):
        await hub.devices.pair(uid, "https://example.com", "PC", "invalid", str(tmp_path))
    ws = AsyncMock()
    await pc.devices.accept(ws)
    ws.close.assert_awaited_once_with(code=4003)
    ws.receive_json.assert_not_called()
    with closing(socket.socket()) as sock:
        sock.bind(("127.0.0.1", 0))
        url = f"http://127.0.0.1:{sock.getsockname()[1]}"
        host = uvicorn.Server(
            uvicorn.Config(app, lifespan="off", log_config=None, access_log=False)
        )
        task = asyncio.create_task(host.serve(sockets=[sock]))
        try:
            async with asyncio.timeout(12):
                while not host.started:
                    await asyncio.sleep(0.02)
                row = await pc.devices.pair(
                    local, url, "Work PC", hub.devices.invite(uid)[0], str(tmp_path)
                )
                cid = row.connection_id
                assert hub.require_session(cid)
                with pytest.raises(OctopError):
                    hub.devices.turn_metadata(cid, uid + 1)
                with pytest.raises(OctopError):
                    hub.get_usable(cid, uid)
                with pytest.raises(OctopError):
                    pc.get_usable(cid, local)
                meta = hub.devices.turn_metadata(cid, uid)["bridge_file_target"]
                target = lookup_peer_target(meta["token"])
                assert target and not target.execute
                with pytest.raises(RuntimeError, match="not authorized"):
                    await target.call_text("execute", {"command": "echo denied"})
                await pc.devices.set_access(cid, local, str(tmp_path), True)
                meta = hub.devices.turn_metadata(cid, uid)["bridge_file_target"]
                enabled = lookup_peer_target(meta["token"])
                assert enabled and enabled.execute
                assert "relay-ok" in await enabled.call_text(
                    "execute", {"command": "echo relay-ok"}
                )
                assert lookup_peer_target(target.token) is None
                assert "token" not in pc.connection_public(row)
                await pc.disconnect(cid)
                while cid in hub._sessions:
                    await asyncio.sleep(0.02)
                with pytest.raises(OctopError):
                    hub.devices.turn_metadata(cid, uid)
                await pc.connect(cid, owner_user_id=local)
                assert hub.require_session(cid)
                credential = pc.devices.credentials(row)["token"]
                await hub.delete_connection(cid, owner_user_id=uid)
                assert hub.get(cid) is None
                with pytest.raises(OctopError):
                    hub.devices._authenticate(cid, credential)
                assert pc.get(cid) is None
        finally:
            for link in pc.list_connections(local):
                await pc.disconnect(link.connection_id)
            host.should_exit = True
            await task


@pytest.mark.asyncio
async def test_device_workspace_selection_and_reconnect(tmp_path: Path) -> None:
    """Changing one computer's grant must not reroute a pending call or affect a peer."""
    from octop.infra.bridge import local_workspace

    app, hub, uid = instance(tmp_path / "hub.db")
    _, first, a = instance(tmp_path / "first.db")
    _, second, b = instance(tmp_path / "second.db")
    first.devices.is_computer = second.devices.is_computer = True
    original, moved, other = (tmp_path / name for name in ("original", "moved", "other"))
    for directory in (original, moved, other):
        directory.mkdir()

    def target(cid: str) -> local_workspace.PeerFileTarget:
        meta = hub.devices.turn_metadata(cid, uid)["bridge_file_target"]
        peer = lookup_peer_target(meta["token"])
        assert isinstance(peer, local_workspace.PeerFileTarget)
        return peer

    with closing(socket.socket()) as sock:
        sock.bind(("127.0.0.1", 0))
        url = f"http://127.0.0.1:{sock.getsockname()[1]}"
        host = uvicorn.Server(
            uvicorn.Config(app, lifespan="off", log_config=None, access_log=False)
        )
        task = asyncio.create_task(host.serve(sockets=[sock]))
        try:
            async with asyncio.timeout(25):
                while not host.started:
                    await asyncio.sleep(0.02)
                one = await first.devices.pair(
                    a, url, "A", hub.devices.invite(uid)[0], str(original)
                )
                two = await second.devices.pair(b, url, "B", hub.devices.invite(uid)[0], str(other))
                cid = one.connection_id
                old = target(cid)
                peer = target(two.connection_id)
                args = {"file_path": "marker.txt", "content": "first"}
                await old.call_text("write_file", args)
                assert (original / "marker.txt").read_text() == "first"
                assert not (other / "marker.txt").exists()
                await peer.call_text("write_file", {**args, "content": "second"})

                await first.devices.set_access(cid, a, str(moved), True)
                assert lookup_peer_target(old.token) is None
                enabled = target(cid)
                assert enabled.execute
                assert "granted" in await enabled.call_text("execute", {"command": "echo granted"})
                await first.devices.set_access(cid, a, str(moved), False)
                assert lookup_peer_target(enabled.token) is None
                current = target(cid)
                assert not current.execute
                with pytest.raises(RuntimeError, match="not authorized"):
                    await current.call_text("execute", {"command": "echo denied"})

                # Hold the operation before any disk I/O, then drop the transport.
                started = asyncio.Event()

                async def pause(**kwargs: object) -> None:
                    started.set()
                    await asyncio.Event().wait()

                with patch.object(local_workspace, "run_local_workspace_op", pause):
                    pending = asyncio.create_task(current.call_text("write_file", args))
                    await started.wait()
                    await hub.disconnect(cid)
                    with pytest.raises(ConnectionError):
                        await asyncio.wait_for(pending, 2)
                    with pytest.raises(OctopError):
                        hub.devices.turn_metadata(cid, uid)
                while cid not in hub._sessions:
                    await asyncio.sleep(0.05)
                restored = target(cid)
                assert restored.token != current.token and not restored.execute
                assert not (moved / "marker.txt").exists()
                await restored.call_text("write_file", {**args, "content": "resumed"})
                assert (moved / "marker.txt").read_text() == "resumed"
                assert (original / "marker.txt").read_text() == "first"
                assert (other / "marker.txt").read_text() == "second"
                assert target(two.connection_id) is peer
        finally:
            for device, owner in ((first, a), (second, b)):
                for link in device.list_connections(owner):
                    await device.disconnect(link.connection_id)
            host.should_exit = True
            await task
