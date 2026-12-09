"""ACP runner configuration API.

Runners are stored globally per user (``settings`` table). Each agent only
stores ``acp.tool_enabled`` for the ``acp_runner`` built-in tool.
"""

from __future__ import annotations

import json
import logging
from typing import Any

from fastapi import APIRouter, Body, Depends, Request
from pydantic import BaseModel, Field, StrictBool, StrictStr

from octop.api.common.agent import assert_agent_owner as _assert_agent_owner
from octop.api.deps import current_user, get_server, require_admin
from octop.infra.agents.settings.acp_host import acp_host_ask, acp_host_status
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.utils.locale import resolve_request_locale

logger = logging.getLogger(__name__)

router = APIRouter()

_BUILTIN_RUNNERS = frozenset(
    {
        "opencode",
        "codebuddy",
        "claude_code",
        "codex",
        "kimi_code",
        "cursor_cli",
        "pi",
        "qwen_code",
        "antigravity",
    }
)
_ALLOWED_PARSE_MODES = frozenset({"call_title", "update_detail", "call_detail"})
_DEFAULT_STDIO_BUFFER = 50 * 1024 * 1024


class ACPRunnerBody(BaseModel):
    enabled: bool = False
    command: str = ""
    args: list[str] = Field(default_factory=list)
    env: dict[str, str] = Field(default_factory=dict)
    trusted: bool = False
    tool_parse_mode: str = "update_detail"
    stdio_buffer_limit_bytes: int = _DEFAULT_STDIO_BUFFER
    session_config_options: dict[str, StrictStr | StrictBool] | None = Field(
        default=None,
        description=(
            "Optional ACP session config values (for example model / thought_level). "
            "Omit to keep the existing values when updating one runner."
        ),
    )


class ACPRunnersBody(BaseModel):
    runners: dict[str, ACPRunnerBody] = Field(default_factory=dict)


class ACPConfigBody(BaseModel):
    tool_enabled: bool = Field(
        default=False,
        description="Register the acp_runner built-in tool on this agent",
    )
    runners: dict[str, ACPRunnerBody] | None = Field(
        default=None,
        description="Optional; updates the user's global runner definitions",
    )


class ACPHostBody(BaseModel):
    runner: str = ""
    command: str = ""
    args: list[str] = Field(default_factory=list)
    env: dict[str, str] = Field(default_factory=dict)


class ACPAgentToolBody(BaseModel):
    tool_enabled: bool = Field(
        default=False,
        description="Register the acp_runner built-in tool on this agent",
    )


def _registry(server: Any) -> Any:
    assert server.app_runtime is not None
    return server.app_runtime.agent_registry


def _validate_runner(name: str, runner: ACPRunnerBody) -> None:
    if runner.tool_parse_mode not in _ALLOWED_PARSE_MODES:
        raise OctopError(
            ErrorCode.SLASH_BAD_ARGS,
            f"runner {name!r}: tool_parse_mode must be one of {sorted(_ALLOWED_PARSE_MODES)}",
        )
    options = runner.session_config_options or {}
    if "mode" in options:
        raise OctopError(
            ErrorCode.SLASH_BAD_ARGS,
            f"runner {name!r}: session_config_options must not contain 'mode'; use session_mode",
        )
    if any(not str(key).strip() for key in options):
        raise OctopError(
            ErrorCode.SLASH_BAD_ARGS,
            f"runner {name!r}: session_config_options contains an empty config id",
        )


