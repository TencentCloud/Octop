"""Opt-in device links. A computer grants a workspace, never an expert."""

from __future__ import annotations

import asyncio
import contextlib
import hashlib
import json
import re
import secrets
import tempfile
import time
from pathlib import Path
from typing import TYPE_CHECKING, Any
from urllib.parse import urlsplit

import websockets

from octop.infra.bridge.crypto import decrypt_payload, encrypt_payload
from octop.infra.bridge.ids import PROTOCOL_VERSION
from octop.infra.bridge.local_workspace import (
    LocalWorkspaceGrant,
    PeerFileTarget,
    open_local_workspace,
    register_peer_target,
    release_peer_target,
)
from octop.infra.bridge.peer_auth import normalize_peer_base_url
from octop.infra.bridge.transport import ADVERTISED_BRIDGE_FEATURES, BridgeSession
from octop.infra.desktop import desktop_shell_enabled
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.users.permissions import user_has_permission

if TYPE_CHECKING:
    from octop.infra.bridge.manager import BridgeManager
    from octop.infra.db.repos.bridge_connections import BridgeConnectionRow

PAIR_TTL = 300
DEVICE_PREFIX = "device_"


def is_device(cid: str) -> bool:
    return cid.startswith(DEVICE_PREFIX)


def device_url(base: str) -> str:
    try:
        parts = urlsplit(base)
        _ = parts.port
    except ValueError as exc:
        raise OctopError(ErrorCode.BRIDGE_PEER_UNREACHABLE, "invalid server URL") from exc
    if (
        not parts.hostname
        or parts.username is not None
        or parts.query
        or parts.fragment
        or not (
            parts.scheme == "https"
            or (parts.scheme == "http" and parts.hostname in {"127.0.0.1", "::1", "localhost"})
        )
    ):
        raise OctopError(ErrorCode.BRIDGE_PEER_UNREACHABLE, "HTTPS required")
    return normalize_peer_base_url(base).replace("http", "ws", 1) + "/api/bridge/devices/ws"


