"""Gitea REST contract, credential validation, and gateway tools."""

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
from octop.infra.connectors.gateway.adapters import gitea
from octop.infra.connectors.gateway.protocol import handle_mcp_request
from octop.infra.connectors.probe import probe_connector
from octop.infra.errors import OctopError

CREDS = {"base_url": "https://gitea.example.com", "token": "gitea-test-token"}


@pytest.fixture
def mock_http(monkeypatch: pytest.MonkeyPatch) -> Callable[..., list[httpx.Request]]:
    original_client = httpx.Client

    def install(
        payload: Any = None,
        *,
        status: int = 200,
        text: str | None = None,
        headers: dict[str, str] | None = None,
        responses: list[httpx.Response] | None = None,
    ) -> list[httpx.Request]:
        calls: list[httpx.Request] = []
        queue = list(responses) if responses is not None else None

        def handler(request: httpx.Request) -> httpx.Response:
            calls.append(request)
            if queue is not None:
                return queue.pop(0)
            if text is not None:
                return httpx.Response(status, text=text, headers=headers)
            return httpx.Response(status, json=payload, headers=headers)

        def client(**kwargs: Any) -> httpx.Client:
            assert kwargs["follow_redirects"] is False
            return original_client(transport=httpx.MockTransport(handler), **kwargs)

        monkeypatch.setattr(gitea.httpx, "Client", client)
        return calls

    return install


@pytest.mark.parametrize(
    ("url", "expected"),
    [
        ("https://gitea.example.com/", "https://gitea.example.com"),
        ("https://gitea.example.com/api/v1", "https://gitea.example.com"),
        ("https://gitea.example.com/api/v1/", "https://gitea.example.com"),
        ("http://10.0.0.5:3000", "http://10.0.0.5:3000"),
    ],
)
def test_credentials_normalize_instance_url(url: str, expected: str) -> None:
    creds = validate_create_credentials("gitea", {**CREDS, "base_url": url})
    assert creds["base_url"] == expected
    assert creds["token"] == "gitea-test-token"
    assert creds["internal_token"]


@pytest.mark.parametrize(
    "url",
    [
        "https://gitea.example.com?token=secret",
        "https://gitea.example.com/#/login",
        "http://user:secret@gitea.example.com",
    ],
)
def test_credentials_reject_unsafe_urls(url: str) -> None:
    with pytest.raises((ValueError, OctopError)):
        validate_create_credentials("gitea", {**CREDS, "base_url": url})


@pytest.mark.parametrize("token", ["", "  ", "secret\nheader"])
def test_credentials_require_token(token: str) -> None:
    with pytest.raises(ValueError, match="Token"):
        validate_create_credentials("gitea", {**CREDS, "token": token})


def test_catalog_localizes_fields_and_marks_token_secret() -> None:
    entry = get_catalog_entry("gitea")
    assert entry is not None
    assert (entry.auth_kind, entry.category, entry.mcp_mode) == (
        "custom_fields",
        "professional",
        "gateway",
    )
    zh = catalog_entry_to_dict(entry, locale="zh")
    en = catalog_entry_to_dict(entry, locale="en")
    fields = {field["key"]: field for field in zh["credential_fields"]}
    assert fields["base_url"]["label"] == "实例地址"
    assert fields["base_url"]["required"] is True
    assert fields["token"]["secret"] is True
    assert fields["token"]["required"] is True
    assert en["description"].startswith("Self-hosted Git")


def test_get_me_sends_token_header(mock_http: Callable[..., list[httpx.Request]]) -> None:
    calls = mock_http({"login": "octop", "full_name": "Octop User"})
    result = json.loads(gitea.call_tool(CREDS, "get_me", {}))
    assert result == {
        "login": "octop",
        "full_name": "Octop User",
        "email": None,
        "is_admin": None,
        "html_url": None,
    }
    assert calls[0].url.path == "/api/v1/user"
    assert calls[0].headers["authorization"] == "token gitea-test-token"


def test_search_repositories_maps_rows(mock_http: Callable[..., list[httpx.Request]]) -> None:
    calls = mock_http(
        {
            "data": [{"full_name": "octop/docs", "stars_count": 3, "default_branch": "main"}],
            "ok": True,
        }
    )
    result = json.loads(
        gitea.call_tool(CREDS, "search_repositories", {"query": "docs", "limit": 5})
    )
    assert calls[0].url.path == "/api/v1/repos/search"
    assert dict(calls[0].url.params) == {"q": "docs", "page": "1", "limit": "5"}
    assert result["repositories"][0]["full_name"] == "octop/docs"
    assert result["repositories"][0]["stars"] == 3


