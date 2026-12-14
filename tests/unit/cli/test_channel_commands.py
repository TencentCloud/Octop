"""Channel CLI through Click and an isolated SQLite control plane. No IM network."""

from __future__ import annotations

import asyncio
import json
from unittest.mock import AsyncMock, Mock

import httpx
import pytest
from click.testing import CliRunner
from octop_gateway.channels import BUILTIN_CHANNELS, SUPPORTED_CHANNEL_KINDS
from octop_gateway.manager import _config_class_for

from octop.cli.commands import channel as commands
from octop.cli.main import cli
from octop.cli.support import channel_bind, channel_form, prompts
from octop.cli.support.db import open_cli_services
from octop.cli.support.offline_ops import list_channels_offline
from octop.infra.gateway.channels import dingtalk_registration, qr_bind
from octop.infra.gateway.channels.catalog import CATALOG
from octop.infra.utils.ulid import new_ulid

SECRET = "fake-sensitive-value"
FIXTURES = {
    "feishu": {"app_id": "a", "app_secret": SECRET},
    "qq": {"app_id": "q", "secret": SECRET},
    "weixin": {"bot_uin": "wx", "token": SECRET},
    "wecom": {"bot_id": "wc", "secret": SECRET},
    "dingtalk": {"client_id": "dt", "client_secret": SECRET},
    "yuanbao": {"app_key": "yb", "app_secret": SECRET},
    "telegram": {"bot_token": SECRET},
    "discord": {"bot_token": SECRET},
    "slack": {"bot_token": SECRET, "app_token": SECRET},
    "whatsapp": {"phone_number_id": "123", "access_token": SECRET},
    "mqtt": {"host": "example.invalid", "password": SECRET},
    "xiaoyi": {"ak": "a", "sk": SECRET, "agent_id": "x"},
}


@pytest.fixture
def aid(tmp_path, monkeypatch):
    monkeypatch.setenv("OCTOP_HOME", str(tmp_path))
    monkeypatch.delenv("OCTOP_USER", raising=False)
    agent = new_ulid()
    with open_cli_services() as svc:
        uid = svc.user_repo.create(username="tester", password_hash="h", role="user")
        svc.agent_repo.create(agent_id=agent, user_id=uid, name="bot")
    return agent


def invoke(aid, *args, ok=True, stdin=None):
    result = CliRunner().invoke(cli, ["--agent", aid, "--json", "channel", *args], input=stdin)
    assert SECRET not in result.output
    if ok:
        if result.exception:
            raise result.exception
        return json.loads(result.stdout)
    assert result.exit_code == 1, result.output
    return result.output


def test_catalogue_matches_gateway_and_plugin_secrets(aid, monkeypatch):
    assert set(CATALOG["kinds"]) == SUPPORTED_CHANNEL_KINDS == set(FIXTURES)
    assert {x["kind"] for x in invoke(aid, "kinds")} == SUPPORTED_CHANNEL_KINDS
    assert set(commands.bind_group.commands) == set(channel_form.QR_KINDS)
    fields = [{"name": "opaque", "secret": True, "required": True}]
    monkeypatch.setattr(channel_form, "plugin_fields", lambda: {"sample": fields})
    assert invoke(aid, "kinds")[-1]["source"] == "plugin"
    assert invoke(aid, "describe", "sample")["fields"] == fields
    assert invoke(aid, "create", "--kind", "sample", "--config", json.dumps({"opaque": SECRET}))[
        "secrets_set"
    ] == ["opaque"]


@pytest.mark.parametrize("kind", sorted(FIXTURES))
def test_manual_config_matches_dashboard_and_gateway(aid, monkeypatch, kind):
    cfg = FIXTURES[kind]

    def ask(question, **kw):
        key = kw["message"].split()[0]
        if kw["message"] == channel_form.msg("scan", kind=kind):
            return False
        if key in cfg:
            assert (question == "password") == (cfg[key] == SECRET)
            return cfg[key]
        return kw.get("default", "")

    monkeypatch.setattr(prompts, "_ask", ask)
    info = invoke(aid, "describe", kind)
    assert info["fields"] == CATALOG["fields"][kind]
    row = invoke(aid, "config", "--kind", kind)
    saved = list_channels_offline(aid)[0]["config"]
    assert cfg.items() <= saved.items()
    assert CATALOG["display"].items() <= saved.items()
    assert not _config_class_for(BUILTIN_CHANNELS[kind]).from_dict(saved).missing_credentials()
    assert invoke(aid, "get", row["id"]) == row
    assert "config" not in invoke(aid, "list")[0]
    if kind == "qq":
        assert saved["group_context"] == {**CATALOG["qqGroup"], "owner_tools_only": True}
        assert saved["c2c_streaming"] is True
    if kind == "discord":
        assert saved["allow_all_channels"] is True


