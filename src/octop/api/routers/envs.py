"""Environment variables API — backed by ``~/.octop/env`` (inherited by all agents)."""

from __future__ import annotations

import asyncio
import json
import logging
import re
from typing import Any

from fastapi import APIRouter, Body, Depends

from octop.api.deps import get_server, require_permission
from octop.infra.agents.settings.search import sync_search_settings_env
from octop.infra.desktop import shell_owned_env_key
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.utils.env_file import (
    apply_env_file_replace,
    env_file_path,
    list_env_items,
    load_env_file,
    save_env_file,
    search_env_changed,
)

router = APIRouter(prefix="/envs", tags=["envs"])
logger = logging.getLogger(__name__)

_KEY_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")
# Descriptions sit next to the values in the settings KV, keyed by env name, so
# the sourced ``~/.octop/env`` file keeps its plain ``KEY=VALUE`` shape.
_DESCRIPTIONS_SETTING = "env_descriptions"
_CAPTCHA_SECRET_KEYS = frozenset({"OCTOP_CAPTCHA_SECRET", "OCTOP_CAPTCHA_CAM_SECRET_KEY"})
_SECRET_SENTINEL = "********"


def _settings_repo(server: Any) -> Any:
    return getattr(getattr(server, "services", None), "settings_repo", None)


def _load_descriptions(server: Any) -> dict[str, str]:
    repo = _settings_repo(server)
    if repo is None:
        return {}
    raw = repo.get(_DESCRIPTIONS_SETTING)
    if not raw:
        return {}
    try:
        data = json.loads(raw)
    except (TypeError, ValueError):
        logger.warning("ignoring corrupt %s payload", _DESCRIPTIONS_SETTING)
        return {}
    if not isinstance(data, dict):
        return {}
    return {str(k): str(v) for k, v in data.items() if str(v).strip()}


def _save_descriptions(server: Any, descriptions: dict[str, str]) -> None:
    repo = _settings_repo(server)
    if repo is None:
        return
    repo.set(_DESCRIPTIONS_SETTING, json.dumps(descriptions, ensure_ascii=False))


def _prune_descriptions(server: Any, keys: set[str]) -> dict[str, str]:
    """Drop descriptions whose env key no longer exists."""
    current = _load_descriptions(server)
    kept = {k: v for k, v in current.items() if k in keys}
    if kept != current:
        _save_descriptions(server, kept)
    return kept


def _with_descriptions(
    items: list[dict[str, str]], descriptions: dict[str, str]
) -> list[dict[str, str]]:
    return [{**item, "description": descriptions.get(item["key"], "")} for item in items]


def _redact_env_items(items: list[dict[str, str]]) -> list[dict[str, str]]:
    return [
        {**item, "value": _SECRET_SENTINEL} if item["key"] in _CAPTCHA_SECRET_KEYS else item
        for item in items
    ]


def _restore_secret_sentinel(cleaned: dict[str, str], previous: dict[str, str]) -> None:
    for key in _CAPTCHA_SECRET_KEYS:
        if cleaned.get(key) != _SECRET_SENTINEL:
            continue
        if key in previous:
            cleaned[key] = previous[key]
        else:
            cleaned.pop(key, None)


def _after_env_sync(server: Any, previous: dict[str, str], new: dict[str, str]) -> None:
    """Sync process env; reload agents only when search-tool keys change."""
    services = getattr(server, "services", None)
    sync_search_settings_env(getattr(services, "settings_repo", None))
    runtime = getattr(server, "app_runtime", None)
    registry = getattr(runtime, "agent_registry", None) if runtime is not None else None
    if registry is None:
        return
    invalidate = getattr(registry, "invalidate_mcp_tool_cache", None)
    if callable(invalidate):
        invalidate()
    if not search_env_changed(previous, new):
        return
    reload_all = getattr(registry, "reload_all", None)
    if not callable(reload_all):
        return

    async def _reload() -> None:
        try:
            await reload_all()
        except Exception:
            logger.exception("background agent reload after search env change failed")

    asyncio.create_task(_reload(), name="reload-agents-search-env")


