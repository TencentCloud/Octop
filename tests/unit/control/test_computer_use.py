"""Computer use host probe: runtime on PATH and macOS permission report."""

from __future__ import annotations

import json
import subprocess
from typing import Any

import pytest

from octop.infra.control import computer_use as cu


def _completed(stdout: str, code: int = 0) -> subprocess.CompletedProcess[str]:
    return subprocess.CompletedProcess(args=[], returncode=code, stdout=stdout, stderr="")


def test_mcp_spec_runs_in_process(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(cu, "_platform", lambda: "macos")
    assert cu.ocu_mcp_spec() == {
        "transport": "stdio",
        "command": "open-computer-use",
        "args": ["mcp"],
        "env": {"OPEN_COMPUTER_USE_DISABLE_APP_AGENT_PROXY": "1"},
    }


def test_status_without_runtime(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(cu, "_platform", lambda: "macos")
    monkeypatch.setattr(cu.shutil, "which", lambda _name: None)
    status = cu.computer_use_status()
    assert not status.installed
    assert not status.ready
    assert status.to_dict()["ready"] is False


def test_status_on_macos_reports_missing_permissions(monkeypatch: pytest.MonkeyPatch) -> None:
    calls: list[tuple[str, ...]] = []

    def fake_run(_binary: str, *args: str) -> subprocess.CompletedProcess[str]:
        calls.append(args)
        if args == ("version",):
            return _completed("1.1.7\n")
        report = {
            "accessibilityTrusted": True,
            "screenCaptureGranted": False,
            "missingPermissions": ["screenRecording"],
        }
        return _completed(json.dumps(report))

    monkeypatch.setattr(cu.shutil, "which", lambda _name: "ocu")
    monkeypatch.setattr(cu, "_platform", lambda: "macos")
    monkeypatch.setattr(cu, "_run", fake_run)
    status = cu.computer_use_status()
    assert calls == [("version",), ("doctor", "--json")]
    assert status.installed and status.version == "1.1.7"
    assert status.accessibility is True
    assert status.screen_recording is False
    assert status.missing_permissions == ["screenRecording"]
    assert not status.ready


def test_status_on_windows_skips_doctor(monkeypatch: pytest.MonkeyPatch) -> None:
    calls: list[tuple[str, ...]] = []

    def fake_run(_binary: str, *args: str) -> subprocess.CompletedProcess[str]:
        calls.append(args)
        return _completed("1.1.7\n")

    monkeypatch.setattr(cu.shutil, "which", lambda _name: "ocu")
    monkeypatch.setattr(cu, "_platform", lambda: "windows")
    monkeypatch.setattr(cu, "_run", fake_run)
    status = cu.computer_use_status()
    # Upstream's Windows build has no permission model and no doctor --json.
    assert calls == [("version",)]
    assert status.ready
    assert status.accessibility is None


def test_status_reports_broken_doctor(monkeypatch: pytest.MonkeyPatch) -> None:
    def fake_run(_binary: str, *args: str) -> Any:
        return _completed("1.1.7") if args == ("version",) else _completed("not json", 1)

    monkeypatch.setattr(cu.shutil, "which", lambda _name: "ocu")
    monkeypatch.setattr(cu, "_platform", lambda: "macos")
    monkeypatch.setattr(cu, "_run", fake_run)
    status = cu.computer_use_status()
    assert status.installed
    assert status.error
    assert not status.ready


def test_runtime_gets_in_process_env(monkeypatch: pytest.MonkeyPatch) -> None:
    seen: dict[str, Any] = {}

    def fake_subprocess_run(argv: list[str], **kwargs: Any) -> Any:
        seen.update(kwargs)
        return _completed("1.1.7")

    monkeypatch.setattr(cu.subprocess, "run", fake_subprocess_run)
    cu._run("ocu", "version")
    assert seen["env"]["OPEN_COMPUTER_USE_DISABLE_APP_AGENT_PROXY"] == "1"


def test_mac_helpers_are_noops_elsewhere(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(cu.sys, "platform", "win32")

    def boom(*_a: Any, **_k: Any) -> Any:
        raise AssertionError("must not run")

    monkeypatch.setattr(cu.subprocess, "run", boom)
    monkeypatch.setattr(cu, "_framework", boom)
    cu.request_mac_permissions()
    cu.open_mac_privacy_pane("accessibility")


def test_install_already_installed(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(cu, "_platform", lambda: "windows")
    monkeypatch.setattr(cu.shutil, "which", lambda _name: "ocu")
    monkeypatch.setattr(cu, "_run", lambda _b, *_a: _completed("1.2.0\n"))
    result = cu.install_computer_use_runtime()
    assert result.ok is True
    assert result.already_installed is True
    assert result.status.installed is True


def test_install_missing_npm(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(cu, "_platform", lambda: "windows")
    monkeypatch.setattr(cu.shutil, "which", lambda _name: None)
    result = cu.install_computer_use_runtime()
    assert result.ok is False
    assert result.already_installed is False
    assert result.error and "npm" in result.error
    assert result.install_command == "npm install -g open-computer-use"


def test_install_success_with_writable_prefix(monkeypatch: pytest.MonkeyPatch) -> None:
    installed = False
    commands: list[list[str]] = []

    def fake_which(name: str) -> str | None:
        if name == "npm":
            return "npm"
        if name == cu.OCU_COMMAND:
            return "ocu" if installed else None
        return None

    def fake_subprocess_run(argv: list[str], **_kwargs: Any) -> subprocess.CompletedProcess[str]:
        nonlocal installed
        commands.append(argv)
        installed = True
        return _completed("added 1 package\n", 0)

    monkeypatch.setattr(cu, "_platform", lambda: "windows")
    monkeypatch.setattr(cu.shutil, "which", fake_which)
    monkeypatch.setattr(cu, "_npm_prefix", lambda _npm: "prefix")
    monkeypatch.setattr(cu, "_prefix_writable", lambda _p: True)
    monkeypatch.setattr(cu.subprocess, "run", fake_subprocess_run)
    monkeypatch.setattr(cu, "_run", lambda _b, *_a: _completed("1.2.0\n"))

    result = cu.install_computer_use_runtime()
    assert result.ok is True
    assert result.already_installed is False
    assert result.status.installed is True
    assert result.status.version == "1.2.0"
    assert commands == [["npm", "install", "-g", "open-computer-use"]]


def test_install_falls_back_to_user_prefix_and_reports_failure(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Any
) -> None:
    user_prefix = str(tmp_path / ".npm-global")
    commands: list[list[str]] = []

    def fake_which(name: str) -> str | None:
        return "npm" if name == "npm" else None

    def fake_subprocess_run(argv: list[str], **_kwargs: Any) -> subprocess.CompletedProcess[str]:
        commands.append(argv)
        return subprocess.CompletedProcess(
            args=argv, returncode=1, stdout="", stderr="EACCES permission denied"
        )

    monkeypatch.setattr(cu, "_platform", lambda: "windows")
    monkeypatch.setattr(cu.shutil, "which", fake_which)
    monkeypatch.setattr(cu, "_npm_prefix", lambda _npm: "readonly")
    monkeypatch.setattr(cu, "_prefix_writable", lambda _p: False)
    monkeypatch.setattr(cu, "_user_npm_prefix", lambda: (user_prefix, user_prefix))
    monkeypatch.setattr(cu.subprocess, "run", fake_subprocess_run)

    result = cu.install_computer_use_runtime()
    assert result.ok is False
    assert result.error and "EACCES" in result.error
    assert result.install_command == f"npm install -g --prefix {user_prefix} open-computer-use"
    assert commands == [["npm", "install", "-g", "--prefix", user_prefix, "open-computer-use"]]
