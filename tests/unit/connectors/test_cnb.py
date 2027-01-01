"""CNB REST contract, credential validation, and gateway tools."""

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
from octop.infra.connectors.gateway.adapters import cnb
from octop.infra.connectors.gateway.protocol import handle_mcp_request
from octop.infra.connectors.probe import probe_connector
from octop.infra.errors import OctopError

CREDS = {"base_url": "https://api.cnb.cool", "token": "cnb-test-token"}


@pytest.fixture
def mock_http(monkeypatch: pytest.MonkeyPatch) -> Callable[..., list[httpx.Request]]:
    original_client = httpx.Client

    def install(
        payload: Any = None,
        *,
        status: int = 200,
        text: str | None = None,
        headers: dict[str, str] | None = None,
    ) -> list[httpx.Request]:
        calls: list[httpx.Request] = []

        def handler(request: httpx.Request) -> httpx.Response:
            calls.append(request)
            if text is not None:
                return httpx.Response(status, text=text, headers=headers)
            return httpx.Response(status, json=payload, headers=headers)

        def client(**kwargs: Any) -> httpx.Client:
            assert kwargs["follow_redirects"] is False
            return original_client(transport=httpx.MockTransport(handler), **kwargs)

        monkeypatch.setattr(cnb.httpx, "Client", client)
        return calls

    return install


@pytest.mark.parametrize(
    ("url", "expected"),
    [
        ("", "https://api.cnb.cool"),
        ("   ", "https://api.cnb.cool"),
        ("https://api.cnb.cool/", "https://api.cnb.cool"),
        ("https://cnb.example.com/api/", "https://cnb.example.com/api"),
        ("http://127.0.0.1:8080/", "http://127.0.0.1:8080"),
    ],
)
def test_credentials_normalize_base_url(url: str, expected: str) -> None:
    creds = validate_create_credentials("cnb", {**CREDS, "base_url": url})
    assert creds["base_url"] == expected
    assert creds["token"] == "cnb-test-token"
    assert creds["internal_token"]


@pytest.mark.parametrize(
    ("raw_token", "expected"),
    [
        ("cnb-test-token", "cnb-test-token"),
        ("  Bearer cnb-test-token  ", "cnb-test-token"),
        ("bearer cnb-test-token", "cnb-test-token"),
    ],
)
def test_credentials_normalize_token(raw_token: str, expected: str) -> None:
    creds = validate_create_credentials("cnb", {**CREDS, "token": raw_token})
    assert creds["token"] == expected


@pytest.mark.parametrize(
    "url",
    [
        "https://api.cnb.cool?token=secret",
        "https://api.cnb.cool/#/login",
        "http://user:secret@api.cnb.cool",
        "http://api.cnb.example.com",
    ],
)
def test_credentials_reject_unsafe_urls(url: str) -> None:
    with pytest.raises((ValueError, OctopError)):
        validate_create_credentials("cnb", {**CREDS, "base_url": url})


@pytest.mark.parametrize("token", ["", "  ", "Bearer", "bearer ", "secret\nheader", "tok\x00en"])
def test_credentials_require_valid_token(token: str) -> None:
    with pytest.raises(ValueError, match="Token|令牌"):
        validate_create_credentials("cnb", {**CREDS, "token": token})


def test_catalog_localizes_fields_and_marks_token_secret() -> None:
    entry = get_catalog_entry("cnb")
    assert entry is not None
    assert (entry.auth_kind, entry.category, entry.mcp_mode) == (
        "custom_fields",
        "professional",
        "gateway",
    )
    zh = catalog_entry_to_dict(entry, locale="zh")
    en = catalog_entry_to_dict(entry, locale="en")
    assert zh["name"] == "CNB 代码托管"
    assert en["name"] == "CNB"
    fields = {field["key"]: field for field in zh["credential_fields"]}
    assert fields["base_url"]["required"] is False
    assert fields["base_url"]["label"] == "API 地址"
    assert fields["token"]["secret"] is True
    assert fields["token"]["required"] is True
    assert en["description"].startswith("CNB Git & DevOps")


