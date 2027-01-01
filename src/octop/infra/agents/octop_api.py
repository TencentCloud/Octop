"""``octop_api``: call the Octop HTTP API as the user of the current conversation.

Identity comes from ``configurable.octop_api_user`` and ``configurable.agent_id``.
Octop sets the user only for a Dashboard, CLI, or MCP turn whose speaker is
that Octop account. IM turns keep ``configurable.user`` as the agent owner, so
this tool ignores that field. Each call mints a short-lived ``agent`` token
for that user (:mod:`octop.infra.auth.agent_access`) and sends the request to the
running app in-process, so the token never enters the model context and no port
or TLS setup is involved. Reads run freely; writes go through tool approval.
"""

from __future__ import annotations

import asyncio
import json
from collections.abc import Iterator
from contextlib import contextmanager
from contextvars import ContextVar
from typing import Any
from urllib.parse import parse_qs, urlsplit

import httpx
from langchain_core.tools import StructuredTool
from langgraph.config import get_config

from octop.infra.auth.agent_access import (
    OCTOP_API_USER_KEY,
    READ_METHODS,
    agent_request_allowed,
    mint_agent_token,
    routed_path,
)
from octop.infra.utils.llm_text import loads_llm_json

TOOL_NAME = "octop_api"

_TIMEOUT_SECONDS = 60.0
_MAX_RESPONSE_CHARS = 20_000
_METHODS = ("GET", "POST", "PUT", "PATCH", "DELETE")

_DESCRIPTION = (
    "Call the Octop HTTP API as the confirmed user of this Dashboard, CLI, or MCP "
    "conversation, with exactly that user's permissions. It does not run for IM "
    "channels. path starts with /api/ and may include a query string, e.g. "
    "GET /api/agents or GET /api/cron/jobs?agent_id=... . "
    "GET /api/openapi.json lists every available route summary; pass ?path=/api/agents "
    "(substring match) to inspect request/response schemas for specific routes. "
    "Sign-in, passwords, MFA, setup, TLS, security settings, and the terminal are not available, "
    "and config.json, captcha, and passkey settings are read-only. "
    "GET runs at once; POST, PUT, PATCH, and DELETE ask the user to approve first, so say "
    "what the call will change before making it."
)

_app: Any = None
_resume_turn_identity: ContextVar[tuple[int, str] | None] = ContextVar(
    "octop_api_resume_turn_identity", default=None
)


def bind_loopback_app(app: Any) -> None:
    """Remember the running ASGI app (called once by the HTTP layer at build time)."""
    global _app
    _app = app


@contextmanager
def octop_api_turn_scope(*, user_id: int, agent_id: str) -> Iterator[None]:
    """Fallback identity for a verified Dashboard HITL resume turn."""
    token = _resume_turn_identity.set((int(user_id), str(agent_id)))
    try:
        yield
    finally:
        _resume_turn_identity.reset(token)


def _turn_identity() -> tuple[int, str]:
    cfg = get_config().get("configurable") or {}
    user_raw = cfg.get(OCTOP_API_USER_KEY)
    agent_id = cfg.get("agent_id")
    if user_raw is not None and agent_id:
        return int(user_raw), str(agent_id)
    fallback = _resume_turn_identity.get()
    if fallback is not None:
        return fallback
    raise PermissionError("this conversation has no confirmed Octop user; use the Dashboard")


def is_write_call(req: Any) -> bool:
    """``interrupt_on`` predicate: approve everything except reads."""
    tool_call = getattr(req, "tool_call", None) or {}
    args = tool_call.get("args") if isinstance(tool_call, dict) else None
    method = args.get("method") if isinstance(args, dict) else None
    return str(method or "GET").upper() not in READ_METHODS


def write_interrupt_on() -> dict[str, Any]:
    """Always ask before a write, even when global HITL is off."""
    return {TOOL_NAME: {"allowed_decisions": ["approve", "reject"], "when": is_write_call}}


def _render_json(status_code: int, body: Any) -> str:
    text = json.dumps({"status": status_code, "body": body}, ensure_ascii=False)
    if len(text) > _MAX_RESPONSE_CHARS:
        text = text[:_MAX_RESPONSE_CHARS] + "… (truncated; narrow the request with query params)"
    return text


