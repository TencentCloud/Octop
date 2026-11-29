"""Publish / refresh / install / unpublish user expert templates."""

from __future__ import annotations

import asyncio
import json
import shutil
import tempfile
from dataclasses import dataclass
from pathlib import Path
from sqlite3 import IntegrityError as SqliteIntegrityError
from typing import Any, cast

try:
    from psycopg import IntegrityError as PsycopgIntegrityError
except ImportError:  # pragma: no cover - optional PostgreSQL driver
    PsycopgIntegrityError = None  # type: ignore[assignment,misc]

from octop.infra.agents.experts.avatar import (
    bind_workspace_avatar_icon_url,
    public_portrait_icon_url,
)
from octop.infra.agents.experts.catalog import (
    MANIFEST_FILENAME,
    apply_workspace_quick_prompts,
    parse_task_examples,
    read_workspace_manifest_task_examples,
    read_workspace_manifest_welcome,
    seed_expert_directory,
    welcome_payload_from_manifest_data,
)
from octop.infra.agents.experts.publish import (
    PublishedExpertSnapshotMeta,
    assert_can_mutate_published,
    export_agent_workspace_to_dir,
    resolve_published_expert_slug,
)
from octop.infra.agents.experts.snapshot_store import (
    delete_snapshot,
    materialize_snapshot,
    persist_snapshot_dir,
    read_snapshot_manifest,
)
from octop.infra.agents.manager import AgentCreateSpec
from octop.infra.db.repos.published_experts import PublishedExpertRow
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.history.trajectory.settings import apply_enable_trajectory
from octop.infra.users.groups import (
    RESOURCE_PUBLISHED_EXPERT,
    VISIBILITY_ALL,
    VISIBILITY_GROUPS,
    VISIBILITY_OWNER,
    GroupAccess,
)
from octop.infra.users.identity import User
from octop.infra.utils.ulid import new_ulid

_DB_INTEGRITY_ERRORS: tuple[type[BaseException], ...] = (SqliteIntegrityError,)
if PsycopgIntegrityError is not None:
    _DB_INTEGRITY_ERRORS = (SqliteIntegrityError, PsycopgIntegrityError)


@dataclass(frozen=True)
class PublishedExpertInstallOptions:
    name: str
    description: str = ""
    providers: list[str] | None = None
    default_model: str | None = None
    backend: dict[str, Any] | None = None
    workspace_dir: str | None = None
    skill_package_ids: list[str] | None = None
    knowledge_base_ids: list[str] | None = None
    mcp_servers: list[str] | None = None
    color: str | None = None
    agent_id: str | None = None
    icon_url: str | None = None
    welcome_message: str | None = None
    runtime_config: dict[str, Any] | None = None
    enable_trajectory: bool = True
    conversation_mode: str | None = None
    workspace_patch: Any = None
    composer_copies: tuple[tuple[str, Any], ...] = ()
    composer_report: Any = None
    quick_prompts: list[dict[str, Any]] | None = None


def _snapshot_dir(services: Any, expert_id: str) -> Path:
    return Path(services.paths.published_experts_dir) / expert_id


def _control_files(services: Any) -> Any:
    return getattr(services, "control_file_repo", None)


def _manifest_for(services: Any, expert_id: str) -> dict[str, Any]:
    repo = _control_files(services)
    if repo is not None:
        return read_snapshot_manifest(repo, expert_id)
    return _read_snapshot_manifest(_snapshot_dir(services, expert_id))


def _discard_snapshot(services: Any, expert_id: str) -> None:
    repo = _control_files(services)
    if repo is not None:
        delete_snapshot(repo, expert_id)
    shutil.rmtree(_snapshot_dir(services, expert_id), ignore_errors=True)


async def _write_published_snapshot(
    services: Any,
    expert_id: str,
    workspace: Any,
    metadata: PublishedExpertSnapshotMeta,
    manifest_id: str,
) -> None:
    repo = _control_files(services)
    if repo is None:
        await export_agent_workspace_to_dir(
            workspace=workspace,
            dest=_snapshot_dir(services, expert_id),
            metadata=metadata,
            manifest_id=manifest_id,
        )
        return
    staging = Path(tempfile.mkdtemp(prefix="octop-publish-"))
    try:
        dest = staging / "snapshot"
        await export_agent_workspace_to_dir(
            workspace=workspace,
            dest=dest,
            metadata=metadata,
            manifest_id=manifest_id,
        )
        await asyncio.to_thread(persist_snapshot_dir, repo, expert_id, dest)
    finally:
        await asyncio.to_thread(shutil.rmtree, staging, ignore_errors=True)


