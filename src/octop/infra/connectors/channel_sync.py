"""Sync IM channel bindings (WeCom / Feishu / DingTalk) to managed CLI connectors.

When a user binds a supported IM channel with ``auto_enable_tools`` enabled:
1. Create or update a managed connector instance tagged with ``source_channel_id``
   in ``config_json`` (no schema migration needed).
2. If the host CLI is missing and the caller has ``connectors`` permission, kick
   off a deduplicated background CLI install.
3. Once the platform is ready (WeCom/Feishu: CLI installed; DingTalk: CLI
   installed + user authorized), idempotently attach the connector's
   ``mcp_server_name`` to the channel's owning agent ``mcp_servers``.
4. Disabling a channel leaves the connector untouched; deleting a channel
   detaches it from the agent and removes the managed connector instance.
"""

from __future__ import annotations

import contextlib
import json
import logging
from collections.abc import Callable
from typing import Any

from octop.i18n.domains.channel import channel_managed_connector_name, channel_platform_label
from octop.infra.connectors.builder import mcp_server_name, new_internal_token
from octop.infra.connectors.crypto import decrypt_credentials, encrypt_credentials
from octop.infra.connectors.gateway.cli_dirs import cleanup_creds_cli_dirs
from octop.infra.connectors.gateway.cli_install import (
    cli_install_status,
    get_cli_install_spec,
    start_background_cli_install,
)
from octop.infra.utils.locale import resolve_user_locale
from octop.infra.utils.ulid import new_ulid

logger = logging.getLogger(__name__)

CHANNEL_TO_CONNECTOR_KIND: dict[str, str] = {
    "wecom": "wecom-cli",
    "feishu": "feishu-cli",
    "dingtalk": "dingtalk-cli",
}

# Platforms that require an interactive user-account authorization after credentials are saved.
_REQUIRES_USER_AUTH_KINDS = frozenset({"dingtalk-cli"})
_MAX_DISPLAY_NAME_LEN = 64


def connector_kind_for_channel(channel_kind: str) -> str | None:
    return CHANNEL_TO_CONNECTOR_KIND.get(str(channel_kind or "").strip().lower())


def _parse_json_dict(raw: str | None) -> dict[str, Any]:
    if not raw:
        return {}
    try:
        parsed = json.loads(raw)
    except (ValueError, TypeError):
        return {}
    return parsed if isinstance(parsed, dict) else {}


def _parse_id_list(raw: str | None) -> list[str]:
    if not raw:
        return []
    try:
        parsed = json.loads(raw)
    except (ValueError, TypeError):
        return []
    if not isinstance(parsed, list):
        return []
    return [str(item).strip() for item in parsed if str(item).strip()]


def extract_channel_connector_creds(
    channel_kind: str, channel_config: dict[str, Any]
) -> dict[str, Any] | None:
    """Map channel config fields to the corresponding CLI connector credential payload."""
    kind = str(channel_kind or "").strip().lower()
    if kind == "wecom":
        bot_id = str(channel_config.get("bot_id") or "").strip()
        secret = str(channel_config.get("secret") or "").strip()
        if not bot_id or not secret:
            return None
        return {"bot_id": bot_id, "secret": secret}
    if kind == "feishu":
        app_id = str(channel_config.get("app_id") or "").strip()
        app_secret = str(channel_config.get("app_secret") or "").strip()
        if not app_id or not app_secret:
            return None
        return {"app_id": app_id, "app_secret": app_secret}
    if kind == "dingtalk":
        client_id = str(
            channel_config.get("client_id") or channel_config.get("app_key") or ""
        ).strip()
        client_secret = str(
            channel_config.get("client_secret") or channel_config.get("app_secret") or ""
        ).strip()
        if not client_id or not client_secret:
            return None
        return {"client_id": client_id, "client_secret": client_secret}
    return None


