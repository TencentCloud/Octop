"""tests/unit/test_logging.py

Covers the daily-rotation + retention logging strategy in ``octop.infra.server``:
the log path lives under ``~/.octop/logs`` and stale rotated files are purged.
"""

from __future__ import annotations

import asyncio
import gzip
import logging
import os
import re
import time
from concurrent.futures import ThreadPoolExecutor
from logging.handlers import TimedRotatingFileHandler
from pathlib import Path
from threading import Event
from unittest.mock import AsyncMock, Mock

import pytest

from octop.infra.server import (
    DEFAULT_LOG_MAX_BYTES,
    OctopServer,
    SizeTimedRotatingFileHandler,
    _attach_log_handler,
    _build_log_handler,
    _dated_log_namer,
    _migrate_legacy_rotated_logs,
    _parse_log_compress,
    _parse_log_max_bytes,
    _purge_stale_logs,
    delaycompress_rotated_logs,
    gzip_rotated_log,
)


@pytest.fixture(autouse=True)
def _isolate_root_logger(monkeypatch) -> None:
    """Restore the global root/uvicorn loggers so tests never leak handlers/levels."""
    root = logging.getLogger()
    saved_root_handlers = list(root.handlers)
    saved_root_level = root.level
    saved_child = {
        name: list(logging.getLogger(name).handlers)
        for name in ("uvicorn", "uvicorn.access", "uvicorn.error")
    }
    servers = []
    setup_logging = OctopServer._setup_logging

    def track_setup(server):
        servers.append(server)
        setup_logging(server)

    monkeypatch.setattr(OctopServer, "_setup_logging", track_setup)
    yield
    for server in servers:
        server._close_logging()
    root.handlers = saved_root_handlers
    root.setLevel(saved_root_level)
    for name, handlers in saved_child.items():
        logging.getLogger(name).handlers = handlers


def _stale_path(log_dir: Path, name: str, age_days: int) -> Path:
    """Create a rotated log file with an mtime shifted ``age_days`` into the past."""
    path = log_dir / name
    path.write_text("old\n", encoding="utf-8")
    past = time.time() - age_days * 86400
    os.utime(path, (past, past))
    return path


def test_build_log_handler_uses_daily_rotation_and_retention(tmp_path: Path):
    handler = _build_log_handler(tmp_path / "octop.log", retention_days=7, max_bytes=4096)
    try:
        assert isinstance(handler, SizeTimedRotatingFileHandler)
        assert handler.when == "MIDNIGHT"
        assert handler.backupCount == 7
        assert handler.max_bytes == 4096
        # Date-only suffix keeps filenames valid on Windows (no ':' like %H:%M:%S).
        assert handler.suffix == "%Y-%m-%d"
        assert ":" not in handler.suffix
        assert handler.namer is _dated_log_namer
    finally:
        handler.close()


def test_purge_stale_logs_removes_only_old_files(tmp_path: Path):
    log_dir = tmp_path / "logs"
    log_dir.mkdir()
    old = _stale_path(log_dir, "octop.2020-01-01.log", age_days=100)
    new = _stale_path(log_dir, "octop.2026-07-16.log", age_days=1)

    _purge_stale_logs(log_dir, retention_days=14)

    assert not old.exists()
    assert new.exists()


def test_purge_stale_logs_skipped_when_retention_non_positive(tmp_path: Path):
    log_dir = tmp_path / "logs"
    log_dir.mkdir()
    old = _stale_path(log_dir, "octop.2020-01-01.log", age_days=100)

    _purge_stale_logs(log_dir, retention_days=0)

    assert old.exists()


def test_attach_log_handler_is_idempotent(tmp_path: Path):
    root = logging.getLogger()
    handler = _build_log_handler(tmp_path / "octop.log", retention_days=7)
    try:
        _attach_log_handler(root, handler)
        _attach_log_handler(root, handler)
        matching = [
            h
            for h in root.handlers
            if isinstance(h, TimedRotatingFileHandler) and h.baseFilename == handler.baseFilename
        ]
        assert len(matching) == 1
    finally:
        handler.close()


