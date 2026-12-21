"""CNB (Cloud Native Build) Git & DevOps tools using the public REST API."""

from __future__ import annotations

import base64
import binascii
import contextlib
import json
import re
import time
from collections.abc import Callable
from typing import Any

import httpx

from octop.i18n import tr
from octop.infra.connectors.builder import normalize_cnb_base_url, normalize_cnb_token
from octop.infra.connectors.wps_auth import CNB_OAUTH_CLIENT_ID, refresh_cnb_oauth_token_sync

_MAX_RESULTS = 20
_MAX_FILES = 50
_BODY_CHARS = 1200
_PATCH_CHARS = 2000
_FILE_CHARS = 8000
_CNB_ACCEPT = "application/vnd.cnb.api+json"

_PAGE_SIZE = {"type": "integer", "minimum": 1, "maximum": 50}
_PAGING = {
    "page": {"type": "integer", "minimum": 1, "description": "Page number; default 1"},
    "page_size": {**_PAGE_SIZE, "description": f"Items per page (1-50); default {_MAX_RESULTS}"},
}
_REPO_PROP = {
    "repo": {
        "type": "string",
        "minLength": 3,
        "description": "Repository path without .git suffix, e.g. org/repo or org/group/repo",
    },
}
_NUMBER_PROP = {
    "number": {"type": "integer", "minimum": 1, "description": "Issue or pull request number"},
}