def _render_openapi_json(body: dict[str, Any]) -> str:
    """Return a complete JSON document, shrinking the view instead of slicing mid-string."""

    def dumps(payload: dict[str, Any]) -> str:
        return json.dumps({"status": 200, "body": payload}, ensure_ascii=False)

    text = dumps(body)
    if len(text) <= _MAX_RESPONSE_CHARS:
        return text

    hint = "Narrow with GET /api/openapi.json?path=/api/agents"
    routes = body.get("routes")
    if isinstance(routes, list):
        kept: list[str] = []
        for route in routes:
            if not isinstance(route, str):
                continue
            trial = {"routes": [*kept, route], "truncated": True, "hint": hint}
            if len(dumps(trial)) > _MAX_RESPONSE_CHARS:
                break
            kept.append(route)
        return dumps({"routes": kept, "truncated": True, "hint": hint})

    paths = body.get("paths")
    names = [key for key in paths if isinstance(key, str)] if isinstance(paths, dict) else []
    fallback: dict[str, Any] = {"truncated": True, "hint": hint}
    if names:
        fallback["matching_paths"] = names[:40]
    shrunk = dumps(fallback)
    if len(shrunk) <= _MAX_RESPONSE_CHARS:
        return shrunk
    fallback["matching_paths"] = names[:5]
    return dumps(fallback)


def _render(response: httpx.Response) -> str:
    try:
        body: Any = response.json()
    except ValueError:
        body = response.text
    return _render_json(response.status_code, body)


def _collect_schema_refs(node: Any, found: set[str]) -> None:
    if isinstance(node, dict):
        ref = node.get("$ref")
        if isinstance(ref, str) and ref.startswith("#/components/schemas/"):
            found.add(ref.removeprefix("#/components/schemas/"))
        for val in node.values():
            _collect_schema_refs(val, found)
    elif isinstance(node, list):
        for item in node:
            _collect_schema_refs(item, found)


def _render_openapi_view(app: Any, raw_route: str) -> str | None:
    openapi_fn = getattr(app, "openapi", None)
    if not callable(openapi_fn):
        return None
    spec = openapi_fn()
    if not isinstance(spec, dict):
        return None
    raw_paths = spec.get("paths")
    if not isinstance(raw_paths, dict):
        return None

    query = parse_qs(urlsplit(raw_route).query)
    needle = (query.get("path", [""])[0] or query.get("q", [""])[0]).strip().lower()

    if not needle:
        grouped: dict[str, list[tuple[int, int, str, str]]] = {}
        for path_key, methods in raw_paths.items():
            if not isinstance(methods, dict):
                continue
            verbs = [
                verb.upper()
                for verb in methods
                if verb.upper() in _METHODS and agent_request_allowed(verb.upper(), path_key)
            ]
            if not verbs:
                continue
            parts = path_key.split("/")
            group = "/".join(parts[:3]) if len(parts) >= 3 else path_key
            entry = f"{','.join(verbs)} {path_key}"
            grouped.setdefault(group, []).append(
                (path_key.count("/"), len(path_key), path_key, entry)
            )

        routes: list[str] = []
        max_per_group = 6
        for group in sorted(grouped):
            items = [entry for _, _, _, entry in sorted(grouped[group])]
            if len(items) <= max_per_group:
                routes.extend(items)
            else:
                routes.extend(items[: max_per_group - 1])
                extra = len(items) - (max_per_group - 1)
                routes.append(
                    f"... +{extra} more under {group} (GET /api/openapi.json?path={group})"
                )
        return _render_openapi_json(
            {
                "routes": routes,
                "hint": "Call GET /api/openapi.json?path=/api/agents (substring match) for schemas.",
            },
        )

    candidates = [
        (path_key, methods)
        for path_key, methods in sorted(
            raw_paths.items(),
            key=lambda kv: (0 if kv[0].lower() == needle else 1, len(kv[0]), kv[0]),
        )
        if needle in path_key.lower() and isinstance(methods, dict)
    ]

    matched_paths: dict[str, dict[str, Any]] = {}
    omitted_paths: list[str] = []
    all_schemas = (spec.get("components") or {}).get("schemas") or {}
    resolved_schemas: dict[str, Any] = {}
    budget = _MAX_RESPONSE_CHARS - 2_000

    for path_key, methods in candidates:
        ops_detail: dict[str, Any] = {}
        path_refs: set[str] = set()
        for verb, detail in methods.items():
            upper = verb.upper()
            if upper not in _METHODS or not agent_request_allowed(upper, path_key):
                continue
            if isinstance(detail, dict):
                slim = {
                    k: detail[k] for k in ("summary", "parameters", "requestBody") if k in detail
                }
                _collect_schema_refs(slim, path_refs)
                ops_detail[upper] = slim
        if not ops_detail:
            continue

        trial_schemas = dict(resolved_schemas)
        queue = list(path_refs)
        while queue:
            name = queue.pop()
            if name in trial_schemas or name not in all_schemas:
                continue
            schema_def = all_schemas[name]
            trial_schemas[name] = schema_def
            nested: set[str] = set()
            _collect_schema_refs(schema_def, nested)
            queue.extend(nested - set(trial_schemas))

        trial_paths = {**matched_paths, path_key: ops_detail}
        trial_text = json.dumps(
            {"status": 200, "body": {"paths": trial_paths, "schemas": trial_schemas}},
            ensure_ascii=False,
        )
        if matched_paths and len(trial_text) > budget:
            omitted_paths.append(path_key)
            continue
        matched_paths = trial_paths
        resolved_schemas = trial_schemas

    payload: dict[str, Any] = {"paths": matched_paths, "schemas": resolved_schemas}
    if omitted_paths:
        limit = min(len(omitted_paths), 25)
        while limit > 0:
            payload["more_matching_paths"] = omitted_paths[:limit]
            if (
                len(json.dumps({"status": 200, "body": payload}, ensure_ascii=False))
                <= _MAX_RESPONSE_CHARS
            ):
                break
            limit -= 5
        if limit <= 0:
            payload.pop("more_matching_paths", None)
    return _render_openapi_json(payload)


