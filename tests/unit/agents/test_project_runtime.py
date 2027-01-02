"""Unit tests for decoupled minimal-layout project & ungrouped runtime roots."""

from __future__ import annotations

import os
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from unittest.mock import patch

import pytest
from octop_harness.backends import resolve_backend
from octop_harness.backends.workspace import BackendWorkspace

from octop.api.common.project_workspace import normalize_and_validate_host_dir
from octop.infra.agents.project_runtime import (
    build_project_harness_config,
    build_ungrouped_harness_config,
    host_project_backend_spec,
)
from octop.infra.backend.resolver import default_agent_backend_spec
from octop.infra.db.repos.workspaces import WorkspaceRow
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.utils.paths import PathLayout


def _ws_row(**overrides: object) -> WorkspaceRow:
    defaults: dict[str, object] = {
        "workspace_id": "ws_demo",
        "user_id": 1,
        "path": "D:/projects/demo",
        "title": "Demo",
        "description": "",
        "default_agent_id": None,
        "pinned": False,
        "position": 0,
        "deleted_at": None,
        "created_at": 1,
        "updated_at": 1,
        "storage_kind": "host_dir",
        "storage_backend_name": None,
        "location": "D:/projects/demo",
        "config_json": "{}",
        "visibility": "private",
    }
    defaults.update(overrides)
    return WorkspaceRow(**defaults)  # type: ignore[arg-type]


def _fake_manager(tmp_path: Path, *, project_data_dir: Path | None = None) -> Any:
    paths = PathLayout(tmp_path / "octop-data")
    if project_data_dir is not None:
        paths = SimpleNamespace(  # type: ignore[assignment]
            root=project_data_dir.parent.parent,
            project_data_root=project_data_dir.parent,
            ensure_project_data_dir=lambda _key: project_data_dir,
            project_data_dir=lambda _key: project_data_dir,
        )
    repos = SimpleNamespace(
        user_repo=None,
        user_policy_repo=None,
        usage_repo=None,
        thread_repo=None,
        storage_backend_repo=None,
        sandbox_binding_repo=None,
    )
    config = SimpleNamespace(default_timezone="UTC")
    media_gen = SimpleNamespace(harness_config=lambda: None)
    return SimpleNamespace(
        _paths=paths,
        _repos=repos,
        _config=config,
        _media_generation=media_gen,
        _resolve_configured_fallback_model_ref=lambda: None,
    )


def test_host_project_backend_spec_posix_uses_host_root(tmp_path: Path) -> None:
    ws_row = _ws_row(path=str(tmp_path / "proj"), location=str(tmp_path / "proj"))
    data_dir = tmp_path / "project-data" / "ws_demo"
    with patch("octop.infra.utils.host_dirs.os", SimpleNamespace(name="posix", path=os.path)):
        spec = host_project_backend_spec(ws_row, data_dir)
    assert spec == {"type": "local_shell", "root_dir": "/", "virtual_mode": True}


def test_host_project_backend_spec_windows_non_home_drive_uses_shared_drive_root() -> None:
    """Issue #3846 Scenario A: home on C:, OCTOP_HOME and project both on D:."""
    ws_row = _ws_row(path=r"D:\projects\demo", location=r"D:\projects\demo")
    data_dir = Path(r"D:\octop-data\project-data\ws_demo")
    with (
        patch("octop.infra.utils.host_dirs.os", SimpleNamespace(name="nt", path=os.path)),
        patch(
            "octop.infra.utils.host_dirs.host_fs_tree_root",
            return_value="C:/",
        ),
    ):
        spec = host_project_backend_spec(ws_row, data_dir)
    assert spec == {"type": "local_shell", "root_dir": "D:/", "virtual_mode": True}


def test_host_project_backend_spec_windows_cross_drive_raises() -> None:
    """Cross-drive project (D:) vs OCTOP_HOME (C:) raises WORKSPACE_DRIVE_UNSUPPORTED."""
    ws_row = _ws_row(path=r"D:\projects\demo", location=r"D:\projects\demo")
    data_dir = Path(r"C:\Users\alice\.octop\project-data\ws_demo")
    with (
        patch("octop.infra.utils.host_dirs.os", SimpleNamespace(name="nt", path=os.path)),
        pytest.raises(OctopError) as exc_info,
    ):
        host_project_backend_spec(ws_row, data_dir)
    assert exc_info.value.code == ErrorCode.WORKSPACE_DRIVE_UNSUPPORTED


