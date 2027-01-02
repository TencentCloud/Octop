"""Decoupled neutral project runtime builder and optional expert overlay composer."""

from __future__ import annotations

import asyncio
import contextlib
import logging
import re
from pathlib import Path
from typing import Any

from octop_harness import HarnessAgentConfig

from octop.infra.agents.settings.profile import parse_config_json
from octop.infra.backend.resolver import default_agent_backend_spec
from octop.infra.backend.workspace_capability import classify_expert_portability
from octop.infra.db.repos.workspaces import WorkspaceRow
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.users.access import user_may_access_agent
from octop.infra.utils.frontmatter import parse_frontmatter
from octop.infra.utils.host_dirs import host_covering_root
from octop.infra.utils.locale import DEFAULT_LOCALE, resolve_user_locale

logger = logging.getLogger(__name__)

PROJECT_RUNTIME_PREFIX = "ws_"
UNGROUPED_RUNTIME_PREFIX = "ws_ungrouped_"
_UNGROUPED_RUNTIME_RE = re.compile(r"^ws_ungrouped_([1-9]\d*)$")
_MAX_SOUL_CHARS = 8000
_MAX_MEMORY_CHARS = 4000
_MAX_SKILL_ENTRIES = 32
_NEUTRAL_PROJECT_PROMPT = (
    "You are a concise, capable AI engineering assistant working inside a project workspace. "
    "Follow repository conventions, inspect existing files before editing, and keep changes minimal and verifiable."
)
_NEUTRAL_UNGROUPED_PROMPT = (
    "You are a concise, capable AI assistant. "
    "Answer clearly, ask clarifying questions when helpful, and keep outputs accurate and well-structured."
)


def ungrouped_runtime_id(user_id: int) -> str:
    """Return the neutral ungrouped runtime id scoped to *user_id*."""
    return f"{UNGROUPED_RUNTIME_PREFIX}{user_id}"


def parse_ungrouped_runtime_user_id(runtime_id: str | None) -> int | None:
    """Extract the owning ``user_id`` from a ``ws_ungrouped_<uid>`` runtime id."""
    rid = (runtime_id or "").strip()
    match = _UNGROUPED_RUNTIME_RE.match(rid)
    if match is None:
        return None
    return int(match.group(1))


def is_ungrouped_runtime_id(runtime_id: str | None) -> bool:
    """Return True when *runtime_id* identifies a per-user neutral ungrouped runtime."""
    return parse_ungrouped_runtime_user_id(runtime_id) is not None


def require_ungrouped_runtime_access(runtime_id: str, *, user_id: int) -> int:
    """Validate *runtime_id* is a valid ``ws_ungrouped_<uid>`` owned by *user_id*."""
    owner_uid = parse_ungrouped_runtime_user_id(runtime_id)
    if owner_uid is None:
        raise OctopError(ErrorCode.NOT_FOUND, f"ungrouped runtime {runtime_id!r} not found")
    if owner_uid != user_id:
        raise OctopError(ErrorCode.FORBIDDEN, "ungrouped runtime not owned by user")
    return owner_uid


def is_project_runtime_id(runtime_id: str | None, workspace_repo: Any | None = None) -> bool:
    """Return True when *runtime_id* identifies a decoupled project workspace runtime."""
    rid = (runtime_id or "").strip()
    if is_ungrouped_runtime_id(rid):
        return True
    if not rid.startswith(PROJECT_RUNTIME_PREFIX):
        return False
    if workspace_repo is None:
        return True
    try:
        return workspace_repo.get(rid) is not None
    except Exception:
        return False


def _local_project_data_workspace(manager: Any, data_key: str) -> Any:
    """Construct a :class:`BackendWorkspace` rooted at ``project-data/<data_key>``."""
    from octop_harness.backends.workspace import BackendWorkspace  # noqa: PLC0415

    from octop.infra.backend.compat import adapt_backend_protocol  # noqa: PLC0415
    from octop.infra.backend.resolve_backend import resolve_octop_backend  # noqa: PLC0415

    project_data_dir = manager._paths.ensure_project_data_dir(data_key)
    backend_spec = default_agent_backend_spec(project_data_dir)
    return BackendWorkspace(
        adapt_backend_protocol(resolve_octop_backend(backend_spec, workspace_dir=project_data_dir)),
        project_data_dir,
        system_files_path=".octop",
    )