def find_managed_connector_for_channel(
    connector_repo: Any, *, user_id: int, channel_id: str
) -> Any | None:
    """Find the managed connector instance derived from *channel_id*."""
    for row in connector_repo.list_by_user(user_id):
        cfg = _parse_json_dict(getattr(row, "config_json", None))
        if cfg.get("source_channel_id") == channel_id:
            return row
    return None


def attach_connector_to_agent(
    *,
    agent_repo: Any,
    connector_repo: Any,
    agent_id: str,
    instance_id: str,
) -> bool:
    """Idempotently append the connector's MCP server name to ``agent.mcp_servers``."""
    inst = connector_repo.get(instance_id)
    if inst is None or inst.status != "active":
        return False
    agent = agent_repo.get(agent_id)
    if agent is None:
        return False
    cfg = _parse_json_dict(getattr(inst, "config_json", None))
    if cfg.get("auto_attached") is True:
        return False
    current = _parse_id_list(getattr(agent, "mcp_servers", None))
    server_name = str(inst.mcp_server_name)
    if server_name not in current:
        current.append(server_name)
        agent_repo.update_config(agent_id, mcp_servers=json.dumps(current, ensure_ascii=False))
    cfg["auto_attached"] = True
    connector_repo.update_config_json(instance_id, json.dumps(cfg, ensure_ascii=False))
    return True


def detach_connector_from_agent(
    *,
    agent_repo: Any,
    agent_id: str,
    server_name: str,
) -> bool:
    """Remove *server_name* from ``agent.mcp_servers`` if present."""
    agent = agent_repo.get(agent_id)
    if agent is None:
        return False
    current = _parse_id_list(getattr(agent, "mcp_servers", None))
    if server_name not in current:
        return False
    updated = [name for name in current if name != server_name]
    agent_repo.update_config(agent_id, mcp_servers=json.dumps(updated, ensure_ascii=False))
    return True


def _store_managed_credentials(repos: Any, *, instance_id: str, payload: dict[str, Any]) -> None:
    """Encrypt and store gateway connector credentials without constructing ConnectorService."""
    stored = dict(payload)
    row = repos.connector_repo.get(instance_id)
    existing = (
        decrypt_credentials(repos.secret_repo, row.credential_blob)
        if row is not None and row.credential_blob
        else {}
    )
    stored["internal_token"] = (
        existing.get("internal_token") or stored.get("internal_token") or new_internal_token()
    )
    stored["instance_id"] = instance_id
    blob = encrypt_credentials(repos.secret_repo, stored)
    repos.connector_repo.upsert_credentials(instance_id=instance_id, blob=blob, expires_at=None)


def get_managed_connector_summary(
    *,
    connector_repo: Any,
    user_id: int,
    channel_id: str,
) -> dict[str, Any] | None:
    """Return UI-friendly status summary for a channel's managed connector."""
    inst = find_managed_connector_for_channel(
        connector_repo, user_id=user_id, channel_id=channel_id
    )
    if inst is None:
        return None
    cfg = _parse_json_dict(getattr(inst, "config_json", None))
    auto_attached = bool(cfg.get("auto_attached"))
    try:
        cli = cli_install_status(inst.kind, include_version=False)
    except ValueError:
        cli = {
            "installed": False,
            "installing": False,
            "last_error": None,
            "install_command": "",
        }
    installed = bool(cli.get("installed"))
    installing = bool(cli.get("installing"))
    last_error = cli.get("last_error")

    if installing:
        status = "installing_cli"
    elif not installed:
        status = "failed" if last_error else "cli_missing"
    elif inst.kind in _REQUIRES_USER_AUTH_KINDS and not auto_attached:
        status = "awaiting_auth"
    else:
        status = "ready"

    return {
        "instance_id": inst.instance_id,
        "kind": inst.kind,
        "mcp_server_name": inst.mcp_server_name,
        "display_name": inst.display_name,
        "status": status,
        "auto_attached": auto_attached,
        "cli_installed": installed,
        "cli_installing": installing,
        "install_command": str(cli.get("install_command") or ""),
        "error": str(last_error) if last_error else None,
    }


