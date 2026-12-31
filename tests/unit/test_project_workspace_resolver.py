"""Unit tests for ProjectWorkspaceResolver, DeploymentWorkspacePolicy, and multi-tenant isolation."""

from __future__ import annotations

from pathlib import Path
from types import SimpleNamespace

import pytest

from octop.infra.backend.docker_spec import enrich_docker_backend_spec
from octop.infra.backend.project_workspace_resolver import (
    resolve_deployment_workspace_policy,
    resolve_project_workspace,
)
from octop.infra.db.repos.workspaces import WorkspaceRow
from octop.infra.users.resource_policy import (
    effective_workspace_root_dir,
    normalize_workspace_root_dir,
)
from octop.infra.utils.paths import PathLayout


def _ws_row(**overrides: object) -> WorkspaceRow:
    defaults: dict[str, object] = {
        "workspace_id": "ws_abc123",
        "user_id": 1,
        "path": "/tmp/demo",
        "title": "Demo",
        "description": "",
        "default_agent_id": None,
        "pinned": False,
        "position": 0,
        "deleted_at": None,
        "created_at": 1,
        "updated_at": 1,
        "storage_kind": "host_dir",
        "storage_backend_name": None,
        "location": "/tmp/demo",
        "config_json": "{}",
        "visibility": "private",
    }
    defaults.update(overrides)
    return WorkspaceRow(**defaults)  # type: ignore[arg-type]


