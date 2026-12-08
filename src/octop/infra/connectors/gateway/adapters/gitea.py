"""Gitea self-hosted Git tools using the public REST API v1."""

from __future__ import annotations

import base64
import json
import re
from collections.abc import Callable
from typing import Any
from urllib.parse import quote

import httpx

from octop.i18n import tr
from octop.infra.connectors.builder import normalize_gitea_base_url

_MAX_RESULTS = 20
_MAX_FILES = 50
_MAX_DIR_ENTRIES = 200
_BODY_CHARS = 1200
_FILE_CHARS = 8000
_MAX_FILE_CHARS = 20000
_DIFF_CHARS = 8000
_PAGE_SIZE = {"type": "integer", "minimum": 1, "maximum": 50}
_PAGING = {
    "page": {"type": "integer", "minimum": 1, "description": "Page number; default 1"},
    "limit": {**_PAGE_SIZE, "description": "Items per page; default 20"},
}
_REPO_REF = {
    "owner": {"type": "string", "minLength": 1, "description": "Repository owner (user or org)"},
    "repo": {"type": "string", "minLength": 1, "description": "Repository name"},
}

TOOLS: list[dict[str, Any]] = [
    {
        "name": "get_me",
        "description": "Show the authenticated Gitea user behind the configured token.",
        "inputSchema": {"type": "object", "properties": {}},
    },
    {
        "name": "search_repositories",
        "description": "Search repositories on the Gitea instance by keyword, with pagination.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "query": {"type": "string", "minLength": 1, "description": "Search keyword"},
                **_PAGING,
            },
            "required": ["query"],
        },
    },
    {
        "name": "list_my_repositories",
        "description": "List repositories owned by or accessible to the authenticated user.",
        "inputSchema": {"type": "object", "properties": {**_PAGING}},
    },
    {
        "name": "get_repository",
        "description": "Get repository details (description, default branch, stars, permissions).",
        "inputSchema": {
            "type": "object",
            "properties": {**_REPO_REF},
            "required": ["owner", "repo"],
        },
    },
    {
        "name": "list_issues",
        "description": (
            "List issues (or pull requests) of a repository, newest first. "
            "Use state=open/closed/all and kind=issues/pulls to filter."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                **_REPO_REF,
                "state": {
                    "type": "string",
                    "enum": ["open", "closed", "all"],
                    "description": "Issue state; default open",
                },
                "kind": {
                    "type": "string",
                    "enum": ["issues", "pulls"],
                    "description": "List plain issues or pull requests; default issues",
                },
                **_PAGING,
            },
            "required": ["owner", "repo"],
        },
    },
    {
        "name": "get_issue",
        "description": "Get one issue (or pull request) with title, body, labels, and assignees.",
        "inputSchema": {
            "type": "object",
            "properties": {
                **_REPO_REF,
                "index": {"type": "integer", "minimum": 1, "description": "Issue number"},
            },
            "required": ["owner", "repo", "index"],
        },
    },
    {
        "name": "list_issue_comments",
        "description": "List the comment thread of one issue (or pull request).",
        "inputSchema": {
            "type": "object",
            "properties": {
                **_REPO_REF,
                "index": {"type": "integer", "minimum": 1, "description": "Issue number"},
                **_PAGING,
            },
            "required": ["owner", "repo", "index"],
        },
    },
    {
        "name": "add_issue_comment",
        "description": "Post a new comment on an issue or pull request (requires token write scope).",
        "inputSchema": {
            "type": "object",
            "properties": {
                **_REPO_REF,
                "index": {"type": "integer", "minimum": 1, "description": "Issue number"},
                "body": {"type": "string", "minLength": 1, "description": "Comment text"},
            },
            "required": ["owner", "repo", "index", "body"],
        },
    },
    {
        "name": "list_pull_requests",
        "description": "List pull requests of a repository. Use state=open/closed/all to filter.",
        "inputSchema": {
            "type": "object",
            "properties": {
                **_REPO_REF,
                "state": {
                    "type": "string",
                    "enum": ["open", "closed", "all"],
                    "description": "Pull request state; default open",
                },
                **_PAGING,
            },
            "required": ["owner", "repo"],
        },
    },
    {
        "name": "get_pull_request",
        "description": "Get one pull request with base/head refs, body, and merge status.",
        "inputSchema": {
            "type": "object",
            "properties": {
                **_REPO_REF,
                "index": {"type": "integer", "minimum": 1, "description": "Pull request number"},
            },
            "required": ["owner", "repo", "index"],
        },
    },
    {
        "name": "list_branches",
        "description": "List repository branches and their latest commits, with optional name filter and pagination.",
        "inputSchema": {
            "type": "object",
            "properties": {
                **_REPO_REF,
                "query": {
                    "type": "string",
                    "description": "Optional branch name keyword filter",
                },
                **_PAGING,
            },
            "required": ["owner", "repo"],
        },
    },
    {
        "name": "list_commits",
        "description": (
            "List commits in a repository by branch/ref, file path, or ISO-8601 time range, "
            "with pagination."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                **_REPO_REF,
                "sha": {
                    "type": "string",
                    "minLength": 1,
                    "description": "Branch name, tag, or commit SHA; defaults to the default branch",
                },
                "path": {
                    "type": "string",
                    "description": "Optional file or directory path inside the repository to filter commits",
                },
                "since": {
                    "type": "string",
                    "description": "Optional ISO-8601 lower bound timestamp (e.g. 2026-01-01T00:00:00Z)",
                },
                "until": {
                    "type": "string",
                    "description": "Optional ISO-8601 upper bound timestamp (e.g. 2026-02-01T00:00:00Z)",
                },
                **_PAGING,
            },
            "required": ["owner", "repo"],
        },
    },
    {
        "name": "get_commit",
        "description": (
            "Get details of one commit (author, timestamp, message, stats, changed files, "
            "and optional truncated unified diff)."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                **_REPO_REF,
                "sha": {
                    "type": "string",
                    "minLength": 1,
                    "description": "Commit SHA, branch, or tag to inspect",
                },
                "include_diff": {
                    "type": "boolean",
                    "description": "When true, also fetch a truncated unified diff; default false",
                },
            },
            "required": ["owner", "repo", "sha"],
        },
    },
    {
        "name": "compare_commits",
        "description": (
            "Compare two refs (base...head) to get commits, changed files summary, "
            "and optional truncated unified diff."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                **_REPO_REF,
                "base": {
                    "type": "string",
                    "minLength": 1,
                    "description": "Base branch, tag, or commit SHA",
                },
                "head": {
                    "type": "string",
                    "minLength": 1,
                    "description": "Head branch, tag, or commit SHA",
                },
                "include_diff": {
                    "type": "boolean",
                    "description": "When true, also fetch a truncated unified diff; default false",
                },
                "limit": {
                    **_PAGE_SIZE,
                    "description": "Max commits returned in summary (1-50); default 20",
                },
            },
            "required": ["owner", "repo", "base", "head"],
        },
    },
    {
        "name": "read_file",
        "description": (
            "Read a file (with optional offset/max_chars slicing) or list a directory "
            "(omit filepath for repo root) from a repository at a given ref."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                **_REPO_REF,
                "filepath": {
                    "type": "string",
                    "description": "Slash-separated path inside the repository; omit for root directory",
                },
                "ref": {
                    "type": "string",
                    "minLength": 1,
                    "description": "Branch, tag, or commit SHA; default the default branch",
                },
                "offset": {
                    "type": "integer",
                    "minimum": 0,
                    "description": "Character offset for slicing large files; default 0",
                },
                "max_chars": {
                    "type": "integer",
                    "minimum": 1,
                    "maximum": _MAX_FILE_CHARS,
                    "description": f"Max characters to return (1-{_MAX_FILE_CHARS}); default {_FILE_CHARS}",
                },
            },
            "required": ["owner", "repo"],
        },
    },
]


