from __future__ import annotations

from types import SimpleNamespace

import pytest

from octop.infra.backup import pg_dump
from octop.infra.errors import ErrorCode, OctopError


def test_require_tool_missing(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(pg_dump.shutil, "which", lambda _name: None)
    with pytest.raises(OctopError, match="pg_dump not found") as raised:
        pg_dump._require_tool("pg_dump")
    assert raised.value.code is ErrorCode.BACKUP_CLIENT_MISSING
    assert raised.value.details["tool"] == "pg_dump"
    assert raised.value.status == 503


def test_dump_postgres_can_exclude_chat_table_data(
    monkeypatch: pytest.MonkeyPatch, tmp_path
) -> None:
    called: list[str] = []
    monkeypatch.setattr(pg_dump, "_require_tool", lambda _name: "pg_dump")

    def fake_run(command, **_kwargs):
        called.extend(command)
        return SimpleNamespace(returncode=0, stderr="", stdout="")

    monkeypatch.setattr(pg_dump.subprocess, "run", fake_run)
    pg_dump.dump_postgres(
        "postgresql://example",
        tmp_path / "backup.dump",
        exclude_table_data=("sessions", "threads"),
    )

    assert called.count("--exclude-table-data") == 2
    assert "sessions" in called
    assert "threads" in called


@pytest.mark.parametrize(
    ("action", "status", "stream"),
    [
        ("dump", 1, "stderr"),
        ("restore", 2, "stdout"),
        ("restore", 1, "stderr"),
        ("restore", 0, "stderr"),
        ("list", 0, "stderr"),
        ("list", 1, "stderr"),
    ],
)
def test_pg_output_decoding_is_independent_of_locale(
    monkeypatch: pytest.MonkeyPatch, tmp_path, action: str, status: int, stream: str
) -> None:
    import subprocess
    import sys

    # Keep the real pipe readers (including the Windows reader threads). The
    # malformed byte makes a strict UTF-8 reader fail even on a UTF-8 host.
    diagnostic = "订单数据".encode() + b"\xff"
    script = (
        f"import sys; sys.{stream}.buffer.write({diagnostic!r}); "
        "print('123; 0 456 TABLE DATA public orders postgres'); "
        f"sys.exit({status})"
    )
    run = subprocess.run

    def stand_in(command, **kwargs):
        return run([sys.executable, "-c", script], **kwargs)

    monkeypatch.setattr(pg_dump.shutil, "which", lambda name: name)
    monkeypatch.setattr(pg_dump.subprocess, "run", stand_in)
    archive = tmp_path / "backup.dump"
    if action == "list":
        assert pg_dump.dump_contains_table_data(archive, "orders")
        assert pg_dump.dump_contains_table_data(archive, "secrets") is (status != 0)
    elif action == "restore" and status < 2:
        pg_dump.restore_postgres("postgresql://example", archive)
    else:
        operation = pg_dump.dump_postgres if action == "dump" else pg_dump.restore_postgres
        with pytest.raises(OctopError, match="订单数据�") as raised:
            operation("postgresql://example", archive)
        assert raised.value.code is ErrorCode.INTERNAL_ERROR
