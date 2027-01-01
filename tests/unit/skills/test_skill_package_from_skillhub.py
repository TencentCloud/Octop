"""Tests for materializing SkillHub skillsets as global packages."""

from __future__ import annotations

from pathlib import Path

import pytest

from octop.infra.agents.experts.skillhub_market import SkillHubSkillset
from octop.infra.db.migrate import run_migrations
from octop.infra.db.pool import SqlitePool
from octop.infra.db.repos.skill_packages import SkillPackageRepo
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.skills.skill_package_from_skillhub import create_package_from_skillhub
from octop.infra.skills.skill_package_store import SkillPackageStore
from octop.infra.skills.skillhub_market import SkillHubSkillNotFound


@pytest.fixture
def store(tmp_path: Path) -> SkillPackageStore:
    db = SqlitePool(tmp_path / "octop.db")
    run_migrations(db)
    return SkillPackageStore(
        repo=SkillPackageRepo(db),
        root=tmp_path / "skill-packages",
    )


def _item(*, skill_slugs: tuple[str, ...] = ("alpha",)) -> SkillHubSkillset:
    return SkillHubSkillset(
        slug="demo-skillset",
        display_name="Demo package",
        summary="A package from SkillHub.",
        scene="tech",
        icon_url="https://cdn.skillhub.cn/icons/demo.png",
        skill_slugs=skill_slugs,
    )


def test_duplicate_name_raises_package_name_taken(store: SkillPackageStore) -> None:
    store.create(name="Demo package", description="", created_by="1")

    with pytest.raises(OctopError) as exc_info:
        create_package_from_skillhub(
            store,
            slug="demo-skillset",
            created_by="1",
            fetch_skillset_fn=lambda _slug: _item(),
            download_skill_files_fn=lambda _slug: [("SKILL.md", b"---\nname: alpha\n---\n")],
        )

    assert exc_info.value.code is ErrorCode.SKILL_PACKAGE_NAME_TAKEN
    assert exc_info.value.status == 409


