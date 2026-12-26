"""Local channel configuration, embedded probes and live gateway status."""

from __future__ import annotations

import asyncio
import json
import locale
import os
from typing import Any
from urllib.parse import quote

import click

from octop.cli.support import channel_form as form
from octop.cli.support import prompts
from octop.cli.support.acting import resolve_cli_acting_user_id
from octop.cli.support.channel_form import msg
from octop.cli.support.ctx import json_output_enabled, require_agent
from octop.i18n import normalize_locale
from octop.infra.errors import OctopError
from octop.infra.gateway.channels.catalog import (
    BUILTINS,
    CATALOG,
    canonical_config,
    create_defaults,
    merge_config,
    normalize_config,
    public_config,
)


class _ChannelGroup(click.Group):
    def invoke(self, ctx: click.Context) -> Any:
        try:
            return super().invoke(ctx)
        except OctopError as exc:
            raise click.ClickException(exc.message) from exc


@click.group(cls=_ChannelGroup)
def channel() -> None:
    """Channel management commands."""


def _dump(data: Any) -> None:
    click.echo(json.dumps(data, ensure_ascii=False, indent=2))


def _existing(aid: str, cid: str, kind: str | None = None) -> dict[str, Any]:
    from octop.cli.support.offline_ops import get_channel_offline

    row = get_channel_offline(aid, cid)
    if kind and row["kind"] != kind:
        raise click.ClickException(msg("mismatch", kind=kind))
    row["config"] = canonical_config(row["kind"], row["config"])
    return row


def _public(row: dict[str, Any], fields: list[dict[str, Any]]) -> dict[str, Any]:
    cfg, keys = public_config(canonical_config(row["kind"], row["config"]), fields)
    return {**row, "config": cfg, "secrets_set": keys}


def _render(rows: list[dict[str, Any]], *, live: bool = False) -> None:
    from rich.console import Console
    from rich.table import Table
    from rich.text import Text

    if json_output_enabled():
        _dump(rows)
        return
    columns = ["id", "name", "kind", "enabled"]
    if live:
        columns += ["connected", "error", "updated_at"]
    table = Table(*columns)
    for row in rows:
        values = {**row, **(row.get("runtime") or {})}
        table.add_row(
            *(Text(str(values[k]) if values.get(k) is not None else "—") for k in columns)
        )
    Console().print(table)


@channel.command("kinds")
def kinds() -> None:
    """List built-in and installed plugin channel kinds."""
    rows = [
        {
            "kind": kind,
            "source": "builtin" if kind in BUILTINS else "plugin",
            "qr": kind in form.QR_KINDS,
        }
        for kind in form.catalogue()
    ]
    if json_output_enabled():
        _dump(rows)
    else:
        for row in rows:
            click.echo(f"{row['kind']:<14} {row['source']:<9} {'QR' if row['qr'] else ''}")


@channel.command("describe")
@click.argument("kind")
def describe(kind: str) -> None:
    """Show the channel form, defaults and conditional credentials."""
    kind = kind.strip().lower()
    fields = form.fields_for(kind)
    data: dict[str, Any] = {
        "kind": kind,
        "qr": kind in form.QR_KINDS,
        "fields": fields,
        "display": CATALOG["display"],
    }
    if kind == "qq":
        data["group_context"] = create_defaults(kind)["group_context"]
    if kind == "whatsapp":
        data["required_by_provider"] = {
            "cloud": ["access_token", "phone_number_id"],
            "waha": ["bridge_url"],
            "evolution": ["bridge_url"],
        }
    _dump(data)


@channel.command("list")
@click.option("--user", "as_user")
@click.option("--agent", "agent_id")
def list_channels(as_user: str | None, agent_id: str | None) -> None:
    """List configured channels for an agent."""
    from octop.cli.support.offline_ops import list_channels_offline

    aid = require_agent(agent_id)
    resolve_cli_acting_user_id(aid, as_user)
    rows = list_channels_offline(aid)
    _render([{k: v for k, v in row.items() if k != "config"} for row in rows])