@pytest.mark.parametrize(
    ("kind", "cfg"),
    [
        ("nonsense", {}),
        ("telegram", {}),
        ("yuanbao", {}),
        ("dingtalk", {}),
        ("whatsapp", {"provider": "evolution"}),
        ("whatsapp", {"provider": "cloud", "bridge_url": "http://example.invalid"}),
        ("mqtt", {"host": "broker", "port": 0}),
        ("discord", {"bot_token": SECRET, "allowed_user_ids": "not-an-id"}),
        ("telegram", {"bot_token": SECRET, "unknown_setting": True}),
        ("weixin", {"accounts": [{}]}),
    ],
)
def test_invalid_never_written(aid, kind, cfg):
    invoke(aid, "create", "--kind", kind, "--config", json.dumps(cfg), ok=False)
    assert list_channels_offline(aid) == []


def test_partial_patch_and_probe_preserve_credentials(aid, monkeypatch):
    cfg = {**FIXTURES["mqtt"], "port": "8883", "extra": {"left": 1, "right": 2}}
    row = invoke(
        aid, "create", "--kind", "MQTT", "--disabled", "--config", "-", stdin=json.dumps(cfg)
    )
    assert not row["enabled"]
    cid = row["id"]
    patch = {"password": "****", "extra": {"left": 3}}
    changed = invoke(aid, "patch", cid, "--enabled", "--config", json.dumps(patch))
    assert changed["config"]["extra"] == {"left": 3, "right": 2}
    assert changed["config"]["port"] == 8883
    assert changed["enabled"]
    before = list_channels_offline(aid)
    probe = Mock(return_value={"ok": True})
    monkeypatch.setattr(commands, "_probe", probe)
    invoke(aid, "probe", "--kind", "mqtt", "--channel-id", cid, "--config", '{"port":1883}')
    assert probe.call_args.args[2]["password"] == SECRET
    assert probe.call_args.args[2]["port"] == 1883
    invoke(aid, "probe", "--kind", "qq", "--channel-id", cid, ok=False)
    invoke(aid, "bind", "qq", "--channel-id", cid, ok=False)
    assert probe.call_count == 1
    assert list_channels_offline(aid) == before
    invoke(aid, "patch", cid, "--config", '{"password":null}')
    assert "password" not in list_channels_offline(aid)[0]["config"]


def test_edit_keeps_secret_and_normalizes_ids(aid, monkeypatch):
    cid = invoke(aid, "create", "--kind", "telegram", "--config", json.dumps(FIXTURES["telegram"]))[
        "id"
    ]

    def ask(question, **kw):
        assert SECRET not in str(kw)
        if question == "password":
            return ""
        if kw["message"] == "allowed_chat_ids":
            return "-123, 400 -123"
        return kw.get("default", "")

    monkeypatch.setattr(prompts, "_ask", ask)
    invoke(aid, "config", "--channel-id", cid)
    [row] = list_channels_offline(aid)
    assert row["config"]["allowed_chat_ids"] == ["-123", "400"]
    assert row["config"]["bot_token"] == SECRET


