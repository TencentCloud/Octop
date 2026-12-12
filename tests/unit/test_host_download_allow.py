"""Host absolute path helpers for workspace download / preview."""

from __future__ import annotations

import os
from pathlib import Path

import pytest

from octop.infra.gateway.media.backend_files import (
    _resolve_allowed_abs_path,
    file_url_to_abs_path,
    is_allowed_host_download_abs_path,
    is_allowed_workspace_path,
    is_host_absolute_path,
    resolve_preview_payload,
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


@pytest.mark.skipif(os.name != "posix", reason="POSIX /root home semantics")
def test_linux_root_home_allows_own_workspace_while_blocking_sensitive_paths(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr("octop.infra.gateway.media.backend_files.Path.home", lambda: Path("/root"))
    monkeypatch.setenv("OCTOP_HOME", "/root/.octop")
    ws = Path("/root/.octop/agents/agentA")
    roots = (Path("/root/.octop"),)

    assert is_allowed_workspace_path(
        ".", workspace=ws, control_plane_roots_extra=roots, agent_id="agentA"
    )
    assert is_allowed_workspace_path(
        "AGENTS.md", workspace=ws, control_plane_roots_extra=roots, agent_id="agentA"
    )
    assert is_allowed_host_download_abs_path(
        "/root/.octop/agents/agentA/outbound/report.pdf",
        workspace=ws,
        control_plane_roots_extra=roots,
        agent_id="agentA",
    )
    assert (
        _resolve_allowed_abs_path(
            "/root/.octop/agents/agentA/outbound/img.png",
            workspace=ws,
            control_plane_roots_extra=roots,
            agent_id="agentA",
        )
        is not None
    )

    for denied in (
        "/root/.ssh/id_rsa",
        "~/.ssh/id_rsa",
        "/root/.octop/octop.db",
        "~/.octop/octop.db",
        "/root/.octop/agents/agentB/SOUL.md",
        "/etc/passwd",
    ):
        assert not is_allowed_host_download_abs_path(
            denied,
            workspace=ws,
            control_plane_roots_extra=roots,
            agent_id="agentA",
        )
        assert not is_allowed_workspace_path(
            denied,
            workspace=ws,
            control_plane_roots_extra=roots,
            agent_id="agentA",
        )
        assert (
            _resolve_allowed_abs_path(
                denied,
                workspace=ws,
                control_plane_roots_extra=roots,
                agent_id="agentA",
            )
            is None
        )


@pytest.mark.skipif(os.name != "posix", reason="POSIX /root home semantics")
def test_linux_octop_home_under_root_with_non_root_home(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr("octop.infra.gateway.media.backend_files.Path.home", lambda: Path("/data"))
    monkeypatch.setenv("OCTOP_HOME", "/root/.octop")
    ws = Path("/root/.octop/agents/agentA")
    roots = (Path("/root/.octop"),)

    assert is_allowed_workspace_path(
        ".", workspace=ws, control_plane_roots_extra=roots, agent_id="agentA"
    )
    assert is_allowed_host_download_abs_path(
        "/root/.octop/agents/agentA/outbound/a.txt",
        workspace=ws,
        control_plane_roots_extra=roots,
        agent_id="agentA",
    )
    assert not is_allowed_host_download_abs_path(
        "/root/.ssh/id_rsa",
        workspace=ws,
        control_plane_roots_extra=roots,
        agent_id="agentA",
    )


@pytest.mark.skipif(os.name != "posix", reason="POSIX /root home semantics")
def test_container_slash_home_does_not_bypass_root_denylist(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr("octop.infra.gateway.media.backend_files.Path.home", lambda: Path("/"))
    monkeypatch.setenv("OCTOP_HOME", "/data/.octop")
    ws = tmp_path / "ws"
    ws.mkdir()

    assert not is_allowed_host_download_abs_path("/root/.ssh/id_rsa", workspace=ws)
    assert not is_allowed_host_download_abs_path("/etc/passwd", workspace=ws)


def test_extra_allowed_virtual_roots_for_sandbox_workspaces(tmp_path: Path) -> None:
    ws = tmp_path / "host-ws"
    ws.mkdir()

    assert not is_allowed_host_download_abs_path("/workspace/sub/up.bin", workspace=ws)
    assert is_allowed_host_download_abs_path(
        "/workspace/sub/up.bin",
        workspace=ws,
        extra_allowed_virtual_roots=("/workspace",),
    )
    assert is_allowed_host_download_abs_path(
        "file:///workspace/sub/up.bin",
        workspace=ws,
        extra_allowed_virtual_roots=("/workspace",),
    )
    assert is_allowed_workspace_path(
        "/workspace/sub/up.bin",
        workspace=ws,
        extra_allowed_virtual_roots=("/workspace",),
    )

    for denied in (
        "/workspace/../../etc/passwd",
        "/workspace/../secret.txt",
        "/workspace2/file.txt",
        "/etc/passwd",
        "~/secret.txt",
    ):
        assert not is_allowed_host_download_abs_path(
            denied,
            workspace=ws,
            extra_allowed_virtual_roots=("/workspace",),
        )
        assert not is_allowed_workspace_path(
            denied,
            workspace=ws,
            extra_allowed_virtual_roots=("/workspace",),
        )

    assert not is_allowed_host_download_abs_path(
        "/etc/passwd",
        workspace=ws,
        extra_allowed_virtual_roots=("/", "/etc", "/proc"),
    )


@pytest.mark.asyncio
async def test_resolve_preview_payload_virtual_root_never_falls_back_to_host(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    host_ws = tmp_path / "host-ws"
    host_ws.mkdir()
    called_host_fallback = False

    async def _fail_if_called(*_args: object, **_kwargs: object) -> bytes | None:
        nonlocal called_host_fallback
        called_host_fallback = True
        return b"host-leak"

    monkeypatch.setattr(
        "octop.infra.gateway.media.backend_files._read_host_file_bytes",
        _fail_if_called,
    )

    class _FakeWorkspace:
        workspace_dir = host_ws

        def __init__(self, payload: bytes | None) -> None:
            self.payload = payload
            self.seen: list[str] = []

        async def adownload_bytes(self, path: str) -> bytes | None:
            self.seen.append(path)
            return self.payload

    ws_hit = _FakeWorkspace(b"png-bytes")
    result = await resolve_preview_payload(
        source="/workspace/out/chart.png",
        workspace=ws_hit,  # type: ignore[arg-type]
        host_workspace=host_ws,
        extra_allowed_virtual_roots=("/workspace",),
    )
    assert result == (b"png-bytes", "image/png")
    assert ws_hit.seen == ["/workspace/out/chart.png"]
    assert not called_host_fallback

    ws_miss = _FakeWorkspace(None)
    missed = await resolve_preview_payload(
        source="/workspace/out/missing.png",
        workspace=ws_miss,  # type: ignore[arg-type]
        host_workspace=host_ws,
        extra_allowed_virtual_roots=("/workspace",),
    )
    assert missed is None
    assert not called_host_fallback
