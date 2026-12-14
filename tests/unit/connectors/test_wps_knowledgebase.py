"""WPS Knowledge Base REST/SSE contract, credential validation, and gateway tools."""

from __future__ import annotations

import base64
import json
from collections.abc import Callable
from typing import Any

import httpx
import pytest

from octop.config import OctopConfig
from octop.infra.connectors.builder import validate_create_credentials
from octop.infra.connectors.catalog import catalog_entry_to_dict, get_catalog_entry
from octop.infra.connectors.gateway.adapters import wps_knowledgebase as kb
from octop.infra.connectors.gateway.protocol import handle_mcp_request
from octop.infra.connectors.probe import probe_connector
from octop.infra.errors import OctopError

CREDS = {"base_url": "https://zhishi.wps.cn", "token": "kwiki-test-token"}


@pytest.fixture
def mock_http(monkeypatch: pytest.MonkeyPatch) -> Callable[..., list[httpx.Request]]:
    original_client = httpx.Client

    def install(
        payload: Any = None,
        *,
        status: int = 200,
        text: str | None = None,
        content_type: str | None = None,
    ) -> list[httpx.Request]:
        calls: list[httpx.Request] = []

        def handler(request: httpx.Request) -> httpx.Response:
            calls.append(request)
            hdrs = {"Content-Type": content_type} if content_type else {}
            if text is not None:
                return httpx.Response(
                    status,
                    content=text.encode("utf-8"),
                    headers=hdrs or {"Content-Type": "text/plain"},
                )
            return httpx.Response(status, json=payload, headers=hdrs)

        def client(**kwargs: Any) -> httpx.Client:
            assert kwargs["follow_redirects"] is False
            return original_client(transport=httpx.MockTransport(handler), **kwargs)

        monkeypatch.setattr(kb.httpx, "Client", client)
        return calls

    return install


@pytest.mark.parametrize(
    ("raw_token", "expected"),
    [
        ("kwiki-test-token", "kwiki-test-token"),
        ("X_KWIKI_AUTH=kwiki-test-token", "kwiki-test-token"),
        ('export X_KWIKI_AUTH="kwiki-test-token"', "kwiki-test-token"),
        ("X-Kwiki-Auth: kwiki-test-token", "kwiki-test-token"),
        ("  Bearer kwiki-test-token  ", "kwiki-test-token"),
    ],
)
def test_credentials_normalize_token_variants(raw_token: str, expected: str) -> None:
    creds = validate_create_credentials("wps-knowledgebase", {**CREDS, "token": raw_token})
    assert creds["token"] == expected
    assert creds["internal_token"]


@pytest.mark.parametrize(
    ("url", "expected"),
    [
        ("", "https://zhishi.wps.cn"),
        ("  ", "https://zhishi.wps.cn"),
        ("https://zhishi.wps.cn/", "https://zhishi.wps.cn"),
        ("https://zhishi.wps.cn/kwiki/api/v1/skills_hub/", "https://zhishi.wps.cn"),
        ("http://127.0.0.1:9000", "http://127.0.0.1:9000"),
    ],
)
def test_credentials_normalize_base_url(url: str, expected: str) -> None:
    creds = validate_create_credentials("wps-knowledgebase", {**CREDS, "base_url": url})
    assert creds["base_url"] == expected


def test_credentials_normalize_kuids() -> None:
    creds = validate_create_credentials(
        "wps-knowledgebase",
        {**CREDS, "knowledge_view_kuids": "0s_123, 0sOVd8PU, 0s_123"},
    )
    assert creds["knowledge_view_kuids"] == ["0s_123", "0sOVd8PU"]

    creds_list = validate_create_credentials(
        "wps-knowledgebase",
        {**CREDS, "knowledge_view_kuids": ["0s_a", "0s_b"]},
    )
    assert creds_list["knowledge_view_kuids"] == ["0s_a", "0s_b"]


@pytest.mark.parametrize(
    "bad_creds",
    [
        {**CREDS, "token": ""},
        {**CREDS, "token": "Bearer"},
        {**CREDS, "token": "bad\ntok"},
        {**CREDS, "base_url": "https://zhishi.wps.cn?token=x"},
        {**CREDS, "base_url": "https://user:pass@zhishi.wps.cn"},
        {**CREDS, "base_url": "http://zhishi.example.com"},
        {**CREDS, "knowledge_view_kuids": "0s_ok, ../bad"},
    ],
)
def test_credentials_reject_invalid_inputs(bad_creds: dict[str, Any]) -> None:
    with pytest.raises((ValueError, OctopError)):
        validate_create_credentials("wps-knowledgebase", bad_creds)


