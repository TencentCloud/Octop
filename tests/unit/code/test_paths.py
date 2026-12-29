"""Host absolute paths inside the project must reach the same files as virtual paths."""

from __future__ import annotations

from pathlib import Path

from octop.code.agent import project_backend
from octop.code.paths import ProjectPaths
from octop.code.shell import ProjectShell


def _backend(project: Path, home: Path) -> ProjectPaths:
    return project_backend(project, home, ProjectShell(root_dir=project, virtual_mode=True))


def test_project_backend_still_supports_shell_commands(tmp_path: Path) -> None:
    from deepagents.middleware.filesystem import supports_execution

    project = tmp_path / "proj"
    home = tmp_path / "expert"
    project.mkdir()
    home.mkdir()
    backend = _backend(project, home)
    assert supports_execution(backend)
    result = backend.execute("echo ran > ran.txt")
    assert result.exit_code == 0
    assert (project / "ran.txt").read_text(encoding="utf-8") == "ran\n"


def test_host_absolute_project_path_reads_lists_and_writes(tmp_path: Path) -> None:
    project = tmp_path / "proj"
    home = tmp_path / "expert"
    project.mkdir()
    home.mkdir()
    (project / "greet.py").write_text("hi\n", encoding="utf-8")
    backend = _backend(project, home)
    host = str(project / "greet.py")

    read = backend.read(host)
    assert read.error is None
    assert read.file_data is not None
    assert read.file_data["content"] == "hi\n"

    listed = backend.ls(str(project))
    assert listed.error is None
    assert listed.entries is not None
    assert any(entry["path"] == "/greet.py" for entry in listed.entries)

    written = backend.write(str(project / "out.txt"), "ok\n")
    assert written.error is None
    assert (project / "out.txt").read_text(encoding="utf-8") == "ok\n"
    assert backend.read("/out.txt").error is None


def test_virtual_path_still_reads_the_project_file(tmp_path: Path) -> None:
    project = tmp_path / "proj"
    home = tmp_path / "expert"
    project.mkdir()
    home.mkdir()
    (project / "greet.py").write_text("hi\n", encoding="utf-8")
    backend = _backend(project, home)
    read = backend.read("/greet.py")
    assert read.error is None
    assert read.file_data is not None
    assert read.file_data["content"] == "hi\n"


def test_expert_host_path_still_reads_the_mounted_file(tmp_path: Path) -> None:
    project = tmp_path / "proj"
    home = tmp_path / "expert"
    project.mkdir()
    home.mkdir()
    note = home / "MEMORY.md"
    note.write_text("note\n", encoding="utf-8")
    backend = _backend(project, home)
    read = backend.read(str(note))
    assert read.error is None
    assert read.file_data is not None
    assert read.file_data["content"] == "note\n"


def test_outside_host_path_does_not_read_the_host_file(tmp_path: Path) -> None:
    project = tmp_path / "proj"
    home = tmp_path / "expert"
    project.mkdir()
    home.mkdir()
    outside = tmp_path / "secret.txt"
    outside.write_text("secret\n", encoding="utf-8")
    backend = _backend(project, home)
    read = backend.read(str(outside))
    content = "" if read.file_data is None else read.file_data.get("content", "")
    assert read.error is not None or content != "secret\n"


def test_host_glob_prefix_finds_the_project_file(tmp_path: Path) -> None:
    project = tmp_path / "proj"
    home = tmp_path / "expert"
    project.mkdir()
    home.mkdir()
    (project / "greet.py").write_text("hi\n", encoding="utf-8")
    backend = _backend(project, home)
    found = backend.glob(f"{project}/**/greet.py")
    assert found.error is None
    assert found.matches is not None
    assert any(match["path"] == "/greet.py" for match in found.matches)


def test_added_directory_host_path_reads_and_writes(tmp_path: Path) -> None:
    project = tmp_path / "proj"
    home = tmp_path / "expert"
    extra = tmp_path / "lib"
    project.mkdir()
    home.mkdir()
    extra.mkdir()
    (extra / "note.txt").write_text("from lib\n", encoding="utf-8")
    backend = project_backend(
        project, home, ProjectShell(root_dir=project, virtual_mode=True), extra=[extra]
    )
    read = backend.read(str(extra / "note.txt"))
    assert read.error is None
    assert read.file_data is not None
    assert read.file_data["content"] == "from lib\n"
    written = backend.write(str(extra / "out.txt"), "ok\n")
    assert written.error is None
    assert (extra / "out.txt").read_text(encoding="utf-8") == "ok\n"