class DeviceLinks:
    """One pending invitation per owner. Persistent links reuse Bridge storage and lifecycle."""

    def __init__(self, manager: BridgeManager) -> None:
        self.manager = manager
        self.is_computer = desktop_shell_enabled()
        self._targets: dict[str, PeerFileTarget] = {}
        self._pending: dict[int, tuple[str, float, str]] = {}

    def require_computer(self) -> None:
        if not self.is_computer:
            raise OctopError(ErrorCode.FORBIDDEN, "requires the desktop app")

    def _require_hub(self) -> None:
        if self.is_computer:
            raise OctopError(ErrorCode.FORBIDDEN, "requires a server")

    def invite(self, owner: int) -> tuple[str, str]:
        self._require_hub()
        if self.manager._at_connection_limit(owner):
            raise OctopError(ErrorCode.BRIDGE_CONNECTION_LIMIT, "connection limit")
        code = secrets.token_urlsafe(18)
        cid = DEVICE_PREFIX + secrets.token_hex(12)
        self._pending[owner] = (code, time.monotonic() + PAIR_TTL, cid)
        return code, cid

    def cancel(self, owner: int, connection_id: str) -> None:
        self._require_hub()
        pending = self._pending.get(owner)
        if pending is not None and pending[2] == connection_id:
            del self._pending[owner]

    @property
    def _server(self) -> Any:
        app = self.manager._asgi_app
        if app is None:
            raise OctopError(ErrorCode.BRIDGE_NOT_CONNECTED, "bridge unavailable")
        return app.state.octop_server

    def _enabled(self, owner: int) -> bool:
        server = self._server
        user = server.app_runtime.user_manager.get_by_id(owner)
        row = self.manager._users.get(owner)
        return bool(row and not row.disabled and user and user_has_permission(user, "bridge"))

    def _enroll(self, code: str, name: str, token: str) -> str:
        owner = next(
            (
                uid
                for uid, (expected, _, _) in self._pending.items()
                if code.isascii() and secrets.compare_digest(code, expected)
            ),
            None,
        )
        if owner is None:
            raise OctopError(ErrorCode.BRIDGE_AUTH_FAILED, "invalid invitation")
        _, expires, cid = self._pending.pop(owner)
        mgr = self.manager
        if (
            time.monotonic() >= expires
            or not self._enabled(owner)
            or mgr._at_connection_limit(owner)
            or not 1 <= len(name) <= 64
        ):
            raise OctopError(ErrorCode.BRIDGE_AUTH_FAILED, "invalid invitation")
        mgr._repo.create(
            owner_user_id=owner,
            connection_id=cid,
            peer_base_url="",
            peer_username=cid,
            display_name=mgr._allocate_display_name(owner_user_id=owner, preferred=name),
            auto_reconnect=False,
            access_token_blob=hashlib.sha256(token.encode()).digest(),
        )
        return cid

    def _authenticate(self, cid: str, token: str) -> None:
        row = self.manager.get(cid)
        if (
            not is_device(cid)
            or not row
            or row.credential_blob
            or not row.access_token_blob
            or not secrets.compare_digest(
                row.access_token_blob, hashlib.sha256(token.encode()).digest()
            )
            or not self._enabled(row.owner_user_id)
        ):
            raise OctopError(ErrorCode.BRIDGE_AUTH_FAILED, "invalid device")

    async def accept(self, ws: Any) -> None:
        """Device secrets travel in the first TLS frame, never in a URL or query."""
        if self.is_computer:
            await ws.close(code=4003)
            return
        mgr = self.manager
        try:
            hello = await asyncio.wait_for(ws.receive_json(), timeout=10)
            if not isinstance(hello, dict):
                raise ValueError
            token = str(hello.get("token", ""))
            if not re.fullmatch(r"[a-zA-Z0-9_-]{43}", token):
                raise ValueError
            if hello.get("type") == "pair":
                cid = self._enroll(
                    str(hello.get("code")), str(hello.get("name", "")).strip(), token
                )
                await ws.send_json({"type": "paired", "connection_id": cid})
                await ws.close()
                return
            if hello.get("type") != "hello":
                raise ValueError
            cid = str(hello.get("connection_id", ""))
            self._authenticate(cid, token)
        except (ValueError, TimeoutError, OctopError):
            await ws.close(code=4001)
            return

        if hello.get("workspace") is not True:
            await ws.close(code=4003)
            return

        session = BridgeSession(
            connection_id=cid,
            send_text=ws.send_text,
            close_transport=ws.close,
            peer_features=set(ADVERTISED_BRIDGE_FEATURES),
        )
        target = None
        await mgr._register_session(cid, session)
        try:
            self._authenticate(cid, token)
            target = register_peer_target(
                secrets.token_urlsafe(32),
                session=session,
                directory=".",
                execute=hello.get("execute") is True,
            )
            self._targets[cid] = target
            mgr._repo.update_status(cid, status="connected", last_error=None, touch_seen=True)
            await ws.send_json(
                {
                    "type": "hello_ack",
                    "workspace": True,
                    "connection_id": cid,
                    "protocol_version": PROTOCOL_VERSION,
                    "features": ADVERTISED_BRIDGE_FEATURES,
                }
            )
            session.start_heartbeat()
            while not session.closed:
                await session.handle_message(await ws.receive_text())
        finally:
            current = self._targets.get(cid)
            if current and current.session is session:
                del self._targets[cid]
            if target is not None:
                release_peer_target(target)
            await mgr._finalize_inbound(cid, session)

    def turn_metadata(self, cid: str, owner: int) -> dict[str, Any]:
        """Bind the cloud turn to the owner's live computer, never another user's link."""
        self._require_hub()
        row = self.manager.get_owned(cid, owner)
        if not is_device(cid) or row.credential_blob or not self._enabled(owner):
            raise OctopError(ErrorCode.FORBIDDEN, "device unavailable")
        target = self._targets.get(cid)
        if (
            not target
            or target.session is not self.manager.require_session(cid)
            or target.session.is_stale()
        ):
            raise OctopError(ErrorCode.BRIDGE_NOT_CONNECTED, "device offline")
        return {
            "device_id": cid,
            "bridge_file_target": {
                "token": target.token,
                "directory": target.directory,
                "execute": target.execute,
                "device": True,
            },
        }

    def credentials(self, row: BridgeConnectionRow) -> dict[str, Any]:
        if not is_device(row.connection_id) or not row.credential_blob:
            raise OctopError(ErrorCode.FORBIDDEN, "not a local device")
        return decrypt_payload(self.manager._secrets, row.credential_blob)

    def _access(self, directory: str, execute: bool) -> dict[str, Any]:
        if directory.strip():
            path = Path(directory.strip()).expanduser()
            if not path.is_absolute() or not path.is_dir():
                raise OctopError(ErrorCode.BRIDGE_TUNNEL_FAILED, "invalid workspace")
        else:
            # Each grant gets a fresh folder, independent of the remote server's ID.
            root = self._server.paths.root / "device-workspaces"
            try:
                root.mkdir(mode=0o700, parents=True, exist_ok=True)
                path = Path(tempfile.mkdtemp(dir=root, prefix="workspace-"))
            except OSError as exc:
                raise OctopError(ErrorCode.BRIDGE_TUNNEL_FAILED, "cannot create workspace") from exc
        return {"directory": str(path.resolve()), "execute": execute}

    async def open_workspace(self, cid: str) -> LocalWorkspaceGrant:
        self.require_computer()
        row = self.manager.get(cid)
        if not row or not self._enabled(row.owner_user_id):
            raise OctopError(ErrorCode.FORBIDDEN, "device unavailable")
        data = self.credentials(row)
        # A legacy expert grant never authorizes access to the computer's files.
        if not data.get("directory"):
            raise OctopError(ErrorCode.FORBIDDEN, "workspace not authorized")
        grant = await asyncio.to_thread(open_local_workspace, data["directory"], cid)
        grant.execute = grant.execute and data.get("execute") is True
        return grant

    def allows(self, cid: str, op: str) -> bool:
        row = self.manager.get(cid)
        if not row or not self._enabled(row.owner_user_id):
            return False
        data = self.credentials(row)
        return bool(data.get("directory")) and (op != "execute" or data.get("execute") is True)

    async def set_access(self, cid: str, owner: int, directory: str, execute: bool) -> None:
        self.require_computer()
        mgr = self.manager
        row = mgr.get_owned(cid, owner)
        data = self.credentials(row)
        access = await asyncio.get_running_loop().run_in_executor(
            None, self._access, directory, execute
        )
        await mgr.disconnect(cid)
        mgr._repo.update_credentials(
            cid, credential_blob=encrypt_payload(mgr._secrets, {"token": data["token"], **access})
        )
        if row.auto_reconnect:
            await mgr.connect(cid, owner_user_id=owner)

    async def pair(
        self, owner: int, base: str, name: str, code: str, directory: str, execute: bool = False
    ) -> BridgeConnectionRow:
        self.require_computer()
        mgr = self.manager
        if mgr._at_connection_limit(owner):
            raise OctopError(ErrorCode.BRIDGE_CONNECTION_LIMIT, "connection limit")
        # Prepare the workspace first so a failed default directory never enrolls on the hub.
        access = await asyncio.get_running_loop().run_in_executor(
            None, self._access, directory, execute
        )
        created = Path(access["directory"]) if not directory.strip() else None
        try:
            url = device_url(base)
            token = secrets.token_urlsafe(32)
            try:
                async with websockets.connect(
                    url, proxy=None, open_timeout=10, max_size=2048
                ) as ws:
                    await ws.send(
                        json.dumps({"type": "pair", "code": code, "name": name, "token": token})
                    )
                    reply = json.loads(await asyncio.wait_for(ws.recv(), timeout=10))
                    cid = reply.get("connection_id") if isinstance(reply, dict) else None
                    if (
                        not isinstance(cid, str)
                        or reply.get("type") != "paired"
                        or not re.fullmatch(r"device_[0-9a-f]{24}", cid)
                        or mgr.get(cid)
                    ):
                        raise ValueError
            except (ValueError, websockets.exceptions.ConnectionClosed) as exc:
                raise OctopError(ErrorCode.BRIDGE_AUTH_FAILED, "pairing rejected") from exc
            except (OSError, websockets.exceptions.WebSocketException) as exc:
                raise OctopError(ErrorCode.BRIDGE_PEER_UNREACHABLE, "pairing failed") from exc
        except (OctopError, asyncio.CancelledError):
            if created is not None:
                with contextlib.suppress(OSError):
                    await asyncio.get_running_loop().run_in_executor(None, created.rmdir)
            raise
        mgr._repo.create(
            connection_id=cid,
            owner_user_id=owner,
            peer_base_url=base,
            peer_username=cid,
            display_name=mgr._allocate_display_name(owner_user_id=owner, preferred=name),
            credential_blob=encrypt_payload(mgr._secrets, {"token": token, **access}),
        )
        return await mgr.connect(cid, owner_user_id=owner)
