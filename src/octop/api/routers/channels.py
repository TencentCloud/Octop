"""Channels router."""

from __future__ import annotations

import asyncio
import json
import logging
import os
import platform as _platform
import re
import secrets
import subprocess
import sys
import time
from dataclasses import dataclass, field
from pathlib import Path as _FsPath
from typing import Annotated, Any, Literal, cast

from fastapi import APIRouter, Body, Depends, HTTPException, Query, Request
from fastapi.responses import PlainTextResponse
from pydantic import AfterValidator, BaseModel, ValidationError

from octop.api.common.agent import require_agent_owner_row
from octop.api.deps import current_user, get_server, require_permission
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.gateway.bot_creators.feishu_runner import extract_feishu_credentials
from octop.infra.gateway.channels import dingtalk_registration, qr_bind
from octop.infra.gateway.gateway import ChannelKind
from octop.infra.utils.locale import DEFAULT_LOCALE, resolve_request_locale
from octop.infra.utils.secret_fields import merge_blank_secrets, redact_mapping
from octop.infra.utils.subprocess_io import (
    parse_json_lines,
    parse_subprocess_json_lines,
    read_available_bytes,
)

logger = logging.getLogger(__name__)

router = APIRouter()


def _validate_channel_kind(value: str) -> str:
    """Accept builtin kinds plus plugin-registered kinds (case-normalized)."""
    normalized = str(value).strip().lower()
    try:
        ChannelKind(normalized)
        return normalized
    except ValueError:
        pass
    from octop.infra.gateway.plugin_channels import plugin_channel_kinds

    if any(info.kind == normalized for info in plugin_channel_kinds()):
        return normalized
    raise ValueError(
        f"unknown channel kind {value!r}; "
        f"builtin kinds: {[k.value for k in ChannelKind]}, "
        "plus kinds registered by installed channel plugins"
    )


_ChannelKindField = Annotated[str, AfterValidator(_validate_channel_kind)]


class ChannelCreateBody(BaseModel):
    kind: _ChannelKindField
    name: str
    config: dict[str, Any] = {}


class ChannelPatchBody(BaseModel):
    kind: _ChannelKindField | None = None
    name: str | None = None
    config: dict[str, Any] | None = None
    enabled: bool | None = None


class ChannelProbeBody(BaseModel):
    kind: _ChannelKindField
    config: dict[str, Any] = {}
    channel_id: str | None = None


class FeishuBotCreatorStartBody(BaseModel):
    platform: Literal["feishu", "lark"] = "feishu"
    avatar_url: str = ""
    greeting: str = ""
    replace: bool = False


class YuanbaoBotCreatorStartBody(BaseModel):
    instance_id: str = ""
    ip: str = ""


class DingTalkRegistrationPollBody(BaseModel):
    registration_id: str


def _validate_http_url(value: str) -> str:
    from urllib.parse import urlparse  # noqa: PLC0415

    trimmed = value.strip()
    parsed = urlparse(trimmed)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        raise ValueError("URL must start with http:// or https:// and include a host")
    return trimmed


class WhatsAppBridgeQrBody(BaseModel):
    bridge_url: Annotated[str, AfterValidator(_validate_http_url)]
    provider: Literal["waha", "evolution"] = "waha"
    session_name: str = "default"
    bridge_api_key: str = ""


def _parse_bot_creator_body(model: type[BaseModel], raw: dict[str, Any] | None) -> BaseModel:
    try:
        return model.model_validate(raw or {})
    except ValidationError as exc:
        raise HTTPException(status_code=400, detail="Invalid request body.") from exc


def _row_to_dict(
    r: Any, *, gateway: Any | None = None, locale: Any = DEFAULT_LOCALE
) -> dict[str, Any]:
    out = {
        "id": r.channel_id,
        "agent_id": r.agent_id,
        "kind": r.kind,
        "name": r.name,
        "enabled": bool(r.enabled),
    }
    if gateway is not None:
        runtime = gateway.runtime_status_to_dict(r.channel_id, locale=locale)
        if runtime is not None:
            out["runtime"] = runtime
        summary_fn = getattr(gateway, "managed_connector_summary", None)
        if callable(summary_fn):
            managed = summary_fn(r)
            if managed is not None:
                out["managed_connector"] = managed
    return out


def _load_channel_config(raw: str | None) -> dict[str, Any]:
    try:
        parsed = json.loads(raw or "{}")
    except json.JSONDecodeError:
        return {}
    return parsed if isinstance(parsed, dict) else {}


def _plugin_secret_names(kind: str) -> set[str]:
    """Password fields declared by a channel plugin, in addition to known names."""
    from octop.infra.gateway.plugin_channels import plugin_channel_kinds

    names: set[str] = set()
    for info in plugin_channel_kinds():
        if info.kind != kind:
            continue
        for spec in info.fields:
            if not isinstance(spec, dict):
                continue
            if spec.get("type") == "password" or spec.get("secret") is True:
                name = str(spec.get("name") or "").strip()
                if name:
                    names.add(name)
    return names


def _public_channel_config(kind: str, raw: str | None) -> tuple[dict[str, Any], list[str]]:
    return redact_mapping(_load_channel_config(raw), extra_keys=_plugin_secret_names(kind))


def _row_to_detail(
    r: Any, *, gateway: Any | None = None, locale: Any = DEFAULT_LOCALE
) -> dict[str, Any]:
    detail = _row_to_dict(r, gateway=gateway, locale=locale)
    config, secrets_set = _public_channel_config(str(r.kind), r.config_json)
    detail["config"] = config
    detail["secrets_set"] = secrets_set
    return detail


def _require_agent_access(
    agent_id: str,
    *,
    user: Any,
    as_user: int | None,
    server: Any,
) -> Any:
    return require_agent_owner_row(agent_id, user=user, as_user=as_user, server=server)


def _acting_user_id(user: Any, as_user: int | None) -> int:
    return int(as_user if as_user is not None else user.id)


@router.get("/channels/plugin-kinds", summary="List plugin-contributed channel kinds")
async def list_plugin_channel_kinds(
    _user: Any = Depends(current_user),
) -> list[dict[str, Any]]:
    """Channel kinds contributed by installed ``kind: channel`` plugins.

    The dashboard merges these into the channel catalogue (cards, drawer
    form schemas). Returns summaries with ``kind``/``label``/``icon``/
    ``intro_url``/``fields``/``plugin_id``.
    """
    from octop.infra.gateway.plugin_channels import plugin_channel_kinds  # noqa: PLC0415

    return [info.to_dict() for info in plugin_channel_kinds()]