def list_tools() -> list[dict[str, Any]]:
    return TOOLS


def _text(creds: dict[str, Any], key: str, **kwargs: object) -> str:
    return tr(f"gitea.{key}", str(creds.get("_locale") or "en"), **kwargs)


def _token(creds: dict[str, Any]) -> str:
    token = str(creds.get("token") or creds.get("api_key") or "").strip()
    if not token or any(char in token for char in "\r\n\x00"):
        raise ValueError(_text(creds, "token_required"))
    return token


def _slug(creds: dict[str, Any], args: dict[str, Any], key: str) -> str:
    value = str(args.get(key) or "").strip()
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]*", value) or ".." in value:
        raise ValueError(_text(creds, "invalid_slug", field=key))
    return value


def _index(creds: dict[str, Any], args: dict[str, Any]) -> int:
    raw = args.get("index")
    if raw is None:
        raise ValueError(_text(creds, "invalid_index"))
    try:
        index = int(raw)
    except (TypeError, ValueError) as exc:
        raise ValueError(_text(creds, "invalid_index")) from exc
    if index < 1:
        raise ValueError(_text(creds, "invalid_index"))
    return index


def _filepath(
    creds: dict[str, Any],
    args: dict[str, Any],
    *,
    key: str = "filepath",
    allow_empty: bool = False,
) -> str:
    raw = args.get(key)
    raw_text = str(raw).strip() if raw is not None else ""
    if not raw_text:
        if allow_empty:
            return ""
        raise ValueError(_text(creds, "invalid_path"))
    value = raw_text.strip("/")
    if not value:
        raise ValueError(_text(creds, "invalid_path"))
    for segment in value.split("/"):
        if (
            segment in {".", ".."}
            or ".." in segment
            or not re.fullmatch(r"[A-Za-z0-9._-]+", segment)
        ):
            raise ValueError(_text(creds, "invalid_path"))
    return value