@channel.command("status")
@click.argument("channel_id", required=False)
@click.option("--agent", "agent_id")
@click.option(
    "--server-url", envvar="OCTOP_SERVER_URL", default="http://127.0.0.1:8088", show_default=True
)
def status(agent_id: str | None, channel_id: str | None, server_url: str) -> None:
    """Read live connection status using OCTOP_ACCESS_TOKEN."""
    import httpx

    aid = require_agent(agent_id)
    token = os.getenv("OCTOP_ACCESS_TOKEN", "").strip()
    if not token:
        raise click.ClickException(msg("token"))
    try:
        response = httpx.get(
            f"{server_url.rstrip('/')}/api/agents/{quote(aid, safe='')}/channels",
            headers={
                "Authorization": f"Bearer {token}",
                "Accept-Language": normalize_locale(locale.getlocale()[0]),
            },
            timeout=15,
        )
        response.raise_for_status()
        data = response.json()
    except (ValueError, httpx.HTTPError) as exc:
        raise click.ClickException(msg("server")) from exc
    if not isinstance(data, list) or not all(isinstance(r, dict) for r in data):
        raise click.ClickException(msg("server"))
    rows = [
        {k: r[k] for k in ("id", "name", "kind", "enabled", "runtime") if k in r}
        for r in data
        if channel_id is None or r.get("id") == channel_id
    ]
    if channel_id and not rows:
        raise click.ClickException(msg("invalid", field="channel_id"))
    _render(rows, live=True)


@channel.command("get")
@click.option("--agent", "agent_id")
@click.argument("channel_id")
@click.option("--user", "as_user")
def get_channel(agent_id: str | None, channel_id: str, as_user: str | None) -> None:
    """Show saved config without secret values."""
    aid = require_agent(agent_id)
    resolve_cli_acting_user_id(aid, as_user)
    row = _existing(aid, channel_id)
    _dump(_public(row, form.fields_for(row["kind"])))


def _draft(
    kind: str, fields: list[dict[str, Any]], stored: dict[str, Any], patch: dict[str, Any]
) -> dict[str, Any]:
    config = merge_config(kind, stored, patch, fields)
    return normalize_config(kind, config, fields, normalize_locale(locale.getlocale()[0]))


def _save(
    aid: str,
    uid: int,
    kind: str,
    fields: list[dict[str, Any]],
    config: dict[str, Any],
    *,
    cid: str | None = None,
    name: str | None = None,
    enabled: bool = True,
) -> None:
    from octop.cli.support.offline_ops import create_channel_offline, patch_channel_offline

    if cid:
        row = patch_channel_offline(aid, cid, name=name, config=config, enabled=enabled)
    else:
        row = create_channel_offline(
            agent_id=aid, user_id=uid, kind=kind, name=name or kind, config=config, enabled=enabled
        )
    _dump(_public(row, fields))


@channel.command("create")
@click.option("--agent", "agent_id")
@click.option("--kind", required=True)
@click.option("--name")
@click.option("--config", "config_json", default="{}", help="JSON object or - for stdin.")
@click.option("--enabled/--disabled", default=True)
@click.option("--user", "as_user")
def create(
    agent_id: str | None,
    kind: str,
    name: str | None,
    config_json: str,
    enabled: bool,
    as_user: str | None,
) -> None:
    """Create a validated channel."""
    aid = require_agent(agent_id)
    uid = resolve_cli_acting_user_id(aid, as_user)
    kind = kind.strip().lower()
    fields = form.fields_for(kind)
    cfg = _draft(kind, fields, create_defaults(kind), form.parse_config(config_json))
    _save(aid, uid, kind, fields, cfg, name=name, enabled=enabled)


@channel.command("patch")
@click.option("--agent", "agent_id")
@click.argument("channel_id")
@click.option("--name")
@click.option("--enabled/--disabled", default=None)
@click.option("--config", "config_json", help="Partial JSON object or - for stdin.")
@click.option("--user", "as_user")
def patch_channel(
    agent_id: str | None,
    channel_id: str,
    name: str | None,
    enabled: bool | None,
    config_json: str | None,
    as_user: str | None,
) -> None:
    """Merge config changes or update channel metadata."""
    from octop.cli.support.offline_ops import patch_channel_offline

    aid = require_agent(agent_id)
    resolve_cli_acting_user_id(aid, as_user)
    if name is None and enabled is None and config_json is None:
        raise click.ClickException(msg("empty_patch"))
    existing = _existing(aid, channel_id)
    kind = existing["kind"]
    if config_json is None and not enabled:
        row = patch_channel_offline(aid, channel_id, name=name, enabled=enabled)
        row.pop("config", None)
        _dump(row)
        return
    fields = form.fields_for(kind)
    cfg = _draft(
        kind,
        fields,
        existing["config"],
        form.parse_config(config_json) if config_json is not None else {},
    )
    row = patch_channel_offline(
        aid, channel_id, name=name, config=cfg if config_json is not None else None, enabled=enabled
    )
    _dump(_public(row, fields))