def _runner_payload(
    body: ACPRunnerBody,
    existing: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Serialize one runner, preserving options omitted by an older UI.

    ``None`` means the field was absent from the request; ``{}`` is an explicit
    clear.  This keeps a UI that only edits command/args from wiping model pins.
    """
    payload = body.model_dump()
    if body.session_config_options is None:
        raw_existing = (existing or {}).get("session_config_options")
        payload["session_config_options"] = (
            dict(raw_existing) if isinstance(raw_existing, dict) else {}
        )
    else:
        payload["session_config_options"] = dict(body.session_config_options)
    return payload


def _runners_payload(
    body: ACPRunnersBody,
    existing: dict[str, dict[str, Any]] | None = None,
) -> dict[str, dict[str, Any]]:
    runners: dict[str, dict[str, Any]] = {}
    for name, runner in body.runners.items():
        key = name.strip()
        if not key:
            raise OctopError(ErrorCode.SLASH_BAD_ARGS, "runner name cannot be empty")
        _validate_runner(key, runner)
        runners[key] = _runner_payload(runner, (existing or {}).get(key))
    return runners


def _read_agent_tool_enabled(cfg: dict[str, Any]) -> bool:
    acp = cfg.get("acp")
    if not isinstance(acp, dict):
        return False
    return bool(acp.get("tool_enabled", False))


def _combined_acp_view(*, registry: Any, user_id: int, agent_cfg: dict[str, Any]) -> dict[str, Any]:
    return {
        "tool_enabled": _read_agent_tool_enabled(agent_cfg),
        "runners": registry.acp_settings.load_runners(user_id),
    }


async def _persist_agent_tool_enabled(
    server: Any,
    *,
    agent_id: str,
    tool_enabled: bool,
) -> None:
    registry = _registry(server)
    cfg = registry.get_config(agent_id)
    acp = cfg.get("acp")
    if not isinstance(acp, dict):
        acp = {}
    slim = {k: v for k, v in acp.items() if k != "runners"}
    if tool_enabled:
        slim["tool_enabled"] = True
    else:
        slim.pop("tool_enabled", None)
    if slim:
        cfg["acp"] = slim
    else:
        cfg.pop("acp", None)
    await registry.update_config_json(agent_id, json.dumps(cfg, ensure_ascii=False))


def _schedule_reload_user_agents(server: Any, user_id: int) -> None:
    import asyncio

    registry = _registry(server)

    async def _reload() -> None:
        for row in registry.list_agents(user_id):
            try:
                await registry.reload(row.agent_id)
            except Exception:
                logger.exception("ACP reload failed for agent %s", row.agent_id)

    asyncio.get_running_loop().create_task(_reload())


def _agent_row(server: Any, agent_id: str, user: Any) -> Any:
    registry = _registry(server)
    row = registry.get_row(agent_id)
    if row is None:
        raise OctopError(ErrorCode.AGENT_NOT_FOUND, f"agent {agent_id!r} not found")
    _assert_agent_owner(row, user)
    return row


@router.get("/acp", summary="Get global ACP runners")
async def get_global_acp_runners(
    user: Any = Depends(require_admin()),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Return ACP runner definitions shared by all agents for the current user."""
    registry = _registry(server)
    return {"runners": registry.acp_settings.load_runners(user.id)}


@router.get("/acp/session-modes", summary="Session modes for one ACP runner")
async def acp_session_modes(
    runner: str,
    _user: Any = Depends(current_user),
) -> dict[str, Any]:
    """Modes this underlying agent documents for ``session/set_mode``.

    The list follows the runner. An empty list means Octop has no catalog for
    it, and the chat keeps that agent's own default.
    """
    from octop.infra.agents.acp.session_modes import session_modes

    rows = session_modes(runner)
    return {"runner": runner.strip(), "modes": [row.to_dict() for row in rows]}


@router.put("/acp", summary="Update global ACP runners")
async def put_global_acp_runners(
    body: ACPRunnersBody,
    user: Any = Depends(require_admin()),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Replace the current user's global ACP runner configuration."""
    registry = _registry(server)
    existing = registry.acp_settings.load_runners(user.id)
    runners = _runners_payload(body, existing)
    saved = registry.acp_settings.save_runners(user.id, runners)
    _schedule_reload_user_agents(server, user.id)
    return {"runners": saved}


@router.post("/acp/probe", summary="Probe an ACP runner on this host")
async def probe_acp_runner(
    body: ACPHostBody,
    request: Request,
    _: Any = Depends(require_admin()),
) -> dict[str, Any]:
    """Check that the runner command exists and answers ACP initialize.

    Does not install anything. ``install_script`` and ``agent_prompt`` match
    the operating system of the machine running Octop.
    """
    return await acp_host_status(
        runner=body.runner,
        command=body.command,
        args=body.args,
        env=body.env,
        attempt_install=False,
        locale=resolve_request_locale(request),
    )


@router.post("/acp/ask", summary="Send a probe prompt to an ACP runner")
async def ask_acp_runner(
    body: ACPHostBody,
    _: Any = Depends(require_admin()),
) -> dict[str, Any]:
    """Start the runner, send ``who are you?``, and return the reply text.

    The process is closed after this one turn. A missing command does not
    raise; the body reports ``ok: false``.
    """
    return await acp_host_ask(
        runner=body.runner,
        command=body.command,
        args=body.args,
        env=body.env,
    )


@router.post("/acp/install", summary="Best-effort install an ACP runner on this host")
async def install_acp_runner(
    body: ACPHostBody,
    request: Request,
    _: Any = Depends(require_admin()),
) -> dict[str, Any]:
    """Install a built-in runner when this host can do it without a password.

    Never fails the HTTP call for a missing installer. The response uses the
    same shape as the probe, including the manual script and Octop prompt.
    """
    return await acp_host_status(
        runner=body.runner,
        command=body.command,
        args=body.args,
        env=body.env,
        attempt_install=True,
        locale=resolve_request_locale(request),
    )


@router.get("/acp/{runner_name}", summary="Get global ACP runner")
async def get_global_acp_runner(
    runner_name: str,
    user: Any = Depends(require_admin()),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    registry = _registry(server)
    runner = registry.acp_settings.load_runners(user.id).get(runner_name)
    if runner is None:
        raise OctopError(ErrorCode.NOT_FOUND, f"ACP runner {runner_name!r} not found")
    return dict(runner)


@router.put("/acp/{runner_name}", summary="Update global ACP runner")
async def put_global_acp_runner(
    runner_name: str,
    body: ACPRunnerBody = Body(...),
    user: Any = Depends(require_admin()),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    key = runner_name.strip()
    if not key:
        raise OctopError(ErrorCode.SLASH_BAD_ARGS, "runner name cannot be empty")
    _validate_runner(key, body)
    registry = _registry(server)
    runners = registry.acp_settings.load_runners(user.id)
    runners[key] = _runner_payload(body, runners.get(key))
    registry.acp_settings.save_runners(user.id, runners)
    _schedule_reload_user_agents(server, user.id)
    return dict(runners[key])


@router.delete("/acp/{runner_name}", status_code=204, summary="Delete global ACP runner")
async def delete_global_acp_runner(
    runner_name: str,
    user: Any = Depends(require_admin()),
    server: Any = Depends(get_server),
) -> None:
    if runner_name in _BUILTIN_RUNNERS:
        raise OctopError(ErrorCode.FORBIDDEN, f"built-in runner {runner_name!r} cannot be deleted")
    registry = _registry(server)
    runners = registry.acp_settings.load_runners(user.id)
    if runner_name not in runners:
        raise OctopError(ErrorCode.NOT_FOUND, f"ACP runner {runner_name!r} not found")
    del runners[runner_name]
    registry.acp_settings.save_runners(user.id, runners)
    _schedule_reload_user_agents(server, user.id)


@router.get("/agents/{agent_id}/acp", summary="Get ACP config")
async def get_acp_config(
    agent_id: str,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Return global runners plus per-agent ``acp_runner`` tool toggle."""
    _agent_row(server, agent_id, user)
    registry = _registry(server)
    cfg = registry.get_config(agent_id)
    return _combined_acp_view(registry=registry, user_id=user.id, agent_cfg=cfg)


@router.put("/agents/{agent_id}/acp", summary="Update ACP config")
async def put_acp_config(
    agent_id: str,
    body: ACPConfigBody,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Update per-agent tool toggle; optional ``runners`` updates global definitions."""
    _agent_row(server, agent_id, user)
    registry = _registry(server)
    if body.runners is not None:
        existing = registry.acp_settings.load_runners(user.id)
        runners = _runners_payload(ACPRunnersBody(runners=body.runners), existing)
        registry.acp_settings.save_runners(user.id, runners)
        _schedule_reload_user_agents(server, user.id)
    await _persist_agent_tool_enabled(server, agent_id=agent_id, tool_enabled=body.tool_enabled)
    cfg = registry.get_config(agent_id)
    return _combined_acp_view(registry=registry, user_id=user.id, agent_cfg=cfg)


@router.put("/agents/{agent_id}/acp/tool", summary="Update acp_runner tool toggle")
async def put_acp_tool_toggle(
    agent_id: str,
    body: ACPAgentToolBody,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Enable or disable the ``acp_runner`` tool for one agent only."""
    _agent_row(server, agent_id, user)
    await _persist_agent_tool_enabled(server, agent_id=agent_id, tool_enabled=body.tool_enabled)
    registry = _registry(server)
    cfg = registry.get_config(agent_id)
    return {"tool_enabled": _read_agent_tool_enabled(cfg)}


@router.get("/agents/{agent_id}/acp/{runner_name}", summary="Get ACP runner")
async def get_acp_runner(
    agent_id: str,
    runner_name: str,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    _agent_row(server, agent_id, user)
    return await get_global_acp_runner(runner_name, user=user, server=server)


@router.put("/agents/{agent_id}/acp/{runner_name}", summary="Update ACP runner")
async def put_acp_runner(
    agent_id: str,
    runner_name: str,
    body: ACPRunnerBody = Body(...),
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    _agent_row(server, agent_id, user)
    return await put_global_acp_runner(runner_name, body=body, user=user, server=server)


@router.delete(
    "/agents/{agent_id}/acp/{runner_name}",
    status_code=204,
    summary="Delete ACP runner",
)
async def delete_acp_runner(
    agent_id: str,
    runner_name: str,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> None:
    _agent_row(server, agent_id, user)
    await delete_global_acp_runner(runner_name, user=user, server=server)
