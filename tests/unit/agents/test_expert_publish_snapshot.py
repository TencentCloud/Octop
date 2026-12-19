"""Tests for exported published-expert snapshots."""

from __future__ import annotations

import json
from pathlib import Path
from types import SimpleNamespace

import pytest
from deepagents.backends.local_shell import LocalShellBackend
from octop_harness.backends.workspace import BackendWorkspace

from octop.infra.agents.builtin_skills import OCTOP_BUILTIN_SKILLS_ROOT
from octop.infra.agents.experts.catalog import (
    MANIFEST_FILENAME,
    WORKSPACE_MANIFEST_PATH,
    seed_expert_directory,
)
from octop.infra.agents.experts.publish import (
    PublishedExpertSnapshotMeta,
    assert_can_mutate_published,
    export_agent_workspace_to_dir,
    resolve_published_expert_slug,
)
from octop.infra.db.repos.published_experts import PublishedExpertRow
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.users.identity import Role, User
from octop.infra.utils.paths import PathLayout


def _workspace(root: Path) -> BackendWorkspace:
    return BackendWorkspace(LocalShellBackend(root_dir=str(root), virtual_mode=False), root)


def test_published_experts_dir_is_under_instance_root(tmp_path: Path) -> None:
    assert PathLayout(tmp_path).published_experts_dir == tmp_path / "published_experts"


def test_only_creator_or_admin_can_mutate_published_expert() -> None:
    row = PublishedExpertRow(
        id="01",
        pk=1,
        slug="researcher",
        name="Researcher",
        description="",
        created_by="7",
        source_agent_id=None,
        icon_name="",
        color="",
        created_at=0,
        updated_at=0,
    )
    owner = User(id=7, username="owner", role=Role.USER, display_name=None)
    admin = User(id=8, username="admin", role=Role.ADMIN, display_name=None)
    other = User(id=9, username="other", role=Role.USER, display_name=None)

    assert_can_mutate_published(row, owner)
    assert_can_mutate_published(row, admin)
    with pytest.raises(OctopError) as exc:
        assert_can_mutate_published(row, other)
    assert exc.value.code is ErrorCode.FORBIDDEN


def test_resolve_published_expert_slug_retries_derived_name_and_rejects_taken_explicit_slug() -> (
    None
):
    class Repo:
        def __init__(self) -> None:
            self.slugs = {"source-expert", "chosen-slug"}

        def get_by_slug(self, slug: str) -> object | None:
            return object() if slug in self.slugs else None

    repo = Repo()

    assert resolve_published_expert_slug(repo=repo, name="Source Expert") == "source-expert-2"
    with pytest.raises(OctopError) as exc:
        resolve_published_expert_slug(repo=repo, name="Other", slug="chosen-slug")
    assert exc.value.code is ErrorCode.PUBLISHED_EXPERT_SLUG_TAKEN