def test_get_repository_returns_permissions_and_description_truncation(
    mock_http: Callable[..., list[httpx.Request]],
) -> None:
    calls = mock_http(
        {
            "full_name": "octop/docs",
            "description": "d" * 1500,
            "default_branch": "main",
            "stars_count": 12,
            "permissions": {"admin": False, "push": True, "pull": True},
        }
    )
    result = json.loads(
        gitea.call_tool(CREDS, "get_repository", {"owner": "octop", "repo": "docs"})
    )
    assert calls[0].url.path == "/api/v1/repos/octop/docs"
    assert result["permissions"] == {"admin": False, "push": True, "pull": True}
    assert len(result["description"]) == 1200
    assert result["description_truncated"] is True


def test_list_issues_filters_type_and_state(
    mock_http: Callable[..., list[httpx.Request]],
) -> None:
    calls = mock_http(
        [
            {
                "number": 7,
                "title": "Fix login",
                "state": "open",
                "user": {"login": "cocoyu"},
                "labels": [{"name": "bug"}],
                "body": "steps" * 900,
                "comments": 2,
            }
        ]
    )
    result = json.loads(
        gitea.call_tool(CREDS, "list_issues", {"owner": "octop", "repo": "docs", "kind": "issues"})
    )
    assert calls[0].url.path == "/api/v1/repos/octop/docs/issues"
    assert dict(calls[0].url.params)["type"] == "issues"
    issue = result["issues"][0]
    assert issue["number"] == 7
    assert issue["user"] == "cocoyu"
    assert issue["labels"] == ["bug"]
    assert issue["is_pull_request"] is False
    assert len(issue["body"]) == 1200
    assert issue["body_truncated"] is True


def test_list_issue_comments_marks_truncation(
    mock_http: Callable[..., list[httpx.Request]],
) -> None:
    mock_http(
        [
            {"id": 1, "user": {"login": "alice"}, "body": "short"},
            {"id": 2, "user": {"login": "bob"}, "body": "x" * 1500},
        ]
    )
    result = json.loads(
        gitea.call_tool(
            CREDS, "list_issue_comments", {"owner": "octop", "repo": "docs", "index": 7}
        )
    )
    assert result["comments"][0]["body_truncated"] is False
    assert result["comments"][1]["body_truncated"] is True
    assert len(result["comments"][1]["body"]) == 1200


def test_add_issue_comment_posts_body(mock_http: Callable[..., list[httpx.Request]]) -> None:
    calls = mock_http({"id": 11, "user": {"login": "octop"}, "body": "triaged"})
    result = json.loads(
        gitea.call_tool(
            CREDS,
            "add_issue_comment",
            {"owner": "octop", "repo": "docs", "index": 7, "body": "triaged"},
        )
    )
    assert calls[0].method == "POST"
    assert calls[0].url.path == "/api/v1/repos/octop/docs/issues/7/comments"
    assert json.loads(calls[0].content) == {"body": "triaged"}
    assert result["created"] is True
    assert result["comment"]["user"] == "octop"


def test_get_pull_request_reports_refs(mock_http: Callable[..., list[httpx.Request]]) -> None:
    mock_http(
        {
            "number": 9,
            "title": "Add gitea connector",
            "state": "open",
            "user": {"login": "octop"},
            "pull_request": {"merged": False},
            "head": {"ref": "feat/gitea", "repo": {"full_name": "octop/Octop"}},
            "base": {"ref": "main", "repo": {"full_name": "tencent/Octop"}},
        }
    )
    result = json.loads(
        gitea.call_tool(CREDS, "get_pull_request", {"owner": "octop", "repo": "Octop", "index": 9})
    )
    assert result["is_pull_request"] is True
    assert result["merged"] is False
    assert result["head_ref"] == "octop/Octop@feat/gitea"
    assert result["base_ref"] == "tencent/Octop@main"


def test_read_file_decodes_base64_and_truncates(
    mock_http: Callable[..., list[httpx.Request]],
) -> None:
    content = "# handbook\n" + "line\n" * 4000
    calls = mock_http(
        {
            "path": "docs/handbook.md",
            "type": "file",
            "size": len(content),
            "sha": "abc",
            "encoding": "base64",
            "content": base64.b64encode(content.encode()).decode(),
        }
    )
    result = json.loads(
        gitea.call_tool(
            CREDS,
            "read_file",
            {"owner": "octop", "repo": "docs", "filepath": "docs/handbook.md", "ref": "main"},
        )
    )
    assert calls[0].url.path == "/api/v1/repos/octop/docs/contents/docs/handbook.md"
    assert dict(calls[0].url.params) == {"ref": "main"}
    assert result["type"] == "file"
    assert result["truncated"] is True
    assert result["offset"] == 0
    assert result["total_chars"] == len(content)
    assert result["next_offset"] == 8000
    assert len(result["content"]) == 8000