def test_setup_logging_creates_logs_dir_and_file(tmp_path: Path, monkeypatch):
    monkeypatch.delenv("OCTOP_LOG_LEVEL", raising=False)
    monkeypatch.delenv("OCTOP_LOG_RETENTION_DAYS", raising=False)
    server = OctopServer(home=tmp_path / ".octop")

    server._setup_logging()

    assert server.paths.logs_dir.is_dir()
    root = logging.getLogger()
    handler = next(
        h
        for h in root.handlers
        if isinstance(h, TimedRotatingFileHandler) and h.baseFilename == str(server.paths.log)
    )
    # Emit a record and confirm it lands in the logs directory file.
    root.info("logging smoke test")
    handler.flush()
    assert server.paths.log.exists()
    assert "logging smoke test" in server.paths.log.read_text(encoding="utf-8")
    assert root.level == logging.INFO


def test_setup_logging_migrates_legacy_log(tmp_path: Path):
    home = tmp_path / ".octop"
    legacy = home / "octop.log"
    legacy.parent.mkdir(parents=True, exist_ok=True)
    legacy.write_text("legacy content", encoding="utf-8")
    server = OctopServer(home=home)

    server._setup_logging()

    assert not legacy.exists()
    assert server.paths.log.exists()
    assert server.paths.log.read_text(encoding="utf-8") == "legacy content"


def test_setup_logging_respects_retention_env(tmp_path: Path, monkeypatch):
    monkeypatch.setenv("OCTOP_LOG_RETENTION_DAYS", "3")
    server = OctopServer(home=tmp_path / ".octop")

    server._setup_logging()

    root = logging.getLogger()
    handler = next(
        h
        for h in root.handlers
        if isinstance(h, TimedRotatingFileHandler) and h.baseFilename == str(server.paths.log)
    )
    assert handler.backupCount == 3


def test_setup_logging_respects_level_env(tmp_path: Path, monkeypatch):
    monkeypatch.setenv("OCTOP_LOG_LEVEL", "debug")
    server = OctopServer(home=tmp_path / ".octop")

    server._setup_logging()

    assert logging.getLogger().level == logging.DEBUG


def test_setup_logging_falls_back_on_invalid_level_env(tmp_path: Path, monkeypatch):
    monkeypatch.setenv("OCTOP_LOG_LEVEL", "not-a-level")
    server = OctopServer(home=tmp_path / ".octop")

    server._setup_logging()

    assert logging.getLogger().level == logging.INFO


def test_setup_logging_falls_back_on_invalid_retention_env(tmp_path: Path, monkeypatch):
    monkeypatch.setenv("OCTOP_LOG_RETENTION_DAYS", "oops")
    server = OctopServer(home=tmp_path / ".octop")

    server._setup_logging()

    root = logging.getLogger()
    handler = next(
        h
        for h in root.handlers
        if isinstance(h, TimedRotatingFileHandler) and h.baseFilename == str(server.paths.log)
    )
    # Default retention is 14 days.
    assert handler.backupCount == 14


def test_parse_log_max_bytes_defaults_and_env(monkeypatch):
    monkeypatch.delenv("OCTOP_LOG_MAX_BYTES", raising=False)
    assert _parse_log_max_bytes() == DEFAULT_LOG_MAX_BYTES
    monkeypatch.setenv("OCTOP_LOG_MAX_BYTES", "2048")
    assert _parse_log_max_bytes() == 2048
    monkeypatch.setenv("OCTOP_LOG_MAX_BYTES", "bad")
    assert _parse_log_max_bytes() == DEFAULT_LOG_MAX_BYTES