def test_catalog_localizes_fields() -> None:
    entry = get_catalog_entry("wps-knowledgebase")
    assert entry is not None
    assert (entry.auth_kind, entry.category, entry.mcp_mode) == (
        "custom_fields",
        "knowledge",
        "gateway",
    )
    zh = catalog_entry_to_dict(entry, locale="zh")
    en = catalog_entry_to_dict(entry, locale="en")
    assert zh["name"] == "WPS 知识库"
    assert en["name"] == "WPS Knowledge Base"
    fields = {field["key"]: field for field in zh["credential_fields"]}
    assert fields["token"]["secret"] is True
    assert fields["token"]["required"] is True
    assert fields["knowledge_view_kuids"]["field_type"] == "tags"
    assert fields["knowledge_view_kuids"]["required"] is False
    assert fields["base_url"]["required"] is False


def test_knowledge_view_rest_tools(mock_http: Callable[..., list[httpx.Request]]) -> None:
    calls = mock_http({"code": 0, "data": {"items": [{"kuid": "0s_1", "name": "Demo"}]}})
    listed = json.loads(
        kb.call_tool(CREDS, "list_knowledge_views", {"keyword": "Demo", "page_size": 10})
    )
    assert calls[0].url.path == "/kwiki/api/v1/skills_hub/skill/knowledge_view/list"
    assert dict(calls[0].url.params) == {"page_size": "10", "keyword": "Demo"}
    assert calls[0].headers["x-kwiki-auth"] == "kwiki-test-token"
    assert calls[0].headers["x-kwiki-cli-ver"] == "2.0.3"
    assert calls[0].headers["x-kwiki-cli-source"] == "octop"
    assert listed["items"][0]["kuid"] == "0s_1"

    calls_get = mock_http({"code": 0, "data": {"kuid": "0s_1", "drive_id": "123"}})
    kb.call_tool(CREDS, "get_knowledge_view", {"kuid": "0s_1"})
    assert calls_get[0].url.path == "/kwiki/api/v1/skills_hub/skill/knowledge_view"
    assert dict(calls_get[0].url.params) == {"kuid": "0s_1"}

    calls_name = mock_http({"code": 0, "data": {"kuid": "0s_1"}})
    kb.call_tool(CREDS, "get_knowledge_view", {"name": "Demo"})
    assert dict(calls_name[0].url.params) == {"name": "Demo"}

    with pytest.raises(ValueError, match="kuid"):
        kb.call_tool(CREDS, "get_knowledge_view", {})

    calls_create = mock_http({"code": 0, "data": {"kuid": "0s_new"}})
    kb.call_tool(CREDS, "create_knowledge_view", {"name": "New", "desc": "Intro"})
    assert json.loads(calls_create[0].content) == {"name": "New", "desc": "Intro"}

    calls_upd = mock_http({"code": 0, "data": {"kuid": "0s_1"}})
    kb.call_tool(CREDS, "update_knowledge_view", {"kuid": "0s_1", "desc": "Updated"})
    assert json.loads(calls_upd[0].content) == {"kuid": "0s_1", "desc": "Updated"}

    calls_share = mock_http({"code": 0, "data": {"share_url": "https://www.kdocs.cn/s/abc"}})
    share = json.loads(kb.call_tool(CREDS, "get_share_link", {"kuid": "0s_1"}))
    assert calls_share[0].url.path == "/kwiki/api/v1/skills_hub/skill/knowledge_view/share_link"
    assert share["share_url"] == "https://www.kdocs.cn/s/abc"


