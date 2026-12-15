"""Anonymized E2B SDK-compatible remote sandbox backend."""

from __future__ import annotations

import asyncio
import dataclasses
import hashlib
import importlib
import json
import os
import shlex
import threading
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from pathlib import PurePosixPath
from typing import Any, cast

from deepagents.backends.protocol import (
    FILE_NOT_FOUND,
    INVALID_PATH,
    IS_DIRECTORY,
    PERMISSION_DENIED,
    ExecuteResponse,
    FileDownloadResponse,
    FileUploadResponse,
)
from deepagents.backends.sandbox import BaseSandbox
from octop_harness.backends.utils import (
    sandbox_read_bytes_range,
    sandbox_read_text_bounded,
    sandbox_stat_file,
)

_LIFECYCLES = frozenset({"ephemeral", "persistent"})
_SCOPES = frozenset({"agent", "user"})
_CREATION_LOCKS_GUARD = threading.Lock()
_CREATION_LOCKS: dict[tuple[str, str, tuple[tuple[str, str], ...]], threading.Lock] = {}


def _load_e2b_sdk() -> Any:
    try:
        return importlib.import_module("e2b")
    except ModuleNotFoundError as exc:
        if exc.name == "e2b":
            raise ImportError(
                "E2B SDK is not installed. Install with: pip install 'e2b>=2.64,<3'."
            ) from exc
        raise


def _virtual_path(path: str) -> PurePosixPath:
    parsed = PurePosixPath(path)
    if parsed.anchor != "/" or ".." in parsed.parts or "\x00" in path or "\\" in path:
        raise ValueError(f"Invalid sandbox path: {path!r}")
    return parsed


@contextmanager
def _creation_lock(
    api_url: str | None,
    domain: str | None,
    identity: dict[str, str],
) -> Iterator[None]:
    """Serialize persistent sandbox lookup and creation within this process."""
    key = (
        api_url or "",
        domain or "",
        tuple(sorted((str(k), str(v)) for k, v in identity.items())),
    )
    with _CREATION_LOCKS_GUARD:
        lock = _CREATION_LOCKS.get(key)
        if lock is None:
            lock = threading.Lock()
            _CREATION_LOCKS[key] = lock
    with lock:
        yield


@contextmanager
def _pg_creation_lock(dsn: str, identity: dict[str, str]) -> Iterator[None]:
    """Serialize persistent discovery and creation across Octop processes."""
    import psycopg

    payload = json.dumps(identity, sort_keys=True).encode()
    digest = hashlib.sha256(b"octop:e2b_compat:" + payload).digest()
    key = int.from_bytes(digest[:8], byteorder="big", signed=True)
    connect = cast(Callable[..., Any], psycopg.connect)
    with connect(dsn, connect_timeout=10) as connection:
        connection.execute("SET LOCAL lock_timeout = '60s'")
        connection.execute("SELECT pg_advisory_xact_lock(%s)", (key,))
        yield


class E2BCompatSandboxMissingError(LookupError):
    """No remote sandbox matches the requested Octop workspace."""