def project_backend_workspace(manager: Any, ws_row: WorkspaceRow) -> Any:
    """Construct a :class:`BackendWorkspace` rooted at the project's isolated data dir."""
    return _local_project_data_workspace(manager, ws_row.workspace_id)


def ungrouped_backend_workspace(manager: Any, runtime_id: str) -> Any:
    """Construct a :class:`BackendWorkspace` rooted at the user's neutral ungrouped data dir."""
    return _local_project_data_workspace(manager, runtime_id)


def host_project_backend_spec(ws_row: WorkspaceRow, project_data_dir: Path) -> dict[str, Any]:
    """Local backend rooted where both the project dir and project data dir live.

    The harness mounts one virtual-mode ``root_dir`` and resolves both the
    user-selected project working directory and ``workspace_dir``
    (``project-data/<id>``) beneath it. On Windows that root must be the shared
    drive root (e.g. ``D:/``); directories spanning drives cannot share one
    virtual root.
    """
    location = str(ws_row.location or ws_row.path or "").strip()
    paths: list[str] = [str(project_data_dir)]
    if location:
        paths.insert(0, location)
    try:
        root_dir = host_covering_root(paths)
    except ValueError as exc:
        raise OctopError(
            ErrorCode.WORKSPACE_DRIVE_UNSUPPORTED,
            f"project directory {location!r} cannot share a workspace root with project data ({exc})",
            details={"path": location, "data_dir": str(project_data_dir)},
        ) from exc
    return {"type": "local_shell", "root_dir": root_dir, "virtual_mode": True}


def build_ungrouped_harness_config(
    manager: Any,
    *,
    runtime_id: str,
    user_id: int,
) -> HarnessAgentConfig:
    """Build a neutral :class:`HarnessAgentConfig` for ungrouped chats owned by *user_id*."""
    from octop.infra.agents.middleware.binary_read_guard import BinaryReadGuardMiddleware
    from octop.infra.agents.middleware.octop_ui_offload import OctopUiOffloadMiddleware
    from octop.infra.agents.middleware.project_workspace import ProjectWorkspaceMiddleware
    from octop.infra.agents.middleware.reasoning import ReasoningRequestMiddleware
    from octop.infra.agents.middleware.thread_artifacts import ThreadArtifactsMiddleware
    from octop.infra.agents.middleware.token_quota import TokenQuotaMiddleware
    from octop.infra.agents.middleware.workspace_image import WorkspaceImageMaterializeMiddleware
    from octop.infra.knowledge.hint import KnowledgeSearchHintMiddleware
    from octop.infra.knowledge.tools import KnowledgeToolServices, build_knowledge_tools

    project_data_dir = manager._paths.ensure_project_data_dir(runtime_id)
    ws = ungrouped_backend_workspace(manager, runtime_id)
    locale = (
        resolve_user_locale(user_repo=manager._repos.user_repo, user_id=user_id)
        if user_id > 0
        else DEFAULT_LOCALE
    )
    inbound_dir = str(project_data_dir / "inbound")

    knowledge_tools = build_knowledge_tools(KnowledgeToolServices(manager))
    from octop.infra.agents.octop_api import build_octop_api_tool  # noqa: PLC0415

    api_tools = [build_octop_api_tool(manager._repos)]

    middleware: list[Any] = [
        TokenQuotaMiddleware(
            policy_repo=manager._repos.user_policy_repo,
            usage_repo=manager._repos.usage_repo,
        ),
        ReasoningRequestMiddleware(),
        ProjectWorkspaceMiddleware(workspace=ws, inbound_dir=inbound_dir),
        KnowledgeSearchHintMiddleware(),
        BinaryReadGuardMiddleware(),
        WorkspaceImageMaterializeMiddleware(workspace=ws, locale=locale),
        ThreadArtifactsMiddleware(
            thread_repo=manager._repos.thread_repo,
            workspace_dir=project_data_dir,
            agent_id=runtime_id,
        ),
        OctopUiOffloadMiddleware(),
    ]

    default_model = manager._resolve_configured_fallback_model_ref()
    memory_kwargs: dict[str, Any] = {}
    try:
        from octop.infra.agents.manager import _resolve_memory_backend_kwargs  # noqa: PLC0415

        memory_kwargs = _resolve_memory_backend_kwargs(
            {},
            workspace_dir=project_data_dir,
            config=manager._config,
        )
    except Exception:
        logger.debug("ungrouped memory backend kwargs fallback for %s", runtime_id)

    return HarnessAgentConfig(
        name=runtime_id,
        workspace_dir=project_data_dir,
        system_files_path=".octop",
        language=locale,
        default_model=default_model,
        system_prompt=_NEUTRAL_UNGROUPED_PROMPT,
        backend=default_agent_backend_spec(project_data_dir),
        mcp_server_configs={},
        tools=[*knowledge_tools, *api_tools] or None,
        middleware=middleware,
        bootstrap_enabled=False,
        default_timezone=manager._config.default_timezone,
        media_generation=manager._media_generation.harness_config(),
        **memory_kwargs,
    )


