"""Host absolute path helpers for workspace download / preview."""

from __future__ import annotations

from pathlib import Path

import pytest

from octop.infra.gateway.media.backend_files import (
    file_url_to_abs_path,
    is_allowed_host_download_abs_path,
    is_allowed_workspace_path,
    is_host_absolute_path,
)


@pytest.mark.parametrize(
    ("path", "expected"),
    [
        ("/Users/me/Desktop/a.pptx", True),
        ("/outbound/a.pptx", True),
        ("~/.octop/octop.db", True),
        ("~", True),
        ("outbound/a.pptx", False),
        ("file:///tmp/x", True),
        (r"C:\Users\me\a.pptx", True),
        (r"\\server\share\a.pptx", True),
        ("", False),
    ],
)
def test_is_host_absolute_path(path: str, expected: bool) -> None:
    assert is_host_absolute_path(path) is expected


def test_allowed_host_download_under_workspace(tmp_path: Path) -> None:
    ws = tmp_path / "workspace"
    target = ws / "outbound" / "a.pptx"
    target.parent.mkdir(parents=True)
    target.write_bytes(b"x")
    assert is_allowed_host_download_abs_path(str(target), workspace=ws) is True


def test_allowed_host_download_desktop_style(tmp_path: Path) -> None:
    desktop = tmp_path / "Desktop" / "deck.pptx"
    desktop.parent.mkdir(parents=True)
    desktop.write_bytes(b"PK")
    # Outside workspace but not a system root — tool send_file paths.
    assert is_allowed_host_download_abs_path(str(desktop), workspace=tmp_path / "ws") is True


def test_denied_host_download_etc(tmp_path: Path) -> None:
    assert is_allowed_host_download_abs_path("/etc/passwd", workspace=tmp_path) is False


def test_root_home_workspace_listing_allowed(monkeypatch: pytest.MonkeyPatch) -> None:
    """Default data dir of a root process is ``/root/.octop/agents/<id>``.

    The ``/root`` denylist must not 403 that tree. Secrets beside it stay denied.
    """
    if not Path("/root").is_dir():
        pytest.skip("/root not available")
    monkeypatch.setenv("HOME", "/root")
    monkeypatch.setenv("USERPROFILE", "/root")
    monkeypatch.setenv("OCTOP_HOME", "/root/.octop")
    workspace = Path("/root/.octop/agents/agentA")
    roots = (Path("/root/.octop"),)
    assert (
        is_allowed_workspace_path(
            ".",
            workspace=workspace,
            control_plane_roots_extra=roots,
            agent_id="agentA",
        )
        is True
    )
    assert (
        is_allowed_workspace_path(
            "SOUL.md",
            workspace=workspace,
            control_plane_roots_extra=roots,
            agent_id="agentA",
        )
        is True
    )
    soul = workspace / "SOUL.md"
    assert (
        is_allowed_host_download_abs_path(
            str(soul),
            workspace=workspace,
            control_plane_roots_extra=roots,
            agent_id="agentA",
        )
        is True
    )
    assert (
        is_allowed_host_download_abs_path(
            "/root/.ssh/id_rsa",
            workspace=workspace,
            control_plane_roots_extra=roots,
            agent_id="agentA",
        )
        is False
    )
    assert (
        is_allowed_host_download_abs_path(
            "/root/.octop/octop.db",
            workspace=workspace,
            control_plane_roots_extra=roots,
            agent_id="agentA",
        )
        is False
    )


@pytest.mark.parametrize(
    "host_path",
    [
        "/root/.ssh/id_rsa",
        "/var/log/system.log",
        "/Users/otheruser/secret.txt",
        "/home/otheruser/secret.txt",
        "~/.octop/octop.db",
        "~/.ssh/id_rsa",
        "~nonexistent_octop_user_xyz/secret.txt",
    ],
)
def test_denied_host_download_outside_allowlist(tmp_path: Path, host_path: str) -> None:
    ws = tmp_path / "workspace"
    ws.mkdir()
    assert is_allowed_host_download_abs_path(host_path, workspace=ws) is False


def test_denied_control_plane_home_outside_workspace(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    home = tmp_path / "octop-home"
    monkeypatch.setenv("OCTOP_HOME", str(home))
    workspace = home / "agents" / "MINE"
    workspace.mkdir(parents=True)
    own = workspace / "SOUL.md"
    own.write_text("me", encoding="utf-8")
    database = home / "octop.db"
    database.write_bytes(b"db")
    other = home / "agents" / "OTHER" / "SOUL.md"
    other.parent.mkdir(parents=True)
    other.write_text("other", encoding="utf-8")

    assert is_allowed_host_download_abs_path(str(own), workspace=workspace) is True
    assert is_allowed_host_download_abs_path(str(database), workspace=workspace) is False
    assert is_allowed_host_download_abs_path(str(other), workspace=workspace) is False


def test_denied_harness_browser(tmp_path: Path) -> None:
    path = tmp_path / ".harness-browser" / "screenshots" / "x.png"
    path.parent.mkdir(parents=True)
    path.write_bytes(b"x")
    assert is_allowed_host_download_abs_path(str(path), workspace=tmp_path) is False


def test_denied_octop_browser(tmp_path: Path) -> None:
    path = tmp_path / ".octop-browser" / "screenshots" / "x.png"
    path.parent.mkdir(parents=True)
    path.write_bytes(b"x")
    assert is_allowed_host_download_abs_path(str(path), workspace=tmp_path) is False


def test_file_url_windows_drive_decodes_unicode() -> None:
    """file:///C:/… must unquote and match native Path form (Windows CI)."""
    url = "file:///C:/Users/me/out/%E4%BF%9D%E6%8A%A4.pptx"
    assert file_url_to_abs_path(url) == str(Path("C:/Users/me/out/保护.pptx"))