@pytest.mark.asyncio
async def test_export_snapshot_writes_manifest_and_seed_files(tmp_path: Path) -> None:
    source_dir = tmp_path / "source"
    source_dir.mkdir()
    source = _workspace(source_dir)
    manifest = {
        "id": "source-agent",
        "label": {"zh": "来源专家", "en": "Source expert"},
        "description": {"zh": "说明", "en": "Description"},
        "quick_prompts": [{"title": {"zh": "开始", "en": "Start"}}],
    }
    await source.aupload_many(
        [
            (WORKSPACE_MANIFEST_PATH, json.dumps(manifest, ensure_ascii=False).encode()),
            ("SOUL.md", b"# Source soul"),
            ("MEMORY.md", b"# Shared memory"),
            ("skills/research/SKILL.md", b"# Research"),
            (".env", b"API_KEY=secret"),
            ("inbound/note.txt", b"user upload"),
            ("daily/2026-01-01.md", b"journal"),
            ("uploads/tmp.bin", b"binary"),
            (".octop/avatar.png", b"\x89PNG\r\n\x1a\n" + b"\x00" * 8),
        ]
    )

    destination = tmp_path / "published"
    exported = await export_agent_workspace_to_dir(workspace=source, dest=destination)

    assert set(exported) == {
        MANIFEST_FILENAME,
        "SOUL.md",
        "skills/research/SKILL.md",
        ".octop/avatar.png",
    }
    assert json.loads((destination / MANIFEST_FILENAME).read_text(encoding="utf-8")) == manifest
    assert (destination / "SOUL.md").read_text(encoding="utf-8") == "# Source soul"
    assert not (destination / "MEMORY.md").exists()
    assert (destination / "skills" / "research" / "SKILL.md").read_text(
        encoding="utf-8"
    ) == "# Research"
    assert not (destination / ".env").exists()
    assert not (destination / "inbound").exists()
    assert not (destination / "daily").exists()
    assert not (destination / "uploads").exists()

    installed_dir = tmp_path / "installed"
    installed_dir.mkdir()
    copied = await seed_expert_directory(
        expert_dir=destination,
        workspace=_workspace(installed_dir),
    )

    assert copied == 4
    assert (installed_dir / ".octop" / "manifest.json").read_text(encoding="utf-8") == json.dumps(
        manifest,
        ensure_ascii=False,
    )
    assert (installed_dir / "skills" / "research" / "SKILL.md").read_bytes() == b"# Research"
    assert (installed_dir / ".octop" / "avatar.png").read_bytes().startswith(b"\x89PNG")
    assert not (installed_dir / "MEMORY.md").exists()


@pytest.mark.asyncio
async def test_export_snapshot_rejects_invalid_manifest(tmp_path: Path) -> None:
    source_dir = tmp_path / "source"
    source_dir.mkdir()
    source = _workspace(source_dir)
    await source.aupload_many([(WORKSPACE_MANIFEST_PATH, b"not json")])

    with pytest.raises(ValueError, match="valid JSON object"):
        await export_agent_workspace_to_dir(workspace=source, dest=tmp_path / "published")


@pytest.mark.asyncio
async def test_export_snapshot_keeps_existing_directory_when_export_fails(
    tmp_path: Path,
) -> None:
    class FailingWorkspace:
        async def adownload_bytes(self, path: str) -> bytes:
            if path in {MANIFEST_FILENAME, WORKSPACE_MANIFEST_PATH}:
                return b"{}"
            raise RuntimeError("workspace download failed")

        async def aglob(self, _pattern: str) -> SimpleNamespace:
            return SimpleNamespace(matches=[{"path": "SOUL.md", "is_dir": False}])

    destination = tmp_path / "published"
    destination.mkdir()
    (destination / "existing.txt").write_text("keep me", encoding="utf-8")

    with pytest.raises(RuntimeError, match="workspace download failed"):
        await export_agent_workspace_to_dir(
            workspace=FailingWorkspace(),  # type: ignore[arg-type]
            dest=destination,
        )

    assert [path.name for path in destination.iterdir()] == ["existing.txt"]
    assert (destination / "existing.txt").read_text(encoding="utf-8") == "keep me"


