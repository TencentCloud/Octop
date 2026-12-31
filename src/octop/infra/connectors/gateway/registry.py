"""Gateway adapter registry — kind → list_tools / call_tool / probe."""

from __future__ import annotations

from typing import Any, Protocol

from octop.infra.connectors.gateway.adapters import (
    agently_cli,
    baidu_map,
    caldav,
    cnb,
    ctrip_wendao,
    dingtalk_cli,
    eastmoney_mxds,
    feishu_cli,
    fliggy,
    gitea,
    meituan_travel,
    obsidian_cli,
    qq_mail,
    qq_music,
    ragflow,
    tencent_ima,
    tencent_news,
    wechat_reading,
    wecom_cli,
    weknora,
    wps_knowledgebase,
    yuandian,
)


class GatewayAdapter(Protocol):
    def list_tools(self) -> list[dict[str, Any]]: ...

    def call_tool(self, creds: dict[str, Any], name: str, args: dict[str, Any]) -> str: ...

    def probe_credentials(self, creds: dict[str, Any]) -> None: ...


_ADAPTERS: dict[str, GatewayAdapter] = {
    "agently-cli": agently_cli,
    "qq-mail": qq_mail,
    "qq-music": qq_music,
    "fliggy": fliggy,
    "baidu-map": baidu_map,
    "ctrip-wendao": ctrip_wendao,
    "meituan-travel": meituan_travel,
    "yuandian": yuandian,
    "tencent-ima": tencent_ima,
    "tencent-news": tencent_news,
    "wechat-reading": wechat_reading,
    "feishu-cli": feishu_cli,
    "wecom-cli": wecom_cli,
    "dingtalk-cli": dingtalk_cli,
    "obsidian-cli": obsidian_cli,
    "weknora": weknora,
    "ragflow": ragflow,
    "gitea": gitea,
    "cnb": cnb,
    "caldav": caldav,
    "eastmoney-mxds": eastmoney_mxds,
    "wps-knowledgebase": wps_knowledgebase,
}


def get_gateway_adapter(kind: str) -> GatewayAdapter | None:
    return _ADAPTERS.get(kind)


def mcp_tools_for_kind(kind: str) -> list[dict[str, Any]]:
    adapter = get_gateway_adapter(kind)
    if adapter is None:
        return []
    return adapter.list_tools()


def call_gateway_tool(
    kind: str,
    creds: dict[str, Any],
    name: str,
    args: dict[str, Any],
) -> str:
    adapter = get_gateway_adapter(kind)
    if adapter is None:
        raise ValueError(f"unknown tool: {name}")
    return adapter.call_tool(creds, name, args)


def probe_gateway_credentials(kind: str, creds: dict[str, Any]) -> None:
    """Validate credentials against the upstream API (raises on failure)."""
    adapter = get_gateway_adapter(kind)
    if adapter is None:
        raise ValueError(f"unknown gateway connector kind: {kind}")
    adapter.probe_credentials(creds)