def test_log_handler_rotates_when_max_bytes_exceeded(tmp_path: Path):
    log_path = tmp_path / "octop.log"
    handler = _build_log_handler(log_path, retention_days=3, max_bytes=256)
    test_logger = logging.getLogger("test.octop.log.size_roll")
    test_logger.handlers = []
    test_logger.propagate = False
    test_logger.setLevel(logging.INFO)
    test_logger.addHandler(handler)
    try:
        for _ in range(40):
            test_logger.info("x" * 40)
        handler.flush()
        backups = [p for p in tmp_path.glob("octop.*") if p != log_path]
        assert all(
            re.fullmatch(r"octop\.\d{4}-\d{2}-\d{2}\.log(?:\.\d{3})?(?:\.gz)?", p.name)
            for p in backups
        )
        assert len(backups) >= 1
        # delaycompress: newest rotated file stays plain; older ones may be .gz
        plains = [p for p in backups if not p.name.endswith(".gz")]
        gzips = [p for p in backups if p.name.endswith(".gz")]
        assert len(plains) == 1
        if len(backups) > 1:
            assert len(gzips) >= 1
        assert log_path.exists()
        assert log_path.stat().st_size < 512
    finally:
        test_logger.handlers = []
        handler.close()


def test_gzip_rotated_log_replaces_plain_file(tmp_path: Path):
    plain = tmp_path / "octop.2026-09-02.log"
    # Binary write keeps LF on Windows (text mode would expand to CRLF).
    plain.write_bytes(b"hello\nworld\n")
    gzip_rotated_log(plain)
    gz = tmp_path / "octop.2026-09-02.log.gz"
    assert not plain.exists()
    assert gz.exists()
    assert gzip.decompress(gz.read_bytes()) == b"hello\nworld\n"


def test_delaycompress_keeps_newest_plain_on_startup(tmp_path: Path):
    log_dir = tmp_path / "logs"
    log_dir.mkdir()
    older = log_dir / "octop.2026-08-28.log"
    newer = log_dir / "octop.2026-08-29.log"
    older.write_text("older\n", encoding="utf-8")
    newer.write_text("newer\n", encoding="utf-8")
    past = time.time() - 86400
    os.utime(older, (past, past))
    delaycompress_rotated_logs(log_dir, enabled=True)
    assert not older.exists()
    assert (log_dir / "octop.2026-08-28.log.gz").exists()
    assert newer.exists()
    assert not (log_dir / "octop.2026-08-29.log.gz").exists()


def test_delaycompress_single_plain_stays_uncompressed(tmp_path: Path):
    log_dir = tmp_path / "logs"
    log_dir.mkdir()
    plain = log_dir / "octop.2026-08-29.log"
    plain.write_text("only\n", encoding="utf-8")
    delaycompress_rotated_logs(log_dir, enabled=True)
    assert plain.exists()
    assert not (log_dir / "octop.2026-08-29.log.gz").exists()


def test_parse_log_compress_env(monkeypatch):
    monkeypatch.delenv("OCTOP_LOG_COMPRESS", raising=False)
    assert _parse_log_compress() is True
    monkeypatch.setenv("OCTOP_LOG_COMPRESS", "0")
    assert _parse_log_compress() is False


def test_purge_stale_logs_removes_old_gz_files(tmp_path: Path):
    log_dir = tmp_path / "logs"
    log_dir.mkdir()
    old = _stale_path(log_dir, "octop.2020-01-01.log.gz", age_days=100)
    new = _stale_path(log_dir, "octop.2026-07-16.log.gz", age_days=1)
    _purge_stale_logs(log_dir, retention_days=14)
    assert not old.exists()
    assert new.exists()


def test_setup_logging_respects_max_bytes_env(tmp_path: Path, monkeypatch):
    monkeypatch.setenv("OCTOP_LOG_MAX_BYTES", "8192")
    server = OctopServer(home=tmp_path / ".octop")
    server._setup_logging()
    handler = next(
        h
        for h in logging.getLogger().handlers
        if isinstance(h, SizeTimedRotatingFileHandler) and h.baseFilename == str(server.paths.log)
    )
    assert handler.max_bytes == 8192