# Explicit JSON Schema keeps a top-level ``"type": "object"`` on ``body`` with
# no ``anyOf`` or ``"default": null``, which otherwise causes some OpenAI-compatible
# XML-to-JSON tool gateways (e.g. MiniMax) to coerce object bodies to ``null``.
_ARGS_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "method": {
            "type": "string",
            "description": "HTTP method: " + ", ".join(_METHODS),
        },
        "path": {
            "type": "string",
            "description": "API path starting with /api/, query allowed",
        },
        "body": {
            "type": "object",
            "additionalProperties": True,
            "description": "JSON request body for POST, PUT, or PATCH (omit for GET or DELETE).",
        },
    },
    "required": ["method", "path"],
}


def _normalize_request_body(body: Any) -> tuple[Any, str | None]:
    if body is None or isinstance(body, (dict, list)):
        return body, None
    if isinstance(body, str):
        text = body.strip()
        if not text:
            return None, None
        try:
            parsed = loads_llm_json(text)
        except ValueError as exc:
            return None, f"body must be valid JSON: {exc}"
        if isinstance(parsed, (dict, list)):
            return parsed, None
        return None, "body must be a JSON object or array"
    return None, "body must be a JSON object or array"


def build_octop_api_tool(repos: Any) -> StructuredTool:
    """Build the tool; ``repos`` needs ``user_repo`` and ``secret_repo``."""

    async def octop_api(
        method: str,
        path: str,
        body: Any = None,
    ) -> str:
        verb = method.strip().upper()
        route = path.strip()
        if verb not in _METHODS:
            return json.dumps({"error": f"method must be one of {', '.join(_METHODS)}"})
        checked = routed_path(route)
        if checked is None or not agent_request_allowed(verb, checked):
            return json.dumps({"error": f"{route} is not available to agents"})
        if _app is None:
            return json.dumps({"error": "the Octop API is not running in this process"})
        parsed_body, body_err = _normalize_request_body(body)
        if body_err is not None:
            return json.dumps({"error": body_err})
        is_agent_write = (verb == "POST" and checked == "/api/agents") or (
            verb in {"PUT", "PATCH"}
            and checked.startswith("/api/agents/")
            and len(checked.split("/")) == 4
        )
        if (
            is_agent_write
            and isinstance(parsed_body, dict)
            and isinstance(parsed_body.get("config"), dict)
            and "backend" in parsed_body["config"]
        ):
            return _render_json(
                403,
                {
                    "error": {
                        "code": "FORBIDDEN",
                        "message": "agent tokens may not modify config.backend",
                    }
                },
            )
        try:
            user_id, agent_id = _turn_identity()
            token = mint_agent_token(repos, user_id=user_id, agent_id=agent_id)
        except (PermissionError, RuntimeError) as exc:
            return json.dumps({"error": str(exc)})
        if verb == "GET" and checked == "/api/openapi.json":
            rendered = _render_openapi_view(_app, route)
            if rendered is not None:
                return rendered
        transport = httpx.ASGITransport(app=_app)
        async with httpx.AsyncClient(transport=transport, base_url="http://octop.internal") as c:
            try:
                response = await asyncio.wait_for(
                    c.request(
                        verb,
                        route,
                        json=parsed_body,
                        headers={"Authorization": f"Bearer {token}"},
                    ),
                    timeout=_TIMEOUT_SECONDS,
                )
            except TimeoutError:
                return json.dumps({"error": f"no response within {int(_TIMEOUT_SECONDS)} s"})
        return _render(response)

    return StructuredTool(
        name=TOOL_NAME,
        description=_DESCRIPTION,
        coroutine=octop_api,
        args_schema=_ARGS_SCHEMA,
    )