@pytest.mark.asyncio
async def test_export_snapshot_excludes_runtime_workspace_dirs(tmp_path: Path) -> None:
    source_dir = tmp_path / "source"
    source_dir.mkdir()
    source = _workspace(source_dir)
    manifest = {
        "id": "source-agent",
        "label": {"zh": "来源专家", "en": "Source expert"},
        "description": {"zh": "说明", "en": "Description"},
    }
    await source.aupload_many(
        [
            (MANIFEST_FILENAME, json.dumps(manifest, ensure_ascii=False).encode()),
            ("SOUL.md", b"# Source soul"),
            (f"{OCTOP_BUILTIN_SKILLS_ROOT}/skill-manager/SKILL.md", b"# Builtin"),
            ("logs/agent.log", b"runtime log line"),
        ]
    )

    destination = tmp_path / "published"
    exported = await export_agent_workspace_to_dir(
        workspace=source,
        dest=destination,
        metadata=PublishedExpertSnapshotMeta(
            name="Published Expert",
            description="Published description",
            icon_name=None,
            color=None,
            label_zh="发布专家",
            label_en="Published Expert",
            welcome_message_zh="",
            welcome_message_en="",
        ),
        manifest_id="published-expert",
    )

    assert set(exported) == {MANIFEST_FILENAME, "SOUL.md"}
    assert not (destination / OCTOP_BUILTIN_SKILLS_ROOT).exists()
    assert not (destination / "logs").exists()
    merged = json.loads((destination / MANIFEST_FILENAME).read_text(encoding="utf-8"))
    assert merged["id"] == "published-expert"
    assert merged["label"] == {"zh": "发布专家", "en": "Published Expert"}
    assert merged["description"] == {
        "zh": "Published description",
        "en": "Published description",
    }


@pytest.mark.asyncio
async def test_export_snapshot_excludes_memory_sqlite_files(tmp_path: Path) -> None:
    source_dir = tmp_path / "source"
    source_dir.mkdir()
    source = _workspace(source_dir)
    await source.aupload_many(
        [
            ("SOUL.md", b"# Source soul"),
            ("memory.sqlite", b"sqlite"),
            ("memory.sqlite-wal", b"wal"),
            ("memory.sqlite-shm", b"shm"),
        ]
    )

    destination = tmp_path / "published"
    exported = await export_agent_workspace_to_dir(
        workspace=source,
        dest=destination,
        metadata=PublishedExpertSnapshotMeta(
            name="Expert",
            description="desc",
            icon_name=None,
            color=None,
            label_zh="专家",
            label_en="Expert",
            welcome_message_zh="欢迎",
            welcome_message_en="Welcome",
        ),
        manifest_id="expert",
    )

    assert set(exported) == {MANIFEST_FILENAME, "SOUL.md"}
    assert not (destination / "memory.sqlite").exists()


@pytest.mark.asyncio
async def test_export_snapshot_builds_manifest_from_publish_metadata_only(
    tmp_path: Path,
) -> None:
    source_dir = tmp_path / "source"
    source_dir.mkdir()
    source = _workspace(source_dir)
    manifest = {
        "id": "general-assistant",
        "label": {"zh": "旧名称", "en": "Old name"},
        "description": {"zh": "旧说明", "en": "Old description"},
        "welcome_message": {"zh": "欢迎回来", "en": "Welcome back"},
        "quick_prompts": [{"title": {"zh": "开始", "en": "Start"}}],
        "task_examples": {"zh": ["工作区示例"], "en": ["Workspace example"]},
        "icon_name": "zap",
        "color": "#111111",
        "skillhub": {"manifest_generated": {"by": "test"}},
    }
    await source.aupload_many(
        [
            (MANIFEST_FILENAME, json.dumps(manifest, ensure_ascii=False).encode()),
            ("SOUL.md", b"# Source soul"),
        ]
    )

    destination = tmp_path / "published-expert"
    await export_agent_workspace_to_dir(
        workspace=source,
        dest=destination,
        metadata=PublishedExpertSnapshotMeta(
            name="Research Expert",
            description="Helps with research",
            icon_name="search",
            color="#123456",
            label_zh="研究专家",
            label_en="Research Expert",
            welcome_message_zh="开始研究吧",
            welcome_message_en="Start researching",
        ),
        manifest_id="research-expert",
    )

    merged = json.loads((destination / MANIFEST_FILENAME).read_text(encoding="utf-8"))
    assert merged["id"] == "research-expert"
    assert merged["label"] == {"zh": "研究专家", "en": "Research Expert"}
    assert merged["description"] == {
        "zh": "Helps with research",
        "en": "Helps with research",
    }
    assert merged["welcome_message"] == {
        "zh": "开始研究吧",
        "en": "Start researching",
    }
    assert "quick_prompts" not in merged
    assert "task_examples" not in merged
    assert "skillhub" not in merged
    assert merged["icon_name"] == "search"
    assert merged["color"] == "#123456"
    assert merged["prompt_files"] == ["SOUL.md"]


