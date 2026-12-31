"""Unit tests for sandbox ID persistence and bind leases."""

from __future__ import annotations

from pathlib import Path

import pytest

from octop.infra.backend.sandbox_bind import (
    inject_sandbox_id,
    sandbox_bind_key,
    sandbox_cluster_id,
    sandbox_id_from_backend,
)
from octop.infra.db.migrate import run_migrations
from octop.infra.db.pool import SqlitePool
from octop.infra.db.repos.sandbox_bindings import SandboxBindingRepo


@pytest.fixture
def repo(tmp_path: Path) -> SandboxBindingRepo:
    db = SqlitePool(tmp_path / "octop.db")
    run_migrations(db)
    return SandboxBindingRepo(db)


def test_bind_key_includes_scope_and_cluster() -> None:
    assert (
        sandbox_bind_key(
            kind="cubesandbox",
            user_id=1,
            agent_id="a1",
            scope="agent",
            cluster="http://cube",
        )
        == "cubesandbox:agent:1:a1:http://cube"
    )
    assert (
        sandbox_bind_key(
            kind="cubesandbox",
            user_id=1,
            agent_id="a1",
            scope="user",
            cluster="http://cube",
        )
        == "cubesandbox:user:1:http://cube"
    )
    assert (
        sandbox_bind_key(
            kind="opensandbox",
            user_id=1,
            agent_id="a1",
            scope="agent",
            cluster="localhost:8080",
        )
        == "opensandbox:agent:1:a1:localhost:8080"
    )
    assert (
        sandbox_bind_key(
            kind="docker",
            user_id=1,
            agent_id="a1",
            scope="agent",
            cluster="local",
        )
        == "docker:agent:1:a1:local"
    )
    assert (
        sandbox_bind_key(
            kind="docker",
            user_id=1,
            agent_id="a1",
            scope="agent",
            cluster="tcp://10.0.0.8:2376",
        )
        == "docker:agent:1:a1:tcp://10.0.0.8:2376"
    )
    assert sandbox_cluster_id("docker") == "local"
    assert sandbox_cluster_id("docker", {"base_url": "tcp://10.0.0.8:2376"}) == (
        "tcp://10.0.0.8:2376"
    )


def test_inject_and_read_sandbox_id() -> None:
    spec = {"type": "cubesandbox", "template": "tpl"}
    assert inject_sandbox_id(spec, "cube-1")["sandbox_id"] == "cube-1"

    class CubeSandbox:
        id = "cube-1"

    assert sandbox_id_from_backend(CubeSandbox()) == "cube-1"


def test_schema_uses_sandbox_bindings_only(tmp_path: Path) -> None:
    db = SqlitePool(tmp_path / "octop.db")
    run_migrations(db)
    with db.connect() as conn:
        tables = {
            row["name"]
            for row in conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()
        }
    assert "sandbox_bindings" in tables
    assert "cube_sandbox_bindings" not in tables
    db.close()


def test_claim_persist_and_release(repo: SandboxBindingRepo) -> None:
    key = "cubesandbox:agent:1:a1:http://127.0.0.1:3000"
    first = repo.claim(key, owner="host:1")
    assert first is not None
    assert first.sandbox_id == ""
    assert repo.claim(key, owner="host:2") is None
    repo.set_sandbox_id(key, "cube-1")
    repo.release(first)
    second = repo.claim(key, owner="host:2")
    assert second is not None
    assert second.sandbox_id == "cube-1"
    repo.release(second)
