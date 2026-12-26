"""Sandbox and execution-backend enforcement for cron scripts."""

from __future__ import annotations

import shutil
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest

from octop.infra.cron.script_run import SCRIPT_TIMEOUT_SECONDS, ScriptRunError, run_cron_script


class _PureStorageWorkspace:
    """Workspace backed by a non-executing storage backend."""

    def __init__(self, root: Path) -> None:
        self.workspace_dir = root
        self.backend = object()

    async def aread_text(self, path: str) -> str | None:
        file = self.workspace_dir / path
        if not file.is_file():
            return None
        return file.read_text(encoding="utf-8")

    async def aexists(self, path: str) -> bool:
        return (self.workspace_dir / path).is_file()


def _local_shell_workspace(tmp_path: Path) -> Any:
    from octop_harness.backends.workspace import BackendWorkspace

    from octop.infra.backend.resolve_backend import resolve_octop_backend

    spec = {
        "type": "local_shell",
        "root_dir": str(tmp_path.resolve()),
        "virtual_mode": True,
    }
    backend = resolve_octop_backend(spec, workspace_dir=tmp_path)
    return BackendWorkspace(backend, tmp_path, system_files_path=".octop"), spec


def _filesystem_composite_workspace(tmp_path: Path) -> Any:
    from octop_harness.backends.workspace import BackendWorkspace

    from octop.infra.backend.resolve_backend import resolve_octop_backend

    spec = {
        "type": "filesystem",
        "root_dir": str(tmp_path.resolve()),
        "virtual_mode": True,
    }
    backend = resolve_octop_backend(spec, workspace_dir=tmp_path)
    return BackendWorkspace(backend, tmp_path, system_files_path=".octop")


@pytest.mark.asyncio
@pytest.mark.parametrize("backend_type", ["filesystem", "s3", "cos", "postgres"])
async def test_non_executing_backends_never_fall_back_to_host(
    tmp_path: Path, backend_type: str
) -> None:
    marker = tmp_path / "pwned.txt"
    with pytest.raises(ScriptRunError) as exc:
        await run_cron_script(
            lang="python",
            source="inline",
            body=f"from pathlib import Path; Path({str(marker)!r}).write_text('rce')",
            path=None,
            workspace=_PureStorageWorkspace(tmp_path),
            backend_spec={"type": backend_type},
        )
    assert exc.value.code == "backend_unsupported"
    assert not marker.exists()


@pytest.mark.asyncio
async def test_stopped_opensandbox_filesystem_fallback_is_rejected(tmp_path: Path) -> None:
    """A stopped OpenSandbox agent degrades its workspace to MountedCompositeBackend(filesystem).

    Even though ``MountedCompositeBackend`` defines an ``execute`` method and
    ``backend_spec`` still says ``opensandbox``, ``run_cron_script`` must unwrap
    ``default`` and refuse execution rather than running on the host.
    """
    workspace = _filesystem_composite_workspace(tmp_path)
    with pytest.raises(ScriptRunError) as exc:
        await run_cron_script(
            lang="bash",
            source="inline",
            body="echo should-not-run",
            path=None,
            workspace=workspace,
            backend_spec={"type": "opensandbox"},
        )
    assert exc.value.code == "backend_unsupported"


@pytest.mark.asyncio
async def test_composite_with_non_executing_default_is_rejected() -> None:
    sandbox = _Sandbox()
    with pytest.raises(ScriptRunError) as exc:
        await run_cron_script(
            lang="python",
            source="inline",
            body="print(1)",
            path=None,
            workspace=sandbox,
            backend_spec={
                "type": "composite",
                "default": {"type": "filesystem", "virtual_mode": True},
                "routes": {"/sandbox": {"type": "docker"}},
            },
        )
    assert exc.value.code == "backend_unsupported"
    assert sandbox.commands == []


@pytest.mark.asyncio
async def test_local_shell_inline_python_prints_stdout(tmp_path: Path) -> None:
    workspace, spec = _local_shell_workspace(tmp_path)
    result = await run_cron_script(
        lang="python",
        source="inline",
        body="print('cron-ok')",
        path=None,
        workspace=workspace,
        backend_spec=spec,
    )
    assert result.exit_code == 0
    assert result.stdout.strip() == "cron-ok"
    assert not list((tmp_path / ".octop" / "cron-scripts").glob("*.py"))


@pytest.mark.asyncio
async def test_local_shell_silent_script_normalizes_empty_sentinel(tmp_path: Path) -> None:
    workspace, spec = _local_shell_workspace(tmp_path)
    result = await run_cron_script(
        lang="python",
        source="inline",
        body="x = 1",
        path=None,
        workspace=workspace,
        backend_spec=spec,
    )
    assert result.exit_code == 0
    assert result.stdout == ""


