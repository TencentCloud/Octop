"""Project slash commands from ``.octop/commands``.

A Markdown file is one command. ``git/commit.md`` is invoked as ``/git:commit``.
The body may use ``{{args}}``, ``@{path}`` for a project file, and ``!{command}``
for shell output. Shell snippets run only after the caller approves them.
Built-in command names are reserved and are not loaded.
"""

from __future__ import annotations

import re
import shlex
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from pathlib import Path

RESERVED = frozenset(
    {
        "model",
        "resume",
        "doctor",
        "init",
        "usage",
        "cost",
        "fork",
        "tree",
        "undo",
        "restore",
        "worktree",
        "new",
        "experts",
        "expert",
        "skills",
        "status",
        "compact",
        "permissions",
        "yolo",
        "copy",
        "diff",
        "theme",
        "help",
        "exit",
        "quit",
        "rename",
        "delete",
        "export",
        "plan",
        "trust",
        "memory",
        "effort",
        "add-dir",
        "dirs",
        "login",
        "settings",
        "sandbox",
        "plugins",
        "lsp",
        "mcp",
        "hooks",
    }
)

_SEGMENT = re.compile(r"^[A-Za-z][\w-]*$")
_FILE_CHARS = 32_000
_DIR_FILES = 20
_OUTPUT_CHARS = 20_000

Approve = Callable[[str], Awaitable[bool]]
Run = Callable[[str], Awaitable[str]]


class CommandError(Exception):
    """A project command could not be expanded. ``key`` is an i18n string."""

    def __init__(self, key: str, **values: str) -> None:
        super().__init__(key)
        self.key = key
        self.values = values


@dataclass(frozen=True)
class ProjectCommand:
    name: str
    description: str
    body: str


def _load_root(root: Path, *, guarded: Path | None = None) -> dict[str, ProjectCommand]:
    if guarded is not None and (guarded.is_symlink() or root.is_symlink()):
        return {}
    if root.is_symlink() or not root.is_dir():
        return {}
    found: dict[str, ProjectCommand] = {}
    for path in _markdown(root):
        name = _name(root, path)
        if name is None or name in RESERVED:
            continue
        try:
            text = path.read_text(encoding="utf-8", errors="replace")
        except OSError:
            continue
        description, body = _split(text)
        if not body.strip():
            continue
        found[name] = ProjectCommand(name, description, body)
    return found


def load_commands(
    project: Path, *, user_home: Path | None = None, trusted: bool = True
) -> list[ProjectCommand]:
    """Project commands, plus user commands from ``OCTOP_HOME/commands``.

    A project command replaces a user command of the same name. Untrusted
    projects contribute nothing.
    """
    found = _load_root(user_home / "commands") if user_home is not None else {}
    if trusted:
        found.update(_load_root(project / ".octop" / "commands", guarded=project / ".octop"))
    return [found[name] for name in sorted(found)]


def find_command(
    project: Path, name: str, *, user_home: Path | None = None, trusted: bool = True
) -> ProjectCommand | None:
    wanted = name.strip().lstrip("/")
    for command in load_commands(project, user_home=user_home, trusted=trusted):
        if command.name == wanted:
            return command
    return None


async def render_command(
    command: ProjectCommand,
    argument: str,
    *,
    project: Path,
    approve: Approve,
    run: Run,
) -> str:
    """Expand a command body into the prompt sent to the model."""
    parts = _parts(command.body)
    uses_args = "{{args}}" in command.body
    rendered: list[str] = []
    for kind, value in parts:
        if kind == "text":
            rendered.append(value.replace("{{args}}", argument) if uses_args else value)
        elif kind == "file":
            rendered.append(_read_ref(project, value))
        else:
            shell = (
                value.replace("{{args}}", shlex.quote(argument)) if "{{args}}" in value else value
            )
            shell = shell.strip()
            if not shell:
                raise CommandError("command_shell_empty")
            if not await approve(shell):
                raise CommandError("command_rejected", command=f"/{command.name}")
            output = await run(shell)
            rendered.append(output[-_OUTPUT_CHARS:])
    text = "".join(rendered).strip()
    if argument and not uses_args:
        text = f"{text}\n\n{argument}" if text else argument
    return text


