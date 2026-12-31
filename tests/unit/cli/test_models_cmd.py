"""Tests for ``octop models`` ollama subcommands."""

from __future__ import annotations

import json
from unittest.mock import patch

import pytest
from click.testing import CliRunner

from octop.cli.main import cli


def test_models_help_lists_ollama_subcommands() -> None:
    runner = CliRunner()
    result = runner.invoke(cli, ["models", "--help"])
    assert result.exit_code == 0
    for sub in ("ollama-list", "ollama-pull", "ollama-rm"):
        assert sub in result.output


@pytest.mark.parametrize(
    "options",
    [
        ["--provider", "new-provider"],
        ["--model", "new-model"],
        ["--provider", ""],
        ["--model", ""],
        ["--provider", "new-provider", "--model", ""],
        ["--provider", "", "--model", "new-model"],
        ["--provider", "", "--model", ""],
        ["--provider", "  ", "--model", "new-model"],
        ["--provider", "new-provider", "--model", "\t"],
    ],
)
def test_active_model_rejects_incomplete_selection(options: list[str]) -> None:
    with (
        patch("octop.cli.support.offline_ops.get_active_model_offline") as get_active,
        patch(
            "octop.cli.support.offline_ops.set_active_model_offline", return_value={}
        ) as set_active,
    ):
        result = CliRunner().invoke(cli, ["models", "active", *options])

    assert result.exit_code == 2
    assert "--provider" in result.output
    assert "--model" in result.output
    get_active.assert_not_called()
    set_active.assert_not_called()


def test_active_model_without_options_shows_current_selection() -> None:
    with patch(
        "octop.cli.support.offline_ops.get_active_model_offline",
        return_value={"provider_name": "current-provider", "model": "current-model"},
    ) as get_active:
        result = CliRunner().invoke(cli, ["models", "active"])

    assert result.exit_code == 0
    assert result.output == "current-provider / current-model\n"
    get_active.assert_called_once_with()


def test_active_model_with_both_options_sets_selection() -> None:
    body = {"provider_name": "new-provider", "model": "new-model"}
    with patch(
        "octop.cli.support.offline_ops.set_active_model_offline", return_value=body
    ) as set_active:
        result = CliRunner().invoke(
            cli, ["models", "active", "--provider", "new-provider", "--model", "new-model"]
        )

    assert result.exit_code == 0
    assert json.loads(result.output) == body
    set_active.assert_called_once_with("new-provider", "new-model")