def test_dated_log_namer_puts_date_before_extension():
    default = os.path.join("logs", "octop.log.2026-10-16")
    assert _dated_log_namer(default) == os.path.join("logs", "octop.2026-10-16.log")
    assert _dated_log_namer("octop.log.2026-10-16") == "octop.2026-10-16.log"


def test_rotation_filename_avoids_same_day_collision(tmp_path: Path):
    log_path = tmp_path / "octop.log"
    handler = _build_log_handler(log_path, retention_days=3, max_bytes=0, compress_rotated=False)
    try:
        first = handler.rotation_filename(str(log_path) + ".2026-10-16")
        assert Path(first).name == "octop.2026-10-16.log"
        Path(first).write_text("kept\n", encoding="utf-8")
        second = handler.rotation_filename(str(log_path) + ".2026-10-16")
        assert Path(second).name == "octop.2026-10-16.log.001"
        Path(first).with_name(Path(first).name + ".gz").write_bytes(b"gz")
        Path(first).unlink()
        third = handler.rotation_filename(str(log_path) + ".2026-10-16")
        assert Path(third).name == "octop.2026-10-16.log.001"
    finally:
        handler.close()


def test_rollover_writes_date_before_extension(tmp_path: Path):
    log_path = tmp_path / "octop.log"
    handler = _build_log_handler(log_path, retention_days=3, max_bytes=0, compress_rotated=False)
    test_logger = logging.getLogger("test.octop.log.date_name")
    test_logger.handlers = []
    test_logger.propagate = False
    test_logger.setLevel(logging.INFO)
    test_logger.addHandler(handler)
    try:
        test_logger.info("before roll")
        handler.flush()
        handler.rolloverAt = int(time.time()) - 1
        test_logger.info("after roll")
        handler.flush()
        rotated = [p for p in tmp_path.iterdir() if p != log_path]
        assert len(rotated) == 1
        assert re.fullmatch(r"octop\.\d{4}-\d{2}-\d{2}\.log", rotated[0].name)
        assert "before roll" in rotated[0].read_text(encoding="utf-8")
        assert "after roll" in log_path.read_text(encoding="utf-8")
    finally:
        test_logger.handlers = []
        handler.close()


def test_migrate_legacy_rotated_logs(tmp_path: Path):
    log_dir = tmp_path / "logs"
    log_dir.mkdir()
    (log_dir / "octop.log").write_text("active\n", encoding="utf-8")
    (log_dir / "octop.log.2026-10-15").write_text("day\n", encoding="utf-8")
    (log_dir / "octop.log.2026-10-15-001").write_text("extra\n", encoding="utf-8")
    (log_dir / "octop.log.2026-10-14.gz").write_bytes(b"gz")
    occupied = log_dir / "octop.2026-10-13.log"
    occupied.write_text("already\n", encoding="utf-8")
    (log_dir / "octop.log.2026-10-13").write_text("legacy\n", encoding="utf-8")

    _migrate_legacy_rotated_logs(log_dir)

    assert (log_dir / "octop.log").read_text(encoding="utf-8") == "active\n"
    assert (log_dir / "octop.2026-10-15.log").read_text(encoding="utf-8") == "day\n"
    assert (log_dir / "octop.2026-10-15.log.001").read_text(encoding="utf-8") == "extra\n"
    assert (log_dir / "octop.2026-10-14.log.gz").read_bytes() == b"gz"
    assert not (log_dir / "octop.log.2026-10-15").exists()
    assert occupied.read_text(encoding="utf-8") == "already\n"
    assert (log_dir / "octop.log.2026-10-13").read_text(encoding="utf-8") == "legacy\n"


