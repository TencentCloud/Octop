"""Desktop diagnostics must work without scheduling a callback on the stalled loop."""

from __future__ import annotations

import asyncio
import logging
import os
import threading
from types import SimpleNamespace

import pytest

from octop import launch


@pytest.mark.asyncio
async def test_stdin_samples_off_loop_and_still_dispatches_eof(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    monkeypatch.setenv("OCTOP_SHELL_SHUTDOWN_STDIN", "1")
    monkeypatch.setenv("OCTOP_DESKTOP_SHELL", "1")
    caplog.set_level(logging.INFO, logger=launch.__name__)
    samples: list[int] = []
    sampled = threading.Event()
    stopped = asyncio.Event()

    def sample() -> None:
        samples.append(threading.get_ident())
        if len(samples) == 1:
            raise RuntimeError("sampling failed")
        sampled.set()

    monkeypatch.setattr(launch, "_sample_desktop_threads", sample)
    reader, writer = os.pipe()
    with os.fdopen(reader, "rb", buffering=0) as stream:
        stdin = SimpleNamespace(buffer=stream, closed=False)
        monkeypatch.setattr(launch, "sys", SimpleNamespace(stdin=stdin, platform="win32"))
        stop = launch._start_stdin_shutdown_watcher(asyncio.get_running_loop(), stopped.set)
        assert stop is not None
        try:
            with os.fdopen(writer, "wb", buffering=0) as pipe:
                pipe.write(b"x??")
                # Deliberately block this event loop while the watcher samples.
                assert sampled.wait(timeout=2)
                assert len(samples) == 2 and samples[0] == samples[1]
                assert samples[0] != threading.get_ident()
                assert not stopped.is_set()
            await asyncio.wait_for(stopped.wait(), timeout=2)
            async with asyncio.timeout(2):
                while "stdin_closed=" not in caplog.text:
                    await asyncio.sleep(0.01)
            assert "dispatched=" in caplog.text
        finally:
            stop.set()


@pytest.mark.asyncio
async def test_sample_excludes_user_paths_and_locals(caplog: pytest.LogCaptureFixture) -> None:
    secret = "private-conversation-and-key"
    with caplog.at_level(logging.WARNING, logger=launch.__name__):
        await asyncio.to_thread(launch._sample_desktop_threads)
    assert "Desktop stall pid=" in caplog.text
    assert "main=" in caplog.text
    assert secret not in caplog.text
    assert __file__ not in caplog.text