TOOLS: list[dict[str, Any]] = [
    {
        "name": "get_me",
        "description": "Show the authenticated CNB user behind the configured access token.",
        "inputSchema": {"type": "object", "properties": {}},
    },
    {
        "name": "list_my_repositories",
        "description": "List CNB repositories accessible to the authenticated user.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "search": {"type": "string", "description": "Filter by repository name/path"},
                "filter_type": {
                    "type": "string",
                    "enum": ["private", "public", "secret"],
                    "description": "Visibility filter",
                },
                "status": {
                    "type": "string",
                    "enum": ["active", "archived"],
                    "description": "Repository status filter",
                },
                "order_by": {
                    "type": "string",
                    "enum": ["created_at", "last_updated_at", "stars", "slug_path", "forks"],
                    "description": "Sort field",
                },
                "desc": {"type": "boolean", "description": "Sort descending when true"},
                **_PAGING,
            },
        },
    },
    {
        "name": "get_repository",
        "description": "Get details of a CNB repository (description, stars, open issues/PRs, URL).",
        "inputSchema": {
            "type": "object",
            "properties": {**_REPO_PROP},
            "required": ["repo"],
        },
    },
    {
        "name": "list_issues",
        "description": "List issues in a CNB repository, with optional state, keyword, labels, and priority filters.",
        "inputSchema": {
            "type": "object",
            "properties": {
                **_REPO_PROP,
                "state": {
                    "type": "string",
                    "enum": ["open", "closed", "all"],
                    "description": "Issue state; default open",
                },
                "keyword": {"type": "string", "description": "Keyword filter in title or body"},
                "labels": {"type": "string", "description": "Comma-separated label names"},
                "priority": {
                    "type": "string",
                    "description": "Priority filter, e.g. P0,P1,P2,P3",
                },
                "authors": {"type": "string", "description": "Comma-separated author usernames"},
                "assignees": {
                    "type": "string",
                    "description": "Comma-separated assignee usernames",
                },
                "order_by": {
                    "type": "string",
                    "enum": ["created_at", "-created_at", "-updated_at", "-last_acted_at"],
                    "description": "Sort order",
                },
                **_PAGING,
            },
            "required": ["repo"],
        },
    },
    {
        "name": "get_issue",
        "description": "Get one CNB issue by number with full body, labels, and assignees.",
        "inputSchema": {
            "type": "object",
            "properties": {**_REPO_PROP, **_NUMBER_PROP},
            "required": ["repo", "number"],
        },
    },
    {
        "name": "list_issue_comments",
        "description": "List comments on a CNB issue.",
        "inputSchema": {
            "type": "object",
            "properties": {
                **_REPO_PROP,
                **_NUMBER_PROP,
                "sort": {
                    "type": "string",
                    "enum": ["created", "-created", "updated", "-updated"],
                    "description": "Comment sort order",
                },
                **_PAGING,
            },
            "required": ["repo", "number"],
        },
    },
    {
        "name": "add_issue_comment",
        "description": "Post a new comment on a CNB issue (requires token write scope).",
        "inputSchema": {
            "type": "object",
            "properties": {
                **_REPO_PROP,
                **_NUMBER_PROP,
                "body": {"type": "string", "minLength": 1, "description": "Comment markdown text"},
            },
            "required": ["repo", "number", "body"],
        },
    },
    {
        "name": "list_pull_requests",
        "description": "List pull requests in a CNB repository.",
        "inputSchema": {
            "type": "object",
            "properties": {
                **_REPO_PROP,
                "state": {
                    "type": "string",
                    "enum": ["open", "closed", "all"],
                    "description": "Pull request state; default open",
                },
                "authors": {"type": "string", "description": "Comma-separated author usernames"},
                "reviewers": {
                    "type": "string",
                    "description": "Comma-separated reviewer usernames",
                },
                "base_ref": {"type": "string", "description": "Target branch name"},
                "order_by": {
                    "type": "string",
                    "enum": ["created_at", "-created_at", "-updated_at"],
                    "description": "Sort order",
                },
                **_PAGING,
            },
            "required": ["repo"],
        },
    },
    {
        "name": "get_pull_request",
        "description": "Get details of one CNB pull request (head/base refs, merge state, reviewers).",
        "inputSchema": {
            "type": "object",
            "properties": {**_REPO_PROP, **_NUMBER_PROP},
            "required": ["repo", "number"],
        },
    },
    {
        "name": "list_pull_request_files",
        "description": "List changed files and truncated patches for a CNB pull request.",
        "inputSchema": {
            "type": "object",
            "properties": {**_REPO_PROP, **_NUMBER_PROP},
            "required": ["repo", "number"],
        },
    },
    {
        "name": "get_pull_commit_statuses",
        "description": "Get CI commit status checks attached to a CNB pull request.",
        "inputSchema": {
            "type": "object",
            "properties": {**_REPO_PROP, **_NUMBER_PROP},
            "required": ["repo", "number"],
        },
    },
    {
        "name": "list_build_logs",
        "description": "List CNB Cloud Native Build pipeline runs and logs for a repository.",
        "inputSchema": {
            "type": "object",
            "properties": {
                **_REPO_PROP,
                "status": {
                    "type": "string",
                    "enum": ["pending", "success", "error", "cancel"],
                    "description": "Build status filter",
                },
                "event": {"type": "string", "description": "Trigger event name, e.g. push"},
                "source_ref": {"type": "string", "description": "Source branch or ref"},
                "target_ref": {"type": "string", "description": "Target branch or ref"},
                "sha": {"type": "string", "description": "Commit SHA"},
                "sn": {"type": "string", "description": "Build serial number"},
                "title": {"type": "string", "description": "Build title keyword"},
                "create_time": {"type": "string", "description": "Start date YYYY-MM-DD"},
                "end_time": {"type": "string", "description": "End date YYYY-MM-DD"},
                **_PAGING,
            },
            "required": ["repo"],
        },
    },
    {
        "name": "read_file",
        "description": (
            "Read a file or list a directory (omit filepath for repo root) from a CNB repository at a ref."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                **_REPO_PROP,
                "filepath": {
                    "type": "string",
                    "description": "Slash-separated path inside the repository; omit for root directory",
                },
                "ref": {
                    "type": "string",
                    "minLength": 1,
                    "description": "Branch, tag, or commit SHA; defaults to the default branch",
                },
            },
            "required": ["repo"],
        },
    },
]


def list_tools() -> list[dict[str, Any]]:
    return TOOLS


def _text(creds: dict[str, Any], key: str, **kwargs: object) -> str:
    return tr(f"cnb.{key}", str(creds.get("_locale") or "en"), **kwargs)


def _token(creds: dict[str, Any]) -> str:
    try:
        return normalize_cnb_token(str(creds.get("token") or creds.get("api_key") or ""))
    except ValueError as exc:
        raise ValueError(_text(creds, "token_required")) from exc