@pytest.mark.asyncio
async def test_export_snapshot_writes_task_examples_from_metadata(tmp_path: Path) -> None:
    source_dir = tmp_path / "source"
    source_dir.mkdir()
    source = _workspace(source_dir)
    await source.aupload_many(
        [
            (MANIFEST_FILENAME, json.dumps({"id": "source"}).encode()),
            ("SOUL.md", b"# Source soul"),
        ]
    )

    destination = tmp_path / "published-expert"
    await export_agent_workspace_to_dir(
        workspace=source,
        dest=destination,
        metadata=PublishedExpertSnapshotMeta(
            name="Research Expert",
            description="Helps with research",
            icon_name=None,
            color=None,
            label_zh="研究专家",
            label_en="Research Expert",
            welcome_message_zh="",
            welcome_message_en="",
            task_examples={"zh": ["每天巡检"], "en": ["Daily patrol"]},
        ),
        manifest_id="research-expert",
    )

    merged = json.loads((destination / MANIFEST_FILENAME).read_text(encoding="utf-8"))
    assert merged["task_examples"] == {"zh": ["每天巡检"], "en": ["Daily patrol"]}


@pytest.mark.asyncio
async def test_export_snapshot_includes_subagent_definitions(tmp_path: Path) -> None:
    source_dir = tmp_path / "source"
    source_dir.mkdir()
    source = _workspace(source_dir)
    await source.aupload_many(
        [
            ("SOUL.md", b"# Soul"),
            ("references/extra.json", b"{}"),
            ("agents/reviewer.md", b"# Reviewer"),
            ("skills/demo/SKILL.md", b"# Skill"),
        ]
    )

    destination = tmp_path / "published"
    exported = await export_agent_workspace_to_dir(
        workspace=source,
        dest=destination,
        metadata=PublishedExpertSnapshotMeta(
            name="Expert",
            description="desc",
            icon_name=None,
            color=None,
            label_zh="专家",
            label_en="Expert",
            welcome_message_zh="",
            welcome_message_en="",
        ),
        manifest_id="expert",
    )

    assert set(exported) == {
        MANIFEST_FILENAME,
        "SOUL.md",
        "agents/reviewer.md",
        "skills/demo/SKILL.md",
    }
    assert not (destination / "references").exists()


@pytest.mark.asyncio
async def test_export_snapshot_builds_manifest_from_publish_metadata(tmp_path: Path) -> None:
    source_dir = tmp_path / "source"
    source_dir.mkdir()
    source = _workspace(source_dir)
    await source.aupload_many([("SOUL.md", b"# Source soul")])
    metadata = PublishedExpertSnapshotMeta(
        name="Research Expert",
        description="Helps with research",
        icon_name="search",
        color="#123456",
        label_zh="研究专家",
        label_en="Research Expert",
        welcome_message_zh="开始研究",
        welcome_message_en="Start researching",
    )

    destination = tmp_path / "research-expert"
    exported = await export_agent_workspace_to_dir(
        workspace=source,
        dest=destination,
        metadata=metadata,
        manifest_id="research-expert",
    )

    assert set(exported) == {MANIFEST_FILENAME, "SOUL.md"}
    assert json.loads((destination / MANIFEST_FILENAME).read_text(encoding="utf-8")) == {
        "id": "research-expert",
        "label": {"zh": "研究专家", "en": "Research Expert"},
        "description": {"zh": "Helps with research", "en": "Helps with research"},
        "welcome_message": {"zh": "开始研究", "en": "Start researching"},
        "icon_name": "search",
        "color": "#123456",
        "prompt_files": ["SOUL.md"],
    }


