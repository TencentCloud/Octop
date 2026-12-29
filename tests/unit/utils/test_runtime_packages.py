"""Tests for runtime optional Python package installation."""

from __future__ import annotations

import subprocess
import sys
import time

import pytest
from packaging.requirements import Requirement

from octop.infra.agents.providers import onnx_service
from octop.infra.backend import opensandbox_deps
from octop.infra.knowledge import ocr
from octop.infra.utils import runtime_packages as mod


def test_find_uv_binary_from_path(monkeypatch) -> None:
    monkeypatch.setenv("OCTOP_UV_BIN", "")
    monkeypatch.setattr(mod.shutil, "which", lambda name: "/usr/bin/uv" if name == "uv" else None)
    assert mod.find_uv_binary() == "/usr/bin/uv"


def test_find_uv_binary_from_env_override(monkeypatch, tmp_path) -> None:
    uv = tmp_path / "custom-uv"
    uv.write_text("", encoding="utf-8")
    monkeypatch.setenv("OCTOP_UV_BIN", str(uv))
    monkeypatch.setattr(mod.shutil, "which", lambda _name: None)
    assert mod.find_uv_binary() == str(uv)


def test_build_install_commands_prefers_uv(monkeypatch) -> None:
    monkeypatch.setattr(mod, "find_uv_binary", lambda: "/usr/bin/uv")
    cmds = mod.build_install_commands(["pkg>=1"])
    assert cmds[0] == [
        "/usr/bin/uv",
        "pip",
        "install",
        "--python",
        sys.executable,
        "pkg>=1",
    ]
    assert cmds[1][:4] == [sys.executable, "-m", "pip", "install"]


def test_install_packages_noop_when_satisfied() -> None:
    assert mod.install_packages(["pkg"], is_satisfied=lambda: True) == "ready"


def test_install_packages_uses_uv_then_pip(monkeypatch) -> None:
    calls: list[list[str]] = []
    state = {"ready": False}

    class FakeProc:
        def __init__(self, code: int, stderr: str = "") -> None:
            self.returncode = code
            self.stderr = stderr
            self.stdout = ""

    def fake_run(cmd, **_kwargs):  # type: ignore[no-untyped-def]
        calls.append(list(cmd))
        if cmd[0].endswith("uv"):
            state["ready"] = True
            return FakeProc(0)
        return FakeProc(1, "should not reach pip")

    monkeypatch.setattr(mod, "find_uv_binary", lambda: "/usr/bin/uv")
    monkeypatch.setattr(subprocess, "run", fake_run)
    assert mod.install_packages(["pkg>=1"], is_satisfied=lambda: state["ready"]) == "installed"
    assert calls[0][0] == "/usr/bin/uv"


def test_install_packages_bootstraps_pip_on_missing_module(monkeypatch) -> None:
    calls: list[list[str]] = []
    state = {"pip": False, "ready": False}

    class FakeProc:
        def __init__(self, code: int, stderr: str = "") -> None:
            self.returncode = code
            self.stderr = stderr
            self.stdout = ""

    def fake_run(cmd, **_kwargs):  # type: ignore[no-untyped-def]
        calls.append(list(cmd))
        if cmd[:3] == [sys.executable, "-m", "ensurepip"]:
            state["pip"] = True
            return FakeProc(0)
        if cmd[:3] == [sys.executable, "-m", "pip"]:
            if not state["pip"]:
                return FakeProc(1, "No module named pip")
            state["ready"] = True
            return FakeProc(0)
        return FakeProc(1, "unexpected")

    monkeypatch.setattr(mod, "find_uv_binary", lambda: None)
    monkeypatch.setattr(mod, "pip_importable", lambda: state["pip"])
    monkeypatch.setattr(subprocess, "run", fake_run)
    assert mod.install_packages(["pkg>=1"], is_satisfied=lambda: state["ready"]) == "installed"
    assert any(cmd[:3] == [sys.executable, "-m", "ensurepip"] for cmd in calls)