def _repo_path(creds: dict[str, Any], args: dict[str, Any]) -> str:
    raw = str(args.get("repo") or "").strip().strip("/")
    segments = [seg for seg in raw.split("/") if seg]
    if (
        len(segments) < 2
        or len(segments) > 10
        or raw.endswith(".git")
        or any(
            seg == "-" or ".." in seg or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]*", seg)
            for seg in segments
        )
    ):
        raise ValueError(_text(creds, "invalid_repo"))
    return "/".join(segments)


def _number(creds: dict[str, Any], args: dict[str, Any]) -> int:
    raw = args.get("number")
    if raw is None or isinstance(raw, (bool, float)):
        raise ValueError(_text(creds, "invalid_number"))
    try:
        number = int(raw)
    except (TypeError, ValueError) as exc:
        raise ValueError(_text(creds, "invalid_number")) from exc
    if number < 1:
        raise ValueError(_text(creds, "invalid_number"))
    return number


def _filepath(creds: dict[str, Any], args: dict[str, Any], *, allow_empty: bool = False) -> str:
    raw = args.get("filepath")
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


def _page(args: dict[str, Any]) -> tuple[int, int]:
    return max(1, int(args.get("page") or 1)), max(
        1, min(int(args.get("page_size") or _MAX_RESULTS), 50)
    )


def _message(response: httpx.Response) -> str:
    try:
        payload = response.json()
    except ValueError:
        return ""
    if isinstance(payload, dict):
        return str(payload.get("errmsg") or payload.get("message") or payload.get("error") or "")
    return ""


def _maybe_refresh_token(creds: dict[str, Any], *, force: bool = False) -> bool:
    refresh_token = str(creds.get("refresh_token") or "").strip()
    if not refresh_token:
        return False
    raw_exp = creds.get("expires_at")
    exp: int | None = None
    if raw_exp is not None and not isinstance(raw_exp, bool):
        try:
            exp = int(raw_exp)
        except (TypeError, ValueError):
            exp = None
    if not force and (exp is None or exp > int(time.time()) + 120):
        return False
    client_id = (
        str(creds.get("oauth_client_id") or CNB_OAUTH_CLIENT_ID).strip() or CNB_OAUTH_CLIENT_ID
    )
    try:
        refreshed = refresh_cnb_oauth_token_sync(
            base_url=str(creds.get("base_url") or ""),
            refresh_token=refresh_token,
            client_id=client_id,
            client_cls=httpx.Client,
        )
    except (httpx.HTTPError, ValueError):
        return False
    creds["token"] = refreshed["token"]
    creds["refresh_token"] = refreshed["refresh_token"]
    creds["oauth_client_id"] = refreshed["oauth_client_id"]
    if "expires_at" in refreshed:
        creds["expires_at"] = refreshed["expires_at"]
    cb = creds.get("_on_creds_updated")
    if callable(cb):
        with contextlib.suppress(Exception):
            cb({k: v for k, v in creds.items() if not str(k).startswith("_")})
    return True


def _request(
    creds: dict[str, Any],
    method: str,
    path: str,
    *,
    params: dict[str, Any] | None = None,
    body: dict[str, Any] | None = None,
) -> tuple[httpx.Response, Any]:
    try:
        base_url = normalize_cnb_base_url(str(creds.get("base_url") or ""))
    except ValueError as exc:
        raise ValueError(_text(creds, "invalid_base_url")) from exc
    _maybe_refresh_token(creds, force=False)
    token = _token(creds)

    def _send(tok: str) -> httpx.Response:
        with httpx.Client(timeout=30.0, follow_redirects=False) as client:
            return client.request(
                method,
                f"{base_url}{path}",
                headers={
                    "Accept": _CNB_ACCEPT,
                    "Authorization": f"Bearer {tok}",
                },
                params=params,
                json=body,
            )

    try:
        response = _send(token)
        if (
            response.status_code == 401
            and creds.get("refresh_token")
            and _maybe_refresh_token(creds, force=True)
        ):
            token = _token(creds)
            response = _send(token)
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
    # Redirects must never forward the bearer token to another host.
    if response.is_redirect:
        raise ValueError(_text(creds, "http_error", status=response.status_code, reason="redirect"))
    try:
        payload = response.json()
    except ValueError as exc:
        raise ValueError(_text(creds, "invalid_response")) from exc
    return response, payload


