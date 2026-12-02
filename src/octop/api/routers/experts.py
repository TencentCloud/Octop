"""Experts router — bundled scene templates + portal expert market.

GET  /api/experts                  → bundled expert summaries
GET  /api/experts/{id}             → template metadata + lazy ``file_contents``
POST /api/agents/from-expert/{id}  → create agent from bundled expert

GET  /api/experts/hub              → portal market cards (``?q=&scene=&skillset=``)
GET  /api/experts/hub/{slug}       → portal market detail + quick prompts
POST /api/experts/hub/{slug}/install → create agent from market expert
"""

from __future__ import annotations

import asyncio
import logging
import shutil
import tempfile
from pathlib import Path
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, Query, Request, Response
from pydantic import BaseModel, Field

from octop.api.common.agent import apply_agent_audience, require_agent_owner_row, user_owns_agent
from octop.api.common.agent_runtime import AgentRuntimeFields, persisted_agent_settings
from octop.api.common.validators import assert_user_backend_root_dirs
from octop.api.deps import current_user, get_server
from octop.infra.agents.experts.avatar import (
    avatar_etag,
    display_published_expert_icon_url,
    public_portrait_icon_url,
)
from octop.infra.agents.experts.catalog import (
    MANIFEST_FILENAME,
    apply_workspace_quick_prompts,
    build_create_spec_from_expert,
    discover_seed_paths,
    featured_expert_template_ids,
    preview_file_paths,
    preview_paths_from_expert_dir,
    read_text_file_contents,
    resolve_expert_icon_url,
)
from octop.infra.agents.experts.composer_files import (
    ComposerApplyReport,
    ComposerSkillCopy,
    ComposerWorkspacePatch,
    apply_composer_workspace_patch,
    composer_plan_from_payload,
)
from octop.infra.agents.experts.market_creation import (
    SkillHubMarketAgentCreateOptions,
)
from octop.infra.agents.experts.market_creation import (
    create_agent_from_skillhub_skillset as create_skillhub_market_agent,
)
from octop.infra.agents.experts.published_creation import (
    PublishedExpertInstallOptions,
    require_visible_published_expert,
    snapshot_welcome_payload,
)
from octop.infra.agents.experts.published_creation import (
    install_published_expert as install_published_expert_agent,
)
from octop.infra.agents.experts.published_creation import (
    publish_agent_expert as publish_owned_agent_expert,
)
from octop.infra.agents.experts.published_creation import (
    refresh_published_expert as refresh_owned_published_expert,
)
from octop.infra.agents.experts.published_creation import (
    unpublish_expert as unpublish_owned_expert,
)
from octop.infra.agents.experts.skillhub_market import (
    SkillHubMarketError,
    SkillHubMarketErrorKind,
    skillset_slugs,
)
from octop.infra.agents.experts.snapshot_store import (
    materialize_snapshot,
    published_skill_count,
    read_published_avatar,
    read_snapshot_manifest,
)
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.history.trajectory.settings import apply_enable_trajectory
from octop.infra.market import (
    PortalMarketError,
    get_market_expert,
    list_market_experts,
)
from octop.infra.market.errors import local_network_error
from octop.infra.users.groups import (
    RESOURCE_PUBLISHED_EXPERT,
    published_expert_visible_to,
)
from octop.infra.utils.locale import resolve_user_locale

logger = logging.getLogger(__name__)

router = APIRouter()


def _validated_session_defaults(
    registry: Any,
    user_id: int,
    *,
    knowledge_base_ids: list[str] | None,
    mcp_servers: list[str] | None,
) -> tuple[list[str] | None, list[str] | None]:
    kb_ids = (
        registry.validate_knowledge_base_ids(user_id, knowledge_base_ids)
        if knowledge_base_ids is not None
        else None
    )
    servers = (
        registry.validate_mcp_servers(user_id, mcp_servers) if mcp_servers is not None else None
    )
    return kb_ids, servers


_SAFE_MARKET_REASONS: dict[SkillHubMarketErrorKind, str] = {
    SkillHubMarketErrorKind.NOT_FOUND: "expert not found",
    SkillHubMarketErrorKind.INVALID_SLUG: "invalid expert id",
    SkillHubMarketErrorKind.UPSTREAM_TIMEOUT: "upstream timeout",
    SkillHubMarketErrorKind.UPSTREAM_BAD_PAYLOAD: "invalid upstream response",
    SkillHubMarketErrorKind.PACKAGE_INVALID: "invalid expert package",
    SkillHubMarketErrorKind.PACKAGE_TOO_LARGE: "expert package too large",
    SkillHubMarketErrorKind.UPSTREAM_FAILED: "upstream request failed",
    SkillHubMarketErrorKind.SSL_ERROR: "ssl error",
}


class ComposerFileOverrideBody(BaseModel):
    name: str
    content: str = ""


class ComposerHubSkillBody(BaseModel):
    skill_name: str
    display_name: str = ""
    icon_url: str = ""
    label: dict[str, str] | None = None
    summary: dict[str, str] | None = None


class ComposerCopySkillBody(BaseModel):
    agent_id: str
    slug: str


