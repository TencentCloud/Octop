"""File change cards join tool paths to the exact checkpoint used for review."""

from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock, call

import pytest

from octop.api.routers import file_checkpoints as api
from octop.infra.agents.file_checkpoints import save_checkpoints


@pytest.mark.asyncio
async def test_turn_summary_workspace_alias_and_diff(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    workspace = tmp_path / "custom" / "project"
    inside = workspace / "output" / "report.md"
    outside = tmp_path / "another" / "output" / "report.md"
    changes = [
        {"path": str(inside), "before": None, "after": "report\n"},
        {"path": str(outside), "before": None, "after": "another\n"},
        {"path": "notes.md", "before": None, "after": "note\n"},
    ]
    save_checkpoints(workspace, "thread", "reply", changes)
    owner, backend = Mock(), AsyncMock()
    monkeypatch.setattr(api, "require_agent_owner_row", owner)
    monkeypatch.setattr(api, "require_agent_workspace", backend)
    monkeypatch.setattr(api, "_places", lambda *_: (workspace, None))
    server = SimpleNamespace()
    summary = await api.turn_file_summary(
        "main", "thread", "reply", server=server, user=None, as_user=23
    )
    files = {item.path: item for item in summary.files}
    assert files[str(inside)].workspace_path == "output/report.md"
    assert files[str(outside)].workspace_path is None
    assert files["notes.md"].path == "notes.md"

    diff = await api.turn_file_diff(
        "main", "thread", "reply", path=str(inside), server=server, user=None
    )
    assert "+report" in diff.diff
    old = await api.turn_file_diff(
        "main", "thread", "reply", path="/notes.md", server=server, user=None
    )
    assert "+note" in old.diff
    assert owner.call_args_list == [
        call("main", user=None, server=server, as_user=23),
        call("main", user=None, server=server, as_user=None),
        call("main", user=None, server=server, as_user=None),
    ]
    backend.assert_not_called()