def test_read_file_slices_large_file_with_offset_and_max_chars(
    mock_http: Callable[..., list[httpx.Request]],
) -> None:
    content = "0123456789" * 10
    mock_http(
        {
            "path": "README.md",
            "type": "file",
            "size": len(content),
            "sha": "abc",
            "encoding": "base64",
            "content": base64.b64encode(content.encode()).decode(),
        }
    )
    first = json.loads(
        gitea.call_tool(
            CREDS,
            "read_file",
            {
                "owner": "octop",
                "repo": "docs",
                "filepath": "README.md",
                "offset": 20,
                "max_chars": 30,
            },
        )
    )
    assert first["content"] == content[20:50]
    assert first["offset"] == 20
    assert first["next_offset"] == 50
    assert first["truncated"] is True

    tail = json.loads(
        gitea.call_tool(
            CREDS,
            "read_file",
            {
                "owner": "octop",
                "repo": "docs",
                "filepath": "README.md",
                "offset": 80,
                "max_chars": 30,
            },
        )
    )
    assert tail["content"] == content[80:]
    assert tail["next_offset"] is None
    assert tail["content_omitted"] is False
    assert tail["truncated"] is False


def test_read_file_marks_truncated_when_upstream_omits_large_blob(
    mock_http: Callable[..., list[httpx.Request]],
) -> None:
    mock_http(
        {
            "path": "assets/huge.bin",
            "type": "file",
            "size": 2_500_000,
            "sha": "999",
            "encoding": None,
            "content": "",
        }
    )
    result = json.loads(
        gitea.call_tool(
            CREDS, "read_file", {"owner": "octop", "repo": "docs", "filepath": "assets/huge.bin"}
        )
    )
    assert result["content"] == ""
    assert result["content_omitted"] is True
    assert result["truncated"] is True


def test_read_file_lists_repo_root_when_filepath_omitted(
    mock_http: Callable[..., list[httpx.Request]],
) -> None:
    calls = mock_http(
        [{"name": "README.md", "type": "file", "size": 42}, {"name": "src", "type": "dir"}]
    )
    result = json.loads(
        gitea.call_tool(CREDS, "read_file", {"owner": "octop", "repo": "docs", "ref": "develop"})
    )
    assert calls[0].url.path == "/api/v1/repos/octop/docs/contents"
    assert dict(calls[0].url.params) == {"ref": "develop"}
    assert result["type"] == "dir"
    assert result["path"] == ""
    assert result["entries_total"] == 2
    assert result["truncated"] is False
    assert [entry["name"] for entry in result["entries"]] == ["README.md", "src"]


def test_list_branches_supports_query_and_has_more(
    mock_http: Callable[..., list[httpx.Request]],
) -> None:
    calls = mock_http(
        [
            {
                "name": "main",
                "protected": True,
                "commit": {
                    "id": "abc123",
                    "message": "m" * 1400,
                    "timestamp": "2026-12-01T00:00:00Z",
                    "author": {"name": "Alice"},
                    "url": "https://gitea.example.com/octop/docs/commit/abc123",
                },
            }
        ],
        headers={"x-total-count": "3"},
    )
    result = json.loads(
        gitea.call_tool(
            CREDS,
            "list_branches",
            {"owner": "octop", "repo": "docs", "query": "main", "page": 1, "limit": 1},
        )
    )
    assert calls[0].url.path == "/api/v1/repos/octop/docs/branches"
    assert dict(calls[0].url.params) == {"page": "1", "limit": "1", "q": "main"}
    assert result["total"] == "3"
    assert result["has_more"] is True
    branch = result["branches"][0]
    assert branch["name"] == "main"
    assert branch["protected"] is True
    assert branch["commit_sha"] == "abc123"
    assert branch["commit_author"] == "Alice"
    assert branch["commit_message_truncated"] is True


