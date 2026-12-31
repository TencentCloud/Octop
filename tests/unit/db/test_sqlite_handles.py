"""Linux process inspection never opens SQLite or prints raw descriptor targets."""

from __future__ import annotations

import json
import os
import sqlite3
import sys
from contextlib import closing
from pathlib import Path
from types import SimpleNamespace

import pytest
from click.testing import CliRunner

from octop.cli.main import cli
from octop.infra.db import sqlite_handles

_linux = pytest.mark.skipif(
    sys.platform != "linux" or not Path("/proc/self/fd").is_dir(), reason="Linux procfs required"
)


def _probe(*args: str):
    return CliRunner().invoke(cli, ["--json", "doctor", "db", "--pid", str(os.getpid()), *args])


@_linux
def test_live_sqlite_handles_and_unrelated_fds(tmp_path: Path, monkeypatch) -> None:
    home = tmp_path / "private-user"
    home.mkdir()
    monkeypatch.setenv("OCTOP_HOME", str(home))
    db = home / "memory.sqlite"
    other = tmp_path / "secret-token.sqlite"
    other.touch()
    with closing(sqlite3.connect(db)) as conn, other.open("rb"):
        conn.execute("PRAGMA journal_mode=WAL")
        conn.execute("CREATE TABLE sample(id INTEGER)")
        conn.commit()
        result = _probe()
    assert result.exit_code == 0, result.output
    payload = json.loads(result.output)
    assert payload["ok"] and payload["status"] == "ok"
    assert {f["component"] for f in payload["files"]} == {"db", "wal", "shm"}
    assert all(f["generations"] == 1 and f["stale"] == 0 for f in payload["files"])
    assert "private-user" not in result.output
    assert "secret-token" not in result.output


@_linux
def test_deleted_and_replaced_handles_preserve_evidence(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setenv("OCTOP_HOME", str(tmp_path))
    db = tmp_path / "memory.sqlite"
    wal = tmp_path / "memory.sqlite-wal"
    shm = tmp_path / "memory.sqlite-shm"
    unrelated = tmp_path / "second.db"
    for path in (db, wal, shm, unrelated):
        path.write_bytes(b"original")

    def reject_open(*args, **kwargs):
        pytest.fail("Process inspection must never connect to SQLite")

    monkeypatch.setattr(sqlite3, "connect", reject_open)
    with db.open("rb"), wal.open("rb"), shm.open("rb"), unrelated.open("rb"):
        replacement = tmp_path / "replacement"
        replacement.write_bytes(b"new database")
        replacement.replace(db)
        wal.unlink()
        wal.write_bytes(b"new WAL")
        shm.unlink()
        with wal.open("rb"), wal.open("rb"):
            result = _probe("--path", str(db))
            text = CliRunner().invoke(cli, ["doctor", "db", "--pid", str(os.getpid())])
    assert result.exit_code == 1
    payload = json.loads(result.output)
    assert not payload["ok"] and payload["status"] == "stale"
    assert len(payload["files"]) == 3
    files = {f["component"]: f for f in payload["files"]}
    assert files["db"]["stale"] == files["db"]["deleted"] == 1
    assert files["db"]["generations"] == 2
    assert files["wal"]["handles"] == 3
    assert files["wal"]["generations"] == 2
    assert files["wal"]["stale"] == files["wal"]["deleted"] == 1
    assert files["shm"]["deleted"] == 1 and not files["shm"]["path_exists"]
    assert text.exit_code == 1 and "Preserve evidence" in text.output
    assert "--fix" not in text.output and "CORRUPT" not in text.output
    assert db.read_bytes() == b"new database"
    assert wal.read_bytes() == b"new WAL"
    assert not shm.exists()


@_linux
def test_no_match_and_outside_target(tmp_path: Path, monkeypatch) -> None:
    home = tmp_path / "instance"
    home.mkdir()
    monkeypatch.setenv("OCTOP_HOME", str(home))
    (home / "octop.db").touch()
    outside = tmp_path / "other.sqlite"
    outside.touch()
    (home / "linked.sqlite").symlink_to(outside)
    with outside.open("rb"):
        result = _probe()
        assert result.exit_code == 1 and json.loads(result.output)["status"] == "no_match"
        for path in (outside, home / "linked.sqlite"):
            denied = _probe("--path", str(path))
            assert denied.exit_code == 2 and str(outside) not in denied.output


def test_unsupported_platform(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setenv("OCTOP_HOME", str(tmp_path))
    monkeypatch.setattr(sqlite_handles, "sys", SimpleNamespace(platform="darwin"))
    result = _probe()
    assert result.exit_code == 1
    assert json.loads(result.output) == {"ok": False, "status": "unsupported", "files": []}


@_linux
def test_no_procfs_permission(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setenv("OCTOP_HOME", str(tmp_path))
    (tmp_path / "octop.db").touch()
    original = Path.iterdir

    def denied(path):
        if path == Path(f"/proc/{os.getpid()}/fd"):
            raise PermissionError("private details")
        return original(path)

    monkeypatch.setattr(Path, "iterdir", denied)
    result = _probe()
    assert result.exit_code == 1
    assert json.loads(result.output) == {"ok": False, "status": "unavailable", "files": []}


@pytest.mark.parametrize("option", ["--full", "--fix", "--reset", "--yes"])
def test_pid_disallows_integrity_checks_and_fixes(option: str) -> None:
    result = _probe(option)
    assert result.exit_code == 2
    assert "--pid cannot be used" in result.output


@_linux
def test_partial_procfs_access_does_not_claim_success(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setenv("OCTOP_HOME", str(tmp_path))
    db = tmp_path / "octop.db"
    db.touch()
    readlink = os.readlink
    with db.open("rb"), db.open("rb") as unreadable:
        inaccessible = Path(f"/proc/{os.getpid()}/fd/{unreadable.fileno()}")

        def partial(path, *args, **kwargs):
            if path == inaccessible:
                raise PermissionError("secret-token")
            return readlink(path, *args, **kwargs)

        monkeypatch.setattr(os, "readlink", partial)
        result = _probe()
    assert result.exit_code == 1
    assert "secret-token" not in result.output
    payload = json.loads(result.output)
    assert payload["status"] == "incomplete" and not payload["ok"]
    assert payload["files"][0]["handles"] == 1


@_linux
def test_reused_descriptor_is_discarded(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setenv("OCTOP_HOME", str(tmp_path))
    db = tmp_path / "octop.db"
    db.touch()
    readlink = os.readlink
    with db.open("rb") as opened:
        watched = Path(f"/proc/{os.getpid()}/fd/{opened.fileno()}")
        targets = iter([str(db), "/private/another-file"])

        def changed(path, *args, **kwargs):
            if path == watched:
                return next(targets)
            return readlink(path, *args, **kwargs)

        monkeypatch.setattr(os, "readlink", changed)
        result = _probe()
    assert result.exit_code == 1
    assert json.loads(result.output) == {"ok": False, "status": "incomplete", "files": []}
