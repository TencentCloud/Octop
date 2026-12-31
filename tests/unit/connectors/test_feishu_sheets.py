"""Feishu blank spreadsheet creation through the MCP gateway."""

from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any

import pytest

from octop.infra.connectors.gateway.adapters import feishu_cli
from octop.infra.connectors.gateway.protocol import handle_mcp_request

_TOOL = "sheets_create_workbook"


def _call(creds: dict[str, Any], args: dict[str, Any]) -> dict[str, Any]:
    result: dict[str, Any] = handle_mcp_request(
        kind="feishu-cli",
        creds=creds,
        body={
            "id": 1,
            "method": "tools/call",
            "params": {"name": _TOOL, "arguments": args},
        },
    )["result"]
    return result


def test_feishu_exposes_a_single_blank_workbook_tool() -> None:
    tools = handle_mcp_request(kind="feishu-cli", creds={}, body={"id": 1, "method": "tools/list"})
    tool = next(tool for tool in tools["result"]["tools"] if tool["name"] == _TOOL)
    schema = tool["inputSchema"]
    assert schema["required"] == ["title"]
    assert set(schema["properties"]) == {"title"}
    assert schema["additionalProperties"] is False


@pytest.mark.parametrize("identity", ["bot", "user"])
def test_feishu_blank_workbook_runs_cli_and_returns_url(
    identity: str, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    exe = tmp_path / "lark-cli"
    url = "https://example.feishu.cn/sheets/test"
    exe.write_text(
        "import json, os, sys\n"
        "from pathlib import Path\n"
        "Path(os.environ['ARGV_LOG']).write_text(json.dumps(sys.argv[1:]))\n"
        "assert os.environ['TEST_IDENTITY'] in sys.argv\n"
        f"print(json.dumps({{'ok': True, 'data': {{'spreadsheet': {{'url': {url!r}}}}}}}))\n",
        encoding="utf-8",
    )
    argv_log = tmp_path / "argv.json"

    def prepare_env(creds: dict[str, Any], *, prefer_identity: str) -> dict[str, str]:
        assert creds["app_id"] == "test-app"
        assert prefer_identity == identity
        return {"ARGV_LOG": str(argv_log), "TEST_IDENTITY": identity}

    run_cli = feishu_cli.run_cli

    def run_fake_cli(argv: list[str], *, env: dict[str, str]) -> str:
        return run_cli([sys.executable, *argv], env=env)

    monkeypatch.setattr(feishu_cli, "resolve_binary", lambda name: str(exe))
    monkeypatch.setattr(feishu_cli, "run_cli", run_fake_cli)
    monkeypatch.setattr(feishu_cli, "_prepare_env", prepare_env)
    result = _call({"app_id": "test-app", "default_as": identity}, {"title": "-- 月度报表"})

    assert result["isError"] is False
    assert json.loads(result["content"][0]["text"])["data"]["spreadsheet"]["url"] == url
    assert json.loads(argv_log.read_text()) == [
        "sheets",
        "+workbook-create",
        "--format",
        "json",
        "--as",
        identity,
        "--title=-- 月度报表",
    ]


@pytest.mark.parametrize(
    "args", [{}, {"title": " \t"}, {"title": 1}, {"title": "title", "values": "[1]"}]
)
def test_feishu_blank_workbook_rejects_invalid_or_extra_args_before_cli(
    args: dict[str, Any], monkeypatch: pytest.MonkeyPatch
) -> None:
    def unexpected_binary_lookup(name: str) -> str:
        pytest.fail(f"Invalid workbook request reached the subprocess path: {name}")

    monkeypatch.setattr(feishu_cli, "resolve_binary", unexpected_binary_lookup)
    result = _call({}, args)
    assert result["isError"] is True
    assert "title" in result["content"][0]["text"]


def test_feishu_workbook_permission_denial_does_not_switch_identity(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    attempts: list[list[str]] = []

    def deny(argv: list[str], *, env: dict[str, str]) -> str:
        attempts.append(argv)
        raise ValueError("missing required scope: sheets:spreadsheet:create")

    monkeypatch.setattr(feishu_cli, "resolve_binary", lambda name: name)
    monkeypatch.setattr(feishu_cli, "_prepare_env", lambda *a, **kw: {})
    monkeypatch.setattr(feishu_cli, "run_cli", deny)
    result = _call({"default_as": "user"}, {"title": "Test"})
    assert result["isError"] is True
    assert "sheets:spreadsheet:create" in result["content"][0]["text"]
    assert len(attempts) == 1
    assert attempts[0][5:7] == ["--as", "user"]
