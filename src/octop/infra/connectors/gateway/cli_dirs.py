"""Per-instance directories and process environment for connector CLIs."""

from __future__ import annotations

import os
import shutil
from pathlib import Path
from typing import Any

from octop.infra.utils.paths import PathLayout

_CLI_KINDS = frozenset({"feishu-cli", "wecom-cli", "agently-cli", "dingtalk-cli"})


def scrubbed_environ(*prefixes: str) -> dict[str, str]:
    """Process environment with whole CLI credential namespaces removed.

    Each official CLI then sets only the variables that belong to one
    connector instance. A host-level ``DWS_*``, ``LARKSUITE_CLI_*``,
    ``WECOM_CLI_*`` or ``AGENTLY_*`` value must not become another user's login.
    """
    return {key: value for key, value in os.environ.items() if not key.startswith(prefixes)}


def cli_instance_dirs(kind: str, creds: dict[str, Any]) -> tuple[Path, Path]:
    """Resolved config directory and its keychain directory for one instance."""
    config_dir = (
        PathLayout.from_env()
        .ensure_connector_cli_instance_dir(kind, resolve_cli_config_key(creds))
        .resolve()
    )
    return config_dir, ensure_instance_keychain_dir(config_dir)


def ensure_instance_keychain_dir(config_dir: Path) -> Path:
    """Absolute credential directory for one CLI instance, inside its config tree.

    ``dws`` and Linux ``lark-cli`` keep tokens outside the config directory, in a
    store shared by the OS user unless this path is set on every invocation.
    Nesting it here lets instance cleanup remove the tokens with the config.
    """
    out = (Path(config_dir) / "keychain").resolve()
    out.mkdir(parents=True, exist_ok=True)
    return out


def resolve_cli_config_key(creds: dict[str, Any]) -> str:
    """Return the CONFIG_DIR key for a connector CLI instance.

    Prefer ``cli_config_key``, then ``instance_id``. Never fall back to
    ``app_id`` / ``bot_id`` — those collide across users sharing one app/bot.
    """
    for field in ("cli_config_key", "instance_id"):
        val = str(creds.get(field) or "").strip()
        if val:
            return val
    raise ValueError("cli_config_key or instance_id is required for connector CLI isolation")


def cleanup_keys_for_creds(kind: str, creds: dict[str, Any]) -> set[str]:
    """Return CONFIG_DIR keys that may hold CLI state for these credentials."""
    keys: set[str] = set()
    if kind in {"feishu-cli", "agently-cli", "dingtalk-cli"}:
        for field in ("cli_config_key", "instance_id"):
            val = str(creds.get(field) or "").strip()
            if val:
                keys.add(val)
    elif kind == "wecom-cli":
        # bot_id: legacy dirs only (pre-isolation); do not use at runtime.
        for field in ("cli_config_key", "instance_id", "bot_id"):
            val = str(creds.get(field) or "").strip()
            if val:
                keys.add(val)
    return keys


def remove_connector_cli_dirs(kind: str, *keys: str, keep: set[str] | None = None) -> None:
    """Best-effort remove ``~/.octop/connector-cli/<kind>/<key>/`` trees."""
    if kind not in _CLI_KINDS:
        return
    retain = {str(k).strip() for k in (keep or set()) if str(k).strip()}
    layout = PathLayout.from_env()
    for raw in keys:
        key = str(raw or "").strip()
        if not key or key in retain:
            continue
        path = layout.connector_cli_instance_dir(kind, key)
        if path.is_dir():
            shutil.rmtree(path, ignore_errors=True)


def cleanup_creds_cli_dirs(
    kind: str,
    creds: dict[str, Any],
    *,
    keep: set[str] | None = None,
) -> None:
    keys = cleanup_keys_for_creds(kind, creds)
    remove_connector_cli_dirs(kind, *sorted(keys), keep=keep)