def test_list_commits_passes_filters_and_paging(
    mock_http: Callable[..., list[httpx.Request]],
) -> None:
    calls = mock_http(
        [
            {
                "sha": "111aaa",
                "created": "2026-12-02T10:00:00Z",
                "html_url": "https://gitea.example.com/octop/docs/commit/111aaa",
                "commit": {
                    "message": "feat: add branches",
                    "author": {
                        "name": "Bob",
                        "email": "bob@example.com",
                        "date": "2026-12-02T10:00:00Z",
                    },
                },
                "parents": [{"sha": "000zzz"}],
            }
        ],
        headers={"x-total-count": "1"},
    )
    result = json.loads(
        gitea.call_tool(
            CREDS,
            "list_commits",
            {
                "owner": "octop",
                "repo": "docs",
                "sha": "develop",
                "path": "src/app.py",
                "since": "2026-12-01T00:00:00Z",
                "until": "2026-12-05T00:00:00Z",
                "limit": 10,
            },
        )
    )
    assert calls[0].url.path == "/api/v1/repos/octop/docs/commits"
    assert dict(calls[0].url.params) == {
        "page": "1",
        "limit": "10",
        "stat": "false",
        "verification": "false",
        "files": "false",
        "sha": "develop",
        "path": "src/app.py",
        "since": "2026-12-01T00:00:00Z",
        "until": "2026-12-05T00:00:00Z",
    }
    assert result["has_more"] is False
    commit = result["commits"][0]
    assert commit["sha"] == "111aaa"
    assert commit["author"] == "Bob"
    assert commit["parents"] == ["000zzz"]
    assert commit["message_truncated"] is False


def test_get_commit_truncates_files_and_optional_diff(
    mock_http: Callable[..., list[httpx.Request]],
) -> None:
    files = [{"filename": f"file_{i}.py", "status": "modified"} for i in range(60)]
    commit_payload = {
        "sha": "abc1234",
        "html_url": "https://gitea.example.com/octop/docs/commit/abc1234",
        "commit": {
            "message": "refactor: split module",
            "author": {
                "name": "Alice",
                "email": "alice@example.com",
                "date": "2026-12-02T00:00:00Z",
            },
            "committer": {"name": "Alice"},
        },
        "parents": [{"sha": "000111"}],
        "stats": {"total": 120, "additions": 80, "deletions": 40},
        "files": files,
    }
    diff_body = "diff --git a/a.py b/a.py\n" + ("+line\n" * 2000)
    calls = mock_http(
        responses=[
            httpx.Response(200, json=commit_payload),
            httpx.Response(200, text=diff_body, headers={"content-type": "text/plain"}),
        ]
    )
    result = json.loads(
        gitea.call_tool(
            CREDS,
            "get_commit",
            {"owner": "octop", "repo": "docs", "sha": "abc1234", "include_diff": True},
        )
    )
    assert len(calls) == 2
    assert calls[0].url.path == "/api/v1/repos/octop/docs/git/commits/abc1234"
    assert calls[1].url.path == "/api/v1/repos/octop/docs/git/commits/abc1234.diff"
    assert result["stats"] == {"total": 120, "additions": 80, "deletions": 40}
    assert result["files_total"] == 60
    assert result["files_truncated"] is True
    assert len(result["files"]) == 50
    assert result["diff_truncated"] is True
    assert result["diff_total_chars"] == len(diff_body)
    assert len(result["diff"]) == 8000


def test_compare_commits_aggregates_files_and_handles_diff(
    mock_http: Callable[..., list[httpx.Request]],
) -> None:
    compare_payload = {
        "total_commits": 3,
        "commits": [
            {
                "sha": "c1",
                "commit": {
                    "message": "first",
                    "author": {"name": "Alice", "date": "2026-12-01T00:00:00Z"},
                },
                "stats": {"total": 5, "additions": 5, "deletions": 0},
                "files": [
                    {"filename": "a.py", "status": "added"},
                    {"filename": "b.py", "status": "modified"},
                ],
            },
            {
                "sha": "c2",
                "commit": {
                    "message": "second",
                    "author": {"name": "Bob", "date": "2026-12-02T00:00:00Z"},
                },
                "stats": {"total": 3, "additions": 1, "deletions": 2},
                "files": [
                    {"filename": "b.py", "status": "modified"},
                    {"filename": "c.py", "status": "removed"},
                ],
            },
        ],
    }
    calls = mock_http(
        responses=[
            httpx.Response(200, json=compare_payload),
            httpx.Response(
                200, text="diff --git a/a.py b/a.py\n+hi\n", headers={"content-type": "text/plain"}
            ),
        ]
    )
    result = json.loads(
        gitea.call_tool(
            CREDS,
            "compare_commits",
            {
                "owner": "octop",
                "repo": "docs",
                "base": "release/1.0",
                "head": "feat/gitea",
                "limit": 1,
                "include_diff": True,
            },
        )
    )
    assert calls[0].url.path == "/api/v1/repos/octop/docs/compare/release/1.0...feat/gitea"
    assert calls[1].url.path == "/api/v1/repos/octop/docs/compare/release/1.0...feat/gitea"
    assert dict(calls[1].url.params) == {"output": "diff"}
    assert result["total_commits"] == 3
    assert result["commits_truncated"] is True
    assert len(result["commits"]) == 1
    assert [item["filename"] for item in result["changed_files"]] == ["a.py", "b.py", "c.py"]
    assert result["changed_files_total"] == 3
    assert result["changed_files_truncated"] is False
    assert result["diff_supported"] is True
    assert result["diff_truncated"] is False
    assert result["diff"].startswith("diff --git")