@router.get("/agents/{agent_id}/channels")
async def list_channels(
    agent_id: str,
    request: Request,
    as_user: int | None = None,
    user: Any = Depends(require_permission("channels")),
    server: Any = Depends(get_server),
) -> list[dict[str, Any]]:
    _require_agent_access(agent_id, user=user, as_user=as_user, server=server)
    gw = server.app_runtime.gateway
    rows = gw.list_channels(agent_id)
    locale = resolve_request_locale(request)
    return [_row_to_dict(r, gateway=gw, locale=locale) for r in rows]


@router.post("/agents/{agent_id}/channels", status_code=201)
async def create_channel(
    agent_id: str,
    body: ChannelCreateBody,
    request: Request,
    as_user: int | None = None,
    user: Any = Depends(require_permission("channels")),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    _require_agent_access(agent_id, user=user, as_user=as_user, server=server)
    from octop.infra.gateway.gateway import ChannelCreateSpec  # noqa: PLC0415
    from octop.infra.utils.ulid import new_ulid as _new_ulid  # noqa: PLC0415

    config = dict(body.config)
    if str(body.kind) == "feishu":
        config = _keep_feishu_open_id(server, agent_id, config)
    spec = ChannelCreateSpec(
        channel_id=_new_ulid(),
        agent_id=agent_id,
        user_id=_acting_user_id(user, as_user),
        kind=body.kind,
        name=body.name,
        config=config,
    )
    row = await server.app_runtime.gateway.create_channel(spec)
    return _row_to_dict(
        row, gateway=server.app_runtime.gateway, locale=resolve_request_locale(request)
    )


@router.get("/agents/{agent_id}/channels/{channel_id}")
async def get_channel(
    agent_id: str,
    channel_id: str,
    request: Request,
    as_user: int | None = None,
    user: Any = Depends(require_permission("channels")),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    _require_agent_access(agent_id, user=user, as_user=as_user, server=server)
    row = server.app_runtime.gateway.get_channel(channel_id)
    if row is None or row.agent_id != agent_id:
        raise OctopError(ErrorCode.NOT_FOUND, "channel not found")
    return _row_to_detail(
        row, gateway=server.app_runtime.gateway, locale=resolve_request_locale(request)
    )


@router.patch("/agents/{agent_id}/channels/{channel_id}")
async def patch_channel(
    agent_id: str,
    channel_id: str,
    body: ChannelPatchBody,
    request: Request,
    as_user: int | None = None,
    user: Any = Depends(require_permission("channels")),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    _require_agent_access(agent_id, user=user, as_user=as_user, server=server)
    existing = server.app_runtime.gateway.get_channel(channel_id)
    if existing is None or existing.agent_id != agent_id:
        raise OctopError(ErrorCode.NOT_FOUND, "channel not found")
    config = body.config
    if config is not None:
        kind = str(body.kind) if body.kind is not None else str(existing.kind)
        config = merge_blank_secrets(
            config,
            _load_channel_config(existing.config_json),
            extra_keys=_plugin_secret_names(kind),
        )
        if kind == "feishu":
            config = _keep_feishu_open_id(server, agent_id, config)
    row = await server.app_runtime.gateway.update_channel(
        channel_id,
        kind=str(body.kind) if body.kind is not None else None,
        name=body.name,
        config_json=json.dumps(config) if config is not None else None,
        enabled=int(body.enabled) if body.enabled is not None else None,
    )
    return _row_to_dict(
        row, gateway=server.app_runtime.gateway, locale=resolve_request_locale(request)
    )


@router.delete("/agents/{agent_id}/channels/{channel_id}", status_code=204)
async def delete_channel(
    agent_id: str,
    channel_id: str,
    as_user: int | None = None,
    user: Any = Depends(require_permission("channels")),
    server: Any = Depends(get_server),
) -> None:
    _require_agent_access(agent_id, user=user, as_user=as_user, server=server)
    existing = server.app_runtime.gateway.get_channel(channel_id)
    if existing is None or existing.agent_id != agent_id:
        raise OctopError(ErrorCode.NOT_FOUND, "channel not found")
    await server.app_runtime.gateway.delete_channel(channel_id)


@router.post("/agents/{agent_id}/channels/{channel_id}/test")
async def test_channel(
    agent_id: str,
    channel_id: str,
    request: Request,
    as_user: int | None = None,
    user: Any = Depends(require_permission("channels")),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Probe a channel via Gateway.probe_channel()."""
    _require_agent_access(agent_id, user=user, as_user=as_user, server=server)
    existing = server.app_runtime.gateway.get_channel(channel_id)
    if existing is None or existing.agent_id != agent_id:
        raise OctopError(ErrorCode.NOT_FOUND, "channel not found")
    return cast(
        dict[str, Any],
        await server.app_runtime.gateway.probe_channel(
            channel_id, locale=resolve_request_locale(request)
        ),
    )


@router.post("/agents/{agent_id}/channels/probe")
async def probe_channel_config(
    agent_id: str,
    body: ChannelProbeBody,
    request: Request,
    as_user: int | None = None,
    user: Any = Depends(require_permission("channels")),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Probe channel credentials from a draft config (no save required).

    A blank secret reuses the value stored on ``channel_id``. Stored secrets
    are not included in the response.
    """
    _require_agent_access(agent_id, user=user, as_user=as_user, server=server)
    config = dict(body.config)
    if body.channel_id:
        row = server.app_runtime.gateway.get_channel(body.channel_id)
        if row is None or row.agent_id != agent_id:
            raise OctopError(ErrorCode.NOT_FOUND, "channel not found")
        config = merge_blank_secrets(
            config,
            _load_channel_config(row.config_json),
            extra_keys=_plugin_secret_names(str(body.kind)),
        )
    return cast(
        dict[str, Any],
        await server.app_runtime.gateway.probe_config(
            agent_id=agent_id,
            kind=str(body.kind),
            config=config,
            locale=resolve_request_locale(request),
        ),
    )


# ─── QR scan helpers ────────────────────────────────────────────────────────

_SAFE_ARG_RE = re.compile(r"^[a-zA-Z0-9_.:/\\\-]+$")
_MAX_ARG_LEN = 2048
_ALLOWED_PLATFORM_VALUES = frozenset({"feishu", "lark"})
_INSTANCE_ID_RE = re.compile(r"^[a-zA-Z0-9_-]{1,128}$")
_TOKEN_RE = re.compile(r"^[a-zA-Z0-9_.\-]{1,512}$")
_FEISHU_PROFILE_NAMES = {
    "feishu": "octop-feishu-bot",
    "lark": "octop-lark-bot",
}


def _sanitize_subprocess_arg(value: str, field_name: str) -> str:
    """Validate subprocess arg to prevent command injection (CWE-78).

    Rejects values that start with ``-`` to block option-injection (argument
    injection, CWE-88) in addition to the character-whitelist check.
    """
    if not value or len(value) > _MAX_ARG_LEN:
        raise HTTPException(
            status_code=400,
            detail=f"Invalid {field_name}: must be 1-{_MAX_ARG_LEN} characters.",
        )
    if value.startswith("-"):
        raise HTTPException(
            status_code=400,
            detail=f"Invalid {field_name}: value must not start with '-'.",
        )
    if not _SAFE_ARG_RE.match(value):
        raise HTTPException(
            status_code=400,
            detail=f"Invalid {field_name}: contains disallowed characters.",
        )
    return value


def _sanitize_token(value: str, field_name: str) -> str:
    """Validate opaque tokens passed to downstream services."""
    if not value or len(value) > _MAX_ARG_LEN:
        raise HTTPException(
            status_code=400,
            detail=f"Invalid {field_name}: must be 1-{_MAX_ARG_LEN} characters.",
        )
    if not _TOKEN_RE.match(value):
        raise HTTPException(
            status_code=400,
            detail=f"Invalid {field_name}: contains disallowed characters.",
        )
    return value


def _sanitize_instance_id(value: str) -> str:
    if not _INSTANCE_ID_RE.match(value):
        raise HTTPException(
            status_code=400,
            detail="Invalid instance_id: use letters, digits, underscore, or hyphen only.",
        )
    return value


def _sanitize_ip_address(value: str) -> str:
    import ipaddress

    try:
        ipaddress.ip_address(value)
    except ValueError as exc:
        raise HTTPException(
            status_code=400, detail="Invalid ip: must be a valid IP address."
        ) from exc
    return value


def _resolve_profiles_root() -> _FsPath:
    """Resolve browser profile root; ignore unsafe env overrides."""
    from octop.infra.utils.browser_media import octop_browser_profiles_dir  # noqa: PLC0415

    default = _FsPath(octop_browser_profiles_dir())
    raw = os.environ.get("BROWSER_USE_PROFILES_DIR") or os.environ.get(
        "HARNESS_BROWSER_PROFILES_DIR"
    )
    if not raw:
        return default
    if len(raw) > _MAX_ARG_LEN or not _SAFE_ARG_RE.match(raw):
        logger.warning("Ignoring unsafe browser profiles dir override=%r", raw)
        return default
    return _FsPath(raw).expanduser()


def _safe_profile_directory(platform: str) -> _FsPath:
    """Return a profile directory guaranteed to live under profiles_root."""
    if platform not in _ALLOWED_PLATFORM_VALUES:
        raise HTTPException(
            status_code=400,
            detail=f"Invalid platform: must be one of {sorted(_ALLOWED_PLATFORM_VALUES)}.",
        )
    root = _resolve_profiles_root().resolve()
    profile = (root / _FEISHU_PROFILE_NAMES[platform]).resolve()
    try:
        profile.relative_to(root)
    except ValueError as exc:
        raise HTTPException(status_code=500, detail="Invalid browser profile path.") from exc
    return profile


def _bot_creator_script(name: str) -> str:
    """Resolve bundled bot-creator script path (not user-controlled)."""
    script = (
        _FsPath(__file__).resolve().parent.parent.parent
        / "infra"
        / "gateway"
        / "bot_creators"
        / name
    ).resolve()
    expected_parent = (
        _FsPath(__file__).resolve().parent.parent.parent / "infra" / "gateway" / "bot_creators"
    ).resolve()
    if not str(script).startswith(str(expected_parent)):
        raise HTTPException(status_code=500, detail="Invalid bot creator script path.")
    if not script.is_file():
        raise HTTPException(status_code=404, detail=f"{name} not found.")
    return str(script)


async def _pkill_chrome_profile(profile_dir: _FsPath) -> None:
    """Best-effort kill of stale Chromium processes for a validated profile dir."""
    dir_str = _sanitize_subprocess_arg(str(profile_dir), "profile_dir")
    pattern = f"user-data-dir={dir_str}"
    try:
        result = await asyncio.to_thread(
            subprocess.run,
            ["pkill", "-9", "-f", pattern],
            check=False,
            capture_output=True,
            timeout=5,
            shell=False,
        )
        if result.returncode == 0:
            await asyncio.sleep(0.5)
    except Exception:
        pass  # best-effort cleanup


def _get_plat_code() -> int:
    system = _platform.system().lower()
    if system == "darwin":
        return 1
    if system == "windows":
        return 2
    if system == "linux":
        return 3
    return 0


# ─── DingTalk application registration ─────────────────────────────────────


_DINGTALK_MAX_EXPIRES_IN = 2 * 60 * 60
_DINGTALK_MAX_SESSIONS = 256


@dataclass
class _DingTalkRegistrationSession:
    agent_id: str
    actor_id: str
    device_code: str
    expires_at: float
    interval: int
    credentials: tuple[str, str] | None = None
    channel_id: str | None = None
    lock: asyncio.Lock = field(default_factory=asyncio.Lock)


_dingtalk_registration_sessions: dict[str, _DingTalkRegistrationSession] = {}


def _prune_dingtalk_registration_sessions(now: float) -> None:
    expired = [
        key for key, session in _dingtalk_registration_sessions.items() if session.expires_at <= now
    ]
    for key in expired:
        _dingtalk_registration_sessions.pop(key, None)
    if len(_dingtalk_registration_sessions) < _DINGTALK_MAX_SESSIONS:
        return
    oldest = min(
        _dingtalk_registration_sessions,
        key=lambda key: _dingtalk_registration_sessions[key].expires_at,
    )
    _dingtalk_registration_sessions.pop(oldest, None)


@router.post("/agents/{agent_id}/channels/dingtalk/qrcode/generate")
async def dingtalk_qrcode_generate(
    agent_id: str,
    as_user: int | None = None,
    user: Any = Depends(require_permission("channels")),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Start DingTalk Device Flow while retaining the device code server-side."""
    _require_agent_access(agent_id, user=user, as_user=as_user, server=server)
    try:
        result = await dingtalk_registration.generate()
    except Exception as exc:
        logger.exception("Failed to start DingTalk application registration")
        raise HTTPException(
            status_code=502,
            detail="Failed to start DingTalk application registration.",
        ) from exc

    expires_in = max(
        1,
        min(int(result.get("expires_in") or 600), _DINGTALK_MAX_EXPIRES_IN),
    )
    interval = max(1, min(int(result.get("interval") or 5), 30))
    registration_id = secrets.token_urlsafe(32)
    now = time.monotonic()
    _prune_dingtalk_registration_sessions(now)
    _dingtalk_registration_sessions[registration_id] = _DingTalkRegistrationSession(
        agent_id=agent_id,
        actor_id=str(as_user if as_user is not None else user.id),
        device_code=str(result["device_code"]),
        expires_at=now + expires_in,
        interval=interval,
    )
    return {
        "registration_id": registration_id,
        "qrcode_url": str(result["verification_uri_complete"]),
        "user_code": str(result["user_code"]),
        "expires_in": expires_in,
        "interval": interval,
    }


@router.post("/agents/{agent_id}/channels/dingtalk/qrcode/poll")
async def dingtalk_qrcode_poll(
    agent_id: str,
    body: DingTalkRegistrationPollBody,
    request: Request,
    as_user: int | None = None,
    user: Any = Depends(require_permission("channels")),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Poll DingTalk registration and create the channel without exposing secrets."""
    _require_agent_access(agent_id, user=user, as_user=as_user, server=server)
    registration_id = _sanitize_token(body.registration_id, "registration_id")
    session = _dingtalk_registration_sessions.get(registration_id)
    actor_id = str(as_user if as_user is not None else user.id)
    if session is None or session.agent_id != agent_id or session.actor_id != actor_id:
        raise HTTPException(status_code=404, detail="DingTalk registration session not found.")

    async with session.lock:
        if session.channel_id is not None:
            return {"status": "success", "channel_id": session.channel_id}
        if time.monotonic() >= session.expires_at:
            _dingtalk_registration_sessions.pop(registration_id, None)
            return {"status": "expired"}

        if session.credentials is None:
            try:
                result = await dingtalk_registration.poll(session.device_code)
            except Exception as exc:
                logger.exception("Failed to poll DingTalk application registration")
                raise HTTPException(
                    status_code=502,
                    detail="Failed to poll DingTalk application registration.",
                ) from exc

            status = str(result.get("status") or "").upper()
            if status == "WAITING":
                return {"status": "waiting"}
            if status == "EXPIRED":
                _dingtalk_registration_sessions.pop(registration_id, None)
                return {"status": "expired"}
            if status == "FAIL":
                _dingtalk_registration_sessions.pop(registration_id, None)
                return {
                    "status": "failed",
                    "message": str(result.get("fail_reason") or "DingTalk authorization failed."),
                }
            if status != "SUCCESS":
                raise HTTPException(
                    status_code=502,
                    detail="DingTalk returned an unknown registration status.",
                )

            client_id = result.get("client_id")
            client_secret = result.get("client_secret")
            if not isinstance(client_id, str) or not client_id:
                raise HTTPException(status_code=502, detail="DingTalk did not return client_id.")
            if not isinstance(client_secret, str) or not client_secret:
                raise HTTPException(
                    status_code=502, detail="DingTalk did not return client_secret."
                )
            session.credentials = (client_id, client_secret)

        client_id, client_secret = session.credentials
        config = {
            "client_id": client_id,
            "client_secret": client_secret,
            "response_mode": "stream",
            "show_thinking": False,
            "show_tool_hints": False,
        }
        probe = await server.app_runtime.gateway.probe_config(
            agent_id=agent_id,
            kind="dingtalk",
            config=config,
            locale=resolve_request_locale(request),
        )
        if not probe.get("ok"):
            return {
                "status": "failed",
                "message": str(probe.get("error") or "DingTalk connection check failed."),
            }

        from octop.infra.gateway.gateway import ChannelCreateSpec  # noqa: PLC0415
        from octop.infra.utils.ulid import new_ulid as _new_ulid  # noqa: PLC0415

        spec = ChannelCreateSpec(
            channel_id=_new_ulid(),
            agent_id=agent_id,
            user_id=_acting_user_id(user, as_user),
            kind="dingtalk",
            name="dingtalk",
            config=config,
        )
        row = await server.app_runtime.gateway.create_channel(spec)
        session.channel_id = row.channel_id
        session.credentials = None
        session.device_code = ""
        return {"status": "success", "channel_id": row.channel_id}


# ─── WeCom QR code ─────────────────────────────────


@router.post("/agents/{agent_id}/channels/wecom/qrcode/generate")
async def wecom_qrcode_generate(
    agent_id: str,
    as_user: int | None = None,
    user: Any = Depends(require_permission("channels")),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Generate WeCom AI Bot QR code for registration."""
    _require_agent_access(agent_id, user=user, as_user=as_user, server=server)
    try:
        return await qr_bind.wecom_qr_generate()
    except HTTPException:
        raise
    except Exception as exc:
        logger.exception("Failed to fetch WeCom QR code")
        raise HTTPException(status_code=502, detail=f"Failed to fetch QR code: {exc}") from exc


@router.post("/agents/{agent_id}/channels/wecom/qrcode/poll")
async def wecom_qrcode_poll(
    agent_id: str,
    as_user: int | None = None,
    scode: str = Body(..., embed=True),
    user: Any = Depends(require_permission("channels")),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Poll WeCom QR scan result."""
    _require_agent_access(agent_id, user=user, as_user=as_user, server=server)
    scode = _sanitize_token(scode, "scode")
    try:
        return await qr_bind.wecom_qr_poll(scode)
    except HTTPException:
        raise
    except Exception as exc:
        logger.exception("Failed to poll WeCom QR result")
        raise HTTPException(status_code=502, detail=f"Failed to poll QR result: {exc}") from exc


# ─── QQ Bot QR code ─────────────────────────────────────────────────────────


@router.post(
    "/agents/{agent_id}/channels/qq/qrcode/generate",
    summary="Generate a QQ Bot binding QR code",
)
async def qq_qrcode_generate(
    agent_id: str,
    as_user: int | None = None,
    user: Any = Depends(require_permission("channels")),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Create an in-memory QQ Bot binding session and return its QR target URL."""
    _require_agent_access(agent_id, user=user, as_user=as_user, server=server)
    try:
        return await qr_bind.qq_qr_generate(f"api:{agent_id}")
    except Exception as exc:
        logger.exception("Failed to fetch QQ Bot QR code")
        raise HTTPException(
            status_code=502, detail=f"Failed to fetch QQ Bot QR code: {exc}"
        ) from exc


@router.post(
    "/agents/{agent_id}/channels/qq/qrcode/poll",
    summary="Poll a QQ Bot binding QR code",
)
async def qq_qrcode_poll(
    agent_id: str,
    as_user: int | None = None,
    qrcode_token: str = Body(..., embed=True),
    user: Any = Depends(require_permission("channels")),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Poll the active QQ Bot binding task and return credentials after confirmation."""
    _require_agent_access(agent_id, user=user, as_user=as_user, server=server)
    qrcode_token = _sanitize_token(qrcode_token, "qrcode_token")
    try:
        return await qr_bind.qq_qr_poll(f"api:{agent_id}", qrcode_token)
    except Exception as exc:
        logger.exception("Failed to poll QQ Bot QR result")
        raise HTTPException(
            status_code=502, detail=f"Failed to poll QQ Bot QR result: {exc}"
        ) from exc


# ─── WeChat (Weixin) QR code ─────────────────────────────────────────────────


def _get_weixin_qr_login() -> Any:
    """Import WeixinQRLogin lazily from octop-gateway weixin channel."""
    try:
        from octop_gateway.channels.weixin.login_qr import WeixinQRLogin

        return WeixinQRLogin
    except ImportError:
        raise HTTPException(
            status_code=501,
            detail="WeChat QR login requires octop-gateway with weixin channel support.",
        ) from None


@router.post("/agents/{agent_id}/channels/weixin/qrcode/generate")
async def weixin_qrcode_generate(
    agent_id: str,
    as_user: int | None = None,
    user: Any = Depends(require_permission("channels")),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Generate WeChat iLink Bot QR code."""
    _require_agent_access(agent_id, user=user, as_user=as_user, server=server)
    cls = _get_weixin_qr_login()
    try:
        login = cls()
        result = await login.fetch_qr_code()
        return {
            "qrcode_token": result.qrcode,
            "qrcode_url": result.qrcode_img_content,
        }
    except HTTPException:
        raise
    except Exception as exc:
        logger.exception("Failed to fetch WeChat QR code")
        raise HTTPException(
            status_code=502, detail=f"Failed to fetch WeChat QR code: {exc}"
        ) from exc


@router.post("/agents/{agent_id}/channels/weixin/qrcode/poll")
async def weixin_qrcode_poll(
    agent_id: str,
    as_user: int | None = None,
    qrcode_token: str = Body(..., embed=True),
    user: Any = Depends(require_permission("channels")),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Poll WeChat QR scan result (single long-poll, ~40s)."""
    _require_agent_access(agent_id, user=user, as_user=as_user, server=server)
    qrcode_token = _sanitize_token(qrcode_token, "qrcode_token")
    cls = _get_weixin_qr_login()
    try:
        login = cls()
        result = await asyncio.wait_for(
            login.wait_for_login(qrcode_token),
            timeout=40.0,
        )
    except TimeoutError:
        return {"status": "wait"}
    except HTTPException:
        raise
    except Exception as exc:
        logger.exception("Failed to poll WeChat QR result")
        raise HTTPException(
            status_code=502, detail=f"Failed to poll WeChat QR result: {exc}"
        ) from exc

    if not result.connected:
        return {"status": "error", "message": result.message}

    return {
        "status": "success",
        "account_id": result.account_id,
        "token": result.bot_token,
        "base_url": result.base_url,
    }


# ─── Feishu Bot Creator ──────────────────────────────────────────────────────

# One scan per agent. A second start does not kill it: switching the drawer
# used to restart the subprocess and drop the device code after the app existed.
_feishu_creator_states: dict[str, dict[str, Any]] = {}
_FEISHU_BIND_ATTEMPTS = 3


def _get_feishu_state(agent_id: str) -> dict[str, Any]:
    if agent_id not in _feishu_creator_states:
        _feishu_creator_states[agent_id] = {
            "proc": None,
            "lines": [],
            "pending": bytearray(),
            "lock": asyncio.Lock(),
            "generation": 0,
            "channel_id": None,
            "user_id": None,
            "bind_attempts": 0,
            "watch": None,
        }
    return _feishu_creator_states[agent_id]


def _creator_still_running(proc: Any) -> bool:
    if proc is None:
        return False
    try:
        return proc.poll() is None
    except Exception:
        return False


def _split_creator_lines(pending: bytearray, *, flush: bool) -> list[dict[str, Any]]:
    """Parse complete JSON lines, keeping a trailing partial line in *pending*."""
    text = bytes(pending).decode("utf-8", errors="replace")
    if not flush and "\n" not in text:
        return []
    if flush:
        pending.clear()
        chunk = text
    else:
        done, _sep, rest = text.rpartition("\n")
        pending[:] = rest.encode("utf-8")
        chunk = done
    return parse_json_lines(chunk.encode("utf-8"))


def _drain_creator_stdout(proc: Any, pending: bytearray) -> list[dict[str, Any]]:
    stdout = getattr(proc, "stdout", None)
    if stdout is None:
        return []
    pending.extend(read_available_bytes(stdout))
    exited = not _creator_still_running(proc)
    if exited:
        try:
            rest = stdout.read()
        except Exception:
            rest = b""
        if rest:
            pending.extend(rest)
    return _split_creator_lines(pending, flush=exited)


def _feishu_finish_fields(
    lines: list[dict[str, Any]],
) -> tuple[str | None, str | None, str | None, str | None]:
    qr_url, app_id, app_secret = extract_feishu_credentials(lines)
    open_id: str | None = None
    for ev in lines:
        if ev.get("action") != "finish" or ev.get("level") != "success":
            continue
        data = ev.get("data")
        if not isinstance(data, dict):
            continue
        raw = data.get("open_id")
        if isinstance(raw, str) and raw.strip():
            open_id = raw.strip()
    app_id_text = str(app_id).strip() if isinstance(app_id, str) and app_id.strip() else None
    secret_text = (
        str(app_secret).strip() if isinstance(app_secret, str) and app_secret.strip() else None
    )
    return qr_url, app_id_text, secret_text, open_id


def _existing_feishu_open_id(server: Any, agent_id: str) -> str | None:
    rows = server.app_runtime.gateway.list_channels(agent_id)
    for row in rows:
        if getattr(row, "kind", None) != "feishu":
            continue
        try:
            parsed = json.loads(getattr(row, "config_json", None) or "{}")
        except json.JSONDecodeError:
            continue
        if isinstance(parsed, dict):
            raw = parsed.get("open_id")
            if isinstance(raw, str) and raw.strip():
                return raw.strip()
    return None


def _keep_feishu_open_id(server: Any, agent_id: str, config: dict[str, Any]) -> dict[str, Any]:
    """A scan bind stores open_id; a later client save that omits it must not wipe it."""
    if isinstance(config.get("open_id"), str) and str(config["open_id"]).strip():
        return config
    kept = _existing_feishu_open_id(server, agent_id)
    if not kept:
        return config
    merged = dict(config)
    merged["open_id"] = kept
    return merged


async def _bind_scanned_feishu(
    server: Any,
    agent_id: str,
    user_id: int,
    app_id: str,
    app_secret: str,
    open_id: str | None,
) -> Any:
    """Create or enable this agent's Feishu channel with the scanned credentials."""
    from octop.infra.gateway.gateway import ChannelCreateSpec  # noqa: PLC0415
    from octop.infra.utils.ulid import new_ulid as _new_ulid  # noqa: PLC0415

    gateway = server.app_runtime.gateway
    incoming: dict[str, Any] = {
        "app_id": app_id,
        "app_secret": app_secret,
    }
    if open_id:
        incoming["open_id"] = open_id
    existing = next(
        (row for row in gateway.list_channels(agent_id) if getattr(row, "kind", None) == "feishu"),
        None,
    )
    if existing is None:
        created = {
            **incoming,
            "response_mode": "stream",
            "show_thinking": False,
            "show_tool_hints": False,
        }
        return await gateway.create_channel(
            ChannelCreateSpec(
                channel_id=_new_ulid(),
                agent_id=agent_id,
                user_id=user_id,
                kind="feishu",
                name="feishu",
                config=created,
            )
        )
    try:
        old = json.loads(getattr(existing, "config_json", None) or "{}")
    except json.JSONDecodeError:
        old = {}
    merged = dict(old) if isinstance(old, dict) else {}
    merged.update(incoming)
    merged.setdefault("response_mode", "stream")
    merged.setdefault("show_thinking", False)
    merged.setdefault("show_tool_hints", False)
    row = await gateway.update_channel(
        existing.channel_id,
        config_json=json.dumps(merged),
        enabled=1,
    )
    return row if row is not None else existing


async def _watch_feishu_creator(agent_id: str, generation: int, server: Any) -> None:
    """Read the scan subprocess and bind the channel as soon as credentials arrive."""
    state = _get_feishu_state(agent_id)
    try:
        while True:
            async with state["lock"]:
                if state["generation"] != generation:
                    return
                proc = state["proc"]
                if proc is None:
                    return
                drained = await asyncio.to_thread(_drain_creator_stdout, proc, state["pending"])
                state["lines"].extend(drained)
                lines = list(state["lines"])
                exited = not _creator_still_running(proc)
                user_id = state["user_id"]
                already = state["channel_id"]
                attempts = int(state["bind_attempts"])
            _qr, app_id, app_secret, open_id = _feishu_finish_fields(lines)
            if (
                already is None
                and app_id
                and app_secret
                and isinstance(user_id, int)
                and attempts < _FEISHU_BIND_ATTEMPTS
            ):
                async with state["lock"]:
                    if state["generation"] != generation:
                        return
                    state["bind_attempts"] = attempts + 1
                try:
                    row = await _bind_scanned_feishu(
                        server, agent_id, user_id, app_id, app_secret, open_id
                    )
                except Exception:
                    logger.exception("Feishu scan bind failed agent=%s", agent_id)
                else:
                    async with state["lock"]:
                        if state["generation"] == generation:
                            state["channel_id"] = row.channel_id
                    logger.info(
                        "Feishu app bound channel=%s agent=%s app_id=%s",
                        row.channel_id,
                        agent_id,
                        app_id,
                    )
            if exited:
                if not app_id:
                    logger.info("Feishu bot creator exited without credentials agent=%s", agent_id)
                return
            await asyncio.sleep(0.4)
    except Exception:
        logger.exception("Feishu bot creator watch failed agent=%s", agent_id)


def _schedule_feishu_watch(agent_id: str, generation: int, server: Any, proc: Any) -> None:
    stdout = getattr(proc, "stdout", None)
    fileno = getattr(stdout, "fileno", None)
    if not callable(fileno):
        return
    try:
        pipe = fileno()
    except Exception:
        return
    if not isinstance(pipe, int):
        return
    state = _get_feishu_state(agent_id)
    previous = state.get("watch")
    if previous is not None and hasattr(previous, "cancel"):
        previous.cancel()
    task = asyncio.create_task(
        _watch_feishu_creator(agent_id, generation, server),
        name=f"feishu-scan-{agent_id}",
    )
    state["watch"] = task


@router.post("/agents/{agent_id}/channels/feishu/bot-creator/start")
async def feishu_bot_creator_start(
    agent_id: str,
    as_user: int | None = None,
    body: dict[str, Any] = Body(default=None),
    user: Any = Depends(require_permission("channels")),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Start the Feishu bot creator subprocess.

    A scan that is already waiting is left running. Pass ``replace`` to cancel
    it and show a new QR code.
    """
    _require_agent_access(agent_id, user=user, as_user=as_user, server=server)
    state = _get_feishu_state(agent_id)
    parsed = _parse_bot_creator_body(FeishuBotCreatorStartBody, body)
    assert isinstance(parsed, FeishuBotCreatorStartBody)
    if parsed.avatar_url:
        _sanitize_subprocess_arg(parsed.avatar_url, "avatar_url")
    if parsed.greeting:
        _sanitize_subprocess_arg(parsed.greeting, "greeting")

    async with state["lock"]:
        current = state["proc"]
        if _creator_still_running(current) and not parsed.replace:
            logger.info(
                "Feishu bot creator already running for agent %s, pid=%s",
                agent_id,
                current.pid,
            )
            return {"status": "started", "pid": current.pid}
        if _creator_still_running(current):
            current.kill()
            await asyncio.to_thread(current.wait, 5)
        state["generation"] = int(state["generation"]) + 1
        generation = int(state["generation"])
        state["proc"] = None
        state["lines"] = []
        state["pending"] = bytearray()
        state["channel_id"] = None
        state["bind_attempts"] = 0
        state["user_id"] = _acting_user_id(user, as_user)

    target_platform = parsed.platform
    avatar_url = parsed.avatar_url
    greeting = parsed.greeting

    script_path = _bot_creator_script("feishu_bot_creator.py")
    cmd = [sys.executable, script_path, "create", "--platform", target_platform]
    if avatar_url:
        cmd.extend(["--avatar-url", avatar_url])
    if greeting:
        cmd.extend(["--greeting", greeting])

    try:
        proc = subprocess.Popen(
            cmd,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            env={
                **os.environ,
                "PYTHONUNBUFFERED": "1",
                "OCTOP_FEISHU_CREATOR_SCOPE": agent_id,
            },
            shell=False,
        )
    except Exception as exc:
        logger.exception("Failed to start feishu bot creator for agent %s", agent_id)
        raise HTTPException(status_code=500, detail=f"Failed to start creator: {exc}") from exc

    async with state["lock"]:
        if state["generation"] != generation:
            proc.kill()
            return {"status": "started", "pid": proc.pid}
        state["proc"] = proc
    _schedule_feishu_watch(agent_id, generation, server, proc)
    logger.info("Feishu bot creator started for agent %s, pid=%s", agent_id, proc.pid)
    return {"status": "started", "pid": proc.pid}


@router.post("/agents/{agent_id}/channels/feishu/bot-creator/poll")
async def feishu_bot_creator_poll(
    agent_id: str,
    as_user: int | None = None,
    user: Any = Depends(require_permission("channels")),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Poll feishu bot creator progress. The channel is bound server-side."""
    _require_agent_access(agent_id, user=user, as_user=as_user, server=server)
    state = _get_feishu_state(agent_id)

    async with state["lock"]:
        proc = state["proc"]
        if proc is None and not state["lines"]:
            return {"status": "not_started", "events": []}
        # Tests and a watcher that never started still need a direct read.
        if state.get("watch") is None and proc is not None:
            drained = await asyncio.to_thread(_drain_creator_stdout, proc, state["pending"])
            state["lines"].extend(drained)
        lines = list(state["lines"])
        return_code = proc.poll() if proc is not None else None
        channel_id = state["channel_id"]

    finished = isinstance(return_code, int)
    status = "running"
    if finished:
        status = "finished" if return_code == 0 else "failed"
    elif channel_id:
        status = "finished"
    qr_url, app_id, app_secret, open_id = _feishu_finish_fields(lines)
    return {
        "status": status,
        "events": lines,
        "qr_url": qr_url,
        "app_id": app_id,
        "app_secret": app_secret,
        "open_id": open_id,
        "channel_id": channel_id,
        "return_code": return_code if finished else None,
    }


@router.post("/agents/{agent_id}/channels/feishu/bot-creator/stop")
async def feishu_bot_creator_stop(
    agent_id: str,
    as_user: int | None = None,
    user: Any = Depends(require_permission("channels")),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Detach the UI from the scan. Closing the drawer must not drop the device code."""
    _require_agent_access(agent_id, user=user, as_user=as_user, server=server)
    state = _get_feishu_state(agent_id)

    async with state["lock"]:
        proc = state["proc"]
        if _creator_still_running(proc):
            return {"status": "detached"}
        state["proc"] = None
        state["lines"] = []
        state["pending"] = bytearray()
    return {"status": "not_running" if proc is None else "stopped"}


# ─── YuanBao Bot Creator ─────────────────────────────────────────────────────

_yuanbao_creator_states: dict[str, dict[str, Any]] = {}


def _get_yuanbao_state(agent_id: str) -> dict[str, Any]:
    if agent_id not in _yuanbao_creator_states:
        _yuanbao_creator_states[agent_id] = {
            "proc": None,
            "lines": [],
            "lock": asyncio.Lock(),
        }
    return _yuanbao_creator_states[agent_id]


@router.post("/agents/{agent_id}/channels/yuanbao/bot-creator/start")
async def yuanbao_bot_creator_start(
    agent_id: str,
    as_user: int | None = None,
    body: dict[str, Any] = Body(default=None),
    user: Any = Depends(require_permission("channels")),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Start the YuanBao bot creator subprocess."""
    _require_agent_access(agent_id, user=user, as_user=as_user, server=server)
    state = _get_yuanbao_state(agent_id)

    async with state["lock"]:
        proc = state["proc"]
        if proc is not None and proc.poll() is None:
            proc.kill()
            await asyncio.to_thread(proc.wait, 5)
        state["proc"] = None
        state["lines"] = []

    parsed = _parse_bot_creator_body(YuanbaoBotCreatorStartBody, body)
    assert isinstance(parsed, YuanbaoBotCreatorStartBody)
    instance_id = parsed.instance_id
    ip_addr = parsed.ip

    if instance_id:
        _sanitize_instance_id(instance_id)
    if ip_addr:
        _sanitize_ip_address(ip_addr)

    script_path = _bot_creator_script("yuanbao_bot_creator.py")

    cmd = [sys.executable, script_path, "create"]
    if instance_id:
        cmd.append(instance_id)
        if ip_addr:
            cmd.append(ip_addr)

    try:
        proc = subprocess.Popen(
            cmd,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            bufsize=1,
            universal_newlines=True,
            env={**os.environ, "PYTHONUNBUFFERED": "1"},
            shell=False,
        )
        async with state["lock"]:
            state["proc"] = proc
        logger.info("YuanBao bot creator started for agent %s, pid=%s", agent_id, proc.pid)
        return {"status": "started", "pid": proc.pid}
    except Exception as exc:
        logger.exception("Failed to start yuanbao bot creator for agent %s", agent_id)
        raise HTTPException(status_code=500, detail=f"Failed to start creator: {exc}") from exc


@router.post("/agents/{agent_id}/channels/yuanbao/bot-creator/poll")
async def yuanbao_bot_creator_poll(
    agent_id: str,
    as_user: int | None = None,
    user: Any = Depends(require_permission("channels")),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Poll YuanBao bot creator subprocess for new output."""
    _require_agent_access(agent_id, user=user, as_user=as_user, server=server)
    state = _get_yuanbao_state(agent_id)

    async with state["lock"]:
        proc = state["proc"]
        if proc is None:
            return {"status": "not_started", "events": []}

        new_lines = await asyncio.to_thread(parse_subprocess_json_lines, proc)
        state["lines"].extend(new_lines)

        return_code = proc.poll()
        finished = return_code is not None

        if finished and proc.stdout:
            remaining = proc.stdout.read()
            if remaining:
                for line in remaining.strip().split("\n"):
                    line = line.strip()
                    if line:
                        try:
                            data = json.loads(line)
                            new_lines.append(data)
                            state["lines"].append(data)
                        except json.JSONDecodeError:
                            new_lines.append(
                                {"action": "log", "level": "info", "step": "raw", "message": line}
                            )

        status = "running"
        if finished:
            status = "finished" if return_code == 0 else "failed"

        scan_code = None
        scan_url = None
        app_key = None
        app_secret = None
        for ev in state["lines"]:
            if ev.get("action") == "scan_code":
                scan_code = ev.get("scan_code")
                scan_url = ev.get("scan_url")
            if ev.get("action") == "finish" and ev.get("level") == "success":
                data = ev.get("data", {})
                app_key = data.get("app_key")
                app_secret = data.get("app_secret")

        return {
            "status": status,
            "events": new_lines,
            "scan_code": scan_code,
            "scan_url": scan_url,
            "app_key": app_key,
            "app_secret": app_secret,
            "return_code": return_code,
        }


@router.post("/agents/{agent_id}/channels/yuanbao/bot-creator/stop")
async def yuanbao_bot_creator_stop(
    agent_id: str,
    as_user: int | None = None,
    user: Any = Depends(require_permission("channels")),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Stop the YuanBao bot creator subprocess."""
    _require_agent_access(agent_id, user=user, as_user=as_user, server=server)
    state = _get_yuanbao_state(agent_id)

    async with state["lock"]:
        proc = state["proc"]
        if proc is None:
            return {"status": "not_running"}
        if proc.poll() is None:
            proc.kill()
            await asyncio.to_thread(proc.wait, 5)
        state["proc"] = None
        state["lines"] = []
    return {"status": "stopped"}


# ─── WhatsApp Self-Hosted Bridge QR Login & Platform Webhooks ────────────────


@router.post("/agents/{agent_id}/channels/whatsapp/qrcode/generate")
async def whatsapp_bridge_qrcode_generate(
    agent_id: str,
    body: WhatsAppBridgeQrBody,
    as_user: int | None = None,
    user: Any = Depends(require_permission("channels")),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Fetch or start a login QR code from a self-hosted WAHA or Evolution API bridge."""
    _require_agent_access(agent_id, user=user, as_user=as_user, server=server)
    from octop_gateway.channels.whatsapp import fetch_whatsapp_bridge_qr  # noqa: PLC0415

    try:
        return await fetch_whatsapp_bridge_qr(
            body.bridge_url,
            provider=body.provider,
            session_name=body.session_name,
            api_key=body.bridge_api_key,
        )
    except Exception as exc:
        logger.warning("Failed to fetch WhatsApp bridge QR code for agent %s: %s", agent_id, exc)
        raise HTTPException(
            status_code=502, detail=f"WhatsApp bridge QR fetch failed: {exc}"
        ) from exc


@router.post("/agents/{agent_id}/channels/whatsapp/qrcode/poll")
async def whatsapp_bridge_qrcode_poll(
    agent_id: str,
    body: WhatsAppBridgeQrBody,
    as_user: int | None = None,
    user: Any = Depends(require_permission("channels")),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Poll the connection status of a self-hosted WAHA or Evolution API WhatsApp session."""
    _require_agent_access(agent_id, user=user, as_user=as_user, server=server)
    from octop_gateway.channels.whatsapp import check_whatsapp_bridge_status  # noqa: PLC0415

    try:
        return await check_whatsapp_bridge_status(
            body.bridge_url,
            provider=body.provider,
            session_name=body.session_name,
            api_key=body.bridge_api_key,
        )
    except Exception as exc:
        logger.warning("Failed to poll WhatsApp bridge status for agent %s: %s", agent_id, exc)
        raise HTTPException(
            status_code=502, detail=f"WhatsApp bridge status poll failed: {exc}"
        ) from exc


def _resolve_live_webhook_channel(server: Any, channel_id: str, expected_kind: str) -> Any:
    gw = server.app_runtime.gateway
    manager = gw.channel_manager
    channel = manager.get_channel(channel_id) if manager is not None else None
    if channel is None or getattr(channel, "channel_type", "") != expected_kind:
        raise HTTPException(status_code=404, detail=f"Active {expected_kind} channel not found")
    return channel


@router.get("/channels/webhook/whatsapp/{channel_id}")
async def whatsapp_webhook_verify(
    channel_id: str,
    hub_mode: str = Query(default="", alias="hub.mode"),
    hub_verify_token: str = Query(default="", alias="hub.verify_token"),
    hub_challenge: str = Query(default="", alias="hub.challenge"),
    server: Any = Depends(get_server),
) -> PlainTextResponse:
    """Verify Meta WhatsApp Cloud API GET webhook subscription challenge."""
    channel = _resolve_live_webhook_channel(server, channel_id, "whatsapp")
    verifier = getattr(channel, "verify_webhook_challenge", None)
    challenge = (
        verifier(hub_mode, hub_verify_token, hub_challenge, require_token=True)
        if callable(verifier)
        else None
    )
    if challenge is None:
        raise HTTPException(status_code=403, detail="WhatsApp webhook verification failed")
    return PlainTextResponse(content=str(challenge))


@router.post("/channels/webhook/whatsapp/{channel_id}")
async def whatsapp_webhook_ingest(
    channel_id: str,
    request: Request,
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Ingest inbound WhatsApp webhook events (Meta Cloud API, WAHA, or Evolution API)."""
    channel = _resolve_live_webhook_channel(server, channel_id, "whatsapp")
    raw_body = await request.body()
    verify_req = getattr(channel, "verify_webhook_request", None)
    if callable(verify_req):
        if not verify_req(request.headers, raw_body, require_secret=True):
            raise HTTPException(status_code=403, detail="Invalid WhatsApp webhook authentication")
    else:
        sig_header = request.headers.get("X-Hub-Signature-256", "")
        sig_verifier = getattr(channel, "verify_webhook_signature", None)
        if not callable(sig_verifier) or not sig_verifier(
            sig_header, raw_body, require_secret=True
        ):
            raise HTTPException(status_code=403, detail="Invalid WhatsApp webhook signature")

    try:
        payload = json.loads(raw_body.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise HTTPException(status_code=400, detail="Invalid JSON payload") from exc

    extractor = getattr(channel, "extract_webhook_messages", None)
    events = extractor(payload) if callable(extractor) else []
    for ev in events:
        if hasattr(channel, "note_inbound"):
            channel.note_inbound()
        channel.enqueue(ev)
    return {"ok": True, "enqueued": len(events)}


@router.post("/channels/webhook/slack/{channel_id}")
async def slack_webhook_ingest(
    channel_id: str,
    request: Request,
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Ingest Slack HTTP Events API webhooks (url_verification + event_callback)."""
    channel = _resolve_live_webhook_channel(server, channel_id, "slack")
    raw_body = await request.body()
    timestamp = request.headers.get("X-Slack-Request-Timestamp", "")
    signature = request.headers.get("X-Slack-Signature", "")
    sig_verifier = getattr(channel, "verify_signature", None)
    if not callable(sig_verifier) or not sig_verifier(
        timestamp, signature, raw_body, require_secret=True
    ):
        raise HTTPException(status_code=403, detail="Invalid Slack webhook signature")

    try:
        payload = json.loads(raw_body.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise HTTPException(status_code=400, detail="Invalid JSON payload") from exc

    handler = getattr(channel, "handle_webhook_payload", None)
    if callable(handler):
        challenge_resp = handler(payload)
        if challenge_resp is not None:
            return cast(dict[str, Any], challenge_resp)
    return {"ok": True}
