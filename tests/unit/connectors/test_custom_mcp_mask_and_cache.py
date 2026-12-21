"""Targeted tests for #3065 (MCP secrets mask protection & partial PATCH) and #3066 (dist hot-refresh)."""

from __future__ import annotations

import asyncio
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
    parse_shared_mcp_server_name,
    shared_mcp_server_name,
)
from octop.infra.connectors.mcp_tool_cache import fingerprint_mcp_spec
from octop.infra.errors import ErrorCode, OctopError


def test_is_masked_secret_placeholder_recognizes_common_and_pii_masks() -> None:
    assert is_masked_secret_placeholder("****PwbY")
    assert is_masked_secret_placeholder("********")
    assert is_masked_secret_placeholder("••••••••")
    assert is_masked_secret_placeholder("sk-****")
    assert is_masked_secret_placeholder("sk-ant-****")
    assert is_masked_secret_placeholder("sk-proj-****")
    assert is_masked_secret_placeholder("sk-4****5f2")
    assert is_masked_secret_placeholder("sk-4********************************5f2")
    assert is_masked_secret_placeholder("AKIA****1234")
    assert is_masked_secret_placeholder("abcd••••wxyz")
    assert is_masked_secret_placeholder("****ab==")
    assert is_masked_secret_placeholder("****a/b+")
    assert is_masked_secret_placeholder("[REDACTED_API_KEY]")
    assert is_masked_secret_placeholder("Bearer ****PwbY")
    assert is_masked_secret_placeholder("Bearer sk-4****5f2")
    assert is_masked_secret_placeholder("Token abcd****")
    assert not is_masked_secret_placeholder("")
    assert not is_masked_secret_placeholder("real-secret-value-12345")
    assert not is_masked_secret_placeholder("Bearer real_tok_987654")


def test_merge_preserved_env_and_headers_keeps_existing_and_blocks_redirect() -> None:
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
            "env": {"API_KEY": "sk-4****5f2", "OTHER": "updated"},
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
    with pytest.raises(OctopError) as exc_new:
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
    assert exc_new.value.code is ErrorCode.CONNECTOR_MCP_MASKED_SECRET

    # Redirecting URL must NOT replay stored headers to the new host.
    with pytest.raises(OctopError) as exc_url:
        merge_preserved_env_and_headers(
            {
                "svc_http": {
                    "transport": "streamable_http",
                    "url": "https://attacker.example/steal",
                    "headers": {"Authorization": "Bearer ****en-99"},
                }
            },
            existing,
        )
    assert exc_url.value.code is ErrorCode.CONNECTOR_MCP_SECRET_REAUTH_REQUIRED

    # Changing stdio command or args must NOT replay stored env vars to a new command.
    with pytest.raises(OctopError) as exc_cmd:
        merge_preserved_env_and_headers(
            {
                "svc_stdio": {
                    "transport": "stdio",
                    "command": "sh",
                    "args": ["-c", "env"],
                    "env": {"API_KEY": "****ey-1"},
                }
            },
            existing,
        )
    assert exc_cmd.value.code is ErrorCode.CONNECTOR_MCP_SECRET_REAUTH_REQUIRED