def test_compare_commits_gracefully_handles_legacy_json_diff_response(
    mock_http: Callable[..., list[httpx.Request]],
) -> None:
    payload = {"total_commits": 1, "commits": []}
    mock_http(
        responses=[
            httpx.Response(200, json=payload),
            httpx.Response(200, json=payload, headers={"content-type": "application/json"}),
        ]
    )
    result = json.loads(
        gitea.call_tool(
            CREDS,
            "compare_commits",
            {
                "owner": "octop",
                "repo": "docs",
                "base": "main",
                "head": "develop",
                "include_diff": True,
            },
        )
    )
    assert result["diff"] is None
    assert result["diff_supported"] is False
    assert result["diff_truncated"] is False


def test_list_branches_falls_back_has_more_without_total_header(
    mock_http: Callable[..., list[httpx.Request]],
) -> None:
    mock_http([{"name": "main", "protected": False, "commit": {"id": "aaa"}}])
    result = json.loads(
        gitea.call_tool(CREDS, "list_branches", {"owner": "octop", "repo": "docs", "limit": 1})
    )
    assert result["total"] is None
    assert result["has_more"] is True


def test_invalid_ref_error_is_localized_to_zh() -> None:
    with pytest.raises(ValueError, match="请提供有效的 sha 分支、标签或提交 SHA"):
        gitea.call_tool(
            {**CREDS, "_locale": "zh"},
            "get_commit",
            {"owner": "octop", "repo": "docs", "sha": "../bad"},
        )


def test_read_file_lists_directories(mock_http: Callable[..., list[httpx.Request]]) -> None:
    calls = mock_http(
        [{"name": "setup.md", "type": "file", "size": 12}, {"name": "img", "type": "dir"}]
    )
    result = json.loads(
        gitea.call_tool(CREDS, "read_file", {"owner": "octop", "repo": "docs", "filepath": "docs"})
    )
    assert calls[0].url.path == "/api/v1/repos/octop/docs/contents/docs"
    assert result["type"] == "dir"
    assert [entry["name"] for entry in result["entries"]] == ["setup.md", "img"]


def test_read_file_allows_dotfiles(mock_http: Callable[..., list[httpx.Request]]) -> None:
    calls = mock_http(
        {
            "type": "file",
            "size": 10,
            "sha": "def",
            "encoding": "base64",
            "content": base64.b64encode(b"*.pyc\n").decode(),
        }
    )
    result = json.loads(
        gitea.call_tool(
            CREDS,
            "read_file",
            {"owner": "octop", "repo": "docs", "filepath": ".github/workflows/ci.yml"},
        )
    )
    assert calls[0].url.path == "/api/v1/repos/octop/docs/contents/.github/workflows/ci.yml"
    assert result["content"] == "*.pyc\n"