@pytest.mark.asyncio
async def test_export_snapshot_keeps_public_portrait_url(tmp_path: Path) -> None:
    source_dir = tmp_path / "source"
    source_dir.mkdir()
    source = _workspace(source_dir)
    await source.aupload_many([("SOUL.md", b"# Source soul")])
    metadata = PublishedExpertSnapshotMeta(
        name="Scene Expert",
        description="Uses a bundled portrait",
        icon_name="heart",
        color=None,
        label_zh="场景专家",
        label_en="Scene Expert",
        welcome_message_zh="",
        welcome_message_en="",
        icon_url="/experts/avatars/cvm-ai-doctor.svg",
    )

    destination = tmp_path / "scene-expert"
    await export_agent_workspace_to_dir(
        workspace=source,
        dest=destination,
        metadata=metadata,
        manifest_id="scene-expert",
    )

    manifest = json.loads((destination / MANIFEST_FILENAME).read_text(encoding="utf-8"))
    assert manifest["icon_url"] == "/experts/avatars/cvm-ai-doctor.svg"


def test_published_creation_imports_when_psycopg_has_no_libpq(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """SQLite startup must not require libpq.

    Windows ARM64 portable builds omit ``psycopg-binary`` (no win_arm64 wheel).
    Importing psycopg then raises ImportError. The same failure happens on any
    platform whose process cannot load libpq.
    """
    import builtins
    import importlib
    import sys

    from octop.infra.agents import experts

    target = "octop.infra.agents.experts.published_creation"
    saved = importlib.import_module(target)
    real_import = builtins.__import__

    def _import(
        name: str,
        globals: dict[str, object] | None = None,
        locals: dict[str, object] | None = None,
        fromlist: tuple[str, ...] = (),
        level: int = 0,
    ) -> object:
        if name == "psycopg" or name.startswith("psycopg."):
            raise ImportError("no pq wrapper available")
        return real_import(name, globals, locals, fromlist, level)

    with monkeypatch.context() as patch:
        # Re-importing binds the module in both sys.modules and the parent package.
        patch.delitem(sys.modules, target)
        patch.delattr(experts, "published_creation")
        patch.setattr(builtins, "__import__", _import)
        module = importlib.import_module(target)
        assert module.PsycopgIntegrityError is None
        assert len(module._DB_INTEGRITY_ERRORS) == 1
        assert module._DB_INTEGRITY_ERRORS[0] is module.SqliteIntegrityError

    assert experts.published_creation is saved
    assert importlib.import_module(target) is saved


@pytest.mark.asyncio
async def test_publish_agent_expert_maps_sqlite_integrity_error(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from sqlite3 import IntegrityError

    from octop.infra.agents.experts import published_creation as mod

    async def _noop_export(**_kwargs: object) -> list[str]:
        return []

    monkeypatch.setattr(mod, "export_agent_workspace_to_dir", _noop_export)

    class _Repo:
        def get_by_source_agent_id(self, _agent_id: str) -> None:
            return None

        def get_by_slug(self, _slug: str) -> None:
            return None

        def create(self, **_kwargs: object) -> None:
            raise IntegrityError("UNIQUE constraint failed: published_experts.slug")

    services = SimpleNamespace(
        published_expert_repo=_Repo(),
        paths=SimpleNamespace(published_experts_dir=tmp_path),
    )
    registry = SimpleNamespace(get_row=lambda _agent_id: None, get_config=lambda _agent_id: {})
    user = User(id=1, username="owner", role=Role.USER, display_name=None)
    source = SimpleNamespace(
        agent_id="agt",
        description="",
        icon_name="",
        icon="",
        icon_url=None,
    )

    with pytest.raises(OctopError) as exc:
        await mod.publish_agent_expert(
            services=services,
            registry=registry,
            user=user,
            source=source,
            workspace=SimpleNamespace(),
            name="Taken",
            slug="taken",
            quick_prompts=({"title": "start"},),
            task_examples={},
        )
    assert exc.value.code is ErrorCode.PUBLISHED_EXPERT_SLUG_TAKEN