def test_get_me_sends_cnb_accept_and_bearer(
    mock_http: Callable[..., list[httpx.Request]],
) -> None:
    calls = mock_http({"id": "u1", "username": "octop", "nickname": "Octop", "repo_count": 3})
    result = json.loads(cnb.call_tool(CREDS, "get_me", {}))
    assert result["username"] == "octop"
    assert result["nickname"] == "Octop"
    assert result["repo_count"] == 3
    assert calls[0].url.path == "/user"
    assert calls[0].headers["accept"] == "application/vnd.cnb.api+json"
    assert calls[0].headers["authorization"] == "Bearer cnb-test-token"


def test_list_my_repositories_and_get_nested_repo(
    mock_http: Callable[..., list[httpx.Request]],
) -> None:
    calls = mock_http(
        [
            {
                "path": "org/team/app",
                "name": "app",
                "description": "hello" * 400,
                "star_count": 12,
                "fork_count": 2,
                "open_issue_count": 4,
                "open_pull_request_count": 1,
                "web_url": "https://cnb.cool/org/team/app",
            }
        ],
        headers={"x-cnb-total": "1"},
    )
    listed = json.loads(
        cnb.call_tool(
            CREDS,
            "list_my_repositories",
            {"search": "app", "filter_type": "private", "page_size": 10, "desc": True},
        )
    )
    assert calls[0].url.path == "/user/repos"
    assert dict(calls[0].url.params) == {
        "page": "1",
        "page_size": "10",
        "search": "app",
        "filter_type": "private",
        "desc": "true",
    }
    assert listed["total"] == "1"
    assert listed["repositories"][0]["path"] == "org/team/app"
    assert listed["repositories"][0]["stars"] == 12
    assert len(listed["repositories"][0]["description"]) == 1200

    calls2 = mock_http({"path": "org/team/app", "name": "app", "open_issue_count": 4})
    detail = json.loads(cnb.call_tool(CREDS, "get_repository", {"repo": "org/team/app"}))
    assert calls2[0].url.path == "/org/team/app"
    assert detail["open_issues"] == 4


def test_issues_comments_and_add_comment(mock_http: Callable[..., list[httpx.Request]]) -> None:
    calls = mock_http(
        [
            {
                "number": "7",
                "title": "Fix CNB",
                "state": "open",
                "priority": "P1",
                "author": {"username": "alice"},
                "labels": [{"name": "bug"}],
                "assignees": [{"username": "bob"}],
                "comment_count": 2,
            }
        ]
    )
    listed = json.loads(
        cnb.call_tool(CREDS, "list_issues", {"repo": "org/repo", "state": "all", "labels": "bug"})
    )
    assert calls[0].url.path == "/org/repo/-/issues"
    assert "state" not in dict(calls[0].url.params)
    assert dict(calls[0].url.params)["labels"] == "bug"
    assert listed["issues"][0]["author"] == "alice"
    assert listed["issues"][0]["labels"] == ["bug"]

    calls_open = mock_http([])
    cnb.call_tool(CREDS, "list_issues", {"repo": "org/repo", "state": "open"})
    assert dict(calls_open[0].url.params)["state"] == "open"

    mock_http({"number": "7", "title": "Fix CNB", "body": "x" * 1500, "state": "open"})
    detail = json.loads(cnb.call_tool(CREDS, "get_issue", {"repo": "org/repo", "number": 7}))
    assert len(detail["body"]) == 1200

    calls_cmts = mock_http([{"id": "c1", "author": {"username": "alice"}, "body": "lgtm"}])
    cmts = json.loads(
        cnb.call_tool(CREDS, "list_issue_comments", {"repo": "org/repo", "number": 7})
    )
    assert calls_cmts[0].url.path == "/org/repo/-/issues/7/comments"
    assert cmts["comments"][0]["body"] == "lgtm"

    calls_post = mock_http(
        {"id": "c2", "author": {"username": "octop"}, "body": "triaged"},
        status=201,
    )
    added = json.loads(
        cnb.call_tool(
            CREDS,
            "add_issue_comment",
            {"repo": "org/repo", "number": 7, "body": "triaged"},
        )
    )
    assert calls_post[0].method == "POST"
    assert calls_post[0].url.path == "/org/repo/-/issues/7/comments"
    assert json.loads(calls_post[0].content) == {"body": "triaged"}
    assert added["created"] is True
    assert added["comment"]["author"] == "octop"


