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
    EASTMONEY_FINSKILLSHUB_BASE_URL,
    KDOCS_MCP_URL,
    KDOCS_SKILL_VERSION,
    _redact_mcp_configs_for_log,
    build_http_mcp_spec,
    build_mcp_server_configs_for_user,
    normalize_eastmoney_mxds_api_key,
    validate_create_credentials,
)
from octop.infra.connectors.catalog import ConnectorCatalogEntry, LocalizedText, get_catalog_entry
from octop.infra.connectors.crypto import encrypt_credentials
from octop.infra.connectors.gateway.adapters import eastmoney_mxds
from octop.infra.connectors.gateway.langchain import build_gateway_langchain_tools
from octop.infra.connectors.gateway.protocol import handle_mcp_request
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
    assert entry.mcp_mode == "gateway"
    assert entry.auth_kind == "api_key"
    assert "finskillshub" in entry.doc_url
    assert entry.quick_auth_url and "finskillshub" in entry.quick_auth_url

    assert normalize_eastmoney_mxds_api_key("  mkt_abc123  ") == "mkt_abc123"
    assert normalize_eastmoney_mxds_api_key('MX_APIKEY="mkt_abc123"') == "mkt_abc123"
    assert normalize_eastmoney_mxds_api_key('export EM_API_KEY="mkt_abc123"') == "mkt_abc123"
    assert normalize_eastmoney_mxds_api_key("apikey: mkt_abc123") == "mkt_abc123"
    assert normalize_eastmoney_mxds_api_key("Bearer mkt_abc123") == "mkt_abc123"

    payload = validate_create_credentials(
        "eastmoney-mxds", {"api_key": '  MX_APIKEY="mkt_secret"  '}
    )
    assert payload["api_key"] == "mkt_secret"
    assert payload["internal_token"]

    for bad in ("  ", "Bearer   ", "bad\nkey", "has space"):
        with pytest.raises(ValueError, match="MX_APIKEY"):
            validate_create_credentials("eastmoney-mxds", {"api_key": bad})

    spec = build_http_mcp_spec(
        entry=entry,
        instance_id="inst1",
        creds=payload,
        config=OctopConfig(),
    )
    assert spec["transport"] == "http"
    assert (
        f"/api/internal/mcp/eastmoney-mxds/inst1?token={payload['internal_token']}" in spec["url"]
    )


class _FakeEastmoneyResponse:
    def __init__(self, status_code: int, body: Any) -> None:
        self.status_code = status_code
        self._body = body
        self.is_redirect = 300 <= status_code < 400
        self.text = body if isinstance(body, str) else json.dumps(body, ensure_ascii=False)

    def json(self) -> Any:
        if isinstance(self._body, str):
            raise ValueError("not json")
        return self._body


