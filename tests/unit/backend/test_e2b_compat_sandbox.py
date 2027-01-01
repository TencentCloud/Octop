"""Integration tests for Octop resolving harness E2B-compatible sandboxes."""

from __future__ import annotations

import sys
import types
from dataclasses import dataclass
from typing import Any

import pytest
from octop_harness.backends import e2b_compat_sandbox
from octop_harness.backends.composite import MountedCompositeBackend
from octop_harness.backends.e2b_compat_sandbox import E2BCompatSandbox

from octop.infra.backend.resolve_backend import resolve_octop_backend


@dataclass
class _FakeCmdResult:
    exit_code: int
    stdout: str = ""
    stderr: str = ""


class _FakeCommands:
    def run(self, command: str, *, timeout: int | None = None) -> _FakeCmdResult:
        return _FakeCmdResult(exit_code=0, stdout="")


class _FakeRemoteSandbox:
    def __init__(self, sandbox_id: str, metadata: dict[str, str] | None = None) -> None:
        self.sandbox_id = sandbox_id
        self.metadata = metadata or {}
        self.commands = _FakeCommands()
        self.killed = False
        self.closed = False

    def kill(self) -> None:
        self.killed = True

    def close(self) -> None:
        self.closed = True


def _install_fake_e2b(
    monkeypatch: pytest.MonkeyPatch,
) -> list[dict[str, Any]]:
    created_calls: list[dict[str, Any]] = []
    counter = {"n": 0}

    class _Sandbox:
        @staticmethod
        def create(**kwargs: Any) -> _FakeRemoteSandbox:
            created_calls.append(dict(kwargs))
            counter["n"] += 1
            return _FakeRemoteSandbox(
                f"sbx-{counter['n']}", metadata=dict(kwargs.get("metadata") or {})
            )

    mod = types.ModuleType("e2b")
    mod.Sandbox = _Sandbox  # type: ignore[attr-defined]
    monkeypatch.setitem(sys.modules, "e2b", mod)
    monkeypatch.setattr(e2b_compat_sandbox, "e2b", mod)
    return created_calls


def test_resolve_octop_backend_instantiates_e2b_compat_from_env_and_ignores_spec_conn(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Any,
) -> None:
    created_calls = _install_fake_e2b(monkeypatch)
    monkeypatch.setenv("E2B_API_URL", "https://env-api.internal")
    monkeypatch.setenv("E2B_API_KEY", "env-key")
    monkeypatch.setenv("E2B_DOMAIN", "env-sbx.internal")

    env_only = resolve_octop_backend(
        {"type": "e2b_compat", "template": "tpl-1"},
        workspace_dir=tmp_path,
    )
    assert isinstance(env_only, E2BCompatSandbox)
    assert created_calls[0] == {
        "template": "tpl-1",
        "api_url": "https://env-api.internal",
        "api_key": "env-key",
        "domain": "env-sbx.internal",
        "timeout": 300,
    }
    env_only.close()

    direct = resolve_octop_backend(
        {
            "type": "e2b_compat",
            "api_url": "https://named-backend.internal",
            "api_key": "named-key",
            "domain": "named-domain.internal",
            "headers": {"X-Untrusted": "1"},
            "lock_dsn": "postgresql://untrusted",
            "template": "tpl-2",
        },
        workspace_dir=tmp_path,
    )
    assert isinstance(direct, E2BCompatSandbox)
    assert created_calls[1]["api_url"] == "https://named-backend.internal"
    assert created_calls[1]["api_key"] == "named-key"
    assert created_calls[1]["domain"] == "named-domain.internal"
    assert "headers" not in created_calls[1]
    direct.close()

    composite = resolve_octop_backend(
        {
            "type": "composite",
            "default": {"type": "filesystem", "root_dir": str(tmp_path), "virtual_mode": True},
            "routes": {
                "/remote": {
                    "type": "e2b_compat",
                    "api_url": "https://named-2.internal",
                    "api_key": "k2",
                }
            },
        },
        workspace_dir=tmp_path,
    )
    assert isinstance(composite, MountedCompositeBackend)
    remote_route = composite.routes["/remote"]
    assert isinstance(remote_route, E2BCompatSandbox)
    assert created_calls[2]["api_url"] == "https://named-2.internal"
    assert created_calls[2]["api_key"] == "k2"
    remote_route.close()