class E2BCompatSandbox(BaseSandbox):
    """Run commands and file operations in an E2B SDK-compatible remote sandbox.

    Supports both ``ephemeral`` (create on attach, destroy on ``close()``) and
    ``persistent`` (keep alive on ``close()``, reconnect by metadata) lifecycles.
    Each instance carries its own connection options so multiple named backends
    can point to different endpoints, API keys, domains, and templates.
    """

    sandbox_fs = True
    virtual_mode = True

    def __init__(
        self,
        *,
        template: str | None = None,
        api_url: str | None = None,
        api_key: str | None = None,
        domain: str | None = None,
        headers: dict[str, str] | None = None,
        timeout: int = 300,
        command_timeout: int = 120,
        lifecycle: str = "ephemeral",
        auto_pause: bool = False,
        octop_backend: str | None = None,
        octop_user: str | None = None,
        octop_agent: str | None = None,
        octop_scope: str = "agent",
        workspace_dir: str = "/workspace",
        reuse_only: bool = False,
        lock_dsn: str | None = None,
        sandbox: Any | None = None,
    ) -> None:
        if timeout <= 0 or command_timeout <= 0:
            raise ValueError("Sandbox and command timeouts must be positive")
        normalized_lifecycle = (lifecycle or "ephemeral").strip().lower()
        if normalized_lifecycle not in _LIFECYCLES:
            raise ValueError("lifecycle must be 'ephemeral' or 'persistent'")
        normalized_scope = (octop_scope or "agent").strip().lower()
        if normalized_scope not in _SCOPES:
            raise ValueError("octop_scope must be 'agent' or 'user'")
        if bool(octop_user) != bool(octop_agent):
            raise ValueError("octop_user and octop_agent must be configured together")

        normalized_workspace = str(_virtual_path(workspace_dir or "/workspace"))
        self._workspace_dir = normalized_workspace
        self._lifecycle = normalized_lifecycle
        self._command_timeout = command_timeout
        self._sdk = _load_e2b_sdk() if sandbox is None else None
        self._sandbox: Any = None
        self._id = ""
        self._kill: Any = None

        resolved_api_url = (api_url or os.environ.get("E2B_API_URL") or "").strip() or None
        resolved_api_key = (api_key or os.environ.get("E2B_API_KEY") or "").strip() or None
        resolved_domain = (domain or os.environ.get("E2B_DOMAIN") or "").strip() or None
        self._connection = self._connection_options(
            api_url=resolved_api_url,
            api_key=resolved_api_key,
            domain=resolved_domain,
            headers=headers,
            require_endpoint=sandbox is None,
        )

        if sandbox is not None:
            self._attach(sandbox)
        elif normalized_lifecycle == "persistent" and octop_user and octop_agent:
            metadata: dict[str, str] = {
                "octop_user": str(octop_user),
                "octop_agent": str(octop_agent),
                "octop_scope": normalized_scope,
            }
            if octop_backend:
                metadata["octop_backend"] = str(octop_backend)
            identity = dict(metadata)
            if normalized_scope == "user":
                identity.pop("octop_agent", None)
            resolved_lock_dsn = (
                lock_dsn or os.environ.get("OCTOP_E2B_COMPAT_LOCK_DSN") or ""
            ).strip() or None
            lock_ctx = (
                _pg_creation_lock(resolved_lock_dsn, identity)
                if resolved_lock_dsn
                else _creation_lock(resolved_api_url, resolved_domain, identity)
            )
            with lock_ctx:
                existing = self._connect_existing(identity)
                if existing is not None:
                    self._attach(existing)
                    return
                if reuse_only:
                    raise E2BCompatSandboxMissingError(
                        "No E2B-compatible sandbox exists for this Octop workspace"
                    )
                self._attach(self._create(template, timeout, metadata, auto_pause=auto_pause))
        else:
            if reuse_only:
                raise ValueError(
                    "reuse_only requires persistent lifecycle with octop_user and octop_agent"
                )
            self._attach(self._create(template, timeout, None, auto_pause=False))

    @staticmethod
    def _connection_options(
        *,
        api_url: str | None,
        api_key: str | None,
        domain: str | None,
        headers: dict[str, str] | None,
        require_endpoint: bool,
    ) -> dict[str, Any]:
        if require_endpoint and not any((api_url, api_key, domain)):
            raise ValueError(
                "Configure at least one of E2B_API_URL, E2B_API_KEY, or E2B_DOMAIN in the environment for e2b_compat sandbox"
            )
        options: dict[str, Any] = {}
        if api_url is not None:
            options["api_url"] = api_url
        if api_key is not None:
            options["api_key"] = api_key
        if domain is not None:
            options["domain"] = domain
        if headers:
            options["headers"] = {str(k): str(v) for k, v in headers.items()}
        return options

    def _attach(self, sandbox: Any) -> None:
        self._sandbox = sandbox
        self._id = str(sandbox.sandbox_id)
        self._kill = getattr(sandbox, "kill", None)
        self._ensure_workspace_dir()

    def _ensure_workspace_dir(self) -> None:
        """Create the guest workspace directory if absent."""
        root = shlex.quote(self.sandbox_workspace_dir)
        result = self._run(f"mkdir -p -- {root}")
        if result.exit_code != 0:
            raise OSError(result.output or f"failed to create {self.sandbox_workspace_dir}")

    def _create(
        self,
        template: str | None,
        timeout: int,
        metadata: dict[str, str] | None,
        *,
        auto_pause: bool,
    ) -> Any:
        assert self._sdk is not None
        kwargs: dict[str, Any] = {"timeout": timeout, **self._connection}
        if template:
            kwargs["template"] = template
        if metadata is not None:
            kwargs["metadata"] = metadata
        if auto_pause:
            try:
                return self._sdk.Sandbox.create(
                    lifecycle={"on_timeout": "pause", "auto_resume": True},
                    **kwargs,
                )
            except TypeError:
                pass
        return self._sdk.Sandbox.create(**kwargs)

    def _connect_existing(self, identity: dict[str, str]) -> Any:
        assert self._sdk is not None
        sandbox_cls = self._sdk.Sandbox
        query_cls = getattr(self._sdk, "SandboxQuery", None)
        list_kwargs = dict(self._connection)
        if callable(query_cls):
            list_kwargs["query"] = query_cls(metadata=identity)
        listed = sandbox_cls.list(**list_kwargs)
        candidates: list[str] = []
        if hasattr(listed, "has_next") and callable(getattr(listed, "next_items", None)):
            while listed.has_next:
                for item in listed.next_items():
                    meta = getattr(item, "metadata", None) or {}
                    if all(meta.get(key) == value for key, value in identity.items()):
                        candidates.append(str(item.sandbox_id))
        else:
            for item in listed:
                meta = (
                    item.get("metadata")
                    if isinstance(item, dict)
                    else getattr(item, "metadata", None)
                ) or {}
                if all(meta.get(key) == value for key, value in identity.items()):
                    sid = (
                        item.get("sandbox_id") or item.get("sandboxID")
                        if isinstance(item, dict)
                        else getattr(item, "sandbox_id", None)
                    )
                    if sid:
                        candidates.append(str(sid))
        if len(candidates) > 1:
            raise RuntimeError(
                "Multiple E2B-compatible sandbox instances match this Octop workspace"
            )
        if not candidates:
            return None
        try:
            return sandbox_cls.connect(candidates[0], **self._connection)
        except Exception as exc:
            if not self._sdk_error(exc, "SandboxNotFoundError", "SandboxNotFoundException"):
                raise
            return None

    @property
    def sandbox_workspace_dir(self) -> str:
        """Return the workspace path inside the guest sandbox."""
        return self._workspace_dir

    @property
    def id(self) -> str:
        """Return the ID of the remote sandbox."""
        return self._id

    @property
    def lifecycle(self) -> str:
        """Return the configured lifecycle mode (``ephemeral`` or ``persistent``)."""
        return self._lifecycle

    def _handle(self) -> Any:
        if self._sandbox is None:
            raise RuntimeError("E2BCompatSandbox handle is closed")
        return self._sandbox

    def _sdk_error(self, exc: Exception, *names: str) -> bool:
        return self._sdk is not None and any(
            isinstance(exc, error_type)
            for name in names
            if isinstance(error_type := getattr(self._sdk, name, None), type)
        )

    def execute(self, command: str, *, timeout: int | None = None) -> ExecuteResponse:
        """Run a shell command in the guest workspace and preserve its status."""
        root = shlex.quote(self.sandbox_workspace_dir)
        return self._run(f"cd -- {root} || exit $?\n{command}", timeout=timeout)

    def _run(self, command: str, *, timeout: int | None = None) -> ExecuteResponse:
        """Run a command without changing the working directory."""
        seconds = self._command_timeout if timeout is None else timeout
        try:
            result = self._handle().commands.run(command, timeout=seconds)
        except Exception as exc:
            if isinstance(exc, TimeoutError) or self._sdk_error(exc, "TimeoutException"):
                return ExecuteResponse(
                    output=f"Command timed out after {seconds}s",
                    exit_code=124,
                    truncated=False,
                )
            if not self._sdk_error(exc, "CommandExitException"):
                raise
            result = exc

        output = "\n".join(part.rstrip("\n") for part in (result.stdout, result.stderr) if part)
        return ExecuteResponse(output=output, exit_code=int(result.exit_code), truncated=False)

    def stat_file(self, path: str) -> dict[str, Any] | None:
        """Probe exact byte size, directory flag, and mtime inside the sandbox."""
        try:
            target = self._map_path(path)
        except ValueError:
            return None
        return sandbox_stat_file(self, target)

    async def astat_file(self, path: str) -> dict[str, Any] | None:
        return await asyncio.to_thread(self.stat_file, path)

    def read_bytes_range(self, path: str, *, offset: int = 0, max_bytes: int) -> bytes | None:
        """Read at most *max_bytes* bytes starting at *offset* from a sandbox file."""
        try:
            target = self._map_path(path)
        except ValueError:
            return None
        return sandbox_read_bytes_range(self, target, offset=offset, max_bytes=max_bytes)

    async def aread_bytes_range(
        self, path: str, *, offset: int = 0, max_bytes: int
    ) -> bytes | None:
        return await asyncio.to_thread(
            lambda: self.read_bytes_range(path, offset=offset, max_bytes=max_bytes)
        )

    def read_text_bounded(self, path: str, *, limit: int = 10_000_000) -> str | None:
        """Read up to *limit* UTF-8 characters from a sandbox file without full-file loads."""
        try:
            target = self._map_path(path)
        except ValueError:
            return None
        return sandbox_read_text_bounded(self, target, limit=limit)

    async def aread_text_bounded(self, path: str, *, limit: int = 10_000_000) -> str | None:
        return await asyncio.to_thread(lambda: self.read_text_bounded(path, limit=limit))

    def mkdir_path(self, path: str) -> None:
        """Create a directory and any missing parents inside the workspace."""
        target = self._map_path(path)
        self._run_file_command(f"mkdir -p -- {shlex.quote(target)}")

    def move_path(self, src: str, dest: str) -> None:
        """Move a file or directory inside the workspace and create missing parents."""
        source, target = self._map_path(src), self._map_path(dest)
        if self.sandbox_workspace_dir in {source, target}:
            raise ValueError("Cannot move the sandbox workspace root")
        self._run_file_command(
            f"mkdir -p -- {shlex.quote(str(PurePosixPath(target).parent))} && "
            f"mv -- {shlex.quote(source)} {shlex.quote(target)}"
        )

    def delete_path(self, path: str) -> None:
        """Remove a file or directory tree inside the workspace."""
        target = self._map_path(path)
        if target == self.sandbox_workspace_dir:
            raise ValueError("Cannot delete the sandbox workspace root")
        self._run_file_command(f"rm -rf -- {shlex.quote(target)}")

    def _run_file_command(self, command: str) -> None:
        result = self.execute(command)
        if result.exit_code != 0:
            raise OSError(result.output)

    def upload_files(self, files: list[tuple[str, bytes]]) -> list[FileUploadResponse]:
        """Write binary files and report each path independently."""
        fs = self._handle().files
        responses: list[FileUploadResponse] = []
        for path, content in files:
            try:
                target = PurePosixPath(self._map_path(path))
            except ValueError:
                responses.append(FileUploadResponse(path=path, error=INVALID_PATH))
                continue
            try:
                self.mkdir_path(str(target.parent))
                fs.write(str(target), content)
            except Exception as exc:
                responses.append(FileUploadResponse(path=path, error=self._file_error(target, exc)))
            else:
                responses.append(FileUploadResponse(path=path))
        return responses

    def download_files(self, paths: list[str]) -> list[FileDownloadResponse]:
        """Read binary files and report each path independently."""
        fs = self._handle().files
        responses: list[FileDownloadResponse] = []
        for path in paths:
            try:
                target = PurePosixPath(self._map_path(path))
            except ValueError:
                responses.append(FileDownloadResponse(path=path, content=None, error=INVALID_PATH))
                continue
            try:
                content = bytes(fs.read(str(target), format="bytes"))
            except Exception as exc:
                responses.append(
                    FileDownloadResponse(
                        path=path, content=None, error=self._file_error(target, exc)
                    )
                )
            else:
                responses.append(FileDownloadResponse(path=path, content=content))
        return responses

    def _file_error(self, path: PurePosixPath, exc: Exception) -> str:
        message = str(exc)
        lower = message.lower()
        if isinstance(exc, IsADirectoryError) or "is a directory" in lower:
            return IS_DIRECTORY
        if isinstance(exc, PermissionError) or "permission denied" in lower:
            return PERMISSION_DENIED
        if (
            isinstance(exc, FileNotFoundError)
            or self._sdk_error(exc, "FilesystemNotFoundError", "FileNotFoundException")
            or "no such file" in lower
            or "file not found" in lower
            or ("does not exist" in lower and str(path).lower() in lower)
        ):
            quoted = shlex.quote(str(path))
            try:
                if self.execute(f"test -d {quoted}").exit_code == 0:
                    return IS_DIRECTORY
            except Exception:
                pass
            return FILE_NOT_FOUND
        return message or type(exc).__name__

    def _map_path(self, path: str) -> str:
        """Map an agent path onto the guest workspace directory."""
        root = self.sandbox_workspace_dir
        if "\x00" in path or "\\" in path:
            raise ValueError(f"Invalid sandbox path: {path!r}")
        raw = path.strip()
        if not raw or raw in {".", "./", "/"}:
            return root
        if ".." in PurePosixPath(raw).parts:
            raise ValueError(f"Invalid sandbox path: {path!r}")
        if raw == root or raw.startswith(root + "/"):
            return str(_virtual_path(raw))
        if raw.startswith("/"):
            guest = _virtual_path(raw)
            if guest == PurePosixPath("/"):
                return root
            return f"{root}{guest}"
        relative = raw
        while relative.startswith("./"):
            relative = relative.removeprefix("./")
        if not relative or relative == ".":
            return root
        return str(_virtual_path(f"{root}/{relative}"))

    def _to_virtual_path(self, container_or_any: str) -> str:
        """``{workspace}/foo`` → ``/foo`` for BackendWorkspace listings."""
        root = self.sandbox_workspace_dir
        raw = (container_or_any or "").strip().replace("\\", "/")
        if not raw or raw in {".", "./"}:
            return "/"
        if raw.startswith("/"):
            normalized = raw
        else:
            relative = raw
            while relative.startswith("./"):
                relative = relative.removeprefix("./")
            if not relative or relative == ".":
                return "/"
            normalized = f"{root}/{relative}"
        try:
            normalized = str(_virtual_path(normalized))
        except ValueError:
            return raw if raw.startswith("/") else "/"
        if normalized == root:
            return "/"
        prefix = root + "/"
        if normalized.startswith(prefix):
            return f"/{normalized[len(prefix) :]}"
        return raw if raw.startswith("/") else "/"

    def _rewrite_entry_path(self, entry: Any) -> Any:
        if isinstance(entry, dict):
            listed = entry.get("path")
            if listed is None:
                return entry
            return {**entry, "path": self._to_virtual_path(str(listed))}
        listed = getattr(entry, "path", None)
        if listed is None:
            return entry
        virtual = self._to_virtual_path(str(listed))
        if (
            dataclasses.is_dataclass(entry)
            and not isinstance(entry, type)
            and any(field.name == "path" and field.init for field in dataclasses.fields(entry))
        ):
            return dataclasses.replace(entry, path=virtual)
        replace = getattr(entry, "_replace", None)
        if (
            isinstance(entry, tuple)
            and hasattr(entry, "_fields")
            and "path" in entry._fields
            and callable(replace)
        ):
            return replace(path=virtual)
        entry.path = virtual
        return entry

    def read(self, file_path: str, offset: int = 0, limit: int = 2000) -> Any:
        return super().read(self._map_path(file_path), offset=offset, limit=limit)

    def write(self, file_path: str, content: str) -> Any:
        return super().write(self._map_path(file_path), content)

    def edit(
        self,
        file_path: str,
        old_string: str,
        new_string: str,
        replace_all: bool = False,
    ) -> Any:
        return super().edit(
            self._map_path(file_path), old_string, new_string, replace_all=replace_all
        )

    def delete(self, file_path: str) -> Any:
        return super().delete(self._map_path(file_path))

    def ls(self, path: str) -> Any:
        from deepagents.backends.protocol import LsResult

        result = super().ls(self._map_path(path))
        entries = getattr(result, "entries", None)
        rewritten = None if entries is None else [self._rewrite_entry_path(e) for e in entries]
        return LsResult(error=getattr(result, "error", None), entries=rewritten)

    def glob(self, pattern: str, path: str | None = None) -> Any:
        from deepagents.backends.protocol import GlobResult

        result = super().glob(pattern, self._map_path(path if path is not None else "/"))
        matches = getattr(result, "matches", None)
        rewritten = None if matches is None else [self._rewrite_entry_path(e) for e in matches]
        return GlobResult(
            error=getattr(result, "error", None),
            matches=rewritten,
            truncated=bool(getattr(result, "truncated", False)),
            truncation_reason=getattr(result, "truncation_reason", None),
        )

    def grep(
        self,
        pattern: str,
        path: str | None = None,
        glob: str | None = None,
        *,
        max_count: int | None = None,
    ) -> Any:
        from deepagents.backends.protocol import GrepResult

        mapped = self._map_path(path) if path is not None else self.sandbox_workspace_dir
        result = super().grep(pattern, path=mapped, glob=glob, max_count=max_count)
        matches = getattr(result, "matches", None)
        rewritten = None if matches is None else [self._rewrite_entry_path(e) for e in matches]
        return GrepResult(
            error=getattr(result, "error", None),
            matches=rewritten,
            truncated=bool(getattr(result, "truncated", False)),
        )

    async def als(self, path: str) -> Any:
        return await asyncio.to_thread(self.ls, path)

    async def aglob(self, pattern: str, path: str | None = None) -> Any:
        return await asyncio.to_thread(self.glob, pattern, path if path is not None else "/")

    async def agrep(
        self,
        pattern: str,
        path: str | None = None,
        glob: str | None = None,
        *,
        max_count: int | None = None,
    ) -> Any:
        return await asyncio.to_thread(self.grep, pattern, path, glob, max_count=max_count)

    async def aread(self, file_path: str, offset: int = 0, limit: int = 2000) -> Any:
        return await asyncio.to_thread(self.read, file_path, offset, limit)

    async def awrite(self, file_path: str, content: str) -> Any:
        return await asyncio.to_thread(self.write, file_path, content)

    async def aedit(
        self,
        file_path: str,
        old_string: str,
        new_string: str,
        replace_all: bool = False,
    ) -> Any:
        return await asyncio.to_thread(self.edit, file_path, old_string, new_string, replace_all)

    async def adelete(self, file_path: str) -> Any:
        return await asyncio.to_thread(self.delete, file_path)

    def _release_local_handle(self) -> None:
        sandbox, self._sandbox = self._sandbox, None
        closer = getattr(sandbox, "close", None)
        if callable(closer):
            closer()

    def close(self) -> None:
        """Close the backend: destroy ephemeral sandboxes, release persistent handles."""
        if self._lifecycle == "ephemeral" and self._sandbox is not None:
            self.destroy()
            return
        self._release_local_handle()

    def destroy(self) -> None:
        """Explicitly terminate the remote sandbox and release the local handle."""
        kill = self._kill
        self._kill = None
        if callable(kill):
            try:
                kill()
            except Exception as exc:
                if not self._sdk_error(exc, "SandboxNotFoundError", "SandboxNotFoundException"):
                    self._release_local_handle()
                    raise
        self._release_local_handle()