def test_pulls_files_and_commit_statuses(mock_http: Callable[..., list[httpx.Request]]) -> None:
    calls_list = mock_http(
        [
            {
                "number": "9",
                "title": "Add cnb",
                "state": "open",
                "author": {"username": "alice"},
                "head": {"ref": "feat/cnb", "repo": {"path": "fork/cnb"}},
                "base": {"ref": "main", "repo": {"path": "org/cnb"}},
                "is_merged": False,
                "mergeable_state": "mergeable",
            }
        ]
    )
    prs = json.loads(cnb.call_tool(CREDS, "list_pull_requests", {"repo": "org/cnb"}))
    assert calls_list[0].url.path == "/org/cnb/-/pulls"
    assert dict(calls_list[0].url.params)["state"] == "open"
    assert prs["pull_requests"][0]["head_ref"] == "fork/cnb@feat/cnb"
    assert prs["pull_requests"][0]["base_ref"] == "org/cnb@main"

    mock_http(
        {
            "number": "9",
            "title": "Add cnb",
            "state": "open",
            "head": {"ref": "feat/cnb", "repo": {"path": "fork/cnb"}},
            "base": {"ref": "main", "repo": {"path": "org/cnb"}},
            "reviewers": [{"user": {"username": "bob"}, "review_state": "approved"}],
            "body": "summary",
        }
    )
    pr_detail = json.loads(
        cnb.call_tool(CREDS, "get_pull_request", {"repo": "org/cnb", "number": 9})
    )
    assert pr_detail["reviewers"] == [{"username": "bob", "state": "approved"}]

    huge_files = [
        {
            "filename": f"src/file_{idx}.py",
            "status": "modified",
            "additions": 10,
            "deletions": 2,
            "sha": f"sha{idx}",
            "patch": "+" * 2500,
        }
        for idx in range(55)
    ]
    calls_files = mock_http(huge_files)
    pr_files = json.loads(
        cnb.call_tool(CREDS, "list_pull_request_files", {"repo": "org/cnb", "number": 9})
    )
    assert calls_files[0].url.path == "/org/cnb/-/pulls/9/files"
    assert pr_files["total_files"] == 55
    assert pr_files["truncated_files"] is True
    assert len(pr_files["files"]) == 50
    assert len(pr_files["files"][0]["patch"]) == 2000
    assert pr_files["files"][0]["patch_truncated"] is True

    calls_st = mock_http(
        {
            "sha": "abc123",
            "state": "success",
            "statuses": [{"context": "ci/test", "state": "success", "description": "ok"}],
        }
    )
    statuses = json.loads(
        cnb.call_tool(CREDS, "get_pull_commit_statuses", {"repo": "org/cnb", "number": 9})
    )
    assert calls_st[0].url.path == "/org/cnb/-/pulls/9/commit-statuses"
    assert statuses["state"] == "success"
    assert statuses["statuses"][0]["context"] == "ci/test"


def test_list_build_logs_maps_camelcase_params_and_data(
    mock_http: Callable[..., list[httpx.Request]],
) -> None:
    calls = mock_http(
        {
            "data": [
                {
                    "sn": "cnb-123",
                    "title": "CI build",
                    "status": "success",
                    "event": "push",
                    "sourceRef": "main",
                    "pipelineTotalCount": 2,
                    "pipelineSuccessCount": 2,
                    "pipelineFailCount": 0,
                }
            ],
            "timestamp": 1700000000,
        }
    )
    res = json.loads(
        cnb.call_tool(
            CREDS,
            "list_build_logs",
            {
                "repo": "org/repo",
                "status": "success",
                "source_ref": "main",
                "create_time": "2026-11-01",
            },
        )
    )
    assert calls[0].url.path == "/org/repo/-/build/logs"
    assert dict(calls[0].url.params)["sourceRef"] == "main"
    assert dict(calls[0].url.params)["createTime"] == "2026-11-01"
    assert res["builds"][0]["sn"] == "cnb-123"
    assert res["builds"][0]["pipeline_success"] == 2


