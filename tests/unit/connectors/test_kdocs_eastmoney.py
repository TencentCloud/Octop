"""Unit tests for M1 base hardening and M2 kdocs / eastmoney-mxds connectors."""

from __future__ import annotations

import json
from contextlib import asynccontextmanager
from types import SimpleNamespace
from typing import Any

import pytest

from octop.config import OctopConfig
from octop.infra.connectors import builder, probe
from octop.infra.connectors.builder import (
    EASTMONEY_MXDS_MCP_URL,
    KDOCS_MCP_URL,
    KDOCS_SKILL_VERSION,
    _redact_mcp_configs_for_log,
    build_http_mcp_spec,
    build_mcp_server_configs_for_user,
    validate_create_credentials,
)
from octop.infra.connectors.catalog import ConnectorCatalogEntry, LocalizedText, get_catalog_entry
from octop.infra.connectors.gateway.langchain import build_gateway_langchain_tools
from octop.infra.connectors.service import ConnectorService
from octop.infra.db.migrate import run_migrations
from octop.infra.db.pool import SqlitePool
from octop.infra.db.repos.connectors import ConnectorRepo
from octop.infra.db.repos.secrets import SecretRepo
from octop.infra.db.repos.settings import SettingsRepo


def _install_fake_kdocs_mcp(
    monkeypatch: pytest.MonkeyPatch,
    *,
    tool_names: list[str],
    call_payload: dict[str, Any] | None = None,
    call_text: str | None = None,
    is_error: bool = False,
) -> list[tuple[str, dict[str, Any]]]:
    calls: list[tuple[str, dict[str, Any]]] = []

    @asynccontextmanager
    async def fake_client(url: str, headers: Any = None, **kwargs: Any):
        del url, headers, kwargs
        yield (None, None, None)

    class FakeSession:
        async def __aenter__(self) -> FakeSession:
            return self

        async def __aexit__(self, *exc_info: object) -> bool:
            return False

        async def initialize(self) -> None:
            return None

        async def list_tools(self) -> Any:
            return SimpleNamespace(
                tools=[SimpleNamespace(name=name, description="") for name in tool_names]
            )

        async def call_tool(self, name: str, arguments: dict[str, Any]) -> Any:
            calls.append((name, arguments))
            text = (
                call_text
                if call_text is not None
                else json.dumps(call_payload or {}, ensure_ascii=False)
            )
            return SimpleNamespace(
                isError=is_error,
                content=[SimpleNamespace(text=text)],
            )

    monkeypatch.setattr("mcp.client.streamable_http.streamablehttp_client", fake_client)
    monkeypatch.setattr("mcp.ClientSession", lambda *args, **kwargs: FakeSession())
    return calls


def test_kdocs_catalog_and_credentials() -> None:
    entry = get_catalog_entry("kdocs")
    assert entry is not None
    assert entry.category == "office"
    assert entry.mcp_mode == "remote"
    assert entry.auth_kind == "personal_token"
    assert entry.remote_transport == "streamable_http"
    assert entry.allowed_tools is not None
    assert len(entry.allowed_tools) == 28
    assert not any("delete" in name for name in entry.allowed_tools)
    assert "check_skill_update" not in entry.allowed_tools

    payload = validate_create_credentials("kdocs", {"token": "  Bearer kdocs-tok-123  "})
    assert payload == {"token": "kdocs-tok-123"}

    with pytest.raises(ValueError, match="token is required"):
        validate_create_credentials("kdocs", {"token": "Bearer   "})
    with pytest.raises(ValueError, match="control characters"):
        validate_create_credentials("kdocs", {"token": "bad\ntok"})

    spec = build_http_mcp_spec(
        entry=entry,
        instance_id="inst1",
        creds={"token": "Bearer kdocs-tok-123"},
        config=OctopConfig(),
    )
    assert spec["transport"] == "http"
    assert spec["url"] == KDOCS_MCP_URL
    assert spec["headers"]["Authorization"] == "Bearer kdocs-tok-123"
    assert spec["headers"]["X-Skill-Version"] == KDOCS_SKILL_VERSION
    assert spec["allowed_tools"] == list(entry.allowed_tools)


