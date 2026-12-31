"""Workspace I/O path resolution for download / file APIs."""

from __future__ import annotations

import os
from pathlib import Path

import pytest

from octop.api.routers.workspace import (
    _assert_workspace_mutable,
    _guard_workspace_read,
    _workspace_io_path,
    _workspace_virtual_roots,
)
from octop.infra.agents.workspace.dir import (
    assert_authorized_workspace_root,
    assert_backend_not_control_plane,
    assert_safe_workspace_dir,
    is_authorized_workspace_root,
)
from octop.infra.errors import OctopError
from octop.infra.gateway.media.backend_files import (
    is_allowed_host_download_abs_path,
    is_allowed_workspace_path,
)
from octop.infra.utils.paths import PathLayout

posix_only = pytest.mark.skipif(os.name != "posix", reason="POSIX path / symlink semantics")


def test_from_workspace_false_slash_is_host_absolute() -> None:
    abs_path = "/Users/jubaoliang/Desktop/IronMan_PPT/钢铁侠.pptx"
    assert _workspace_io_path(abs_path, from_workspace=False) == abs_path
    assert _workspace_io_path("/logo.png", from_workspace=False) == "/logo.png"


def test_from_workspace_true_slash_is_workspace_relative() -> None:
    assert _workspace_io_path("/logo.png", from_workspace=True) == "logo.png"
    assert _workspace_io_path("/outbound/a.pptx", from_workspace=True) == "outbound/a.pptx"
    assert _workspace_io_path("/", from_workspace=True) == "."


def test_relative_without_slash_always_workspace() -> None:
    assert (
        _workspace_io_path("generated/water-ppt/a.pptx", from_workspace=False)
        == "generated/water-ppt/a.pptx"
    )
    assert (
        _workspace_io_path("generated/water-ppt/a.pptx", from_workspace=True)
        == "generated/water-ppt/a.pptx"
    )


def test_file_url_always_host_absolute() -> None:
    assert (
        _workspace_io_path("file:///Users/me/report.pptx", from_workspace=False)
        == "/Users/me/report.pptx"
    )
    assert (
        _workspace_io_path("file:///Users/me/report.pptx", from_workspace=True)
        == "/Users/me/report.pptx"
    )


def test_default_from_workspace_is_false() -> None:
    assert _workspace_io_path("/Users/me/a.pptx") == "/Users/me/a.pptx"


def test_mutable_host_path_stays_inside_workspace() -> None:
    assert _assert_workspace_mutable("/etc/passwd") == "etc/passwd"


def test_mutable_path_rejects_parent_and_file_url() -> None:
    with pytest.raises(OctopError) as parent:
        _assert_workspace_mutable("../octop.db")
    assert parent.value.code.value == "FORBIDDEN"
    with pytest.raises(OctopError):
        _assert_workspace_mutable("file:///etc/passwd")


def test_read_guard_rejects_parent_and_system_root(tmp_path: Path) -> None:
    with pytest.raises(OctopError):
        _guard_workspace_read("outbound/../../etc/passwd", tmp_path)
    with pytest.raises(OctopError):
        _guard_workspace_read("/etc/passwd", tmp_path)


