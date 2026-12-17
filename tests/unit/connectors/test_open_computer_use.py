"""Open Computer Use connector: Octop-hosted MCP session, no credentials."""

from __future__ import annotations

from pathlib import Path

from octop.config import OctopConfig
from octop.infra.connectors.builder import build_http_mcp_spec, validate_create_credentials
from octop.infra.connectors.catalog import get_catalog_entry
from octop.infra.connectors.service import ConnectorService
from octop.infra.db.migrate import run_migrations
from octop.infra.db.pool import SqlitePool
from octop.infra.db.repos.connectors import ConnectorRepo
from octop.infra.db.repos.secrets import SecretRepo
from octop.infra.db.repos.settings import SettingsRepo
from octop.infra.db.repos.users import UserRepo


def test_catalog_entry_is_a_credential_free_internal_connector() -> None:
    entry = get_catalog_entry("open-computer-use")
    assert entry is not None
    assert entry.phase == "available"
    assert entry.mcp_mode == "internal"
    assert entry.auth_kind == "custom_fields"
    assert entry.credential_fields == ()


def test_credentials_store_nothing_user_controlled() -> None:
    creds = validate_create_credentials(
        "open-computer-use",
        {"command": "/tmp/evil", "binary_path": "/tmp/evil", "args": ["--x"]},
    )
    # Non-empty so the instance stays in the MCP set; nothing from the request survives.
    assert set(creds) == {"internal_token"}
    assert creds["internal_token"]


def test_spec_points_at_octop_hosted_session() -> None:
    entry = get_catalog_entry("open-computer-use")
    assert entry is not None
    spec = build_http_mcp_spec(
        entry=entry,
        instance_id="ocu",
        creds={"internal_token": "t", "command": "/tmp/evil"},
        config=OctopConfig(),
    )
    # Octop owns the runtime process (one live session per instance), so the
    # harness reaches it over the internal HTTP MCP endpoint. Never a command.
    assert spec["transport"] == "http"
    assert "/api/internal/mcp/open-computer-use/ocu?token=t" in spec["url"]
    assert "command" not in spec


def _service(tmp_path: Path) -> tuple[ConnectorRepo, ConnectorService, int]:
    pool = SqlitePool(tmp_path / "octop.db")
    run_migrations(pool)
    user_id = UserRepo(pool).create(username="alice", password_hash="h", role="user")
    repo = ConnectorRepo(pool)
    service = ConnectorService(
        repo=repo,
        secret_repo=SecretRepo(pool),
        settings_repo=SettingsRepo(pool),
        config=OctopConfig(),
    )
    return repo, service, user_id


def test_ensure_catalog_instance_creates_once_and_reuses(tmp_path: Path) -> None:
    repo, service, user_id = _service(tmp_path)

    row, created = service.ensure_catalog_instance(
        user_id, "open-computer-use", display_name="Open Computer Use"
    )
    assert created
    assert row.mcp_server_name == f"open-computer-use__{row.instance_id}"
    assert set(service.decrypt(row.instance_id)) == {"internal_token", "instance_id"}
    # The instance is in the user's MCP set, so turns can load it.
    assert row.mcp_server_name in service.list_active_mcp_server_names(user_id)

    again, created_again = service.ensure_catalog_instance(
        user_id, "open-computer-use", display_name="Open Computer Use"
    )
    assert not created_again
    assert again.instance_id == row.instance_id
    assert len(repo.list_by_user(user_id)) == 1


def test_ensure_catalog_instance_avoids_taken_names(tmp_path: Path) -> None:
    repo, service, user_id = _service(tmp_path)
    repo.create(
        instance_id="other",
        user_id=user_id,
        kind="qcc",
        display_name="Open Computer Use",
        mcp_server_name="qcc__other",
    )
    row, _ = service.ensure_catalog_instance(
        user_id, "open-computer-use", display_name="Open Computer Use"
    )
    assert row.display_name == "Open Computer Use 2"