@pytest.mark.parametrize(
    "spec",
    [
        onnx_service._LOCAL_EMBEDDING_SPEC,
        ocr._LOCAL_SPEC,
        ocr._PDF_SPEC,
        opensandbox_deps._OPENSANDBOX_SPEC,
    ],
)
@pytest.mark.parametrize("uv_bin", ["/usr/bin/uv", None])
def test_install_packages_never_requests_octop(monkeypatch, spec, uv_bin) -> None:
    """A failed install must not fall back to resolving ``octop`` (#1964: app downgrade)."""
    calls: list[list[str]] = []

    class FakeProc:
        returncode = 1
        stderr = "network error"
        stdout = ""

    monkeypatch.setattr(mod, "find_uv_binary", lambda: uv_bin)
    monkeypatch.setattr(subprocess, "run", lambda cmd, **_kw: calls.append(list(cmd)) or FakeProc())
    with pytest.raises(RuntimeError, match="Could not install optional Python components"):
        mod.install_packages(spec, is_satisfied=lambda: False)
    install_cmds = [cmd for cmd in calls if "install" in cmd]
    assert install_cmds
    for cmd in install_cmds:
        reqs = cmd[cmd.index("install") + 1 :]
        args = [arg for arg in reqs if not arg.startswith("-") and arg != sys.executable]
        names = {Requirement(arg).name for arg in args}
        assert names == {Requirement(pkg).name for pkg in spec.packages}
        assert "octop" not in names


def test_find_uv_binary_uses_custom_search_paths(monkeypatch, tmp_path) -> None:
    uv = tmp_path / "uv"
    uv.write_text("", encoding="utf-8")
    monkeypatch.setenv("OCTOP_UV_BIN", "")
    monkeypatch.setattr(mod.shutil, "which", lambda _name: None)
    monkeypatch.setattr(mod, "_uv_search_paths", lambda: (uv,))
    assert mod.find_uv_binary() == str(uv)


def test_install_failed_message_hides_shell_commands() -> None:
    msg = mod._install_failed_message("No module named pip")
    assert "pip install" not in msg
    assert "uv sync" not in msg


async def test_async_install_streams_both_outputs_before_exit(monkeypatch, tmp_path) -> None:
    monkeypatch.delattr(mod.os, "set_blocking", raising=False)
    ack = tmp_path / "ack"
    script = (
        "import pathlib, sys, time\n"
        "print('Collecting example', flush=True)\n"
        "while not pathlib.Path(sys.argv[1]).exists(): time.sleep(0.01)\n"
        "sys.stderr.write('Prepared 1 package\\rInstalled 1 package')\n"
    )
    cmd = [sys.executable, "-c", script, str(ack)]
    monkeypatch.setattr(mod, "build_install_commands", lambda _: [cmd])
    lines = []

    def progress(line):
        lines.append(line)
        ack.touch()

    assert (
        await mod.install_packages_async(["example"], timeout=5, on_progress=progress)
        == "installed"
    )
    assert lines == ["Collecting example", "Prepared 1 package", "Installed 1 package"]


def test_install_progress_keeps_draining_after_callback_error() -> None:
    cmd = [
        sys.executable,
        "-c",
        "import sys; print('Collecting'); print('x' * 131072); sys.stdout.write('Installed')",
    ]
    lines = []

    def progress(line: str) -> None:
        if line in {"Collecting", "Installed"}:
            lines.append(line)
            raise RuntimeError("progress listener unavailable")

    assert mod._run_install_command(cmd, timeout=5, on_progress=progress) == (True, "")
    assert lines == ["Collecting", "Installed"]


def test_install_progress_preserves_bounded_error_tail() -> None:
    cmd = [
        sys.executable,
        "-c",
        "import sys; print('x' * 5000, flush=True); sys.exit('No module named pip')",
    ]
    ok, detail = mod._run_install_command(cmd, timeout=5, on_progress=lambda _: None)
    assert not ok and len(detail) == 800
    assert mod._pip_missing_output(detail)


def test_install_progress_deadline_includes_partial_and_silent_output() -> None:
    cmd = [sys.executable, "-u", "-c", "import time; print('partial', end=''); time.sleep(30)"]
    started = time.monotonic()
    result = mod._run_install_command(cmd, timeout=1, on_progress=lambda _: None)
    assert result == (False, "timed out")
    assert time.monotonic() - started < 5