def _clean_single_line(text: str) -> str:
    return " ".join(str(text or "").split())


def _truncate_text(text: str, max_len: int) -> str:
    if max_len <= 0:
        return ""
    if len(text) <= max_len:
        return text
    if max_len == 1:
        return text[:1]
    return text[: max_len - 1].rstrip() + "…"


def _join_with_suffix(
    base_name: str, suffix_text: str, max_len: int = _MAX_DISPLAY_NAME_LEN
) -> str:
    budget = max_len - len(suffix_text)
    if budget <= 0:
        return suffix_text[:max_len]
    return f"{_truncate_text(base_name, budget)}{suffix_text}"


def _unique_display_name(
    connector_repo: Any,
    *,
    user_id: int,
    base_name: str,
    channel_id: str,
    exclude_instance_id: str | None = None,
) -> str:
    """Avoid colliding with ``idx_connectors_user_display_name`` when multiple agents bind the same channel kind."""
    clean_base = _truncate_text(_clean_single_line(base_name), _MAX_DISPLAY_NAME_LEN)
    taken = {
        str(getattr(row, "display_name", "") or "")
        for row in connector_repo.list_by_user(user_id)
        if getattr(row, "instance_id", None) != exclude_instance_id
        and str(getattr(row, "kind", "") or "") != "custom-mcp"
    }
    if clean_base not in taken:
        return clean_base
    suffix = channel_id[-4:] if len(channel_id) >= 4 else channel_id
    candidate = _join_with_suffix(clean_base, f" ({suffix})")
    if candidate not in taken:
        return candidate
    for idx in range(2, 100):
        numbered = _join_with_suffix(clean_base, f" ({suffix}-{idx})")
        if numbered not in taken:
            return numbered
    return _join_with_suffix(clean_base, f" ({new_ulid()[-6:]})")


def _friendly_display_name(
    repos: Any,
    channel_row: Any,
    conn_kind: str,
    *,
    locale: str | None = None,
) -> str:
    """Build a localized ``<Agent> · <Platform>`` connector name (zh/en), bounded to 64 chars."""
    resolved_locale = (
        locale
        if locale
        else resolve_user_locale(
            user_repo=getattr(repos, "user_repo", None),
            user_id=getattr(channel_row, "user_id", 0),
            channel_type=str(getattr(channel_row, "kind", "") or ""),
        )
    )
    agent_name = ""
    agent_id = str(getattr(channel_row, "agent_id", "") or "").strip()
    if agent_id and getattr(repos, "agent_repo", None) is not None:
        agent = repos.agent_repo.get(agent_id)
        if agent is not None:
            agent_name = _clean_single_line(str(getattr(agent, "name", "") or ""))
    if agent_name:
        platform = channel_platform_label(channel_row.kind, resolved_locale)
        # Preserve the platform suffix when truncating very long agent names.
        max_agent_len = max(1, _MAX_DISPLAY_NAME_LEN - len(platform) - 3)
        bounded_agent = _truncate_text(agent_name, max_agent_len)
        return _truncate_text(
            channel_managed_connector_name(bounded_agent, channel_row.kind, resolved_locale),
            _MAX_DISPLAY_NAME_LEN,
        )
    raw_name = _clean_single_line(str(getattr(channel_row, "name", "") or ""))
    if raw_name and raw_name.lower() != str(getattr(channel_row, "kind", "") or "").strip().lower():
        return _truncate_text(raw_name, _MAX_DISPLAY_NAME_LEN)
    return _truncate_text(
        channel_platform_label(channel_row.kind, resolved_locale) or conn_kind,
        _MAX_DISPLAY_NAME_LEN,
    )


