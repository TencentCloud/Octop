"""What may run without asking, and how a pending action is shown.

The default is to ask. Two things relax that, both for this process only:
auto-edit mode (writes inside the project) and allowing the same command again.
"""

from __future__ import annotations

import difflib
import re
import shlex
from pathlib import Path, PurePosixPath
from typing import Any
from urllib.parse import urlsplit

_PREVIEW_LINES = 200
_SHELL_SYNTAX = frozenset(";&|`$()<>\n\r\\")

# An allow list: anything not named here is asked every time.
_TOOLS = frozenset(
    {"pytest", "ruff", "mypy", "pyright", "eslint", "tsc", "prettier", "black", "jest", "vitest"}
)
_SUBCOMMANDS = {
    "git": frozenset({"status", "diff", "log", "show", "add", "commit"}),
    "npm": frozenset({"test"}),
    "pnpm": frozenset({"test"}),
    "yarn": frozenset({"test"}),
    "cargo": frozenset({"build", "test", "check", "clippy", "fmt"}),
    "go": frozenset({"build", "test", "vet", "fmt"}),
}


_ESCAPES = re.compile(r"\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\))")


def printable(text: str) -> str:
    """Drop control characters so model output cannot rewrite what is on screen."""
    if "\x1b" in text:
        text = _ESCAPES.sub("", text)
    return "".join(c for c in text if c in "\n\t" or c.isprintable())


def command_key(command: str) -> str | None:
    """The prefix identifying a command that may be remembered, or None if not offered."""
    if _SHELL_SYNTAX & set(command):
        return None
    try:
        words = shlex.split(command)
    except ValueError:
        return None
    if not words:
        return None
    program, rest = words[0], words[1:]
    if program in _TOOLS:
        return program
    if not rest:
        return None
    if rest[0] in _SUBCOMMANDS.get(program, ()):
        return f"{program} {rest[0]}"
    second = rest[1] if len(rest) > 1 else ""
    if program in ("npm", "pnpm", "yarn") and rest[0] == "run" and second[:1].isalnum():
        return f"{program} run {second}"
    if program == "uv" and rest[0] == "run" and second in _TOOLS:
        return f"uv run {second}"
    if program == "make" and rest[0][:1].isalnum() and "=" not in rest[0]:
        return f"make {rest[0]}"
    return None


def session_key(name: str, args: dict[str, Any]) -> str | None:
    """Identifies the exact command or host the user can allow for the session."""
    if name == "execute":
        command = str(args.get("command", ""))
        return command if command_key(command) is not None else None
    if name == "web_fetch":
        try:
            url = urlsplit(str(args.get("url", "")))
        except ValueError:
            return None
        return url.hostname if url.scheme in ("http", "https") else None
    return None


def auto_editable(
    name: str,
    args: dict[str, Any],
    *,
    expert_home: str,
    project: str | Path | None = None,
    extra_dirs: tuple[Path, ...] = (),
) -> bool:
    """Whether auto-edit mode covers this call: a write or edit inside the project."""
    if name not in ("write_file", "edit_file"):
        return False
    raw = str(args.get("file_path") or args.get("path") or "").strip()
    parts = PurePosixPath(raw.replace("\\", "/")).parts
    if not raw or ".." in parts or ".git" in (part.lower() for part in parts):
        return False
    try:
        home = Path(expert_home).expanduser().resolve()
        candidate = Path(raw).expanduser()
        root = Path(project).resolve() if project is not None else Path.cwd()
        resolved = (root / candidate).resolve()
        if project is not None:
            if any(resolved.is_relative_to(extra.resolve()) for extra in extra_dirs):
                return False
            if not resolved.is_relative_to(root):
                # File tools also address the virtual project root as /file.
                # Never reinterpret an expert mount or a host path as virtual.
                if (
                    not raw.startswith("/")
                    or resolved.is_relative_to(home)
                    or candidate.parent != Path(candidate.anchor)
                ):
                    return False
                resolved = (root / raw.lstrip("/")).resolve()
            if not resolved.is_relative_to(root):
                return False
    except OSError:
        return False
    if resolved == home or home in resolved.parents:
        return False
    return not any(part.lower() == ".git" for part in resolved.parts)


def diff_lines(old: str, new: str) -> list[str]:
    """Changed lines with a little context, without the file headers."""
    lines = list(difflib.unified_diff(old.splitlines(), new.splitlines(), lineterm="", n=2))[2:]
    if len(lines) > _PREVIEW_LINES:
        lines = [*lines[:_PREVIEW_LINES], f"… {len(lines) - _PREVIEW_LINES} more lines"]
    return lines


def change_lines(name: str, args: dict[str, Any]) -> list[str]:
    """The +/- lines a write or edit would make."""
    if name == "edit_file":
        return diff_lines(str(args.get("old_string", "")), str(args.get("new_string", "")))
    content = args.get("content")
    if not isinstance(content, str):
        return []
    body = content.splitlines()
    lines = [f"+{line}" for line in body[:_PREVIEW_LINES]]
    if len(body) > _PREVIEW_LINES:
        lines.append(f"… {len(body) - _PREVIEW_LINES} more lines")
    return lines


def describe_action(name: str, args: dict[str, Any]) -> str:
    """What the user is about to approve. Commands are never truncated."""
    if name == "execute":
        return printable(str(args.get("command", "")))
    target = str(
        args.get("file_path") or args.get("path") or args.get("url") or args.get("query") or ""
    )
    return printable("\n".join([target, *change_lines(name, args)]))
