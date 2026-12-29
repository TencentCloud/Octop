"""Where ``octop code`` keeps session indexes, input history, and the last expert.

Conversation bodies stay in the expert's own checkpoints. This module stores the
small index used by ``/resume``, the arrow-key input history, and the expert a
project used last.
"""

from __future__ import annotations

from datetime import datetime
from pathlib import Path
from typing import Any

from octop.code.session import import_session, list_sessions, project_sessions
from octop.infra.agents.settings.profile import parse_config_json
from octop.infra.agents.workspace.dir import host_system_dir
from octop.infra.utils.json_file import JsonFileCorruptError, read_json_object, write_json_atomic

_PROJECT_FILE = Path(".octop") / "code.json"


def sessions_path(expert_home: Path, config_json: str | None) -> Path:
    """Session index for one expert, beside that expert's checkpoints."""
    return host_system_dir(expert_home, parse_config_json(config_json)) / "code_sessions.json"


def history_path(expert_home: Path, config_json: str | None) -> Path:
    """Input history for one expert, beside that expert's session index."""
    return sessions_path(expert_home, config_json).with_name("code_history")


def remembered_expert(project: Path) -> str | None:
    """Expert id saved for *project*, or None when the file is missing or unreadable."""
    path = project / _PROJECT_FILE
    if path.is_symlink() or not path.is_file() or path.parent.is_symlink():
        return None
    try:
        raw = (read_json_object(path) or {}).get("agent_id")
    except JsonFileCorruptError:
        return None
    text = str(raw or "").strip()
    return text or None


def remember_expert(project: Path, agent_id: str) -> None:
    """Record the expert this project used last. Leaves ``.gitignore`` alone."""
    folder = project / ".octop"
    if folder.is_symlink() or (folder.exists() and not folder.is_dir()):
        return
    folder.mkdir(exist_ok=True)
    target = folder / "code.json"
    if target.is_symlink():
        return
    write_json_atomic(target, {"agent_id": agent_id})


def migrate_global_sessions(home: Path, locate: Any) -> None:
    """Move ``OCTOP_HOME/code_sessions.json`` into each expert's own index.

    *locate* maps an agent id to that expert's session-index path, or None when
    the expert is gone. The old file is renamed after a successful pass.
    """
    old = home / "code_sessions.json"
    if not old.is_file() or old.is_symlink():
        return
    try:
        data = read_json_object(old) or {}
    except JsonFileCorruptError:
        return
    for project, entry in data.items():
        items = entry if isinstance(entry, list) else [entry]
        for item in items:
            if not isinstance(item, dict):
                continue
            thread_id = str(item.get("thread_id") or "")
            agent_id = str(item.get("agent_id") or "")
            store = locate(agent_id) if agent_id else None
            if not thread_id or store is None:
                continue
            import_session(store, Path(project), item)
    old.rename(old.with_name("code_sessions.json.migrated"))


def load_history(path: Path) -> list[str]:
    """Read prompt-toolkit history entries, oldest first."""
    if path.is_symlink() or not path.is_file():
        return []
    entries: list[str] = []
    current: list[str] = []
    for line in path.read_text(encoding="utf-8", errors="replace").splitlines():
        if line.startswith("#"):
            if current:
                entries.append("\n".join(current))
                current = []
            continue
        if line.startswith("+"):
            current.append(line[1:])
    if current:
        entries.append("\n".join(current))
    return entries


def append_history(path: Path, text: str) -> None:
    """Append one submitted line to *path* in prompt-toolkit history format."""
    if path.is_symlink() or (path.exists() and not path.is_file()):
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now().isoformat(sep=" ", timespec="microseconds")
    body = "".join(f"+{line}\n" for line in (text.splitlines() or [""]))
    with path.open("a", encoding="utf-8") as handle:
        handle.write(f"\n# {stamp}\n{body}")


def migrate_global_history(home: Path, dest: Path) -> None:
    """Move ``OCTOP_HOME/code_history`` onto one expert. The old file is renamed."""
    old = home / "code_history"
    if not old.is_file() or old.is_symlink() or dest.is_symlink():
        return
    dest.parent.mkdir(parents=True, exist_ok=True)
    incoming = old.read_text(encoding="utf-8", errors="replace")
    if dest.is_file():
        dest.write_text(
            dest.read_text(encoding="utf-8", errors="replace") + incoming, encoding="utf-8"
        )
    else:
        dest.write_text(incoming, encoding="utf-8")
    old.rename(old.with_name("code_history.migrated"))


def find_session(
    store: Path, project: Path | None, agent_id: str, thread_id: str | None
) -> tuple[Path, dict[str, Any]] | None:
    """An explicit directory constrains the lookup. Only an exact ID can span projects."""
    if project is None:
        if thread_id is not None:
            for path, item in project_sessions(store, agent_id):
                if item["thread_id"] == thread_id:
                    return path, item
    else:
        for item in list_sessions(store, project, agent_id=agent_id):
            if thread_id is None or item["thread_id"] == thread_id:
                return project, item
    return None