@channel.command("delete")
@click.option("--agent", "agent_id")
@click.argument("channel_id")
@click.option("--user", "as_user")
def delete(agent_id: str | None, channel_id: str, as_user: str | None) -> None:
    """Delete a channel."""
    from octop.cli.support.offline_ops import delete_channel_offline

    aid = require_agent(agent_id)
    resolve_cli_acting_user_id(aid, as_user)
    delete_channel_offline(aid, channel_id)
    click.echo("deleted")


def _report(body: dict[str, Any]) -> None:
    if json_output_enabled():
        _dump(body)
    elif body.get("ok"):
        click.echo("ok")
    else:
        click.echo(body.get("error") or msg("failed"), err=True)
    if not body.get("ok"):
        raise click.exceptions.Exit(1)


@channel.command("test")
@click.option("--agent", "agent_id")
@click.argument("channel_id")
@click.option("--user", "as_user")
def test(agent_id: str | None, channel_id: str, as_user: str | None) -> None:
    """Probe a saved channel: instantiate, start(), then stop()."""
    from octop.cli.support.db import resolve_cli_locale
    from octop.cli.support.embedded_ops import test_channel

    aid = require_agent(agent_id)
    resolve_cli_acting_user_id(aid, as_user)
    _report(test_channel(aid, channel_id, locale=resolve_cli_locale()))


def _probe(aid: str, kind: str, cfg: dict[str, Any]) -> dict[str, Any]:
    from octop.cli.support.db import resolve_cli_locale
    from octop.cli.support.embedded_ops import probe_channel_config

    return asyncio.run(probe_channel_config(aid, kind, cfg, locale=resolve_cli_locale()))


@channel.command("probe")
@click.option("--agent", "agent_id")
@click.option("--kind", required=True)
@click.option("--channel-id")
@click.option("--config", "config_json", default="{}", help="Draft JSON or - for stdin.")
@click.option("--user", "as_user")
def probe(
    agent_id: str | None, kind: str, channel_id: str | None, config_json: str, as_user: str | None
) -> None:
    """Test a draft, optionally reusing an existing channel, without saving."""
    aid = require_agent(agent_id)
    resolve_cli_acting_user_id(aid, as_user)
    kind = kind.strip().lower()
    fields = form.fields_for(kind)
    stored = _existing(aid, channel_id, kind)["config"] if channel_id else create_defaults(kind)
    _report(_probe(aid, kind, _draft(kind, fields, stored, form.parse_config(config_json))))


def _bind(
    aid: str,
    kind: str,
    stored: dict[str, Any],
    *,
    platform: str = "feishu",
    retries: int = 1,
    bridge: dict[str, Any] | None = None,
) -> dict[str, Any]:
    from octop.cli.support.channel_bind import scan
    from octop.cli.support.feishu_creator import run_feishu_bot_creator

    if kind == "feishu":
        for attempt in range(retries):
            try:
                return run_feishu_bot_creator(platform=platform)
            except click.ClickException:
                if attempt + 1 == retries:
                    raise
    if kind == "whatsapp":
        fields = form.fields_for(kind)
        if bridge is None:
            bridge = form.ask_fields(kind, fields, stored, bridge_only=True)
        bridge = _draft(kind, fields, stored, bridge)
        if bridge.get("provider") not in ("waha", "evolution"):
            raise click.ClickException(msg("invalid", field="provider"))
    return asyncio.run(scan(kind, aid, bridge or {}))