def test_file_tools_annotations_download_guard_and_convert(
    mock_http: Callable[..., list[httpx.Request]],
) -> None:
    calls_list = mock_http(
        {"code": 0, "data": {"items": [{"kuid": "0l_abc", "title": "Spec.otl"}]}}
    )
    files = json.loads(kb.call_tool(CREDS, "list_files", {"kuid": "0s_1"}))
    assert calls_list[0].url.path == "/kwiki/api/v1/skills_hub/skill/file/list"
    assert files["items"][0]["web_url"] == "https://www.kdocs.cn/wiki/l/0l_abc"

    calls_content = mock_http(
        {"code": 0, "data": {"title": "Spec", "format": "markdown", "content": "a" * 15000}}
    )
    body = json.loads(
        kb.call_tool(CREDS, "read_file_content", {"kuid": "0l_abc", "format": "markdown"})
    )
    assert dict(calls_content[0].url.params) == {"kuid": "0l_abc", "format": "markdown"}
    assert body["truncated"] is True
    assert len(body["content"]) == 12000
    assert body["web_url"] == "https://www.kdocs.cn/wiki/l/0l_abc"

    calls_content_bare = mock_http({"code": 0, "data": {"content": "hello"}})
    kb.call_tool(CREDS, "read_file_content", {"kuid": "0l_abc"})
    assert dict(calls_content_bare[0].url.params) == {"kuid": "0l_abc"}

    calls_dl = mock_http({"code": 0, "data": {"kuid": "0l_abc", "file_base64": "A" * 300000}})
    dl = json.loads(
        kb.call_tool(CREDS, "download_file", {"kuid": "0l_abc", "response_type": "file_base64"})
    )
    assert json.loads(calls_dl[0].content) == {"kuid": "0l_abc", "response_type": "file_base64"}
    assert "file_base64" not in dl
    assert dl["too_large_for_inline_base64"] is True
    assert dl["base64_length"] == 300000

    calls_dl_bare = mock_http({"code": 0, "data": {"download_url": "https://cdn.example/f"}})
    kb.call_tool(CREDS, "download_file", {"kuid": "0l_abc"})
    assert json.loads(calls_dl_bare[0].content) == {"kuid": "0l_abc"}

    calls_create = mock_http({"code": 0, "data": {"kuid": "0l_new"}})
    created = json.loads(
        kb.call_tool(CREDS, "create_file", {"kuid": "0s_1", "doc_type": "folder", "title": "Docs"})
    )
    assert json.loads(calls_create[0].content) == {
        "kuid": "0s_1",
        "doc_type": "folder",
        "title": "Docs",
    }
    assert created["web_url"] == "https://www.kdocs.cn/wiki/l/0l_new"

    calls_ren = mock_http({"code": 0, "data": {}})
    kb.call_tool(CREDS, "rename_file", {"kuid": "0l_abc", "title": "New.docx"})
    assert json.loads(calls_ren[0].content) == {"kuid": "0l_abc", "title": "New.docx"}

    calls_conv = mock_http({"code": 0, "data": {"file_kuid": "0l_otl1", "file_name": "Note.otl"}})
    conv = json.loads(
        kb.call_tool(
            CREDS,
            "convert_markdown_to_otl",
            {"kuid": "0s_1", "title": "Note", "content": "# Title\nBody"},
        )
    )
    assert json.loads(calls_conv[0].content) == {
        "kuid": "0s_1",
        "title": "Note",
        "content": "# Title\nBody",
    }
    assert conv["web_url"] == "https://www.kdocs.cn/wiki/l/0l_otl1"

    calls_conv2 = mock_http({"code": 0, "data": {"file_kuid": "0l_otl2"}})
    kb.call_tool(
        CREDS,
        "convert_markdown_to_otl",
        {
            "kuid": "0s_1",
            "title": "Note",
            "content": "# T",
            "from_format": "md",
            "to_format": "otl",
        },
    )
    assert json.loads(calls_conv2[0].content) == {
        "kuid": "0s_1",
        "title": "Note",
        "content": "# T",
        "from": "md",
        "to": "otl",
    }


