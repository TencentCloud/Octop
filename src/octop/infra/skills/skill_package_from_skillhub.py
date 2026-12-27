"""Materialize a SkillHub skillset or portal expert into a global skill package."""

from __future__ import annotations

import logging
import tempfile
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from octop.infra.agents.experts.skillhub_market import (
    SkillHubMarketError,
    SkillHubMarketErrorKind,
    SkillHubSkillset,
    _scene_icon_name,
    fetch_skillset,
    skill_slugs_for_skillset,
)
from octop.infra.db.repos.skill_packages import SkillPackageRow
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.market import get_market_expert, install_portal_expert
from octop.infra.market.http import is_market_archive_url
from octop.infra.market.normalize import pick_localized
from octop.infra.skills.install import valid_skillhub_icon_url
from octop.infra.skills.skill_package_store import (
    SkillPackageStore,
    is_skill_package_name_conflict,
    raise_skill_package_name_taken,
)
from octop.infra.skills.skillhub_market import (
    SkillHubSkillNotFound,
    download_skillhub_package_files,
)

logger = logging.getLogger(__name__)

SkillFiles = list[tuple[str, bytes]]
FetchSkillset = Callable[[str], SkillHubSkillset]
DownloadSkillFiles = Callable[[str], SkillFiles]
PortalExpertPackage = tuple[dict[str, Any], list[tuple[str, SkillFiles]]]
InstallPortalExpert = Callable[[str], PortalExpertPackage | None]


@dataclass(frozen=True)
class CreatePackageFromSkillHubResult:
    row: SkillPackageRow
    skipped_slugs: tuple[str, ...] = ()


def _load_portal_expert_package(slug: str) -> PortalExpertPackage | None:
    """Download a portal expert package into a temp dir and collect its skills."""
    meta = get_market_expert(slug)
    if meta is None:
        return None
    with tempfile.TemporaryDirectory() as tmp:
        installed = install_portal_expert(slug, Path(tmp))
        if installed is None:
            return None
        skills_root = Path(tmp) / installed.expert_id / "skills"
        if not skills_root.is_dir():
            return meta, []
        skill_files: list[tuple[str, SkillFiles]] = []
        for skill_dir in sorted(skills_root.iterdir(), key=lambda p: p.name):
            if not skill_dir.is_dir() or not (skill_dir / "SKILL.md").is_file():
                continue
            files: SkillFiles = [
                (path.relative_to(skill_dir).as_posix(), path.read_bytes())
                for path in sorted(skill_dir.rglob("*"), key=lambda p: p.as_posix())
                if path.is_file()
            ]
            skill_files.append((skill_dir.name, files))
        return meta, skill_files


def _persist_package(
    store: SkillPackageStore,
    *,
    package_name: str,
    package_description: str,
    created_by: str,
    package_icon_name: str,
    package_icon_url: str,
    shared: bool,
    skill_files: list[tuple[str, SkillFiles]],
    skipped_slugs: tuple[str, ...] = (),
) -> CreatePackageFromSkillHubResult:
    if store.repo.get_by_name(package_name) is not None:
        raise_skill_package_name_taken(package_name)
    try:
        row = store.create(
            name=package_name,
            description=package_description,
            created_by=created_by,
            icon_name=package_icon_name,
            icon_url=package_icon_url,
            shared=shared,
        )
    except Exception as exc:
        if is_skill_package_name_conflict(exc):
            raise_skill_package_name_taken(package_name)
        raise
    try:
        for skill_slug, files in skill_files:
            store.write_skill(row.id, skill_slug, files)
    except Exception:
        store.delete_package(row.id)
        raise
    refreshed = store.repo.get(row.id)
    if refreshed is None:
        raise RuntimeError(f"skill package {row.id} missing after create")
    return CreatePackageFromSkillHubResult(
        row=refreshed,
        skipped_slugs=skipped_slugs,
    )