def _total(response: httpx.Response) -> str | None:
    for header in ("x-cnb-total", "x-total-count"):
        total = response.headers.get(header)
        if isinstance(total, str) and total.isdigit():
            return total
    return None


def _username(user: Any) -> Any:
    if isinstance(user, dict):
        return user.get("username") or user.get("nickname")
    return None


def _repository(row: dict[str, Any]) -> dict[str, Any]:
    return {
        "path": row.get("path"),
        "name": row.get("name"),
        "description": str(row.get("description") or "")[:_BODY_CHARS],
        "language": row.get("language"),
        "stars": row.get("star_count"),
        "forks": row.get("fork_count"),
        "open_issues": row.get("open_issue_count"),
        "open_pulls": row.get("open_pull_request_count"),
        "updated_at": row.get("updated_at"),
        "web_url": row.get("web_url"),
        "freeze": row.get("freeze"),
    }


def _issue(row: dict[str, Any], *, include_body: bool = False) -> dict[str, Any]:
    out: dict[str, Any] = {
        "number": row.get("number"),
        "title": row.get("title"),
        "state": row.get("state"),
        "priority": row.get("priority"),
        "author": _username(row.get("author")),
        "labels": [
            label.get("name") for label in row.get("labels") or [] if isinstance(label, dict)
        ],
        "assignees": [
            _username(user) for user in row.get("assignees") or [] if isinstance(user, dict)
        ],
        "comment_count": row.get("comment_count"),
        "created_at": row.get("created_at"),
        "updated_at": row.get("updated_at"),
    }
    if include_body:
        out["body"] = str(row.get("body") or "")[:_BODY_CHARS]
        out["state_reason"] = row.get("state_reason")
        out["closed_at"] = row.get("closed_at")
    return out


def _comment(row: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": row.get("id"),
        "author": _username(row.get("author")),
        "body": str(row.get("body") or "")[:_BODY_CHARS],
        "created_at": row.get("created_at"),
        "updated_at": row.get("updated_at"),
    }


def _pull_ref(endpoint: Any) -> str | None:
    if not isinstance(endpoint, dict):
        return None
    ref = str(endpoint.get("ref") or "").strip()
    repo = endpoint.get("repo")
    repo_path = str(repo.get("path") or "").strip() if isinstance(repo, dict) else ""
    if repo_path and ref:
        return f"{repo_path}@{ref}"
    return ref or None


def _pull(row: dict[str, Any], *, include_body: bool = False) -> dict[str, Any]:
    out: dict[str, Any] = {
        "number": row.get("number"),
        "title": row.get("title"),
        "state": row.get("state"),
        "author": _username(row.get("author")),
        "is_merged": row.get("is_merged"),
        "is_wip": row.get("is_wip"),
        "mergeable_state": row.get("mergeable_state"),
        "blocked_on": row.get("blocked_on"),
        "head_ref": _pull_ref(row.get("head")),
        "base_ref": _pull_ref(row.get("base")),
        "labels": [
            label.get("name") for label in row.get("labels") or [] if isinstance(label, dict)
        ],
        "created_at": row.get("created_at"),
        "updated_at": row.get("updated_at"),
        "closed_at": row.get("closed_at"),
    }
    if include_body:
        out["body"] = str(row.get("body") or "")[:_BODY_CHARS]
        reviewers = row.get("reviewers")
        if isinstance(reviewers, list):
            out["reviewers"] = [
                {
                    "username": _username(item.get("user")) or item.get("username"),
                    "state": item.get("review_state") or item.get("state"),
                }
                for item in reviewers
                if isinstance(item, dict)
            ]
    return out


def _optional_params(args: dict[str, Any], mapping: dict[str, str]) -> dict[str, Any]:
    params: dict[str, Any] = {}
    for arg_key, api_key in mapping.items():
        value = str(args.get(arg_key) or "").strip()
        if value:
            params[api_key] = value
    return params