def build_project_harness_config(manager: Any, ws_row: WorkspaceRow) -> HarnessAgentConfig:
    """Build a neutral :class:`HarnessAgentConfig` owned by a project workspace."""
    from octop.infra.agents.middleware.binary_read_guard import BinaryReadGuardMiddleware
    from octop.infra.agents.middleware.expert_overlay import ExpertOverlayMiddleware
    from octop.infra.agents.middleware.octop_ui_offload import OctopUiOffloadMiddleware
    from octop.infra.agents.middleware.project_workspace import ProjectWorkspaceMiddleware
    from octop.infra.agents.middleware.reasoning import ReasoningRequestMiddleware
    from octop.infra.agents.middleware.thread_artifacts import ThreadArtifactsMiddleware
    from octop.infra.agents.middleware.token_quota import TokenQuotaMiddleware
    from octop.infra.agents.middleware.workspace_image import WorkspaceImageMaterializeMiddleware
    from octop.infra.knowledge.hint import KnowledgeSearchHintMiddleware
    from octop.infra.knowledge.tools import KnowledgeToolServices, build_knowledge_tools

    project_data_dir = manager._paths.ensure_project_data_dir(ws_row.workspace_id)
    ws = project_backend_workspace(manager, ws_row)
    locale = (
        resolve_user_locale(user_repo=manager._repos.user_repo, user_id=ws_row.user_id)
        if ws_row.user_id > 0
        else DEFAULT_LOCALE
    )
    inbound_dir = str(project_data_dir / "inbound")

    knowledge_tools = build_knowledge_tools(KnowledgeToolServices(manager))
    from octop.infra.agents.octop_api import build_octop_api_tool  # noqa: PLC0415

    api_tools = [build_octop_api_tool(manager._repos)]

    middleware: list[Any] = [
        TokenQuotaMiddleware(
            policy_repo=manager._repos.user_policy_repo,
            usage_repo=manager._repos.usage_repo,
        ),
        ReasoningRequestMiddleware(),
        ProjectWorkspaceMiddleware(workspace=ws, inbound_dir=inbound_dir),
        ExpertOverlayMiddleware(),
        KnowledgeSearchHintMiddleware(),
        BinaryReadGuardMiddleware(),
        WorkspaceImageMaterializeMiddleware(workspace=ws, locale=locale),
        ThreadArtifactsMiddleware(
            thread_repo=manager._repos.thread_repo,
            workspace_dir=project_data_dir,
            agent_id=ws_row.workspace_id,
        ),
        OctopUiOffloadMiddleware(),
    ]

    default_model = manager._resolve_configured_fallback_model_ref()
    memory_kwargs: dict[str, Any] = {}
    try:
        from octop.infra.agents.manager import _resolve_memory_backend_kwargs  # noqa: PLC0415

        memory_kwargs = _resolve_memory_backend_kwargs(
            {},
            workspace_dir=project_data_dir,
            config=manager._config,
        )
    except Exception:
        logger.debug("project memory backend kwargs fallback for %s", ws_row.workspace_id)

    storage_kind = (ws_row.storage_kind or "host_dir").strip().lower() or "host_dir"
    backend_spec: Any = default_agent_backend_spec(project_data_dir)
    if storage_kind == "host_dir":
        backend_spec = host_project_backend_spec(ws_row, project_data_dir)
    else:
        from octop.infra.backend.project_workspace_resolver import (  # noqa: PLC0415
            resolve_project_workspace,
        )

        repos = manager._repos
        resolved = resolve_project_workspace(
            ws_row,
            paths=manager._paths,
            storage_backend_repo=getattr(repos, "storage_backend_repo", None),
            user_repo=getattr(repos, "user_repo", None),
            policy_repo=getattr(repos, "user_policy_repo", None),
            sandbox_binding_repo=getattr(repos, "sandbox_binding_repo", None),
            instantiate_backend=True,
        )
        if resolved.workspace is not None:
            ws = resolved.workspace
            backend_spec = resolved.workspace.backend
        elif resolved.backend_spec is not None:
            backend_spec = resolved.backend_spec

    return HarnessAgentConfig(
        name=f"project_{ws_row.workspace_id}",
        workspace_dir=project_data_dir,
        system_files_path=".octop",
        language=locale,
        default_model=default_model,
        system_prompt=_NEUTRAL_PROJECT_PROMPT,
        backend=backend_spec,
        mcp_server_configs={},
        tools=[*knowledge_tools, *api_tools] or None,
        middleware=middleware,
        bootstrap_enabled=False,
        default_timezone=manager._config.default_timezone,
        media_generation=manager._media_generation.harness_config(),
        **memory_kwargs,
    )