def test_read_file_decodes_base64_dotfiles_and_root_dir(
    mock_http: Callable[..., list[httpx.Request]],
) -> None:
    content = "# readme\n" + "line\n" * 3000
    calls = mock_http(
        {
            "type": "blob",
            "path": ".cnb.yml",
            "size": len(content),
            "sha": "abc",
            "encoding": "base64",
            "content": base64.b64encode(content.encode()).decode(),
        }
    )
    file_res = json.loads(
        cnb.call_tool(
            CREDS, "read_file", {"repo": "org/repo", "filepath": ".cnb.yml", "ref": "main"}
        )
    )
    assert calls[0].url.path == "/org/repo/-/git/contents/.cnb.yml"
    assert dict(calls[0].url.params) == {"ref": "main"}
    assert file_res["truncated"] is True
    assert len(file_res["content"]) == 8000

    calls_dir = mock_http(
        {"type": "tree", "path": "", "entries": [{"name": "README.md", "type": "blob"}]}
    )
    dir_res = json.loads(cnb.call_tool(CREDS, "read_file", {"repo": "org/repo"}))
    assert calls_dir[0].url.path == "/org/repo/-/git/contents"
    assert dir_res["type"] == "dir"
    assert dir_res["entries"][0]["name"] == "README.md"


@pytest.mark.parametrize(
    ("tool", "args"),
    [
        ("get_repository", {"repo": "onlyone"}),
        ("get_repository", {"repo": "../evil/repo"}),
        ("get_repository", {"repo": "org/-/issues"}),
        ("get_repository", {"repo": "org/repo.git"}),
        ("get_issue", {"repo": "org/repo", "number": "abc"}),
        ("get_issue", {"repo": "org/repo", "number": True}),
        ("get_issue", {"repo": "org/repo", "number": 1.5}),
        ("get_issue", {"repo": "org/repo", "number": 0}),
        ("read_file", {"repo": "org/repo", "filepath": "a/../b"}),
        ("read_file", {"repo": "org/repo", "filepath": "."}),
        ("read_file", {"repo": "org/repo", "filepath": "/"}),
    ],
)
def test_tool_args_reject_path_and_number_injection(tool: str, args: dict[str, Any]) -> None:
    with pytest.raises(ValueError):
        cnb.call_tool(CREDS, tool, args)


@pytest.mark.parametrize("status", [401, 403, 404, 500])
def test_probe_fails_on_http_errors_with_errmsg(
    status: int, mock_http: Callable[..., list[httpx.Request]]
) -> None:
    calls = mock_http({"errcode": 16, "errmsg": "not logged in"}, status=status)
    with pytest.raises(ValueError, match=f"HTTP {status}"):
        cnb.probe_credentials(CREDS)
    assert len(calls) == 1


def test_probe_localizes_and_masks_token(mock_http: Callable[..., list[httpx.Request]]) -> None:
    mock_http({"errmsg": "bad token cnb-test-token"}, status=401)
    with pytest.raises(ValueError) as exc:
        cnb.probe_credentials({**CREDS, "_locale": "zh"})
    msg = str(exc.value)
    assert "CNB 请求失败：HTTP 401" in msg
    assert "cnb-test-token" not in msg
    assert "***" in msg


def test_probe_rejects_non_json_and_redirects(
    mock_http: Callable[..., list[httpx.Request]],
) -> None:
    mock_http(text="<html>login</html>")
    with pytest.raises(ValueError, match="invalid API response"):
        cnb.probe_credentials(CREDS)

    calls = mock_http(None, status=302)
    with pytest.raises(ValueError, match="HTTP 302"):
        cnb.probe_credentials(CREDS)
    assert len(calls) == 1


async def test_gateway_probe_and_mcp_protocol_flow(
    mock_http: Callable[..., list[httpx.Request]],
) -> None:
    entry = get_catalog_entry("cnb")
    assert entry is not None
    mock_http({"errmsg": "unauthorized"}, status=401)
    failed = await probe_connector(entry, CREDS, instance_id="probe", config=OctopConfig())
    assert failed["ok"] is False

    mock_http({"username": "octop"})
    success = await probe_connector(entry, CREDS, instance_id="probe", config=OctopConfig())
    assert success["ok"] is True
    assert success["tool_count"] == 13

    listed = handle_mcp_request(
        kind="cnb", creds=CREDS, body={"jsonrpc": "2.0", "id": 1, "method": "tools/list"}
    )
    assert len(listed["result"]["tools"]) == 13

    mock_http({"username": "octop"})
    called = handle_mcp_request(
        kind="cnb",
        creds=CREDS,
        body={
            "jsonrpc": "2.0",
            "id": 2,
            "method": "tools/call",
            "params": {"name": "get_me", "arguments": {}},
        },
    )
    assert json.loads(called["result"]["content"][0]["text"])["username"] == "octop"