def test_setup_logging_renames_legacy_rotated_files(tmp_path: Path):
    home = tmp_path / ".octop"
    log_dir = home / "logs"
    log_dir.mkdir(parents=True)
    legacy = log_dir / "octop.log.2026-10-01"
    legacy.write_text("old rotation\n", encoding="utf-8")
    server = OctopServer(home=home)

    server._setup_logging()

    assert not legacy.exists()
    assert (log_dir / "octop.2026-10-01.log").read_text(encoding="utf-8") == "old rotation\n"


def test_purge_stale_logs_still_removes_legacy_names(tmp_path: Path):
    log_dir = tmp_path / "logs"
    log_dir.mkdir()
    old = _stale_path(log_dir, "octop.log.2020-01-01", age_days=100)
    old_gz = _stale_path(log_dir, "octop.log.2020-01-02.gz", age_days=100)
    new = _stale_path(log_dir, "octop.log.2026-07-16", age_days=1)

    _purge_stale_logs(log_dir, retention_days=14)

    assert not old.exists()
    assert not old_gz.exists()
    assert new.exists()


def _server_log_handler(server: OctopServer) -> TimedRotatingFileHandler:
    return next(
        handler
        for handler in logging.getLogger().handlers
        if isinstance(handler, TimedRotatingFileHandler)
        and handler.baseFilename == str(server.paths.log)
    )


def _server_loggers() -> list[logging.Logger]:
    return [logging.getLogger(name) for name in ("", "uvicorn", "uvicorn.access", "uvicorn.error")]


async def test_stop_closes_logging_after_shutdown_records(tmp_path: Path, monkeypatch):
    server = OctopServer(home=tmp_path / ".octop")
    server._setup_logging()
    handler = _server_log_handler(server)
    stream = handler.stream

    async def shutdown():
        logging.getLogger(__name__).info("runtime shutdown record")

    monkeypatch.setattr(server, "_teardown_runtime", shutdown)
    server._started = True
    await server.stop()

    assert stream is not None and stream.closed
    assert all(handler not in target.handlers for target in _server_loggers())
    content = server.paths.log.read_text(encoding="utf-8")
    assert "runtime shutdown record" in content
    assert "octop server stopped" in content
    logging.getLogger(__name__).info("after shutdown")
    assert server.paths.log.read_text(encoding="utf-8") == content


async def test_shared_logging_survives_until_last_server_stops(tmp_path: Path):
    first = OctopServer(home=tmp_path / ".octop")
    second = OctopServer(home=first.paths.root)
    first._setup_logging()
    first._setup_logging()
    second._setup_logging()
    handler = _server_log_handler(first)
    stream = handler.stream

    await first.stop()
    await first.stop()

    assert stream is not None and not stream.closed
    logging.getLogger(__name__).info("second server still running")
    assert "second server still running" in second.paths.log.read_text(encoding="utf-8")

    await second.stop()

    assert stream.closed
    assert all(handler not in target.handlers for target in _server_loggers())


async def test_stopping_one_home_does_not_close_another(tmp_path: Path):
    first = OctopServer(home=tmp_path / "first")
    second = OctopServer(home=tmp_path / "second")
    first._setup_logging()
    second._setup_logging()
    first_handler = _server_log_handler(first)
    second_handler = _server_log_handler(second)
    first_stream, second_stream = first_handler.stream, second_handler.stream

    await first.stop()

    assert first_stream is not None and first_stream.closed
    assert second_stream is not None and not second_stream.closed
    logging.getLogger(__name__).info("only the second home remains")
    assert "only the second home remains" not in first.paths.log.read_text(encoding="utf-8")
    assert "only the second home remains" in second.paths.log.read_text(encoding="utf-8")

    await second.stop()
    assert second_stream.closed