def _get_me(creds: dict[str, Any], _args: dict[str, Any]) -> dict[str, Any]:
    _, payload = _request(creds, "GET", "/user")
    if not isinstance(payload, dict):
        raise ValueError(_text(creds, "invalid_response"))
    return {
        "id": payload.get("id"),
        "username": payload.get("username"),
        "nickname": payload.get("nickname"),
        "email": payload.get("email"),
        "bio": payload.get("bio"),
        "company": payload.get("company"),
        "location": payload.get("location"),
        "repo_count": payload.get("repo_count"),
        "group_count": payload.get("group_count"),
        "site": payload.get("site"),
    }


def _list_my_repositories(creds: dict[str, Any], args: dict[str, Any]) -> dict[str, Any]:
    page, page_size = _page(args)
    params: dict[str, Any] = {"page": page, "page_size": page_size}
    params.update(
        _optional_params(
            args,
            {
                "search": "search",
                "filter_type": "filter_type",
                "status": "status",
                "order_by": "order_by",
            },
        )
    )
    if args.get("desc") is not None:
        params["desc"] = bool(args["desc"])
    response, payload = _request(creds, "GET", "/user/repos", params=params)
    if not isinstance(payload, list):
        raise ValueError(_text(creds, "invalid_response"))
    return {
        "page": page,
        "total": _total(response),
        "repositories": [_repository(row) for row in payload[:page_size] if isinstance(row, dict)],
    }


def _get_repository(creds: dict[str, Any], args: dict[str, Any]) -> dict[str, Any]:
    repo = _repo_path(creds, args)
    _, payload = _request(creds, "GET", f"/{repo}")
    if not isinstance(payload, dict):
        raise ValueError(_text(creds, "invalid_response"))
    return _repository(payload)


def _list_issues(creds: dict[str, Any], args: dict[str, Any]) -> dict[str, Any]:
    repo = _repo_path(creds, args)
    page, page_size = _page(args)
    state = str(args.get("state") or "open").strip().lower()
    params: dict[str, Any] = {"page": page, "page_size": page_size}
    if state != "all":
        params["state"] = state
    params.update(
        _optional_params(
            args,
            {
                "keyword": "keyword",
                "labels": "labels",
                "priority": "priority",
                "authors": "authors",
                "assignees": "assignees",
                "order_by": "order_by",
            },
        )
    )
    response, payload = _request(creds, "GET", f"/{repo}/-/issues", params=params)
    if not isinstance(payload, list):
        raise ValueError(_text(creds, "invalid_response"))
    return {
        "repo": repo,
        "state": state,
        "page": page,
        "total": _total(response),
        "issues": [_issue(row) for row in payload[:page_size] if isinstance(row, dict)],
    }


def _get_issue(creds: dict[str, Any], args: dict[str, Any]) -> dict[str, Any]:
    repo = _repo_path(creds, args)
    number = _number(creds, args)
    _, payload = _request(creds, "GET", f"/{repo}/-/issues/{number}")
    if not isinstance(payload, dict):
        raise ValueError(_text(creds, "invalid_response"))
    return _issue(payload, include_body=True)


def _list_issue_comments(creds: dict[str, Any], args: dict[str, Any]) -> dict[str, Any]:
    repo = _repo_path(creds, args)
    number = _number(creds, args)
    page, page_size = _page(args)
    params: dict[str, Any] = {"page": page, "page_size": page_size}
    params.update(_optional_params(args, {"sort": "sort"}))
    response, payload = _request(creds, "GET", f"/{repo}/-/issues/{number}/comments", params=params)
    if not isinstance(payload, list):
        raise ValueError(_text(creds, "invalid_response"))
    return {
        "repo": repo,
        "number": number,
        "page": page,
        "total": _total(response),
        "comments": [_comment(row) for row in payload[:page_size] if isinstance(row, dict)],
    }


