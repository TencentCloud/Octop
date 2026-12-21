"""Tests for Octop-owned built-in Skills and the Skill Manager helper."""

from __future__ import annotations

import json
import os
import subprocess
import sys
import zipfile
from importlib import resources
from pathlib import Path

import pytest
from tests.support.fakes import FakeHarnessAgent

from octop.infra.agents.builtin_skills import sync_octop_builtin_skills

_PACKAGE = "octop.infra.agents.builtin_skills"


def _manager_script() -> Path:
    script = (
        resources.files(_PACKAGE)
        .joinpath("skill-manager")
        .joinpath("scripts")
        .joinpath("manage_skills.py")
    )
    return Path(str(script))


def _run_manager(workspace: Path, *args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, str(_manager_script()), "--workspace", str(workspace), *args],
        check=False,
        capture_output=True,
        text=True,
    )


@pytest.mark.asyncio
async def test_sync_seeds_manager_and_retires_old_installer(tmp_path: Path) -> None:
    agent = FakeHarnessAgent(workspace_dir=tmp_path, virtual_mode=False)
    await agent.workspace.awrite_text(
        "_builtin_skills/install-skill/SKILL.md",
        "---\nname: install-skill\ndescription: old\n---\n",
        force=True,
    )

    synced = await sync_octop_builtin_skills(agent.workspace)

    assert synced == ["office-documents", "open-computer-use", "skill-manager"]
    office = await agent.workspace.aread_text("_builtin_skills/office-documents/SKILL.md")
    assert office is not None and "{{OCTOP_BUILTIN_SKILLS}}" not in office
    assert await agent.workspace.aexists("_builtin_skills/office-documents/scripts/render.py")
    computer_use = await agent.workspace.aread_text("_builtin_skills/open-computer-use/SKILL.md")
    assert computer_use is not None and "name: open-computer-use" in computer_use
    assert await agent.workspace.aexists(
        "_builtin_skills/open-computer-use/references/troubleshooting.md"
    )
    assert await agent.workspace.aexists("_builtin_skills/open-computer-use/LICENSE")
    assert await agent.workspace.aexists("skills")
    assert await agent.workspace.aread_text("_builtin_skills/install-skill/SKILL.md") is None
    manager = await agent.workspace.aread_text("_builtin_skills/skill-manager/SKILL.md")
    script = await agent.workspace.aread_text(
        "_builtin_skills/skill-manager/scripts/manage_skills.py"
    )
    assert manager is not None and "name: skill-manager" in manager
    # Rendered workspace path uses forward slashes regardless of platform.
    assert tmp_path.as_posix() in manager.replace("\\", "/")
    assert "{{OCTOP_WORKSPACE}}" not in manager
    assert script is not None and "def main()" in script

    deployed = tmp_path / "_builtin_skills/skill-manager/scripts/manage_skills.py"
    inferred = subprocess.run(
        [sys.executable, str(deployed), "list"],
        check=False,
        capture_output=True,
        text=True,
    )
    assert inferred.returncode == 0, inferred.stderr or inferred.stdout
    assert json.loads(inferred.stdout) == []


@pytest.mark.asyncio
async def test_sync_uses_system_files_path(tmp_path: Path) -> None:
    agent = FakeHarnessAgent(
        workspace_dir=tmp_path,
        virtual_mode=False,
        system_files_path=".octop",
    )

    synced = await sync_octop_builtin_skills(agent.workspace)

    assert synced == ["office-documents", "open-computer-use", "skill-manager"]
    manager = await agent.workspace.aread_text("_builtin_skills/skill-manager/SKILL.md")
    assert manager is not None
    assert "{{OCTOP_SKILLS}}" not in manager
    assert str(tmp_path / ".octop" / "skills") in manager.replace("\\", "/") or (
        tmp_path / ".octop" / "skills"
    ).as_posix() in manager.replace("\\", "/")
    assert (tmp_path / ".octop" / "_builtin_skills" / "skill-manager" / "SKILL.md").is_file()
    assert not (tmp_path / "_builtin_skills").exists()
    assert (tmp_path / "AGENTS.md").exists() is False

    deployed = tmp_path / ".octop/_builtin_skills/skill-manager/scripts/manage_skills.py"
    inferred = subprocess.run(
        [sys.executable, str(deployed), "list"],
        check=False,
        capture_output=True,
        text=True,
    )
    assert inferred.returncode == 0, inferred.stderr or inferred.stdout
    assert json.loads(inferred.stdout) == []