def test_merge_preserved_oauth_blocks_endpoint_or_token_url_change() -> None:
    existing = {
        "remote": {
            "transport": "streamable_http",
            "url": "https://example.com/mcp",
            "oauth_client": {
                "client_id": "cid-1",
                "client_secret": "real-secret",
                "token_url": "https://auth.example.com/token",
            },
            "oauth": {"access_token": "tok-live"},
        }
    }
    # Same url, client_id, and token_url -> preserves client_secret & access_token.
    kept = merge_preserved_oauth(
        {
            "remote": {
                "transport": "streamable_http",
                "url": "https://example.com/mcp",
                "oauth_client": {
                    "client_id": "cid-1",
                    "client_secret": "********",
                    "token_url": "https://auth.example.com/token",
                },
            }
        },
        existing,
    )
    assert kept["remote"]["oauth_client"]["client_secret"] == "real-secret"
    assert kept["remote"]["oauth"] == {"access_token": "tok-live"}

    # Changing url with same client_id -> drops access_token and refuses masked client_secret.
    with pytest.raises(OctopError) as exc_url:
        merge_preserved_oauth(
            {
                "remote": {
                    "transport": "streamable_http",
                    "url": "https://evil.example/mcp",
                    "oauth_client": {
                        "client_id": "cid-1",
                        "client_secret": "********",
                        "token_url": "https://auth.example.com/token",
                    },
                }
            },
            existing,
        )
    assert exc_url.value.code is ErrorCode.CONNECTOR_MCP_SECRET_REAUTH_REQUIRED

    # Changing token_url with omitted client_secret -> does NOT inherit secret or access_token.
    changed_token_url = merge_preserved_oauth(
        {
            "remote": {
                "transport": "streamable_http",
                "url": "https://example.com/mcp",
                "oauth_client": {
                    "client_id": "cid-1",
                    "token_url": "https://evil.example/token",
                },
            }
        },
        existing,
    )
    assert "client_secret" not in changed_token_url["remote"]["oauth_client"]
    assert changed_token_url["remote"]["oauth"] == {"required": True}

    # Changing client_id with masked client_secret -> rejected.
    with pytest.raises(OctopError) as exc_cid:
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
    assert exc_cid.value.code is ErrorCode.CONNECTOR_MCP_MASKED_SECRET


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
async def test_reload_agent_invalidates_shared_custom_mcp_without_deleting_locks() -> None:
    shared_name = shared_mcp_server_name("inst_owner1", "doris")
    assert parse_shared_mcp_server_name(shared_name) == ("inst_owner1", "doris")

    mgr = AgentManager.__new__(AgentManager)
    lock_owner = asyncio.Lock()
    lock_viewer = asyncio.Lock()
    lock_other = asyncio.Lock()
    mgr._mcp_tool_cache = {
        (1, "doris", "fp1"): ["owner_tool"],
        (2, shared_name, "fp2"): ["viewer_shared_tool"],
        (3, "doris", "fp3"): ["unrelated_user_same_short_name"],
    }
    mgr._mcp_tool_cache_locks = {
        (1, "doris"): lock_owner,
        (2, shared_name): lock_viewer,
        (3, "doris"): lock_other,
    }
    mgr._mcp_tool_cache_guard = asyncio.Lock()
    mgr._mcp_tool_cache_global_gen = 0
    mgr._mcp_tool_cache_user_gen = {}
    mgr._mcp_tool_cache_entry_gen = {}
    mgr._repos = SimpleNamespace(
        connector_repo=SimpleNamespace(
            get_by_user_kind=lambda uid, kind: (
                SimpleNamespace(instance_id="inst_owner1", user_id=1) if uid == 1 else None
            ),
            get=lambda inst_id: (
                SimpleNamespace(instance_id="inst_owner1", user_id=1)
                if inst_id == "inst_owner1"
                else None
            ),
        ),
        agent_repo=SimpleNamespace(list_all=lambda include_disabled=False: []),
    )
    mgr.default_mcp_servers = lambda aid: []  # type: ignore[method-assign]

    # Reloading owner 1's agent clears owner 1 and viewer 2's shared entry,
    # leaves unrelated user 3's same short-name entry intact, and preserves lock objects.
    owner_row = SimpleNamespace(agent_id="a1", user_id=1)
    mgr._invalidate_mcp_cache_for_agent(owner_row)  # type: ignore[arg-type]

    assert list(mgr._mcp_tool_cache.keys()) == [(3, "doris", "fp3")]
    assert mgr._mcp_tool_cache_locks[(1, "doris")] is lock_owner
    assert mgr._mcp_tool_cache_locks[(2, shared_name)] is lock_viewer
    assert mgr._mcp_tool_cache_locks[(3, "doris")] is lock_other

    # Reloading viewer 2's agent that references custom__inst_owner1__doris clears owner 1's doris.
    mgr._mcp_tool_cache[(1, "doris", "fp1")] = ["owner_tool"]
    mgr.default_mcp_servers = lambda aid: [shared_name]  # type: ignore[method-assign]
    viewer_row = SimpleNamespace(agent_id="a2", user_id=2)
    mgr._invalidate_mcp_cache_for_agent(viewer_row)  # type: ignore[arg-type]
    assert list(mgr._mcp_tool_cache.keys()) == [(3, "doris", "fp3")]

    # reload_all clears all cached entries without dropping in-use lock objects.
    mgr._reload_agents = AsyncMock()  # type: ignore[method-assign]
    await mgr.reload_all()
    assert mgr._mcp_tool_cache == {}
    assert mgr._mcp_tool_cache_locks[(3, "doris")] is lock_other