@pytest.mark.parametrize("kind", ["qq", "weixin", "wecom"])
def test_scan_and_rebind(aid, monkeypatch, kind):
    monkeypatch.setattr(channel_bind, "render_qrcode_terminal", Mock())
    monkeypatch.setattr(
        qr_bind,
        kind + "_qr_generate",
        AsyncMock(
            return_value={"qrcode_token": "t", "qrcode_url": "u", "auth_url": "u", "scode": "s"}
        ),
    )
    monkeypatch.setattr(
        qr_bind,
        kind + "_qr_poll",
        AsyncMock(return_value={"status": "success", "account_id": "wx", **FIXTURES[kind]}),
    )
    row = invoke(aid, "bind", kind)
    if kind == "weixin":
        assert "accounts.0.token" in row["secrets_set"]
        invoke(aid, "get", row["id"])
    invoke(aid, "patch", row["id"], "--config", '{"show_thinking":true}')
    invoke(aid, "bind", kind, "--channel-id", row["id"])
    [updated] = list_channels_offline(aid)
    assert updated["config"]["show_thinking"]


def test_qr_cancel_no_placeholder(aid, monkeypatch):
    monkeypatch.setattr(prompts, "_ask", lambda question, **kw: kw.get("default"))
    monkeypatch.setattr(channel_bind, "render_qrcode_terminal", Mock())
    monkeypatch.setattr(
        qr_bind, "qq_qr_generate", AsyncMock(return_value={"qrcode_token": "t", "qrcode_url": "u"})
    )
    monkeypatch.setattr(qr_bind, "qq_qr_poll", AsyncMock(return_value={"status": "expired"}))
    invoke(aid, "config", "--kind", "qq", ok=False)
    assert not list_channels_offline(aid)


def test_dingtalk_device_flow_checks_before_write(aid, monkeypatch):
    monkeypatch.setattr(channel_bind, "render_qrcode_terminal", Mock())
    monkeypatch.setattr(asyncio, "sleep", AsyncMock())
    monkeypatch.setattr(
        dingtalk_registration,
        "generate",
        AsyncMock(
            return_value={
                "device_code": SECRET,
                "verification_uri_complete": "qr",
                "user_code": "123",
            }
        ),
    )
    monkeypatch.setattr(
        dingtalk_registration,
        "poll",
        AsyncMock(return_value={"status": "SUCCESS", **FIXTURES["dingtalk"]}),
    )
    monkeypatch.setattr(commands, "_probe", Mock(side_effect=[{"ok": False}, {"ok": True}]))
    invoke(aid, "bind", "dingtalk", ok=False)
    assert not list_channels_offline(aid)
    invoke(aid, "bind", "dingtalk")
    assert list_channels_offline(aid)[0]["config"]["client_secret"] == SECRET


@pytest.mark.parametrize("provider", ["waha", "evolution"])
def test_whatsapp_bridge(aid, monkeypatch, provider):
    from octop_gateway.channels import whatsapp

    qr = Mock()
    monkeypatch.setattr(channel_bind, "render_qrcode_terminal", qr)
    monkeypatch.setattr(
        whatsapp, "fetch_whatsapp_bridge_qr", AsyncMock(return_value={"qrcode": "qr"})
    )
    monkeypatch.setattr(
        whatsapp, "check_whatsapp_bridge_status", AsyncMock(return_value={"connected": True})
    )
    cfg = {"provider": provider, "bridge_url": "https://example.invalid", "bridge_api_key": SECRET}
    invoke(aid, "bind", "whatsapp", "--config", "-", stdin=json.dumps(cfg))
    qr.assert_called_once_with("qr")
    assert cfg.items() <= list_channels_offline(aid)[0]["config"].items()


def test_yuanbao_consumes_events_and_cleans_up(aid, monkeypatch):
    async def events():
        yield json.dumps({"action": "scan_code", "scan_url": "qr"})
        yield json.dumps({"action": "finish", "level": "success", "data": FIXTURES["yuanbao"]})

    proc = Mock(stdout=events(), returncode=None, wait=AsyncMock())
    monkeypatch.setattr(asyncio, "create_subprocess_exec", AsyncMock(return_value=proc))
    monkeypatch.setattr(channel_bind, "render_qrcode_terminal", Mock())
    invoke(aid, "bind", "yuanbao")
    proc.kill.assert_called_once()
    proc.wait.assert_awaited_once()
    assert list_channels_offline(aid)[0]["config"]["app_secret"] == SECRET


