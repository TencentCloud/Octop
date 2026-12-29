"""A failed embedded CLI operation must not poison subsequent commands."""

import sqlite3
from unittest.mock import AsyncMock, Mock

import pytest

from octop.cli.repl import embedded_session


@pytest.mark.parametrize("failure_stage", ["start", "stop"])
async def test_sqlite_failure_allows_a_fresh_embedded_runtime(monkeypatch, failure_stage):
    failed, healthy = AsyncMock(), AsyncMock()
    getattr(failed, failure_stage).side_effect = sqlite3.DatabaseError(
        "database disk image is malformed"
    )
    constructor = Mock(side_effect=[failed, healthy])
    monkeypatch.setattr(embedded_session, "OctopServer", constructor)
    with pytest.raises(sqlite3.DatabaseError, match="malformed"):
        async with embedded_session.embedded_runtime():
            assert failure_stage == "stop"
    async with (
        embedded_session.embedded_runtime() as retried,
        embedded_session.embedded_runtime() as nested,
    ):
        assert nested is retried is healthy
    assert constructor.call_count == 2
    healthy.start.assert_awaited_once_with(serve_background=False)
    healthy.stop.assert_awaited_once()