def _git_ref(creds: dict[str, Any], args: dict[str, Any], key: str) -> str:
    value = str(args.get(key) or "").strip()
    if (
        not value
        or value.startswith("/")
        or value.endswith("/")
        or "//" in value
        or ".." in value
        or any(char.isspace() or char in "\r\n\x00\\?#%" for char in value)
    ):
        raise ValueError(_text(creds, "invalid_ref", field=key))
    return value


def _non_negative_int(
    creds: dict[str, Any],
    args: dict[str, Any],
    key: str,
    *,
    default: int,
    minimum: int = 0,
    maximum: int | None = None,
) -> int:
    raw = args.get(key)
    if raw is None:
        return default
    if isinstance(raw, (bool, float)):
        raise ValueError(_text(creds, "invalid_number", field=key))
    try:
        value = int(raw)
    except (TypeError, ValueError) as exc:
        raise ValueError(_text(creds, "invalid_number", field=key)) from exc
    if value < minimum:
        raise ValueError(_text(creds, "invalid_number", field=key))
    if maximum is not None:
        value = min(value, maximum)
    return value


def _bool_arg(creds: dict[str, Any], args: dict[str, Any], key: str) -> bool:
    raw = args.get(key)
    if raw is None:
        return False
    if isinstance(raw, bool):
        return raw
    raise ValueError(_text(creds, "invalid_boolean", field=key))


def _ref(args: dict[str, Any]) -> str:
    # A ref travels in the query string, so it has no path-injection surface.
    return str(args.get("ref") or "").strip()


def _page(creds: dict[str, Any], args: dict[str, Any]) -> tuple[int, int]:
    return (
        _non_negative_int(creds, args, "page", default=1, minimum=1),
        _non_negative_int(creds, args, "limit", default=_MAX_RESULTS, minimum=1, maximum=50),
    )


def _send_request(
    creds: dict[str, Any],
    method: str,
    path: str,
    *,
    accept: str = "application/json",
    params: dict[str, Any] | None = None,
    body: dict[str, Any] | None = None,
) -> httpx.Response:
    base_url = normalize_gitea_base_url(str(creds.get("base_url") or ""))
    token = _token(creds)
    try:
        with httpx.Client(timeout=30.0, follow_redirects=False) as client:
            response = client.request(
                method,
                f"{base_url}/api/v1{path}",
                headers={
                    "Accept": accept,
                    "Authorization": f"token {token}",
                },
                params=params,
                json=body,
            )
        response.raise_for_status()
    except httpx.HTTPStatusError as exc:
        reason = str(_message(exc.response) or exc.response.status_code)
        raise ValueError(
            _text(
                creds,
                "http_error",
                status=exc.response.status_code,
                reason=reason.replace(token, "***")[:300],
            )
        ) from exc
    except httpx.HTTPError as exc:
        raise ValueError(_text(creds, "network_error")) from exc
    # Redirects must never forward the credential to another host.
    if response.is_redirect:
        raise ValueError(_text(creds, "http_error", status=response.status_code, reason="redirect"))
    return response


