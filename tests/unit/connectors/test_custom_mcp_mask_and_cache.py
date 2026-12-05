"""Targeted tests for #3065 (MCP secrets mask protection & partial PATCH) and #3066 (dist hot-refresh)."""

from __future__ import annotations

import os
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest

from octop.infra.agents.manager import AgentManager
from octop.infra.connectors.custom_mcp import (
    is_masked_secret_placeholder,
    merge_preserved_env_and_headers,
    merge_preserved_oauth,
)
from octop.infra.connectors.mcp_tool_cache import fingerprint_mcp_spec


def test_is_masked_secret_placeholder_recognizes_common_masks() -> None:
    assert is_masked_secret_placeholder("****PwbY")
    assert is_masked_secret_placeholder("********")
    assert is_masked_secret_placeholder("••••••••")
    assert is_masked_secret_placeholder("sk-****")
    assert is_masked_secret_placeholder("Bearer ****PwbY")
    assert is_masked_secret_placeholder("Token abcd****")
    assert not is_masked_secret_placeholder("")
    assert not is_masked_secret_placeholder("real-secret-value-12345")
    assert not is_masked_secret_placeholder("Bearer real_tok_987654")


def test_merge_preserved_env_and_headers_keeps_existing_and_rejects_new_masks() -> None:
    existing = {
        "svc_stdio": {
            "transport": "stdio",
            "command": "node",
            "args": ["/app/index.js"],
            "env": {"API_KEY": "real-key-1", "OTHER": "keep-me"},
        },
        "svc_http": {
            "transport": "streamable_http",
            "url": "https://example.com/mcp",
            "headers": {"Authorization": "Bearer real-token-99"},
        },
    }
    incoming = {
        "svc_stdio": {
            "transport": "stdio",
            "command": "node",
            "args": ["/app/index.js"],
            "env": {"API_KEY": "****ey-1", "OTHER": "updated"},
        },
        "svc_http": {
            "transport": "streamable_http",
            "url": "https://example.com/mcp",
            "headers": {"Authorization": "Bearer ****en-99"},
        },
    }
    merged = merge_preserved_env_and_headers(incoming, existing)
    assert merged["svc_stdio"]["env"]["API_KEY"] == "real-key-1"
    assert merged["svc_stdio"]["env"]["OTHER"] == "updated"
    assert merged["svc_http"]["headers"]["Authorization"] == "Bearer real-token-99"

    # Masked value for a brand-new key without existing secret must be rejected.
    with pytest.raises(ValueError, match="masked placeholder"):
        merge_preserved_env_and_headers(
            {
                "svc_stdio": {
                    "transport": "stdio",
                    "command": "node",
                    "args": ["/app/index.js"],
                    "env": {"NEW_SECRET": "****PwbY"},
                }
            },
            existing,
        )


def test_merge_preserved_oauth_rejects_masked_new_client_secret() -> None:
    existing = {
        "remote": {
            "transport": "streamable_http",
            "url": "https://example.com/mcp",
            "oauth_client": {"client_id": "cid-1", "client_secret": "real-secret"},
        }
    }
    kept = merge_preserved_oauth(
        {
            "remote": {
                "transport": "streamable_http",
                "url": "https://example.com/mcp",
                "oauth_client": {"client_id": "cid-1", "client_secret": "********"},
            }
        },
        existing,
    )
    assert kept["remote"]["oauth_client"]["client_secret"] == "real-secret"

    with pytest.raises(ValueError, match="masked placeholder"):
        merge_preserved_oauth(
            {
                "remote": {
                    "transport": "streamable_http",
                    "url": "https://example.com/mcp",
                    "oauth_client": {"client_id": "cid-2", "client_secret": "****PwbY"},
                }
            },
            existing,
        )


def test_fingerprint_mcp_spec_detects_stdio_entrypoint_file_changes(tmp_path: Path) -> None:
    dist_file = tmp_path / "dist" / "index.js"
    dist_file.parent.mkdir(parents=True)
    dist_file.write_text("console.log('v1');\n", encoding="utf-8")

    spec = {
        "transport": "stdio",
        "command": "node",
        "args": ["--enable-source-maps", str(dist_file)],
    }
    fp1 = fingerprint_mcp_spec(spec)
    assert fp1 == fingerprint_mcp_spec(spec)

    # Rebuilding dist/index.js changes size and/or mtime_ns -> new fingerprint.
    dist_file.write_text("console.log('v2-with-new-tool');\n", encoding="utf-8")
    st = dist_file.stat()
    os.utime(dist_file, ns=(st.st_atime_ns, st.st_mtime_ns + 1_000_000_000))
    fp2 = fingerprint_mcp_spec(spec)
    assert fp2 != fp1


