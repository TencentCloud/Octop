"""Decoupled neutral project runtime builder and optional expert overlay composer."""

from __future__ import annotations

import asyncio
import contextlib
import logging
from typing import Any

from octop_harness import HarnessAgentConfig

from octop.infra.agents.experts.default_agent import default_home_local_backend
from octop.infra.agents.settings.profile import parse_config_json
from octop.infra.backend.workspace_capability import classify_expert_portability
from octop.infra.db.repos.workspaces import WorkspaceRow
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.users.access import user_may_access_agent
from octop.infra.utils.frontmatter import parse_frontmatter
from octop.infra.utils.locale import DEFAULT_LOCALE, resolve_user_locale

logger = logging.getLogger(__name__)

PROJECT_RUNTIME_PREFIX = "ws_"
_MAX_SOUL_CHARS = 8000
_MAX_MEMORY_CHARS = 4000
_MAX_SKILL_ENTRIES = 32
_NEUTRAL_PROJECT_PROMPT = (
    "You are a concise, capable AI engineering assistant working inside a project workspace. "
    "Follow repository conventions, inspect existing files before editing, and keep changes minimal and verifiable."
)


def is_project_runtime_id(runtime_id: str | None, workspace_repo: Any | None = None) -> bool:
    """Return True when *runtime_id* identifies a decoupled project workspace runtime."""
    rid = (runtime_id or "").strip()
    if not rid.startswith(PROJECT_RUNTIME_PREFIX):
        return False
    if workspace_repo is None:
        return True
    try:
        return workspace_repo.get(rid) is not None
    except Exception:
        return False


def project_backend_workspace(manager: Any, ws_row: WorkspaceRow) -> Any:
    """Construct a :class:`BackendWorkspace` rooted at the project's isolated data dir."""
    from octop_harness.backends.workspace import BackendWorkspace  # noqa: PLC0415

    from octop.infra.backend.compat import adapt_backend_protocol  # noqa: PLC0415
    from octop.infra.backend.resolve_backend import resolve_octop_backend  # noqa: PLC0415

    project_data_dir = manager._paths.ensure_project_data_dir(ws_row.workspace_id)
    backend_spec = default_home_local_backend()
    return BackendWorkspace(
        adapt_backend_protocol(resolve_octop_backend(backend_spec, workspace_dir=project_data_dir)),
        project_data_dir,
        system_files_path=".octop",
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

    backend_spec: Any = default_home_local_backend()
    if (ws_row.storage_kind or "host_dir").strip().lower() != "host_dir":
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