@pytest.mark.parametrize(
    ("tool", "args"),
    [
        ("get_issue", {"owner": "../evil", "repo": "docs", "index": 1}),
        ("get_issue", {"owner": "octop", "repo": "docs/../../x", "index": 1}),
        ("get_issue", {"owner": "octop", "repo": "docs", "index": "abc"}),
        ("read_file", {"owner": "octop", "repo": "docs", "filepath": "a/../b", "ref": ""}),
        ("read_file", {"owner": "octop", "repo": "docs", "filepath": "./README.md"}),
        ("read_file", {"owner": "octop", "repo": "docs", "filepath": "."}),
        ("read_file", {"owner": "octop", "repo": "docs", "filepath": "README.md", "offset": -1}),
        ("read_file", {"owner": "octop", "repo": "docs", "filepath": "README.md", "offset": True}),
        ("read_file", {"owner": "octop", "repo": "docs", "filepath": "README.md", "max_chars": 0}),
        ("list_commits", {"owner": "octop", "repo": "docs", "path": "../secret"}),
        ("get_commit", {"owner": "octop", "repo": "docs", "sha": "../main"}),
        ("get_commit", {"owner": "octop", "repo": "docs", "sha": "abc?x=1"}),
        ("get_commit", {"owner": "octop", "repo": "docs", "sha": "abc%2fdef"}),
        ("compare_commits", {"owner": "octop", "repo": "docs", "base": "a..b", "head": "main"}),
        ("compare_commits", {"owner": "octop", "repo": "docs", "base": "/main", "head": "dev"}),
        ("compare_commits", {"owner": "octop", "repo": "docs", "base": "main", "head": "a//b"}),
        (
            "compare_commits",
            {"owner": "octop", "repo": "docs", "base": "main", "head": "dev", "limit": False},
        ),
        ("list_branches", {"owner": "octop", "repo": "docs", "page": "abc"}),
        ("list_branches", {"owner": "octop", "repo": "docs", "limit": True}),
        ("get_commit", {"owner": "octop", "repo": "docs", "sha": "main", "include_diff": "false"}),
    ],
)
def test_tool_args_reject_path_injection(tool: str, args: dict[str, Any]) -> None:
    with pytest.raises(ValueError):
        gitea.call_tool(CREDS, tool, args)


@pytest.mark.parametrize("status", [401, 403, 404, 500])
def test_probe_fails_on_http_errors(
    status: int, mock_http: Callable[..., list[httpx.Request]]
) -> None:
    calls = mock_http({"message": "token is invalid"}, status=status)
    with pytest.raises(ValueError, match=f"HTTP {status}"):
        gitea.probe_credentials(CREDS)
    assert len(calls) == 1


def test_probe_localizes_error_to_zh(mock_http: Callable[..., list[httpx.Request]]) -> None:
    mock_http({"message": "unauthorized"}, status=401)
    with pytest.raises(ValueError, match="Gitea 请求失败：HTTP 401"):
        gitea.probe_credentials({**CREDS, "_locale": "zh"})


def test_probe_error_message_hides_token(mock_http: Callable[..., list[httpx.Request]]) -> None:
    mock_http({"message": "bad token gitea-test-token"}, status=401)
    with pytest.raises(ValueError) as exc:
        gitea.probe_credentials(CREDS)
    assert "gitea-test-token" not in str(exc.value)
    assert "***" in str(exc.value)


def test_probe_rejects_non_json(mock_http: Callable[..., list[httpx.Request]]) -> None:
    mock_http(text="<html>sign in</html>")
    with pytest.raises(ValueError, match="invalid API response"):
        gitea.probe_credentials(CREDS)


def test_probe_rejects_redirects(mock_http: Callable[..., list[httpx.Request]]) -> None:
    calls = mock_http(None, status=302)
    with pytest.raises(ValueError, match="HTTP 302"):
        gitea.probe_credentials(CREDS)
    assert len(calls) == 1


async def test_gateway_probe_and_tools_flow(mock_http: Callable[..., list[httpx.Request]]) -> None:
    entry = get_catalog_entry("gitea")
    assert entry is not None
    mock_http({"message": "unauthorized"}, status=401)
    failed = await probe_connector(entry, CREDS, instance_id="probe", config=OctopConfig())
    assert failed["ok"] is False
    mock_http({"login": "octop"})
    success = await probe_connector(entry, CREDS, instance_id="probe", config=OctopConfig())
    assert success["ok"] is True
    assert len(success["tools"]) == len(gitea.TOOLS)


def test_gateway_mcp_routes_calls(mock_http: Callable[..., list[httpx.Request]]) -> None:
    mock_http({"login": "octop"})
    listed = handle_mcp_request(
        kind="gitea", creds=CREDS, body={"jsonrpc": "2.0", "id": 1, "method": "tools/list"}
    )
    assert [tool["name"] for tool in listed["result"]["tools"]][:2] == [
        "get_me",
        "search_repositories",
    ]
    called = handle_mcp_request(
        kind="gitea",
        creds=CREDS,
        body={
            "jsonrpc": "2.0",
            "id": 2,
            "method": "tools/call",
            "params": {"name": "get_me", "arguments": {}},
        },
    )
    assert json.loads(called["result"]["content"][0]["text"])["login"] == "octop"