@router.get("", summary="List global environment variables")
async def list_envs(
    _: Any = Depends(require_permission("envs")),
    server: Any = Depends(get_server),
) -> list[dict[str, str]]:
    path = env_file_path(server.paths.root)
    items = _redact_env_items(list_env_items(path))
    return _with_descriptions(items, _prune_descriptions(server, {item["key"] for item in items}))


@router.put(
    "",
    summary="Replace global environment variables",
    description=(
        "Overwrite ~/.octop/env and align the Octop process environment "
        "(including deleting keys removed from the list). Running execute "
        "shells and Docker sandboxes pick up keys on the next command without "
        "an agent reload. Agents reload in the background only when search "
        "API keys (Tavily, Brave, …) change."
    ),
)
async def batch_save_envs(
    body: dict[str, str] = Body(...),
    _: Any = Depends(require_permission("envs")),
    server: Any = Depends(get_server),
) -> list[dict[str, str]]:
    cleaned: dict[str, str] = {}
    for key, value in body.items():
        k = key.strip()
        if not k:
            raise OctopError(ErrorCode.SLASH_BAD_ARGS, "env key cannot be empty")
        if not _KEY_RE.match(k):
            raise OctopError(ErrorCode.SLASH_BAD_ARGS, f"invalid env key: {k!r}")
        if shell_owned_env_key(k):
            raise OctopError(
                ErrorCode.SLASH_BAD_ARGS, f"env key is shell-owned and read-only: {k!r}"
            )
        cleaned[k] = str(value)
    path = env_file_path(server.paths.root)
    previous = load_env_file(path)
    _restore_secret_sentinel(cleaned, previous)
    save_env_file(path, cleaned)
    apply_env_file_replace(path, previous=previous)
    _after_env_sync(server, previous, cleaned)
    items = _redact_env_items(list_env_items(path))
    return _with_descriptions(items, _prune_descriptions(server, {item["key"] for item in items}))


@router.delete(
    "/{key}",
    summary="Delete one global environment variable",
    description="Remove a key from ~/.octop/env and the process environment.",
)
async def delete_env(
    key: str,
    _: Any = Depends(require_permission("envs")),
    server: Any = Depends(get_server),
) -> list[dict[str, str]]:
    k = key.strip()
    if not _KEY_RE.match(k):
        raise OctopError(ErrorCode.SLASH_BAD_ARGS, f"invalid env key: {k!r}")
    if shell_owned_env_key(k):
        raise OctopError(ErrorCode.SLASH_BAD_ARGS, f"env key is shell-owned and read-only: {k!r}")
    path = env_file_path(server.paths.root)
    previous = load_env_file(path)
    values = dict(previous)
    values.pop(k, None)
    save_env_file(path, values)
    apply_env_file_replace(path, previous=previous)
    _after_env_sync(server, previous, values)
    items = _redact_env_items(list_env_items(path))
    return _with_descriptions(items, _prune_descriptions(server, {item["key"] for item in items}))


@router.put(
    "/descriptions",
    summary="Replace environment variable descriptions",
    description=(
        "Store a human description per env key so a long list stays readable. "
        "Descriptions are kept in the settings KV (not in ``~/.octop/env``) and "
        "are dropped automatically when the key disappears. Keys missing from "
        "the current env file are ignored."
    ),
)
async def batch_save_env_descriptions(
    body: dict[str, str] = Body(...),
    _: Any = Depends(require_permission("envs")),
    server: Any = Depends(get_server),
) -> list[dict[str, str]]:
    path = env_file_path(server.paths.root)
    existing = load_env_file(path)
    cleaned = {
        key.strip(): str(description).strip()
        for key, description in body.items()
        if key.strip() in existing and str(description).strip()
    }
    _save_descriptions(server, cleaned)
    items = _redact_env_items(list_env_items(path))
    return _with_descriptions(items, cleaned)