@pytest.mark.asyncio
async def test_local_shell_file_script_runs_in_the_workspace(tmp_path: Path) -> None:
    workspace, spec = _local_shell_workspace(tmp_path)
    script = tmp_path / "jobs" / "hello.py"
    script.parent.mkdir()
    script.write_text("print('from-file')\n", encoding="utf-8")
    result = await run_cron_script(
        lang="python",
        source="file",
        body="",
        path="jobs/hello.py",
        workspace=workspace,
        backend_spec=spec,
    )
    assert result.exit_code == 0
    assert "from-file" in result.stdout


@pytest.mark.asyncio
async def test_local_shell_missing_workspace_file_fails(tmp_path: Path) -> None:
    workspace, spec = _local_shell_workspace(tmp_path)
    with pytest.raises(ScriptRunError) as exc:
        await run_cron_script(
            lang="python",
            source="file",
            body="",
            path="missing.py",
            workspace=workspace,
            backend_spec=spec,
        )
    assert exc.value.code == "unreadable"


@pytest.mark.asyncio
async def test_local_shell_failed_script_returns_nonzero_exit(tmp_path: Path) -> None:
    workspace, spec = _local_shell_workspace(tmp_path)
    result = await run_cron_script(
        lang="python",
        source="inline",
        body="import sys; sys.stderr.write('boom'); sys.exit(3)",
        path=None,
        workspace=workspace,
        backend_spec=spec,
    )
    assert result.exit_code == 3
    assert "boom" in (result.stderr or result.stdout)


@pytest.mark.asyncio
async def test_local_shell_bash_echo_when_present(tmp_path: Path) -> None:
    if shutil.which("bash") is None:
        pytest.skip("no bash on this host")
    workspace, spec = _local_shell_workspace(tmp_path)
    result = await run_cron_script(
        lang="bash",
        source="inline",
        body="echo cron-bash",
        path=None,
        workspace=workspace,
        backend_spec=spec,
    )
    assert result.exit_code == 0
    assert "cron-bash" in result.stdout


class _Sandbox:
    def __init__(self, *, exit_code: int = 0, output: str = "sandbox-ok\n") -> None:
        self.written: dict[str, str] = {}
        self.deleted: list[str] = []
        self.commands: list[str] = []
        self._exit_code = exit_code
        self._output = output
        self.backend = self

    def execute(self, command: str, *, timeout: int) -> SimpleNamespace:
        assert timeout == SCRIPT_TIMEOUT_SECONDS
        self.commands.append(command)
        return SimpleNamespace(exit_code=self._exit_code, output=self._output)

    async def amkdir(self, path: str) -> None:
        assert path == ".octop/cron-scripts"

    async def awrite_text(self, path: str, body: str) -> None:
        self.written[path] = body

    async def adelete(self, path: str) -> None:
        self.deleted.append(path)

    async def aexists(self, path: str) -> bool:
        return path in self.written


@pytest.mark.asyncio
async def test_sandbox_inline_python_is_written_then_deleted() -> None:
    sandbox = _Sandbox()
    result = await run_cron_script(
        lang="python",
        source="inline",
        body="print('sandbox-ok')",
        path=None,
        workspace=sandbox,
        backend_spec={"type": "docker"},
    )
    assert result.exit_code == 0
    assert result.stdout.strip() == "sandbox-ok"
    assert len(sandbox.written) == 1
    path = next(iter(sandbox.written))
    assert path.startswith(".octop/cron-scripts/")
    assert path.endswith(".py")
    assert sandbox.commands[0].startswith("python3 ")
    assert path in sandbox.commands[0]
    assert sandbox.deleted == [path]


@pytest.mark.asyncio
async def test_sandbox_maps_timeout_and_missing_interpreter() -> None:
    with pytest.raises(ScriptRunError) as timeout:
        await run_cron_script(
            lang="bash",
            source="inline",
            body="echo hi",
            path=None,
            workspace=_Sandbox(exit_code=124, output=""),
            backend_spec={"type": "docker"},
        )
    assert timeout.value.code == "timeout"
    with pytest.raises(ScriptRunError) as missing:
        await run_cron_script(
            lang="python",
            source="inline",
            body="print(1)",
            path=None,
            workspace=_Sandbox(exit_code=127, output=""),
            backend_spec={"type": "opensandbox"},
        )
    assert missing.value.code == "interpreter_missing"


@pytest.mark.asyncio
async def test_sandbox_missing_file_does_not_execute() -> None:
    sandbox = _Sandbox()

    async def _missing(_path: str) -> bool:
        return False

    sandbox.aexists = _missing  # type: ignore[method-assign]
    with pytest.raises(ScriptRunError) as exc:
        await run_cron_script(
            lang="python",
            source="file",
            body="",
            path="jobs/missing.py",
            workspace=sandbox,
            backend_spec={"type": "docker"},
        )
    assert exc.value.code == "unreadable"
    assert sandbox.commands == []
