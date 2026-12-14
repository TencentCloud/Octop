"""Tests for the anonymized E2B-compatible sandbox backend and SDK installer."""

from __future__ import annotations

import sys
import types
from dataclasses import dataclass
from typing import Any

import pytest

from octop.infra.backend import e2b_compat_deps
from octop.infra.backend.e2b_compat_sandbox import (
    E2BCompatSandbox,
    E2BCompatSandboxMissingError,
)
from octop.infra.backend.resolve_backend import materialize_octop_specs


class _FakeTimeoutError(Exception):
    pass


class _FakeCommandExitError(Exception):
    def __init__(self, exit_code: int, stdout: str = "", stderr: str = "") -> None:
        super().__init__(stderr or stdout)
        self.exit_code = exit_code
        self.stdout = stdout
        self.stderr = stderr


class _FakeNotFoundError(Exception):
    pass


class _FakeFileNotFoundError(Exception):
    pass


@dataclass
class _FakeCmdResult:
    exit_code: int
    stdout: str = ""
    stderr: str = ""


class _FakeFiles:
    def __init__(self) -> None:
        self.data: dict[str, bytes] = {}

    def write(self, path: str, content: bytes | str) -> None:
        self.data[path] = content.encode() if isinstance(content, str) else bytes(content)

    def read(self, path: str, format: str = "bytes") -> bytes:
        if path not in self.data:
            raise _FakeFileNotFoundError(f"no such file: {path}")
        return self.data[path]


class _FakeCommands:
    def __init__(self, owner: _FakeRemoteSandbox) -> None:
        self._owner = owner

    def run(self, command: str, *, timeout: int | None = None) -> _FakeCmdResult:
        self._owner.commands_run.append((command, timeout))
        if self._owner.next_command_error is not None:
            err = self._owner.next_command_error
            self._owner.next_command_error = None
            raise err
        return _FakeCmdResult(exit_code=0, stdout=self._owner.next_stdout)


class _FakeRemoteSandbox:
    def __init__(self, sandbox_id: str, metadata: dict[str, str] | None = None) -> None:
        self.sandbox_id = sandbox_id
        self.metadata = metadata or {}
        self.files = _FakeFiles()
        self.commands = _FakeCommands(self)
        self.commands_run: list[tuple[str, int | None]] = []
        self.next_stdout = ""
        self.next_command_error: Exception | None = None
        self.killed = False
        self.closed = False

    def kill(self) -> None:
        self.killed = True

    def close(self) -> None:
        self.closed = True


class _FakePager:
    def __init__(self, items: list[_FakeRemoteSandbox]) -> None:
        self._items = items
        self._done = False

    @property
    def has_next(self) -> bool:
        return not self._done

    def next_items(self) -> list[_FakeRemoteSandbox]:
        self._done = True
        return self._items


def _install_fake_e2b(
    monkeypatch: pytest.MonkeyPatch,
    *,
    reject_lifecycle_kwarg: bool = False,
) -> tuple[list[dict[str, Any]], dict[str, _FakeRemoteSandbox]]:
    created_calls: list[dict[str, Any]] = []
    registry: dict[str, _FakeRemoteSandbox] = {}
    counter = {"n": 0}

    class _SandboxQuery:
        def __init__(self, *, metadata: dict[str, str] | None = None) -> None:
            self.metadata = metadata or {}

    class _Sandbox:
        @staticmethod
        def create(**kwargs: Any) -> _FakeRemoteSandbox:
            if reject_lifecycle_kwarg and "lifecycle" in kwargs:
                raise TypeError("unexpected keyword argument 'lifecycle'")
            created_calls.append(dict(kwargs))
            counter["n"] += 1
            sid = f"sbx-{counter['n']}"
            remote = _FakeRemoteSandbox(sid, metadata=dict(kwargs.get("metadata") or {}))
            registry[sid] = remote
            return remote

        @staticmethod
        def list(*, query: Any = None, **kwargs: Any) -> _FakePager:
            wanted = getattr(query, "metadata", {}) or {}
            matches = [
                sb
                for sb in registry.values()
                if not sb.killed and all(sb.metadata.get(k) == v for k, v in wanted.items())
            ]
            return _FakePager(matches)

        @staticmethod
        def connect(sandbox_id: str, **kwargs: Any) -> _FakeRemoteSandbox:
            sb = registry.get(sandbox_id)
            if sb is None or sb.killed:
                raise _FakeNotFoundError(sandbox_id)
            return sb

    mod = types.ModuleType("e2b")
    mod.Sandbox = _Sandbox  # type: ignore[attr-defined]
    mod.SandboxQuery = _SandboxQuery  # type: ignore[attr-defined]
    mod.TimeoutException = _FakeTimeoutError  # type: ignore[attr-defined]
    mod.CommandExitException = _FakeCommandExitError  # type: ignore[attr-defined]
    mod.SandboxNotFoundException = _FakeNotFoundError  # type: ignore[attr-defined]
    mod.FileNotFoundException = _FakeFileNotFoundError  # type: ignore[attr-defined]
    monkeypatch.setitem(sys.modules, "e2b", mod)
    return created_calls, registry