def _add_issue_comment(creds: dict[str, Any], args: dict[str, Any]) -> dict[str, Any]:
    repo = _repo_path(creds, args)
    number = _number(creds, args)
    body = str(args.get("body") or "").strip()
    if not body:
        raise ValueError(_text(creds, "body_required"))
    _, payload = _request(
        creds,
        "POST",
        f"/{repo}/-/issues/{number}/comments",
        body={"body": body},
    )
    if not isinstance(payload, dict):
        raise ValueError(_text(creds, "invalid_response"))
    return {"created": True, "comment": _comment(payload)}


def _list_pull_requests(creds: dict[str, Any], args: dict[str, Any]) -> dict[str, Any]:
    repo = _repo_path(creds, args)
    page, page_size = _page(args)
    state = str(args.get("state") or "open").strip().lower()
    params: dict[str, Any] = {"state": state, "page": page, "page_size": page_size}
    params.update(
        _optional_params(
            args,
            {
                "authors": "authors",
                "reviewers": "reviewers",
                "base_ref": "base_ref",
                "order_by": "order_by",
            },
        )
    )
    response, payload = _request(creds, "GET", f"/{repo}/-/pulls", params=params)
    if not isinstance(payload, list):
        raise ValueError(_text(creds, "invalid_response"))
    return {
        "repo": repo,
        "state": state,
        "page": page,
        "total": _total(response),
        "pull_requests": [_pull(row) for row in payload[:page_size] if isinstance(row, dict)],
    }


def _get_pull_request(creds: dict[str, Any], args: dict[str, Any]) -> dict[str, Any]:
    repo = _repo_path(creds, args)
    number = _number(creds, args)
    _, payload = _request(creds, "GET", f"/{repo}/-/pulls/{number}")
    if not isinstance(payload, dict):
        raise ValueError(_text(creds, "invalid_response"))
    return _pull(payload, include_body=True)


def _list_pull_request_files(creds: dict[str, Any], args: dict[str, Any]) -> dict[str, Any]:
    repo = _repo_path(creds, args)
    number = _number(creds, args)
    _, payload = _request(creds, "GET", f"/{repo}/-/pulls/{number}/files")
    if not isinstance(payload, list):
        raise ValueError(_text(creds, "invalid_response"))
    files = []
    for row in payload[:_MAX_FILES]:
        if not isinstance(row, dict):
            continue
        patch = str(row.get("patch") or "")
        files.append(
            {
                "filename": row.get("filename"),
                "status": row.get("status"),
                "additions": row.get("additions"),
                "deletions": row.get("deletions"),
                "sha": row.get("sha"),
                "patch": patch[:_PATCH_CHARS],
                "patch_truncated": len(patch) > _PATCH_CHARS,
            }
        )
    return {
        "repo": repo,
        "number": number,
        "total_files": len(payload),
        "truncated_files": len(payload) > _MAX_FILES,
        "files": files,
    }


def _get_pull_commit_statuses(creds: dict[str, Any], args: dict[str, Any]) -> dict[str, Any]:
    repo = _repo_path(creds, args)
    number = _number(creds, args)
    _, payload = _request(creds, "GET", f"/{repo}/-/pulls/{number}/commit-statuses")
    if not isinstance(payload, dict):
        raise ValueError(_text(creds, "invalid_response"))
    statuses = [
        {
            "context": item.get("context"),
            "state": item.get("state"),
            "description": item.get("description"),
            "target_url": item.get("target_url"),
            "created_at": item.get("created_at"),
            "updated_at": item.get("updated_at"),
        }
        for item in payload.get("statuses") or []
        if isinstance(item, dict)
    ]
    return {
        "repo": repo,
        "number": number,
        "sha": payload.get("sha"),
        "state": payload.get("state"),
        "statuses": statuses,
    }