def _request(
    creds: dict[str, Any],
    method: str,
    path: str,
    *,
    params: dict[str, Any] | None = None,
    body: dict[str, Any] | None = None,
) -> tuple[httpx.Response, Any]:
    response = _send_request(creds, method, path, params=params, body=body)
    try:
        payload = response.json()
    except ValueError as exc:
        raise ValueError(_text(creds, "invalid_response")) from exc
    return response, payload


def _request_text(
    creds: dict[str, Any],
    method: str,
    path: str,
    *,
    params: dict[str, Any] | None = None,
) -> tuple[httpx.Response, str]:
    response = _send_request(creds, method, path, accept="text/plain", params=params)
    return response, response.text


def _message(response: httpx.Response) -> str:
    try:
        payload = response.json()
    except ValueError:
        return ""
    if isinstance(payload, dict):
        return str(payload.get("message") or "")
    return ""


def _clip(value: Any, limit: int) -> tuple[str, bool]:
    text = str(value or "")
    return text[:limit], len(text) > limit


def _user(item: dict[str, Any]) -> Any:
    return (item.get("user") or {}).get("login") if isinstance(item.get("user"), dict) else None


def _permissions(row: dict[str, Any]) -> dict[str, bool] | None:
    perms = row.get("permissions")
    if not isinstance(perms, dict):
        return None
    return {
        "admin": bool(perms.get("admin")),
        "push": bool(perms.get("push")),
        "pull": bool(perms.get("pull")),
    }


def _repository(row: dict[str, Any]) -> dict[str, Any]:
    description, description_truncated = _clip(row.get("description"), _BODY_CHARS)
    return {
        "full_name": row.get("full_name"),
        "description": description,
        "description_truncated": description_truncated,
        "default_branch": row.get("default_branch"),
        "stars": row.get("stars_count"),
        "forks": row.get("forks_count"),
        "open_issues": row.get("open_issues_count"),
        "updated_at": row.get("updated_at"),
        "html_url": row.get("html_url"),
        "archived": row.get("archived"),
        "permissions": _permissions(row),
    }


def _issue(row: dict[str, Any]) -> dict[str, Any]:
    body, body_truncated = _clip(row.get("body"), _BODY_CHARS)
    return {
        "number": row.get("number"),
        "title": row.get("title"),
        "state": row.get("state"),
        "is_pull_request": isinstance(row.get("pull_request"), dict),
        "user": _user(row),
        "labels": [label.get("name") for label in row.get("labels") or []],
        "assignees": [user.get("login") for user in row.get("assignees") or []],
        "body": body,
        "body_truncated": body_truncated,
        "created_at": row.get("created_at"),
        "updated_at": row.get("updated_at"),
        "comments": row.get("comments"),
        "html_url": row.get("html_url"),
    }


def _comment(row: dict[str, Any]) -> dict[str, Any]:
    body, body_truncated = _clip(row.get("body"), _BODY_CHARS)
    return {
        "id": row.get("id"),
        "user": _user(row),
        "body": body,
        "body_truncated": body_truncated,
        "created_at": row.get("created_at"),
        "updated_at": row.get("updated_at"),
    }


def _dict(value: Any) -> dict[str, Any]:
    return value if isinstance(value, dict) else {}


def _branch(row: dict[str, Any]) -> dict[str, Any]:
    commit = _dict(row.get("commit"))
    author = _dict(commit.get("author"))
    message, message_truncated = _clip(commit.get("message"), _BODY_CHARS)
    return {
        "name": row.get("name"),
        "protected": bool(row.get("protected")),
        "commit_sha": commit.get("id"),
        "commit_message": message,
        "commit_message_truncated": message_truncated,
        "commit_timestamp": commit.get("timestamp"),
        "commit_author": author.get("name") or author.get("username"),
        "commit_url": commit.get("url"),
    }


def _commit_summary(row: dict[str, Any]) -> dict[str, Any]:
    commit = _dict(row.get("commit"))
    git_author = _dict(commit.get("author"))
    user_author = _dict(row.get("author"))
    message, message_truncated = _clip(commit.get("message"), _BODY_CHARS)
    parents = [
        parent.get("sha")
        for parent in row.get("parents") or []
        if isinstance(parent, dict) and parent.get("sha")
    ]
    return {
        "sha": row.get("sha"),
        "message": message,
        "message_truncated": message_truncated,
        "author": git_author.get("name") or user_author.get("login"),
        "author_email": git_author.get("email"),
        "date": git_author.get("date") or row.get("created"),
        "parents": parents,
        "html_url": row.get("html_url"),
    }


