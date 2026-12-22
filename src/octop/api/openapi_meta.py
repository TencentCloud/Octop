"""OpenAPI metadata for Scalar API docs."""

from __future__ import annotations

from typing import Any

from fastapi import FastAPI
from fastapi.openapi.utils import get_openapi

from octop.api.deps import is_jwt_exempt_path

API_DESCRIPTION = """\
**Octop** is a smarter, self-hosted AI assistant for multiple users and agents. API routes use `/api`. The public WeCom workbench entry is `GET /wecom`.

## Authentication

Most endpoints require a JWT bearer token:

1. Complete initial setup via `/api/setup/*` (first install only).
2. `GET /api/auth/captcha` then `POST /api/auth/login` with `username` and `password`
   (and `captcha_token` when a strong provider is active), or complete SSO with
   `/api/auth/oidc/*` or `/api/auth/oauth/*` when a provider is enabled. When a
   directory is configured (`/api/auth/ldap/config`), `POST /api/auth/login` also
   accepts LDAP credentials and provisions the account on first login.
3. Send `Authorization: Bearer <access_token>` on subsequent requests.

Access tokens use sliding renewal: when less than two-thirds of
`access_token_ttl_seconds` remains, authenticated responses may include a fresh
token in the `X-Octop-Access-Token` header. Clients should replace the stored
token when present. Changing the password invalidates previously issued tokens.

Public endpoints (no token): `/api/docs`, `/api/openapi.json`, `/api/health`,
`/api/setup/*`, `/api/auth/login`, `/api/auth/captcha`, `/api/auth/oidc/status`, `/api/auth/oidc/start`,
`/api/auth/oidc/callback`, `/api/auth/oidc/exchange`, `/api/auth/oauth/status`,
`/api/auth/oauth/start`, `/api/auth/oauth/callback`, `/api/auth/oauth/exchange`,
`/api/auth/oauth/workbench/start`, `/api/auth/oauth/workbench/complete`,
`/api/auth/ldap/status`, `/api/auth/passkey/status`,
`/api/auth/invite/validate`,
`/api/auth/invite/redeem`, `/api/connectors/oauth/callback`,
and `/api/internal/mcp/*`.

## Agent scope

Many agent-scoped routes use the agent ID in the URL path (`/api/agents/{agent_id}/…`).
The caller must own the agent unless they are an admin.

## Streaming chat

Dashboard live turns use **WebSocket** at `/api/agents/{agent_id}/chat/ws` (pass JWT as
`?token=` query param). Send `{"type":"user_turn", ...}` frames; the server replies with JSON
chunks matching the harness stream format, ending with `{"type":"done"}` or
`{"type":"error","message":"..."}`.

Text-type dashboard pushes (cron reminders, proactive care) also emit
`{"type":"dashboard_push", ...}` on `/api/notifications/ws` (same `?token=` auth) so the
SPA can show a toast even when the chat socket is not subscribed.

HITL resume still uses `POST /api/agents/{agent_id}/chat/hitl/resume` (SSE).
"""

