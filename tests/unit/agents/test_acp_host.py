"""Host ACP probe / install status, without spawning a real CLI."""

from __future__ import annotations

import os
from pathlib import Path

import pytest

from octop.infra.agents.settings import acp_host


def test_windows_npx_runner_keeps_arguments_out_of_the_shell(tmp_path, monkeypatch):
    from octop.infra.agents.settings import acp

    shim = tmp_path / "npx.cmd"
    script = tmp_path / "node_modules" / "npm" / "bin" / "npx-cli.js"
    script.parent.mkdir(parents=True)
    script.touch()
    node = tmp_path / "node.exe"
    monkeypatch.setattr(acp.sys, "platform", "win32")
    monkeypatch.setattr(
        acp.shutil, "which", lambda name, path: str(shim if name == "npx" else node)
    )
    assert acp.host_runner_argv("npx", ["adapter with spaces", "x&y"], {}) == (
        str(node),
        [str(script), "adapter with spaces", "x&y"],
    )


@pytest.mark.asyncio
async def test_ready_when_handshake_succeeds(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(acp_host, "_platform_key", lambda: "linux")
    monkeypatch.setattr(acp_host, "_which", lambda name, env: f"/bin/{name}")

    async def ok(command: str, args: list[str], env: dict[str, str]) -> tuple[bool, str]:
        assert command == "opencode"
        assert args == ["acp"]
        assert env
        return True, ""

    monkeypatch.setattr(acp_host, "_handshake", ok)
    result = await acp_host.acp_host_status(runner="opencode", locale="zh")
    assert result["status"] == "ready"
    assert result["acp_ok"] is True
    assert result["can_auto_install"] is False
    assert "无需再安装" in result["agent_prompt"]
    assert "opencode.ai/v2/install" in result["scripts"]["linux"]
    assert result["scripts"]["win32"].startswith("#")


@pytest.mark.asyncio
async def test_missing_binary_skips_handshake(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(acp_host, "_platform_key", lambda: "darwin")
    monkeypatch.setattr(acp_host, "_which", lambda name, env: None)
    monkeypatch.setattr(acp_host, "_shell_ok", lambda plat: True)

    async def boom(*_args: object, **_kwargs: object) -> tuple[bool, str]:
        raise AssertionError("handshake should not run")

    monkeypatch.setattr(acp_host, "_handshake", boom)
    result = await acp_host.acp_host_status(runner="kimi_code", locale="en")
    assert result["status"] == "missing"
    assert result["reason"] == "command_missing"
    assert result["can_auto_install"] is True
    assert "install.sh" in result["install_script"]
    assert "Install Kimi Code" in result["agent_prompt"]


@pytest.mark.asyncio
async def test_adapter_requires_agent_binary(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(acp_host, "_platform_key", lambda: "linux")

    def which(name: str, env: dict[str, str]) -> str | None:
        _ = env
        return "/usr/bin/npx" if name == "npx" else None

    monkeypatch.setattr(acp_host, "_which", which)

    async def boom(*_args: object, **_kwargs: object) -> tuple[bool, str]:
        raise AssertionError("handshake should not run")

    monkeypatch.setattr(acp_host, "_handshake", boom)
    result = await acp_host.acp_host_status(runner="claude_code")
    assert result["status"] == "missing"
    assert result["reason"] == "agent_missing"
    assert "claude.ai/install.sh" in result["scripts"]["darwin"]


@pytest.mark.asyncio
async def test_handshake_failure_is_degraded(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(acp_host, "_platform_key", lambda: "linux")
    monkeypatch.setattr(acp_host, "_which", lambda name, env: f"/bin/{name}")

    async def fail(*_args: object, **_kwargs: object) -> tuple[bool, str]:
        return False, "timed out waiting for ACP initialize"

    monkeypatch.setattr(acp_host, "_handshake", fail)
    result = await acp_host.acp_host_status(
        runner="custom",
        command="my-agent",
        args=["--acp"],
        locale="en",
    )
    assert result["status"] == "degraded"
    assert result["reason"] == "handshake_timeout"
    assert result["install_script"] == ""
    assert result["can_auto_install"] is False
    assert "my-agent" in result["agent_prompt"]


@pytest.mark.asyncio
async def test_install_then_probe(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(acp_host, "_platform_key", lambda: "win32")
    monkeypatch.setattr(acp_host, "_shell_ok", lambda plat: True)
    present = {"ok": False}

    def which(name: str, env: dict[str, str]) -> str | None:
        _ = env
        if present["ok"] and name == "agent":
            return r"C:\agent.cmd"
        return None

    def install(script: str, plat: str) -> tuple[bool, str]:
        assert plat == "win32"
        assert "cursor.com/install?win32=true" in script
        present["ok"] = True
        return True, ""

    async def ok(command: str, args: list[str], env: dict[str, str]) -> tuple[bool, str]:
        assert command == "agent"
        assert args == ["acp"]
        assert env
        return True, ""

    monkeypatch.setattr(acp_host, "_which", which)
    monkeypatch.setattr(acp_host, "_run_install", install)
    monkeypatch.setattr(acp_host, "_handshake", ok)
    result = await acp_host.acp_host_status(runner="cursor_cli", attempt_install=True, locale="zh")
    assert result["status"] == "installed"
    assert "irm" in result["scripts"]["win32"]


@pytest.mark.asyncio
async def test_ask_returns_reply(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(acp_host, "_which", lambda name, env: f"/bin/{name}")

    async def answer(command: str, args: list[str], env: dict[str, str]) -> tuple[bool, str]:
        assert command == "opencode"
        assert args == ["acp"]
        assert env
        return True, "I am OpenCode."

    monkeypatch.setattr(acp_host, "_ask", answer)
    result = await acp_host.acp_host_ask(runner="opencode")
    assert result["ok"] is True
    assert result["prompt"] == "who are you?"
    assert result["text"] == "I am OpenCode."


@pytest.mark.asyncio
async def test_ask_skips_when_command_missing(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(acp_host, "_which", lambda name, env: None)

    async def boom(*_args: object, **_kwargs: object) -> tuple[bool, str]:
        raise AssertionError("ask should not spawn")

    monkeypatch.setattr(acp_host, "_ask", boom)
    result = await acp_host.acp_host_ask(runner="kimi_code")
    assert result["ok"] is False
    assert result["reason"] == "command_missing"
    assert result["prompt"] == "who are you?"


@pytest.mark.asyncio
async def test_windows_opencode_skips_auto_install(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(acp_host, "_platform_key", lambda: "win32")
    monkeypatch.setattr(acp_host, "_which", lambda name, env: None)

    def install(*_args: object, **_kwargs: object) -> tuple[bool, str]:
        raise AssertionError("opencode has no Windows auto installer")

    monkeypatch.setattr(acp_host, "_run_install", install)
    result = await acp_host.acp_host_status(runner="opencode", attempt_install=True)
    assert result["status"] == "skipped"
    assert result["can_auto_install"] is False
    assert "WSL" in result["install_script"]


@pytest.mark.asyncio
async def test_qwen_code_launches_with_acp_flag(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(acp_host, "_platform_key", lambda: "darwin")
    monkeypatch.setattr(acp_host, "_which", lambda name, env: f"/bin/{name}")

    async def ok(command: str, args: list[str], env: dict[str, str]) -> tuple[bool, str]:
        assert command == "qwen"
        assert args == ["--acp"]
        assert env
        return True, ""

    monkeypatch.setattr(acp_host, "_handshake", ok)
    result = await acp_host.acp_host_status(runner="qwen_code", locale="en")
    assert result["status"] == "ready"
    assert "npm install -g @qwen-code/qwen-code" in result["scripts"]["darwin"]


@pytest.mark.asyncio
async def test_antigravity_launches_with_acp_subcommand(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(acp_host, "_platform_key", lambda: "darwin")
    monkeypatch.setattr(acp_host, "_which", lambda name, env: f"/bin/{name}")

    async def ok(command: str, args: list[str], env: dict[str, str]) -> tuple[bool, str]:
        assert command == "agy"
        assert args == ["acp"]
        assert env
        return True, ""

    monkeypatch.setattr(acp_host, "_handshake", ok)
    result = await acp_host.acp_host_status(runner="antigravity", locale="en")
    assert result["status"] == "ready"
    assert result["docs_url"] == "https://antigravity.google/docs/install?tab=cli"
    assert (
        result["scripts"]["linux"] == "curl -fsSL https://antigravity.google/cli/install.sh | bash"
    )
    assert (
        result["scripts"]["darwin"] == "curl -fsSL https://antigravity.google/cli/install.sh | bash"
    )
    assert result["scripts"]["win32"] == "irm https://antigravity.google/cli/install.ps1 | iex"


@pytest.mark.asyncio
async def test_deepseek_harness_launches_with_acp_subcommand(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(acp_host, "_platform_key", lambda: "darwin")
    monkeypatch.setattr(acp_host, "_which", lambda name, env: f"/bin/{name}")

    async def ok(command: str, args: list[str], env: dict[str, str]) -> tuple[bool, str]:
        assert command == "dsh"
        assert args == ["acp"]
        assert env
        return True, ""

    monkeypatch.setattr(acp_host, "_handshake", ok)
    result = await acp_host.acp_host_status(runner="deepseek_harness", locale="en")
    assert result["status"] == "ready"
    assert (
        result["docs_url"]
        == "https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/acp/acp/README.md"
    )
    for plat in ("linux", "darwin", "win32"):
        assert "npm install -g @deepseek-ai/dsh@latest" in result["scripts"][plat]
        assert "dsh acp" in result["scripts"][plat]


def test_windows_agy_bin_is_on_the_probe_path(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    agy_bin = tmp_path / "AppData" / "Local" / "agy" / "bin"
    agy_bin.mkdir(parents=True)
    monkeypatch.setattr(acp_host.Path, "home", classmethod(lambda cls: tmp_path))

    env = acp_host._host_env(None)
    assert str(agy_bin) in env["PATH"].split(os.pathsep)


def test_which_explicit_path_checks_safe_host_file(tmp_path: Path) -> None:
    binary = tmp_path / "my-acp"
    binary.write_text("#!/bin/sh\n", encoding="utf-8")
    assert acp_host._which(str(binary), {}) == os.path.realpath(str(binary))
    assert acp_host._which(str(tmp_path / "missing"), {}) is None
    if os.name == "posix":
        assert acp_host._which("/etc/passwd", {}) is None


def test_pyproject_caps_agent_client_protocol_below_v1() -> None:
    """pip installs must stay on agent-client-protocol 0.x until harness migrates."""
    import tomllib

    from packaging.requirements import Requirement
    from packaging.version import Version

    pyproject = Path(__file__).resolve().parents[3] / "pyproject.toml"
    data = tomllib.loads(pyproject.read_text(encoding="utf-8"))
    deps = [Requirement(dep) for dep in data["project"]["dependencies"]]
    acp_reqs = [req for req in deps if req.name == "agent-client-protocol"]
    assert len(acp_reqs) == 1
    spec = acp_reqs[0].specifier
    assert Version("0.11.0") in spec
    assert Version("0.12.1") in spec
    assert Version("1.0.0") not in spec
    assert Version("1.1.0") not in spec