class FromExpertBody(AgentRuntimeFields):
    name: str | None = None
    description: str | None = None
    providers: list[str] | None = None
    default_model: str | None = None
    backend: dict[str, Any] | None = None
    workspace_dir: str | None = Field(
        default=None,
        description=(
            "Workspace directory when backend is local_shell or filesystem "
            "rooted at the filesystem root. Ignored for other backends and "
            "for a scoped root_dir. Omit to use the server default."
        ),
    )
    skill_package_ids: list[str] | None = None
    knowledge_base_ids: list[str] | None = None
    mcp_servers: list[str] | None = None
    color: str | None = None
    agent_id: str | None = Field(
        default=None,
        max_length=64,
        description="Optional custom agent id; auto-generated when omitted",
    )
    welcome_message: str | None = None
    enable_trajectory: bool = True
    conversation_mode: Literal["ask", "plan", "craft"] | None = Field(
        default=None,
        description="Default Ask/Plan/Craft mode for new conversations; craft when omitted",
    )
    file_overrides: list[ComposerFileOverrideBody] | None = None
    omit_files: list[str] | None = None
    hub_skills: list[ComposerHubSkillBody] | None = None
    copy_skills: list[ComposerCopySkillBody] | None = None
    quick_prompts: list[QuickPromptResponse] | None = None
    visibility: Literal["owner", "all", "groups"] | None = None
    group_ids: list[str] | None = None


class PublishExpertBody(BaseModel):
    name: str = Field(min_length=1)
    description: str = ""
    slug: str | None = None
    welcome_message: LocalizedTextResponse | None = None
    quick_prompts: list[QuickPromptResponse] | None = None
    visibility: Literal["owner", "all", "groups"] | None = Field(
        default=None,
        description="Who may see and install this template. Omit to share with everyone.",
    )
    group_ids: list[str] | None = Field(
        default=None,
        description="User groups when visibility is 'groups'.",
    )


class RefreshPublishedExpertBody(BaseModel):
    name: str | None = Field(default=None, min_length=1)
    description: str | None = None
    welcome_message: LocalizedTextResponse | None = None
    quick_prompts: list[QuickPromptResponse] | None = None
    visibility: Literal["owner", "all", "groups"] | None = Field(
        default=None,
        description="Update the template audience. Omit to keep the current audience.",
    )
    group_ids: list[str] | None = Field(
        default=None,
        description="User groups when visibility is 'groups'.",
    )


class InstallPublishedExpertBody(AgentRuntimeFields):
    """Same create knobs as bundled / market experts, plus required name."""

    name: str = Field(min_length=1)
    description: str = ""
    providers: list[str] | None = None
    default_model: str | None = None
    backend: dict[str, Any] | None = None
    workspace_dir: str | None = Field(
        default=None,
        description=(
            "Workspace directory when backend is local_shell or filesystem "
            "rooted at the filesystem root. Ignored for other backends and "
            "for a scoped root_dir. Omit to use the server default."
        ),
    )
    skill_package_ids: list[str] | None = None
    knowledge_base_ids: list[str] | None = None
    mcp_servers: list[str] | None = None
    color: str | None = None
    agent_id: str | None = Field(
        default=None,
        max_length=64,
        description="Optional custom agent id; auto-generated when omitted",
    )
    welcome_message: str | None = None
    enable_trajectory: bool = True
    conversation_mode: Literal["ask", "plan", "craft"] | None = Field(
        default=None,
        description="Default Ask/Plan/Craft mode for new conversations; craft when omitted",
    )
    file_overrides: list[ComposerFileOverrideBody] | None = None
    omit_files: list[str] | None = None
    hub_skills: list[ComposerHubSkillBody] | None = None
    copy_skills: list[ComposerCopySkillBody] | None = None
    quick_prompts: list[QuickPromptResponse] | None = None
    visibility: Literal["owner", "all", "groups"] | None = None
    group_ids: list[str] | None = None


def _composer_plan_from_body(
    body: FromExpertBody | InstallPublishedExpertBody,
) -> tuple[ComposerWorkspacePatch, tuple[ComposerSkillCopy, ...]]:
    return composer_plan_from_payload(
        file_overrides=[item.model_dump() for item in (body.file_overrides or [])],
        omit_files=body.omit_files,
        hub_skills=[item.model_dump() for item in (body.hub_skills or [])],
        copy_skills=[item.model_dump() for item in (body.copy_skills or [])],
    )


def _resolve_composer_copies(
    copies: tuple[ComposerSkillCopy, ...],
    *,
    user: Any,
    server: Any,
    report: ComposerApplyReport,
) -> tuple[tuple[str, Any], ...]:
    resolved: list[tuple[str, Any]] = []
    seen: set[str] = set()
    for item in copies:
        if item.slug in seen:
            continue
        seen.add(item.slug)
        try:
            require_agent_owner_row(item.agent_id, user=user, as_user=None, server=server)
        except OctopError:
            report.copy_skill_errors.append(item.slug)
            continue
        src = server.app_runtime.agent_registry.workspace_for_agent(item.agent_id)
        if src is None:
            report.copy_skill_errors.append(item.slug)
            continue
        resolved.append((item.slug, src))
    return tuple(resolved)


