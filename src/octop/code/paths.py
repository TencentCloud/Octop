"""Map host absolute paths onto the coding agent's virtual project root.

File tools see the project as ``/``. Models still pass the host path printed in
the prompt. Those paths are rewritten before the virtual backend resolves them.
Shell commands are left unchanged: ``/name`` there still means the host root.
"""

from __future__ import annotations

from pathlib import Path

from deepagents.backends.filesystem import FilesystemBackend
from deepagents.backends.protocol import (
    BackendProtocol,
    DeleteResult,
    EditResult,
    FileDownloadResponse,
    FileUploadResponse,
    GlobResult,
    GrepResult,
    LsResult,
    ReadResult,
    WriteResult,
)
from octop_harness.backends.composite import MountedCompositeBackend

from octop.code.shell import ProjectShell


def _inside(path: Path, root: Path) -> bool:
    return path == root or root in path.parents


def map_file_path(raw: str, *, project: Path, home: Path, extra: tuple[Path, ...] = ()) -> str:
    """Return the path the mounted backend should receive."""
    text = raw.strip()
    if not text:
        return raw
    candidate = Path(text).expanduser()
    if not candidate.is_absolute():
        return raw
    try:
        resolved = candidate.resolve()
    except OSError:
        return raw
    project = project.resolve()
    home = home.resolve()
    # The expert directory can sit inside the project, including the home
    # directory. Its mount is the host path, so keep that route.
    if _inside(resolved, home):
        return (home / resolved.relative_to(home)).as_posix()
    if _inside(resolved, project):
        relative = resolved.relative_to(project).as_posix()
        return "/" if relative == "." else f"/{relative}"
    for root in extra:
        root = root.resolve()
        if _inside(resolved, root):
            return (root / resolved.relative_to(root)).as_posix()
    return raw


def map_glob_pattern(
    pattern: str, *, project: Path, home: Path, extra: tuple[Path, ...] = ()
) -> str:
    """Rewrite a host-absolute glob prefix the same way as a file path."""
    text = pattern.strip()
    if not text.startswith("/") and not Path(text).expanduser().is_absolute():
        return pattern
    if Path(text).drive:
        text = text.replace("\\", "/")
    cut = len(text)
    for index, char in enumerate(text):
        if char in "*?[":
            cut = index
            break
    prefix = text[:cut].rstrip("/") or "/"
    mapped = map_file_path(prefix, project=project, home=home, extra=extra)
    if mapped == prefix:
        return text
    return mapped.rstrip("/") + text[len(prefix) :]


class ProjectPaths(MountedCompositeBackend):
    """Project mount that also accepts host paths inside the project or expert home."""

    def __init__(
        self,
        project: Path,
        home: Path,
        shell: ProjectShell | None = None,
        extra: tuple[Path, ...] | list[Path] = (),
    ) -> None:
        project = project.resolve()
        home = home.resolve()
        extras = tuple(path.resolve() for path in extra)
        # CompositeBackend matches literal slash-delimited prefixes, including on Windows.
        routes: dict[str, BackendProtocol] = {
            home.as_posix().rstrip("/") + "/": FilesystemBackend(
                root_dir=str(home), virtual_mode=True
            )
        }
        for root in extras:
            if root != project and root != home:
                routes[root.as_posix().rstrip("/") + "/"] = FilesystemBackend(
                    root_dir=str(root), virtual_mode=True
                )
        super().__init__(
            default=shell or ProjectShell(root_dir=project, virtual_mode=True),
            routes=routes,
            artifacts_root=str(home),
        )
        self._project = project
        self._home = home
        self._extra = extras

    def _map(self, path: str) -> str:
        return map_file_path(path, project=self._project, home=self._home, extra=self._extra)

    def _map_optional(self, path: str | None) -> str | None:
        return None if path is None else self._map(path)

    def _resolve_path(self, key: str) -> Path:
        mapped = self._map(key)
        for root in (self._home, *self._extra):
            text = root.as_posix().rstrip("/")
            if mapped == text or mapped.startswith(text + "/"):
                return Path(mapped)
        return super()._resolve_path(mapped)

    def ls(self, path: str) -> LsResult:
        return super().ls(self._map(path))

    async def als(self, path: str) -> LsResult:
        return await super().als(self._map(path))

    def read(self, file_path: str, offset: int = 0, limit: int = 2000) -> ReadResult:
        try:
            return super().read(self._map(file_path), offset=offset, limit=limit)
        except ValueError as exc:
            return ReadResult(error=str(exc))

    async def aread(self, file_path: str, offset: int = 0, limit: int = 2000) -> ReadResult:
        try:
            return await super().aread(self._map(file_path), offset=offset, limit=limit)
        except ValueError as exc:
            return ReadResult(error=str(exc))

    def write(self, file_path: str, content: str) -> WriteResult:
        return super().write(self._map(file_path), content)

    async def awrite(self, file_path: str, content: str) -> WriteResult:
        return await super().awrite(self._map(file_path), content)

    def edit(
        self,
        file_path: str,
        old_string: str,
        new_string: str,
        replace_all: bool = False,
    ) -> EditResult:
        return super().edit(self._map(file_path), old_string, new_string, replace_all=replace_all)

    async def aedit(
        self,
        file_path: str,
        old_string: str,
        new_string: str,
        replace_all: bool = False,
    ) -> EditResult:
        return await super().aedit(
            self._map(file_path), old_string, new_string, replace_all=replace_all
        )

    def delete(self, file_path: str) -> DeleteResult:
        return super().delete(self._map(file_path))

    async def adelete(self, file_path: str) -> DeleteResult:
        return await super().adelete(self._map(file_path))

    def grep(
        self,
        pattern: str,
        path: str | None = None,
        glob: str | None = None,
        *,
        max_count: int | None = None,
    ) -> GrepResult:
        return super().grep(pattern, self._map_optional(path), glob, max_count=max_count)

    async def agrep(
        self,
        pattern: str,
        path: str | None = None,
        glob: str | None = None,
        *,
        max_count: int | None = None,
    ) -> GrepResult:
        return await super().agrep(pattern, self._map_optional(path), glob, max_count=max_count)

    def glob(self, pattern: str, path: str | None = None) -> GlobResult:
        mapped = map_glob_pattern(
            pattern, project=self._project, home=self._home, extra=self._extra
        )
        return super().glob(mapped, self._map_optional(path))

    async def aglob(self, pattern: str, path: str | None = None) -> GlobResult:
        mapped = map_glob_pattern(
            pattern, project=self._project, home=self._home, extra=self._extra
        )
        return await super().aglob(mapped, self._map_optional(path))

    def upload_files(self, files: list[tuple[str, bytes]]) -> list[FileUploadResponse]:
        mapped = [(self._map(path), data) for path, data in files]
        return super().upload_files(mapped)

    async def aupload_files(self, files: list[tuple[str, bytes]]) -> list[FileUploadResponse]:
        mapped = [(self._map(path), data) for path, data in files]
        return await super().aupload_files(mapped)

    def download_files(self, paths: list[str]) -> list[FileDownloadResponse]:
        return super().download_files([self._map(path) for path in paths])

    async def adownload_files(self, paths: list[str]) -> list[FileDownloadResponse]:
        return await super().adownload_files([self._map(path) for path in paths])
