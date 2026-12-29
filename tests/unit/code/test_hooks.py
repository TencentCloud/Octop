"""Command hooks can block a tool and ignore a disabled set."""

from __future__ import annotations

import sys
from pathlib import Path

from octop.code.hooks import HookRunner


def test_exit_two_blocks_and_matcher_skips_other_tools(tmp_path: Path) -> None:
    script = tmp_path / "block.py"
    script.write_text("import sys\nsys.exit(2)\n", encoding="utf-8")
    runner = HookRunner(
        {
            "PreToolUse": [
                {
                    "matcher": "execute",
                    "hooks": [{"type": "command", "command": f"{sys.executable} {script}"}],
                }
            ]
        },
        project=tmp_path,
    )

    blocked = runner.run("PreToolUse", {"tool_name": "execute"}, matcher="execute")
    skipped = runner.run("PreToolUse", {"tool_name": "read_file"}, matcher="read_file")

    assert blocked.blocked
    assert not skipped.blocked


def test_disabled_hooks_do_not_run(tmp_path: Path) -> None:
    marker = tmp_path / "ran"
    runner = HookRunner(
        {
            "Stop": [
                {
                    "hooks": [
                        {
                            "type": "command",
                            "command": f"{sys.executable} -c \"open(r'{marker}', 'w').write('1')\"",
                        }
                    ]
                }
            ]
        },
        project=tmp_path,
        disabled=True,
    )

    runner.run("Stop", {})

    assert not marker.exists()