def test_create_maps_integrity_error_when_name_races(
    store: SkillPackageStore,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    store.create(name="Demo package", description="", created_by="1")
    monkeypatch.setattr(store.repo, "get_by_name", lambda _name: None)

    with pytest.raises(OctopError) as exc_info:
        create_package_from_skillhub(
            store,
            slug="demo-skillset",
            created_by="1",
            fetch_skillset_fn=lambda _slug: _item(),
            download_skill_files_fn=lambda _slug: [("SKILL.md", b"---\nname: alpha\n---\n")],
        )

    assert exc_info.value.code is ErrorCode.SKILL_PACKAGE_NAME_TAKEN
    assert len(store.repo.list_all()) == 1


def test_writes_skills_and_default_icons(store: SkillPackageStore) -> None:
    result = create_package_from_skillhub(
        store,
        slug="demo-skillset",
        created_by="1",
        fetch_skillset_fn=lambda _slug: _item(),
        download_skill_files_fn=lambda _slug: [("SKILL.md", b"---\nname: alpha\n---\n")],
    )

    assert result.row.icon_name == "cpu"
    assert result.row.icon_url == "https://cdn.skillhub.cn/icons/demo.png"
    assert result.row.skill_count == 1
    assert [skill["slug"] for skill in store.list_skill_summaries(result.row.id)] == ["alpha"]


def test_returns_refreshed_skill_count_for_multiple_skills(store: SkillPackageStore) -> None:
    result = create_package_from_skillhub(
        store,
        slug="demo-skillset",
        created_by="1",
        fetch_skillset_fn=lambda _slug: _item(skill_slugs=("alpha", "beta")),
        download_skill_files_fn=lambda skill_slug: [
            ("SKILL.md", f"---\nname: {skill_slug}\n---\n".encode())
        ],
    )

    assert result.row.skill_count == 2


def test_skips_unpublished_skill_and_keeps_the_rest(store: SkillPackageStore) -> None:
    def download(skill_slug: str) -> list[tuple[str, bytes]]:
        if skill_slug == "content-writer":
            raise SkillHubSkillNotFound("SkillHub skill package not found: HTTP 404")
        return [("SKILL.md", f"---\nname: {skill_slug}\n---\n".encode())]

    result = create_package_from_skillhub(
        store,
        slug="demo-skillset",
        created_by="1",
        fetch_skillset_fn=lambda _slug: _item(skill_slugs=("alpha", "content-writer")),
        download_skill_files_fn=download,
    )

    assert result.skipped_slugs == ("content-writer",)
    assert result.row.skill_count == 1
    assert [skill["slug"] for skill in store.list_skill_summaries(result.row.id)] == ["alpha"]


def test_all_missing_skills_fail_without_creating_a_package(store: SkillPackageStore) -> None:
    def download(_skill_slug: str) -> list[tuple[str, bytes]]:
        raise SkillHubSkillNotFound("SkillHub skill package not found: HTTP 404")

    with pytest.raises(SkillHubSkillNotFound):
        create_package_from_skillhub(
            store,
            slug="demo-skillset",
            created_by="1",
            fetch_skillset_fn=lambda _slug: _item(skill_slugs=("content-writer",)),
            download_skill_files_fn=download,
        )

    assert store.repo.list_all() == []


def test_write_failure_deletes_new_package(
    store: SkillPackageStore, monkeypatch: pytest.MonkeyPatch
) -> None:
    calls = 0
    original_write_skill = store.write_skill

    def fail_on_second_write(
        package_id: str,
        skill_slug: str,
        files: list[tuple[str, bytes]],
    ) -> None:
        nonlocal calls
        calls += 1
        if calls == 2:
            raise RuntimeError("disk write failed")
        original_write_skill(package_id, skill_slug, files)

    monkeypatch.setattr(store, "write_skill", fail_on_second_write)

    with pytest.raises(RuntimeError, match="disk write failed"):
        create_package_from_skillhub(
            store,
            slug="demo-skillset",
            created_by="1",
            fetch_skillset_fn=lambda _slug: _item(skill_slugs=("alpha", "beta")),
            download_skill_files_fn=lambda skill_slug: [
                ("SKILL.md", f"---\nname: {skill_slug}\n---\n".encode())
            ],
        )

    assert store.repo.list_all() == []
    assert list(store.root.iterdir()) == []


def test_falls_back_to_portal_expert_when_skillhub_not_found(store: SkillPackageStore) -> None:
    from octop.infra.agents.experts.skillhub_market import (
        SkillHubMarketError,
        SkillHubMarketErrorKind,
    )

    def missing_on_skillhub(_slug: str) -> object:
        raise SkillHubMarketError("skillset not found", kind=SkillHubMarketErrorKind.NOT_FOUND)

    portal_meta = {
        "slug": "clinical-learning-subscription",
        "label": {"zh": "基层医生学习小助手", "en": "Clinical Learning Assistant"},
        "description": {"zh": "面向基层医生的学习助手"},
        "scene": "healthcare",
        "icon_url": "https://octop.cloud/assets/clinical.png",
    }
    portal_skills = [
        ("alpha", [("SKILL.md", b"---\nname: alpha\n---\n")]),
        (
            "beta",
            [
                ("SKILL.md", b"---\nname: beta\n---\n"),
                ("scripts/run.py", b"print('ok')\n"),
            ],
        ),
    ]

    result = create_package_from_skillhub(
        store,
        slug="clinical-learning-subscription",
        created_by="1",
        fetch_skillset_fn=missing_on_skillhub,  # type: ignore[arg-type]
        install_portal_expert_fn=lambda _slug: (portal_meta, portal_skills),
    )

    assert result.row.name == "基层医生学习小助手"
    assert result.row.description == "面向基层医生的学习助手"
    assert result.row.skill_count == 2
    assert result.skipped_slugs == ()
    assert [s["slug"] for s in store.list_skill_summaries(result.row.id)] == ["alpha", "beta"]
    assert (
        store.package_skills_dir(result.row.id) / "beta" / "scripts" / "run.py"
    ).read_bytes() == b"print('ok')\n"


def test_reraises_not_found_when_portal_also_missing(store: SkillPackageStore) -> None:
    from octop.infra.agents.experts.skillhub_market import (
        SkillHubMarketError,
        SkillHubMarketErrorKind,
    )

    def missing_on_skillhub(_slug: str) -> object:
        raise SkillHubMarketError("skillset not found", kind=SkillHubMarketErrorKind.NOT_FOUND)

    with pytest.raises(SkillHubMarketError) as exc_info:
        create_package_from_skillhub(
            store,
            slug="no-such-slug",
            created_by="1",
            fetch_skillset_fn=missing_on_skillhub,  # type: ignore[arg-type]
            install_portal_expert_fn=lambda _slug: None,
        )

    assert exc_info.value.kind is SkillHubMarketErrorKind.NOT_FOUND


def test_does_not_fallback_to_portal_on_timeout(store: SkillPackageStore) -> None:
    from octop.infra.agents.experts.skillhub_market import (
        SkillHubMarketError,
        SkillHubMarketErrorKind,
    )

    called = False

    def timeout_on_skillhub(_slug: str) -> object:
        raise SkillHubMarketError("timed out", kind=SkillHubMarketErrorKind.UPSTREAM_TIMEOUT)

    def portal(_slug: str) -> None:
        nonlocal called
        called = True
        return None

    with pytest.raises(SkillHubMarketError) as exc_info:
        create_package_from_skillhub(
            store,
            slug="demo",
            created_by="1",
            fetch_skillset_fn=timeout_on_skillhub,  # type: ignore[arg-type]
            install_portal_expert_fn=portal,
        )

    assert exc_info.value.kind is SkillHubMarketErrorKind.UPSTREAM_TIMEOUT
    assert called is False


def test_portal_expert_with_no_skills_raises_not_found(store: SkillPackageStore) -> None:
    from octop.infra.agents.experts.skillhub_market import (
        SkillHubMarketError,
        SkillHubMarketErrorKind,
    )

    def missing_on_skillhub(_slug: str) -> object:
        raise SkillHubMarketError("skillset not found", kind=SkillHubMarketErrorKind.NOT_FOUND)

    with pytest.raises(SkillHubSkillNotFound, match="no skills"):
        create_package_from_skillhub(
            store,
            slug="empty-expert",
            created_by="1",
            fetch_skillset_fn=missing_on_skillhub,  # type: ignore[arg-type]
            install_portal_expert_fn=lambda _slug: ({"slug": "empty-expert"}, []),
        )