def test_assert_safe_workspace_dir_blocks_control_plane_and_ancestors(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    octop_root = tmp_path / "home" / ".octop"
    octop_root.mkdir(parents=True)
    paths = PathLayout(octop_root)
    monkeypatch.setenv("OCTOP_IN_CONTAINER", "1")

    for bad in (
        octop_root,
        octop_root.parent,  # ancestor exposing .octop/octop.db
        octop_root / "agents",
        octop_root / "agents" / "other-agent",
        octop_root / "backups",
        octop_root / "workspaces",
        octop_root / "workspaces" / "other-agent",
    ):
        with pytest.raises(OctopError) as exc:
            assert_safe_workspace_dir(str(bad), {}, paths=paths, agent_id="self-agent")
        assert exc.value.code.value == "FORBIDDEN"

    # Own managed directories and unrelated host directories stay allowed.
    assert_safe_workspace_dir(
        str(octop_root / "agents" / "self-agent"), {}, paths=paths, agent_id="self-agent"
    )
    assert_safe_workspace_dir(
        str(octop_root / "workspaces" / "self-agent"), {}, paths=paths, agent_id="self-agent"
    )
    assert_safe_workspace_dir(
        str(tmp_path / "external-project"), {}, paths=paths, agent_id="self-agent"
    )


def test_assert_backend_not_control_plane_blocks_octop_home_root(tmp_path: Path) -> None:
    octop_root = tmp_path / ".octop"
    octop_root.mkdir(parents=True)
    paths = PathLayout(octop_root)

    with pytest.raises(OctopError) as exc:
        assert_backend_not_control_plane(
            {"type": "local_shell", "root_dir": str(octop_root), "virtual_mode": True},
            paths=paths,
            agent_id="self-agent",
        )
    assert exc.value.code.value == "FORBIDDEN"

    # Host root and unrelated roots stay allowed.
    assert_backend_not_control_plane(
        {"type": "local_shell", "root_dir": "/", "virtual_mode": True},
        paths=paths,
        agent_id="self-agent",
    )
    assert_backend_not_control_plane(
        {"type": "local_shell", "root_dir": str(tmp_path / "work"), "virtual_mode": True},
        paths=paths,
        agent_id="self-agent",
    )


def test_control_plane_guard_blocks_even_when_workspace_points_at_octop_home(
    tmp_path: Path,
) -> None:
    octop_root = tmp_path / "user" / ".octop"
    octop_root.mkdir(parents=True)
    db_file = octop_root / "octop.db"
    db_file.write_bytes(b"sqlite")

    # Misconfigured workspace == OCTOP_HOME: both relative and absolute paths must be denied.
    assert not is_allowed_workspace_path(
        "octop.db", workspace=octop_root, control_plane_roots_extra=(octop_root,)
    )
    assert not is_allowed_host_download_abs_path(
        str(db_file), workspace=octop_root, control_plane_roots_extra=(octop_root,)
    )
    # Ancestor workspace == parent of OCTOP_HOME: relative `.octop/octop.db` must be denied.
    assert not is_allowed_workspace_path(
        ".octop/octop.db", workspace=octop_root.parent, control_plane_roots_extra=(octop_root,)
    )

    # Own agent workspace allows its own files, denies sibling agent and control-plane files.
    own_ws = octop_root / "agents" / "agentA"
    own_ws.mkdir(parents=True)
    assert is_allowed_workspace_path(
        "notes.md",
        workspace=own_ws,
        control_plane_roots_extra=(octop_root,),
        agent_id="agentA",
    )
    assert not is_allowed_host_download_abs_path(
        str(octop_root / "agents" / "agentB" / "SOUL.md"),
        workspace=own_ws,
        control_plane_roots_extra=(octop_root,),
        agent_id="agentA",
    )


@posix_only
def test_workspace_guard_blocks_symlink_escape_to_control_plane(tmp_path: Path) -> None:
    octop_root = tmp_path / ".octop"
    own_ws = octop_root / "agents" / "agentA"
    own_ws.mkdir(parents=True)
    db_file = octop_root / "octop.db"
    db_file.write_bytes(b"secret")
    link = own_ws / "leak.db"
    link.symlink_to(db_file)

    assert not is_allowed_workspace_path(
        "leak.db",
        workspace=own_ws,
        control_plane_roots_extra=(octop_root,),
        agent_id="agentA",
    )
    with pytest.raises(OctopError) as exc:
        _guard_workspace_read(
            "leak.db",
            own_ws,
            control_plane_roots_extra=(octop_root,),
            agent_id="agentA",
        )
    assert exc.value.code.value == "FORBIDDEN"


def test_is_authorized_workspace_root_enforces_server_default_or_user_root(
    tmp_path: Path,
) -> None:
    octop_root = tmp_path / "home" / ".octop"
    octop_root.mkdir(parents=True)
    paths = PathLayout(octop_root)
    own_ws = octop_root / "agents" / "agentA"
    own_ws.mkdir(parents=True)
    own_legacy_ws = octop_root / "workspaces" / "agentA"
    own_legacy_ws.mkdir(parents=True)
    other_user_dir = tmp_path / "other-user"
    other_user_dir.mkdir()
    user_root = tmp_path / "alice-root"
    user_project = user_root / "proj"
    user_project.mkdir(parents=True)
    scoped_root = tmp_path / "scoped-jail"
    scoped_ws = scoped_root / ".octop" / "workspaces" / "agentA"
    scoped_ws.mkdir(parents=True)
    scoped_cfg = {
        "backend": {"type": "local_shell", "root_dir": str(scoped_root), "virtual_mode": True},
        "workspace_dir": "/.octop/workspaces/agentA",
    }

    # Without allowed_root: server-assigned dirs (and scoped server-assigned dir) pass; arbitrary dirs fail.
    assert is_authorized_workspace_root(own_ws, {}, paths=paths, agent_id="agentA")
    assert is_authorized_workspace_root(own_legacy_ws, {}, paths=paths, agent_id="agentA")
    assert is_authorized_workspace_root(scoped_ws, scoped_cfg, paths=paths, agent_id="agentA")
    assert not is_authorized_workspace_root(other_user_dir, {}, paths=paths, agent_id="agentA")
    assert not is_authorized_workspace_root(user_project, {}, paths=paths, agent_id="agentA")
    assert not is_authorized_workspace_root(octop_root, {}, paths=paths, agent_id="agentA")
    assert not is_authorized_workspace_root(octop_root.parent, {}, paths=paths, agent_id="agentA")
    assert not is_authorized_workspace_root(
        octop_root / "agents" / "agentB", {}, paths=paths, agent_id="agentA"
    )
    with pytest.raises(OctopError) as exc:
        assert_authorized_workspace_root(other_user_dir, {}, paths=paths, agent_id="agentA")
    assert exc.value.code.value == "FORBIDDEN"

    # With allowed_root: paths inside allowed_root AND server-assigned dirs pass; outside fails.
    assert is_authorized_workspace_root(
        user_project, {}, paths=paths, agent_id="agentA", allowed_root=str(user_root)
    )
    assert is_authorized_workspace_root(
        own_ws, {}, paths=paths, agent_id="agentA", allowed_root=str(user_root)
    )
    assert not is_authorized_workspace_root(
        other_user_dir, {}, paths=paths, agent_id="agentA", allowed_root=str(user_root)
    )
    # Scoped root outside allowed_root is rejected.
    assert not is_authorized_workspace_root(
        scoped_ws, scoped_cfg, paths=paths, agent_id="agentA", allowed_root=str(user_root)
    )
    # Even if allowed_root is an ancestor of OCTOP_HOME, control-plane paths remain blocked.
    assert not is_authorized_workspace_root(
        octop_root, {}, paths=paths, agent_id="agentA", allowed_root=str(octop_root.parent)
    )
    assert not is_authorized_workspace_root(
        octop_root.parent, {}, paths=paths, agent_id="agentA", allowed_root=str(octop_root.parent)
    )


@posix_only
def test_is_authorized_workspace_root_rejects_symlinked_agent_dir(tmp_path: Path) -> None:
    octop_root = tmp_path / "home" / ".octop"
    (octop_root / "agents").mkdir(parents=True)
    paths = PathLayout(octop_root)
    outside = tmp_path / "outside-target"
    outside.mkdir()
    swapped = octop_root / "agents" / "agentA"
    swapped.symlink_to(outside)

    assert not is_authorized_workspace_root(swapped, {}, paths=paths, agent_id="agentA")


@posix_only
def test_linux_root_and_overridden_home_workspace_authorization(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    octop_root = Path("/root/.octop")
    paths = PathLayout(octop_root)
    own_ws = octop_root / "agents" / "agentA"
    monkeypatch.setenv("OCTOP_HOME", str(octop_root))

    # 1) Typical Linux root deployment: HOME=/root, OCTOP_HOME=/root/.octop.
    monkeypatch.setattr("octop.infra.utils.host_dirs.Path.home", lambda: Path("/root"))
    assert is_authorized_workspace_root(own_ws, {}, paths=paths, agent_id="agentA")
    assert not is_authorized_workspace_root(Path("/root"), {}, paths=paths, agent_id="agentA")
    assert not is_authorized_workspace_root(octop_root, {}, paths=paths, agent_id="agentA")
    assert not is_authorized_workspace_root(
        octop_root / "agents" / "agentB", {}, paths=paths, agent_id="agentA"
    )

    # 2) OCTOP_HOME=/root/.octop while HOME is overridden (e.g. /data).
    monkeypatch.setattr("octop.infra.utils.host_dirs.Path.home", lambda: Path("/data"))
    assert_safe_workspace_dir(str(own_ws), {}, paths=paths, agent_id="agentA")
    assert is_authorized_workspace_root(own_ws, {}, paths=paths, agent_id="agentA")
    with pytest.raises(OctopError):
        assert_safe_workspace_dir("/root/.ssh", {}, paths=paths, agent_id="agentA")


def test_workspace_virtual_roots_extraction() -> None:
    from types import SimpleNamespace

    docker_ws = SimpleNamespace(
        workspace_dir=Path("/tmp/host-ws"),
        backend=SimpleNamespace(sandbox_fs=True, _workspace_root="/workspace"),
    )
    assert _workspace_virtual_roots(docker_ws) == ("/workspace",)

    cube_ws = SimpleNamespace(
        workspace_dir=Path("/tmp/host-ws"),
        backend=SimpleNamespace(sandbox_fs=True, sandbox_workspace_dir="/workspace"),
    )
    assert _workspace_virtual_roots(cube_ws) == ("/workspace",)

    composite_ws = SimpleNamespace(
        workspace_dir=Path("/tmp/host-ws"),
        backend=SimpleNamespace(
            default=SimpleNamespace(sandbox_fs=True, _workspace_root="/workspace")
        ),
    )
    assert _workspace_virtual_roots(composite_ws) == ("/workspace",)

    local_ws = SimpleNamespace(
        workspace_dir=Path("/tmp/host-ws"),
        backend=SimpleNamespace(sandbox_fs=False, _workspace_root="/tmp/host-ws"),
    )
    assert _workspace_virtual_roots(local_ws) == ()
