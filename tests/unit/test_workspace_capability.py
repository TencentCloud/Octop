"""Unit tests for backend workspace capability classification."""

from __future__ import annotations

from pathlib import Path
from types import SimpleNamespace

import pytest

from octop.infra.backend.workspace_capability import (
    assert_agent_compatible_with_host_dir,
    classify_agent_workspace_capability,
    classify_expert_portability,
)
from octop.infra.errors import ErrorCode, OctopError


def test_host_local_and_managed_classification() -> None:
    expert_row = SimpleNamespace(kind="expert", bridge=False)
    cap_default = classify_agent_workspace_capability(expert_row, {})
    assert cap_default["mode"] == "host_local"
    assert cap_default["supports_host_workspace"] is True

    cap_root = classify_agent_workspace_capability(
        expert_row,
        {"backend": {"type": "local_shell", "root_dir": "/"}},
    )
    assert cap_root["mode"] == "host_local"
    assert cap_root["supports_host_workspace"] is True

    managed_row = SimpleNamespace(kind="managed", bridge=False)
    cap_managed = classify_agent_workspace_capability(managed_row, {})
    assert cap_managed["mode"] == "host_local"
    assert cap_managed["backend_kind"] == "managed_acp"


def test_scoped_local_classification_and_boundary(tmp_path: Path) -> None:
    jail = tmp_path / "jail"
    inside = jail / "repo-a"
    outside = tmp_path / "other"
    inside.mkdir(parents=True)
    outside.mkdir(parents=True)

    row = SimpleNamespace(kind="expert", bridge=False)
    cap = classify_agent_workspace_capability(
        row,
        {"backend": {"type": "local_shell", "root_dir": str(jail)}},
    )
    assert cap["mode"] == "scoped_local"
    assert cap["supports_host_workspace"] is True
    assert Path(cap["allowed_root_dir"]).resolve() == jail.resolve()

    assert_agent_compatible_with_host_dir(cap, inside, agent_id="scoped")
    with pytest.raises(OctopError) as exc_info:
        assert_agent_compatible_with_host_dir(cap, outside, agent_id="scoped")
    assert exc_info.value.code == ErrorCode.WORKSPACE_OUTSIDE_AGENT_ROOT


@pytest.mark.parametrize(
    "backend_type", ["docker", "opensandbox", "cubesandbox", "e2b_compat", "s3", "oss", "postgres"]
)
def test_sandbox_and_remote_backends_are_isolated(backend_type: str, tmp_path: Path) -> None:
    row = SimpleNamespace(kind="expert", bridge=False)
    cap = classify_agent_workspace_capability(
        row,
        {"backend": {"type": backend_type}},
    )
    assert cap["mode"] == "sandbox_isolated"
    assert cap["supports_host_workspace"] is False
    assert cap["backend_kind"] == backend_type

    with pytest.raises(OctopError) as exc_info:
        assert_agent_compatible_with_host_dir(cap, tmp_path, agent_id="sandboxed")
    assert exc_info.value.code == ErrorCode.WORKSPACE_BACKEND_INCOMPATIBLE


def test_bridge_agent_is_sandbox_isolated() -> None:
    row = SimpleNamespace(kind="expert", bridge=True)
    cap = classify_agent_workspace_capability(row, {})
    assert cap["mode"] == "sandbox_isolated"
    assert cap["backend_kind"] == "bridge"
    assert cap["reason_code"] == "remote_bridge"


@pytest.mark.parametrize(
    "backend_type",
    ["local_shell", "filesystem", "docker", "cos", "s3", "postgres", "bwrap"],
)
def test_normal_experts_are_portable_regardless_of_backend(backend_type: str) -> None:
    row = SimpleNamespace(kind="expert", bridge=False)
    info = classify_expert_portability(row, {"backend": {"type": backend_type}})
    assert info == {
        "portability": "portable",
        "supports_project_overlay": True,
        "reason_code": None,
    }


def test_non_portable_expert_classifications() -> None:
    env_bound = classify_expert_portability(
        SimpleNamespace(kind="expert", bridge=False),
        {"portability": "env_bound"},
    )
    assert env_bound["portability"] == "env_bound"
    assert env_bound["supports_project_overlay"] is False

    managed = classify_expert_portability(SimpleNamespace(kind="managed", bridge=False), {})
    assert managed["portability"] == "external_runtime"
    assert managed["supports_project_overlay"] is False

    bridge = classify_expert_portability(SimpleNamespace(kind="expert", bridge=True), {})
    assert bridge["portability"] == "external_runtime"
    assert bridge["supports_project_overlay"] is False

    team = classify_expert_portability(SimpleNamespace(kind="team", bridge=False), {})
    assert team["portability"] == "external_runtime"
    assert team["supports_project_overlay"] is False
