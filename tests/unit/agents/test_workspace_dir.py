"""Unit tests for ``workspace_dir`` (independent of ``root_dir`` for harness)."""

from __future__ import annotations

import os
from pathlib import Path

import pytest

from octop.infra.agents.workspace.dir import (
    _is_host_root_sentinel,
    _path_under,
    agent_facing_workspace_dir_from_config,
    agent_facing_workspace_root,
    agent_host_data_dirs,
    apply_explicit_workspace_dir,
    default_agent_workspace_dir,
    default_workspace_parent_dir,
    harness_workspace_path,
    join_agent_facing,
    resolve_workspace_host_path,
    scoped_workspace_dir_str,
    seed_workspace_dir_on_create,
    workspace_dir_from_config,
)
from octop.infra.utils.host_dirs import host_path_text
from octop.infra.utils.paths import PathLayout


def test_chat_agent_default_uses_the_remote_id_and_a_scoped_root(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    from octop.infra.agents.workspace.dir import (
        default_workspace_for_chat_agent,
        workspace_folder_id,
    )

    monkeypatch.setenv("OCTOP_HOME", str(tmp_path))
    assert workspace_folder_id("bridge:conn:EXPERT1") == "EXPERT1"
    assert default_workspace_for_chat_agent("bridge:conn:EXPERT1") == host_path_text(
        tmp_path / "agents" / "EXPERT1"
    )
    root = tmp_path / "jail"
    scoped = default_workspace_for_chat_agent("bridge:conn:EXPERT1", root_dir=str(root))
    assert scoped == host_path_text(root / ".octop" / "workspaces" / "EXPERT1")


def test_default_workspace_parent_dir_follows_octop_home(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    monkeypatch.setenv("OCTOP_HOME", str(tmp_path))
    assert default_workspace_parent_dir() == host_path_text(tmp_path / "agents")


def _scoped_cfg(root: Path, **extra: object) -> dict:
    return {
        "backend": {
            "type": "local_shell",
            "root_dir": str(root),
            "virtual_mode": True,
        },
        **extra,
    }


def test_scoped_default_persists_agent_facing_path(tmp_path: Path) -> None:
    root = tmp_path / "home"
    root.mkdir()
    paths = PathLayout(tmp_path / "octop-home")
    cfg = _scoped_cfg(root)
    host = seed_workspace_dir_on_create(cfg, paths=paths, agent_id="J1BT2X")
    assert cfg["workspace_dir"] == "/.octop/workspaces/J1BT2X"
    # On-disk tree still lands under the jail root_dir.
    assert host == (root / ".octop" / "workspaces" / "J1BT2X").resolve()
    assert host.is_dir()
    # Host ops map; harness should keep the persisted string as-is.
    assert resolve_workspace_host_path(cfg["workspace_dir"], cfg) == host
    assert Path(cfg["workspace_dir"]) != host
    assert agent_facing_workspace_dir_from_config(cfg) == "/.octop/workspaces/J1BT2X"
    assert (
        agent_facing_workspace_root(
            host,
            root_dir=root,
            virtual_mode=True,
        )
        == "/.octop/workspaces/J1BT2X"
    )
    assert join_agent_facing("/.octop/workspaces/J1BT2X", "inbound/a.zip") == (
        "/.octop/workspaces/J1BT2X/inbound/a.zip"
    )


def test_host_ops_map_octop_workspaces_under_root(tmp_path: Path) -> None:
    root = tmp_path / "home"
    expected = root / ".octop" / "workspaces" / "J1BT2X"
    expected.mkdir(parents=True)
    cfg = _scoped_cfg(root)
    assert resolve_workspace_host_path("/.octop/workspaces/J1BT2X", cfg) == expected.resolve()


def test_user_assigned_workspace_wins(tmp_path: Path) -> None:
    root = tmp_path / "home"
    root.mkdir()
    custom = tmp_path / "custom-ws"
    paths = PathLayout(tmp_path / "octop-home")
    cfg = _scoped_cfg(root, workspace_dir=str(custom))
    host = seed_workspace_dir_on_create(cfg, paths=paths, agent_id="USR1")
    assert cfg["workspace_dir"] == str(custom)
    assert host == custom.resolve()


def test_host_rooted_default_uses_octop_home(tmp_path: Path) -> None:
    paths = PathLayout(tmp_path / ".octop")
    cfg = {
        "backend": {"type": "local_shell", "root_dir": "/", "virtual_mode": True},
    }
    host = seed_workspace_dir_on_create(cfg, paths=paths, agent_id="A1")
    assert cfg["workspace_dir"] == str(host)
    assert host == (tmp_path / ".octop" / "agents" / "A1").resolve()


@pytest.mark.parametrize("root_dir", ["C:/", "C:\\"])
def test_octop_home_drive_root_uses_host_workspace(
    tmp_path: Path,
    root_dir: str,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A drive root on the OCTOP_HOME drive keeps the OCTOP_HOME agents/ layout."""
    paths = PathLayout(tmp_path / ".octop")
    monkeypatch.setenv("OCTOP_HOME", "C:/octop-home")
    cfg = {
        "backend": {
            "type": "local_shell",
            "root_dir": root_dir,
            "virtual_mode": True,
        },
    }
    host = seed_workspace_dir_on_create(cfg, paths=paths, agent_id="WIN1")
    assert cfg["workspace_dir"] == str(host)
    assert host == (tmp_path / ".octop" / "agents" / "WIN1").resolve()
    assert ".octop/workspaces" not in cfg["workspace_dir"].replace("\\", "/")


def test_windows_drive_root_sentinel_matches_octop_home_drive(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("OCTOP_HOME", "C:/octop-home")

    assert _is_host_root_sentinel("C:/")
    assert _is_host_root_sentinel("C:\\")
    assert not _is_host_root_sentinel("D:/")
    assert not _is_host_root_sentinel("d:/")
    # A path below the drive is a scoped jail regardless of the drive.
    assert not _is_host_root_sentinel("C:/data")

    monkeypatch.setenv("OCTOP_HOME", "D:/octop-home")
    assert _is_host_root_sentinel("D:/")
    assert not _is_host_root_sentinel("C:/")


@pytest.mark.skipif(os.name != "nt", reason="Windows drive semantics")
def test_other_drive_root_uses_scoped_workspace(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from octop.infra.agents.workspace import dir as workspace_dir

    paths = PathLayout(Path("C:/octop-home"))
    monkeypatch.setenv("OCTOP_HOME", str(paths.root))
    monkeypatch.setattr(workspace_dir, "_ensure_dir", lambda _path: True)
    cfg = {
        "backend": {"type": "local_shell", "root_dir": "D:/", "virtual_mode": True},
    }

    host = seed_workspace_dir_on_create(cfg, paths=paths, agent_id="WIN2")
    drive_root = Path("D:/").resolve()

    assert cfg["workspace_dir"] == "/.octop/workspaces/WIN2"
    assert host == drive_root / ".octop" / "workspaces" / "WIN2"
    assert resolve_workspace_host_path(cfg["workspace_dir"], cfg) == host
    assert agent_facing_workspace_root(host, root_dir="D:/", virtual_mode=True) == (
        "/.octop/workspaces/WIN2"
    )
    assert _path_under(host, drive_root)
    assert not _path_under(paths.root, drive_root)


def test_harness_workspace_keeps_absolute_persisted_value(tmp_path: Path) -> None:
    root = tmp_path / "home"
    cfg = _scoped_cfg(root, workspace_dir=str(tmp_path / "ws"))
    assert harness_workspace_path(cfg["workspace_dir"], cfg) == tmp_path / "ws"


def test_harness_workspace_maps_non_absolute_persisted_value(tmp_path: Path) -> None:
    """Windows cannot express ``/.octop/workspaces/<id>`` as absolute — host-map it."""
    root = tmp_path / "home"
    cfg = _scoped_cfg(root, workspace_dir=".octop/workspaces/W1N")
    assert harness_workspace_path(cfg["workspace_dir"], cfg) == (
        root / ".octop" / "workspaces" / "W1N"
    )


def test_workspace_dir_from_config_roundtrip(tmp_path: Path) -> None:
    root = tmp_path / "home"
    paths = PathLayout(tmp_path / "octop-home")
    cfg = _scoped_cfg(root)
    host = default_agent_workspace_dir(paths, "RT001", cfg=cfg)
    cfg["workspace_dir"] = scoped_workspace_dir_str("RT001")
    assert workspace_dir_from_config(cfg, paths=paths, agent_id="RT001") == host.resolve()


def test_workspace_dir_from_config_ensure_false_does_not_mkdir(tmp_path: Path) -> None:
    paths = PathLayout(tmp_path / "octop-home")
    missing = tmp_path / "gone" / "YZQ7X4"
    cfg = {"workspace_dir": str(missing)}
    out = workspace_dir_from_config(cfg, paths=paths, agent_id="YZQ7X4", ensure=False)
    assert out == missing.resolve()
    assert not missing.exists()


def test_default_workspace_ensure_false_does_not_mkdir(tmp_path: Path) -> None:
    paths = PathLayout(tmp_path / "octop-home")
    out = default_agent_workspace_dir(paths, "A1", ensure=False)
    assert out == paths.agent_workspace("A1")
    assert not out.exists()


def test_workspace_dir_from_config_falls_back_when_unwritable(tmp_path: Path) -> None:
    paths = PathLayout(tmp_path / "octop-home")
    blocker = tmp_path / "not-a-dir"
    blocker.write_text("x", encoding="utf-8")
    stale = blocker / "YZQ7X4"
    cfg = {"workspace_dir": str(stale)}
    out = workspace_dir_from_config(cfg, paths=paths, agent_id="YZQ7X4")
    assert out == paths.agent_workspace("YZQ7X4")
    assert out.is_dir()
    assert not stale.exists()


def test_default_workspace_falls_back_when_scoped_root_unwritable(tmp_path: Path) -> None:
    paths = PathLayout(tmp_path / "octop-home")
    blocker = tmp_path / "not-a-dir"
    blocker.write_text("x", encoding="utf-8")
    cfg = _scoped_cfg(blocker)
    out = default_agent_workspace_dir(paths, "F46T8Y", cfg=cfg)
    assert out == paths.agent_workspace("F46T8Y")
    assert out.is_dir()


def test_neutralize_unwritable_local_root(tmp_path: Path) -> None:
    from octop.infra.agents.workspace.dir import neutralize_unwritable_local_root

    blocker = tmp_path / "not-a-dir"
    blocker.write_text("x", encoding="utf-8")
    cfg = _scoped_cfg(blocker, workspace_dir="/.octop/workspaces/F46T8Y")
    out = neutralize_unwritable_local_root(cfg)
    assert out["backend"]["root_dir"] == "/"
    writable = tmp_path / "home"
    writable.mkdir()
    keep = neutralize_unwritable_local_root(_scoped_cfg(writable))
    assert keep["backend"]["root_dir"] == str(writable)


def test_apply_explicit_workspace_dir_keeps_host_root_only() -> None:
    host = {"backend": {"type": "local_shell", "root_dir": "/", "virtual_mode": True}}
    apply_explicit_workspace_dir(host, "  /data/work  ")
    assert host["workspace_dir"] == "/data/work"

    omitted = {"backend": {"type": "filesystem", "virtual_mode": True}}
    apply_explicit_workspace_dir(omitted, "/data/work")
    assert omitted["workspace_dir"] == "/data/work"

    scoped = {
        "backend": {"type": "local_shell", "root_dir": "/data/jail", "virtual_mode": True},
        "workspace_dir": "/.octop/workspaces/A1",
    }
    apply_explicit_workspace_dir(scoped, "/data/work")
    assert scoped["workspace_dir"] == "/.octop/workspaces/A1"

    named = {"backend": {"type": "named", "name": "cos"}}
    apply_explicit_workspace_dir(named, "/data/work")
    assert "workspace_dir" not in named

    blank = {"backend": {"type": "local_shell", "root_dir": "/"}}
    apply_explicit_workspace_dir(blank, "  ")
    assert "workspace_dir" not in blank


def test_agent_host_data_dirs_skips_caller_workspace(tmp_path: Path) -> None:
    paths = PathLayout(tmp_path / ".octop")
    chosen = tmp_path / "important"
    chosen.mkdir()
    cfg = {
        "backend": {"type": "local_shell", "root_dir": "/", "virtual_mode": True},
        "workspace_dir": str(chosen),
    }
    removed = agent_host_data_dirs(cfg, paths=paths, agent_id="ag1")
    assert chosen.resolve() not in removed
    assert paths.agent_workspace("ag1").resolve() in removed