@pytest.mark.asyncio
async def test_kdocs_probe_filters_allowed_tools_on_valid_token(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls = _install_fake_kdocs_mcp(
        monkeypatch,
        tool_names=["search_files", "read_file", "otl.block_delete", "check_skill_update"],
        call_payload={"code": 0, "data": {"items": []}},
    )
    entry = get_catalog_entry("kdocs")
    assert entry is not None

    result = await probe.probe_connector(
        entry,
        {"token": "valid-tok"},
        instance_id="probe",
        config=OctopConfig(),
    )

    assert calls == [("list_latest_items", {"page_size": 1})]
    assert result["ok"] is True
    assert result["tool_count"] == 2
    assert [t["name"] for t in result["tools"]] == ["search_files", "read_file"]


@pytest.mark.asyncio
async def test_kdocs_probe_maps_400006_to_auth_without_retry(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls = _install_fake_kdocs_mcp(
        monkeypatch,
        tool_names=["search_files", "read_file"],
        call_payload={"code": 400006, "message": "Token 无效"},
    )
    entry = get_catalog_entry("kdocs")
    assert entry is not None

    result = await probe.probe_connector(
        entry,
        {"token": "bad-tok"},
        instance_id="probe",
        config=OctopConfig(),
    )

    assert len(calls) == 1
    assert result["ok"] is False
    assert result["error_type"] == "auth"
    assert "Token 无效" in result["error"]


@pytest.mark.asyncio
async def test_kdocs_probe_maps_403001_enterprise_restriction(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls = _install_fake_kdocs_mcp(
        monkeypatch,
        tool_names=["search_files"],
        call_payload={"code": 403001, "message": "enterprise restricted"},
    )
    entry = get_catalog_entry("kdocs")
    assert entry is not None

    result = await probe.probe_connector(
        entry,
        {"token": "ent-tok"},
        instance_id="probe",
        config=OctopConfig(),
    )

    assert len(calls) == 1
    assert result["ok"] is False
    assert result["error_type"] == "auth"
    assert "WPS 个人账号" in result["error"]
    assert "WPS 365" in result["error"]


@pytest.mark.asyncio
async def test_kdocs_probe_maps_429001_to_connection_without_retry(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls = _install_fake_kdocs_mcp(
        monkeypatch,
        tool_names=["search_files"],
        call_payload={"code": 429001, "message": "rate limited"},
    )
    entry = get_catalog_entry("kdocs")
    assert entry is not None

    result = await probe.probe_connector(
        entry,
        {"token": "tok"},
        instance_id="probe",
        config=OctopConfig(),
    )

    assert len(calls) == 1
    assert result["ok"] is False
    assert result["error_type"] == "connection"
    assert "rate limited" in result["error"]


def test_eastmoney_mxds_catalog_credentials_and_spec() -> None:
    entry = get_catalog_entry("eastmoney-mxds")
    assert entry is not None
    assert entry.category == "professional"
    assert entry.mcp_mode == "remote"
    assert entry.auth_kind == "api_key"
    assert entry.remote_transport == "streamable_http"

    payload = validate_create_credentials("eastmoney-mxds", {"api_key": "  em-secret-key  "})
    assert payload == {"api_key": "em-secret-key"}
    assert "internal_token" not in payload

    with pytest.raises(ValueError, match="api_key is required"):
        validate_create_credentials("eastmoney-mxds", {"api_key": "  "})
    with pytest.raises(ValueError, match="control characters"):
        validate_create_credentials("eastmoney-mxds", {"api_key": "bad\nkey"})

    spec = build_http_mcp_spec(
        entry=entry,
        instance_id="inst1",
        creds=payload,
        config=OctopConfig(),
    )
    assert spec == {
        "transport": "http",
        "url": EASTMONEY_MXDS_MCP_URL,
        "headers": {
            "Accept": "application/json, text/event-stream",
            "em_api_key": "em-secret-key",
        },
    }


@pytest.mark.asyncio
async def test_eastmoney_mxds_probe_dispatches_to_streamable(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    seen: dict[str, object] = {}

    async def _fake(url: str, headers: dict[str, str], *, kind: str) -> dict[str, object]:
        seen.update(url=url, headers=headers, kind=kind)
        return {
            "ok": True,
            "tool_count": 1,
            "tools": [{"name": "mx_ashare_finance_data", "description": ""}],
        }

    monkeypatch.setattr("octop.infra.connectors.probe.probe_streamable_http_mcp", _fake)
    entry = get_catalog_entry("eastmoney-mxds")
    assert entry is not None

    out = await probe.probe_connector(
        entry,
        {"api_key": "em-key"},
        instance_id="probe",
        config=OctopConfig(),
    )
    assert out["ok"] is True
    assert seen == {
        "url": EASTMONEY_MXDS_MCP_URL,
        "headers": {
            "Accept": "application/json, text/event-stream",
            "em_api_key": "em-key",
        },
        "kind": "eastmoney-mxds",
    }


def test_redact_mcp_configs_for_log_covers_custom_secret_headers() -> None:
    redacted = _redact_mcp_configs_for_log(
        {
            "kdocs__1": {
                "transport": "http",
                "url": KDOCS_MCP_URL,
                "headers": {
                    "Accept": "application/json, text/event-stream",
                    "Authorization": "Bearer secret-kdocs",
                    "X-Skill-Version": KDOCS_SKILL_VERSION,
                },
            },
            "mixed__1": {
                "transport": "http",
                "url": "https://example.com/mcp",
                "headers": {
                    "Accept": "application/json",
                    "User-Agent": "octop-connector/0.1",
                    "WyHeader": "mcp_token=secret-wy",
                    "X-Tencent-Meeting-Token": "secret-meet",
                    "x-api-key": "secret-ynote",
                    "em_api_key": "secret-em",
                    "X-Kwiki-Auth": "secret-kwiki",
                },
            },
        }
    )

    kdocs_headers = redacted["kdocs__1"]["headers"]
    assert kdocs_headers["Authorization"] == "***"
    assert kdocs_headers["Accept"] == "application/json, text/event-stream"
    assert kdocs_headers["X-Skill-Version"] == KDOCS_SKILL_VERSION

    mixed_headers = redacted["mixed__1"]["headers"]
    assert mixed_headers["Accept"] == "application/json"
    assert mixed_headers["User-Agent"] == "octop-connector/0.1"
    for key in ("WyHeader", "X-Tencent-Meeting-Token", "x-api-key", "em_api_key", "X-Kwiki-Auth"):
        assert mixed_headers[key] == "***"


def test_generic_allowed_tools_passthrough_for_remote_entry() -> None:
    entry = ConnectorCatalogEntry(
        kind="notion",
        name=LocalizedText(en="Notion", zh="Notion"),
        description=LocalizedText(en="desc", zh="描述"),
        auth_kind="oauth2",
        doc_url="https://developers.notion.com/docs/mcp",
        icon="notion",
        color="#000000",
        phase="available",
        mcp_mode="remote",
        category="knowledge",
        oauth_issuer="https://mcp.notion.com",
        mcp_url="https://mcp.notion.com/mcp",
        allowed_tools=("notion-search",),
    )
    spec = build_http_mcp_spec(
        entry=entry,
        instance_id="inst1",
        creds={"access_token": "ntn_tok"},
        config=OctopConfig(),
    )
    assert spec["allowed_tools"] == ["notion-search"]


def test_build_mcp_server_configs_attaches_connector_metadata_and_gateway_prefix(
    tmp_path: Any,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    pool = SqlitePool(tmp_path / "octop.db")
    run_migrations(pool)
    with pool.transaction() as conn:
        conn.execute(
            "INSERT INTO users(id, username, password_hash, role, created_at) "
            "VALUES (1, 'u', 'h', 'admin', 0)"
        )
    repo = ConnectorRepo(pool)
    svc = ConnectorService(
        repo=repo,
        secret_repo=SecretRepo(pool),
        settings_repo=SettingsRepo(pool),
        config=OctopConfig(),
    )
    repo.create(
        instance_id="k1",
        user_id=1,
        kind="kdocs",
        display_name="我的个人文档",
        mcp_server_name="kdocs__k1",
    )
    svc.encrypt_and_store(instance_id="k1", payload={"token": "kdocs-secret"})
    repo.create(
        instance_id="cnb1",
        user_id=1,
        kind="cnb",
        display_name="CNB",
        mcp_server_name="cnb__cnb1",
    )
    svc.encrypt_and_store(
        instance_id="cnb1",
        payload={"base_url": "https://api.cnb.cool", "token": "cnb-secret"},
    )

    monkeypatch.setattr(builder, "_harness_supports_mcp_meta_key", lambda _key: True)
    configs = build_mcp_server_configs_for_user(
        svc=svc,
        connector_repo=repo,
        user_id=1,
        agent_id="deshun",
        agent_user_id=1,
        config=OctopConfig(),
        log=False,
    )
    assert configs["kdocs__k1"]["display_name"] == "我的个人文档"
    assert configs["kdocs__k1"]["tool_description_prefix"] == "[我的个人文档]"
    assert "金山文档" in configs["kdocs__k1"]["server_description"]
    assert "transport" not in configs["cnb__cnb1"]
    assert configs["cnb__cnb1"]["display_name"] == "CNB"
    assert configs["cnb__cnb1"]["server_description"]

    monkeypatch.setattr(builder, "_harness_supports_mcp_meta_key", lambda _key: False)
    compat_configs = build_mcp_server_configs_for_user(
        svc=svc,
        connector_repo=repo,
        user_id=1,
        agent_id="deshun",
        agent_user_id=1,
        config=OctopConfig(),
        log=False,
    )
    assert "display_name" not in compat_configs["kdocs__k1"]
    assert "tool_description_prefix" not in compat_configs["kdocs__k1"]
    assert "server_description" not in compat_configs["kdocs__k1"]
    assert compat_configs["cnb__cnb1"] == {}

    cnb_entry = get_catalog_entry("cnb")
    assert cnb_entry is not None
    gateway_tools = build_gateway_langchain_tools(
        entry=cnb_entry,
        instance_id="cnb1",
        mcp_server_name="cnb__cnb1",
        creds={"base_url": "https://api.cnb.cool", "token": "cnb-secret"},
        display_name="CNB",
    )
    assert gateway_tools
    assert all(tool.description.startswith("[CNB] ") for tool in gateway_tools)