def _list_build_logs(creds: dict[str, Any], args: dict[str, Any]) -> dict[str, Any]:
    repo = _repo_path(creds, args)
    page, page_size = _page(args)
    params: dict[str, Any] = {"page": page, "page_size": page_size}
    params.update(
        _optional_params(
            args,
            {
                "status": "status",
                "event": "event",
                "source_ref": "sourceRef",
                "target_ref": "targetRef",
                "sha": "sha",
                "sn": "sn",
                "title": "title",
                "create_time": "createTime",
                "end_time": "endTime",
            },
        )
    )
    response, payload = _request(creds, "GET", f"/{repo}/-/build/logs", params=params)
    if not isinstance(payload, dict):
        raise ValueError(_text(creds, "invalid_response"))
    rows = payload.get("data")
    if not isinstance(rows, list):
        rows = []
    builds = [
        {
            "sn": row.get("sn"),
            "title": row.get("title"),
            "status": row.get("status"),
            "event": row.get("event"),
            "source_ref": row.get("sourceRef"),
            "target_ref": row.get("targetRef"),
            "sha": row.get("sha"),
            "user_name": row.get("userName"),
            "duration": row.get("duration"),
            "create_time": row.get("createTime"),
            "build_log_url": row.get("buildLogUrl"),
            "pipeline_total": row.get("pipelineTotalCount"),
            "pipeline_success": row.get("pipelineSuccessCount"),
            "pipeline_fail": row.get("pipelineFailCount"),
        }
        for row in rows[:page_size]
        if isinstance(row, dict)
    ]
    return {"repo": repo, "page": page, "total": _total(response), "builds": builds}


def _read_file(creds: dict[str, Any], args: dict[str, Any]) -> dict[str, Any]:
    repo = _repo_path(creds, args)
    filepath = _filepath(creds, args, allow_empty=True)
    path = f"/{repo}/-/git/contents/{filepath}" if filepath else f"/{repo}/-/git/contents"
    params = _optional_params(args, {"ref": "ref"})
    _, payload = _request(creds, "GET", path, params=params or None)
    if isinstance(payload, list):
        return {
            "repo": repo,
            "path": filepath or "/",
            "type": "dir",
            "entries": [
                {"name": row.get("name"), "path": row.get("path"), "type": row.get("type")}
                for row in payload
                if isinstance(row, dict)
            ],
        }
    if not isinstance(payload, dict):
        raise ValueError(_text(creds, "invalid_response"))
    entries = payload.get("entries")
    if payload.get("type") in {"tree", "dir"} or isinstance(entries, list):
        entry_rows = entries if isinstance(entries, list) else []
        return {
            "repo": repo,
            "path": payload.get("path") or filepath or "/",
            "type": "dir",
            "entries": [
                {
                    "name": row.get("name"),
                    "path": row.get("path"),
                    "type": row.get("type"),
                    "sha": row.get("sha"),
                }
                for row in entry_rows
                if isinstance(row, dict)
            ],
        }
    raw_content = str(payload.get("content") or "")
    if payload.get("encoding") == "base64":
        try:
            content = base64.b64decode(raw_content).decode("utf-8", errors="replace")
        except (binascii.Error, ValueError, TypeError) as exc:
            raise ValueError(_text(creds, "invalid_response")) from exc
    else:
        content = raw_content
    return {
        "repo": repo,
        "path": payload.get("path") or filepath,
        "type": payload.get("type") or "file",
        "size": payload.get("size"),
        "sha": payload.get("sha"),
        "content": content[:_FILE_CHARS],
        "truncated": len(content) > _FILE_CHARS,
    }


_DISPATCH: dict[str, Callable[[dict[str, Any], dict[str, Any]], dict[str, Any]]] = {
    "get_me": _get_me,
    "list_my_repositories": _list_my_repositories,
    "get_repository": _get_repository,
    "list_issues": _list_issues,
    "get_issue": _get_issue,
    "list_issue_comments": _list_issue_comments,
    "add_issue_comment": _add_issue_comment,
    "list_pull_requests": _list_pull_requests,
    "get_pull_request": _get_pull_request,
    "list_pull_request_files": _list_pull_request_files,
    "get_pull_commit_statuses": _get_pull_commit_statuses,
    "list_build_logs": _list_build_logs,
    "read_file": _read_file,
}


def call_tool(creds: dict[str, Any], name: str, args: dict[str, Any]) -> str:
    handler = _DISPATCH.get(name)
    if handler is None:
        raise ValueError(_text(creds, "unknown_tool", name=name))
    return json.dumps(handler(creds, args), ensure_ascii=False)


def probe_credentials(creds: dict[str, Any]) -> None:
    _get_me(creds, {})