def sync_channel_connector(
    *,
    repos: Any,
    channel_row: Any,
    can_install_cli: bool = False,
    on_changed: Callable[[], None] | None = None,
    locale: str | None = None,
) -> dict[str, Any] | None:
    """Create or update the managed connector for a channel and trigger CLI install / attach."""
    conn_kind = connector_kind_for_channel(getattr(channel_row, "kind", ""))
    if conn_kind is None:
        return None
    channel_cfg = _parse_json_dict(getattr(channel_row, "config_json", None))
    existing = find_managed_connector_for_channel(
        repos.connector_repo,
        user_id=channel_row.user_id,
        channel_id=channel_row.channel_id,
    )
    if channel_cfg.get("auto_enable_tools") is False:
        if existing is not None:
            cfg = _parse_json_dict(getattr(existing, "config_json", None))
            detached = detach_connector_from_agent(
                agent_repo=repos.agent_repo,
                agent_id=channel_row.agent_id,
                server_name=existing.mcp_server_name,
            )
            if cfg.get("auto_attached") is True:
                cfg["auto_attached"] = False
                repos.connector_repo.update_config_json(
                    existing.instance_id, json.dumps(cfg, ensure_ascii=False)
                )
            if detached and on_changed is not None:
                with contextlib.suppress(Exception):
                    on_changed()
        return None
    creds = extract_channel_connector_creds(channel_row.kind, channel_cfg)
    if creds is None:
        return None

    source_channel_name = str(channel_row.name or conn_kind).strip() or conn_kind
    base_display_name = _friendly_display_name(repos, channel_row, conn_kind, locale=locale)

    if existing is None:
        instance_id = new_ulid()
        display_name = _unique_display_name(
            repos.connector_repo,
            user_id=channel_row.user_id,
            base_name=base_display_name,
            channel_id=channel_row.channel_id,
        )
        cfg = {
            "source_channel_id": channel_row.channel_id,
            "source_channel_name": source_channel_name,
            "auto_attach_agent_id": channel_row.agent_id,
            "auto_attached": False,
        }
        repos.connector_repo.create(
            instance_id=instance_id,
            user_id=channel_row.user_id,
            kind=conn_kind,
            display_name=display_name,
            mcp_server_name=mcp_server_name(conn_kind, instance_id),
            config_json=json.dumps(cfg, ensure_ascii=False),
        )
        _store_managed_credentials(repos, instance_id=instance_id, payload=creds)
    else:
        instance_id = existing.instance_id
        display_name = _unique_display_name(
            repos.connector_repo,
            user_id=channel_row.user_id,
            base_name=base_display_name,
            channel_id=channel_row.channel_id,
            exclude_instance_id=instance_id,
        )
        cfg = _parse_json_dict(getattr(existing, "config_json", None))
        cfg["source_channel_name"] = source_channel_name
        cfg.setdefault("auto_attach_agent_id", channel_row.agent_id)
        repos.connector_repo.update_config_json(instance_id, json.dumps(cfg, ensure_ascii=False))
        repos.connector_repo.update_metadata(instance_id, display_name=display_name)
        _store_managed_credentials(repos, instance_id=instance_id, payload=creds)

    def _maybe_attach_on_ready(install_result: dict[str, Any]) -> None:
        if not install_result.get("ok"):
            return
        if conn_kind in _REQUIRES_USER_AUTH_KINDS:
            return
        try:
            attached = attach_connector_to_agent(
                agent_repo=repos.agent_repo,
                connector_repo=repos.connector_repo,
                agent_id=channel_row.agent_id,
                instance_id=instance_id,
            )
            if attached and on_changed is not None:
                on_changed()
        except Exception:
            logger.warning(
                "channel_sync: post-install auto-attach failed for instance=%s",
                instance_id,
                exc_info=True,
            )

    spec = get_cli_install_spec(conn_kind)
    check_version = bool(spec is not None and spec.min_version)
    cli = cli_install_status(conn_kind, include_version=check_version)
    if cli.get("installed") and not cli.get("outdated"):
        if conn_kind not in _REQUIRES_USER_AUTH_KINDS:
            attach_connector_to_agent(
                agent_repo=repos.agent_repo,
                connector_repo=repos.connector_repo,
                agent_id=channel_row.agent_id,
                instance_id=instance_id,
            )
    elif can_install_cli:
        start_background_cli_install(
            conn_kind,
            on_complete=_maybe_attach_on_ready,
            upgrade=bool(cli.get("outdated")),
        )

    if on_changed is not None:
        with contextlib.suppress(Exception):
            on_changed()

    return get_managed_connector_summary(
        connector_repo=repos.connector_repo,
        user_id=channel_row.user_id,
        channel_id=channel_row.channel_id,
    )