def _clip(text: str | None, max_chars: int) -> str | None:
    if not isinstance(text, str):
        return None
    stripped = text.strip()
    if not stripped:
        return None
    if len(stripped) <= max_chars:
        return stripped
    return stripped[:max_chars].rstrip() + "\n…(truncated)"


def _read_expert_soul_and_memory(
    workspace: Any,
) -> tuple[str | None, list[str], list[dict[str, str]]]:
    """Read SOUL.md, truncated MEMORY.md, and SKILL.md frontmatter read-only from an expert workspace."""
    if workspace is None:
        return None, [], []
    soul_text: str | None = None
    memory_snippets: list[str] = []
    skills_summary: list[dict[str, str]] = []

    read_bytes = getattr(workspace, "download_bytes", None)
    if callable(read_bytes):
        try:
            raw_soul = read_bytes("SOUL.md")
            if isinstance(raw_soul, (bytes, bytearray)):
                soul_text = _clip(raw_soul.decode("utf-8", errors="replace"), _MAX_SOUL_CHARS)
        except Exception:
            pass
        try:
            raw_mem = read_bytes("MEMORY.md")
            if isinstance(raw_mem, (bytes, bytearray)):
                clipped = _clip(raw_mem.decode("utf-8", errors="replace"), _MAX_MEMORY_CHARS)
                if clipped:
                    memory_snippets.append(clipped)
        except Exception:
            pass

    resolve_path = getattr(workspace, "resolve_path", None)
    if callable(resolve_path):
        try:
            skills_root = resolve_path("skills")
            if skills_root.is_dir():
                for skill_dir in sorted(skills_root.iterdir(), key=lambda p: p.name.lower()):
                    if len(skills_summary) >= _MAX_SKILL_ENTRIES:
                        break
                    skill_md = skill_dir / "SKILL.md"
                    if not skill_md.is_file():
                        continue
                    try:
                        raw_skill = skill_md.read_text(encoding="utf-8", errors="replace")
                        meta, _body = parse_frontmatter(raw_skill)
                        name = str(meta.get("name") or skill_dir.name).strip()
                        desc = str(meta.get("description") or "").strip()
                        skills_summary.append(
                            {
                                "name": name,
                                "description": desc[:240],
                                "path": str(skill_md),
                            }
                        )
                    except OSError:
                        continue
        except Exception:
            pass

    return soul_text, memory_snippets, skills_summary