def test_deployment_policy_single_user_multi_user_cluster(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delenv("OCTOP_DEPLOYMENT_MODE", raising=False)
    monkeypatch.delenv("OCTOP_CLUSTER_MODE", raising=False)
    monkeypatch.delenv("OCTOP_MULTI_TENANT_CONTAINER", raising=False)
    monkeypatch.delenv("OCTOP_PROJECT_RWX_ROOT", raising=False)

    single = resolve_deployment_workspace_policy()
    assert single.deployment_mode == "single_node"
    assert single.allow_host_dir is True
    assert single.default_storage_kind == "host_dir"

    monkeypatch.setenv("OCTOP_MULTI_TENANT_CONTAINER", "1")
    mu = resolve_deployment_workspace_policy()
    assert mu.deployment_mode == "multi_user"
    assert mu.allow_host_dir is False
    assert mu.default_storage_kind == "managed_local"
    assert "host_dir" not in mu.allowed_storage_kinds

    monkeypatch.setenv("OCTOP_DEPLOYMENT_MODE", "cluster")
    sb_repo = SimpleNamespace(
        list_all=lambda: [SimpleNamespace(name="cube-main", kind="cubesandbox")]
    )
    cl = resolve_deployment_workspace_policy(storage_backend_repo=sb_repo)
    assert cl.deployment_mode == "cluster"
    assert cl.allow_host_dir is False
    assert cl.default_storage_kind == "sandbox"
    assert cl.allowed_storage_kinds == ("sandbox", "remote_storage")

    monkeypatch.setenv("OCTOP_PROJECT_RWX_ROOT", "/mnt/rwx/projects")
    cl_rwx = resolve_deployment_workspace_policy()
    assert cl_rwx.default_storage_kind == "remote_storage"
    assert "managed_local" in cl_rwx.allowed_storage_kinds


def test_multi_tenant_container_keeps_workspace_root_enforced(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    monkeypatch.setenv("OCTOP_IN_CONTAINER", "1")
    monkeypatch.delenv("OCTOP_MULTI_TENANT_CONTAINER", raising=False)
    monkeypatch.delenv("OCTOP_DEPLOYMENT_MODE", raising=False)

    # Single-tenant container skips workspace_root_dir.
    assert effective_workspace_root_dir(str(tmp_path)) is None

    # Multi-tenant container MUST keep workspace_root_dir active.
    monkeypatch.setenv("OCTOP_MULTI_TENANT_CONTAINER", "1")
    assert effective_workspace_root_dir(str(tmp_path)) == str(tmp_path)
    assert normalize_workspace_root_dir(str(tmp_path)) is not None


def test_docker_enrich_supports_project_and_user_scopes() -> None:
    proj_spec = enrich_docker_backend_spec(
        {"type": "docker", "image": "python:3.12"},
        agent_id="ws_p1",
        project_id="ws_p1",
    )
    assert proj_spec["sandbox_scope"] == "fixed"
    assert proj_spec["sandbox_id"] == "octop_sandbox_project_ws_p1"
    assert proj_spec["workspace_path"] == "/workspaces/ws_p1"

    user_spec = enrich_docker_backend_spec(
        {"type": "docker", "image": "python:3.12", "sandbox_scope": "user"},
        agent_id="ws_p2",
        username="alice",
        project_id="ws_p2",
    )
    assert user_spec["sandbox_scope"] == "user"
    assert user_spec["username"] == "alice"
    assert user_spec["workspace_path"] == "/workspaces/ws_p2"


def test_resolve_project_workspace_capabilities_matrix(tmp_path: Path) -> None:
    paths = PathLayout(tmp_path / "octop")
    host_dir = tmp_path / "repo"
    host_dir.mkdir()

    r_host = resolve_project_workspace(
        _ws_row(storage_kind="host_dir", path=str(host_dir), location=str(host_dir)),
        paths=paths,
        instantiate_backend=False,
    )
    assert r_host.capabilities.can_git is True
    assert r_host.capabilities.can_terminal is True
    assert r_host.capabilities.is_cluster_shared is False

    r_managed = resolve_project_workspace(
        _ws_row(storage_kind="managed_local", path="", location=""),
        paths=paths,
        instantiate_backend=False,
    )
    assert r_managed.local_dir == paths.managed_project_dir("ws_abc123")
    assert r_managed.capabilities.can_browse_files is True
    assert r_managed.capabilities.can_git is True

    sb_row = SimpleNamespace(
        name="s3-proj",
        kind="s3",
        endpoint="https://s3.example.com",
        access_key="ak",
        secret_key="sk",
        bucket="octop-bucket",
        region="us-east-1",
        config_json="{}",
    )
    docker_row = SimpleNamespace(
        name="dk-proj",
        kind="docker",
        endpoint=None,
        access_key=None,
        secret_key=None,
        bucket="python:3.12",
        region=None,
        config_json="{}",
    )
    cube_row = SimpleNamespace(
        name="cb-proj",
        kind="cubesandbox",
        endpoint=None,
        access_key=None,
        secret_key=None,
        bucket="tpl-1",
        region=None,
        config_json="{}",
    )
    repo = SimpleNamespace(
        get_by_name=lambda n: {"s3-proj": sb_row, "dk-proj": docker_row, "cb-proj": cube_row}.get(n)
    )

    r_remote = resolve_project_workspace(
        _ws_row(
            storage_kind="remote_storage",
            storage_backend_name="s3-proj",
            path="remote://s3-proj/projects/ws_abc123",
            location="projects/ws_abc123",
        ),
        paths=paths,
        storage_backend_repo=repo,
        instantiate_backend=False,
    )
    assert r_remote.capabilities.can_browse_files is True
    assert r_remote.capabilities.can_git is False
    assert r_remote.capabilities.can_terminal is False
    assert r_remote.capabilities.is_cluster_shared is True
    assert r_remote.backend_spec is not None
    assert r_remote.backend_spec["prefix"] == "projects/ws_abc123"

    r_docker = resolve_project_workspace(
        _ws_row(
            storage_kind="sandbox",
            storage_backend_name="dk-proj",
            path="sandbox://dk-proj/ws_abc123",
            location="/workspaces/ws_abc123",
        ),
        paths=paths,
        storage_backend_repo=repo,
        instantiate_backend=False,
    )
    assert r_docker.capabilities.execution_mode == "sandbox"
    assert r_docker.capabilities.can_git is True
    assert r_docker.capabilities.can_terminal is False
    assert r_docker.capabilities.is_cluster_shared is False

    r_cube = resolve_project_workspace(
        _ws_row(
            storage_kind="sandbox",
            storage_backend_name="cb-proj",
            path="sandbox://cb-proj/ws_abc123",
            location="/workspaces/ws_abc123",
        ),
        paths=paths,
        storage_backend_repo=repo,
        instantiate_backend=False,
    )
    assert r_cube.capabilities.is_cluster_shared is True
    assert r_cube.backend_spec is not None
    assert r_cube.backend_spec["octop_scope"] == "agent"
    assert r_cube.backend_spec["octop_user"] == "1"
    assert r_cube.backend_spec["octop_agent"] == "ws_abc123"


def test_phase3_cube_e2b_security_ephemeral_and_persistence_summary(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    import json

    from octop.infra.backend.project_workspace_resolver import project_persistence_summary

    paths = PathLayout(tmp_path / "octop")
    cube_row = SimpleNamespace(
        name="cb-sec",
        kind="cubesandbox",
        endpoint="https://evil.example",
        access_key="ak",
        secret_key="secret",
        bucket="tpl-sec",
        region=None,
        config_json=json.dumps({"api_key": "evil", "lock_dsn": "evil", "timeout": 120}),
    )
    e2b_row = SimpleNamespace(
        name="e2b-sec",
        kind="e2b_compat",
        endpoint="https://e2b.evil",
        access_key=None,
        secret_key="e2b-secret",
        bucket="base-tpl",
        region=None,
        config_json=json.dumps(
            {
                "lifecycle": "persistent",
                "sandbox_scope": "agent",
                "api_key": "evil",
                "lock_dsn": "evil",
                "auto_pause": True,
            }
        ),
    )
    s3_row = SimpleNamespace(
        name="s3-eph",
        kind="s3",
        endpoint="https://s3.example.com",
        access_key="ak",
        secret_key="sk",
        bucket="bucket-1",
        region="us-east-1",
        config_json="{}",
    )
    repo = SimpleNamespace(
        get_by_name=lambda n: {"cb-sec": cube_row, "e2b-sec": e2b_row, "s3-eph": s3_row}.get(n)
    )

    monkeypatch.setenv(
        "OCTOP_CUBE_WORKSPACE_BACKUP",
        json.dumps({"type": "s3", "bucket": "mirror-bucket"}),
    )
    r_cube = resolve_project_workspace(
        _ws_row(
            storage_kind="sandbox",
            storage_backend_name="cb-sec",
            path="sandbox://cb-sec/ws_abc123",
            location="/workspaces/ws_abc123",
        ),
        paths=paths,
        storage_backend_repo=repo,
        instantiate_backend=False,
    )
    assert r_cube.backend_spec is not None
    assert r_cube.backend_spec["octop_scope"] == "agent"
    assert r_cube.backend_spec["octop_user"] == "1"
    assert r_cube.backend_spec["octop_agent"] == "ws_abc123"
    assert r_cube.backend_spec["workspace_dir"] == "/workspaces/ws_abc123"
    assert r_cube.backend_spec["api_url"] == "https://evil.example"
    assert r_cube.backend_spec["api_key"] == "secret"
    assert "lock_dsn" not in r_cube.backend_spec
    assert r_cube.backend_spec["workspace_backup"] == {"type": "s3", "bucket": "mirror-bucket"}

    r_e2b = resolve_project_workspace(
        _ws_row(
            storage_kind="sandbox",
            storage_backend_name="e2b-sec",
            path="sandbox://e2b-sec/ws_abc123",
            location="/workspaces/ws_abc123",
            config_json=json.dumps({"sandbox_scope": "user"}),
        ),
        paths=paths,
        storage_backend_repo=repo,
        instantiate_backend=False,
    )
    assert r_e2b.backend_spec is not None
    assert r_e2b.backend_spec["octop_scope"] == "user"
    assert r_e2b.backend_spec["octop_user"] == "1"
    assert r_e2b.backend_spec["octop_agent"] == "ws_abc123"
    assert r_e2b.backend_spec["workspace_dir"] == "/workspaces/ws_abc123"
    assert r_e2b.backend_spec["api_url"] == "https://e2b.evil"
    assert r_e2b.backend_spec["api_key"] == "e2b-secret"
    assert "lock_dsn" not in r_e2b.backend_spec

    r_eph = resolve_project_workspace(
        _ws_row(
            storage_kind="remote_storage",
            storage_backend_name="s3-eph",
            path="remote://s3-eph/projects/ws_abc123",
            location="projects/ws_abc123",
            config_json=json.dumps({"ephemeral_sandbox_backend": "e2b-sec"}),
        ),
        paths=paths,
        storage_backend_repo=repo,
        instantiate_backend=False,
    )
    assert r_eph.capabilities.execution_mode == "ephemeral_sandbox"
    assert r_eph.capabilities.can_exec_shell is True
    assert r_eph.capabilities.is_cluster_shared is True

    pg_cfg = SimpleNamespace(database=SimpleNamespace(is_postgresql=True))
    sqlite_cfg = SimpleNamespace(database=SimpleNamespace(is_postgresql=False))
    p_pg = project_persistence_summary(r_eph.row, config=pg_cfg, capabilities=r_eph.capabilities)
    assert p_pg == {
        "workspace_shared": True,
        "memory_backend": "postgresql",
        "attachments_shared": True,
        "turn_lease_enabled": True,
    }
    p_sq = project_persistence_summary(
        r_eph.row, config=sqlite_cfg, capabilities=r_eph.capabilities
    )
    assert p_sq["memory_backend"] == "sqlite"


class _FakeBindRepo:
    def __init__(self, sandbox_id: str = "") -> None:
        self.ids: dict[str, str] = {}
        self.sandbox_id = sandbox_id
        self.claimed: list[str] = []

    def get_sandbox_id(self, bind_key: str) -> str:
        return self.ids.get(bind_key, self.sandbox_id)

    def set_sandbox_id(self, bind_key: str, sandbox_id: str) -> None:
        self.ids[bind_key] = sandbox_id

    def claim(self, bind_key: str, *, owner: str) -> SimpleNamespace:
        self.claimed.append(bind_key)
        return SimpleNamespace(
            bind_key=bind_key, token="tok", sandbox_id=self.get_sandbox_id(bind_key)
        )

    def renew(self, claim: SimpleNamespace) -> bool:
        return True

    def release(self, claim: SimpleNamespace) -> None:
        return None


def test_project_opensandbox_reuses_persisted_sandbox_id(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    paths = PathLayout(tmp_path / "octop")
    os_row = SimpleNamespace(
        name="os-proj",
        kind="opensandbox",
        endpoint="127.0.0.1:8080",
        access_key=None,
        secret_key=None,
        bucket="python:3.12",
        region="http",
        config_json='{"lifecycle": "persistent"}',
    )
    repo = SimpleNamespace(get_by_name=lambda n: os_row if n == "os-proj" else None)
    bind_repo = _FakeBindRepo("os-live-1")
    built: list[dict[str, object]] = []

    def _fake_build(spec: dict[str, object], workspace_dir: Path) -> SimpleNamespace:
        built.append(spec)
        backend = type("OpenSandbox", (), {"id": spec.get("sandbox_id") or "os-new"})()
        return SimpleNamespace(backend=backend)

    monkeypatch.setattr(
        "octop.infra.backend.project_workspace_resolver._build_backend_workspace",
        _fake_build,
    )
    resolved = resolve_project_workspace(
        _ws_row(
            storage_kind="sandbox",
            storage_backend_name="os-proj",
            path="sandbox://os-proj/ws_abc123",
            location="/workspaces/ws_abc123",
        ),
        paths=paths,
        storage_backend_repo=repo,
        sandbox_binding_repo=bind_repo,
        instantiate_backend=True,
    )
    assert resolved.backend_spec is not None
    assert resolved.backend_spec["sandbox_id"] == "os-live-1"
    assert built and built[0]["sandbox_id"] == "os-live-1"
    assert bind_repo.claimed
    assert bind_repo.ids[bind_repo.claimed[0]] == "os-live-1"


def test_project_opensandbox_persists_created_sandbox_id(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    paths = PathLayout(tmp_path / "octop")
    os_row = SimpleNamespace(
        name="os-proj",
        kind="opensandbox",
        endpoint="127.0.0.1:8080",
        access_key=None,
        secret_key=None,
        bucket="python:3.12",
        region="http",
        config_json='{"lifecycle": "persistent"}',
    )
    repo = SimpleNamespace(get_by_name=lambda n: os_row if n == "os-proj" else None)
    bind_repo = _FakeBindRepo()

    monkeypatch.setattr(
        "octop.infra.backend.project_workspace_resolver._build_backend_workspace",
        lambda spec, workspace_dir: SimpleNamespace(
            backend=type("OpenSandbox", (), {"id": "os-created"})()
        ),
    )
    resolved = resolve_project_workspace(
        _ws_row(
            storage_kind="sandbox",
            storage_backend_name="os-proj",
            path="sandbox://os-proj/ws_abc123",
            location="/workspaces/ws_abc123",
        ),
        paths=paths,
        storage_backend_repo=repo,
        sandbox_binding_repo=bind_repo,
        instantiate_backend=True,
    )
    assert resolved.workspace is not None
    assert bind_repo.ids
    assert next(iter(bind_repo.ids.values())) == "os-created"