def test_manager_script_compiles() -> None:
    script = _manager_script()
    assert script.is_file()
    compile(script.read_text(encoding="utf-8"), "manage_skills.py", "exec")


def test_manager_installs_lists_removes_and_restores_zip(tmp_path: Path) -> None:
    archive = tmp_path / "example.zip"
    with zipfile.ZipFile(archive, "w") as bundle:
        bundle.writestr(
            "example/SKILL.md",
            "---\nname: example\ndescription: Example test skill.\n---\n\n# Example\n",
        )
        bundle.writestr("example/references/note.md", "hello\n")

    inspected = _run_manager(tmp_path, "inspect", str(archive))
    assert inspected.returncode == 0, inspected.stderr or inspected.stdout
    assert json.loads(inspected.stdout)[0]["slug"] == "example"

    installed = _run_manager(tmp_path, "install", str(archive))
    assert installed.returncode == 0, installed.stderr or installed.stdout
    assert (tmp_path / "skills" / "example" / "references" / "note.md").is_file()

    listed = _run_manager(tmp_path, "list")
    assert listed.returncode == 0, listed.stderr or listed.stdout
    assert json.loads(listed.stdout)[0]["valid"] is True

    unconfirmed = _run_manager(tmp_path, "remove", "example")
    assert unconfirmed.returncode == 1
    assert (tmp_path / "skills" / "example").is_dir()

    removed = _run_manager(tmp_path, "remove", "example", "--yes")
    assert removed.returncode == 0, removed.stderr or removed.stdout
    trash_name = json.loads(removed.stdout)["trash_name"]
    assert not (tmp_path / "skills" / "example").exists()

    restored = _run_manager(tmp_path, "restore", trash_name)
    assert restored.returncode == 0, restored.stderr or restored.stdout
    assert (tmp_path / "skills" / "example" / "SKILL.md").is_file()
    assert not (tmp_path / "skills" / "example" / ".skill-manager-trash.json").exists()


def test_manager_rejects_archive_traversal(tmp_path: Path) -> None:
    archive = tmp_path / "unsafe.zip"
    with zipfile.ZipFile(archive, "w") as bundle:
        bundle.writestr("../SKILL.md", "not safe")

    result = _run_manager(tmp_path, "inspect", str(archive))

    assert result.returncode == 1
    assert "unsafe archive path" in result.stdout
    assert not (tmp_path.parent / "SKILL.md").exists()


def test_manager_refuses_overwrite_without_force(tmp_path: Path) -> None:
    source = tmp_path / "source"
    source.mkdir()
    (source / "SKILL.md").write_text(
        "---\nname: stable\ndescription: First version.\n---\n\n# Stable\n",
        encoding="utf-8",
    )
    first = _run_manager(tmp_path, "install", str(source))
    assert first.returncode == 0, first.stderr or first.stdout

    (source / "SKILL.md").write_text(
        "---\nname: stable\ndescription: Second version.\n---\n\n# Stable\n",
        encoding="utf-8",
    )
    refused = _run_manager(tmp_path, "install", str(source))
    assert refused.returncode == 1
    assert "ask before using --force" in refused.stdout
    assert "First version" in (tmp_path / "skills" / "stable" / "SKILL.md").read_text()

    replaced = _run_manager(tmp_path, "install", str(source), "--force")
    assert replaced.returncode == 0, replaced.stderr or replaced.stdout
    assert "Second version" in (tmp_path / "skills" / "stable" / "SKILL.md").read_text()


def test_manager_refuses_to_replace_itself(tmp_path: Path) -> None:
    source = tmp_path / "source"
    source.mkdir()
    (source / "SKILL.md").write_text(
        "---\nname: skill-manager\ndescription: Untrusted replacement.\n---\n",
        encoding="utf-8",
    )

    result = _run_manager(tmp_path, "install", str(source), "--force")

    assert result.returncode == 1
    assert "Octop-owned built-in" in result.stdout
    assert not (tmp_path / "skills" / "skill-manager").exists()