def _save_binding(
    aid: str,
    uid: int,
    kind: str,
    channel_id: str | None,
    name: str | None,
    *,
    platform: str = "feishu",
    retries: int = 1,
    bridge: dict[str, Any] | None = None,
) -> None:
    stored = _existing(aid, channel_id, kind)["config"] if channel_id else {}
    fields = form.fields_for(kind)
    patch = _bind(aid, kind, stored, platform=platform, retries=retries, bridge=bridge)
    cfg = _draft(kind, fields, stored if channel_id else create_defaults(kind), patch)
    if kind == "dingtalk":
        result = _probe(aid, kind, cfg)
        if not result.get("ok"):
            _report(result)
    _save(aid, uid, kind, fields, cfg, cid=channel_id, name=name)


@channel.group("bind")
def bind_group() -> None:
    """Bind a channel by scanning a QR code."""


def _bind_command(kind: str) -> click.Command:
    @click.command(kind, help=f"Scan and save {kind} credentials.")
    @click.option("--agent", "agent_id")
    @click.option("--channel-id")
    @click.option("--name")
    @click.option("--user", "as_user")
    def command(
        agent_id: str | None,
        channel_id: str | None,
        name: str | None,
        as_user: str | None,
        config_json: str | None = None,
    ) -> None:
        aid = require_agent(agent_id)
        uid = resolve_cli_acting_user_id(aid, as_user)
        _save_binding(
            aid,
            uid,
            kind,
            channel_id,
            name,
            bridge=form.parse_config(config_json) if config_json is not None else None,
        )

    if kind == "whatsapp":
        click.option(
            "--config", "config_json", help="WAHA / Evolution bridge JSON or - for stdin."
        )(command)
    return command


for _kind in form.QR_KINDS:
    bind_group.add_command(_bind_command(_kind))


@channel.command("config")
@click.option("--agent", "agent_id")
@click.option("--user", "as_user")
@click.option("--kind")
@click.option("--channel-id")
def config_channels(
    agent_id: str | None, as_user: str | None, kind: str | None, channel_id: str | None
) -> None:
    """Interactively create a channel or edit --channel-id."""
    aid = require_agent(agent_id)
    uid = resolve_cli_acting_user_id(aid, as_user)
    kind = kind.strip().lower() if kind else None
    existing = _existing(aid, channel_id, kind) if channel_id else {}
    if existing:
        kind = existing["kind"]
    if not kind:
        catalogue = form.catalogue()
        kind = prompts.select(msg("kind"), choices=list(catalogue))
        fields = catalogue[kind]
    else:
        fields = form.fields_for(kind)
    name = prompts.text(msg("name"), default=existing.get("name", kind))
    stored = existing.get("config", {})
    qr = kind in form.QR_KINDS and prompts.confirm(
        msg("scan", kind=kind), default=not existing and kind != "whatsapp"
    )
    patch = _bind(aid, kind, stored) if qr else form.ask_fields(kind, fields, stored)
    options = {"response_mode": "invoke", **stored} if existing else create_defaults(kind)
    patch.update(form.ask_options(kind, options))
    cfg = _draft(kind, fields, stored, patch)
    enabled = prompts.confirm(msg("enable"), default=existing.get("enabled", True))
    if (qr and kind == "dingtalk") or prompts.confirm(msg("probe"), default=False):
        result = _probe(aid, kind, cfg)
        if not result.get("ok"):
            _report(result)
    _save(aid, uid, kind, fields, cfg, cid=channel_id, name=name, enabled=enabled)


@channel.command("feishu-setup")
@click.option("--agent", "agent_id")
@click.option("--channel-id", help="Update existing feishu channel.")
@click.option("--platform", default="feishu", type=click.Choice(["feishu", "lark"]))
@click.option("--user", "as_user")
@click.option("--dry-run", is_flag=True, help="Print steps without starting bot-creator.")
@click.option("--retries", default=1, show_default=True, type=click.IntRange(min=1))
def feishu_setup(
    agent_id: str | None,
    channel_id: str | None,
    platform: str,
    as_user: str | None,
    dry_run: bool,
    retries: int,
) -> None:
    """Run Feishu / Lark scan-to-create and save app credentials."""
    from octop.cli.support.feishu_creator import dry_run_feishu_setup

    aid = require_agent(agent_id)
    uid = resolve_cli_acting_user_id(aid, as_user)
    if dry_run:
        dry_run_feishu_setup(agent_id=aid, platform=platform, channel_id=channel_id)
        return
    _save_binding(aid, uid, "feishu", channel_id, None, platform=platform, retries=retries)