def _commit_stats(row: dict[str, Any]) -> dict[str, Any] | None:
    stats = row.get("stats")
    if not isinstance(stats, dict):
        return None
    return {
        "total": stats.get("total"),
        "additions": stats.get("additions"),
        "deletions": stats.get("deletions"),
    }


def _commit_files(rows: Any) -> tuple[list[dict[str, Any]], int, bool]:
    valid = [
        {"filename": item.get("filename"), "status": item.get("status")}
        for item in (rows if isinstance(rows, list) else [])
        if isinstance(item, dict) and item.get("filename")
    ]
    return valid[:_MAX_FILES], len(valid), len(valid) > _MAX_FILES


def _has_more(total: str | None, page: int, limit: int, returned: int) -> bool:
    if total is not None:
        return page * limit < int(total)
    return returned >= limit


def _pull(row: dict[str, Any]) -> dict[str, Any]:
    out = _issue(row)
    pr = row.get("pull_request") or {}
    if isinstance(pr, dict):
        out["merged"] = pr.get("merged")
    for side in ("head", "base"):
        endpoint = row.get(side) or {}
        repo = endpoint.get("repo") or {}
        out[f"{side}_ref"] = (
            f"{repo.get('full_name')}@{endpoint.get('ref')}"
            if repo.get("full_name") and endpoint.get("ref")
            else None
        )
    return out


def _total(response: httpx.Response) -> str | None:
    total = response.headers.get("x-total-count")
    return total if total and total.isdigit() else None


def _get_me(creds: dict[str, Any]) -> dict[str, Any]:
    _, payload = _request(creds, "GET", "/user")
    if not isinstance(payload, dict):
        raise ValueError(_text(creds, "invalid_response"))
    return {
        "login": payload.get("login"),
        "full_name": payload.get("full_name"),
        "email": payload.get("email"),
        "is_admin": payload.get("is_admin"),
        "html_url": payload.get("html_url"),
    }


def _search_repositories(creds: dict[str, Any], args: dict[str, Any]) -> dict[str, Any]:
    query = str(args.get("query") or "").strip()
    if not query:
        raise ValueError(_text(creds, "query_required"))
    page, limit = _page(creds, args)
    response, payload = _request(
        creds, "GET", "/repos/search", params={"q": query, "page": page, "limit": limit}
    )
    rows = payload.get("data") if isinstance(payload, dict) else None
    if not isinstance(rows, list):
        raise ValueError(_text(creds, "invalid_response"))
    return {
        "query": query,
        "page": page,
        "total": _total(response),
        "repositories": [_repository(row) for row in rows[:limit] if isinstance(row, dict)],
    }


def _list_my_repositories(creds: dict[str, Any], args: dict[str, Any]) -> dict[str, Any]:
    page, limit = _page(creds, args)
    response, payload = _request(creds, "GET", "/user/repos", params={"page": page, "limit": limit})
    if not isinstance(payload, list):
        raise ValueError(_text(creds, "invalid_response"))
    return {
        "page": page,
        "total": _total(response),
        "repositories": [_repository(row) for row in payload[:limit] if isinstance(row, dict)],
    }


def _get_repository(creds: dict[str, Any], args: dict[str, Any]) -> dict[str, Any]:
    owner, repo = _slug(creds, args, "owner"), _slug(creds, args, "repo")
    _, payload = _request(creds, "GET", f"/repos/{owner}/{repo}")
    if not isinstance(payload, dict):
        raise ValueError(_text(creds, "invalid_response"))
    return _repository(payload)


def _list_issues(creds: dict[str, Any], args: dict[str, Any]) -> dict[str, Any]:
    owner, repo = _slug(creds, args, "owner"), _slug(creds, args, "repo")
    state = str(args.get("state") or "open")
    kind = str(args.get("kind") or "issues")
    page, limit = _page(creds, args)
    response, payload = _request(
        creds,
        "GET",
        f"/repos/{owner}/{repo}/issues",
        params={"state": state, "type": kind, "page": page, "limit": limit},
    )
    if not isinstance(payload, list):
        raise ValueError(_text(creds, "invalid_response"))
    return {
        "owner": owner,
        "repo": repo,
        "state": state,
        "kind": kind,
        "page": page,
        "total": _total(response),
        "issues": [_issue(row) for row in payload[:limit] if isinstance(row, dict)],
    }