def _composer_apply(
    body: FromExpertBody | InstallPublishedExpertBody,
    *,
    user: Any,
    server: Any,
) -> tuple[ComposerWorkspacePatch, tuple[tuple[str, Any], ...], ComposerApplyReport]:
    patch, copies = _composer_plan_from_body(body)
    report = ComposerApplyReport()
    resolved = _resolve_composer_copies(copies, user=user, server=server, report=report)
    return patch, resolved, report


def _localized_pair(value: Any) -> dict[str, str]:
    if isinstance(value, str):
        text = value.strip()
        return {"zh": text, "en": text}
    if isinstance(value, dict):
        return {"zh": str(value.get("zh") or ""), "en": str(value.get("en") or "")}
    return {"zh": "", "en": ""}


def _portal_task_examples(value: Any) -> dict[str, list[str]] | None:
    if not isinstance(value, dict):
        return None
    out: dict[str, list[str]] = {}
    for key in ("zh", "en"):
        raw = value.get(key)
        if not isinstance(raw, list):
            continue
        texts = [item for item in raw if isinstance(item, str) and item]
        if texts:
            out[key] = texts
    return out or None


def _portal_prompts(value: Any) -> list[dict[str, Any]]:
    if not isinstance(value, list):
        return []
    prompts: list[dict[str, Any]] = []
    for item in value:
        if not isinstance(item, dict):
            continue
        color = item.get("color")
        icon_name = item.get("icon_name")
        prompts.append(
            {
                "title": _localized_pair(item.get("title")),
                "description": _localized_pair(item.get("description")),
                "prompt": _localized_pair(item.get("prompt")),
                "color": color if isinstance(color, str) and color else "#e8f4ff",
                "icon_name": icon_name if isinstance(icon_name, str) else None,
            }
        )
    return prompts


def _portal_hub_item(
    item: dict[str, Any],
    *,
    include_content: bool,
    featured_ids: frozenset[str] | None = None,
) -> dict[str, Any]:
    raw_slugs = item.get("skill_slugs")
    slugs = (
        [slug for slug in raw_slugs if isinstance(slug, str)] if isinstance(raw_slugs, list) else []
    )
    out: dict[str, Any] = {
        "id": str(item.get("id") or item.get("slug") or ""),
        "slug": str(item.get("slug") or ""),
        "label": _localized_pair(item.get("label")),
        "description": _localized_pair(item.get("description")),
        "scene": str(item.get("scene") or ""),
        "sub_scene": str(item.get("sub_scene") or ""),
        "icon_url": resolve_expert_icon_url(
            str(item.get("slug") or item.get("id") or ""),
            item.get("icon_url"),
            scene=str(item.get("scene") or "") or None,
        ),
        "icon_name": item.get("icon_name") if isinstance(item.get("icon_name"), str) else None,
        "color": item.get("color") if isinstance(item.get("color"), str) else None,
        "skill_slugs": slugs,
        "skill_count": int(item.get("skill_count") or 0),
        "source": str(item.get("source") or "portal"),
        "featured": str(item.get("slug") or item.get("id") or "") in (featured_ids or frozenset()),
        "task_examples": _portal_task_examples(item.get("task_examples")),
    }
    if include_content:
        content = item.get("content")
        out["content"] = _localized_pair(content) if content else None
        out["quick_prompts"] = _portal_prompts(item.get("quick_prompts"))
    return out


def _quick_prompts_from_body(
    body: FromExpertBody | InstallPublishedExpertBody,
) -> list[dict[str, Any]] | None:
    if body.quick_prompts is None:
        return None
    return [_quick_prompt_body_dict(item) for item in body.quick_prompts]


def _composer_initializer(
    patch: ComposerWorkspacePatch,
    copies: tuple[tuple[str, Any], ...] = (),
    report: ComposerApplyReport | None = None,
    quick_prompts: list[dict[str, Any]] | None = None,
) -> Any:
    if patch.is_empty() and not copies and quick_prompts is None:
        return None

    async def _apply(_row: Any, workspace: Any) -> None:
        if not patch.is_empty() or copies:
            await apply_composer_workspace_patch(workspace, patch, copies=copies, report=report)
        if quick_prompts is not None:
            await apply_workspace_quick_prompts(workspace, quick_prompts)

    return _apply


class LocalizedTextResponse(BaseModel):
    zh: str = ""
    en: str = ""


class QuickPromptResponse(BaseModel):
    title: LocalizedTextResponse
    description: LocalizedTextResponse
    prompt: LocalizedTextResponse
    color: str = "#e8f4ff"
    icon_name: str | None = None


class ExpertHubItemResponse(BaseModel):
    id: str
    slug: str
    label: LocalizedTextResponse
    description: LocalizedTextResponse
    scene: str = ""
    sub_scene: str = ""
    icon_url: str | None = None
    icon_name: str | None = None
    color: str | None = None
    skill_slugs: list[str] = Field(default_factory=list)
    skill_count: int = 0
    source: str = "portal"
    featured: bool = False
    content: LocalizedTextResponse | None = None
    quick_prompts: list[QuickPromptResponse] | None = None
    task_examples: dict[str, list[str]] | None = None


class ExpertHubListResponse(BaseModel):
    items: list[ExpertHubItemResponse]
    scenes: list[str] = Field(default_factory=list)


class MarketCreateSourceResponse(BaseModel):
    source: str
    kind: str
    slug: str
    welcome_enrichment: str


