"""Open Computer Use connector: upstream stdio MCP server, no credentials."""

from __future__ import annotations

from octop.config import OctopConfig
from octop.infra.connectors.builder import build_http_mcp_spec, validate_create_credentials
from octop.infra.connectors.catalog import get_catalog_entry


def test_catalog_entry_is_a_credential_free_stdio_connector() -> None:
    entry = get_catalog_entry("open-computer-use")
    assert entry is not None
    assert entry.phase == "available"
    assert entry.mcp_mode == "stdio"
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


def test_spec_launches_upstream_mcp_entry_point() -> None:
    entry = get_catalog_entry("open-computer-use")
    assert entry is not None
    spec = build_http_mcp_spec(
        entry=entry,
        instance_id="ocu",
        creds={"internal_token": "t", "command": "/tmp/evil"},
        config=OctopConfig(),
    )
    assert spec == {"transport": "stdio", "command": "open-computer-use", "args": ["mcp"]}
