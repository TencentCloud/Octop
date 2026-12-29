"""Read-only facts about the project for the screen: files, branch, diff.

Git is told not to run the helpers a repository can configure (fsmonitor,
external diff, textconv): opening a project must not execute anything in it.
"""

from __future__ import annotations

import os
import subprocess
from pathlib import Path

_LIMIT = 5000
_SKIP = frozenset({"node_modules", "__pycache__", "dist", "build", "venv", "target"})


def _git(project: Path, *args: str) -> str | None:
    try:
        done = subprocess.run(
            ["git", "-c", "core.fsmonitor=false", "-C", str(project), *args],
            capture_output=True,
            timeout=10,
            check=False,
            stdin=subprocess.DEVNULL,
        )
    except (OSError, subprocess.TimeoutExpired):
        return None
    return done.stdout.decode(errors="replace") if done.returncode == 0 else None


def branch(project: Path) -> str:
    return (_git(project, "branch", "--show-current") or "").strip()


def diff_files(project: Path) -> list[tuple[str, str]] | None:
    """Each changed path and its own diff. Untracked files are included as new files."""
    whole = diff(project)
    if whole is None:
        return None
    files: list[tuple[str, str]] = []
    current = ""
    body: list[str] = []
    for line in whole.splitlines():
        if line.startswith("diff --git "):
            if current:
                files.append((current, "\n".join(body)))
            parts = line.split(" b/", 1)
            current = parts[1] if len(parts) == 2 else line
            body = [line]
        elif current:
            body.append(line)
    if current:
        files.append((current, "\n".join(body)))
    listed = _git(project, "ls-files", "-o", "--exclude-standard", "-z") or ""
    known = {name for name, _text in files}
    for name in listed.split("\0"):
        if not name or name in known:
            continue
        path = project / name
        if path.is_symlink() or not path.is_file():
            continue
        try:
            if path.stat().st_size > 1000000:
                files.append((name, f"{name} (>1 MB)"))
                continue
            text = path.read_text(encoding="utf-8", errors="replace")
        except OSError:
            continue
        added = "\n".join(f"+{line}" for line in text.splitlines())
        files.append((name, f"diff --git a/{name} b/{name}\n--- /dev/null\n+++ b/{name}\n{added}"))
    return files


def diff(project: Path) -> str | None:
    """Staged and unstaged changes since the last commit, or None outside a repository."""
    base = "HEAD"
    if _git(project, "rev-parse", "--verify", "--quiet", "HEAD") is None:
        # A repository without commits starts from the empty tree.
        empty = _git(project, "hash-object", "-t", "tree", "--stdin")
        if empty is None:
            return None
        base = empty.strip()
    return _git(project, "diff", "--no-ext-diff", "--no-textconv", "--relative", base, "--")


def list_files(project: Path) -> list[str]:
    """Files to offer after ``@``; honours .gitignore inside a repository."""
    listed = _git(project, "ls-files", "-co", "--exclude-standard", "-z")
    if listed is not None:
        return [name for name in listed.split("\0") if name][:_LIMIT]
    found: list[str] = []
    for root, dirs, files in os.walk(project):
        dirs[:] = sorted(d for d in dirs if d not in _SKIP and not d.startswith("."))
        base = Path(root).relative_to(project)
        found += [(base / name).as_posix() for name in sorted(files)]
        if len(found) >= _LIMIT:
            break
    return found[:_LIMIT]


def worktrees(project: Path, branch_name: str) -> str:
    if branch_name:
        import re

        if (
            not re.fullmatch(r"[a-zA-Z0-9_][a-zA-Z0-9_.-]*", branch_name)
            or _git(project, "check-ref-format", "--branch", branch_name) is None
        ):
            raise ValueError(branch_name)
        dest = project.with_name(project.name + "-" + branch_name)
        if (
            dest.exists()
            or dest.is_symlink()
            or _git(
                project,
                "-c",
                "core.hooksPath=" + os.devnull,
                "worktree",
                "add",
                "-b",
                branch_name,
                str(dest),
                "HEAD",
            )
            is None
        ):
            raise ValueError(str(dest))
    result = _git(project, "worktree", "list")
    if result is None:
        raise ValueError(str(project))
    return result