def test_upload_import_and_move_files(mock_http: Callable[..., list[httpx.Request]]) -> None:
    calls_up = mock_http({"code": 0, "data": {"kuid": "0l_up1"}})
    up_res = json.loads(
        kb.call_tool(
            CREDS,
            "upload_file",
            {
                "drive_id": "drv1",
                "parent_link_id": "lnk2",
                "filename": "notes.txt",
                "content": "hello kwiki",
            },
        )
    )
    assert calls_up[0].url.path == "/kwiki/api/v1/skills_hub/skill/file/upload"
    assert "multipart/form-data" in calls_up[0].headers["content-type"]
    raw_body = calls_up[0].content.decode("utf-8", errors="replace")
    assert 'name="drive_id"' in raw_body
    assert 'name="parent_link_id"' in raw_body
    assert 'name="files"; filename="notes.txt"' in raw_body
    assert "hello kwiki" in raw_body
    assert up_res["web_url"] == "https://www.kdocs.cn/wiki/l/0l_up1"

    calls_up_b64 = mock_http({"code": 0, "data": {"ok": True}})
    kb.call_tool(
        CREDS,
        "upload_file",
        {
            "drive_id": "drv1",
            "filename": "bin.dat",
            "content_base64": base64.b64encode(b"\x01\x02\x03").decode(),
        },
    )
    assert b"\x01\x02\x03" in calls_up_b64[0].content

    for bad_upload in (
        {"drive_id": "drv1", "filename": "../evil.txt", "content": "hi"},
        {"drive_id": "drv1", "filename": "a/b.txt", "content": "hi"},
        {"drive_id": "drv1", "filename": "a.txt"},
        {"drive_id": "drv1", "filename": "a.txt", "content": "hi", "content_base64": "aGk="},
        {"drive_id": "drv1", "filename": "a.txt", "content_base64": "not-base64!!!"},
        {"drive_id": "drv1", "filename": "big.txt", "content": "x" * (5 * 1024 * 1024 + 1)},
    ):
        with pytest.raises(ValueError):
            kb.call_tool(CREDS, "upload_file", bad_upload)

    calls_imp = mock_http({"code": 0, "data": {"imported": 2}})
    kb.call_tool(
        CREDS,
        "import_cloud_files",
        {"kuid": "0s_1", "action": "copy", "file_ids": ["f1", "f2"]},
    )
    assert json.loads(calls_imp[0].content) == {
        "kuid": "0s_1",
        "action": "copy",
        "file_ids": ["f1", "f2"],
    }

    calls_mv = mock_http({"code": 0, "data": {"moved": True}})
    kb.call_tool(
        CREDS,
        "move_files",
        {
            "drive_id": "d1",
            "dest_drive_id": "d2",
            "space_kuid": "0s_1",
            "dest_parent_id": "0l_p",
            "file_kuids": ["0l_1", "0l_2"],
        },
    )
    assert json.loads(calls_mv[0].content) == {
        "drive_id": "d1",
        "dest_drive_id": "d2",
        "space_kuid": "0s_1",
        "file_kuids": ["0l_1", "0l_2"],
        "dest_parent_id": "0l_p",
    }


def test_ask_knowledge_base_aggregates_sse_and_sources(
    mock_http: Callable[..., list[httpx.Request]],
) -> None:
    sse = "\n".join(
        [
            "event: message",
            'data: {"code":0,"data":{"code":100113,"dynamic":{"ignore":true}}}',
            "",
            'data: {"code":0,"data":{"code":100100,"result":{"query":"报销流程"}}}',
            "",
            'data: {"code":0,"data":{"code":800300,"dynamic":{"answer_citations":[{"type":"text","text":"第一步：提交审批；","reply_sources":[{"title":"财务制度","url":"/wiki/l/0l_fin"}]}]}}}',
            "",
            'data: {"code":0,"data":{"code":800301,"dynamic":{"answer_citations":[{"text":"第二步：上传发票。","reply_sources":[{"title":"财务制度","url":"/wiki/l/0l_fin"},{"title":"报销模板","url":"https://www.kdocs.cn/wiki/l/0l_tpl"}]}]}}}',
            "",
            'data: {"code":0,"data":{"code":800500,"answer_citations":[{"text":" 完成。"}]}}',
            "",
            "data: [DONE]",
            "",
        ]
    )
    calls = mock_http(text=sse, content_type="text/event-stream; charset=utf-8")
    res = json.loads(
        kb.call_tool(
            {**CREDS, "knowledge_view_kuids": ["0s_default"]},
            "ask_knowledge_base",
            {"input": "报销流程", "use_web_search": True, "switch_thinking": True},
        )
    )
    assert calls[0].url.path == "/kwiki/api/v1/skills_hub/skill/knowledge_view/ask"
    assert json.loads(calls[0].content) == {
        "input": "报销流程",
        "kuids": ["0s_default"],
        "use_web_search": True,
        "switch_thinking": True,
    }
    assert res["answer"] == "第一步：提交审批；第二步：上传发票。 完成。"
    assert res["truncated"] is False
    assert res["result"] == {"query": "报销流程"}
    assert res["sources"] == [
        {"title": "财务制度", "url": "https://www.kdocs.cn/wiki/l/0l_fin"},
        {"title": "报销模板", "url": "https://www.kdocs.cn/wiki/l/0l_tpl"},
    ]

    calls_all = mock_http(text=sse, content_type="text/event-stream")
    kb.call_tool(CREDS, "ask_knowledge_base", {"input": "全库提问"})
    assert json.loads(calls_all[0].content) == {"input": "全库提问", "scope": "all_wiki"}


