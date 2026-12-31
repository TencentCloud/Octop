"""BridgeManager — connection lifecycle, live sessions, HTTP tunnel, turn relay."""

from __future__ import annotations

import asyncio
import ipaddress
import json
import logging
from contextlib import suppress
from typing import Any, NoReturn
from urllib.parse import parse_qsl, urlencode, urljoin, urlparse, urlsplit

import httpx
import websockets

from octop.infra.bridge.crypto import decrypt_payload, encrypt_payload
from octop.infra.bridge.devices import DeviceLinks, device_url, is_device
from octop.infra.bridge.http_tunnel import decode_body_b64, execute_local_http
from octop.infra.bridge.icons import rewrite_remote_icon_url
from octop.infra.bridge.ids import (
    PROTOCOL_VERSION,
    format_bridge_agent_id,
    restore_peer_path_ids,
    rewrite_peer_agent_ids,
    rewrite_peer_stream_frame,
)
from octop.infra.bridge.peer_auth import (
    is_self_peer_url,
    login_peer,
    normalize_peer_base_url,
    peer_identity_key,
    peer_ws_url,
)
from octop.infra.bridge.peer_turn import (
    PeerBrowserRunner,
    PeerTurnRejected,
    PeerTurnRunner,
    bridge_turn_ws_payload,
)
from octop.infra.bridge.transport import (
    ADVERTISED_BRIDGE_FEATURES,
    BRIDGE_TUNNEL_CHUNKED_MAX_BODY_BYTES,
    BRIDGE_TUNNEL_MAX_BODY_BYTES,
    BRIDGE_WS_MAX_BYTES,
    FEATURE_BODY_CHUNKS,
    FEATURE_TURN_CONTROL,
    BridgeSession,
    peer_feature_set,
)
from octop.infra.db.repos.bridge_connections import BridgeConnectionRepo, BridgeConnectionRow
from octop.infra.db.repos.secrets import SecretRepo
from octop.infra.db.repos.users import UserRepo
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.utils.ulid import new_short_id

logger = logging.getLogger(__name__)


def _handshake_http_status(exc: BaseException) -> int | None:
    """HTTP status from a WebSocket client handshake rejection, if any."""
    response = getattr(exc, "response", None)
    status = getattr(response, "status_code", None)
    return status if isinstance(status, int) else None


def _close_frame(exc: BaseException) -> Any:
    return getattr(exc, "rcvd", None) or getattr(exc, "sent", None)


def _close_code(exc: BaseException) -> int | None:
    frame = _close_frame(exc)
    code = getattr(frame, "code", None)
    return code if isinstance(code, int) else None


def _close_reason(exc: BaseException) -> str:
    frame = _close_frame(exc)
    reason = getattr(frame, "reason", None)
    if isinstance(reason, bytes):
        reason = reason.decode("utf-8", errors="replace")
    return str(reason or "").strip()


_DIAL_ERROR_PREFIX = "octop:apiErrors."
# The peer will reject these the same way on every retry. Fail the dial at once
# and keep the readable error; do not spend the auto-reconnect budget on them.
_PERMANENT_DIAL_CODES = frozenset(
    {
        ErrorCode.BRIDGE_SELF_CONNECT,
        ErrorCode.BRIDGE_PEER_FORBIDDEN,
        ErrorCode.BRIDGE_PEER_CONNECTION_OWNED,
        ErrorCode.BRIDGE_CONNECTION_LIMIT,
        ErrorCode.BRIDGE_AUTH_FAILED,
    }
)


def bridge_failure_from_dial(exc: BaseException) -> OctopError:
    """Map a peer WebSocket close into a user-facing bridge error.

    The raw ``websockets`` text (``received 4003 (private use) ...``) is not
    something to show in the dashboard.
    """
    reason = _close_reason(exc).lower()
    code = _close_code(exc)
    if code == 4004 or "self connect" in reason:
        return OctopError(
            ErrorCode.BRIDGE_SELF_CONNECT,
            "cannot link this Octop instance to itself",
        )
    if code == 4003 and "permission" in reason:
        return OctopError(
            ErrorCode.BRIDGE_PEER_FORBIDDEN,
            "peer account lacks cloud collab permission",
        )
    if code == 4003 and "owned by another" in reason:
        return OctopError(
            ErrorCode.BRIDGE_PEER_CONNECTION_OWNED,
            "connection owned by another user on the peer",
        )
    if code == 4008 or "connection limit" in reason:
        return OctopError(
            ErrorCode.BRIDGE_CONNECTION_LIMIT,
            f"at most {MAX_CONNECTIONS_PER_USER} cloud collab connections",
            details={"limit": MAX_CONNECTIONS_PER_USER},
        )
    if code == 4001:
        return OctopError(ErrorCode.BRIDGE_AUTH_FAILED, "peer rejected credentials")
    return OctopError(ErrorCode.BRIDGE_PEER_UNREACHABLE, _annotate_bridge_dial_error(exc))


def dial_error_note(exc: BaseException) -> str:
    """Persist a bridge dial failure. Known cases use an ``octop:`` i18n key.

    Interpolation values (for example the connection ``limit``) ride in the
    query so the dashboard and the API toast can format the same sentence.
    """
    failure = bridge_failure_from_dial(exc)
    if failure.code is not ErrorCode.BRIDGE_PEER_UNREACHABLE:
        note = f"{_DIAL_ERROR_PREFIX}{failure.code.value}"
        if failure.details:
            note = f"{note}?{urlencode(failure.details)}"
        return note
    reason = _close_reason(exc)
    if reason:
        return reason
    return _annotate_bridge_dial_error(exc)


def error_from_dial_note(note: str | None) -> OctopError | None:
    text = (note or "").strip()
    if not text.startswith(_DIAL_ERROR_PREFIX):
        return None
    body = text[len(_DIAL_ERROR_PREFIX) :]
    name, _, query = body.partition("?")
    try:
        code = ErrorCode(name)
    except ValueError:
        return None
    details: dict[str, Any] = {}
    for key, value in parse_qsl(query, keep_blank_values=False):
        details[key] = int(value) if key == "limit" and value.isdigit() else value
    return OctopError(code, name, details=details)


def _should_refresh_peer_token(exc: BaseException) -> bool:
    """True when the peer refused the socket before hello — usually a bad token.

    Uvicorn turns ``websocket.close()`` before ``accept()`` into HTTP 403 with
    an empty body. That is not evidence the ``/api/bridge/ws`` route is missing.
    """
    if _handshake_http_status(exc) in {401, 403}:
        return True
    return _close_code(exc) == 4001


def _annotate_bridge_dial_error(exc: BaseException) -> str:
    detail = str(exc)
    status = _handshake_http_status(exc)
    if status == 404:
        return f"{detail}; peer may not support Bridge yet (needs Octop with /api/bridge/ws)"
    if status == 403:
        return (
            f"{detail}; the peer refused the WebSocket handshake. "
            "That is a rejected token or a proxy, not a missing /api/bridge/ws route."
        )
    return detail


# Auto-reconnect: backoff after unexpected disconnect; disable after this many failures.
_AUTO_RECONNECT_MAX_FAILURES = 5
_AUTO_RECONNECT_BACKOFF_SEC = (2.0, 4.0, 8.0, 16.0, 30.0)
MAX_CONNECTIONS_PER_USER = 10
# Outbound supervisor is already redialing — wait this long before failing the request.
_RECONNECT_GRACE_SEC = 5.0


def _is_inbound(row: BridgeConnectionRow) -> bool:
    """Peer-dialed reverse rows store no password and cannot redial."""
    return not bool(row.credential_blob)


# Re-export for existing unit tests.
_bridge_turn_ws_payload = bridge_turn_ws_payload


def _host_label(raw: str) -> str:
    """Return a host suitable as a peer label, or empty for loopback / blank."""
    text = (raw or "").strip().strip("[]")
    if not text or text.lower() == "unknown":
        return ""
    if text.count(":") == 1 and "." in text:
        text = text.split(":", 1)[0].strip()
    try:
        addr = ipaddress.ip_address(text)
    except ValueError:
        if text.lower() == "localhost":
            return ""
        return text[:64]
    if addr.is_loopback or addr.is_unspecified:
        return ""
    return str(addr)


def _advertise_host_label(url: str) -> str:
    raw = (url or "").strip()
    if not raw:
        return ""
    try:
        host = urlparse(raw).hostname or ""
    except ValueError:
        return ""
    return _host_label(host)


def observe_ws_client_host(websocket: Any) -> str:
    """Peer address of an inbound Bridge socket.

    Trusts ``X-Forwarded-For`` only when the direct peer is loopback (a local
    reverse proxy). The right-most hop is the one that proxy actually saw.
    """
    client = getattr(websocket, "client", None)
    host = ""
    if client is not None:
        raw_host = getattr(client, "host", None)
        if isinstance(raw_host, str) and raw_host.strip():
            host = raw_host.strip()
        elif isinstance(client, (tuple, list)) and client:
            host = str(client[0]).strip()
    headers = getattr(websocket, "headers", None)
    forwarded = ""
    if headers is not None:
        raw_fwd = headers.get("x-forwarded-for") or headers.get("X-Forwarded-For")
        if isinstance(raw_fwd, str) and raw_fwd.strip():
            hops = [part.strip() for part in raw_fwd.split(",") if part.strip()]
            forwarded = hops[-1] if hops else ""
    try:
        direct = ipaddress.ip_address(host) if host else None
    except ValueError:
        direct = None
    if direct is not None and direct.is_loopback and forwarded:
        return _host_label(forwarded) or _host_label(host)
    return _host_label(host)


def _looks_like_ip_label(name: str) -> bool:
    """True when ``name`` is a bare IPv4/IPv6 string (legacy inbound defaults)."""
    text = (name or "").strip()
    if not text:
        return False
    # Zone id (fe80::1%eth0) — compare the address part only.
    host = text.split("%", 1)[0].strip("[]")
    try:
        ipaddress.ip_address(host)
    except ValueError:
        return False
    return True


def inbound_default_display_name(
    *,
    connection_id: str,
    client_host: str = "",
    advertise_base_url: str = "",
    peer_username: str = "",
    existing_name: str | None = None,
    locale: str = "zh",
) -> str:
    """Local label for a reverse row.

    Owner renames stick. Legacy auto names that were just an IP are refreshed
    to ``{peer_username} 的 Octop`` on the next hello so reconnects clean up
    ugly defaults without clobbering intentional edits.
    """
    from octop.i18n import tr

    existing = (existing_name or "").strip()
    auto_hosts = {
        value
        for value in (
            _host_label(client_host),
            _advertise_host_label(advertise_base_url),
            connection_id,
            "Remote",
        )
        if value
    }
    if existing and existing not in auto_hosts and not _looks_like_ip_label(existing):
        return existing[:64]
    username = (peer_username or "").strip()
    if username:
        return tr("bridge.inbound_display_name", locale, name=username)[:64]
    for candidate in (
        _host_label(client_host),
        _advertise_host_label(advertise_base_url),
        connection_id,
    ):
        if candidate:
            return candidate[:64]
    return "Remote"


def inbound_default_notes(
    *,
    existing_notes: str | None = None,
    locale: str = "zh",
) -> str:
    """Description shown on inbound cards (same slot as outbound notes).

    Owner-edited notes stick; empty / missing notes get the localized default
    so reverse cards match outbound layout without a separate hint block.
    """
    from octop.i18n import tr

    existing = (existing_notes or "").strip()
    if existing:
        return existing[:500]
    return tr("bridge.inbound_default_notes", locale)[:500]


def _absolute_peer_url(base_url: str, maybe_path: str | None) -> str | None:
    raw = (maybe_path or "").strip()
    if not raw:
        return None
    if raw.startswith("http://") or raw.startswith("https://"):
        return raw
    root = base_url.rstrip("/") + "/"
    return urljoin(root, raw.lstrip("/"))


