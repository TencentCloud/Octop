"""``octop code`` stays a sibling of the CLI and does not import it."""

from __future__ import annotations

import ast
from pathlib import Path

from click.testing import CliRunner

from octop.cli.main import cli
from octop.cli.registry import COMMANDS
from octop.code.command import code_cmd

_CODE_ROOT = Path(__file__).resolve().parents[3] / "src" / "octop" / "code"


def test_code_package_does_not_import_cli() -> None:
    offenders: list[str] = []
    for path in sorted(_CODE_ROOT.glob("*.py")):
        tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
        for node in ast.walk(tree):
            names: list[str] = []
            if isinstance(node, ast.Import):
                names = [alias.name for alias in node.names]
            elif isinstance(node, ast.ImportFrom) and node.module:
                names = [node.module]
            for name in names:
                if name == "octop.cli" or name.startswith("octop.cli."):
                    offenders.append(f"{path.name}: {name}")
    assert offenders == []


def test_cli_only_registers_the_code_subcommand() -> None:
    assert COMMANDS["code"][0] == "octop.code.command"
    assert COMMANDS["code"][1] == "code_cmd"
    result = CliRunner().invoke(cli, ["code", "--help"])
    assert result.exit_code == 0, result.output or result.exception
    assert "coding agent" in result.output.lower()

    standalone = CliRunner().invoke(code_cmd, ["-h"])
    assert standalone.exit_code == 0, standalone.output or standalone.exception
    assert "coding agent" in standalone.output.lower()