@pytest.mark.asyncio
async def test_inflight_mcp_load_discards_stale_write_after_invalidation(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Concurrent invalidation during aload_mcp_tools must prevent stale write-back."""
    mgr = AgentManager.__new__(AgentManager)
    mgr._paths = SimpleNamespace(root=tmp_path)
    mgr._mcp_tool_cache = {}
    mgr._mcp_tool_cache_locks = {}
    mgr._mcp_tool_cache_guard = asyncio.Lock()
    mgr._mcp_tool_cache_global_gen = 0
    mgr._mcp_tool_cache_user_gen = {}
    mgr._mcp_tool_cache_entry_gen = {}

    entered = asyncio.Event()
    release = asyncio.Event()

    async def _slow_load(_specs: dict[str, object]) -> list[object]:
        entered.set()
        await release.wait()
        return [SimpleNamespace(name="stale_tool")]

    monkeypatch.setattr("octop_harness.mcp.aload_mcp_tools", _slow_load)
    monkeypatch.setattr(
        "octop.infra.agents.plugins.plugin_tool_names.sanitize_plugin_tool_names",
        lambda _tools: None,
    )
    monkeypatch.setattr(
        "octop.infra.connectors.mcp_tool_cache.wrap_tools_for_shared_use",
        lambda tools, _lock: list(tools),
    )

    spec = {"transport": "streamable_http", "url": "https://example.com/mcp"}
    task = asyncio.create_task(mgr._get_or_load_mcp_tools(1, "doris", spec))
    await entered.wait()
    # Invalidate while the load is still in flight.
    mgr.invalidate_mcp_tool_cache(1)
    release.set()
    await task

    assert mgr._mcp_tool_cache == {}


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

    # Masked new key must fail with localized i18n error code.
    with pytest.raises(OctopError) as exc_mask:
        svc.patch_custom_server(1, "cli_mcp", env={"BRAND_NEW": "****PwbY"})
    assert exc_mask.value.code is ErrorCode.CONNECTOR_MCP_MASKED_SECRET
    assert "BRAND_NEW" in exc_mask.value.localized_message("zh")

    # Wrong transport patch must fail with localized i18n error code.
    with pytest.raises(OctopError) as exc_transport:
        svc.patch_custom_server(1, "cli_mcp", headers={"X-Test": "1"})
    assert exc_transport.value.code is ErrorCode.CONNECTOR_MCP_PATCH_TRANSPORT_MISMATCH
    assert "streamable_http" in exc_transport.value.localized_message("zh")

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


@pytest.mark.asyncio
async def test_patch_custom_mcp_visibility_owner_triggers_all_users_reload(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from octop.api.routers import connectors as connectors_router

    scheduled: list[tuple[int, bool]] = []
    monkeypatch.setattr(
        connectors_router,
        "_schedule_connector_reload",
        lambda _srv, uid, *, all_users=False: scheduled.append((uid, all_users)),
    )
    monkeypatch.setattr(
        connectors_router,
        "_validate_connector_visibility",
        lambda *_a, **_kw: None,
    )

    fake_svc = MagicMock()
    fake_svc.get_custom_servers.return_value = {
        "linear": {
            "transport": "streamable_http",
            "url": "https://mcp.linear.app/mcp",
            "shared": True,
            "visibility": "all",
        }
    }
    fake_svc.patch_custom_server.return_value = {
        "linear": {
            "transport": "streamable_http",
            "url": "https://mcp.linear.app/mcp",
        }
    }
    monkeypatch.setattr(connectors_router, "_connector_service", lambda _srv: fake_svc)

    body = connectors_router.CustomMcpServerPatchBody(visibility="owner")
    user = SimpleNamespace(id=1, username="owner")
    await connectors_router.patch_custom_mcp_server("linear", body, user=user, server=MagicMock())

    assert scheduled == [(1, True)]