def create_package_from_skillhub(
    store: SkillPackageStore,
    *,
    slug: str,
    created_by: str,
    name: str | None = None,
    description: str | None = None,
    icon_name: str | None = None,
    icon_url: str | None = None,
    shared: bool = False,
    fetch_skillset_fn: FetchSkillset = fetch_skillset,
    download_skill_files_fn: DownloadSkillFiles = download_skillhub_package_files,
    install_portal_expert_fn: InstallPortalExpert = _load_portal_expert_package,
) -> CreatePackageFromSkillHubResult:
    """Create a global package from a SkillHub skillset or portal expert."""
    try:
        item = fetch_skillset_fn(slug)
    except SkillHubMarketError as exc:
        if exc.kind is not SkillHubMarketErrorKind.NOT_FOUND:
            raise
        portal = install_portal_expert_fn(slug)
        if portal is None:
            raise
        meta, portal_skills = portal
        if not portal_skills:
            raise SkillHubSkillNotFound(f"Portal expert {slug!r} has no skills") from None
        raw_name = pick_localized(meta.get("label"), "zh") or str(
            meta.get("display_name") or meta.get("slug") or slug
        )
        raw_desc = pick_localized(meta.get("description"), "zh") or str(meta.get("summary") or "")
        raw_scene = str(meta.get("scene") or "")
        raw_icon = str(meta.get("icon_url") or "")
        package_name = (name if name is not None else raw_name).strip()
        package_description = (description if description is not None else raw_desc).strip()
        package_icon_name = (
            icon_name if icon_name is not None else _scene_icon_name(raw_scene)
        ).strip()
        candidate_icon_url = (icon_url if icon_url is not None else raw_icon).strip()
        if icon_url is not None:
            if candidate_icon_url and not (
                valid_skillhub_icon_url(candidate_icon_url)
                or is_market_archive_url(candidate_icon_url)
            ):
                raise OctopError(ErrorCode.SLASH_BAD_ARGS, "invalid SkillHub icon URL") from None
            package_icon_url = candidate_icon_url
        else:
            package_icon_url = (
                candidate_icon_url
                if candidate_icon_url
                and (
                    valid_skillhub_icon_url(candidate_icon_url)
                    or is_market_archive_url(candidate_icon_url)
                )
                else ""
            )
        return _persist_package(
            store,
            package_name=package_name,
            package_description=package_description,
            created_by=created_by,
            package_icon_name=package_icon_name,
            package_icon_url=package_icon_url,
            shared=shared,
            skill_files=portal_skills,
        )

    package_name = (name if name is not None else item.display_name).strip()
    package_description = (description if description is not None else item.summary).strip()
    package_icon_name = (
        icon_name if icon_name is not None else _scene_icon_name(item.scene)
    ).strip()
    package_icon_url = (icon_url if icon_url is not None else item.icon_url).strip()

    if package_icon_url and not valid_skillhub_icon_url(package_icon_url):
        raise OctopError(ErrorCode.SLASH_BAD_ARGS, "invalid SkillHub icon URL")
    if store.repo.get_by_name(package_name) is not None:
        raise_skill_package_name_taken(package_name)

    skill_slugs = skill_slugs_for_skillset(item)
    skill_files, skipped_slugs = _download_skillset_skills(
        slug,
        skill_slugs,
        download_skill_files_fn,
    )
    return _persist_package(
        store,
        package_name=package_name,
        package_description=package_description,
        created_by=created_by,
        package_icon_name=package_icon_name,
        package_icon_url=package_icon_url,
        shared=shared,
        skill_files=skill_files,
        skipped_slugs=tuple(skipped_slugs),
    )


def _download_skillset_skills(
    skillset_slug: str,
    skill_slugs: list[str],
    download_skill_files_fn: DownloadSkillFiles,
) -> tuple[list[tuple[str, SkillFiles]], list[str]]:
    """Download each skill. A missing package (HTTP 404) is skipped.

    SkillHub skillsets can list a slug whose metadata still exists while the
    zip object is gone. Failing the whole import on that one 404 blocks every
    other skill in the set.
    """
    downloaded: list[tuple[str, SkillFiles]] = []
    skipped: list[str] = []
    missing: SkillHubSkillNotFound | None = None
    for skill_slug in skill_slugs:
        try:
            downloaded.append((skill_slug, download_skill_files_fn(skill_slug)))
        except SkillHubSkillNotFound as exc:
            logger.warning(
                "skipping unpublished SkillHub skill %s from skillset %s: %s",
                skill_slug,
                skillset_slug,
                exc,
            )
            skipped.append(skill_slug)
            missing = exc
    if not downloaded:
        if missing is not None:
            raise missing
        raise SkillHubSkillNotFound(
            f"SkillHub skillset {skillset_slug!r} has no downloadable skills"
        )
    return downloaded, skipped
