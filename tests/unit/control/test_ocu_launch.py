"""Linux computer use targets the desktop the remote desktop page shows."""

from __future__ import annotations

import socket
import sys
import tempfile
from pathlib import Path

import pytest

from octop.infra.control import computer_use as cu
from octop.infra.control import ocu_launch


@pytest.fixture
def virtual_desktop(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> dict[str, str]:
    """An Octop home whose virtual desktop runs on :99 with a live session bus."""
    home = tmp_path / "octop"
    (home / "desktop").mkdir(parents=True)
    (home / "desktop" / "desktop.env").write_text(
        "export DISPLAY=:99\nexport OCTOP_DESKTOP_DISPLAY=:99\n", encoding="utf-8"
    )
    dbus_env = tmp_path / "octop-desktop-dbus-env"
    dbus_env.write_text(
        'export DBUS_SESSION_BUS_ADDRESS="unix:path=/tmp/dbus-abc,guid=1"\n'
        'export DBUS_SESSION_BUS_PID="42"\n',
        encoding="utf-8",
    )
    runtime_dir = tmp_path / "runtime-octop-desktop"
    runtime_dir.mkdir()
    monkeypatch.setattr(ocu_launch, "DESKTOP_DBUS_ENV_FILE", dbus_env)
    monkeypatch.setattr(ocu_launch, "DESKTOP_RUNTIME_DIR", runtime_dir)
    monkeypatch.setattr(ocu_launch, "display_socket_exists", lambda d: d == ":99")
    return {"OCTOP_HOME": str(home), "PATH": "/usr/bin", "HOME": str(tmp_path)}


def test_headless_server_uses_virtual_desktop(virtual_desktop: dict[str, str]) -> None:
    env = ocu_launch.desktop_env(virtual_desktop)
    assert env["DISPLAY"] == ":99"
    assert env["DBUS_SESSION_BUS_ADDRESS"] == "unix:path=/tmp/dbus-abc,guid=1"
    assert env["XDG_RUNTIME_DIR"].endswith("runtime-octop-desktop")
    assert env["PATH"] == "/usr/bin"
    assert ocu_launch.target_desktop(virtual_desktop) == (":99", True)


def test_resized_virtual_display_is_read_from_desktop_env(
    virtual_desktop: dict[str, str], monkeypatch: pytest.MonkeyPatch
) -> None:
    env_file = Path(virtual_desktop["OCTOP_HOME"]) / "desktop" / "desktop.env"
    env_file.write_text('DISPLAY=":7"\n', encoding="utf-8")
    monkeypatch.setattr(ocu_launch, "display_socket_exists", lambda d: d == ":7")
    assert ocu_launch.target_desktop(virtual_desktop) == (":7", True)


def test_own_desktop_session_wins(virtual_desktop: dict[str, str]) -> None:
    environ = {**virtual_desktop, "DISPLAY": ":0", "DBUS_SESSION_BUS_ADDRESS": "unix:mine"}
    env = ocu_launch.desktop_env(environ)
    assert env["DISPLAY"] == ":0"
    assert env["DBUS_SESSION_BUS_ADDRESS"] == "unix:mine"
    assert ocu_launch.target_desktop(environ) == (":0", False)


def test_no_desktop_leaves_env_alone(
    virtual_desktop: dict[str, str], monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(ocu_launch, "display_socket_exists", lambda _d: False)
    assert ocu_launch.target_desktop(virtual_desktop) == (None, False)
    assert ocu_launch.desktop_env(virtual_desktop) == virtual_desktop


def test_main_execs_runtime_with_desktop_env(
    virtual_desktop: dict[str, str], monkeypatch: pytest.MonkeyPatch
) -> None:
    calls: list[tuple[str, list[str], dict[str, str]]] = []
    monkeypatch.setattr(ocu_launch.os, "environ", virtual_desktop)
    monkeypatch.setattr(ocu_launch, "_virtual_desktop_owned_by_root", lambda: False)
    monkeypatch.setattr(
        ocu_launch.os, "execvpe", lambda file, args, env: calls.append((file, args, env))
    )
    ocu_launch.main([])
    assert calls[0][0] == "open-computer-use"
    assert calls[0][1] == ["open-computer-use", "mcp"]
    assert calls[0][2]["DISPLAY"] == ":99"


@pytest.mark.skipif(sys.platform == "win32", reason="sudo elevation is Unix only")
def test_main_elevates_via_sudo_for_root_virtual_desktop(
    virtual_desktop: dict[str, str], monkeypatch: pytest.MonkeyPatch
) -> None:
    calls: list[tuple[str, list[str], dict[str, str]]] = []
    environ = {**virtual_desktop, "OPEN_COMPUTER_USE_DISABLE_APP_AGENT_PROXY": "1"}
    monkeypatch.setattr(ocu_launch.os, "environ", environ)
    monkeypatch.setattr(ocu_launch.os, "geteuid", lambda: 1000)
    monkeypatch.setattr(ocu_launch, "_virtual_desktop_owned_by_root", lambda: True)
    monkeypatch.setattr(ocu_launch, "_can_sudo_noninteractive", lambda _s: True)
    monkeypatch.setattr(
        ocu_launch.shutil,
        "which",
        lambda cmd, path=None: (
            "/usr/bin/sudo" if cmd == "sudo" else "/home/me/.local/bin/open-computer-use"
        ),
    )
    monkeypatch.setattr(
        ocu_launch.os, "execvpe", lambda file, args, env: calls.append((file, args, env))
    )
    ocu_launch.main(["mcp"])
    assert len(calls) == 1
    file, argv, _env = calls[0]
    assert file == "/usr/bin/sudo"
    assert argv[:3] == ["/usr/bin/sudo", "-n", "env"]
    assert "HOME=/root" in argv
    assert "DISPLAY=:99" in argv
    assert "DBUS_SESSION_BUS_ADDRESS=unix:path=/tmp/dbus-abc,guid=1" in argv
    assert "OPEN_COMPUTER_USE_DISABLE_APP_AGENT_PROXY=1" in argv
    assert argv[-2:] == ["/home/me/.local/bin/open-computer-use", "mcp"]


@pytest.mark.skipif(sys.platform == "win32", reason="sudo elevation is Unix only")
def test_main_falls_back_when_sudo_unavailable(
    virtual_desktop: dict[str, str], monkeypatch: pytest.MonkeyPatch
) -> None:
    calls: list[tuple[str, list[str], dict[str, str]]] = []
    monkeypatch.setattr(ocu_launch.os, "environ", virtual_desktop)
    monkeypatch.setattr(ocu_launch.os, "geteuid", lambda: 1000)
    monkeypatch.setattr(ocu_launch, "_virtual_desktop_owned_by_root", lambda: True)
    monkeypatch.setattr(ocu_launch, "_can_sudo_noninteractive", lambda _s: False)
    monkeypatch.setattr(
        ocu_launch.shutil,
        "which",
        lambda cmd, path=None: (
            "/usr/bin/sudo" if cmd == "sudo" else "/home/me/.local/bin/open-computer-use"
        ),
    )
    monkeypatch.setattr(
        ocu_launch.os, "execvpe", lambda file, args, env: calls.append((file, args, env))
    )
    ocu_launch.main(["mcp"])
    assert calls[0][0] == "open-computer-use"
    assert calls[0][1] == ["open-computer-use", "mcp"]


def test_linux_spec_starts_through_launcher(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(cu, "_platform", lambda: "linux")
    monkeypatch.setenv("OCTOP_HOME", "/data/.octop")
    monkeypatch.setenv("DISPLAY", ":0")
    monkeypatch.delenv("XAUTHORITY", raising=False)
    spec = cu.ocu_mcp_spec()
    assert spec["transport"] == "stdio"
    assert spec["command"] == sys.executable
    assert spec["args"] == ["-m", "octop.infra.control.ocu_launch", "mcp"]
    assert spec["env"]["OPEN_COMPUTER_USE_DISABLE_APP_AGENT_PROXY"] == "1"
    # PathLayout resolves the home with the host's path rules (backslashes on Windows).
    assert spec["env"]["OCTOP_HOME"] == str(Path("/data/.octop"))
    # The MCP client drops the parent environment; Octop's own session goes along.
    assert spec["env"]["DISPLAY"] == ":0"
    assert "XAUTHORITY" not in spec["env"]


def test_linux_status_names_the_remote_desktop(
    virtual_desktop: dict[str, str], tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    service = tmp_path / "org.a11y.Bus.service"
    service.write_text("[D-BUS Service]\n", encoding="utf-8")
    monkeypatch.setattr(cu, "_A11Y_BUS_SERVICE", service)
    monkeypatch.setattr(cu, "_platform", lambda: "linux")
    monkeypatch.setattr(cu.os, "environ", virtual_desktop)
    monkeypatch.setattr(cu, "locate_connector_binary", lambda _kind: "/usr/bin/open-computer-use")
    monkeypatch.setattr(
        cu,
        "_run",
        lambda *_a: cu.subprocess.CompletedProcess([], 0, stdout="1.1.7\n", stderr=""),
    )
    status = cu.computer_use_status()
    assert status.display == ":99"
    assert status.remote_desktop is True
    assert status.missing_components == []
    assert status.ready


def test_linux_status_without_desktop_or_atspi(
    virtual_desktop: dict[str, str], tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(cu, "_A11Y_BUS_SERVICE", tmp_path / "missing.service")
    monkeypatch.setattr(cu, "_platform", lambda: "linux")
    monkeypatch.setattr(cu.os, "environ", virtual_desktop)
    monkeypatch.setattr(ocu_launch, "display_socket_exists", lambda _d: False)
    monkeypatch.setattr(cu, "locate_connector_binary", lambda _kind: None)
    status = cu.computer_use_status()
    assert status.display is None
    assert status.remote_desktop is None
    assert status.missing_components == ["desktop", "at-spi2-core"]
    assert not status.ready


def _pick(environ: dict[str, str], target: str) -> None:
    path = Path(environ["OCTOP_HOME"]) / "desktop" / ocu_launch.TARGET_FILE
    path.write_text(f'{{"target": "{target}"}}', encoding="utf-8")


def test_both_desktops_are_offered(virtual_desktop: dict[str, str]) -> None:
    environ = {**virtual_desktop, "DISPLAY": ":0"}
    assert ocu_launch.available_desktops(environ) == {"local": ":0", "remote": ":99"}
    assert ocu_launch.read_target(environ) is None


def test_picked_remote_desktop_wins_over_own_session(virtual_desktop: dict[str, str]) -> None:
    environ = {**virtual_desktop, "DISPLAY": ":0", "DBUS_SESSION_BUS_ADDRESS": "unix:mine"}
    _pick(environ, "remote")
    env = ocu_launch.desktop_env(environ)
    assert env["DISPLAY"] == ":99"
    assert env["DBUS_SESSION_BUS_ADDRESS"] == "unix:path=/tmp/dbus-abc,guid=1"


def test_picked_desktop_down_never_falls_back(
    virtual_desktop: dict[str, str], monkeypatch: pytest.MonkeyPatch
) -> None:
    environ = {**virtual_desktop, "DISPLAY": ":0"}
    _pick(environ, "remote")
    monkeypatch.setattr(ocu_launch, "display_socket_exists", lambda _d: False)
    assert ocu_launch.target_desktop(environ) == (None, False)
    assert "DISPLAY" not in ocu_launch.desktop_env(environ)


def test_bad_target_file_means_automatic(virtual_desktop: dict[str, str]) -> None:
    _pick(virtual_desktop, "elsewhere")
    assert ocu_launch.read_target(virtual_desktop) is None
    assert ocu_launch.target_desktop(virtual_desktop) == (":99", True)


def test_set_target_feeds_status(
    virtual_desktop: dict[str, str], tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    environ = {**virtual_desktop, "DISPLAY": ":0"}
    monkeypatch.setattr(cu, "_platform", lambda: "linux")
    monkeypatch.setattr(cu.os, "environ", environ)
    monkeypatch.setattr(cu, "_A11Y_BUS_SERVICE", tmp_path / "missing.service")
    monkeypatch.setattr(cu, "_streamed_displays", lambda: {":99"})
    monkeypatch.setattr(cu, "locate_connector_binary", lambda _kind: None)
    cu.set_target("remote")
    status = cu.computer_use_status()
    assert status.target == "remote"
    assert status.display == ":99" and status.remote_desktop is True
    assert status.desktops == [
        {"id": "local", "display": ":0", "connected": False},
        {"id": "remote", "display": ":99", "connected": True},
    ]


def test_remote_desktop_page_follows_remote_pick(
    virtual_desktop: dict[str, str], monkeypatch: pytest.MonkeyPatch
) -> None:
    environ = {**virtual_desktop, "DISPLAY": ":0"}
    monkeypatch.setattr(cu, "_platform", lambda: "linux")
    monkeypatch.setattr(cu.os, "environ", environ)
    assert cu.picked_remote_display() is None
    _pick(environ, "local")
    assert cu.picked_remote_display() is None
    _pick(environ, "remote")
    assert cu.picked_remote_display() == ":99"
    monkeypatch.setattr(cu, "_platform", lambda: "macos")
    assert cu.picked_remote_display() is None


def test_remote_pick_drops_this_computers_session(
    virtual_desktop: dict[str, str], tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    environ = {
        **virtual_desktop,
        "DISPLAY": ":0",
        "XAUTHORITY": "/home/me/.Xauthority",
        "DBUS_SESSION_BUS_ADDRESS": "unix:mine",
        "XDG_RUNTIME_DIR": "/run/user/1000",
    }
    _pick(environ, "remote")
    # The remote desktop's bus file is not written yet: no fallback to ours.
    monkeypatch.setattr(ocu_launch, "DESKTOP_DBUS_ENV_FILE", tmp_path / "missing")
    monkeypatch.setattr(ocu_launch, "DESKTOP_RUNTIME_DIR", tmp_path / "missing-dir")
    env = ocu_launch.desktop_env(environ)
    assert env["DISPLAY"] == ":99"
    for key in ("XAUTHORITY", "DBUS_SESSION_BUS_ADDRESS", "XDG_RUNTIME_DIR"):
        assert key not in env


def test_picked_desktop_down_drops_session_env(
    virtual_desktop: dict[str, str], monkeypatch: pytest.MonkeyPatch
) -> None:
    environ = {**virtual_desktop, "DISPLAY": ":0", "DBUS_SESSION_BUS_ADDRESS": "unix:mine"}
    _pick(environ, "remote")
    monkeypatch.setattr(ocu_launch, "display_socket_exists", lambda _d: False)
    env = ocu_launch.desktop_env(environ)
    assert "DISPLAY" not in env and "DBUS_SESSION_BUS_ADDRESS" not in env


@pytest.mark.skipif(sys.platform == "win32", reason="X11 sockets are Unix only")
def test_stale_x11_socket_is_not_a_desktop(
    monkeypatch: pytest.MonkeyPatch, request: pytest.FixtureRequest
) -> None:
    real_path = ocu_launch.Path
    # A socket path holds about 100 characters, less than ``tmp_path`` on macOS.
    short_dir = tempfile.TemporaryDirectory(dir="/tmp")
    request.addfinalizer(short_dir.cleanup)
    sock_dir = real_path(short_dir.name)
    monkeypatch.setattr(
        ocu_launch,
        "Path",
        lambda p: real_path(str(p).replace("/tmp/.X11-unix", str(sock_dir))),
    )
    assert not ocu_launch.display_socket_exists(":5")
    stale = sock_dir / "X5"
    stale.write_text("", encoding="utf-8")  # left behind by a dead server
    assert not ocu_launch.display_socket_exists(":5")
    stale.unlink()
    with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as server:
        server.bind(str(stale))
        server.listen(1)
        assert ocu_launch.display_socket_exists(":5")


def test_display_matching_virtual_desktop_still_treated_as_virtual(
    virtual_desktop: dict[str, str],
) -> None:
    """Headed browser setup sets DISPLAY=:99 and its own XDG_RUNTIME_DIR;
    ocu_launch must still treat :99 as the virtual desktop, not a local session.
    """
    environ = {
        **virtual_desktop,
        "DISPLAY": ":99",
        "XDG_RUNTIME_DIR": "/tmp/runtime-octop-browser-1000",
    }
    assert ocu_launch.available_desktops(environ) == {"remote": ":99"}
    assert ocu_launch.target_desktop(environ) == (":99", True)
    env = ocu_launch.desktop_env(environ)
    assert env["DISPLAY"] == ":99"
    assert env["DBUS_SESSION_BUS_ADDRESS"] == "unix:path=/tmp/dbus-abc,guid=1"
    assert env["XDG_RUNTIME_DIR"] == str(ocu_launch.DESKTOP_RUNTIME_DIR)