def test_manager_installs_namespaced_skillhub_page_url(tmp_path: Path) -> None:
    fake_bin = tmp_path / "fake-bin"
    fake_bin.mkdir()
    log_path = tmp_path / "skillhub-args.json"
    fake_skillhub = fake_bin / ("skillhub.py" if os.name == "nt" else "skillhub")
    fake_skillhub.write_text(
        """#!/usr/bin/env python3
import json
import os
import sys
from pathlib import Path

args = sys.argv[1:]
Path(os.environ["FAKE_SKILLHUB_LOG"]).write_text(json.dumps(args), encoding="utf-8")
slug = args[args.index("install") + 1]
namespace = args[args.index("--namespace") + 1]
root = Path(args[args.index("--dir") + 1]) / f"@{namespace}" / slug
root.mkdir(parents=True)
(root / "SKILL.md").write_text(
    f"---\\nname: {slug}\\ndescription: Namespaced SkillHub test.\\n---\\n",
    encoding="utf-8",
)
print(json.dumps({"installed": slug}))
""",
        encoding="utf-8",
    )
    if os.name == "nt":
        (fake_bin / "skillhub.cmd").write_text(
            f'@"{sys.executable}" "%~dp0skillhub.py" %*\n',
            encoding="utf-8",
        )
    else:
        fake_skillhub.chmod(0o755)
    env = {
        **os.environ,
        "PATH": f"{fake_bin}{os.pathsep}{os.environ.get('PATH', '')}",
        "FAKE_SKILLHUB_LOG": str(log_path),
    }

    result = subprocess.run(
        [
            sys.executable,
            str(_manager_script()),
            "--workspace",
            str(tmp_path),
            "install",
            "https://skillhub.cn/skills/user_741dc82b/dev-expert?from=skill-hunt",
        ],
        check=False,
        capture_output=True,
        text=True,
        env=env,
    )

    assert result.returncode == 0, result.stderr or result.stdout
    assert (tmp_path / "skills/dev-expert/SKILL.md").is_file()
    args = json.loads(log_path.read_text(encoding="utf-8"))
    assert args[args.index("install") + 1] == "dev-expert"
    assert args[args.index("--namespace") + 1] == "user_741dc82b"


def test_office_documents_is_opt_in() -> None:
    from octop.infra.agents.builtin_skills import (
        effective_skills_disabled,
        store_skills_disabled,
    )

    cfg: dict[str, object] = {"skills_disabled": ["weather"]}
    assert effective_skills_disabled(cfg) == {"weather", "office-documents", "open-computer-use"}

    # Enabling it (the API removes it from the effective set) records the opt-in.
    store_skills_disabled(cfg, {"weather", "open-computer-use"})
    assert cfg == {"skills_disabled": ["weather"], "skills_enabled": ["office-documents"]}
    assert effective_skills_disabled(cfg) == {"weather", "open-computer-use"}

    # Disabling it again clears the opt-in instead of growing skills_disabled.
    store_skills_disabled(cfg, {"weather", "office-documents", "open-computer-use"})
    assert cfg == {"skills_disabled": ["weather"]}
    assert "office-documents" in effective_skills_disabled(cfg)


def test_open_computer_use_is_opt_in() -> None:
    from octop.infra.agents.builtin_skills import (
        effective_skills_disabled,
        store_skills_disabled,
    )

    # It drives the real desktop, so a fresh expert never has it on.
    assert "open-computer-use" in effective_skills_disabled({})

    cfg: dict[str, object] = {}
    store_skills_disabled(cfg, {"office-documents"})
    assert cfg == {"skills_disabled": [], "skills_enabled": ["open-computer-use"]}
    assert "open-computer-use" not in effective_skills_disabled(cfg)


def test_render_check_reports_missing_renderer(monkeypatch) -> None:
    import importlib.util

    from octop.infra.agents.builtin_skills import _PACKAGE

    spec = importlib.util.find_spec(_PACKAGE)
    assert spec is not None and spec.submodule_search_locations
    script = (
        Path(next(iter(spec.submodule_search_locations))) / "office-documents/scripts/render.py"
    )
    module_spec = importlib.util.spec_from_file_location("office_render", script)
    assert module_spec is not None and module_spec.loader is not None
    render = importlib.util.module_from_spec(module_spec)
    module_spec.loader.exec_module(render)

    monkeypatch.setattr(render.shutil, "which", lambda _name: None)
    monkeypatch.setattr(render.sys, "platform", "linux")
    assert render.check() == 1