def test_build_ungrouped_harness_config_windows_scopes_backend_to_project_data_dir(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Issue #3846 Scenario B: ungrouped runtime must not pin root_dir to home drive C:/."""
    manager = _fake_manager(tmp_path)
    expected_data_dir = manager._paths.project_data_dir("ws_ungrouped_1")

    monkeypatch.setattr("octop.infra.backend.resolver.os", SimpleNamespace(name="nt"))
    monkeypatch.setattr(
        "octop.infra.agents.project_runtime.ungrouped_backend_workspace",
        lambda _mgr, _rid: SimpleNamespace(backend=None, workspace_dir=expected_data_dir),
    )

    cfg = build_ungrouped_harness_config(manager, runtime_id="ws_ungrouped_1", user_id=1)

    assert cfg.workspace_dir == expected_data_dir
    assert cfg.backend == {
        "type": "local_shell",
        "root_dir": str(expected_data_dir.resolve()),
        "virtual_mode": True,
    }


def test_build_project_harness_config_windows_host_dir_uses_covering_drive_root(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Minimal-layout host_dir project uses the shared drive root, not home drive C:/."""
    fake_data_dir = tmp_path / "octop-data" / "project-data" / "ws_demo"
    fake_data_dir.mkdir(parents=True)
    project_dir = tmp_path / "projects" / "demo"
    project_dir.mkdir(parents=True)
    manager = _fake_manager(tmp_path, project_data_dir=fake_data_dir)
    ws_row = _ws_row(path=str(project_dir), location=str(project_dir))

    monkeypatch.setattr("octop.infra.utils.host_dirs.os", SimpleNamespace(name="nt", path=os.path))
    monkeypatch.setattr("octop.infra.backend.resolver.os", SimpleNamespace(name="nt"))
    monkeypatch.setattr("octop.infra.utils.host_dirs.host_fs_tree_root", lambda: "C:/")
    monkeypatch.setattr(
        "octop.infra.utils.host_dirs._windows_drive_letter",
        lambda text: "D" if str(tmp_path) in text else "",
    )
    monkeypatch.setattr(
        "octop.infra.agents.project_runtime.project_backend_workspace",
        lambda _mgr, _row: SimpleNamespace(backend=None, workspace_dir=fake_data_dir),
    )

    cfg = build_project_harness_config(manager, ws_row)

    assert cfg.workspace_dir == fake_data_dir
    assert cfg.backend == {
        "type": "local_shell",
        "root_dir": "D:/",
        "virtual_mode": True,
    }


def test_ungrouped_and_project_backends_access_builtin_skills_and_project_files(
    tmp_path: Path,
) -> None:
    """Live backend check (Linux & Windows): skills under project-data and project files both work."""
    octop_home = tmp_path / "octop-data"
    project_dir = tmp_path / "projects" / "demo"
    project_dir.mkdir(parents=True)
    (project_dir / "README.md").write_text("hello project\n", encoding="utf-8")

    # Ungrouped session: .octop/_builtin_skills stays readable inside its own backend root.
    ungrouped_dir = octop_home / "project-data" / "ws_ungrouped_1"
    skill_dir = ungrouped_dir / ".octop" / "_builtin_skills" / "demo-skill"
    skill_dir.mkdir(parents=True)
    (skill_dir / "SKILL.md").write_text("---\nname: demo\n---\n", encoding="utf-8")

    ungrouped_backend = resolve_backend(
        default_agent_backend_spec(ungrouped_dir),
        workspace_dir=ungrouped_dir,
        system_files_path=".octop",
    )
    ungrouped_ws = BackendWorkspace(ungrouped_backend, ungrouped_dir, system_files_path=".octop")
    builtin_skill_path = ungrouped_ws.skill_paths()[0]
    ls_ungrouped = ungrouped_backend.ls(builtin_skill_path)
    assert ls_ungrouped.error is None
    assert any(
        "demo-skill" in str(entry.get("path") or "") for entry in (ls_ungrouped.entries or [])
    )

    # host_dir project: covering root allows both project_data_dir/.octop/_builtin_skills and project_dir.
    proj_data_dir = octop_home / "project-data" / "ws_demo"
    proj_skill_dir = proj_data_dir / ".octop" / "_builtin_skills" / "demo-skill"
    proj_skill_dir.mkdir(parents=True)
    (proj_skill_dir / "SKILL.md").write_text("---\nname: demo\n---\n", encoding="utf-8")

    ws_row = _ws_row(path=str(project_dir), location=str(project_dir))
    proj_spec = host_project_backend_spec(ws_row, proj_data_dir)
    proj_backend = resolve_backend(
        proj_spec,
        workspace_dir=proj_data_dir,
        system_files_path=".octop",
    )
    proj_ws = BackendWorkspace(proj_backend, proj_data_dir, system_files_path=".octop")
    ls_proj_skills = proj_backend.ls(proj_ws.skill_paths()[0])
    assert ls_proj_skills.error is None
    assert any(
        "demo-skill" in str(entry.get("path") or "") for entry in (ls_proj_skills.entries or [])
    )

    mount_root = Path(str(getattr(proj_backend, "cwd", proj_spec["root_dir"]))).resolve()
    rel_readme = (project_dir / "README.md").resolve().relative_to(mount_root).as_posix()
    read_res = proj_backend.read(f"/{rel_readme}")
    assert read_res.error is None
    assert read_res.file_data is not None
    assert "hello project" in str(read_res.file_data.get("content") or "")


def test_normalize_and_validate_host_dir_drive_check_can_be_skipped_for_classic_experts(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    proj = tmp_path / "proj"
    proj.mkdir()
    fake_server = SimpleNamespace(
        services=SimpleNamespace(
            user_policy_repo=SimpleNamespace(get=lambda _uid, _key: None),
            paths=SimpleNamespace(project_data_root=tmp_path / "project-data"),
        )
    )
    monkeypatch.setattr(
        "octop.api.common.project_workspace.host_covering_root",
        lambda _paths: (_ for _ in ()).throw(ValueError("paths span drives (C:, D:)")),
    )

    with pytest.raises(OctopError) as exc_info:
        normalize_and_validate_host_dir(str(proj), user_id=1, server=fake_server)
    assert exc_info.value.code == ErrorCode.WORKSPACE_DRIVE_UNSUPPORTED

    # Classic expert path validation (require_project_data_drive=False) stays allowed.
    canonical = normalize_and_validate_host_dir(
        str(proj),
        user_id=1,
        server=fake_server,
        require_project_data_drive=False,
    )
    assert canonical == Path(os.path.realpath(os.fspath(proj)))