def _probe_agent_summary(
    item: dict[str, Any],
    *,
    peer_base_url: str,
    connection_id: str | None = None,
) -> dict[str, Any]:
    remote_id = str(item.get("agent_id") or item.get("id") or "").strip()
    raw_icon = str(item.get("icon_url") or "").strip()
    if not raw_icon:
        legacy = str(item.get("icon") or "").strip()
        if legacy.startswith("/") or legacy.startswith("http://") or legacy.startswith("https://"):
            raw_icon = legacy
    bridge_id = (
        format_bridge_agent_id(connection_id, remote_id) if connection_id and remote_id else None
    )
    _ = peer_base_url  # probe never returns peer-absolute URLs (browser cannot auth to them)
    icon_name = item.get("icon_name")
    color = item.get("color")
    return {
        "agent_id": remote_id,
        "name": str(item.get("name") or remote_id or "").strip() or remote_id,
        "description": str(item.get("description") or "").strip() or None,
        "icon_url": rewrite_remote_icon_url(
            raw_icon or None,
            remote_agent_id=remote_id,
            bridge_agent_id=bridge_id,
        ),
        "icon_name": str(icon_name).strip() or None if isinstance(icon_name, str) else None,
        "color": str(color).strip() or None if isinstance(color, str) else None,
        "state": item.get("state"),
        "kind": item.get("kind") or "expert",
    }


