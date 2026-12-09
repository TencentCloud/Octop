"""Channel form schema shared with the dashboard and offline configuration rules."""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

from octop_gateway.channels import ChannelKind

from octop.i18n import channel_probe_incomplete, tr
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.utils.secret_fields import (
    blank_secret,
    is_secret_field,
    merge_blank_secrets,
    redact_mapping,
)

CATALOG = json.loads(Path(__file__).with_name("catalog.json").read_text(encoding="utf-8"))
BUILTINS = frozenset(k.value for k in ChannelKind)
ID_FIELDS = {"allowed_channel_ids", "allowed_chat_ids", "allowed_user_ids"}
BRIDGE_FIELDS = {"bridge_url", "bridge_api_key", "session_name"}
CLOUD_FIELDS = {"access_token", "phone_number_id", "verify_token", "app_secret"}

# The dashboard uses Client ID/Secret for DingTalk. Keep old gateway keys editable.
_ALIASES = {
    "dingtalk": {"app_key": "client_id", "app_secret": "client_secret"},
    "qq": {"client_secret": "secret"},
    "discord": {"token": "bot_token"},
    "yuanbao": {
        "client_id": "app_key",
        "appKey": "app_key",
        "appId": "app_key",
        "client_secret": "app_secret",
        "appSecret": "app_secret",
    },
    "slack": {
        "token": "bot_token",
        "botToken": "bot_token",
        "appToken": "app_token",
        "signingSecret": "signing_secret",
    },
    "whatsapp": {
        "token": "access_token",
        "accessToken": "access_token",
        "phoneNumberId": "phone_number_id",
        "appSecret": "app_secret",
        "verifyToken": "verify_token",
        "bridgeUrl": "bridge_url",
        "bridgeApiKey": "bridge_api_key",
        "apiKey": "bridge_api_key",
        "api_key": "bridge_api_key",
    },
}


def create_defaults(kind: str) -> dict[str, Any]:
    defaults = dict(CATALOG["display"])
    if kind == "qq":
        defaults["group_context"] = {**CATALOG["qqGroup"], **CATALOG["newQqGroup"]}
    return defaults


def canonical_config(kind: str, config: dict[str, Any]) -> dict[str, Any]:
    out = dict(config)
    for alias, key in _ALIASES.get(kind, {}).items():
        if alias in out:
            value = out.pop(alias)
            if not out.get(key):
                out[key] = value
    return out


def secret_names(fields: list[dict[str, Any]]) -> set[str]:
    return {f["name"] for f in fields if f.get("type") == "password" or f.get("secret")}


def sensitive_url(value: Any) -> bool:
    """A proxy can carry credentials in its authority even in a text field."""
    return (
        isinstance(value, str)
        and "://" in value
        and "@" in value.split("://", 1)[1].split("/", 1)[0]
    )


def public_config(
    config: dict[str, Any], fields: list[dict[str, Any]]
) -> tuple[dict[str, Any], list[str]]:
    """Also redact credentials nested in account lists and plugin objects."""
    extra = secret_names(fields)
    paths: list[str] = []

    def redact(value: Any, prefix: str) -> Any:
        if isinstance(value, list):
            return [redact(item, f"{prefix}{i}.") for i, item in enumerate(value)]
        if not isinstance(value, dict):
            return value
        private = extra | {key for key, item in value.items() if sensitive_url(item)}
        kept, present = redact_mapping(value, extra_keys=private)
        paths.extend(prefix + key for key in present)
        return {k: redact(v, f"{prefix}{k}.") for k, v in kept.items()}

    return redact(config, ""), paths


def merge_config(
    kind: str, stored: dict[str, Any], patch: dict[str, Any], fields: list[dict[str, Any]]
) -> dict[str, Any]:
    """Merge objects recursively. Arrays are replaced as a unit, never joined by index."""
    extra = secret_names(fields)

    def merge(old: dict[str, Any], new: dict[str, Any]) -> dict[str, Any]:
        result = {**old, **new}
        for key, value in new.items():
            if isinstance(value, dict) and isinstance(old.get(key), dict):
                result[key] = merge(old[key], value)
        return merge_blank_secrets(result, old, extra_keys=extra)

    patch = canonical_config(kind, patch)
    if (
        kind == "whatsapp"
        and "bridge_url" in patch
        and patch["bridge_url"] != stored.get("bridge_url")
        and stored.get("bridge_api_key")
        and blank_secret(patch.get("bridge_api_key"))
    ):
        # Never forward saved credentials to a replacement host.
        patch["bridge_api_key"] = None
    result = merge(canonical_config(kind, stored), patch)
    # The gateway prefers accounts[] over flat WeChat fields. Keep a single
    # scanned account in sync after editing its credentials in the manual form.
    if kind == "weixin" and "accounts" not in patch and result.get("accounts"):
        edits = {
            k: result[k] for k in ("token", "bot_uin", "base_url") if k in patch and k in result
        }
        if (
            edits
            and isinstance(result["accounts"], list)
            and len(result["accounts"]) == 1
            and isinstance(result["accounts"][0], dict)
        ):
            account = {**result["accounts"][0], **edits}
            if "bot_uin" in edits:
                account["account_id"] = edits["bot_uin"]
            result["accounts"] = [account]
    return result