@pytest.mark.parametrize(
    ("text", "ctype", "match"),
    [
        (
            'data: {"code":401000002,"msg":"用户未登录 kwiki-test-token"}\n\n',
            "text/event-stream",
            "401000002",
        ),
        (
            'data: {"code":0,"data":{"code":400301,"msg":"模型调用失败"}}\n\n',
            "text/event-stream",
            "400301",
        ),
        (
            '{"code":401000002,"msg":"用户未登录"}',
            "application/json",
            "401000002",
        ),
        (
            '{"code":401000002,"msg":"用户未登录"}',
            "text/event-stream",
            "401000002",
        ),
        (
            "data: [DONE]\n\n",
            "text/event-stream",
            "空响应|empty answer stream",
        ),
    ],
)
def test_ask_knowledge_base_error_paths_and_token_masking(
    text: str,
    ctype: str,
    match: str,
    mock_http: Callable[..., list[httpx.Request]],
) -> None:
    mock_http(text=text, content_type=ctype)
    with pytest.raises(ValueError, match=match) as exc:
        kb.call_tool({**CREDS, "_locale": "zh"}, "ask_knowledge_base", {"input": "test"})
    assert "kwiki-test-token" not in str(exc.value)


@pytest.mark.parametrize("status", [401, 403, 500])
def test_probe_fails_on_http_and_redirects(
    status: int, mock_http: Callable[..., list[httpx.Request]]
) -> None:
    mock_http({"code": 401000002, "msg": "bad kwiki-test-token"}, status=status)
    with pytest.raises(ValueError) as exc:
        kb.probe_credentials({**CREDS, "_locale": "zh"})
    msg = str(exc.value)
    assert f"HTTP {status}" in msg
    assert "kwiki-test-token" not in msg
    assert "***" in msg


def test_probe_rejects_redirect_and_non_json(
    mock_http: Callable[..., list[httpx.Request]],
) -> None:
    calls = mock_http(None, status=302)
    with pytest.raises(ValueError, match="HTTP 302"):
        kb.probe_credentials(CREDS)
    assert len(calls) == 1

    mock_http(text="<html>login</html>", content_type="text/html")
    with pytest.raises(ValueError, match="invalid API response"):
        kb.probe_credentials(CREDS)


async def test_gateway_probe_and_mcp_protocol_flow(
    mock_http: Callable[..., list[httpx.Request]],
) -> None:
    entry = get_catalog_entry("wps-knowledgebase")
    assert entry is not None

    mock_http({"code": 401000002, "msg": "用户未登录"}, status=401)
    failed = await probe_connector(entry, CREDS, instance_id="probe", config=OctopConfig())
    assert failed["ok"] is False

    mock_http({"code": 0, "data": {"items": []}})
    success = await probe_connector(entry, CREDS, instance_id="probe", config=OctopConfig())
    assert success["ok"] is True
    assert success["tool_count"] == 15

    listed = handle_mcp_request(
        kind="wps-knowledgebase",
        creds=CREDS,
        body={"jsonrpc": "2.0", "id": 1, "method": "tools/list"},
    )
    assert len(listed["result"]["tools"]) == 15

    mock_http({"code": 0, "data": {"items": [{"kuid": "0s_1", "name": "Wiki"}]}})
    called = handle_mcp_request(
        kind="wps-knowledgebase",
        creds=CREDS,
        body={
            "jsonrpc": "2.0",
            "id": 2,
            "method": "tools/call",
            "params": {"name": "list_knowledge_views", "arguments": {}},
        },
    )
    assert json.loads(called["result"]["content"][0]["text"])["items"][0]["kuid"] == "0s_1"