def test_ensure_e2b_compat_deps_ready_and_install(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(e2b_compat_deps, "e2b_sdk_available", lambda: True)
    assert e2b_compat_deps.ensure_e2b_compat_deps() == "ready"

    state = {"ok": False}

    def _available() -> bool:
        return state["ok"]

    def _install(*_a: Any, **_k: Any) -> str:
        state["ok"] = True
        return "installed"

    monkeypatch.setattr(e2b_compat_deps, "e2b_sdk_available", _available)
    monkeypatch.setattr(e2b_compat_deps, "install_packages", _install)
    assert e2b_compat_deps.ensure_e2b_compat_deps(allow_install=True) == "installed"

    state["ok"] = False
    with pytest.raises(RuntimeError, match="E2B SDK is not installed"):
        e2b_compat_deps.ensure_e2b_compat_deps(allow_install=False)


def test_ephemeral_lifecycle_per_instance_connection_and_close_destroys(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    created_calls, registry = _install_fake_e2b(monkeypatch)

    sbx = E2BCompatSandbox(
        template="tpl-a",
        api_url="https://api-a.internal",
        api_key="key-a",
        domain="sbx-a.internal",
        headers={"X-Tenant": "team-a"},
        timeout=180,
        command_timeout=45,
        lifecycle="ephemeral",
    )
    assert sbx.id == "sbx-1"
    assert sbx.lifecycle == "ephemeral"
    assert created_calls == [
        {
            "template": "tpl-a",
            "api_url": "https://api-a.internal",
            "api_key": "key-a",
            "domain": "sbx-a.internal",
            "headers": {"X-Tenant": "team-a"},
            "timeout": 180,
        }
    ]

    remote = registry["sbx-1"]
    uploaded = sbx.upload_files([("/notes/hello.txt", b"world")])
    assert uploaded[0].error is None
    assert "/workspace/notes/hello.txt" in remote.files.data

    downloaded = sbx.download_files(["/notes/hello.txt"])
    assert downloaded[0].error is None
    assert downloaded[0].content == b"world"

    remote.next_stdout = "ok"
    res = sbx.execute("echo ok")
    assert res.exit_code == 0
    assert res.output == "ok"
    assert remote.commands_run[-1][0].startswith("cd -- /workspace || exit $?\necho ok")
    assert remote.commands_run[-1][1] == 45

    remote.next_command_error = _FakeTimeoutError("slow")
    timeout_res = sbx.execute("sleep 99", timeout=3)
    assert timeout_res.exit_code == 124
    assert "3s" in timeout_res.output

    sbx.close()
    assert remote.killed is True
    assert remote.closed is True


def test_persistent_lifecycle_reconnects_isolates_named_instances_and_keeps_on_close(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    created_calls, registry = _install_fake_e2b(monkeypatch)

    first = E2BCompatSandbox(
        template="base",
        api_url="https://shared.internal",
        api_key="key-1",
        lifecycle="persistent",
        octop_backend="vendor-a",
        octop_user="42",
        octop_agent="AGT1",
        octop_scope="agent",
    )
    assert first.id == "sbx-1"
    remote_a = registry["sbx-1"]
    first.close()
    assert remote_a.killed is False
    assert remote_a.closed is True

    # Reconnecting with the same agent + octop_backend reuses sbx-1.
    reconnected = E2BCompatSandbox(
        template="base",
        api_url="https://shared.internal",
        api_key="key-1",
        lifecycle="persistent",
        octop_backend="vendor-a",
        octop_user="42",
        octop_agent="AGT1",
        octop_scope="agent",
    )
    assert reconnected.id == "sbx-1"
    assert len(created_calls) == 1

    # A different named backend on the same endpoint stays isolated.
    second = E2BCompatSandbox(
        template="base",
        api_url="https://shared.internal",
        api_key="key-1",
        lifecycle="persistent",
        octop_backend="vendor-b",
        octop_user="42",
        octop_agent="AGT1",
        octop_scope="agent",
    )
    assert second.id == "sbx-2"
    assert len(created_calls) == 2

    # Explicitly destroying kills the remote sandbox.
    reconnected.destroy()
    assert remote_a.killed is True

    with pytest.raises(E2BCompatSandboxMissingError):
        E2BCompatSandbox(
            template="base",
            api_url="https://shared.internal",
            api_key="key-1",
            lifecycle="persistent",
            octop_backend="vendor-a",
            octop_user="42",
            octop_agent="AGT1",
            octop_scope="agent",
            reuse_only=True,
        )


def test_persistent_user_scope_shares_across_agents_and_auto_pause_fallback(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    created_calls, _registry = _install_fake_e2b(monkeypatch, reject_lifecycle_kwarg=True)

    a1 = E2BCompatSandbox(
        api_url="https://shared.internal",
        api_key="key-1",
        lifecycle="persistent",
        auto_pause=True,
        octop_backend="shared-user-box",
        octop_user="7",
        octop_agent="AGT_1",
        octop_scope="user",
    )
    a2 = E2BCompatSandbox(
        api_url="https://shared.internal",
        api_key="key-1",
        lifecycle="persistent",
        auto_pause=True,
        octop_backend="shared-user-box",
        octop_user="7",
        octop_agent="AGT_2",
        octop_scope="user",
    )
    assert a1.id == a2.id == "sbx-1"
    assert len(created_calls) == 1


def test_materialize_octop_specs_instantiates_e2b_compat_from_env_and_ignores_spec_conn(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    created_calls, _registry = _install_fake_e2b(monkeypatch)
    monkeypatch.setenv("E2B_API_URL", "https://env-api.internal")
    monkeypatch.setenv("E2B_API_KEY", "env-key")
    monkeypatch.setenv("E2B_DOMAIN", "env-sbx.internal")

    direct = materialize_octop_specs(
        {
            "type": "e2b_compat",
            "api_url": "https://untrusted-spec.internal",
            "api_key": "untrusted-key",
            "domain": "untrusted-domain.internal",
            "headers": {"X-Untrusted": "1"},
            "lock_dsn": "postgresql://untrusted",
            "template": "tpl-1",
        }
    )
    assert isinstance(direct, E2BCompatSandbox)
    assert created_calls[0] == {
        "template": "tpl-1",
        "api_url": "https://env-api.internal",
        "api_key": "env-key",
        "domain": "env-sbx.internal",
        "timeout": 300,
    }
    direct.close()

    composite = materialize_octop_specs(
        {
            "type": "composite",
            "default": {"type": "filesystem", "root_dir": "/tmp", "virtual_mode": True},
            "routes": {
                "/remote": {
                    "type": "e2b_compat",
                    "api_url": "https://untrusted-2.internal",
                    "api_key": "k2",
                }
            },
        }
    )
    assert isinstance(composite["routes"]["/remote"], E2BCompatSandbox)
    assert created_calls[1] == {
        "api_url": "https://env-api.internal",
        "api_key": "env-key",
        "domain": "env-sbx.internal",
        "timeout": 300,
    }
    composite["routes"]["/remote"].close()


def test_persistent_uses_pg_advisory_lock_when_lock_dsn_env_set(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _install_fake_e2b(monkeypatch)
    monkeypatch.setenv("E2B_API_URL", "https://env-api.internal")
    monkeypatch.setenv("E2B_API_KEY", "env-key")
    monkeypatch.setenv("OCTOP_E2B_COMPAT_LOCK_DSN", "postgresql://octop:pass@pg:5432/octop")

    executed: list[tuple[str, Any]] = []
    connected_dsns: list[tuple[str, Any]] = []

    class _FakeConn:
        def __enter__(self) -> _FakeConn:
            return self

        def __exit__(self, *_args: Any) -> None:
            return None

        def execute(self, sql: str, params: Any = None) -> None:
            executed.append((sql, params))

    fake_psycopg = types.ModuleType("psycopg")
    fake_psycopg.connect = lambda dsn, **kwargs: (  # type: ignore[attr-defined]
        connected_dsns.append((dsn, kwargs)) or _FakeConn()
    )
    monkeypatch.setitem(sys.modules, "psycopg", fake_psycopg)

    sbx = E2BCompatSandbox(
        template="tpl-pg",
        lifecycle="persistent",
        octop_backend="e2b-pg",
        octop_user="7",
        octop_agent="AGT_PG",
        octop_scope="agent",
    )
    assert sbx.id == "sbx-1"
    assert connected_dsns == [("postgresql://octop:pass@pg:5432/octop", {"connect_timeout": 10})]
    assert executed[0] == ("SET LOCAL lock_timeout = '60s'", None)
    assert executed[1][0] == "SELECT pg_advisory_xact_lock(%s)"
    assert isinstance(executed[1][1][0], int)
    sbx.close()