class MarketCreateResponse(BaseModel):
    id: int | str
    agent_id: str
    user_id: int
    name: str
    description: str | None = None
    default_model: str | None = None
    state: str
    expert_id: str
    icon_name: str | None = None
    icon_url: str | None = None
    color: str | None = None
    market: MarketCreateSourceResponse
    bootstrap_pending: bool
    hub_skill_errors: list[str] = Field(default_factory=list)
    copy_skill_errors: list[str] = Field(default_factory=list)


def _quick_prompt_dict(p: Any) -> dict[str, Any]:
    return {
        "title": {"zh": p.title_zh, "en": p.title_en},
        "description": {"zh": p.description_zh, "en": p.description_en},
        "prompt": {"zh": p.prompt_zh, "en": p.prompt_en},
        "color": p.color,
        "icon_name": p.icon_name,
    }


def _quick_prompt_body_dict(p: QuickPromptResponse) -> dict[str, Any]:
    return {
        "title": {"zh": p.title.zh, "en": p.title.en},
        "description": {"zh": p.description.zh, "en": p.description.en},
        "prompt": {"zh": p.prompt.zh, "en": p.prompt.en},
        "color": p.color,
        "icon_name": p.icon_name,
    }


def _publish_welcome_fields(
    welcome: LocalizedTextResponse | None,
) -> tuple[str, str]:
    if welcome is None:
        return "", ""
    return welcome.zh, welcome.en


def _summary_dict(s: Any) -> dict[str, Any]:
    return {
        "id": s.id,
        "label": {"zh": s.label_zh, "en": s.label_en},
        "description": {"zh": s.description_zh, "en": s.description_en},
        "welcome_message": {
            "zh": s.welcome_message_zh,
            "en": s.welcome_message_en,
        },
        "icon_name": s.icon_name,
        "icon_url": getattr(s, "icon_url", None),
        "color": s.color,
        "scene": getattr(s, "scene", "") or "",
        "quick_prompts": [_quick_prompt_dict(p) for p in getattr(s, "quick_prompts", ())],
        "task_examples": getattr(s, "task_examples", None),
    }


def _expert_dict(
    e: Any,
    catalog: Any,
    *,
    include_file_contents: bool = False,
) -> dict[str, Any]:
    result: dict[str, Any] = {
        **_summary_dict(e.summary),
        "files": list(e.files),
        "prompt_files": list(e.prompt_files),
        "quick_prompts": [_quick_prompt_dict(p) for p in getattr(e, "quick_prompts", ())],
    }
    if include_file_contents:
        result["file_contents"] = catalog.read_file_contents(
            e.summary.id,
            paths=preview_file_paths(e),
        )
    return result


def _map_skillhub_error(exc: SkillHubMarketError) -> OctopError:
    kind = getattr(exc, "kind", SkillHubMarketErrorKind.UPSTREAM_FAILED)
    if kind in (
        SkillHubMarketErrorKind.NOT_FOUND,
        SkillHubMarketErrorKind.INVALID_SLUG,
    ):
        return OctopError(ErrorCode.NOT_FOUND, "skillhub expert not found")
    if kind == SkillHubMarketErrorKind.SSL_ERROR:
        return OctopError(
            ErrorCode.SKILLHUB_SSL_FAILED,
            "skillhub ssl error",
            details={"reason": "ssl_error", "kind": kind.value},
        )
    reason = _SAFE_MARKET_REASONS.get(
        kind, _SAFE_MARKET_REASONS[SkillHubMarketErrorKind.UPSTREAM_FAILED]
    )
    return OctopError(
        ErrorCode.EXPERT_MARKET_FAILED,
        f"expert market failed: {reason}",
        details={"reason": reason, "kind": kind.value},
    )


def _published_creator_username(server: Any, created_by: str) -> str | None:
    try:
        user_id = int(created_by)
    except ValueError:
        return None
    user = server.services.user_repo.get(user_id)
    return user.username if user is not None else None


def _manifest_icon_url(manifest: dict[str, Any]) -> str | None:
    stored = manifest.get("icon_url")
    return public_portrait_icon_url(stored if isinstance(stored, str) else None)


def _published_summary_dict(row: Any, server: Any) -> dict[str, Any]:
    manifest = read_snapshot_manifest(server.services.control_file_repo, row.id)
    has_avatar = read_published_avatar(server.services.control_file_repo, row.id) is not None
    visibility = str(getattr(row, "visibility", "all") or "all")
    group_ids = (
        sorted(
            server.services.repos.resource_group_grant_repo.group_ids(
                RESOURCE_PUBLISHED_EXPERT, row.id
            )
        )
        if visibility == "groups"
        else []
    )
    return {
        "id": row.id,
        "slug": row.slug,
        "name": row.name,
        "description": row.description,
        "created_by": row.created_by,
        "creator_username": _published_creator_username(server, row.created_by),
        "source_agent_id": row.source_agent_id,
        "icon_name": row.icon_name or None,
        "icon_url": display_published_expert_icon_url(
            expert_id=row.id,
            snapshot_dir=Path("."),
            updated_at=row.updated_at,
            fallback_icon_url=_manifest_icon_url(manifest),
            has_avatar=has_avatar,
        ),
        "color": row.color or None,
        "skill_count": published_skill_count(server.services.control_file_repo, row.id),
        "created_at": row.created_at,
        "updated_at": row.updated_at,
        "visibility": visibility,
        "group_ids": group_ids,
    }