def _get_issue(creds: dict[str, Any], args: dict[str, Any]) -> dict[str, Any]:
    owner, repo = _slug(creds, args, "owner"), _slug(creds, args, "repo")
    index = _index(creds, args)
    _, payload = _request(creds, "GET", f"/repos/{owner}/{repo}/issues/{index}")
    if not isinstance(payload, dict):
        raise ValueError(_text(creds, "invalid_response"))
    return _issue(payload)


def _list_issue_comments(creds: dict[str, Any], args: dict[str, Any]) -> dict[str, Any]:
    owner, repo = _slug(creds, args, "owner"), _slug(creds, args, "repo")
    index = _index(creds, args)
    page, limit = _page(creds, args)
    response, payload = _request(
        creds,
        "GET",
        f"/repos/{owner}/{repo}/issues/{index}/comments",
        params={"page": page, "limit": limit},
    )
    if not isinstance(payload, list):
        raise ValueError(_text(creds, "invalid_response"))
    return {
        "owner": owner,
        "repo": repo,
        "index": index,
        "page": page,
        "total": _total(response),
        "comments": [_comment(row) for row in payload[:limit] if isinstance(row, dict)],
    }


def _add_issue_comment(creds: dict[str, Any], args: dict[str, Any]) -> dict[str, Any]:
    owner, repo = _slug(creds, args, "owner"), _slug(creds, args, "repo")
    index = _index(creds, args)
    body = str(args.get("body") or "").strip()
    if not body:
        raise ValueError(_text(creds, "body_required"))
    _, payload = _request(
        creds, "POST", f"/repos/{owner}/{repo}/issues/{index}/comments", body={"body": body}
    )
    if not isinstance(payload, dict):
        raise ValueError(_text(creds, "invalid_response"))
    return {"created": True, "comment": _comment(payload)}


def _list_pull_requests(creds: dict[str, Any], args: dict[str, Any]) -> dict[str, Any]:
    owner, repo = _slug(creds, args, "owner"), _slug(creds, args, "repo")
    state = str(args.get("state") or "open")
    page, limit = _page(creds, args)
    response, payload = _request(
        creds,
        "GET",
        f"/repos/{owner}/{repo}/pulls",
        params={"state": state, "page": page, "limit": limit},
    )
    if not isinstance(payload, list):
        raise ValueError(_text(creds, "invalid_response"))
    return {
        "owner": owner,
        "repo": repo,
        "state": state,
        "page": page,
        "total": _total(response),
        "pull_requests": [_pull(row) for row in payload[:limit] if isinstance(row, dict)],
    }


def _get_pull_request(creds: dict[str, Any], args: dict[str, Any]) -> dict[str, Any]:
    owner, repo = _slug(creds, args, "owner"), _slug(creds, args, "repo")
    index = _index(creds, args)
    _, payload = _request(creds, "GET", f"/repos/{owner}/{repo}/pulls/{index}")
    if not isinstance(payload, dict):
        raise ValueError(_text(creds, "invalid_response"))
    return _pull(payload)


def _list_branches(creds: dict[str, Any], args: dict[str, Any]) -> dict[str, Any]:
    owner, repo = _slug(creds, args, "owner"), _slug(creds, args, "repo")
    page, limit = _page(creds, args)
    params: dict[str, Any] = {"page": page, "limit": limit}
    query = str(args.get("query") or "").strip()
    if query:
        params["q"] = query
    response, payload = _request(creds, "GET", f"/repos/{owner}/{repo}/branches", params=params)
    if not isinstance(payload, list):
        raise ValueError(_text(creds, "invalid_response"))
    branches = [_branch(row) for row in payload[:limit] if isinstance(row, dict)]
    total = _total(response)
    return {
        "owner": owner,
        "repo": repo,
        "page": page,
        "limit": limit,
        "total": total,
        "has_more": _has_more(total, page, limit, len(branches)),
        "branches": branches,
    }