def _markdown(root: Path) -> list[Path]:
    found: list[Path] = []

    def walk(folder: Path) -> None:
        try:
            entries = sorted(folder.iterdir(), key=lambda item: item.name)
        except OSError:
            return
        for entry in entries:
            if entry.is_symlink():
                continue
            if entry.is_dir():
                walk(entry)
            elif entry.is_file() and entry.suffix == ".md":
                found.append(entry)

    walk(root)
    return found


def _name(root: Path, path: Path) -> str | None:
    relative = path.relative_to(root).with_suffix("")
    parts = relative.parts
    if not parts or any(_SEGMENT.fullmatch(part) is None for part in parts):
        return None
    return ":".join(parts)


def _split(text: str) -> tuple[str, str]:
    if not text.startswith("---\n"):
        return "", text
    end = text.find("\n---\n", 4)
    if end < 0:
        return "", text
    description = ""
    for line in text[4:end].splitlines():
        if line.startswith("description:"):
            description = line.split(":", 1)[1].strip().strip("\"'")
    return description, text[end + 5 :]


def _parts(body: str) -> list[tuple[str, str]]:
    parts: list[tuple[str, str]] = []
    index = 0
    text_at = 0
    while index < len(body):
        kind = ""
        if body.startswith("@{", index):
            kind = "file"
        elif body.startswith("!{", index):
            kind = "shell"
        if not kind:
            index += 1
            continue
        end = _close(body, index + 1)
        if end < 0:
            index += 1
            continue
        if index > text_at:
            parts.append(("text", body[text_at:index]))
        parts.append((kind, body[index + 2 : end]))
        index = end + 1
        text_at = index
    if text_at < len(body):
        parts.append(("text", body[text_at:]))
    return parts or [("text", "")]


def _close(body: str, brace: int) -> int:
    depth = 0
    for index in range(brace, len(body)):
        if body[index] == "{":
            depth += 1
        elif body[index] == "}":
            depth -= 1
            if depth == 0:
                return index
    return -1


def _read_ref(project: Path, raw: str) -> str:
    relative = raw.strip()
    target = _inside(project, relative)
    if target is None:
        raise CommandError("command_file", path=relative or raw)
    if target.is_dir():
        return _read_dir(project, target)
    if not target.is_file():
        raise CommandError("command_file", path=relative)
    return _read_file(target, relative)


def _inside(project: Path, relative: str) -> Path | None:
    if not relative or relative.startswith(("~", "/")) or ".." in Path(relative).parts:
        return None
    current = project
    for part in Path(relative).parts:
        current = current / part
        if current.is_symlink():
            return None
    try:
        resolved = current.resolve()
        root = project.resolve()
    except OSError:
        return None
    if not resolved.is_relative_to(root):
        return None
    return current


def _read_file(path: Path, label: str) -> str:
    try:
        with path.open("rb") as handle:
            data = handle.read(4 * (_FILE_CHARS + 1))
    except OSError as exc:
        raise CommandError("command_file", path=label) from exc
    if b"\0" in data:
        return f"[binary file skipped: {label}]"
    text = data.decode("utf-8", errors="replace")
    if len(text) > _FILE_CHARS:
        return text[:_FILE_CHARS] + f"\n… {label} truncated"
    return text


def _read_dir(project: Path, folder: Path) -> str:
    files: list[Path] = []

    def walk(current: Path) -> None:
        if len(files) >= _DIR_FILES:
            return
        try:
            entries = sorted(current.iterdir(), key=lambda item: item.name)
        except OSError:
            return
        for entry in entries:
            if len(files) >= _DIR_FILES:
                return
            if entry.is_symlink() or entry.name.startswith("."):
                continue
            if entry.is_dir():
                walk(entry)
            elif entry.is_file():
                files.append(entry)

    walk(folder)
    chunks = []
    for path in files:
        label = path.relative_to(project).as_posix()
        chunks.append(f"## {label}\n{_read_file(path, label)}")
    if not chunks:
        return f"[empty directory: {folder.relative_to(project).as_posix()}]"
    return "\n\n".join(chunks)