def test_status_uses_running_server(aid, monkeypatch):
    monkeypatch.setenv("OCTOP_ACCESS_TOKEN", SECRET)

    def get(url, **kwargs):
        assert url.endswith(f"/api/agents/{aid}/channels")
        assert kwargs["headers"]["Authorization"] == f"Bearer {SECRET}"
        return httpx.Response(
            200,
            request=httpx.Request("GET", url),
            json=[
                {
                    "id": "one",
                    "enabled": True,
                    "config": {"token": SECRET},
                    "runtime": {"connected": False},
                },
                {"id": "two"},
            ],
        )

    monkeypatch.setattr(httpx, "get", get)
    [row] = invoke(aid, "status", "one")
    assert row["enabled"] and not row["runtime"]["connected"]


def test_feishu_creator_keeps_installer_and_hides_event_payload(aid, monkeypatch):
    from octop.cli.support import feishu_creator

    def poll(proc, lines):
        event = {
            "action": "finish",
            "level": "success",
            "message": SECRET,
            "data": {"open_id": "ou_installer", **FIXTURES["feishu"]},
        }
        lines.append(event)
        return {"events": [event], "status": "finished", **FIXTURES["feishu"]}

    start = Mock()
    monkeypatch.setattr(feishu_creator, "start_feishu_creator", start)
    monkeypatch.setattr(feishu_creator, "poll_feishu_creator", poll)
    monkeypatch.setattr(feishu_creator, "stop_feishu_creator", Mock())
    row = invoke(aid, "feishu-setup", "--platform", "lark")
    assert row["config"]["open_id"] == "ou_installer"
    start.assert_called_once_with(platform="lark")


def test_config_edit_retains_legacy_qq_permissions(aid, monkeypatch):
    from octop.cli.support.offline_ops import create_channel_offline

    with open_cli_services() as svc:
        uid = svc.agent_repo.get(aid).user_id
    old = create_channel_offline(
        agent_id=aid,
        user_id=uid,
        kind="qq",
        name="legacy",
        config={"app_id": "q", "client_secret": SECRET},
    )
    monkeypatch.setattr(prompts, "_ask", lambda question, **kw: kw.get("default", ""))
    result = invoke(aid, "config", "--channel-id", old["id"])
    assert not result["config"]["group_context"]["owner_tools_only"]
    assert result["config"]["response_mode"] == "invoke"
    assert list_channels_offline(aid)[0]["config"]["secret"] == SECRET


def test_failed_interactive_probe_saves_nothing(aid, monkeypatch):
    def ask(question, **kw):
        if kw["message"] == channel_form.msg("probe"):
            return True
        if kw["message"].startswith("host"):
            return "example.invalid"
        return kw.get("default", "")

    monkeypatch.setattr(prompts, "_ask", ask)
    monkeypatch.setattr(
        commands, "_probe", Mock(return_value={"ok": False, "error": "unreachable"})
    )
    invoke(aid, "config", "--kind", "mqtt", ok=False)
    assert list_channels_offline(aid) == []


def test_bridge_retarget_never_forwards_saved_key(aid, monkeypatch):
    from octop_gateway.channels import whatsapp

    cfg = {"provider": "waha", "bridge_url": "https://first.invalid", "bridge_api_key": SECRET}
    row = invoke(aid, "create", "--kind", "whatsapp", "--config", json.dumps(cfg))
    fetch = AsyncMock(return_value={"status": "WORKING"})
    monkeypatch.setattr(whatsapp, "fetch_whatsapp_bridge_qr", fetch)
    monkeypatch.setattr(
        whatsapp, "check_whatsapp_bridge_status", AsyncMock(return_value={"connected": True})
    )
    invoke(
        aid,
        "bind",
        "whatsapp",
        "--channel-id",
        row["id"],
        "--config",
        '{"bridgeUrl":"https://second.invalid"}',
    )
    assert fetch.call_args.kwargs["api_key"] == ""
    assert "bridge_api_key" not in list_channels_offline(aid)[0]["config"]


def test_proxy_and_nested_config_are_redacted(aid):
    cfg = {
        "http_proxy": f"http://user:{SECRET}@localhost:3128",
        "botToken": SECRET,
        "options": [{"access_token": SECRET}],
    }
    row = invoke(aid, "create", "--kind", "slack", "--config", json.dumps(cfg))
    assert set(row["secrets_set"]) == {"http_proxy", "bot_token", "options.0.access_token"}
    invoke(aid, "get", row["id"])