def test_credentials_preserve_or_omit_cnb_oauth_refresh_fields() -> None:
    manual = validate_create_credentials("cnb", CREDS)
    assert "refresh_token" not in manual
    assert "expires_at" not in manual
    assert "oauth_client_id" not in manual

    oauth = validate_create_credentials(
        "cnb",
        {
            **CREDS,
            "refresh_token": "cnb-refresh-tok",
            "expires_in": 3600,
            "oauth_client_id": "cnb_cli",
        },
    )
    assert oauth["refresh_token"] == "cnb-refresh-tok"
    assert oauth["oauth_client_id"] == "cnb_cli"
    assert isinstance(oauth["expires_at"], int)
    assert oauth["expires_at"] > 0

    with pytest.raises(ValueError, match="refresh_token"):
        validate_create_credentials("cnb", {**CREDS, "refresh_token": "bad\nrefresh"})


def test_cnb_auto_refreshes_expiring_token_and_persists(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    original_client = httpx.Client
    requests: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        if str(request.url) == "https://cnb.cool/oauth2/token":
            return httpx.Response(
                200,
                json={
                    "access_token": "cnb-refreshed-token",
                    "refresh_token": "cnb-refreshed-rt",
                    "expires_in": 7200,
                },
            )
        assert request.headers["authorization"] == "Bearer cnb-refreshed-token"
        return httpx.Response(200, json={"id": "u1", "username": "octop"})

    monkeypatch.setattr(
        cnb.httpx,
        "Client",
        lambda **kwargs: original_client(transport=httpx.MockTransport(handler), **kwargs),
    )

    persisted: list[dict[str, Any]] = []
    creds: dict[str, Any] = {
        "base_url": "https://api.cnb.cool",
        "token": "cnb-expired-token",
        "refresh_token": "cnb-old-rt",
        "expires_at": 1,
        "oauth_client_id": "cnb_cli",
        "_on_creds_updated": persisted.append,
    }
    res = json.loads(cnb.call_tool(creds, "get_me", {}))
    assert res["username"] == "octop"
    assert len(requests) == 2
    assert creds["token"] == "cnb-refreshed-token"
    assert creds["refresh_token"] == "cnb-refreshed-rt"
    assert len(persisted) == 1
    assert persisted[0]["token"] == "cnb-refreshed-token"
    assert "_on_creds_updated" not in persisted[0]


def test_cnb_retries_once_on_401_with_refresh_token(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    original_client = httpx.Client
    requests: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        if str(request.url) == "https://cnb.cool/oauth2/token":
            return httpx.Response(
                200,
                json={
                    "access_token": "cnb-retried-token",
                    "refresh_token": "cnb-retried-rt",
                    "expires_in": 7200,
                },
            )
        if request.headers["authorization"] == "Bearer cnb-stale-token":
            return httpx.Response(401, json={"errmsg": "unauthorized"})
        assert request.headers["authorization"] == "Bearer cnb-retried-token"
        return httpx.Response(200, json={"id": "u2", "username": "octop-retry"})

    monkeypatch.setattr(
        cnb.httpx,
        "Client",
        lambda **kwargs: original_client(transport=httpx.MockTransport(handler), **kwargs),
    )

    creds: dict[str, Any] = {
        "base_url": "https://api.cnb.cool",
        "token": "cnb-stale-token",
        "refresh_token": "cnb-rt",
        "expires_at": 9_999_999_999,
    }
    res = json.loads(cnb.call_tool(creds, "get_me", {}))
    assert res["username"] == "octop-retry"
    assert len(requests) == 3
    assert creds["token"] == "cnb-retried-token"