OPENAPI_TAGS: list[dict[str, str]] = [
    {
        "name": "setup",
        "description": "First-run wizard: create the admin user and optional LLM provider.",
    },
    {"name": "auth", "description": "Sign in, sign out, and manage the current user profile."},
    {"name": "health", "description": "Liveness probe for load balancers and monitoring."},
    {"name": "users", "description": "Admin user management, roles, and user groups."},
    {
        "name": "agents",
        "description": "Create and configure AI agents; start, stop, and inspect runtime status.",
    },
    {
        "name": "chat",
        "description": "Dashboard chat: WebSocket streaming, threads, conversation history, trajectory ledger, and text-push toasts.",
    },
    {
        "name": "slash",
        "description": "Slash command metadata for composer menus and inline help.",
    },
    {
        "name": "connectors",
        "description": "Third-party integrations (Notion, Figma, …) exposed as MCP servers.",
    },
    {
        "name": "bridge",
        "description": "Link this Octop to remote Octop instances (HTTP tunnel + remote chat).",
    },
    {
        "name": "knowledge",
        "description": "Private, shareable document knowledge bases and their indexing capability.",
    },
    {
        "name": "internal-mcp",
        "description": "Internal MCP gateway used by harness agents (no dashboard auth).",
    },
    {
        "name": "agent-mcp",
        "description": "Authenticated MCP gateway for external agents to call Octop experts.",
    },
    {
        "name": "channels",
        "description": "Instant-messaging bridges (WeCom, Feishu, Telegram, …) per agent.",
    },
    {
        "name": "cron",
        "description": "Scheduled prompts that run against an agent on a cron trigger.",
    },
    {
        "name": "settings",
        "description": "Process-level settings (timezone, upload size limit, HITL switch, login captcha).",
    },
    {
        "name": "envs",
        "description": "Global environment variables (~/.octop/env) inherited by every agent.",
    },
    {
        "name": "search",
        "description": "Web-search provider settings and API key probes (Tavily, Brave, DeepSeek, Google, Kimi).",
    },
    {"name": "providers", "description": "LLM provider configuration and active model selection."},
    {"name": "voice", "description": "Speech-to-text and text-to-speech provider configuration."},
    {
        "name": "observability",
        "description": "LLM observability integrations (Langfuse and Tencent Cloud CLS AgentObs tracing).",
    },
    {
        "name": "tls",
        "description": "Let's Encrypt HTTPS certificate issuance and status.",
    },
    {
        "name": "security",
        "description": "Agent security policy: tool approval (HITL), command guard rules, filesystem rules, PII redaction.",
    },
    {"name": "admin", "description": "Server-wide admin operations (audit log, storage, usage)."},
    {"name": "storage-backends", "description": "User-visible remote storage backend connections."},
    {
        "name": "filesystem",
        "description": "Host filesystem directory browsing for dashboard forms.",
    },
    {"name": "mbti", "description": "MBTI persona presets applied to agent personality."},
    {"name": "experts", "description": "Bundled expert templates for creating specialized agents."},
    {
        "name": "teams",
        "description": "Expert teams: roster, create/edit, and member dispatch.",
    },
    {
        "name": "text-assist",
        "description": (
            "One-shot LLM polish/generate for form copy and chat composer prompts. "
            "Prompts are managed in backend i18n."
        ),
    },
    {"name": "workspace", "description": "Agent workspace file tree: list, read, write, upload."},
    {
        "name": "git",
        "description": (
            "Git view over a local agent workspace: status, diff, log and "
            "staging operations. Only available when the workspace root has a ``.git``."
        ),
    },
    {"name": "agent_files", "description": "Agent-owned configuration files (SOUL.md, skills, …)."},
    {"name": "usage", "description": "Token usage summaries for billing and dashboards."},
    {
        "name": "skill-packages",
        "description": "Instance-global skill package catalog and package skill content.",
    },
    {"name": "skills", "description": "Per-agent skills and Skill Hub marketplace search."},
    {
        "name": "subagents",
        "description": "Per-agent subagent definitions (agents/*.md) and bundled catalog install.",
    },
    {"name": "terminal", "description": "AI-assisted remote terminal sessions."},
    {"name": "update", "description": "In-place server update checks and apply flow."},
    {
        "name": "browser",
        "description": "Remote browser: env/install, harness sessions, live stream, record/replay.",
    },
    {
        "name": "mobile",
        "description": "Remote Phone stream and adb control (mobile permission).",
    },
    {
        "name": "desktop",
        "description": "Remote OS desktop stream and input injection (admin only).",
    },
    {
        "name": "computer-use",
        "description": (
            "Let an expert see and operate desktop apps on the Octop host: "
            "runtime status, macOS permissions, per-expert switch."
        ),
    },
    {"name": "ollama", "description": "Local Ollama model discovery and download management."},
    {
        "name": "onnx",
        "description": "Local ONNX / fastembed embedding service: enable, catalog, and download.",
    },
    {
        "name": "tailscale",
        "description": (
            "Join this Octop instance to a Tailscale tailnet (admin). "
            "Opt-in built-in plugin; userspace daemon for Docker/Linux."
        ),
    },
]

_BEARER_SCHEME = {
    "type": "http",
    "scheme": "bearer",
    "bearerFormat": "JWT",
    "description": "JWT from `POST /api/auth/login` (`access_token` field).",
}


def configure_openapi(app: FastAPI) -> None:
    """Attach tag descriptions, API intro, and Bearer security to the OpenAPI schema."""

    def custom_openapi() -> dict[str, Any]:
        if app.openapi_schema:
            return app.openapi_schema

        schema = get_openapi(
            title=app.title,
            version=app.version,
            description=API_DESCRIPTION,
            routes=app.routes,
            tags=OPENAPI_TAGS,
        )
        components = schema.setdefault("components", {})
        components.setdefault("securitySchemes", {})["BearerAuth"] = _BEARER_SCHEME

        for path, path_item in schema.get("paths", {}).items():
            if not path.startswith("/api/") or is_jwt_exempt_path(path):
                continue
            for operation in path_item.values():
                if isinstance(operation, dict) and "security" not in operation:
                    operation["security"] = [{"BearerAuth": []}]

        app.openapi_schema = schema
        return schema

    app.openapi = custom_openapi  # type: ignore[method-assign]