async def test_logging_can_reopen_after_stop(tmp_path: Path):
    server = OctopServer(home=tmp_path / ".octop")
    server._setup_logging()
    old_handler = _server_log_handler(server)
    old_stream = old_handler.stream
    await server.stop()

    server._setup_logging()
    current = _server_log_handler(server)
    logging.getLogger(__name__).info("restarted logging")

    assert old_stream is not None and old_stream.closed
    assert current is not old_handler
    assert "restarted logging" in server.paths.log.read_text(encoding="utf-8")
    await server.stop()


async def test_stop_keeps_external_handler_for_the_same_path(tmp_path: Path):
    server = OctopServer(home=tmp_path / ".octop")
    server.paths.logs_dir.mkdir(parents=True)
    external = _build_log_handler(server.paths.log, retention_days=7)
    external_stream = external.stream
    root = logging.getLogger()
    root.addHandler(external)
    try:
        server._setup_logging()
        managed = next(
            handler
            for handler in logging.getLogger("uvicorn").handlers
            if isinstance(handler, TimedRotatingFileHandler)
            and handler.baseFilename == str(server.paths.log)
        )
        managed_stream = managed.stream
        await server.stop()

        assert managed_stream is not None and managed_stream.closed
        assert external in root.handlers
        assert external_stream is not None and not external_stream.closed
        root.info("external logging survives")
        assert "external logging survives" in server.paths.log.read_text(encoding="utf-8")
    finally:
        root.removeHandler(external)
        external.close()


@pytest.mark.parametrize("failure", [ValueError("invalid config"), asyncio.CancelledError()])
async def test_start_failure_releases_logging(tmp_path: Path, monkeypatch, failure: BaseException):
    server = OctopServer(home=tmp_path / ".octop")
    opened = []

    def fail_config(_path):
        handler = _server_log_handler(server)
        opened.append((handler, handler.stream))
        raise failure

    monkeypatch.setattr("octop.infra.server.ensure_mobile_capabilities_probed", fail_config)
    with pytest.raises(type(failure)):
        await server.start()

    handler, stream = opened[0]
    assert stream is not None and stream.closed
    assert all(handler not in target.handlers for target in _server_loggers())
    assert server._started is False


@pytest.mark.parametrize("failure_point", ["runtime", "logging"])
async def test_shutdown_failure_still_closes_logging(tmp_path: Path, monkeypatch, failure_point):
    server = OctopServer(home=tmp_path / ".octop")
    server._setup_logging()
    handler = _server_log_handler(server)
    stream = handler.stream
    server._started = True
    if failure_point == "runtime":
        monkeypatch.setattr(
            server, "_teardown_runtime", AsyncMock(side_effect=RuntimeError("shutdown failed"))
        )
    else:
        monkeypatch.setattr(server, "_teardown_runtime", AsyncMock())
        monkeypatch.setattr(
            "octop.infra.server.logger.info", Mock(side_effect=RuntimeError("shutdown failed"))
        )

    with pytest.raises(RuntimeError, match="shutdown failed"):
        await server.stop()

    assert stream is not None and stream.closed
    assert all(handler not in target.handlers for target in _server_loggers())


async def test_external_handlers_do_not_leave_an_unused_open_file(tmp_path: Path, monkeypatch):
    server = OctopServer(home=tmp_path / ".octop")
    server.paths.logs_dir.mkdir(parents=True)
    external = _build_log_handler(server.paths.log, retention_days=7)
    opened = []

    def build_handler(*args, **kwargs):
        handler = _build_log_handler(*args, **kwargs)
        opened.append((handler, handler.stream))
        return handler

    monkeypatch.setattr("octop.infra.server._build_log_handler", build_handler)
    for target in _server_loggers():
        target.addHandler(external)
    try:
        server._setup_logging()
        await server.stop()

        assert len(opened) == 1
        handler, stream = opened[0]
        assert stream is not None and stream.closed
        assert all(handler not in target.handlers for target in _server_loggers())
        assert all(external in target.handlers for target in _server_loggers())
        assert external.stream is not None and not external.stream.closed
    finally:
        for target in _server_loggers():
            target.removeHandler(external)
        external.close()