def _list_commits(creds: dict[str, Any], args: dict[str, Any]) -> dict[str, Any]:
    owner, repo = _slug(creds, args, "owner"), _slug(creds, args, "repo")
    page, limit = _page(creds, args)
    params: dict[str, Any] = {
        "page": page,
        "limit": limit,
        "stat": "false",
        "verification": "false",
        "files": "false",
    }
    sha = str(args.get("sha") or "").strip()
    if sha:
        params["sha"] = sha
    path = _filepath(creds, args, key="path", allow_empty=True)
    if path:
        params["path"] = path
    for bound in ("since", "until"):
        raw = str(args.get(bound) or "").strip()
        if raw:
            params[bound] = raw
    response, payload = _request(creds, "GET", f"/repos/{owner}/{repo}/commits", params=params)
    if not isinstance(payload, list):
        raise ValueError(_text(creds, "invalid_response"))
    commits = [_commit_summary(row) for row in payload[:limit] if isinstance(row, dict)]
    total = _total(response)
    return {
        "owner": owner,
        "repo": repo,
        "sha": sha or None,
        "path": path or None,
        "page": page,
        "limit": limit,
        "total": total,
        "has_more": _has_more(total, page, limit, len(commits)),
        "commits": commits,
    }


def _get_commit(creds: dict[str, Any], args: dict[str, Any]) -> dict[str, Any]:
    owner, repo = _slug(creds, args, "owner"), _slug(creds, args, "repo")
    sha = _git_ref(creds, args, "sha")
    encoded_sha = quote(sha, safe="")
    _, payload = _request(
        creds,
        "GET",
        f"/repos/{owner}/{repo}/git/commits/{encoded_sha}",
        params={"verification": "false"},
    )
    if not isinstance(payload, dict):
        raise ValueError(_text(creds, "invalid_response"))
    commit = _dict(payload.get("commit"))
    git_committer = _dict(commit.get("committer"))
    user_committer = _dict(payload.get("committer"))
    files, files_total, files_truncated = _commit_files(payload.get("files"))
    result: dict[str, Any] = {
        **_commit_summary(payload),
        "committer": git_committer.get("name") or user_committer.get("login"),
        "stats": _commit_stats(payload),
        "files": files,
        "files_total": files_total,
        "files_truncated": files_truncated,
    }
    if _bool_arg(creds, args, "include_diff"):
        _, diff_text = _request_text(
            creds, "GET", f"/repos/{owner}/{repo}/git/commits/{encoded_sha}.diff"
        )
        diff_chunk, diff_truncated = _clip(diff_text, _DIFF_CHARS)
        result["diff"] = diff_chunk
        result["diff_total_chars"] = len(diff_text)
        result["diff_truncated"] = diff_truncated
    return result


def _compare_commits(creds: dict[str, Any], args: dict[str, Any]) -> dict[str, Any]:
    owner, repo = _slug(creds, args, "owner"), _slug(creds, args, "repo")
    base = _git_ref(creds, args, "base")
    head = _git_ref(creds, args, "head")
    limit = _non_negative_int(creds, args, "limit", default=_MAX_RESULTS, minimum=1, maximum=50)
    basehead = f"{quote(base, safe='/')}...{quote(head, safe='/')}"
    _, payload = _request(
        creds,
        "GET",
        f"/repos/{owner}/{repo}/compare/{basehead}",
        params={"verification": "false", "files": "true"},
    )
    if not isinstance(payload, dict):
        raise ValueError(_text(creds, "invalid_response"))
    raw_commits = [row for row in payload.get("commits") or [] if isinstance(row, dict)]
    total_commits = payload.get("total_commits")
    if not isinstance(total_commits, int):
        total_commits = len(raw_commits)
    commits = [{**_commit_summary(row), "stats": _commit_stats(row)} for row in raw_commits[:limit]]
    seen_files: dict[str, dict[str, Any]] = {}
    for row in raw_commits:
        for item in row.get("files") or []:
            if isinstance(item, dict) and item.get("filename"):
                filename = str(item["filename"])
                seen_files.setdefault(
                    filename, {"filename": filename, "status": item.get("status")}
                )
    all_files = list(seen_files.values())
    result: dict[str, Any] = {
        "owner": owner,
        "repo": repo,
        "base": base,
        "head": head,
        "total_commits": total_commits,
        "commits_truncated": total_commits > len(commits),
        "commits": commits,
        "changed_files": all_files[:_MAX_FILES],
        "changed_files_total": len(all_files),
        "changed_files_truncated": len(all_files) > _MAX_FILES,
    }
    if _bool_arg(creds, args, "include_diff"):
        response, diff_text = _request_text(
            creds,
            "GET",
            f"/repos/{owner}/{repo}/compare/{basehead}",
            params={"output": "diff"},
        )
        content_type = response.headers.get("content-type", "").lower()
        if "json" in content_type:
            # Older Gitea versions ignore output=diff and return JSON instead.
            result["diff"] = None
            result["diff_total_chars"] = 0
            result["diff_truncated"] = False
            result["diff_supported"] = False
        else:
            diff_chunk, diff_truncated = _clip(diff_text, _DIFF_CHARS)
            result["diff"] = diff_chunk
            result["diff_total_chars"] = len(diff_text)
            result["diff_truncated"] = diff_truncated
            result["diff_supported"] = True
    return result


