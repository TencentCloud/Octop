"""Remember which projects may load their own skills, commands, guides and settings.

A project can ship instructions and shell snippets. Those stay unloaded until
the user trusts that directory. The choice is stored under OCTOP_HOME.
"""

from __future__ import annotations

from pathlib import Path

from octop.infra.utils.json_file import JsonFileCorruptError, read_json_object, write_json_atomic

_FILE = "code_trust.json"


def trust_file(home: Path) -> Path:
    return home / _FILE


def project_offers_content(project: Path) -> bool:
    """True when the project has instructions, skills, commands, or settings of its own."""
    for name in ("AGENTS.md", "CLAUDE.md"):
        guide = project / name
        if guide.is_file() and not guide.is_symlink():
            return True
    for relative in (".agents/skills", ".octop/skills", ".octop/commands"):
        path = project / relative
        root = project / relative.split("/")[0]
        if path.is_dir() and not path.is_symlink() and not root.is_symlink():
            return True
    settings = project / ".octop" / "settings.json"
    octop_dir = project / ".octop"
    return settings.is_file() and not settings.is_symlink() and not octop_dir.is_symlink()


def is_trusted(home: Path, project: Path) -> bool:
    try:
        raw = read_json_object(trust_file(home)) or {}
    except JsonFileCorruptError:
        return False
    projects = raw.get("projects")
    if not isinstance(projects, list):
        return False
    wanted = str(project.resolve())
    return wanted in {str(item) for item in projects if isinstance(item, str)}


def remember_trust(home: Path, project: Path) -> None:
    path = trust_file(home)
    try:
        raw = read_json_object(path) or {}
    except JsonFileCorruptError:
        raw = {}
    stored = raw.get("projects")
    projects = (
        [item for item in stored if isinstance(item, str)] if isinstance(stored, list) else []
    )
    wanted = str(project.resolve())
    if wanted not in projects:
        projects.append(wanted)
    write_json_atomic(path, {"projects": projects})


def ask_trust(project: Path, *, locale: str) -> bool:
    """Ask on the real terminal before the full-screen app starts."""
    from octop.i18n import tr

    prompt = tr("code_cli.trust_prompt", locale, project=str(project))
    try:
        answer = input(f"{prompt} ")
    except EOFError:
        return False
    return answer.strip().lower() in {"y", "yes", "是"}