async def compose_expert_overlay(
    manager: Any,
    *,
    expert_id: str,
    user: Any,
) -> dict[str, Any]:
    """Build a read-only expert overlay dict without starting the expert or copying files."""
    row = manager.get_row(expert_id)
    if row is None:
        raise OctopError(ErrorCode.AGENT_NOT_FOUND, f"expert {expert_id!r} not found")
    repos = getattr(manager, "_repos", None)
    if not user_may_access_agent(row, user, repos=repos):
        raise OctopError(ErrorCode.FORBIDDEN, "expert not accessible to user")
    cfg = manager.get_config(expert_id) or parse_config_json(getattr(row, "config_json", None))
    portability = classify_expert_portability(row, cfg)
    if not portability.get("supports_project_overlay"):
        reason = portability.get("reason_code") or portability.get("portability")
        raise OctopError(
            ErrorCode.WORKSPACE_BACKEND_INCOMPATIBLE,
            f"Expert {expert_id!r} ({reason}) cannot directly overlay a project workspace; "
            "mention it via @expert instead",
            details={
                "agent_id": expert_id,
                "portability": portability.get("portability"),
                "reason_code": reason,
            },
        )

    def _read_overlay_files() -> tuple[str | None, list[str], list[dict[str, str]]]:
        ws: Any = None
        try:
            ws = manager.workspace_for_agent(expert_id)
        except Exception:
            logger.debug(
                "expert workspace unavailable for overlay %s; falling back to local dir",
                expert_id,
                exc_info=True,
            )
        if ws is not None:
            return _read_expert_soul_and_memory(ws)
        paths = getattr(manager, "_paths", None)
        if paths is None or not hasattr(paths, "agent_workspace"):
            return None, [], []
        local_dir = paths.agent_workspace(expert_id)
        if not local_dir.is_dir():
            return None, [], []
        soul_text: str | None = None
        memory_snippets: list[str] = []
        skills_summary: list[dict[str, str]] = []
        soul_file = local_dir / "SOUL.md"
        if soul_file.is_file():
            with contextlib.suppress(OSError):
                soul_text = _clip(
                    soul_file.read_text(encoding="utf-8", errors="replace"), _MAX_SOUL_CHARS
                )
        mem_file = local_dir / "MEMORY.md"
        if mem_file.is_file():
            try:
                clipped = _clip(
                    mem_file.read_text(encoding="utf-8", errors="replace"), _MAX_MEMORY_CHARS
                )
                if clipped:
                    memory_snippets.append(clipped)
            except OSError:
                pass
        skills_root = local_dir / "skills"
        if skills_root.is_dir():
            for skill_dir in sorted(skills_root.iterdir(), key=lambda p: p.name.lower()):
                if len(skills_summary) >= _MAX_SKILL_ENTRIES:
                    break
                skill_md = skill_dir / "SKILL.md"
                if not skill_md.is_file():
                    continue
                try:
                    raw_skill = skill_md.read_text(encoding="utf-8", errors="replace")
                    meta, _body = parse_frontmatter(raw_skill)
                    name = str(meta.get("name") or skill_dir.name).strip()
                    desc = str(meta.get("description") or "").strip()
                    skills_summary.append(
                        {
                            "name": name,
                            "description": desc[:240],
                            "path": str(skill_md),
                        }
                    )
                except OSError:
                    continue
        return soul_text, memory_snippets, skills_summary

    soul_text, memory_snippets, skills_summary = await asyncio.to_thread(_read_overlay_files)
    default_model = (getattr(row, "default_model", None) or "").strip() or None
    overlay: dict[str, Any] = {
        "expert_id": row.agent_id,
        "expert_name": (getattr(row, "name", None) or row.agent_id).strip(),
        "system_prompt": _clip(getattr(row, "system_prompt", None), _MAX_SOUL_CHARS),
        "soul_text": soul_text,
        "skills_summary": skills_summary,
        "memory_snippets": memory_snippets,
    }
    return {
        "overlay": overlay,
        "default_model": default_model,
        "default_kb_ids": list(cfg.get("knowledge_base_ids") or [])
        if isinstance(cfg.get("knowledge_base_ids"), list)
        else [],
        "default_mcp_servers": list(cfg.get("mcp_servers") or [])
        if isinstance(cfg.get("mcp_servers"), list)
        else [],
    }