class BridgeManager:
    def __init__(
        self,
        *,
        bridge_repo: BridgeConnectionRepo,
        secret_repo: SecretRepo,
        user_repo: UserRepo,
        advertise_base_url: str,
        token_signer: Any | None = None,
    ) -> None:
        self._repo = bridge_repo
        self.devices = DeviceLinks(self)
        self._secrets = secret_repo
        self._users = user_repo
        self._advertise_base_url = advertise_base_url.rstrip("/")
        self._token_signer = token_signer
        self._sessions: dict[str, BridgeSession] = {}
        self._client_tasks: dict[str, asyncio.Task[None]] = {}
        self._turn_waiters: dict[str, asyncio.Queue[dict[str, Any]]] = {}
        self._listen_stops: dict[str, asyncio.Event] = {}
        self._browser_waiters: dict[str, asyncio.Queue[dict[str, Any]]] = {}
        self._browser_peer_clients: dict[str, asyncio.Queue[dict[str, Any] | None]] = {}
        self._asgi_app: Any | None = None
        self._peer_turn_runner: PeerTurnRunner | None = None
        self._peer_browser_runner: PeerBrowserRunner | None = None
        self._lock = asyncio.Lock()
        # Manual disconnect / intentional stop — do not auto-reconnect until connect().
        self._user_stopped: set[str] = set()
        self._reconnect_failures: dict[str, int] = {}

    def bind_asgi_app(
        self,
        app: Any,
        *,
        peer_turn_runner: PeerTurnRunner | None = None,
        peer_browser_runner: PeerBrowserRunner | None = None,
    ) -> None:
        """Attach the local ASGI app and optional HTTP-layer peer runners.

        ``peer_turn_runner`` / ``peer_browser_runner`` are provided by
        ``api.app`` so this module never imports ``octop.api``.
        """
        self._asgi_app = app
        self._peer_turn_runner = peer_turn_runner
        self._peer_browser_runner = peer_browser_runner

    def set_token_signer(self, signer: Any) -> None:
        self._token_signer = signer

    def set_advertise_base_url(self, url: str) -> None:
        self._advertise_base_url = url.rstrip("/")

    # -- persistence helpers -------------------------------------------------

    def list_connections(self, owner_user_id: int) -> list[BridgeConnectionRow]:
        """Owned connections only (management / limits)."""
        return self._repo.list_for_owner(owner_user_id)

    def list_visible_connections(self, user_id: int) -> list[BridgeConnectionRow]:
        """Owned plus shared links the user may use."""
        return self._repo.list_visible(user_id)

    def get(self, connection_id: str) -> BridgeConnectionRow | None:
        return self._repo.get(connection_id)

    def get_owned(self, connection_id: str, owner_user_id: int) -> BridgeConnectionRow:
        row = self._repo.get_for_owner(connection_id, owner_user_id)
        if row is None:
            raise OctopError(ErrorCode.BRIDGE_NOT_FOUND, "bridge connection not found")
        return row

    def get_usable(self, connection_id: str, user_id: int) -> BridgeConnectionRow:
        """Owner, or a user the link was shared with.

        Management (connect, edit, delete) stays on ``get_owned``. Chat and
        read tunnels use this so a shared recipient is not told the link is
        missing.
        """
        row = self._repo.get_visible(connection_id, user_id)
        if row is None or is_device(connection_id):
            raise OctopError(ErrorCode.BRIDGE_NOT_FOUND, "bridge connection not found")
        return row

    def _find_peer_link(
        self,
        owner_user_id: int,
        peer_base_url: str,
        peer_username: str,
        *,
        exclude_connection_id: str | None = None,
    ) -> BridgeConnectionRow | None:
        want = peer_identity_key(peer_base_url, peer_username)
        for row in self._repo.list_for_owner(owner_user_id):
            if exclude_connection_id and row.connection_id == exclude_connection_id:
                continue
            try:
                if peer_identity_key(row.peer_base_url, row.peer_username) == want:
                    return row
            except OctopError:
                continue
        return None

    def _validate_peer_endpoint(
        self,
        owner_user_id: int,
        peer_base_url: str,
        peer_username: str,
        *,
        exclude_connection_id: str | None = None,
    ) -> None:
        if is_self_peer_url(peer_base_url, self._advertise_base_url):
            raise OctopError(
                ErrorCode.BRIDGE_SELF_CONNECT,
                "cannot link this Octop instance to itself",
            )
        other = self._find_peer_link(
            owner_user_id,
            peer_base_url,
            peer_username,
            exclude_connection_id=exclude_connection_id,
        )
        if other is not None:
            raise OctopError(
                ErrorCode.BRIDGE_PEER_ALREADY_LINKED,
                f"already linked as {other.display_name!r}",
                details={"name": other.display_name, "connection_id": other.connection_id},
            )

    def _at_connection_limit(self, owner_user_id: int) -> bool:
        return len(self._repo.list_for_owner(owner_user_id)) >= MAX_CONNECTIONS_PER_USER

    def _allocate_display_name(
        self,
        *,
        owner_user_id: int,
        preferred: str,
        exclude_connection_id: str | None = None,
    ) -> str:
        base = preferred.strip() or "Remote"
        candidate = base
        n = 2
        while True:
            other = self._repo.find_by_display_name(owner_user_id, candidate)
            if other is None or other.connection_id == exclude_connection_id:
                return candidate
            candidate = f"{base} ({n})"
            n += 1

    def connection_public(self, row: BridgeConnectionRow) -> dict[str, Any]:
        live = self._sessions.get(row.connection_id)
        status = row.status
        if live is not None and not live.closed:
            status = "connected"
        elif status == "connected":
            status = "disconnected"
        return {
            "connection_id": row.connection_id,
            "peer_base_url": row.peer_base_url,
            "peer_username": row.peer_username,
            "display_name": row.display_name,
            "notes": row.notes,
            "icon_name": row.icon_name,
            "icon_url": str(getattr(row, "icon_url", "") or "").strip(),
            "shared": bool(getattr(row, "shared", False)),
            "status": status,
            "last_error": row.last_error,
            "last_seen_at": row.last_seen_at,
            "auto_reconnect": bool(row.auto_reconnect),
            "created_at": row.created_at,
            "updated_at": row.updated_at,
            "has_password": bool(row.credential_blob),
            "inbound": _is_inbound(row),
            "peer_client_host": row.peer_client_host,
        }

    async def probe_peer(
        self,
        *,
        peer_base_url: str,
        peer_username: str,
        password: str,
        connection_id: str | None = None,
    ) -> dict[str, Any]:
        """Login to peer over HTTP and list experts (no connection row / WS)."""
        base = normalize_peer_base_url(peer_base_url)
        username = peer_username.strip()
        if not username or not password:
            raise OctopError(ErrorCode.BRIDGE_AUTH_FAILED, "username and password required")
        login = await login_peer(base_url=base, username=username, password=password)
        token = str(login["access_token"])
        raw_user = login.get("user")
        user_info: dict[str, Any] = raw_user if isinstance(raw_user, dict) else {}
        try:
            async with httpx.AsyncClient(timeout=30.0, follow_redirects=True) as client:
                resp = await client.get(
                    urljoin(base + "/", "api/agents"),
                    params={"scope": "mine"},
                    headers={"Authorization": f"Bearer {token}"},
                )
        except httpx.HTTPError as exc:
            raise OctopError(
                ErrorCode.BRIDGE_PEER_UNREACHABLE,
                f"peer agents probe failed: {exc}",
            ) from exc
        if resp.status_code >= 400:
            raise OctopError(
                ErrorCode.BRIDGE_AUTH_FAILED,
                f"peer agents HTTP {resp.status_code}: {resp.text[:200]}",
            )
        try:
            data = resp.json()
        except ValueError as exc:
            raise OctopError(
                ErrorCode.BRIDGE_TUNNEL_FAILED,
                "peer agents returned non-JSON",
            ) from exc
        if not isinstance(data, list):
            raise OctopError(ErrorCode.BRIDGE_TUNNEL_FAILED, "peer agents payload invalid")
        agents = [
            _probe_agent_summary(item, peer_base_url=base, connection_id=connection_id)
            for item in data
            if isinstance(item, dict) and str(item.get("agent_id") or item.get("id") or "").strip()
        ]
        return {
            "peer_base_url": base,
            "peer_username": username,
            "peer_display_name": (
                str(user_info.get("display_name") or "").strip()
                or str(user_info.get("username") or username).strip()
            ),
            "agent_count": len(agents),
            "agents": agents,
        }

    def _stored_peer_password(self, row: BridgeConnectionRow) -> str:
        if not row.credential_blob:
            raise OctopError(ErrorCode.BRIDGE_AUTH_FAILED, "password required")
        secret = str(decrypt_payload(self._secrets, row.credential_blob).get("password") or "")
        if not secret:
            raise OctopError(ErrorCode.BRIDGE_AUTH_FAILED, "password required")
        return secret

    async def probe_owned_connection(
        self,
        connection_id: str,
        *,
        owner_user_id: int,
        peer_base_url: str,
        peer_username: str,
        password: str | None = None,
    ) -> dict[str, Any]:
        """Probe using the form endpoint; empty password reuses the stored secret."""
        row = self.get_owned(connection_id, owner_user_id)
        if _is_inbound(row):
            raise OctopError(
                ErrorCode.BRIDGE_INBOUND_PASSIVE,
                "inbound bridge cannot probe peer",
            )
        secret = (password or "").strip() or self._stored_peer_password(row)
        return await self.probe_peer(
            peer_base_url=peer_base_url,
            peer_username=peer_username,
            password=secret,
            connection_id=connection_id,
        )

    # -- create / delete / connect -------------------------------------------

    async def create_connection(
        self,
        *,
        owner_user_id: int,
        peer_base_url: str,
        peer_username: str,
        password: str,
        display_name: str,
        notes: str | None = None,
        icon_name: str | None = None,
        shared: bool = False,
        connect: bool = True,
    ) -> BridgeConnectionRow:
        """Create a bridge link.

        With ``connect=True`` (Dashboard default), the row is only kept when the
        peer login **and** Bridge WS handshake both succeed. A failed dial rolls
        back the insert so a retry can reuse the same display name.
        """
        base = normalize_peer_base_url(peer_base_url)
        username = peer_username.strip()
        name = display_name.strip()
        note = (notes or "").strip() or None
        icon = (icon_name or "").strip() or None
        if not username or not password:
            raise OctopError(ErrorCode.BRIDGE_AUTH_FAILED, "username and password required")
        self._validate_peer_endpoint(owner_user_id, base, username)
        if self._at_connection_limit(owner_user_id):
            raise OctopError(
                ErrorCode.BRIDGE_CONNECTION_LIMIT,
                f"at most {MAX_CONNECTIONS_PER_USER} cloud collab connections",
                details={"limit": MAX_CONNECTIONS_PER_USER},
            )
        if not name:
            raise OctopError(
                ErrorCode.FORBIDDEN,
                "display_name required",
                status=400,
                details={"field": "display_name"},
            )
        if self._repo.find_by_display_name(owner_user_id, name) is not None:
            raise OctopError(
                ErrorCode.BRIDGE_DISPLAY_NAME_TAKEN,
                f"display name {name!r} already in use",
                details={"name": name},
            )

        # Login first — no DB row yet on auth / unreachable peer.
        login = await login_peer(base_url=base, username=username, password=password)
        token = str(login["access_token"])
        expires_in = int(login.get("expires_in") or 0)
        from octop.infra.db.repos._base import now_ts

        expires_at = now_ts() + expires_in if expires_in > 0 else None
        connection_id = self._allocate_connection_id()
        cred_blob = encrypt_payload(self._secrets, {"password": password})
        token_blob = encrypt_payload(self._secrets, {"access_token": token})
        row = self._repo.create(
            connection_id=connection_id,
            owner_user_id=owner_user_id,
            peer_base_url=base,
            peer_username=username,
            display_name=name,
            notes=note,
            icon_name=icon,
            shared=bool(shared),
            credential_blob=cred_blob,
            access_token_blob=token_blob,
            token_expires_at=expires_at,
            status="connecting" if connect else "disconnected",
        )
        if not connect:
            return self._repo.get(connection_id) or row
        try:
            return await self.connect(connection_id, owner_user_id=owner_user_id)
        except Exception:
            # Roll back so a failed "Save & connect" does not occupy display_name
            # or leave a dead card in the list.
            with suppress(Exception):
                await self.disconnect(connection_id)
            self._repo.delete(connection_id)
            raise

    def _allocate_connection_id(self) -> str:
        for _ in range(16):
            cid = new_short_id()
            if self._repo.get(cid) is None:
                return cid
        raise RuntimeError("failed to allocate unique bridge connection_id")

    async def delete_connection(self, connection_id: str, *, owner_user_id: int) -> None:
        self.get_owned(connection_id, owner_user_id)
        sess = self._sessions.get(connection_id)
        if sess is not None and not sess.closed:
            with suppress(Exception):
                await sess.send_json({"type": "close", "reason": "deleted"})
                await asyncio.sleep(0.1)
        await self.disconnect(connection_id)
        self._repo.delete(connection_id)

    def set_shared(
        self, connection_id: str, *, owner_user_id: int, shared: bool
    ) -> BridgeConnectionRow:
        self.get_owned(connection_id, owner_user_id)
        if shared and is_device(connection_id):
            raise OctopError(ErrorCode.FORBIDDEN, "device links are private")
        updated = self._repo.set_shared(connection_id, shared)
        if updated is None:
            raise OctopError(ErrorCode.BRIDGE_NOT_FOUND, "bridge connection not found")
        return updated

    def set_icon_url(
        self, connection_id: str, *, owner_user_id: int, icon_url: str | None
    ) -> BridgeConnectionRow:
        self.get_owned(connection_id, owner_user_id)
        updated = self._repo.set_icon_url(connection_id, icon_url)
        if updated is None:
            raise OctopError(ErrorCode.BRIDGE_NOT_FOUND, "bridge connection not found")
        return updated

    async def connect(self, connection_id: str, *, owner_user_id: int) -> BridgeConnectionRow:
        row = self.get_owned(connection_id, owner_user_id)
        if is_device(connection_id):
            self.devices.require_computer()
        if _is_inbound(row):
            raise OctopError(
                ErrorCode.BRIDGE_INBOUND_PASSIVE,
                "inbound bridge cannot dial out",
            )
        self._user_stopped.discard(connection_id)
        async with self._lock:
            existing = self._sessions.get(connection_id)
            if existing is not None and not existing.closed:
                return row
            task = self._client_tasks.get(connection_id)
            if task is not None and not task.done():
                # Supervisor already running (reconnect wait) — wait for live session.
                pass
            else:
                self._repo.update_status(connection_id, status="connecting", last_error=None)
                self._reconnect_failures[connection_id] = 0
                task = asyncio.create_task(
                    self._outbound_supervisor(connection_id),
                    name=f"bridge-out-{connection_id}",
                )
                self._client_tasks[connection_id] = task
        assert task is not None
        # Wait briefly for hello_ack / live session
        for _ in range(50):
            sess = self._sessions.get(connection_id)
            if sess is not None and not sess.closed:
                self._repo.update_status(
                    connection_id, status="connected", last_error=None, touch_seen=True
                )
                self._reconnect_failures[connection_id] = 0
                return self._repo.get(connection_id) or row
            if task.done():
                self._raise_dial_failure(connection_id)
            await asyncio.sleep(0.1)
        self._raise_dial_failure(connection_id, fallback="bridge connect timeout")

    def _raise_dial_failure(
        self, connection_id: str, *, fallback: str = "bridge connect failed"
    ) -> NoReturn:
        latest = self._repo.get(connection_id)
        note = latest.last_error if latest is not None else None
        known = error_from_dial_note(note)
        if known is not None:
            if latest is not None and latest.status != "error":
                self._repo.update_status(
                    connection_id, status="error", last_error=(note or "")[:500]
                )
            raise known
        detail = (note or fallback)[:500]
        if latest is not None and latest.status != "error":
            self._repo.update_status(connection_id, status="error", last_error=detail)
        raise OctopError(ErrorCode.BRIDGE_PEER_UNREACHABLE, detail)

    async def disconnect(self, connection_id: str) -> None:
        self._user_stopped.add(connection_id)
        task = self._client_tasks.pop(connection_id, None)
        if task is not None:
            task.cancel()
            with suppress(asyncio.CancelledError, Exception):
                await task
        sess = self._sessions.pop(connection_id, None)
        if sess is not None:
            await sess.close()
        if self._repo.get(connection_id) is not None:
            self._repo.update_status(connection_id, status="disconnected", last_error=None)

    async def set_auto_reconnect(
        self, connection_id: str, *, owner_user_id: int, enabled: bool
    ) -> BridgeConnectionRow:
        row = self.get_owned(connection_id, owner_user_id)
        if enabled and _is_inbound(row):
            raise OctopError(
                ErrorCode.BRIDGE_INBOUND_PASSIVE,
                "inbound bridge cannot auto-reconnect",
            )
        self._repo.set_auto_reconnect(connection_id, enabled)
        if enabled:
            self._user_stopped.discard(connection_id)
            self._reconnect_failures[connection_id] = 0
            live = self._sessions.get(connection_id)
            if live is None or live.closed:
                return await self.connect(connection_id, owner_user_id=owner_user_id)
        return self._repo.get(connection_id) or row

    async def update_connection_meta(
        self,
        connection_id: str,
        *,
        owner_user_id: int,
        display_name: str | None = None,
        notes: str | None = None,
        update_notes: bool = False,
        icon_name: str | None = None,
        update_icon: bool = False,
        peer_base_url: str | None = None,
        peer_username: str | None = None,
        password: str | None = None,
    ) -> BridgeConnectionRow:
        """Update display / notes / icon and optionally remote endpoint credentials.

        When URL, username, or password changes, re-login against the peer and
        bounce the live Bridge session if it was connected.
        """
        row = self.get_owned(connection_id, owner_user_id)
        if _is_inbound(row) or is_device(connection_id):
            url_touch = peer_base_url is not None and peer_base_url.strip().rstrip(
                "/"
            ) != row.peer_base_url.rstrip("/")
            user_touch = peer_username is not None and peer_username.strip() != row.peer_username
            pwd_touch = bool((password or "").strip())
            if url_touch or user_touch or pwd_touch:
                raise OctopError(
                    ErrorCode.BRIDGE_INBOUND_PASSIVE,
                    "inbound bridge cannot change peer credentials",
                )
            peer_base_url = None
            peer_username = None
            password = None
        name = row.display_name
        if display_name is not None:
            name = display_name.strip()
            if not name:
                raise OctopError(
                    ErrorCode.FORBIDDEN,
                    "display_name required",
                    status=400,
                    details={"field": "display_name"},
                )
            other = self._repo.find_by_display_name(owner_user_id, name)
            if other is not None and other.connection_id != connection_id:
                raise OctopError(
                    ErrorCode.BRIDGE_DISPLAY_NAME_TAKEN,
                    f"display name {name!r} already in use",
                    details={"name": name},
                )
        note = row.notes
        if update_notes:
            note = (notes or "").strip() or None
        icon = row.icon_name
        if update_icon:
            icon = (icon_name or "").strip() or None

        next_user = peer_username.strip() if peer_username is not None else row.peer_username
        if not next_user:
            raise OctopError(ErrorCode.BRIDGE_AUTH_FAILED, "username required")

        pwd_raw = (password or "").strip()
        url_changed = False
        next_base = row.peer_base_url
        if peer_base_url is not None:
            stripped = peer_base_url.strip().rstrip("/")
            stored = row.peer_base_url.rstrip("/")
            if stripped != stored:
                url_changed = True

        user_changed = next_user != row.peer_username
        password_changed = bool(pwd_raw)
        need_reauth = url_changed or user_changed or password_changed

        if not need_reauth:
            updated = self._repo.update_settings(
                connection_id,
                display_name=name,
                notes=note,
                icon_name=icon,
            )
            if updated is None:
                raise OctopError(ErrorCode.BRIDGE_NOT_FOUND, "bridge connection not found")
            return updated

        if password_changed:
            secret = pwd_raw
        else:
            if not row.credential_blob:
                raise OctopError(ErrorCode.BRIDGE_AUTH_FAILED, "password required")
            secret = str(decrypt_payload(self._secrets, row.credential_blob).get("password") or "")
            if not secret:
                raise OctopError(ErrorCode.BRIDGE_AUTH_FAILED, "password required")

        if url_changed:
            assert peer_base_url is not None
            next_base = normalize_peer_base_url(peer_base_url)

        if url_changed or user_changed:
            self._validate_peer_endpoint(
                owner_user_id,
                next_base,
                next_user,
                exclude_connection_id=connection_id,
            )

        login = await login_peer(base_url=next_base, username=next_user, password=secret)
        token = str(login["access_token"])
        expires_in = int(login.get("expires_in") or 0)
        from octop.infra.db.repos._base import now_ts

        expires_at = now_ts() + expires_in if expires_in > 0 else None
        live = self._sessions.get(connection_id)
        was_live = live is not None and not live.closed

        updated = self._repo.update_settings(
            connection_id,
            display_name=name,
            notes=note,
            icon_name=icon,
            peer_base_url=next_base,
            peer_username=next_user,
            credential_blob=encrypt_payload(self._secrets, {"password": secret}),
            access_token_blob=encrypt_payload(self._secrets, {"access_token": token}),
            token_expires_at=expires_at,
            update_credentials=True,
        )
        if updated is None:
            raise OctopError(ErrorCode.BRIDGE_NOT_FOUND, "bridge connection not found")

        await self.disconnect(connection_id)
        self._user_stopped.discard(connection_id)
        if was_live or updated.auto_reconnect:
            try:
                return await self.connect(connection_id, owner_user_id=owner_user_id)
            except OctopError:
                return self._repo.get(connection_id) or updated
        return self._repo.get(connection_id) or updated

    async def resume_auto_connections(self) -> None:
        """Boot-time: dial every connection with auto_reconnect enabled."""
        for row in self._repo.list_auto_reconnect():
            if _is_inbound(row):
                continue
            if row.connection_id in self._user_stopped:
                continue
            live = self._sessions.get(row.connection_id)
            if live is not None and not live.closed:
                continue
            try:
                await self.connect(row.connection_id, owner_user_id=row.owner_user_id)
            except Exception as exc:
                logger.warning(
                    "bridge auto-resume failed connection=%s: %s",
                    row.connection_id,
                    exc,
                )

    async def _outbound_supervisor(self, connection_id: str) -> None:
        """Keep an outbound Bridge WS alive while auto_reconnect is on."""
        retried_auth = False
        while True:
            if connection_id in self._user_stopped:
                return
            row = self._repo.get(connection_id)
            if row is None:
                return
            try:
                token = (
                    self.devices.credentials(row)["token"]
                    if is_device(connection_id)
                    else await self._ensure_peer_token(row, force_refresh=retried_auth)
                )
                self._repo.update_status(connection_id, status="connecting", last_error=None)
                await self._run_outbound_client(connection_id, row.peer_base_url, token)
                retried_auth = False
                # Clean close (peer hung up) — reset failure streak.
                self._reconnect_failures[connection_id] = 0
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                if not retried_auth and _should_refresh_peer_token(exc):
                    retried_auth = True
                    logger.info(
                        "bridge handshake rejected connection=%s; refreshing peer token",
                        connection_id,
                    )
                    continue
                retried_auth = False
                detail = dial_error_note(exc)
                if bridge_failure_from_dial(exc).code in _PERMANENT_DIAL_CODES:
                    if self._repo.get(connection_id) is not None:
                        self._repo.update_status(
                            connection_id, status="error", last_error=detail[:500]
                        )
                    # Leave auto-reconnect enabled, but stop this supervisor so a
                    # rejected login does not wait out the backoff or overwrite
                    # the readable error with the English disable line.
                    self._user_stopped.add(connection_id)
                    return
                failures = self._reconnect_failures.get(connection_id, 0) + 1
                self._reconnect_failures[connection_id] = failures
                if self._repo.get(connection_id) is not None:
                    self._repo.update_status(
                        connection_id, status="disconnected", last_error=detail[:500]
                    )
                row = self._repo.get(connection_id)
                if row is None or connection_id in self._user_stopped:
                    return
                if not row.auto_reconnect:
                    return
                if failures >= _AUTO_RECONNECT_MAX_FAILURES:
                    msg = (
                        f"Auto-reconnect disabled after {failures} failed attempts. "
                        f"Last error: {detail[:300]}"
                    )
                    self._repo.set_auto_reconnect(connection_id, False)
                    self._repo.update_status(connection_id, status="error", last_error=msg[:500])
                    self._user_stopped.add(connection_id)
                    logger.warning(
                        "bridge auto-reconnect disabled connection=%s after %s failures",
                        connection_id,
                        failures,
                    )
                    return
                delay = _AUTO_RECONNECT_BACKOFF_SEC[
                    min(failures - 1, len(_AUTO_RECONNECT_BACKOFF_SEC) - 1)
                ]
                logger.info(
                    "bridge reconnecting connection=%s in %.0fs (attempt %s)",
                    connection_id,
                    delay,
                    failures,
                )
                try:
                    await asyncio.sleep(delay)
                except asyncio.CancelledError:
                    raise
                continue

            # Session ended without exception — reconnect if still enabled.
            if connection_id in self._user_stopped:
                return
            row = self._repo.get(connection_id)
            if row is None or not row.auto_reconnect:
                if self._repo.get(connection_id) is not None:
                    self._repo.update_status(connection_id, status="disconnected")
                return
            delay = _AUTO_RECONNECT_BACKOFF_SEC[0]
            logger.info(
                "bridge session ended; reconnecting connection=%s in %.0fs",
                connection_id,
                delay,
            )
            try:
                await asyncio.sleep(delay)
            except asyncio.CancelledError:
                raise

    async def _ensure_peer_token(
        self, row: BridgeConnectionRow, *, force_refresh: bool = False
    ) -> str:
        from octop.infra.db.repos._base import now_ts

        if row.access_token_blob and not force_refresh:
            data = decrypt_payload(self._secrets, row.access_token_blob)
            token = str(data.get("access_token") or "").strip()
            exp = row.token_expires_at
            if token and (exp is None or exp > now_ts() + 60):
                return token
        if not row.credential_blob:
            raise OctopError(ErrorCode.BRIDGE_AUTH_FAILED, "no peer credentials stored")
        creds = decrypt_payload(self._secrets, row.credential_blob)
        password = str(creds.get("password") or "")
        login = await login_peer(
            base_url=row.peer_base_url,
            username=row.peer_username,
            password=password,
        )
        token = str(login["access_token"])
        expires_in = int(login.get("expires_in") or 0)
        expires_at = now_ts() + expires_in if expires_in > 0 else None
        self._repo.update_credentials(
            row.connection_id,
            access_token_blob=encrypt_payload(self._secrets, {"access_token": token}),
            token_expires_at=expires_at,
        )
        return token

    async def _run_outbound_client(
        self, connection_id: str, peer_base_url: str, token: str
    ) -> None:
        device = is_device(connection_id)
        grant = None
        url = device_url(peer_base_url) if device else peer_ws_url(peer_base_url, token=token)
        session: BridgeSession | None = None
        try:
            # websockets 15 uses the system proxy by default. A proxy that
            # allows HTTP login often answers the upgrade with an empty 403.
            # Dial the peer URL directly. The bearer header survives proxies
            # that strip the query string; peers that only read ``token``
            # still see the query.
            #
            # Library keepalive is off. A 20s protocol ping_timeout closes the
            # socket when a busy peer (demo.octop.chat) is late to pong, and
            # the supervisor immediately redials, so the link flaps. NAT / L7
            # idle timers are reset by BridgeSession application pings instead.
            async with websockets.connect(
                url,
                open_timeout=20,
                max_size=BRIDGE_WS_MAX_BYTES,
                ping_interval=None,
                ping_timeout=None,
                proxy=None,
                additional_headers=None if device else {"Authorization": f"Bearer {token}"},
            ) as ws:
                owner = self._repo.get(connection_id)
                local_user = self._users.get(owner.owner_user_id) if owner is not None else None
                hello = {
                    "type": "hello",
                    "protocol_version": PROTOCOL_VERSION,
                    "connection_id": connection_id,
                    "role": "initiator",
                    "advertise_base_url": self._advertise_base_url or "http://127.0.0.1",
                    "advertise_username": (local_user.username if local_user is not None else ""),
                    "display_name": owner.display_name if owner else None,
                    "features": list(ADVERTISED_BRIDGE_FEATURES),
                }
                if device:
                    grant = await self.devices.open_workspace(connection_id)
                    hello = {
                        "type": "hello",
                        "connection_id": connection_id,
                        "token": token,
                        "workspace": True,
                        "execute": grant.execute,
                    }
                await ws.send(json.dumps(hello, ensure_ascii=False))

                # Wait for hello_ack before advertising the session as connected.
                while True:
                    raw_ack = await asyncio.wait_for(ws.recv(), timeout=20.0)
                    text_ack = (
                        raw_ack
                        if isinstance(raw_ack, str)
                        else raw_ack.decode("utf-8", errors="replace")
                    )
                    try:
                        ack = json.loads(text_ack)
                    except json.JSONDecodeError:
                        continue
                    if not isinstance(ack, dict):
                        continue
                    if str(ack.get("type") or "") != "hello_ack":
                        continue
                    if device and ack.get("workspace") is not True:
                        raise OctopError(
                            ErrorCode.BRIDGE_PEER_UNREACHABLE, "workspace protocol required"
                        )
                    ack_id = str(ack.get("connection_id") or "").strip()
                    if ack_id and ack_id != connection_id:
                        raise OctopError(
                            ErrorCode.BRIDGE_PEER_UNREACHABLE,
                            "peer rebound this link onto another connection",
                        )
                    peer_version = int(ack.get("protocol_version") or 0)
                    if peer_version != PROTOCOL_VERSION:
                        raise OctopError(
                            ErrorCode.BRIDGE_PEER_UNREACHABLE,
                            f"bridge protocol mismatch: peer={peer_version} local={PROTOCOL_VERSION}",
                        )
                    break

                async def close_transport() -> None:
                    with suppress(Exception):
                        await ws.close()

                session = BridgeSession(
                    connection_id=connection_id,
                    send_text=ws.send,
                    peer_features=peer_feature_set(ack),
                    on_tunnel_request=None
                    if device
                    else lambda p: self._handle_inbound_tunnel(connection_id, p),
                    on_turn_frame=None
                    if device
                    else lambda p: self._handle_inbound_turn(connection_id, p),
                    on_browser_frame=None
                    if device
                    else lambda p: self._handle_inbound_browser(connection_id, p),
                    on_workspace_call=lambda p: self._handle_workspace_call(
                        connection_id, p, device_token=grant.token if grant else None
                    ),
                    close_transport=close_transport,
                )
                await self._register_session(connection_id, session)
                session.start_heartbeat()
                if self._repo.get(connection_id) is not None:
                    self._repo.update_status(
                        connection_id, status="connected", last_error=None, touch_seen=True
                    )
                    self._reconnect_failures[connection_id] = 0
                async for raw in ws:
                    text = raw if isinstance(raw, str) else raw.decode("utf-8", errors="replace")
                    await session.handle_message(text)
                    if device and session.close_reason == "deleted":
                        self._repo.delete(connection_id)
                        return
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            logger.warning("bridge outbound closed connection=%s: %s", connection_id, exc)
            raise
        finally:
            if grant is not None:
                from octop.infra.bridge.local_workspace import release_workspace

                release_workspace(grant)
            if session is not None:
                await self._unregister_session(connection_id, expected=session)

    # -- inbound WS (peer dials us) ------------------------------------------

    async def accept_inbound(
        self,
        *,
        websocket: Any,
        user: Any,
    ) -> None:
        """Handle an inbound ``/api/bridge/ws`` after JWT auth + accept()."""
        connection_id: str | None = None
        session: BridgeSession | None = None

        async def send_text(text: str) -> None:
            await websocket.send_text(text)

        async def close_transport() -> None:
            with suppress(Exception):
                await websocket.close()

        try:
            raw = await asyncio.wait_for(websocket.receive_text(), timeout=30.0)
            payload = json.loads(raw)
        except Exception:
            await websocket.close(code=4000, reason="hello required")
            return
        if not isinstance(payload, dict) or str(payload.get("type") or "") != "hello":
            await websocket.close(code=4000, reason="hello required")
            return
        peer_version = int(payload.get("protocol_version") or 0)
        if peer_version != PROTOCOL_VERSION:
            await websocket.close(code=4002, reason="protocol mismatch")
            return
        connection_id = str(payload.get("connection_id") or "").strip()
        if not connection_id or is_device(connection_id):
            await websocket.close(code=4000, reason="connection_id required")
            return
        advertise_base = str(payload.get("advertise_base_url") or "").strip() or "http://127.0.0.1"
        advertise_user = str(payload.get("advertise_username") or "").strip() or "peer"
        try:
            advertise_base = normalize_peer_base_url(advertise_base)
        except OctopError:
            advertise_base = "http://127.0.0.1"

        # Default installs advertise http://127.0.0.1:<port>. That URL is shared
        # by every instance on the same port, so it is not proof this socket
        # looped back to us. Outbound dials already reject a loopback self URL.
        # A non-loopback advertise URL (explicit bind address) still is.
        if is_self_peer_url(advertise_base, self._advertise_base_url) and _advertise_host_label(
            self._advertise_base_url
        ):
            await websocket.close(code=4004, reason="self connect")
            return

        existing = self._repo.get(connection_id)
        # An outbound row (we stored the peer password) only exists on the
        # instance that allocated this connection id. A hello for that id means
        # the dial reached this same Octop — often because the typed URL does
        # not match the advertised address, so the earlier self-check missed it.
        if existing is not None and bool(existing.credential_blob):
            await websocket.close(code=4004, reason="self connect")
            return
        if existing is not None and int(existing.owner_user_id) != int(user.id):
            await websocket.close(code=4003, reason="connection owned by another user")
            return
        # Do not merge a new connection_id onto an older row that happens to
        # advertise the same URL and username. Loopback / NAT addresses are not
        # unique, so several people logging into this account would otherwise
        # steal one socket and the later link would never stay up.
        if existing is None and self._at_connection_limit(int(user.id)):
            await websocket.close(code=4008, reason="connection limit")
            return
        client_host = observe_ws_client_host(websocket)
        from octop.infra.utils.locale import resolve_user_locale

        locale = resolve_user_locale(
            user_repo=self._users,
            user_id=int(user.id),
            channel_type="dashboard",
        )
        preferred = inbound_default_display_name(
            connection_id=connection_id,
            client_host=client_host,
            advertise_base_url=advertise_base,
            peer_username=advertise_user,
            existing_name=existing.display_name if existing is not None else None,
            locale=locale,
        )
        display_name = self._allocate_display_name(
            owner_user_id=int(user.id),
            preferred=preferred,
            exclude_connection_id=connection_id if existing is not None else None,
        )
        notes = inbound_default_notes(
            existing_notes=existing.notes if existing is not None else None,
            locale=locale,
        )

        self._repo.upsert_reverse(
            connection_id=connection_id,
            owner_user_id=int(user.id),
            peer_base_url=advertise_base,
            peer_username=advertise_user,
            display_name=display_name,
            notes=notes,
            status="connected",
            peer_client_host=client_host or None,
        )

        session = BridgeSession(
            connection_id=connection_id,
            send_text=send_text,
            peer_features=peer_feature_set(payload),
            on_tunnel_request=lambda p: self._handle_inbound_tunnel(connection_id, p),
            on_turn_frame=lambda p: self._handle_inbound_turn(connection_id, p),
            on_browser_frame=lambda p: self._handle_inbound_browser(connection_id, p),
            on_workspace_call=lambda p: self._handle_workspace_call(connection_id, p),
            close_transport=close_transport,
        )
        await self._register_session(connection_id, session)
        session.start_heartbeat()
        await session.send_json(
            {
                "type": "hello_ack",
                "protocol_version": PROTOCOL_VERSION,
                "connection_id": connection_id,
                "peer_username": user.username,
                "features": list(ADVERTISED_BRIDGE_FEATURES),
            }
        )
        try:
            while True:
                message = await websocket.receive_text()
                await session.handle_message(message)
                if session.closed:
                    break
        except Exception:
            logger.info("bridge inbound closed connection=%s", connection_id)
        finally:
            if connection_id:
                await self._finalize_inbound(connection_id, session)

    async def _register_session(self, connection_id: str, session: BridgeSession) -> None:
        old = self._sessions.get(connection_id)
        if old is not None and old is not session:
            await old.close()
        self._sessions[connection_id] = session

    async def _unregister_session(
        self, connection_id: str, *, expected: BridgeSession | None = None
    ) -> None:
        current = self._sessions.get(connection_id)
        if expected is not None and current is not expected:
            return
        sess = self._sessions.pop(connection_id, None)
        if sess is not None:
            await sess.close()

    async def _finalize_inbound(self, connection_id: str, session: BridgeSession | None) -> None:
        """Drop this socket only. A replacement for the same id must stay up."""
        current = self._sessions.get(connection_id)
        replaced = current is not None and session is not None and current is not session
        if not replaced:
            await self._unregister_session(connection_id, expected=session)
        if replaced:
            return
        if session is not None and session.close_reason == "deleted":
            self._repo.delete(connection_id)
            return
        if self._repo.get(connection_id) is not None:
            self._repo.update_status(connection_id, status="disconnected")

    # -- tunnel --------------------------------------------------------------

    def require_session(self, connection_id: str) -> BridgeSession:
        sess = self._sessions.get(connection_id)
        if sess is None or sess.closed:
            raise OctopError(ErrorCode.BRIDGE_NOT_CONNECTED, "bridge not connected")
        return sess

    async def _require_live_session(self, connection_id: str) -> BridgeSession:
        """Return a live session. Drop a half-open one; wait briefly if we can redial."""
        sess = self._sessions.get(connection_id)
        if sess is not None and not sess.closed and sess.is_stale():
            logger.warning(
                "bridge session stale connection=%s idle=%.0fs; dropping",
                connection_id,
                sess.idle_seconds(),
            )
            await self._unregister_session(connection_id, expected=sess)
            sess = None
        if sess is not None and not sess.closed:
            return sess
        supervisor = self._client_tasks.get(connection_id)
        if supervisor is None or supervisor.done():
            raise OctopError(ErrorCode.BRIDGE_NOT_CONNECTED, "bridge not connected")
        deadline = asyncio.get_running_loop().time() + _RECONNECT_GRACE_SEC
        while asyncio.get_running_loop().time() < deadline:
            live = self._sessions.get(connection_id)
            if live is not None and not live.closed:
                return live
            await asyncio.sleep(0.1)
        raise OctopError(ErrorCode.BRIDGE_NOT_CONNECTED, "bridge not connected")

    def _bridge_link_error(self, exc: BaseException) -> OctopError:
        if isinstance(exc, TimeoutError):
            return OctopError(ErrorCode.BRIDGE_TUNNEL_FAILED, str(exc) or "bridge tunnel timeout")
        return OctopError(ErrorCode.BRIDGE_NOT_CONNECTED, "bridge not connected")

    async def tunnel_http(
        self,
        *,
        connection_id: str,
        owner_user_id: int,
        method: str,
        path: str,
        query: str = "",
        headers: dict[str, str] | None = None,
        body: bytes | None = None,
        stream: bool = False,
    ) -> httpx.Response:
        """One hop to the peer. With ``stream``, an SSE response may come back
        still open: read it with ``aiter_raw`` when ``is_closed`` is false.
        """
        from octop.infra.bridge.tunnel_policy import (  # noqa: PLC0415
            is_tunnel_path_allowed,
            shared_viewer_may_tunnel,
        )

        row = self.get_usable(connection_id, owner_user_id)
        # The peer runs this hop as the connection owner. A shared recipient
        # may chat and read, not edit / start / reload / delete the expert.
        if int(row.owner_user_id) != int(owner_user_id) and not shared_viewer_may_tunnel(
            method, path
        ):
            raise OctopError(
                ErrorCode.FORBIDDEN,
                "shared cloud collab users cannot manage this expert",
            )
        # Fail fast with a user-facing "unsupported on remote" code before the hop.
        if not is_tunnel_path_allowed(method, path):
            raise OctopError(
                ErrorCode.BRIDGE_REMOTE_UNSUPPORTED,
                "This action is not available through the remote bridge. Manage it on the peer Octop.",
            )
        sess = await self._require_live_session(connection_id)
        if body:
            chunked = FEATURE_BODY_CHUNKS in sess.peer_features
            limit = (
                BRIDGE_TUNNEL_CHUNKED_MAX_BODY_BYTES if chunked else BRIDGE_TUNNEL_MAX_BODY_BYTES
            )
            if len(body) > limit:
                max_mb = max(1, limit // (1024 * 1024))
                raise OctopError(
                    ErrorCode.ATTACHMENT_TOO_LARGE,
                    f"file too large (max {max_mb}MB)",
                    details={"max_mb": max_mb},
                )
        try:
            result = await sess.tunnel_request(
                method=method,
                path=path,
                query=query,
                headers=headers,
                body=body,
                stream=stream,
            )
        except (TimeoutError, ConnectionError) as exc:
            # Only drop the socket that failed. A replacement for this id must stay up.
            await self._unregister_session(connection_id, expected=sess)
            raise self._bridge_link_error(exc) from exc
        if str(result.get("type") or "") == "tunnel.error":
            code_raw = str(result.get("code") or "").strip()
            logger.warning(
                "bridge peer tunnel rejected connection=%s method=%s path=%s code=%s",
                connection_id,
                method,
                path,
                code_raw or "unknown",
            )
            if code_raw == ErrorCode.BRIDGE_REMOTE_UNSUPPORTED.value:
                raise OctopError(
                    ErrorCode.BRIDGE_REMOTE_UNSUPPORTED,
                    "This action is not available through the remote bridge. Manage it on the peer Octop.",
                )
            raise OctopError(
                ErrorCode.BRIDGE_TUNNEL_FAILED,
                str(result.get("message") or "tunnel error"),
            )
        status = int(result.get("status") or 502)
        hdrs = result.get("headers") if isinstance(result.get("headers"), dict) else {}
        content = result.get("chunks") or decode_body_b64(result)
        return httpx.Response(status, headers=hdrs, content=content)

    async def _owner_access_token(self, connection_id: str) -> str:
        row = self._repo.get(connection_id)
        if row is None:
            raise OctopError(ErrorCode.BRIDGE_NOT_FOUND, "bridge connection not found")
        if self._token_signer is None:
            raise OctopError(ErrorCode.INTERNAL_ERROR, "bridge token signer not configured")
        user = self._users.get(row.owner_user_id)
        if user is None:
            raise OctopError(ErrorCode.BRIDGE_NOT_FOUND, "bridge owner missing")
        return str(self._token_signer(user))

    async def _handle_inbound_tunnel(
        self, connection_id: str, payload: dict[str, Any]
    ) -> dict[str, Any]:
        if self._asgi_app is None:
            raise RuntimeError("ASGI app not bound")
        token = await self._owner_access_token(connection_id)
        method = str(payload.get("method") or "GET")
        path = str(payload.get("path") or "/")
        query = str(payload.get("query") or "")
        headers_raw = payload.get("headers")
        headers: dict[str, Any] = headers_raw if isinstance(headers_raw, dict) else {}
        body = decode_body_b64(payload)
        return await execute_local_http(
            app=self._asgi_app,
            method=method,
            path=path,
            query=query,
            headers={str(k): str(v) for k, v in headers.items()},
            body=body,
            access_token=token,
            stream=payload.get("stream") is True,
        )

    # -- agents via tunnel ---------------------------------------------------

    async def list_remote_agents(
        self, connection_id: str, *, owner_user_id: int
    ) -> list[dict[str, Any]]:
        row = self.get_owned(connection_id, owner_user_id)
        resp = await self.tunnel_http(
            connection_id=connection_id,
            owner_user_id=owner_user_id,
            method="GET",
            path="/api/agents",
            query="scope=mine",
        )
        if resp.status_code >= 400:
            raise OctopError(
                ErrorCode.BRIDGE_TUNNEL_FAILED,
                f"peer agents HTTP {resp.status_code}: {resp.text[:200]}",
            )
        data = resp.json()
        if not isinstance(data, list):
            raise OctopError(ErrorCode.BRIDGE_TUNNEL_FAILED, "peer agents payload invalid")
        out: list[dict[str, Any]] = []
        for item in data:
            if not isinstance(item, dict):
                continue
            # Prefer public agent_id; integer ``id`` is the DB surrogate PK.
            remote_id = str(item.get("agent_id") or item.get("id") or "").strip()
            if not remote_id:
                continue
            mapped = dict(item)
            mapped["id"] = format_bridge_agent_id(connection_id, remote_id)
            mapped["agent_id"] = mapped["id"]
            mapped["bridge_connection_id"] = connection_id
            mapped["bridge_connection_name"] = row.display_name
            mapped["remote_agent_id"] = remote_id
            mapped["bridge"] = True
            mapped["bridge_inbound"] = _is_inbound(row)
            # scope=mine also includes experts shared by other users. Keep the
            # peer account's ownership so mutation controls are shown only for
            # peer-owned rows. Older peers may omit this field; fail closed so
            # the UI does not offer an action that the peer will reject.
            mapped["is_owner"] = item.get("is_owner") is True
            mapped["is_shared"] = bool(item.get("is_shared"))
            # Keep the peer runtime state. A stopped expert must not look chat-ready
            # just because the bridge link itself is up.
            raw_state = item.get("state")
            state = raw_state.strip() if isinstance(raw_state, str) else ""
            mapped["state"] = state or "stopped"
            # Keep bundled /experts/avatars and CDN URLs; proxy uploaded avatars.
            mapped["icon_url"] = rewrite_remote_icon_url(
                str(mapped.get("icon_url") or mapped.get("icon") or "").strip() or None,
                remote_agent_id=remote_id,
                bridge_agent_id=str(mapped["id"]),
            )
            members = mapped.get("member_ids")
            if isinstance(members, list):
                mapped["member_ids"] = rewrite_peer_agent_ids(connection_id, members)
            out.append(mapped)
        return out

    async def tunnel_json_get(
        self,
        connection_id: str,
        *,
        owner_user_id: int,
        path: str,
        query: str = "",
    ) -> Any:
        """GET a JSON body from the peer via the HTTP tunnel."""
        resp = await self.tunnel_http(
            connection_id=connection_id,
            owner_user_id=owner_user_id,
            method="GET",
            path=path,
            query=query,
        )
        if resp.status_code >= 400:
            raise OctopError(
                ErrorCode.BRIDGE_TUNNEL_FAILED,
                f"peer {path} HTTP {resp.status_code}: {resp.text[:200]}",
            )
        try:
            return resp.json()
        except Exception as exc:
            raise OctopError(
                ErrorCode.BRIDGE_TUNNEL_FAILED,
                f"peer {path} returned invalid JSON",
            ) from exc

    async def list_remote_resolved_models(
        self, connection_id: str, *, owner_user_id: int
    ) -> list[dict[str, Any]]:
        data = await self.tunnel_json_get(
            connection_id,
            owner_user_id=owner_user_id,
            path="/api/providers/resolved",
        )
        if not isinstance(data, list):
            raise OctopError(
                ErrorCode.BRIDGE_TUNNEL_FAILED,
                "peer providers/resolved payload invalid",
            )
        return [item for item in data if isinstance(item, dict)]

    async def get_remote_active_model(
        self, connection_id: str, *, owner_user_id: int
    ) -> dict[str, Any]:
        data = await self.tunnel_json_get(
            connection_id,
            owner_user_id=owner_user_id,
            path="/api/providers/active-model",
        )
        if not isinstance(data, dict):
            raise OctopError(
                ErrorCode.BRIDGE_TUNNEL_FAILED,
                "peer providers/active-model payload invalid",
            )
        return data

    async def list_remote_knowledge_bases(
        self, connection_id: str, *, owner_user_id: int
    ) -> list[dict[str, Any]]:
        data = await self.tunnel_json_get(
            connection_id,
            owner_user_id=owner_user_id,
            path="/api/knowledge-bases",
        )
        if not isinstance(data, list):
            raise OctopError(
                ErrorCode.BRIDGE_TUNNEL_FAILED,
                "peer knowledge-bases payload invalid",
            )
        return [item for item in data if isinstance(item, dict)]

    async def get_remote_knowledge_capability(
        self, connection_id: str, *, owner_user_id: int
    ) -> dict[str, Any]:
        data = await self.tunnel_json_get(
            connection_id,
            owner_user_id=owner_user_id,
            path="/api/knowledge-bases/capability",
        )
        if not isinstance(data, dict):
            raise OctopError(
                ErrorCode.BRIDGE_TUNNEL_FAILED,
                "peer knowledge-bases/capability payload invalid",
            )
        return data

    async def get_remote_browser_env_status(
        self, connection_id: str, *, owner_user_id: int
    ) -> dict[str, Any]:
        data = await self.tunnel_json_get(
            connection_id,
            owner_user_id=owner_user_id,
            path="/api/browser/env-status",
        )
        if not isinstance(data, dict):
            raise OctopError(
                ErrorCode.BRIDGE_TUNNEL_FAILED,
                "peer browser/env-status payload invalid",
            )
        return data

    async def get_remote_browser_sessions(
        self, connection_id: str, *, owner_user_id: int
    ) -> dict[str, Any]:
        data = await self.tunnel_json_get(
            connection_id,
            owner_user_id=owner_user_id,
            path="/api/browser/harness-sessions",
        )
        if not isinstance(data, dict):
            raise OctopError(
                ErrorCode.BRIDGE_TUNNEL_FAILED,
                "peer browser/harness-sessions payload invalid",
            )
        return data

    async def post_remote_browser_handoff(
        self,
        connection_id: str,
        *,
        owner_user_id: int,
        session_id: str,
        body: dict[str, Any],
    ) -> dict[str, Any]:
        sid = (session_id or "").strip()
        if not sid or "/" in sid or ".." in sid:
            raise OctopError(ErrorCode.BRIDGE_TUNNEL_FAILED, "invalid browser session_id")
        raw = json.dumps(body).encode("utf-8")
        resp = await self.tunnel_http(
            connection_id=connection_id,
            owner_user_id=owner_user_id,
            method="POST",
            path=f"/api/browser/sessions/{sid}/handoff",
            headers={"content-type": "application/json"},
            body=raw,
        )
        if resp.status_code >= 400:
            raise OctopError(
                ErrorCode.BRIDGE_TUNNEL_FAILED,
                f"peer browser handoff HTTP {resp.status_code}: {resp.text[:200]}",
            )
        try:
            data = resp.json()
        except Exception as exc:
            raise OctopError(
                ErrorCode.BRIDGE_TUNNEL_FAILED,
                "peer browser handoff returned invalid JSON",
            ) from exc
        if not isinstance(data, dict):
            raise OctopError(
                ErrorCode.BRIDGE_TUNNEL_FAILED,
                "peer browser handoff payload invalid",
            )
        return data

    # -- chat turn relay -----------------------------------------------------

    async def open_turn_waiter(self, request_id: str) -> asyncio.Queue[dict[str, Any]]:
        q: asyncio.Queue[dict[str, Any]] = asyncio.Queue()
        self._turn_waiters[request_id] = q
        return q

    def close_turn_waiter(self, request_id: str) -> None:
        self._turn_waiters.pop(request_id, None)

    async def _handle_inbound_turn(self, connection_id: str, payload: dict[str, Any]) -> None:
        msg_type = str(payload.get("type") or "")
        request_id = str(payload.get("request_id") or "").strip()
        if msg_type in {"turn.chunk", "turn.end", "turn.error"} and request_id:
            q = self._turn_waiters.get(request_id)
            if q is not None:
                await q.put(payload)
            return
        if msg_type == "turn.unlisten" and request_id:
            self._stop_peer_listen(request_id)
            return
        if msg_type == "turn.listen":
            await self._execute_peer_listen(connection_id, payload)
            return
        if msg_type == "turn.start":
            await self._execute_peer_turn(connection_id, payload)
            return
        if msg_type == "turn.cancel":
            await self._execute_peer_cancel(connection_id, payload)
            return
        if msg_type == "turn.steer_remove":
            await self._execute_peer_steer_remove(connection_id, payload)
            return
        if request_id:
            sess = self._sessions.get(connection_id)
            if sess is not None and not sess.closed:
                await sess.send_json(
                    {
                        "type": "turn.error",
                        "request_id": request_id,
                        "message": f"unknown turn type: {msg_type}",
                    }
                )
                await sess.send_json({"type": "turn.end", "request_id": request_id})

    async def _execute_peer_turn(self, connection_id: str, payload: dict[str, Any]) -> None:
        """Peer asked us to run a turn on a local agent; stream chunks back."""
        from octop.infra.gateway.ws import WS_CHANNEL_ID
        from octop.infra.gateway.ws.ws_hub import stamp_thread_id

        request_id = str(payload.get("request_id") or "").strip()
        agent_id = str(payload.get("agent_id") or "").strip()
        sess = self._sessions.get(connection_id)
        if sess is None or not request_id or not agent_id:
            return
        row = self._repo.get(connection_id)
        if row is None:
            return
        if self._asgi_app is None:
            await sess.send_json(
                {
                    "type": "turn.error",
                    "request_id": request_id,
                    "message": "bridge owner unavailable",
                }
            )
            return
        server = self._asgi_app.state.octop_server
        user = (
            server.app_runtime.user_manager.get_by_id(row.owner_user_id)
            if server.app_runtime is not None
            else None
        )
        if user is None:
            await sess.send_json(
                {
                    "type": "turn.error",
                    "request_id": request_id,
                    "message": "bridge owner unavailable",
                }
            )
            return
        assert server.app_runtime is not None
        gateway = server.app_runtime.gateway
        hub = gateway.ws_hub
        channel_manager = gateway.channel_manager
        if channel_manager is None:
            await sess.send_json(
                {
                    "type": "turn.error",
                    "request_id": request_id,
                    "message": "gateway not ready",
                }
            )
            return

        bridge_conn_id = f"bridge-turn-{request_id}"
        chunk_queue: asyncio.Queue[dict[str, Any] | None] = asyncio.Queue()

        async def send_frame(frame: dict[str, Any]) -> None:
            await chunk_queue.put(frame)

        token = str(payload.get("file_target_token") or "").strip()
        directory = str(payload.get("local_directory") or "").strip()
        if token and directory:
            from octop.infra.bridge.local_workspace import register_peer_target

            register_peer_target(
                token,
                session=sess,
                directory=directory,
                execute=bool(payload.get("local_execute")),
            )
        runner = self._peer_turn_runner
        if runner is None:
            await sess.send_json(
                {
                    "type": "turn.error",
                    "request_id": request_id,
                    "message": "peer turn runner not wired",
                }
            )
            return

        hub.register(bridge_conn_id, send_frame, user_id=user.id)
        try:
            prepared = await runner(
                server=server,
                user=user,
                agent_id=agent_id,
                payload=payload,
                ws_connection_id=bridge_conn_id,
            )
            if prepared.inbound is None:
                # Mid-turn steer: frames already went to the live subscriber.
                await sess.send_json(
                    {"type": "turn.end", "request_id": request_id, "steered": True}
                )
                return
            hub.subscribe(prepared.thread_id, bridge_conn_id)
            await sess.send_json(
                {
                    "type": "turn.chunk",
                    "request_id": request_id,
                    "frame": {
                        "type": "thread",
                        "thread_id": prepared.thread_id,
                    },
                }
            )
            channel_manager.enqueue(WS_CHANNEL_ID, prepared.inbound)
            # Host ``turn.ended`` is not the end of a team room. Members flush
            # only after the host goes idle. Keep this subscriber until the
            # hub unlistens, same as a local dashboard socket.
            stop = asyncio.Event()
            self._listen_stops[request_id] = stop

            async def _queue_stop() -> None:
                await stop.wait()
                await chunk_queue.put(None)

            stop_task = asyncio.create_task(_queue_stop())
            try:
                while True:
                    if sess.closed:
                        break
                    item = await chunk_queue.get()
                    if item is None:
                        break
                    if sess.closed:
                        break
                    stamped = stamp_thread_id(item, prepared.thread_id)
                    await sess.send_json(
                        {
                            "type": "turn.chunk",
                            "request_id": request_id,
                            "frame": stamped,
                        }
                    )
                if not sess.closed:
                    await sess.send_json({"type": "turn.end", "request_id": request_id})
            finally:
                stop_task.cancel()
                with suppress(asyncio.CancelledError):
                    await stop_task
                self._listen_stops.pop(request_id, None)
        except PeerTurnRejected as exc:
            await sess.send_json(
                {
                    "type": "turn.error",
                    "request_id": request_id,
                    "message": str(exc)[:500],
                }
            )
        except Exception as exc:
            logger.exception("bridge peer turn failed")
            await sess.send_json(
                {
                    "type": "turn.error",
                    "request_id": request_id,
                    "message": str(exc)[:500],
                }
            )
        finally:
            hub.unregister(bridge_conn_id)

    def _stop_peer_listen(self, request_id: str) -> None:
        stop = self._listen_stops.get(request_id)
        if stop is not None and not stop.is_set():
            stop.set()

    async def _execute_peer_listen(self, connection_id: str, payload: dict[str, Any]) -> None:
        """Subscribe to a peer room so team members / wrap-up keep flowing."""
        from octop.infra.agents.teams.team_manager import (  # noqa: PLC0415
            subscribe_with_member_catchup,
        )
        from octop.infra.gateway.ws.ws_hub import stamp_thread_id

        request_id = str(payload.get("request_id") or "").strip()
        agent_id = str(payload.get("agent_id") or "").strip()
        thread_id = str(payload.get("thread_id") or "").strip()
        sess = self._sessions.get(connection_id)
        if sess is None or not request_id or not agent_id or not thread_id:
            return
        row = self._repo.get(connection_id)
        if row is None:
            return
        if self._asgi_app is None:
            await sess.send_json(
                {
                    "type": "turn.error",
                    "request_id": request_id,
                    "message": "bridge owner unavailable",
                }
            )
            await sess.send_json({"type": "turn.end", "request_id": request_id})
            return
        server = self._asgi_app.state.octop_server
        user = (
            server.app_runtime.user_manager.get_by_id(row.owner_user_id)
            if server.app_runtime is not None
            else None
        )
        if user is None or server.app_runtime is None:
            await sess.send_json(
                {
                    "type": "turn.error",
                    "request_id": request_id,
                    "message": "bridge owner unavailable",
                }
            )
            await sess.send_json({"type": "turn.end", "request_id": request_id})
            return
        gateway = server.app_runtime.gateway
        hub = gateway.ws_hub
        thread_id = restore_peer_path_ids(
            thread_id,
            bridge_agent_id=format_bridge_agent_id(connection_id, agent_id),
            remote_agent_id=agent_id,
        )
        found = gateway.thread_registry.get_thread(thread_id)
        if found is None or found.agent_id != agent_id or found.user_id != user.id:
            await sess.send_json(
                {
                    "type": "turn.error",
                    "request_id": request_id,
                    "message": f"thread {thread_id!r} not found",
                }
            )
            await sess.send_json({"type": "turn.end", "request_id": request_id})
            return

        bridge_conn_id = f"bridge-listen-{request_id}"
        chunk_queue: asyncio.Queue[dict[str, Any] | None] = asyncio.Queue()
        stop = asyncio.Event()
        self._listen_stops[request_id] = stop

        async def send_frame(frame: dict[str, Any]) -> None:
            await chunk_queue.put(frame)

        hub.register(bridge_conn_id, send_frame, user_id=user.id)

        async def _queue_stop() -> None:
            await stop.wait()
            await chunk_queue.put(None)

        stop_task = asyncio.create_task(_queue_stop())
        try:

            async def _send_catchup(frame: dict[str, Any]) -> None:
                await sess.send_json(
                    {
                        "type": "turn.chunk",
                        "request_id": request_id,
                        "frame": stamp_thread_id(frame, thread_id),
                    }
                )

            def _subscribe(tid: str = thread_id, cid: str = bridge_conn_id) -> None:
                hub.subscribe(tid, cid)

            await subscribe_with_member_catchup(
                gateway,
                thread_id,
                subscribe=_subscribe,
                send=_send_catchup,
            )
            await sess.send_json(
                {
                    "type": "turn.chunk",
                    "request_id": request_id,
                    "frame": {
                        "type": "turn_status",
                        "thread_id": thread_id,
                        "active": hub.is_streaming_turn(thread_id),
                    },
                }
            )
            while not sess.closed:
                item = await chunk_queue.get()
                if item is None:
                    break
                stamped = stamp_thread_id(item, thread_id)
                await sess.send_json(
                    {
                        "type": "turn.chunk",
                        "request_id": request_id,
                        "frame": stamped,
                    }
                )
            if not sess.closed:
                await sess.send_json({"type": "turn.end", "request_id": request_id})
        except Exception:
            logger.exception("bridge peer listen failed")
            if not sess.closed:
                await sess.send_json(
                    {
                        "type": "turn.error",
                        "request_id": request_id,
                        "message": "bridge listen failed",
                    }
                )
                await sess.send_json({"type": "turn.end", "request_id": request_id})
        finally:
            stop_task.cancel()
            with suppress(asyncio.CancelledError):
                await stop_task
            self._listen_stops.pop(request_id, None)
            hub.unregister(bridge_conn_id)

    async def _peer_control_owner(
        self,
        connection_id: str,
        payload: dict[str, Any],
    ) -> tuple[str, str, Any, Any, Any] | None:
        """Resolve ``(request_id, agent_id, sess, user, gateway)`` or fail the request."""
        request_id = str(payload.get("request_id") or "").strip()
        agent_id = str(payload.get("agent_id") or "").strip()
        sess = self._sessions.get(connection_id)
        if sess is None or not request_id or not agent_id:
            return None
        row = self._repo.get(connection_id)
        if row is None:
            return None

        async def _fail(message: str) -> None:
            if sess.closed:
                return
            await sess.send_json(
                {
                    "type": "turn.error",
                    "request_id": request_id,
                    "message": message,
                }
            )
            await sess.send_json({"type": "turn.end", "request_id": request_id})

        if self._asgi_app is None:
            await _fail("bridge owner unavailable")
            return None
        server = self._asgi_app.state.octop_server
        user = (
            server.app_runtime.user_manager.get_by_id(row.owner_user_id)
            if server.app_runtime is not None
            else None
        )
        if user is None or server.app_runtime is None:
            await _fail("bridge owner unavailable")
            return None
        gateway = server.app_runtime.gateway
        return request_id, agent_id, sess, user, gateway

    def _restore_peer_thread_id(
        self,
        connection_id: str,
        agent_id: str,
        thread_id: str,
    ) -> str:
        return restore_peer_path_ids(
            thread_id,
            bridge_agent_id=format_bridge_agent_id(connection_id, agent_id),
            remote_agent_id=agent_id,
        )

    async def _execute_peer_cancel(self, connection_id: str, payload: dict[str, Any]) -> None:
        """Stop the peer stream for a dashboard cancel, matching local WS."""
        resolved = await self._peer_control_owner(connection_id, payload)
        if resolved is None:
            return
        request_id, agent_id, sess, user, gateway = resolved
        thread_id = self._restore_peer_thread_id(
            connection_id,
            agent_id,
            str(payload.get("thread_id") or "").strip(),
        )
        if not thread_id:
            await sess.send_json(
                {
                    "type": "turn.error",
                    "request_id": request_id,
                    "message": "cancel requires thread_id",
                }
            )
            await sess.send_json({"type": "turn.end", "request_id": request_id})
            return
        found = gateway.thread_registry.get_thread(thread_id)
        if found is None or found.agent_id != agent_id or found.user_id != user.id:
            await sess.send_json(
                {
                    "type": "turn.error",
                    "request_id": request_id,
                    "message": f"thread {thread_id!r} not found",
                }
            )
            await sess.send_json({"type": "turn.end", "request_id": request_id})
            return
        gateway.steer.mark_cancelling(thread_id)
        discarded = gateway.steer.discard(thread_id, reason="turn_cancelled")
        if discarded is not None:
            await gateway.ws_hub.push_to_thread(
                thread_id,
                {
                    "type": "steer.discarded",
                    "seq": discarded.seq,
                    "client_pending_ids": discarded.client_pending_ids,
                    "pending_ids": discarded.pending_ids,
                    "turn_id": discarded.turn_id,
                    "reason": discarded.reason,
                    "thread_id": thread_id,
                },
            )
        server = self._asgi_app.state.octop_server if self._asgi_app is not None else None
        if server is not None and server.app_runtime is not None:
            server.app_runtime.agent_registry.cancel_stream(agent_id, thread_id)
        if not sess.closed:
            await sess.send_json({"type": "turn.end", "request_id": request_id})

    async def _execute_peer_steer_remove(self, connection_id: str, payload: dict[str, Any]) -> None:
        """Withdraw a queued steer on the peer, matching local ``steer_remove``."""
        resolved = await self._peer_control_owner(connection_id, payload)
        if resolved is None:
            return
        request_id, agent_id, sess, user, gateway = resolved
        thread_id = self._restore_peer_thread_id(
            connection_id,
            agent_id,
            str(payload.get("thread_id") or "").strip(),
        )
        turn_id = str(payload.get("turn_id") or "").strip()
        client_pending_id = str(payload.get("client_pending_id") or "").strip()
        pending_id = str(payload.get("pending_id") or "").strip()

        async def send_ack(frame: dict[str, Any]) -> None:
            if sess.closed:
                return
            await sess.send_json(
                {
                    "type": "turn.chunk",
                    "request_id": request_id,
                    "frame": frame,
                }
            )

        if not thread_id or not turn_id:
            await send_ack(
                {
                    "type": "steer.ack",
                    "status": "rejected",
                    "reason": "turn_id_required",
                    "client_pending_id": client_pending_id or None,
                    "thread_id": thread_id or None,
                }
            )
            if not sess.closed:
                await sess.send_json({"type": "turn.end", "request_id": request_id})
            return
        found = gateway.thread_registry.get_thread(thread_id)
        if found is None or found.agent_id != agent_id or found.user_id != user.id:
            await send_ack(
                {
                    "type": "steer.ack",
                    "status": "rejected",
                    "reason": "forbidden",
                    "client_pending_id": client_pending_id or None,
                    "thread_id": thread_id,
                }
            )
            if not sess.closed:
                await sess.send_json({"type": "turn.end", "request_id": request_id})
            return
        if not client_pending_id or not pending_id:
            await send_ack(
                {
                    "type": "steer.ack",
                    "status": "rejected",
                    "reason": "client_pending_id_required",
                    "client_pending_id": client_pending_id or None,
                    "thread_id": thread_id,
                }
            )
            if not sess.closed:
                await sess.send_json({"type": "turn.end", "request_id": request_id})
            return
        result = gateway.steer.remove(
            thread_id,
            turn_id=turn_id,
            client_pending_id=client_pending_id,
            pending_id=pending_id,
        )
        await send_ack(
            {
                "type": "steer.ack",
                "status": "removed",
                "turn_id": result.turn_id,
                "pending_id": result.pending_id,
                "client_pending_id": result.client_pending_id,
                "already_drained": result.already_drained or None,
                "already_gone": result.already_gone or None,
                "thread_id": thread_id,
            }
        )
        if result.emit_removed and result.seq is not None:
            await gateway.ws_hub.push_to_thread(
                thread_id,
                {
                    "type": "steer.removed",
                    "seq": result.seq,
                    "client_pending_id": result.client_pending_id,
                    "pending_id": result.pending_id,
                    "turn_id": result.turn_id,
                    "already_drained": result.already_drained or None,
                    "already_gone": result.already_gone or None,
                    "thread_id": thread_id,
                },
            )
        if not sess.closed:
            await sess.send_json({"type": "turn.end", "request_id": request_id})

    async def _attach_local_directory(
        self,
        connection_id: str,
        owner_user_id: int,
        turn_payload: dict[str, Any],
    ) -> dict[str, Any]:
        directory = str(turn_payload.get("local_directory") or "").strip()
        if not directory:
            return turn_payload
        from octop.i18n import tr
        from octop.infra.bridge.local_workspace import LocalDirectoryError, open_local_workspace
        from octop.infra.utils.locale import resolve_user_locale

        try:
            grant = await asyncio.to_thread(open_local_workspace, directory, connection_id)
        except LocalDirectoryError as exc:
            locale = resolve_user_locale(
                user_repo=self._users,
                user_id=owner_user_id,
                channel_type="dashboard",
            )
            raise OctopError(
                ErrorCode.BRIDGE_TUNNEL_FAILED,
                tr(f"bridge.local_directory_{exc.code}", locale),
            ) from exc
        outbound = dict(turn_payload)
        outbound["local_directory"] = grant.directory
        outbound["file_target_token"] = grant.token
        outbound["local_execute"] = grant.execute
        return outbound

    async def _handle_workspace_call(
        self, connection_id: str, payload: dict[str, Any], *, device_token: str | None = None
    ) -> None:
        sess = self._sessions.get(connection_id)
        if sess is None or sess.closed:
            return
        req_id = str(payload.get("id") or "")
        from octop.infra.bridge.local_workspace import run_local_workspace_op

        raw_args = payload.get("args")
        args = raw_args if isinstance(raw_args, dict) else {}
        try:
            if is_device(connection_id) and (
                not device_token or not self.devices.allows(connection_id, str(payload.get("op")))
            ):
                raise PermissionError("workspace operation not authorized")
            result = await run_local_workspace_op(
                token=device_token or str(payload.get("token") or ""),
                connection_id=connection_id,
                op=str(payload.get("op") or ""),
                args=args,
            )
        except Exception as exc:
            logger.warning("bridge workspace call failed", exc_info=True)
            if not sess.closed:
                await sess.send_json(
                    {
                        "type": "workspace.result",
                        "id": req_id,
                        "ok": False,
                        "error": str(exc)[:500],
                    }
                )
            return
        if sess.closed:
            return
        await sess.send_json({"type": "workspace.result", "id": req_id, "ok": True, **result})

    async def relay_user_turn(
        self,
        *,
        connection_id: str,
        owner_user_id: int,
        remote_agent_id: str,
        turn_payload: dict[str, Any],
        on_frame: Any,
    ) -> None:
        """Send turn.start to peer and forward turn.chunk frames to ``on_frame``."""
        import uuid

        self.get_usable(connection_id, owner_user_id)
        sess = await self._require_live_session(connection_id)
        turn_payload = await self._attach_local_directory(
            connection_id, owner_user_id, turn_payload
        )
        request_id = uuid.uuid4().hex
        queue = await self.open_turn_waiter(request_id)
        try:
            await sess.send_json(
                {
                    "type": "turn.start",
                    "request_id": request_id,
                    "agent_id": remote_agent_id,
                    **turn_payload,
                }
            )
            saw_turn_ended = False
            while True:
                try:
                    msg = await sess.next_queue_item(queue, timeout=600.0)
                except TimeoutError:
                    # After host ``turn.ended`` the peer may hold the room
                    # subscriber with no frames for a long time (team idle).
                    if saw_turn_ended:
                        continue
                    raise
                msg_type = str(msg.get("type") or "")
                if msg_type == "turn.chunk":
                    frame = msg.get("frame")
                    if isinstance(frame, dict):
                        rewritten = rewrite_peer_stream_frame(
                            connection_id,
                            frame,
                            remote_agent_id=remote_agent_id,
                        )
                        if str(rewritten.get("type") or "") == "turn.ended":
                            saw_turn_ended = True
                        await on_frame(rewritten)
                elif msg_type == "turn.error":
                    await on_frame(
                        {
                            "type": "error",
                            "message": str(msg.get("message") or "bridge turn error"),
                        }
                    )
                    await on_frame({"type": "done"})
                    return
                elif msg_type == "turn.end":
                    # Older peers stop at harness ``done`` and never send
                    # ``turn.ended``. The dashboard leaves Generating on until
                    # that frame arrives. A steer joined a turn that goes on.
                    if not saw_turn_ended and not msg.get("steered"):
                        await on_frame({"type": "turn.ended"})
                    return
        except asyncio.CancelledError:
            if not sess.closed:
                with suppress(Exception):
                    await sess.send_json({"type": "turn.unlisten", "request_id": request_id})
            raise
        except (TimeoutError, ConnectionError) as exc:
            await self._unregister_session(connection_id)
            raise self._bridge_link_error(exc) from exc
        finally:
            self.close_turn_waiter(request_id)

    async def relay_user_listen(
        self,
        *,
        connection_id: str,
        owner_user_id: int,
        remote_agent_id: str,
        thread_id: str,
        on_frame: Any,
    ) -> None:
        """Keep a listen-only subscription on the peer room thread."""
        import uuid

        tid = (thread_id or "").strip()
        if not tid:
            return
        self.get_usable(connection_id, owner_user_id)
        sess = await self._require_live_session(connection_id)
        request_id = uuid.uuid4().hex
        queue = await self.open_turn_waiter(request_id)
        try:
            await sess.send_json(
                {
                    "type": "turn.listen",
                    "request_id": request_id,
                    "agent_id": remote_agent_id,
                    "thread_id": tid,
                }
            )
            while True:
                try:
                    msg = await sess.next_queue_item(queue, timeout=600.0)
                except TimeoutError:
                    continue
                msg_type = str(msg.get("type") or "")
                if msg_type == "turn.chunk":
                    frame = msg.get("frame")
                    if isinstance(frame, dict):
                        await on_frame(
                            rewrite_peer_stream_frame(
                                connection_id,
                                frame,
                                remote_agent_id=remote_agent_id,
                            )
                        )
                elif msg_type == "turn.error":
                    await on_frame(
                        {
                            "type": "error",
                            "message": str(msg.get("message") or "bridge listen error"),
                        }
                    )
                    return
                elif msg_type == "turn.end":
                    return
        except asyncio.CancelledError:
            if not sess.closed:
                with suppress(Exception):
                    await sess.send_json({"type": "turn.unlisten", "request_id": request_id})
            raise
        except (TimeoutError, ConnectionError) as exc:
            await self._unregister_session(connection_id)
            raise self._bridge_link_error(exc) from exc
        finally:
            self.close_turn_waiter(request_id)

    async def _relay_turn_control(
        self,
        *,
        connection_id: str,
        owner_user_id: int,
        remote_agent_id: str,
        msg_type: str,
        payload: dict[str, Any],
        on_frame: Any,
    ) -> None:
        """One-shot peer control (cancel / steer_remove) with chunk forwarding."""
        import uuid

        self.get_usable(connection_id, owner_user_id)
        sess = await self._require_live_session(connection_id)
        if FEATURE_TURN_CONTROL not in sess.peer_features:
            await on_frame(
                {
                    "type": "error",
                    "message": f"peer does not support {msg_type}",
                }
            )
            return
        request_id = uuid.uuid4().hex
        queue = await self.open_turn_waiter(request_id)
        try:
            await sess.send_json(
                {
                    "type": msg_type,
                    "request_id": request_id,
                    "agent_id": remote_agent_id,
                    **payload,
                }
            )
            while True:
                msg = await sess.next_queue_item(queue, timeout=30.0)
                msg_kind = str(msg.get("type") or "")
                if msg_kind == "turn.chunk":
                    frame = msg.get("frame")
                    if isinstance(frame, dict):
                        await on_frame(
                            rewrite_peer_stream_frame(
                                connection_id,
                                frame,
                                remote_agent_id=remote_agent_id,
                            )
                        )
                elif msg_kind == "turn.error":
                    await on_frame(
                        {
                            "type": "error",
                            "message": str(msg.get("message") or "bridge control error"),
                        }
                    )
                    return
                elif msg_kind == "turn.end":
                    return
        except (TimeoutError, ConnectionError) as exc:
            await self._unregister_session(connection_id)
            raise self._bridge_link_error(exc) from exc
        finally:
            self.close_turn_waiter(request_id)

    async def relay_turn_cancel(
        self,
        *,
        connection_id: str,
        owner_user_id: int,
        remote_agent_id: str,
        thread_id: str,
        on_frame: Any,
    ) -> None:
        """Ask the peer to cancel the live stream for ``thread_id``."""
        tid = (thread_id or "").strip()
        if not tid:
            await on_frame({"type": "error", "message": "cancel requires thread_id"})
            return
        await self._relay_turn_control(
            connection_id=connection_id,
            owner_user_id=owner_user_id,
            remote_agent_id=remote_agent_id,
            msg_type="turn.cancel",
            payload={"thread_id": tid},
            on_frame=on_frame,
        )

    async def relay_turn_steer_remove(
        self,
        *,
        connection_id: str,
        owner_user_id: int,
        remote_agent_id: str,
        payload: dict[str, Any],
        on_frame: Any,
    ) -> None:
        """Ask the peer to withdraw a queued mid-turn steer."""
        await self._relay_turn_control(
            connection_id=connection_id,
            owner_user_id=owner_user_id,
            remote_agent_id=remote_agent_id,
            msg_type="turn.steer_remove",
            payload={
                key: payload[key]
                for key in ("thread_id", "turn_id", "client_pending_id", "pending_id")
                if isinstance(payload.get(key), str) and str(payload[key]).strip()
            },
            on_frame=on_frame,
        )

    # -- browser stream relay ------------------------------------------------

    async def open_browser_waiter(self, request_id: str) -> asyncio.Queue[dict[str, Any]]:
        q: asyncio.Queue[dict[str, Any]] = asyncio.Queue()
        self._browser_waiters[request_id] = q
        return q

    def close_browser_waiter(self, request_id: str) -> None:
        self._browser_waiters.pop(request_id, None)

    async def _handle_inbound_browser(self, connection_id: str, payload: dict[str, Any]) -> None:
        msg_type = str(payload.get("type") or "")
        request_id = str(payload.get("request_id") or "").strip()
        if msg_type in {"browser.server", "browser.error"} and request_id:
            q = self._browser_waiters.get(request_id)
            if q is not None:
                await q.put(payload)
            return
        if msg_type == "browser.end" and request_id:
            q = self._browser_waiters.get(request_id)
            if q is not None:
                await q.put(payload)
            client_q = self._browser_peer_clients.get(request_id)
            if client_q is not None:
                await client_q.put({"type": "stop"})
            return
        if msg_type == "browser.client" and request_id:
            client_q = self._browser_peer_clients.get(request_id)
            if client_q is not None:
                message = payload.get("message")
                if isinstance(message, dict):
                    await client_q.put(message)
            return
        if msg_type == "browser.start":
            asyncio.create_task(
                self._execute_peer_browser(connection_id, payload),
                name=f"bridge-browser-{request_id or 'unknown'}",
            )

    async def _execute_peer_browser(self, connection_id: str, payload: dict[str, Any]) -> None:
        """Peer asked us to attach to the local browser harness and stream frames."""
        request_id = str(payload.get("request_id") or "").strip()
        sess = self._sessions.get(connection_id)
        if sess is None or not request_id:
            return
        row = self._repo.get(connection_id)
        if row is None:
            return
        user = self._users.get(row.owner_user_id)
        if user is None:
            await sess.send_json(
                {
                    "type": "browser.error",
                    "request_id": request_id,
                    "message": "bridge owner unavailable",
                }
            )
            await sess.send_json({"type": "browser.end", "request_id": request_id})
            return

        client_q: asyncio.Queue[dict[str, Any] | None] = asyncio.Queue()
        self._browser_peer_clients[request_id] = client_q
        closed = False

        async def send_json(frame: dict[str, Any]) -> None:
            if closed or sess.closed:
                return
            await sess.send_json(
                {
                    "type": "browser.server",
                    "request_id": request_id,
                    "frame": frame,
                }
            )

        def is_connected() -> bool:
            return not closed and not sess.closed

        async def receive_text() -> Any:
            item = await client_q.get()
            if item is None:
                return {"type": "stop"}
            return item

        start_msg = payload.get("start")
        if not isinstance(start_msg, dict):
            start_msg = {"type": "start", "url": "", "reuse_session": True}
        else:
            start_msg = {**start_msg, "type": "start"}

        runner = self._peer_browser_runner
        if runner is None:
            await sess.send_json(
                {
                    "type": "browser.error",
                    "request_id": request_id,
                    "message": "peer browser runner not wired",
                }
            )
            await sess.send_json({"type": "browser.end", "request_id": request_id})
            return

        try:
            await runner(
                send_json=send_json,
                is_connected=is_connected,
                receive_text=receive_text,
                user_id=int(user.id),
                listen_only=bool(payload.get("listen_only")),
                default_width=int(payload.get("width") or 1280),
                default_height=int(payload.get("height") or 800),
                start_msg=start_msg,
            )
        except Exception as exc:
            logger.exception("bridge peer browser stream failed")
            with suppress(Exception):
                await sess.send_json(
                    {
                        "type": "browser.error",
                        "request_id": request_id,
                        "message": str(exc)[:500],
                    }
                )
        finally:
            closed = True
            self._browser_peer_clients.pop(request_id, None)
            with suppress(Exception):
                await sess.send_json({"type": "browser.end", "request_id": request_id})

    async def relay_browser_stream(
        self,
        *,
        connection_id: str,
        owner_user_id: int,
        listen_only: bool,
        width: int,
        height: int,
        on_frame: Any,
        client_messages: asyncio.Queue[dict[str, Any] | None],
    ) -> None:
        """Relay dashboard browser WS traffic to the peer harness."""
        import uuid

        self.get_usable(connection_id, owner_user_id)
        sess = await self._require_live_session(connection_id)
        request_id = uuid.uuid4().hex
        queue = await self.open_browser_waiter(request_id)

        forward_task: asyncio.Task[None] | None = None

        async def forward_client() -> None:
            while True:
                msg = await client_messages.get()
                if msg is None:
                    await sess.send_json({"type": "browser.end", "request_id": request_id})
                    return
                if msg.get("type") == "start":
                    # Already sent in browser.start; ignore duplicate.
                    continue
                await sess.send_json(
                    {
                        "type": "browser.client",
                        "request_id": request_id,
                        "message": msg,
                    }
                )

        try:
            # Wait for the client's start message before opening the peer stream.
            first = await asyncio.wait_for(client_messages.get(), timeout=15.0)
            if first is None:
                return
            if not isinstance(first, dict) or first.get("type") != "start":
                await on_frame({"type": "error", "message": "expected start message"})
                return

            await sess.send_json(
                {
                    "type": "browser.start",
                    "request_id": request_id,
                    "listen_only": listen_only,
                    "width": width,
                    "height": height,
                    "start": first,
                }
            )
            forward_task = asyncio.create_task(forward_client())

            while True:
                msg = await sess.next_queue_item(queue, timeout=600.0)
                msg_type = str(msg.get("type") or "")
                if msg_type == "browser.server":
                    frame = msg.get("frame")
                    if isinstance(frame, dict):
                        await on_frame(frame)
                elif msg_type == "browser.error":
                    await on_frame(
                        {
                            "type": "error",
                            "message": str(msg.get("message") or "bridge browser error"),
                        }
                    )
                    await on_frame({"type": "status", "status": "error"})
                    break
                elif msg_type == "browser.end":
                    break
        except (TimeoutError, ConnectionError):
            await on_frame({"type": "error", "message": "bridge browser timed out"})
            await on_frame({"type": "status", "status": "error"})
            with suppress(Exception):
                await self._unregister_session(connection_id)
        finally:
            self.close_browser_waiter(request_id)
            if forward_task is not None:
                forward_task.cancel()
                with suppress(asyncio.CancelledError):
                    await forward_task
            with suppress(Exception):
                await sess.send_json({"type": "browser.end", "request_id": request_id})


def public_base_url_from_config(bind_host: str, port: int) -> str:
    host = bind_host if bind_host not in {"0.0.0.0", "::"} else "127.0.0.1"
    return f"http://{host}:{port}"


def split_request_path(path: str) -> tuple[str, str]:
    """Return (path_without_query, query)."""
    parts = urlsplit(path)
    return parts.path, parts.query