def _read_snapshot_manifest(snapshot_dir: Path) -> dict[str, Any]:
    manifest_path = snapshot_dir / MANIFEST_FILENAME
    if not manifest_path.is_file():
        return {}
    try:
        data = json.loads(manifest_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {}
    return data if isinstance(data, dict) else {}


def _localized_text(node: Any, *, lang: str) -> str:
    if isinstance(node, dict):
        return str(node.get(lang) or node.get("zh" if lang == "zh" else "en") or "")
    if isinstance(node, str):
        return node
    return ""


def _manifest_welcome(manifest: dict[str, Any]) -> tuple[str, str]:
    welcome = manifest.get("welcome_message")
    return _localized_text(welcome, lang="zh"), _localized_text(welcome, lang="en")


def _manifest_quick_prompts(manifest: dict[str, Any]) -> tuple[dict[str, Any], ...]:
    raw = manifest.get("quick_prompts")
    if not isinstance(raw, list):
        return ()
    out: list[dict[str, Any]] = []
    for item in raw:
        if isinstance(item, dict):
            out.append(item)
    return tuple(out)


async def _workspace_quick_prompts(workspace: Any) -> tuple[dict[str, Any], ...]:
    """Quick cards configured on the source agent, so publishing never drops them."""
    payload = await read_workspace_manifest_welcome(workspace)
    return _manifest_quick_prompts(payload) if payload is not None else ()


def _manifest_task_examples(manifest: dict[str, Any]) -> dict[str, list[str]] | None:
    return parse_task_examples(manifest)


async def _workspace_task_examples(workspace: Any) -> dict[str, list[str]] | None:
    """Tasks-page examples from the source workspace, so publishing never drops them."""
    return await read_workspace_manifest_task_examples(workspace)


def _agent_color(registry: Any, agent_id: str) -> str | None:
    row = registry.get_row(agent_id)
    if row is not None:
        color = str(getattr(row, "color", None) or "").strip()
        if color:
            return color
    cfg = registry.get_config(agent_id)
    color = cfg.get("color")
    return str(color).strip() if isinstance(color, str) and color.strip() else None


def _snapshot_meta(
    source: Any,
    *,
    name: str,
    description: str,
    color: str | None,
    welcome_message_zh: str = "",
    welcome_message_en: str = "",
    quick_prompts: tuple[dict[str, Any], ...] = (),
    task_examples: dict[str, list[str]] | None = None,
    icon_url: str | None = None,
) -> PublishedExpertSnapshotMeta:
    return PublishedExpertSnapshotMeta(
        name=name,
        description=description,
        icon_name=(getattr(source, "icon_name", None) or source.icon or None),
        icon_url=public_portrait_icon_url(icon_url),
        color=color,
        label_zh=name,
        label_en=name,
        welcome_message_zh=welcome_message_zh,
        welcome_message_en=welcome_message_en,
        quick_prompts=quick_prompts,
        task_examples=task_examples,
    )


def require_published_expert(
    services: Any, expert_id: str, *, user: User | None = None
) -> PublishedExpertRow:
    """Load a template. With *user*, a template they may not see reads as missing."""
    row = services.published_expert_repo.get(expert_id)
    if row is None or (user is not None and not published_expert_visible_to(services, row, user)):
        raise OctopError(ErrorCode.NOT_FOUND, f"published expert {expert_id!r} not found")
    return cast(PublishedExpertRow, row)


def _is_published_creator(row: PublishedExpertRow, user: User) -> bool:
    return str(user.id) == row.created_by


def published_expert_visible_to(services: Any, row: PublishedExpertRow, user: User) -> bool:
    """Creator and admin always pass. Others need ``shared`` plus the group layer."""
    if user.is_admin or _is_published_creator(row, user):
        return True
    if not row.shared:
        return False
    return GroupAccess(services.repos).allows(
        user_id=user.id,
        is_admin=False,
        resource_type=RESOURCE_PUBLISHED_EXPERT,
        resource_key=row.id,
        is_owner=False,
    )


def visible_published_experts(services: Any, user: User) -> list[PublishedExpertRow]:
    rows = [
        row
        for row in services.published_expert_repo.list_all()
        if row.shared or user.is_admin or _is_published_creator(row, user)
    ]
    return GroupAccess(services.repos).filter_rows(
        rows,
        user_id=user.id,
        is_admin=user.is_admin,
        resource_type=RESOURCE_PUBLISHED_EXPERT,
        key_of=lambda row: row.id,
        is_owner=lambda row: _is_published_creator(row, user),
    )


def published_expert_visibility(
    services: Any, row: PublishedExpertRow, user: User
) -> dict[str, Any]:
    """Who may use the template. Group ids are only shown to its creator and admins."""
    out = GroupAccess(services.repos).visibility(
        RESOURCE_PUBLISHED_EXPERT, row.id, shared=row.shared
    )
    if not (user.is_admin or _is_published_creator(row, user)):
        out["group_ids"] = []
    return out


def _apply_published_visibility(
    services: Any, row: PublishedExpertRow, visibility: str, group_ids: list[str] | None
) -> PublishedExpertRow:
    access = GroupAccess(services.repos)
    if row.shared != (visibility != VISIBILITY_OWNER):
        row = cast(
            PublishedExpertRow,
            services.published_expert_repo.set_shared(row.id, visibility != VISIBILITY_OWNER),
        )
    access.set_visibility(RESOURCE_PUBLISHED_EXPERT, row.id, visibility, group_ids)
    return row


def snapshot_welcome_message(snapshot_dir: Path) -> tuple[str, str]:
    return _manifest_welcome(_read_snapshot_manifest(snapshot_dir))


def snapshot_welcome_payload(snapshot_dir: Path) -> dict[str, Any]:
    """Welcome copy + quick-start cards from a published snapshot manifest."""
    return welcome_payload_from_manifest_data(_read_snapshot_manifest(snapshot_dir))


async def publish_agent_expert(
    *,
    services: Any,
    registry: Any,
    user: User,
    source: Any,
    workspace: Any,
    name: str,
    description: str = "",
    slug: str | None = None,
    welcome_message_zh: str = "",
    welcome_message_en: str = "",
    quick_prompts: tuple[dict[str, Any], ...] = (),
    task_examples: dict[str, list[str]] | None = None,
    visibility: str = VISIBILITY_ALL,
    group_ids: list[str] | None = None,
) -> PublishedExpertRow:
    """Snapshot an owned agent workspace into an installable expert template.

    *visibility* limits who can see and install it (``owner`` / ``all`` / ``groups``).
    """
    repo = services.published_expert_repo
    # Validate first so a bad group choice never leaves a template open to everyone.
    if visibility == VISIBILITY_GROUPS:
        GroupAccess(services.repos).validate_visibility(visibility, group_ids)
    existing = repo.get_by_source_agent_id(source.agent_id)
    if existing is not None:
        raise OctopError.localized(
            ErrorCode.PUBLISHED_EXPERT_ALREADY_EXISTS,
            name=existing.name,
            details={"id": existing.id, "slug": existing.slug},
        )

    resolved_slug = resolve_published_expert_slug(repo=repo, name=name, slug=slug)
    expert_id = new_ulid()
    resolved_description = description or source.description or ""
    resolved_quick_prompts = quick_prompts or await _workspace_quick_prompts(workspace)
    resolved_task_examples = (
        task_examples if task_examples is not None else await _workspace_task_examples(workspace)
    )
    color = _agent_color(registry, source.agent_id) or ""
    icon_name = getattr(source, "icon_name", None) or source.icon or ""
    source_icon_url = public_portrait_icon_url(getattr(source, "icon_url", None))
    metadata = _snapshot_meta(
        source,
        name=name,
        description=resolved_description,
        color=color or None,
        icon_url=source_icon_url,
        welcome_message_zh=welcome_message_zh,
        welcome_message_en=welcome_message_en,
        quick_prompts=resolved_quick_prompts,
        task_examples=resolved_task_examples,
    )
    try:
        await _write_published_snapshot(
            services,
            expert_id,
            workspace,
            metadata,
            resolved_slug,
        )
        row = cast(
            PublishedExpertRow,
            repo.create(
                id=expert_id,
                slug=resolved_slug,
                name=name,
                description=resolved_description,
                created_by=str(user.id),
                source_agent_id=source.agent_id,
                icon_name=icon_name,
                color=color,
                shared=visibility != VISIBILITY_OWNER,
            ),
        )
        if visibility == VISIBILITY_GROUPS:
            GroupAccess(services.repos).set_visibility(
                RESOURCE_PUBLISHED_EXPERT, row.id, visibility, group_ids
            )
        return row
    except _DB_INTEGRITY_ERRORS as exc:
        await asyncio.to_thread(_discard_snapshot, services, expert_id)
        raise OctopError.localized(
            ErrorCode.PUBLISHED_EXPERT_SLUG_TAKEN,
            slug=resolved_slug,
            details={"slug": resolved_slug},
        ) from exc
    except Exception:
        await asyncio.to_thread(_discard_snapshot, services, expert_id)
        raise


async def refresh_published_expert(
    *,
    services: Any,
    registry: Any,
    user: User,
    expert_id: str,
    source: Any,
    workspace: Any,
    name: str | None = None,
    description: str | None = None,
    welcome_message_zh: str | None = None,
    welcome_message_en: str | None = None,
    quick_prompts: tuple[dict[str, Any], ...] | None = None,
    task_examples: dict[str, list[str]] | None = None,
    visibility: str | None = None,
    group_ids: list[str] | None = None,
) -> PublishedExpertRow:
    """Replace a published snapshot using its still-owned source agent workspace.

    *visibility* ``None`` keeps who may use the template unchanged.
    """
    row = require_published_expert(services, expert_id)
    assert_can_mutate_published(row, user)
    if visibility is not None:
        GroupAccess(services.repos).validate_visibility(visibility, group_ids)
    if row.source_agent_id is None:
        raise OctopError(ErrorCode.NOT_FOUND, "published expert source agent not found")

    color = _agent_color(registry, source.agent_id) or ""
    icon_name = getattr(source, "icon_name", None) or source.icon or ""
    source_icon_url = public_portrait_icon_url(getattr(source, "icon_url", None))
    existing_manifest = await asyncio.to_thread(_manifest_for, services, row.id)
    existing_welcome_zh, existing_welcome_en = _manifest_welcome(existing_manifest)
    existing_quick_prompts = _manifest_quick_prompts(existing_manifest)
    existing_task_examples = _manifest_task_examples(existing_manifest)
    resolved_name = name if name is not None else row.name
    resolved_description = description if description is not None else row.description
    resolved_welcome_zh = (
        welcome_message_zh if welcome_message_zh is not None else existing_welcome_zh
    )
    resolved_welcome_en = (
        welcome_message_en if welcome_message_en is not None else existing_welcome_en
    )
    resolved_quick_prompts = quick_prompts
    if resolved_quick_prompts is None:
        resolved_quick_prompts = await _workspace_quick_prompts(workspace) or existing_quick_prompts
    resolved_task_examples = task_examples
    if resolved_task_examples is None:
        workspace_examples = await _workspace_task_examples(workspace)
        resolved_task_examples = (
            workspace_examples if workspace_examples is not None else existing_task_examples
        )
    await _write_published_snapshot(
        services,
        row.id,
        workspace,
        _snapshot_meta(
            source,
            name=resolved_name,
            description=resolved_description,
            color=color or None,
            welcome_message_zh=resolved_welcome_zh,
            welcome_message_en=resolved_welcome_en,
            quick_prompts=resolved_quick_prompts,
            task_examples=resolved_task_examples,
            icon_url=source_icon_url,
        ),
        row.slug,
    )
    row = cast(
        PublishedExpertRow,
        services.published_expert_repo.update_snapshot_meta(
            row.id,
            icon_name=icon_name,
            color=color,
            name=resolved_name,
            description=resolved_description,
        ),
    )
    if visibility is not None:
        row = _apply_published_visibility(services, row, visibility, group_ids)
    return row


async def unpublish_expert(*, services: Any, user: User, expert_id: str) -> None:
    """Remove a published expert's listing and snapshot without deleting installed forks."""
    row = require_published_expert(services, expert_id)
    assert_can_mutate_published(row, user)
    services.published_expert_repo.delete(row.id)
    GroupAccess(services.repos).clear(RESOURCE_PUBLISHED_EXPERT, row.id)
    await asyncio.to_thread(_discard_snapshot, services, row.id)


async def install_published_expert(
    *,
    services: Any,
    registry: Any,
    user: User,
    expert_id: str,
    options: PublishedExpertInstallOptions,
) -> dict[str, Any]:
    """Create a private agent and seed it from the immutable published snapshot.

    Composer defaults (knowledge bases / connectors) are installer-owned: the
    snapshot does not copy them from the publisher's source agent. The installer
    may pass their own lists on this request.
    """
    row = require_published_expert(services, expert_id, user=user)
    repo = _control_files(services)
    staging: Path | None = None
    if repo is not None:
        staging = Path(tempfile.mkdtemp(prefix="octop-install-"))
        snapshot_dir = staging / "snapshot"
        found = await asyncio.to_thread(materialize_snapshot, repo, row.id, snapshot_dir)
        if not found:
            await asyncio.to_thread(shutil.rmtree, staging, ignore_errors=True)
            raise OctopError(
                ErrorCode.NOT_FOUND, f"published expert {expert_id!r} snapshot not found"
            )
    else:
        snapshot_dir = _snapshot_dir(services, row.id)
        if not snapshot_dir.is_dir():
            raise OctopError(
                ErrorCode.NOT_FOUND, f"published expert {expert_id!r} snapshot not found"
            )

    try:
        package_ids = (
            registry.validate_skill_package_ids(options.skill_package_ids)
            if options.skill_package_ids is not None
            else None
        )
        if package_ids:
            registry.assert_backend_supports_skill_packages(options.backend)

        config_extra: dict[str, Any] = {}
        if options.providers:
            config_extra["providers"] = list(options.providers)
        if options.backend:
            config_extra["backend"] = options.backend
        from octop.infra.agents.workspace.dir import apply_explicit_workspace_dir  # noqa: PLC0415

        apply_explicit_workspace_dir(config_extra, options.workspace_dir)
        apply_enable_trajectory(config_extra, options.enable_trajectory)
        if options.conversation_mode:
            config_extra["conversation_mode"] = options.conversation_mode

        async def seed_snapshot(created_row: Any, workspace: Any) -> None:
            await seed_expert_directory(expert_dir=snapshot_dir, workspace=workspace)
            await bind_workspace_avatar_icon_url(registry, created_row.agent_id, workspace)
            patch = options.workspace_patch
            if patch is not None or options.composer_copies:
                from octop.infra.agents.experts.composer_files import (
                    ComposerWorkspacePatch,
                    apply_composer_workspace_patch,
                )

                await apply_composer_workspace_patch(
                    workspace,
                    patch if patch is not None else ComposerWorkspacePatch(),
                    copies=options.composer_copies,
                    report=options.composer_report,
                )
            if options.quick_prompts is not None:
                await apply_workspace_quick_prompts(workspace, options.quick_prompts)

        created = await registry.create(
            AgentCreateSpec(
                name=options.name,
                agent_id=options.agent_id,
                user_id=user.id,
                description=options.description or row.description,
                default_model=options.default_model,
                runtime_config=options.runtime_config or {},
                config=config_extra,
                template_name=None,
                icon_name=row.icon_name or None,
                icon_url=options.icon_url,
                color=options.color or row.color or None,
                skill_package_ids=package_ids,
                knowledge_base_ids=options.knowledge_base_ids,
                mcp_servers=options.mcp_servers,
                published_expert_id=row.id,
                welcome_message=options.welcome_message,
            ),
            defer_bootstrap=True,
            workspace_initializer=seed_snapshot,
        )
        return {
            "id": created.id,
            "agent_id": created.agent_id,
            "user_id": created.user_id,
            "name": created.name,
            "description": created.description,
            "default_model": created.default_model,
            "state": created.last_state or "unknown",
            "published_expert_id": row.id,
            "bootstrap_pending": not registry.is_bootstrapped(created.agent_id),
        }
    finally:
        if staging is not None:
            await asyncio.to_thread(shutil.rmtree, staging, ignore_errors=True)