@pytest.mark.asyncio
async def test_reload_all_and_reload_agent_invalidate_mcp_tool_cache() -> None:
    mgr = AgentManager.__new__(AgentManager)
    mgr._mcp_tool_cache = {
        (1, "local_mcp", "fp1"): ["tool1"],
        (2, "other_mcp", "fp2"): ["tool2"],
        (3, "shared_tool", "fp3"): ["tool3"],
    }
    mgr._mcp_tool_cache_locks = {
        (1, "local_mcp"): MagicMock(),
        (2, "other_mcp"): MagicMock(),
        (3, "shared_tool"): MagicMock(),
    }
    mgr.default_mcp_servers = lambda aid: ["shared:inst1:shared_tool"]  # type: ignore[method-assign]

    row = SimpleNamespace(agent_id="a1", user_id=1)
    mgr._invalidate_mcp_cache_for_agent(row)  # type: ignore[arg-type]

    # User 1's own cache and the shared MCP referenced by a1 are cleared; user 2's unrelated cache stays.
    assert list(mgr._mcp_tool_cache.keys()) == [(2, "other_mcp", "fp2")]
    assert list(mgr._mcp_tool_cache_locks.keys()) == [(2, "other_mcp")]

    # reload_all clears everything.
    mgr._repos = SimpleNamespace(
        agent_repo=SimpleNamespace(list_all=lambda include_disabled=False: [])
    )
    mgr._reload_agents = AsyncMock()  # type: ignore[method-assign]
    await mgr.reload_all()
    assert mgr._mcp_tool_cache == {}
    assert mgr._mcp_tool_cache_locks == {}


def test_patch_custom_server_updates_and_deletes_env_and_headers_without_clobbering() -> None:
    from octop.infra.connectors.service import ConnectorService

    stored: dict[str, dict[str, object]] = {
        "cli_mcp": {
            "transport": "stdio",
            "command": "node",
            "args": ["/tmp/server.js"],
            "env": {"SECRET_TOKEN": "real-token", "REMOVE_ME": "old"},
        },
        "http_mcp": {
            "transport": "streamable_http",
            "url": "https://example.com/mcp",
            "headers": {"Authorization": "Bearer real-hdr", "X-Old": "1"},
        },
    }

    svc = ConnectorService.__new__(ConnectorService)
    svc.get_custom_servers = lambda uid: dict(stored)  # type: ignore[method-assign]

    def _fake_put(uid: int, servers: dict[str, object]) -> dict[str, object]:
        stored.clear()
        for k, v in servers.items():
            assert isinstance(v, dict)
            stored[k] = dict(v)
        return dict(stored)

    svc.put_custom_servers = _fake_put  # type: ignore[method-assign]

    # Partial PATCH on stdio env: keep SECRET_TOKEN (even if masked), add NEW_KEY, delete REMOVE_ME.
    res = svc.patch_custom_server(
        1,
        "cli_mcp",
        env={"SECRET_TOKEN": "****oken", "NEW_KEY": "val2", "REMOVE_ME": None},
    )
    assert res["cli_mcp"]["env"] == {"SECRET_TOKEN": "real-token", "NEW_KEY": "val2"}

    # Masked new key must fail.
    with pytest.raises(ValueError, match="masked placeholder"):
        svc.patch_custom_server(1, "cli_mcp", env={"BRAND_NEW": "****PwbY"})

    # Wrong transport patch must fail.
    with pytest.raises(ValueError, match="streamable_http"):
        svc.patch_custom_server(1, "cli_mcp", headers={"X-Test": "1"})

    # Partial PATCH on HTTP headers: preserve masked existing, add new, remove X-Old.
    res_http = svc.patch_custom_server(
        1,
        "http_mcp",
        headers={"Authorization": "Bearer ****-hdr", "X-New": "2", "X-Old": None},
    )
    assert res_http["http_mcp"]["headers"] == {
        "Authorization": "Bearer real-hdr",
        "X-New": "2",
    }
