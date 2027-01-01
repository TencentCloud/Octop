"""CLI channel discovery and interactive form rendering."""

from __future__ import annotations

import json
import locale
import re
from typing import Any

import click

from octop.cli.support import prompts
from octop.i18n import normalize_locale, tr
from octop.infra.gateway.channels.catalog import (
    BRIDGE_FIELDS,
    BUILTINS,
    CATALOG,
    CLOUD_FIELDS,
    ID_FIELDS,
    secret_names,
    sensitive_url,
)
from octop.infra.utils.paths import PathLayout
from octop.infra.utils.secret_fields import is_secret_field

QR_KINDS = ("qq", "wecom", "weixin", "dingtalk", "yuanbao", "whatsapp", "feishu")


def msg(key: str, **values: object) -> str:
    return tr(f"channel_cli.{key}", normalize_locale(locale.getlocale()[0]), **values)


def plugin_fields() -> dict[str, list[dict[str, Any]]]:
    from octop_harness.plugins.registry import PluginRegistry

    from octop.cli.support.db import open_cli_services
    from octop.infra.agents.plugins.manager import PluginManager
    from octop.infra.gateway.plugin_channels import apply_plugin_channels

    paths = PathLayout.from_env()
    if not paths.root.exists():
        return {}
    manager = PluginManager(plugins_dir=paths.plugins_dir, config_path=paths.config)
    with open_cli_services() as svc:
        manager.attach_control_plane(svc.control_file_repo, svc.settings_repo)
        manager.load_installed(install_deps=False)
        infos = apply_plugin_channels(registry=PluginRegistry())
    return {item.kind: item.fields for item in infos}


def catalogue() -> dict[str, list[dict[str, Any]]]:
    return {
        **{k: CATALOG["fields"].get(k, []) for k in CATALOG["kinds"] if k in BUILTINS},
        **{k: [] for k in sorted(BUILTINS - set(CATALOG["kinds"]))},
        **plugin_fields(),
    }


def fields_for(kind: str) -> list[dict[str, Any]]:
    if kind in BUILTINS:
        return list(CATALOG["fields"].get(kind, []))
    fields = plugin_fields().get(kind)
    if fields is None:
        raise click.ClickException(msg("unknown", kind=kind))
    return fields


def parse_config(raw: str) -> dict[str, Any]:
    try:
        value = json.loads(click.get_text_stream("stdin").read() if raw == "-" else raw)
    except ValueError as exc:
        raise click.ClickException(msg("invalid", field="--config")) from exc
    if not isinstance(value, dict):
        raise click.ClickException(msg("invalid", field="--config"))
    return value


def _ask(field: dict[str, Any], current: Any) -> Any:
    key = field["name"]
    default = current if current is not None else field.get("defaultValue")
    label = key + (" *" if field.get("required") else "")
    if is_secret_field(key, extra_keys=secret_names([field])) or sensitive_url(current):
        return prompts.password(label + (" " + msg("keep") if current else ""))
    if field.get("type") == "switch":
        return prompts.confirm(label, default=bool(default))
    if field.get("options"):
        return prompts.select(label, choices=field["options"], default=default)
    if key in ID_FIELDS and isinstance(default, list):
        default = ", ".join(map(str, default))
    if field.get("type") == "json":
        # Plugin JSON may itself include nested secrets.
        raw = prompts.password(label + (" " + msg("keep") if current else ""))
        if raw:
            try:
                return json.loads(raw)
            except ValueError as exc:
                raise click.ClickException(msg("invalid", field=key)) from exc
        return None
    return prompts.text(label, default=str(default) if default is not None else "").strip()


def _qq_group(previous: dict[str, Any]) -> dict[str, Any]:
    group = {**CATALOG["qqGroup"], **previous}
    group["enabled"] = prompts.confirm("group_context.enabled", default=group["enabled"])
    if not group["enabled"]:
        return group
    visibility = prompts.select(
        "visibility",
        choices=["auto", "mention_only", "mention_recent", "all"],
        default=group["visibility"],
    )
    group["visibility"] = visibility
    group["activation"] = (
        prompts.select("activation", choices=["mention", "always"], default=group["activation"])
        if visibility == "all"
        else "mention"
    )
    group["history"] = "none" if visibility == "mention_only" else "recent"
    limit = prompts.text("history_limit", default=str(group["history_limit"]))
    if not limit.isdecimal():
        raise click.ClickException(msg("invalid", field="history_limit"))
    group["history_limit"] = int(limit)
    for key in ("owner_commands_only", "owner_tools_only", "clear_after_reply"):
        group[key] = prompts.confirm(key, default=group[key])
    owner_ids = group["owner_ids"]
    owners = prompts.text(
        "owner_ids", default=owner_ids if isinstance(owner_ids, str) else ", ".join(owner_ids)
    )
    group["owner_ids"] = list(dict.fromkeys(re.findall(r"[^\s,，]+", owners)))
    return group


def ask_fields(
    kind: str, fields: list[dict[str, Any]], stored: dict[str, Any], *, bridge_only: bool = False
) -> dict[str, Any]:
    if not fields:
        return parse_config(prompts.password(msg("raw")))
    result: dict[str, Any] = {}
    for field in fields:
        key = field["name"]
        if kind == "whatsapp":
            if bridge_only and key not in BRIDGE_FIELDS | {"provider"}:
                continue
            if key == "provider" and bridge_only:
                field = {**field, "options": ["waha", "evolution"], "defaultValue": "waha"}
            bridge = result.get("provider") in ("waha", "evolution")
            if key in (CLOUD_FIELDS if bridge else BRIDGE_FIELDS):
                continue
        if kind == "discord" and key == "allowed_channel_ids" and result.get("allow_all_channels"):
            continue
        if kind == "slack" and key == "reply_broadcast" and not result.get("reply_in_thread"):
            continue
        current = stored.get(
            key, field.get("legacyDefaultValue") if stored and not bridge_only else None
        )
        if field.get("options") and current not in field["options"]:
            current = None
        answer = _ask(field, current)
        if answer == "" and key in ID_FIELDS and current:
            answer = []
        if answer is not None and answer != "":
            result[key] = answer
    return result


def ask_options(kind: str, stored: dict[str, Any]) -> dict[str, Any]:
    result: dict[str, Any] = {}
    if kind == "qq":
        result["group_context"] = _qq_group(stored.get("group_context") or {})
    for key, default in CATALOG["display"].items():
        field = (
            {"name": key, "options": ["stream", "invoke"]}
            if key == "response_mode"
            else {"name": key, "type": "switch"}
        )
        result[key] = _ask(field, stored.get(key, default))
    return result
