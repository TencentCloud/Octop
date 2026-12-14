"""Host-workspace checkpoints for team member writes."""

from __future__ import annotations

from pathlib import Path

from octop.infra.agents.file_checkpoints import load_checkpoints
from octop.infra.agents.teams.host_checkpoints import (
    drop_team_host_writes,
    note_team_host_write,
    persist_team_host_checkpoints,
    snapshot_workspace_text,
    take_team_host_writes,
)


def _note(path: str, before: str | None, after: str | None, tool: str = "write_file") -> None:
    note_team_host_write(
        host_id="host",
        room_thread="room",
        speaker_id="child",
        path=path,
        before=before,
        after=after,
        tool_name=tool,
    )


def test_same_path_keeps_the_first_before_and_the_last_after() -> None:
    _note("a.md", None, "one")
    _note("a.md", "one", "two", tool="edit_file")
    assert take_team_host_writes("room", "child") == [
        {
            "path": "a.md",
            "before": None,
            "after": "two",
            "write_count": 2,
            "tool_names": ["write_file", "edit_file"],
        }
    ]


def test_drop_discards_a_turn_that_will_not_be_saved() -> None:
    _note("a.md", "old", "new")
    drop_team_host_writes("room", "child")
    assert take_team_host_writes("room", "child") == []


def test_unchanged_bytes_are_not_a_checkpoint() -> None:
    _note("a.md", "same", "same")
    assert take_team_host_writes("room", "child") == []


def test_snapshot_skips_unreadable_bytes() -> None:
    class _Files:
        def exists_strict(self, path: str) -> bool:
            del path
            return True

        def materialize_local(self, path: str, *, map_system_paths: bool = True) -> Path:
            del path, map_system_paths
            return Path("/this/file/is/not/there")

    text, skip = snapshot_workspace_text(_Files(), "a.md")
    assert text is None
    assert skip is True


def test_persist_writes_the_room_message(tmp_path: Path) -> None:
    changes = [
        {
            "path": "notes.md",
            "before": "old",
            "after": "new",
            "write_count": 1,
            "tool_names": ["write_file"],
        }
    ]
    persist_team_host_checkpoints(tmp_path, "room", "msg-1", changes)
    assert load_checkpoints(tmp_path, "room", "msg-1") == changes
