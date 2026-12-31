"""Command writes stay inside the project when a jail is available."""

from __future__ import annotations

from pathlib import Path

import pytest

from octop.code.effort import effort_choices, reasoning_overrides
from octop.code.lsp import diagnostics, server_for
from octop.code.sandbox import jail_kind
from octop.code.shell import ProjectShell


def test_sandbox_blocks_a_write_outside_the_project(tmp_path: Path) -> None:
    if not jail_kind():
        pytest.skip("no command jail on this system")
    project = tmp_path / "project"
    project.mkdir()
    # pytest points HOME at a temp directory, which the jail allows as temp.
    outside = Path(__file__).resolve().parents[3] / ".octop-code-sandbox-deny"
    shell = ProjectShell(root_dir=project, virtual_mode=True, sandbox=True)
    assert shell.sandbox
    inside = shell.execute("echo ok > inside.txt")
    assert inside.exit_code == 0
    assert (project / "inside.txt").read_text(encoding="utf-8") == "ok\n"
    try:
        blocked = shell.execute(f"echo no > {outside}")
        assert blocked.exit_code != 0
        assert not outside.exists()
    finally:
        outside.unlink(missing_ok=True)


def test_effort_choices_follow_the_model() -> None:
    capability = {
        "toggle": True,
        "efforts": ["low", "high"],
        "default_mode": "auto",
        "adapter": "openai_reasoning_effort",
    }
    assert effort_choices(capability) == ["auto", "off", "low", "high"]
    assert effort_choices(None) == []


def test_missing_language_server_is_reported(tmp_path: Path) -> None:
    source = tmp_path / "main.unknown"
    source.write_text("x\n", encoding="utf-8")
    assert server_for(source) is None
    assert "No language server" in diagnostics(tmp_path, str(source))


def test_reasoning_overrides_need_a_known_effort() -> None:
    class _Services:
        provider_repo = None
        paths = None

    assert reasoning_overrides(_Services(), "p/m", "auto") is None
    assert reasoning_overrides(_Services(), "p/m", "high") is None
