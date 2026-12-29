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
    monkeypatch.setattr(cu, "locate_connector_binary", lambda _kind: None)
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

    monkeypatch.setattr(cu, "locate_connector_binary", lambda _kind: "ocu")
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

    monkeypatch.setattr(cu, "locate_connector_binary", lambda _kind: "ocu")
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

    monkeypatch.setattr(cu, "locate_connector_binary", lambda _kind: "ocu")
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


def test_capture_screen_scales_the_desktop_it_operates(monkeypatch: pytest.MonkeyPatch) -> None:
    import base64
    import io

    from PIL import Image

    from octop.infra.control.desktop import capture

    shown: list[str | None] = []

    def capture_jpeg(self: Any, *, quality: int) -> capture.CaptureFrame:
        shown.append(self._display)
        buf = io.BytesIO()
        Image.new("RGB", (1600, 900), "navy").save(buf, format="JPEG", quality=quality)
        return capture.CaptureFrame(base64.b64encode(buf.getvalue()).decode(), 1600, 900)

    monkeypatch.setattr(capture.ScreenCapture, "capture_jpeg", capture_jpeg)
    monkeypatch.setattr(cu, "_platform", lambda: "linux")
    monkeypatch.setattr(cu.ocu_launch, "target_desktop", lambda _env: (":99", True))
    image = cu.capture_screen(800)
    assert image is not None
    assert Image.open(io.BytesIO(image)).size == (800, 450)
    assert shown == [":99"]

    monkeypatch.setattr(cu.ocu_launch, "target_desktop", lambda _env: (None, False))
    assert cu.capture_screen(800) is None