def _require_published_expert(server: Any, expert_id: str, *, user: Any) -> Any:
    assert server.services is not None
    return require_visible_published_expert(server.services, expert_id, user)


@router.get("/experts/published", summary="List published expert templates")
async def list_published_experts(
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> list[dict[str, Any]]:
    """List templates the caller may view and install."""
    rows = [
        row
        for row in server.services.published_expert_repo.list_all()
        if published_expert_visible_to(
            server.services.repos,
            row,
            user_id=user.id,
            is_admin=bool(user.is_admin),
        )
    ]
    return [_published_summary_dict(row, server) for row in rows]


@router.get(
    "/experts/published/{expert_id}/avatar",
    summary="Fetch published expert avatar",
)
async def get_published_expert_avatar(
    expert_id: str,
    request: Request,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> Response:
    """Return the avatar bytes baked into the published snapshot, if any."""
    row = _require_published_expert(server, expert_id, user=user)
    found = read_published_avatar(server.services.control_file_repo, row.id)
    if found is None:
        raise OctopError(ErrorCode.NOT_FOUND, "avatar not uploaded")
    data, media_type = found
    etag = avatar_etag(data)
    headers = {
        "Cache-Control": "private, no-cache",
        "ETag": etag,
    }
    if_none_match = request.headers.get("if-none-match", "")
    if if_none_match == "*" or any(
        tag.strip().removeprefix("W/") == etag for tag in if_none_match.split(",")
    ):
        return Response(status_code=304, headers=headers)
    return Response(content=data, media_type=media_type, headers=headers)


@router.get("/experts/published/{expert_id}", summary="Get published expert template detail")
async def get_published_expert(
    expert_id: str,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Return published-expert metadata and a previewable snapshot file inventory."""
    row = _require_published_expert(server, expert_id, user=user)
    staging = Path(tempfile.mkdtemp(prefix="octop-published-"))
    snapshot_dir = staging / "snapshot"
    try:
        found = await asyncio.to_thread(
            materialize_snapshot,
            server.services.control_file_repo,
            row.id,
            snapshot_dir,
        )
        if not found:
            raise OctopError(
                ErrorCode.NOT_FOUND,
                f"published expert {expert_id!r} snapshot not found",
            )
        preview_paths = await asyncio.to_thread(preview_paths_from_expert_dir, snapshot_dir)
        files = await asyncio.to_thread(discover_seed_paths, snapshot_dir)
        if (snapshot_dir / MANIFEST_FILENAME).is_file():
            files.insert(0, MANIFEST_FILENAME)
        welcome_payload = await asyncio.to_thread(snapshot_welcome_payload, snapshot_dir)
        return {
            **_published_summary_dict(row, server),
            "welcome_message": welcome_payload["welcome_message"],
            "quick_prompts": welcome_payload["quick_prompts"],
            "files": files,
            "file_contents": await asyncio.to_thread(
                read_text_file_contents,
                snapshot_dir,
                preview_paths,
            ),
        }
    finally:
        await asyncio.to_thread(shutil.rmtree, staging, ignore_errors=True)


@router.post(
    "/agents/{agent_id}/publish-expert",
    status_code=201,
    summary="Publish an agent workspace as an expert template",
)
async def publish_agent_expert(
    agent_id: str,
    body: PublishExpertBody,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Snapshot an owned agent workspace into a globally installable expert template."""
    source = require_agent_owner_row(agent_id, user=user, as_user=None, server=server)
    if not user_owns_agent(source, user):
        raise OctopError(ErrorCode.FORBIDDEN, "agent not owned by user")
    assert server.app_runtime is not None
    assert server.services is not None
    workspace = server.app_runtime.agent_registry.workspace_for_agent(agent_id)
    if workspace is None:
        raise OctopError(ErrorCode.AGENT_NOT_FOUND, f"agent {agent_id!r} not found")
    welcome_zh, welcome_en = _publish_welcome_fields(body.welcome_message)
    row = await publish_owned_agent_expert(
        services=server.services,
        registry=server.app_runtime.agent_registry,
        user=user,
        source=source,
        workspace=workspace,
        name=body.name,
        description=body.description,
        slug=body.slug,
        welcome_message_zh=welcome_zh,
        welcome_message_en=welcome_en,
        quick_prompts=tuple(_quick_prompt_body_dict(p) for p in (body.quick_prompts or [])),
        visibility=body.visibility or "all",
        group_ids=body.group_ids,
    )
    return _published_summary_dict(row, server)


@router.post(
    "/experts/published/{expert_id}/refresh",
    summary="Refresh a published expert snapshot",
)
async def refresh_published_expert(
    expert_id: str,
    body: RefreshPublishedExpertBody | None = None,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Replace a published snapshot using its still-owned source agent workspace."""
    row = _require_published_expert(server, expert_id, user=user)
    if row.source_agent_id is None:
        raise OctopError(ErrorCode.NOT_FOUND, "published expert source agent not found")
    source = require_agent_owner_row(row.source_agent_id, user=user, as_user=None, server=server)
    assert server.app_runtime is not None
    assert server.services is not None
    workspace = server.app_runtime.agent_registry.workspace_for_agent(row.source_agent_id)
    if workspace is None:
        raise OctopError(ErrorCode.AGENT_NOT_FOUND, f"agent {row.source_agent_id!r} not found")
    welcome_zh: str | None = None
    welcome_en: str | None = None
    quick_prompts: tuple[dict[str, Any], ...] | None = None
    visibility: str | None = None
    group_ids: list[str] | None = None
    if body is not None:
        if body.welcome_message is not None:
            welcome_zh, welcome_en = _publish_welcome_fields(body.welcome_message)
        if body.quick_prompts is not None:
            quick_prompts = tuple(_quick_prompt_body_dict(p) for p in body.quick_prompts)
        visibility = body.visibility
        group_ids = body.group_ids
    updated = await refresh_owned_published_expert(
        services=server.services,
        registry=server.app_runtime.agent_registry,
        user=user,
        expert_id=expert_id,
        source=source,
        workspace=workspace,
        name=body.name if body is not None else None,
        description=body.description if body is not None else None,
        welcome_message_zh=welcome_zh,
        welcome_message_en=welcome_en,
        quick_prompts=quick_prompts,
        visibility=visibility,
        group_ids=group_ids,
    )
    return _published_summary_dict(updated, server)


@router.delete(
    "/experts/published/{expert_id}",
    status_code=204,
    summary="Unpublish an expert template",
)
async def unpublish_expert(
    expert_id: str,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> Response:
    """Remove a published expert's listing and snapshot without deleting installed forks."""
    assert server.services is not None
    await unpublish_owned_expert(services=server.services, user=user, expert_id=expert_id)
    return Response(status_code=204)


@router.post(
    "/experts/published/{expert_id}/install",
    status_code=201,
    summary="Install a private agent from a published expert",
)
async def install_published_expert(
    expert_id: str,
    body: InstallPublishedExpertBody,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Create a private agent and seed it from the immutable published snapshot."""
    assert server.app_runtime is not None
    assert server.services is not None
    assert_user_backend_root_dirs(
        user,
        body.backend,
        policy_repo=server.services.user_policy_repo,
    )
    kb_ids, servers = _validated_session_defaults(
        server.app_runtime.agent_registry,
        user.id,
        knowledge_base_ids=body.knowledge_base_ids,
        mcp_servers=body.mcp_servers,
    )
    patch, copies, report = _composer_apply(body, user=user, server=server)
    if body.visibility is not None:
        from octop.infra.users.groups import GroupAccess  # noqa: PLC0415

        GroupAccess(server.services.repos).validate_visibility(body.visibility, body.group_ids)
    result = await install_published_expert_agent(
        services=server.services,
        registry=server.app_runtime.agent_registry,
        user=user,
        expert_id=expert_id,
        options=PublishedExpertInstallOptions(
            name=body.name,
            description=body.description,
            providers=body.providers,
            default_model=body.default_model,
            backend=body.backend,
            workspace_dir=body.workspace_dir,
            skill_package_ids=body.skill_package_ids,
            knowledge_base_ids=kb_ids,
            mcp_servers=servers,
            color=body.color,
            agent_id=body.agent_id,
            welcome_message=body.welcome_message,
            runtime_config=persisted_agent_settings(body, exclude_unset=True),
            enable_trajectory=body.enable_trajectory,
            conversation_mode=body.conversation_mode,
            workspace_patch=patch,
            composer_copies=copies,
            composer_report=report,
            quick_prompts=_quick_prompts_from_body(body),
        ),
    )
    if body.visibility is not None:
        await apply_agent_audience(
            server,
            str(result["agent_id"]),
            visibility=body.visibility,
            group_ids=body.group_ids,
            shared=None,
        )
    result.update(report.as_api_fields())
    return result


@router.get("/experts")
async def list_experts(
    _: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> list[dict[str, Any]]:
    catalog = server.expert_catalog
    if catalog is None:
        return []
    return [_summary_dict(s) for s in catalog.list_summaries()]


def _load_expert_hub(
    q: str,
    scene: str,
    *,
    skillset: bool,
) -> tuple[list[dict[str, Any]], list[str]]:
    only_slugs = skillset_slugs() if skillset else None
    return list_market_experts(q, scene, only_slugs=only_slugs)


@router.get(
    "/experts/hub",
    response_model=ExpertHubListResponse,
    summary="List expert market cards",
)
async def list_expert_hub(
    q: str = "",
    scene: str = "",
    skillset: Annotated[
        bool,
        Query(
            description=(
                "When true, keep only cards whose slug exists as a SkillHub skillset. "
                "The skill-package market sets this so every listed card can be imported."
            ),
        ),
    ] = False,
    _: Any = Depends(current_user),
) -> dict[str, Any]:
    """List experts published on the octop.cloud market."""
    try:
        portal_items, portal_scenes = await asyncio.to_thread(
            _load_expert_hub,
            q,
            scene,
            skillset=skillset,
        )
        featured_ids = featured_expert_template_ids()
    except PortalMarketError as exc:
        logger.warning("remote expert market unavailable: %s", exc)
        network_error = local_network_error(exc)
        if network_error is not None:
            raise network_error from exc
        raise OctopError(
            ErrorCode.EXPERT_MARKET_FAILED,
            "expert market failed: upstream request failed",
            details={"reason": "upstream request failed"},
        ) from exc
    except SkillHubMarketError as exc:
        logger.warning("skillset catalog unavailable: %s", exc)
        raise _map_skillhub_error(exc) from exc
    return {
        "items": [
            _portal_hub_item(item, include_content=False, featured_ids=featured_ids)
            for item in portal_items
        ],
        "scenes": portal_scenes,
    }


@router.get(
    "/experts/hub/{slug}",
    response_model=ExpertHubItemResponse,
    summary="Get expert market detail",
)
async def get_expert_hub_item(
    slug: str,
    _: Any = Depends(current_user),
) -> dict[str, Any]:
    """Expert detail from the octop.cloud market."""
    try:
        portal_item = await asyncio.to_thread(get_market_expert, slug)
        featured_ids = featured_expert_template_ids()
    except PortalMarketError as exc:
        logger.warning("remote expert market unavailable: %s", exc)
        network_error = local_network_error(exc)
        if network_error is not None:
            raise network_error from exc
        raise OctopError(
            ErrorCode.EXPERT_MARKET_FAILED,
            "expert market failed: upstream request failed",
            details={"reason": "upstream request failed"},
        ) from exc
    if portal_item is None:
        raise OctopError(ErrorCode.NOT_FOUND, "expert not found")
    return _portal_hub_item(portal_item, include_content=True, featured_ids=featured_ids)


@router.post(
    "/experts/hub/{slug}/install",
    status_code=201,
    response_model=MarketCreateResponse,
    summary="Create an agent from an octop.cloud expert market card",
)
async def install_expert_hub_item(
    slug: str,
    body: FromExpertBody,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Create an agent from an octop.cloud market expert package."""
    assert server.app_runtime is not None
    assert_user_backend_root_dirs(
        user,
        body.backend,
        policy_repo=server.services.user_policy_repo,
    )
    package_ids = (
        server.app_runtime.agent_registry.validate_skill_package_ids(body.skill_package_ids)
        if body.skill_package_ids is not None
        else None
    )
    if package_ids:
        server.app_runtime.agent_registry.assert_backend_supports_skill_packages(body.backend)
    kb_ids, servers = _validated_session_defaults(
        server.app_runtime.agent_registry,
        user.id,
        knowledge_base_ids=body.knowledge_base_ids,
        mcp_servers=body.mcp_servers,
    )
    patch, copies, report = _composer_apply(body, user=user, server=server)
    if body.visibility is not None:
        from octop.infra.users.groups import GroupAccess  # noqa: PLC0415

        GroupAccess(server.services.repos).validate_visibility(body.visibility, body.group_ids)
    try:
        result = await create_skillhub_market_agent(
            server=server,
            user=user,
            slug=slug,
            options=SkillHubMarketAgentCreateOptions(
                name=body.name,
                description=body.description,
                providers=body.providers,
                default_model=body.default_model,
                backend=body.backend,
                workspace_dir=body.workspace_dir,
                color=body.color,
                agent_id=body.agent_id,
                welcome_message=body.welcome_message,
                skill_package_ids=package_ids,
                knowledge_base_ids=kb_ids,
                mcp_servers=servers,
                enable_trajectory=body.enable_trajectory,
                conversation_mode=body.conversation_mode,
                workspace_patch=patch,
                composer_copies=copies,
                composer_report=report,
                quick_prompts=_quick_prompts_from_body(body),
                **persisted_agent_settings(body, exclude_unset=False),
            ),
        )
    except SkillHubMarketError as exc:
        raise _map_skillhub_error(exc) from exc

    row = result.row
    if body.visibility is not None:
        await apply_agent_audience(
            server,
            row.agent_id,
            visibility=body.visibility,
            group_ids=body.group_ids,
            shared=None,
        )
        row = server.app_runtime.agent_registry.get_row(row.agent_id) or row
    return {
        "id": row.id,
        "agent_id": row.agent_id,
        "user_id": row.user_id,
        "name": row.name,
        "description": row.description,
        "default_model": row.default_model,
        "state": row.last_state or "unknown",
        "expert_id": result.expert_id,
        "icon_name": result.icon_name,
        "icon_url": getattr(row, "icon_url", None),
        "color": result.color,
        "market": {
            "source": getattr(result, "source", "portal"),
            "kind": getattr(result, "kind", "skillset"),
            "slug": result.slug,
            "welcome_enrichment": result.welcome_enrichment,
        },
        "bootstrap_pending": not server.app_runtime.agent_registry.is_bootstrapped(row.agent_id),
        **report.as_api_fields(),
    }


@router.get(
    "/experts/default-prompt-files",
    response_model=list[ComposerFileOverrideBody],
    summary="Get the default Markdown files for a new expert workspace",
)
async def get_default_prompt_files(
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> list[dict[str, str]]:
    from octop_harness.builtin.templates import iter_md_template_files  # noqa: PLC0415

    from octop.infra.agents.workspace.dir import DEFAULT_SYSTEM_FILES_PATH  # noqa: PLC0415

    locale = resolve_user_locale(user_repo=server.services.user_repo, user_id=user.id)
    files = await asyncio.to_thread(iter_md_template_files, locale)
    return [
        {
            "name": name,
            "content": content.decode("utf-8").replace(
                "{{BOOTSTRAP_MARKER}}", f"{DEFAULT_SYSTEM_FILES_PATH}/.bootstrapped"
            ),
        }
        for name, content in files
    ]


@router.get("/experts/{expert_id}")
async def get_expert(
    expert_id: str,
    _: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    catalog = server.expert_catalog
    expert = None if catalog is None else catalog.get(expert_id)
    if expert is None:
        raise OctopError(ErrorCode.NOT_FOUND, f"expert {expert_id!r} not found")
    return _expert_dict(expert, catalog, include_file_contents=True)


@router.post("/agents/from-expert/{expert_id}", status_code=201)
async def create_agent_from_expert(
    expert_id: str,
    body: FromExpertBody,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Create an agent with the expert template workspace files."""
    catalog = server.expert_catalog
    expert = None if catalog is None else catalog.get(expert_id)
    if expert is None:
        raise OctopError(ErrorCode.NOT_FOUND, f"expert {expert_id!r} not found")
    assert server.app_runtime is not None
    # 未指定名称时视为「确保该专家已就绪」：云主机面板授权后会静默调用本接口，
    # 刷新或重试必须复用已有 agent。显式传 name / agent_id 仍是新建，重名保持 409。
    if not body.agent_id and not (body.name or "").strip():
        for existing_row in server.app_runtime.agent_registry.list_agents(user.id):
            if (existing_row.template_name or "") != expert_id:
                continue
            return {
                "id": existing_row.id,
                "agent_id": existing_row.agent_id,
                "user_id": existing_row.user_id,
                "name": existing_row.name,
                "description": existing_row.description,
                "default_model": existing_row.default_model,
                "state": existing_row.last_state or "unknown",
                "expert_id": expert_id,
                "icon_name": existing_row.icon_name or expert.summary.icon_name,
                "icon_url": existing_row.icon_url,
                "color": existing_row.color or expert.summary.color,
                "bootstrap_pending": not server.app_runtime.agent_registry.is_bootstrapped(
                    existing_row.agent_id
                ),
                "reused": True,
            }

    assert_user_backend_root_dirs(
        user,
        body.backend,
        policy_repo=server.services.user_policy_repo,
    )
    package_ids = (
        server.app_runtime.agent_registry.validate_skill_package_ids(body.skill_package_ids)
        if body.skill_package_ids is not None
        else None
    )
    if package_ids:
        server.app_runtime.agent_registry.assert_backend_supports_skill_packages(body.backend)
    kb_ids, servers = _validated_session_defaults(
        server.app_runtime.agent_registry,
        user.id,
        knowledge_base_ids=body.knowledge_base_ids,
        mcp_servers=body.mcp_servers,
    )

    config_extra: dict[str, Any] = {}
    if body.providers:
        config_extra["providers"] = list(body.providers)
    if body.backend:
        config_extra["backend"] = body.backend
    from octop.infra.agents.workspace.dir import apply_explicit_workspace_dir  # noqa: PLC0415

    apply_explicit_workspace_dir(config_extra, body.workspace_dir)
    apply_enable_trajectory(config_extra, body.enable_trajectory)
    if body.conversation_mode:
        config_extra["conversation_mode"] = body.conversation_mode

    locale = resolve_user_locale(
        user_repo=server.services.user_repo,
        user_id=user.id,
    )
    spec = build_create_spec_from_expert(
        expert_id=expert_id,
        expert=expert,
        user_id=user.id,
        name=body.name,
        description=body.description,
        locale=locale,
        default_model=body.default_model,
        config_extra=config_extra or None,
        runtime_config=persisted_agent_settings(body, exclude_unset=True),
        agent_id=body.agent_id,
        color=body.color,
        welcome_message=body.welcome_message,
        skill_package_ids=package_ids,
        knowledge_base_ids=kb_ids,
        mcp_servers=servers,
    )
    patch, copies, report = _composer_apply(body, user=user, server=server)
    if body.visibility is not None:
        from octop.infra.users.groups import GroupAccess  # noqa: PLC0415

        GroupAccess(server.services.repos).validate_visibility(body.visibility, body.group_ids)
    row = await server.app_runtime.agent_registry.create(
        spec,
        defer_bootstrap=True,
        workspace_initializer=_composer_initializer(
            patch,
            copies,
            report,
            quick_prompts=_quick_prompts_from_body(body),
        ),
    )
    if body.visibility is not None:
        row = await apply_agent_audience(
            server,
            row.agent_id,
            visibility=body.visibility,
            group_ids=body.group_ids,
            shared=None,
        )
    return {
        "id": row.id,
        "agent_id": row.agent_id,
        "user_id": row.user_id,
        "name": row.name,
        "description": row.description,
        "default_model": row.default_model,
        "state": row.last_state or "unknown",
        "expert_id": expert_id,
        "icon_name": row.icon_name or expert.summary.icon_name,
        "icon_url": row.icon_url,
        "color": row.color or expert.summary.color,
        "bootstrap_pending": not server.app_runtime.agent_registry.is_bootstrapped(row.agent_id),
        **report.as_api_fields(),
    }