def e2b_compat_backend_from_spec(spec: dict[str, Any]) -> E2BCompatSandbox:
    """Build an :class:`E2BCompatSandbox` instance from a resolved spec dict."""
    scope = str(spec.get("octop_scope") or spec.get("sandbox_scope") or "agent").strip().lower()
    if scope not in _SCOPES:
        scope = "agent"
    timeout_raw = spec.get("timeout")
    command_timeout_raw = spec.get("command_timeout")
    return E2BCompatSandbox(
        template=cast(str | None, spec.get("template")),
        timeout=int(timeout_raw)
        if isinstance(timeout_raw, int) and not isinstance(timeout_raw, bool)
        else 300,
        command_timeout=(
            int(command_timeout_raw)
            if isinstance(command_timeout_raw, int) and not isinstance(command_timeout_raw, bool)
            else 120
        ),
        lifecycle=str(spec.get("lifecycle") or "ephemeral"),
        auto_pause=bool(spec.get("auto_pause", False)),
        octop_backend=cast(str | None, spec.get("octop_backend")),
        octop_user=cast(str | None, spec.get("octop_user")),
        octop_agent=cast(str | None, spec.get("octop_agent")),
        octop_scope=scope,
        workspace_dir=str(spec.get("workspace_dir") or "/workspace"),
        reuse_only=bool(spec.get("reuse_only", False)),
    )


__all__ = [
    "E2BCompatSandbox",
    "E2BCompatSandboxMissingError",
    "e2b_compat_backend_from_spec",
]