@pytest.mark.asyncio
async def test_eastmoney_mxds_probe_success_and_error_mapping(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls: list[tuple[str, dict[str, Any], dict[str, Any]]] = []
    mode = {"case": "ok"}

    class FakeClient:
        def __init__(self, **kwargs: Any) -> None:
            del kwargs

        def __enter__(self) -> FakeClient:
            return self

        def __exit__(self, *args: object) -> bool:
            return False

        def post(
            self,
            url: str,
            *,
            headers: dict[str, Any],
            json: dict[str, Any],
        ) -> _FakeEastmoneyResponse:
            calls.append((url, headers, json))
            if mode["case"] == "bad_key":
                return _FakeEastmoneyResponse(
                    200,
                    {
                        "success": False,
                        "status": 114,
                        "code": 114,
                        "message": "API密钥不存在或已失效",
                        "data": None,
                    },
                )
            if mode["case"] == "quota":
                return _FakeEastmoneyResponse(
                    200,
                    {"status": 113, "code": 113, "message": "今日调用次数已达上限"},
                )
            return _FakeEastmoneyResponse(
                200,
                {
                    "status": 0,
                    "code": 0,
                    "message": "OK",
                    "data": {"securityCount": 1},
                },
            )

    monkeypatch.setattr(eastmoney_mxds.httpx, "Client", FakeClient)
    entry = get_catalog_entry("eastmoney-mxds")
    assert entry is not None

    ok_out = await probe.probe_connector(
        entry,
        {"api_key": 'MX_APIKEY="mkt_valid"'},
        instance_id="probe",
        config=OctopConfig(),
    )
    assert ok_out["ok"] is True
    assert ok_out["tool_count"] == 5
    assert [t["name"] for t in ok_out["tools"]] == [
        "query_financial_data",
        "search_financial_news",
        "screen_stocks",
        "get_watchlist",
        "manage_watchlist",
    ]
    assert calls[0][0] == f"{EASTMONEY_FINSKILLSHUB_BASE_URL}/api/claw/self-select/get"
    assert calls[0][1]["apikey"] == "mkt_valid"
    assert calls[0][2] == {}

    mode["case"] = "bad_key"
    bad_zh = await probe.probe_connector(
        entry,
        {"api_key": "mkt_wrong", "_locale": "zh"},
        instance_id="probe",
        config=OctopConfig(),
    )
    assert bad_zh["ok"] is False
    assert "无效或已失效" in bad_zh["error"]
    assert "API密钥不存在或已失效" in bad_zh["error"]

    bad_en = await probe.probe_connector(
        entry,
        {"api_key": "mkt_wrong", "_locale": "en"},
        instance_id="probe",
        config=OctopConfig(),
    )
    assert bad_en["ok"] is False
    assert "invalid or expired" in bad_en["error"]

    mode["case"] = "quota"
    quota_res = await probe.probe_connector(
        entry,
        {"api_key": "mkt_secret_quota", "_locale": "zh"},
        instance_id="probe",
        config=OctopConfig(),
    )
    assert quota_res["ok"] is False
    assert "上限" in quota_res["error"]
    assert "mkt_secret_quota" not in quota_res["error"]


def test_eastmoney_mxds_gateway_tools_format_and_bounds(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls: list[tuple[str, dict[str, Any]]] = []

    class FakeClient:
        def __init__(self, **kwargs: Any) -> None:
            del kwargs

        def __enter__(self) -> FakeClient:
            return self

        def __exit__(self, *args: object) -> bool:
            return False

        def post(
            self,
            url: str,
            *,
            headers: dict[str, Any],
            json: dict[str, Any],
        ) -> _FakeEastmoneyResponse:
            assert headers["apikey"] == "mkt_live"
            calls.append((url, json))
            if url.endswith("/api/claw/query"):
                points = [f"d{i}" for i in range(130)]
                prices = [str(10 + i) for i in range(130)]
                return _FakeEastmoneyResponse(
                    200,
                    {
                        "success": True,
                        "status": 0,
                        "code": 0,
                        "data": {
                            "status": 0,
                            "code": 0,
                            "data": {
                                "protocolType": "SEARCH_DATA",
                                "searchDataResultDTO": {
                                    "questionId": "q-1",
                                    "dataTableDTOList": [
                                        {
                                            "code": "300059.SZ",
                                            "entityName": "东方财富(300059.SZ)",
                                            "title": "东方财富最新价",
                                            "dataType": "行情数据",
                                            "table": {
                                                "headName": points,
                                                "325898": prices,
                                            },
                                            "nameMap": {
                                                "headNameSub": "日期",
                                                "325898": "收盘价",
                                            },
                                            "indicatorOrder": ["325898"],
                                        }
                                    ],
                                    "entityTagDTOList": [{"secuCode": "300059"}],
                                },
                                "tableTruncated": False,
                            },
                        },
                    },
                )
            if url.endswith("/api/claw/news-search"):
                items = [
                    {
                        "code": f"AP{i}",
                        "title": f"研报 {i}",
                        "date": "2026-11-30",
                        "informationType": "REPORT",
                        "insName": "华创证券",
                        "content": "A" * 500,
                        "jumpUrl": f"https://ai.eastmoney.com/{i}",
                    }
                    for i in range(5)
                ]
                return _FakeEastmoneyResponse(
                    200,
                    {
                        "status": 0,
                        "code": 0,
                        "data": {
                            "status": 0,
                            "code": 0,
                            "data": {"llmSearchResponse": {"data": items}},
                        },
                    },
                )
            if url.endswith("/api/claw/stock-screen"):
                return _FakeEastmoneyResponse(
                    200,
                    {
                        "status": 0,
                        "code": 0,
                        "data": {
                            "status": 0,
                            "code": 0,
                            "data": {
                                "selectType": "A_STOCK",
                                "securityCount": 1,
                                "partialResults": "|1|300059|东方财富|",
                                "allResults": {
                                    "result": {
                                        "total": 1,
                                        "columns": [
                                            {"key": "SECURITY_CODE", "title": "代码", "unit": ""}
                                        ],
                                        "dataList": [
                                            {
                                                "SECURITY_CODE": "300059",
                                                "SECURITY_SHORT_NAME": "东方财富",
                                            }
                                        ],
                                    }
                                },
                            },
                        },
                    },
                )
            if url.endswith("/api/claw/self-select/get"):
                rows = [{"SECURITY_CODE": f"60000{i}"} for i in range(4)]
                return _FakeEastmoneyResponse(
                    200,
                    {
                        "status": 0,
                        "code": 0,
                        "data": {
                            "securityCount": 4,
                            "allResults": {
                                "result": {
                                    "total": 4,
                                    "columns": [{"key": "SECURITY_CODE", "title": "代码"}],
                                    "dataList": rows,
                                }
                            },
                        },
                    },
                )
            if url.endswith("/api/claw/self-select/manage"):
                return _FakeEastmoneyResponse(
                    200,
                    {
                        "status": 0,
                        "code": 0,
                        "message": "OK",
                        "data": {"action": "add", "secCode": "600519"},
                    },
                )
            raise AssertionError(f"unexpected url: {url}")

    monkeypatch.setattr(eastmoney_mxds.httpx, "Client", FakeClient)
    creds = {"api_key": "mkt_live", "_locale": "zh"}

    q_out = json.loads(
        eastmoney_mxds.call_tool(creds, "query_financial_data", {"query": "东方财富最新价"})
    )
    assert q_out["questionId"] == "q-1"
    table = q_out["tables"][0]
    assert table["truncated"] is True
    assert len(table["columns"]["日期"]) == 120
    assert len(table["columns"]["收盘价"]) == 120
    assert calls[-1] == (
        f"{EASTMONEY_FINSKILLSHUB_BASE_URL}/api/claw/query",
        {"toolQuery": "东方财富最新价"},
    )

    n_out = json.loads(
        eastmoney_mxds.call_tool(
            creds,
            "search_financial_news",
            {"query": "茅台研报", "limit": 2, "max_content_chars": 200},
        )
    )
    assert n_out["total_returned"] == 5
    assert n_out["truncated"] is True
    assert len(n_out["items"]) == 2
    assert n_out["items"][0]["content_truncated"] is True
    assert len(n_out["items"][0]["content"]) == 200

    s_out = json.loads(
        eastmoney_mxds.call_tool(
            creds,
            "screen_stocks",
            {"keyword": "创业板", "page_no": 2, "page_size": 5},
        )
    )
    assert s_out["total"] == 1
    assert s_out["dataList"][0]["SECURITY_CODE"] == "300059"
    assert calls[-1] == (
        f"{EASTMONEY_FINSKILLSHUB_BASE_URL}/api/claw/stock-screen",
        {"keyword": "创业板", "pageNo": 2, "pageSize": 5},
    )

    w_out = json.loads(eastmoney_mxds.call_tool(creds, "get_watchlist", {"limit": 2}))
    assert w_out["total"] == 4
    assert len(w_out["dataList"]) == 2
    assert w_out["rows_truncated"] is True

    mcp_res = handle_mcp_request(
        kind="eastmoney-mxds",
        creds=creds,
        body={
            "jsonrpc": "2.0",
            "id": 1,
            "method": "tools/call",
            "params": {
                "name": "manage_watchlist",
                "arguments": {"query": "把贵州茅台添加到我的自选股列表"},
            },
        },
    )
    assert mcp_res["result"]["isError"] is False
    m_out = json.loads(mcp_res["result"]["content"][0]["text"])
    assert m_out["data"]["secCode"] == "600519"

    with pytest.raises(ValueError, match="未知"):
        eastmoney_mxds.call_tool(creds, "missing_tool", {})
    with pytest.raises(ValueError, match="query"):
        eastmoney_mxds.call_tool(creds, "query_financial_data", {"query": "  "})


@pytest.mark.asyncio
async def test_connector_service_backfills_internal_token_for_legacy_eastmoney(
    tmp_path: Any,
) -> None:
    pool = SqlitePool(tmp_path / "octop.db")
    run_migrations(pool)
    with pool.transaction() as conn:
        conn.execute(
            "INSERT INTO users(id, username, password_hash, role, created_at) "
            "VALUES (1, 'u', 'h', 'admin', 0)"
        )
    repo = ConnectorRepo(pool)
    secret_repo = SecretRepo(pool)
    svc = ConnectorService(
        repo=repo,
        secret_repo=secret_repo,
        settings_repo=SettingsRepo(pool),
        config=OctopConfig(),
    )
    repo.create(
        instance_id="legacy-em",
        user_id=1,
        kind="eastmoney-mxds",
        display_name="东方财富妙想",
        mcp_server_name="eastmoney-mxds__legacy-em",
    )
    repo.upsert_credentials(
        instance_id="legacy-em",
        blob=encrypt_credentials(
            secret_repo, {"api_key": "mkt_legacy", "instance_id": "legacy-em"}
        ),
        expires_at=None,
    )

    refreshed = await svc.ensure_fresh_credentials("legacy-em", "eastmoney-mxds")
    assert refreshed["api_key"] == "mkt_legacy"
    assert refreshed["internal_token"]
    persisted = svc.decrypt("legacy-em")
    assert persisted["internal_token"] == refreshed["internal_token"]

    entry = get_catalog_entry("eastmoney-mxds")
    assert entry is not None
    tools = build_gateway_langchain_tools(
        entry=entry,
        instance_id="legacy-em",
        mcp_server_name="eastmoney-mxds__legacy-em",
        creds=refreshed,
        display_name="东方财富妙想",
    )
    assert len(tools) == 5
    assert all(tool.description.startswith("[东方财富妙想] ") for tool in tools)
    pool.close()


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
                    "apikey": "secret-apikey",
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
    for key in (
        "apikey",
        "WyHeader",
        "X-Tencent-Meeting-Token",
        "x-api-key",
        "em_api_key",
        "X-Kwiki-Auth",
    ):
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