def normalize_config(
    kind: str, config: dict[str, Any], fields: list[dict[str, Any]], locale: str
) -> dict[str, Any]:
    """Validate a complete draft before writing it or contacting a platform."""
    from octop.infra.gateway.channels.telegram_bridge import validate_telegram_config

    def invalid(key: str) -> OctopError:
        return OctopError(
            ErrorCode.CHANNEL_INVALID_CREDENTIALS, tr("channel_cli.invalid", locale, field=key)
        )

    out = dict(config)
    if out.get("response_mode", "stream") not in ("stream", "invoke"):
        raise invalid("response_mode")
    for display in ("show_thinking", "show_tool_hints"):
        if display in out and not isinstance(out[display], bool):
            raise invalid(display)
    required = {f["name"] for f in fields if f.get("required")}
    secrets = secret_names(fields)
    for field in fields:
        key = field["name"]
        if key not in out:
            continue
        value = out[key]
        if field.get("type") == "switch" and not isinstance(value, bool):
            raise invalid(key)
        if field.get("options") and value not in field["options"]:
            raise invalid(key)
        if kind in {"telegram", "discord"} and key in ID_FIELDS:
            ids = re.split(r"[\s,]+", value.strip()) if isinstance(value, str) else value
            pattern = r"-?[0-9]+" if key == "allowed_chat_ids" else r"[0-9]+"
            if not isinstance(ids, list) or any(
                not re.fullmatch(pattern, str(v)) for v in ids if v != ""
            ):
                raise invalid(key)
            out[key] = list(dict.fromkeys(str(v) for v in ids if v != ""))
        elif (
            key in required and field.get("type", "text") in ("text", "textarea")
        ) or is_secret_field(key, extra_keys=secrets):
            if not isinstance(value, str):
                raise invalid(key)
            out[key] = value.strip()
    if kind == "whatsapp":
        if "phone_number_id" in out and not isinstance(out["phone_number_id"], str):
            raise invalid("phone_number_id")
        bridge = out.get("provider") in ("waha", "evolution") or (
            "provider" not in out and out.get("bridge_url") and not out.get("phone_number_id")
        )
        if bridge:
            required.add("bridge_url")
            url = out.get("bridge_url")
            if url:
                try:
                    parsed = urlsplit(str(url))
                    if (
                        parsed.scheme not in ("http", "https")
                        or not parsed.hostname
                        or parsed.username is not None
                    ):
                        raise invalid("bridge_url")
                except ValueError as exc:
                    raise invalid("bridge_url") from exc
        else:
            required.update(("access_token", "phone_number_id"))
    if kind == "weixin" and "accounts" in out:
        accounts = out["accounts"]
        if (
            not isinstance(accounts, list)
            or not accounts
            or not all(
                isinstance(a, dict) and isinstance(a.get("token"), str) and a["token"].strip()
                for a in accounts
            )
        ):
            raise invalid("accounts")
        required.clear()
    missing = sorted(k for k in required if out.get(k) is None or not str(out[k]).strip())
    if missing:
        raise OctopError(
            ErrorCode.CHANNEL_INVALID_CREDENTIALS, channel_probe_incomplete(missing, locale)
        )
    if kind == "mqtt":
        if "port" in out:
            if (
                not re.fullmatch(r"[0-9]{1,5}", str(out["port"]))
                or not 1 <= int(out["port"]) <= 65535
            ):
                raise invalid("port")
            out["port"] = int(out["port"])
        if out.get("transport", "tcp") not in ("tcp", "websockets"):
            raise invalid("transport")
    if kind == "qq":
        if "group_context" in out and not isinstance(out["group_context"], dict):
            raise invalid("group_context")
        out["c2c_streaming"] = True
        out.pop("streaming", None)
        out.pop("show_progress", None)
    validate_telegram_config(kind, out)
    return out