def _read_file(creds: dict[str, Any], args: dict[str, Any]) -> dict[str, Any]:
    owner, repo = _slug(creds, args, "owner"), _slug(creds, args, "repo")
    filepath = _filepath(creds, args, allow_empty=True)
    offset = _non_negative_int(creds, args, "offset", default=0, minimum=0)
    max_chars = _non_negative_int(
        creds, args, "max_chars", default=_FILE_CHARS, minimum=1, maximum=_MAX_FILE_CHARS
    )
    params: dict[str, Any] = {}
    ref = _ref(args)
    if ref:
        params["ref"] = ref
    api_path = (
        f"/repos/{owner}/{repo}/contents/{filepath}"
        if filepath
        else f"/repos/{owner}/{repo}/contents"
    )
    _, payload = _request(creds, "GET", api_path, params=params)
    if isinstance(payload, list):
        entries = [
            {"name": row.get("name"), "type": row.get("type"), "size": row.get("size")}
            for row in payload
            if isinstance(row, dict)
        ]
        return {
            "owner": owner,
            "repo": repo,
            "path": filepath,
            "type": "dir",
            "entries": entries[:_MAX_DIR_ENTRIES],
            "entries_total": len(entries),
            "truncated": len(entries) > _MAX_DIR_ENTRIES,
        }
    if not isinstance(payload, dict):
        raise ValueError(_text(creds, "invalid_response"))
    content = ""
    raw_content = str(payload.get("content") or "")
    size = payload.get("size")
    content_omitted = (
        payload.get("type") != "dir" and not raw_content and isinstance(size, int) and size > 0
    )
    if payload.get("type") != "dir" and raw_content:
        try:
            content = base64.b64decode(raw_content).decode("utf-8", errors="replace")
        except (ValueError, TypeError) as exc:
            raise ValueError(_text(creds, "invalid_response")) from exc
    total_chars = len(content)
    chunk = content[offset : offset + max_chars]
    next_offset = offset + len(chunk) if offset + len(chunk) < total_chars else None
    return {
        "owner": owner,
        "repo": repo,
        "path": payload.get("path") or filepath,
        "type": payload.get("type") or "file",
        "size": size,
        "sha": payload.get("sha"),
        "offset": offset,
        "total_chars": total_chars,
        "next_offset": next_offset,
        "content": chunk,
        "content_omitted": content_omitted,
        "truncated": content_omitted or next_offset is not None,
    }


_TOOL_HANDLERS: dict[str, Callable[[dict[str, Any], dict[str, Any]], dict[str, Any]]] = {
    "get_me": lambda creds, _args: _get_me(creds),
    "search_repositories": _search_repositories,
    "list_my_repositories": _list_my_repositories,
    "get_repository": _get_repository,
    "list_issues": _list_issues,
    "get_issue": _get_issue,
    "list_issue_comments": _list_issue_comments,
    "add_issue_comment": _add_issue_comment,
    "list_pull_requests": _list_pull_requests,
    "get_pull_request": _get_pull_request,
    "list_branches": _list_branches,
    "list_commits": _list_commits,
    "get_commit": _get_commit,
    "compare_commits": _compare_commits,
    "read_file": _read_file,
}


def call_tool(creds: dict[str, Any], name: str, args: dict[str, Any]) -> str:
    handler = _TOOL_HANDLERS.get(name)
    if handler is None:
        raise ValueError(_text(creds, "unknown_tool", name=name))
    return json.dumps(handler(creds, args), ensure_ascii=False)


def probe_credentials(creds: dict[str, Any]) -> None:
    _get_me(creds)
