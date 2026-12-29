"""Terminal bindings. No channel is written until the scan succeeds."""

from __future__ import annotations

import asyncio
import contextlib
import json
import os
import sys
from typing import Any

import click

from octop.cli.support.channel_form import msg
from octop.cli.support.qr import render_qrcode_terminal
from octop.infra.gateway.channels import dingtalk_registration, qr_bind


async def _yuanbao() -> dict[str, Any]:
    from octop.infra.gateway.bot_creators.feishu_runner import bot_creator_script

    proc = await asyncio.create_subprocess_exec(
        sys.executable,
        "-u",
        str(bot_creator_script("yuanbao_bot_creator.py")),
        "create",
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.DEVNULL,
        env={**os.environ, "OCTOP_CREATOR_NO_STATE": "1"},
    )
    try:
        assert proc.stdout is not None
        async for line in proc.stdout:
            event = json.loads(line)
            if event.get("action") == "scan_code":
                render_qrcode_terminal(event.get("scan_url") or event["scan_code"])
            if event.get("action") == "finish":
                if event.get("level") != "success":
                    break
                data = event["data"]
                return {
                    "app_key": data["app_key"],
                    "app_secret": data["app_secret"],
                    "api_domain": "https://bot.yuanbao.tencent.com",
                    "ws_url": "wss://bot-wss.yuanbao.tencent.com/wss/connection",
                }
        raise click.ClickException(msg("bind_failed", kind="yuanbao"))
    finally:
        if proc.returncode is None:
            with contextlib.suppress(ProcessLookupError):
                proc.kill()
        await proc.wait()


async def _whatsapp(config: dict[str, Any]) -> dict[str, Any]:
    from octop_gateway.channels.whatsapp import (
        check_whatsapp_bridge_status,
        fetch_whatsapp_bridge_qr,
    )

    url = config["bridge_url"]
    opts = {
        "provider": config["provider"],
        "session_name": config.get("session_name") or "default",
        "api_key": config.get("bridge_api_key") or "",
    }
    previous = ""
    while True:
        data = await fetch_whatsapp_bridge_qr(url, **opts)
        code = data.get("qrcode")
        if code and code != previous:
            render_qrcode_terminal(code)
            previous = code
        if (await check_whatsapp_bridge_status(url, **opts)).get("connected"):
            return config
        await asyncio.sleep(3)


async def _scan(kind: str, aid: str, config: dict[str, Any]) -> dict[str, Any]:
    if kind == "yuanbao":
        return await _yuanbao()
    if kind == "whatsapp":
        return await _whatsapp(config)
    session = f"cli:{aid}"
    interval = 2
    if kind == "dingtalk":
        data = await dingtalk_registration.generate()
        interval = max(1, min(int(data.get("interval") or 5), 30))
        render_qrcode_terminal(data["verification_uri_complete"])
        click.echo(data["user_code"], err=True)
    elif kind == "wecom":
        data = await qr_bind.wecom_qr_generate()
        render_qrcode_terminal(data["auth_url"])
    else:
        data = (
            await qr_bind.qq_qr_generate(session)
            if kind == "qq"
            else await qr_bind.weixin_qr_generate()
        )
        render_qrcode_terminal(data["qrcode_url"])

    async with asyncio.timeout(min(int(data.get("expires_in") or 180), 7200)):
        while True:
            if kind == "dingtalk":
                await asyncio.sleep(interval)
                result = await dingtalk_registration.poll(data["device_code"])
            elif kind == "wecom":
                result = await qr_bind.wecom_qr_poll(data["scode"])
            elif kind == "qq":
                result = await qr_bind.qq_qr_poll(session, data["qrcode_token"])
            else:
                result = await qr_bind.weixin_qr_poll(data["qrcode_token"])
            status = str(result.get("status", "")).lower()
            if status == "success":
                if kind == "weixin":
                    uid = result.get("account_id") or "weixin"
                    flat = {
                        "bot_uin": uid,
                        "token": result["token"],
                        "base_url": result.get("base_url") or "https://ilinkai.weixin.qq.com",
                    }
                    return {**flat, "accounts": [{"account_id": uid, **flat}]}
                keys = {
                    "qq": ("app_id", "secret"),
                    "wecom": ("bot_id", "secret"),
                    "dingtalk": ("client_id", "client_secret"),
                }
                return {key: result[key] for key in keys[kind]}
            if status in {"error", "expired", "failed", "fail", "cancelled", "denied"}:
                raise click.ClickException(msg("bind_failed", kind=kind))
            if kind != "dingtalk":
                await asyncio.sleep(interval)


async def scan(kind: str, aid: str, config: dict[str, Any]) -> dict[str, Any]:
    try:
        async with asyncio.timeout(7200 if kind == "dingtalk" else 300):
            return await _scan(kind, aid, config)
    except TimeoutError as exc:
        raise click.ClickException(msg("timeout", kind=kind)) from exc
    except click.ClickException:
        raise
    except Exception as exc:
        # SDK exceptions may include request URLs containing credentials.
        raise click.ClickException(msg("bind_failed", kind=kind)) from exc