def attach_pending_managed_connectors_for_kind(
    *,
    repos: Any,
    kind: str,
    user_id: int | None = None,
) -> set[int]:
    """Attach any channel-managed connectors of *kind* that were waiting on CLI installation.

    Returns the set of user IDs whose agent MCP server lists changed.
    """
    if kind in _REQUIRES_USER_AUTH_KINDS:
        return set()
    rows = (
        repos.connector_repo.list_by_user(user_id)
        if user_id is not None
        else repos.connector_repo.list_by_kind(kind)
    )
    touched_users: set[int] = set()
    for row in rows:
        if getattr(row, "kind", None) != kind or getattr(row, "status", None) != "active":
            continue
        cfg = _parse_json_dict(getattr(row, "config_json", None))
        if not cfg.get("source_channel_id") or cfg.get("auto_attached") is True:
            continue
        agent_id = str(cfg.get("auto_attach_agent_id") or "").strip()
        if not agent_id:
            continue
        if attach_connector_to_agent(
            agent_repo=repos.agent_repo,
            connector_repo=repos.connector_repo,
            agent_id=agent_id,
            instance_id=row.instance_id,
        ):
            touched_users.add(int(row.user_id))
    return touched_users


def on_connector_authorized(
    *,
    repos: Any,
    instance_id: str,
) -> bool:
    """Auto-attach a channel-managed connector once its user authorization completes."""
    inst = repos.connector_repo.get(instance_id)
    if inst is None:
        return False
    cfg = _parse_json_dict(getattr(inst, "config_json", None))
    agent_id = str(cfg.get("auto_attach_agent_id") or "").strip()
    if not agent_id or cfg.get("auto_attached") is True:
        return False
    return attach_connector_to_agent(
        agent_repo=repos.agent_repo,
        connector_repo=repos.connector_repo,
        agent_id=agent_id,
        instance_id=instance_id,
    )


def cleanup_channel_connector(
    *,
    repos: Any,
    channel_row: Any,
    on_changed: Callable[[], None] | None = None,
) -> None:
    """Detach and delete the managed connector derived from *channel_row*."""
    inst = find_managed_connector_for_channel(
        repos.connector_repo,
        user_id=channel_row.user_id,
        channel_id=channel_row.channel_id,
    )
    if inst is None:
        return
    cfg = _parse_json_dict(getattr(inst, "config_json", None))
    target_agent_id = str(cfg.get("auto_attach_agent_id") or channel_row.agent_id or "").strip()
    if target_agent_id:
        detach_connector_from_agent(
            agent_repo=repos.agent_repo,
            agent_id=target_agent_id,
            server_name=inst.mcp_server_name,
        )
    cli_creds: dict[str, Any] = {"instance_id": inst.instance_id}
    if inst.credential_blob:
        with contextlib.suppress(Exception):
            cli_creds = {
                **decrypt_credentials(repos.secret_repo, inst.credential_blob),
                "instance_id": inst.instance_id,
            }
    with contextlib.suppress(Exception):
        cleanup_creds_cli_dirs(inst.kind, cli_creds)
    repos.connector_repo.delete(inst.instance_id)
    if on_changed is not None:
        with contextlib.suppress(Exception):
            on_changed()