async def test_cancelled_start_can_retry_without_stale_logging(tmp_path: Path, monkeypatch):
    server = OctopServer(home=tmp_path / ".octop")
    ready = asyncio.Event()
    complete = asyncio.Event()

    async def start(*, serve_background):
        server._setup_logging()
        ready.set()
        await complete.wait()
        server._started = True

    monkeypatch.setattr(server, "_start", start)
    monkeypatch.setattr(server, "_teardown_runtime", AsyncMock())
    starting = asyncio.create_task(server.start())
    await ready.wait()
    old_handler = _server_log_handler(server)
    old_stream = old_handler.stream
    starting.cancel()
    with pytest.raises(asyncio.CancelledError):
        await starting

    assert old_stream is not None and old_stream.closed
    assert all(old_handler not in target.handlers for target in _server_loggers())
    complete.set()
    await server.start()
    new_handler = _server_log_handler(server)
    assert new_handler is not old_handler
    assert server._started is True
    await server.stop()
    assert new_handler.stream is None


@pytest.mark.parametrize("same_instance", [False, True])
async def test_threaded_setup_shares_one_handler(tmp_path: Path, monkeypatch, same_instance):
    first = OctopServer(home=tmp_path / ".octop")
    second = first if same_instance else OctopServer(home=first.paths.root)
    building, competing, complete = Event(), Event(), Event()
    opened = []

    def build_handler(*args, **kwargs):
        (competing if building.is_set() else building).set()
        assert complete.wait(timeout=5)
        handler = _build_log_handler(*args, **kwargs)
        opened.append(handler)
        return handler

    monkeypatch.setattr("octop.infra.server._build_log_handler", build_handler)
    with ThreadPoolExecutor(max_workers=2) as pool:
        futures = [pool.submit(first._setup_logging)]
        try:
            assert building.wait(timeout=5)
            futures.append(pool.submit(second._setup_logging))
            competing.wait(timeout=0.1)
        finally:
            complete.set()
        for future in futures:
            future.result(timeout=5)

    assert len(opened) == 1
    handler = opened[0]
    stream = handler.stream
    assert all(target.handlers.count(handler) == 1 for target in _server_loggers())
    await first.stop()
    assert stream is not None and stream.closed is same_instance
    await second.stop()
    assert stream.closed
    assert all(handler not in target.handlers for target in _server_loggers())


@pytest.mark.parametrize(
    ("failure", "cleanup_fails"),
    [
        (ValueError("boot failed"), False),
        (asyncio.CancelledError(), False),
        (ValueError("boot failed"), True),
    ],
)
async def test_late_start_failure_cleans_runtime_before_closing_log(
    tmp_path: Path, monkeypatch, failure, cleanup_fails
):
    server = OctopServer(home=tmp_path / ".octop")
    opened = []

    async def start(*, serve_background):
        server._setup_logging()
        handler = _server_log_handler(server)
        opened.append((handler, handler.stream))
        monkeypatch.setattr(server, "services", object())
        monkeypatch.setattr(server, "app_runtime", object())
        raise failure

    async def shutdown():
        server.services = None
        server.app_runtime = None
        logging.getLogger(__name__).info("failed start runtime cleanup")
        if cleanup_fails:
            raise RuntimeError("cleanup failed")

    cleanup = AsyncMock(side_effect=shutdown)
    monkeypatch.setattr(server, "_start", start)
    monkeypatch.setattr(server, "_teardown_runtime", cleanup)
    with pytest.raises(type(failure)) as caught:
        await server.start()

    cleanup.assert_awaited_once_with()
    assert caught.value is failure
    assert server.services is None and server.app_runtime is None
    assert server._started is False
    handler, stream = opened[0]
    assert stream is not None and stream.closed
    assert all(handler not in target.handlers for target in _server_loggers())
    assert "failed start runtime cleanup" in server.paths.log.read_text(encoding="utf-8")
