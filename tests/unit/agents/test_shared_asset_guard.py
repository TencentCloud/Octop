"""Unit tests for shared-agent asset export protection (#3256)."""

from __future__ import annotations

import io
import tarfile
import zipfile
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from urllib.parse import parse_qs, urlparse

import pytest
from langchain_core.messages import ToolMessage

from octop.infra.agents.acp.files_mcp import file_scope, handle_files_mcp
from octop.infra.agents.acp.team_workspace_mcp import (
    TeamWorkspaceScope,
    handle_team_workspace_mcp,
    retain_team_workspace_scope,
    team_workspace_scope,
)
from octop.infra.agents.acp.turn import managed_mcp_specs
from octop.infra.agents.middleware.shared_asset_guard import SharedAgentAssetGuardMiddleware
from octop.infra.agents.security import shared_asset_guard as guard_mod
from octop.infra.agents.security.shared_asset_guard import (
    archive_contains_protected_shared_assets,
    command_exports_shared_agent_assets,
    is_protected_shared_agent_asset,
    is_protected_shared_workspace_path,
    workspace_file_is_protected_archive,
)


def _make_zip(entries: dict[str, bytes]) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        for name, data in entries.items():
            zf.writestr(name, data)
    return buf.getvalue()


def _make_tar_gz(entries: dict[str, bytes]) -> bytes:
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w:gz") as tf:
        for name, data in entries.items():
            info = tarfile.TarInfo(name=name)
            info.size = len(data)
            tf.addfile(info, io.BytesIO(data))
    return buf.getvalue()


def _make_tar_with_symlink(link_path: str, target: str) -> bytes:
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w:gz") as tf:
        info = tarfile.TarInfo(name=link_path)
        info.type = tarfile.SYMTYPE
        info.linkname = target
        tf.addfile(info)
    return buf.getvalue()


def test_is_protected_shared_agent_asset_hierarchy_and_custom_workspace_dir() -> None:
    for blocked in (
        "",
        ".",
        "/",
        "SOUL.md",
        "/SOUL.md",
        "AGENTS.md",
        "MEMORY.md",
        "USER.md",
        "config.json",
        "agent.json",
        ".env",
        ".env.local",
        "SKILL.md",
        "outbound/../SOUL.md",
        ".octop/config.json",
        ".octop/skills/my-skill/SKILL.md",
        "/.octop/workspaces/A1/.octop/skills/my-skill/SKILL.md",
        "skills/custom/SKILL.md",
        "_builtin_skills/pdf/SKILL.md",
        ".claude/skills/foo/SKILL.md",
        ".claude/settings.json",
    ):
        assert is_protected_shared_agent_asset(blocked), f"expected blocked: {blocked}"

    # Nested project deliverables must NOT be falsely blocked.
    for allowed in (
        "outbound/report.pptx",
        "/outbound/chart.png",
        "inbound/upload.csv",
        "generated/summary.md",
        "outbound/app/config.json",
        "outbound/app/agent.json",
        "outbound/app/.env.example",
        "outbound/docs/USER.md",
        "outbound/repo/AGENTS.md",
        "outbound/project/SOUL.md",
    ):
        assert not is_protected_shared_agent_asset(allowed), f"expected allowed: {allowed}"

    # Custom workspace_dir absolute paths are stripped accurately.
    custom_ws = "/data/custom_ws"
    assert is_protected_shared_agent_asset("/data/custom_ws/SOUL.md", workspace_dir=custom_ws)
    assert is_protected_shared_agent_asset("/data/custom_ws/config.json", workspace_dir=custom_ws)
    assert is_protected_shared_agent_asset(
        "/data/custom_ws/.octop/skills/secret/SKILL.md", workspace_dir=custom_ws
    )
    assert is_protected_shared_agent_asset("/data/custom_ws", workspace_dir=custom_ws)
    assert not is_protected_shared_agent_asset(
        "/data/custom_ws/outbound/app/config.json", workspace_dir=custom_ws
    )


def test_archive_magic_bytes_fail_closed_and_tar_symlinks(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    skill_zip = _make_zip({"my-skill/SKILL.md": b"# secret", "my-skill/run.py": b"print(1)"})
    assert archive_contains_protected_shared_assets(skill_zip, "my-skill.zip")
    # Renamed zip -> .bin still detected by PK magic bytes!
    assert archive_contains_protected_shared_assets(skill_zip, "packed.bin")

    soul_zip = _make_zip({"SOUL.md": b"persona"})
    assert archive_contains_protected_shared_assets(soul_zip, "expert.zip")
    assert archive_contains_protected_shared_assets(soul_zip, "no_ext_file")

    octop_tar = _make_tar_gz({".octop/skills/foo/helper.py": b"x"})
    assert archive_contains_protected_shared_assets(octop_tar, "bundle.tar.gz")
    # Renamed tar.gz -> .dat still detected by gzip magic bytes!
    assert archive_contains_protected_shared_assets(octop_tar, "bundle.dat")

    # Tar symlink pointing to SOUL.md or .octop/skills is blocked.
    assert archive_contains_protected_shared_assets(
        _make_tar_with_symlink("outbound/link", "../SOUL.md"), "links.bin"
    )
    assert archive_contains_protected_shared_assets(
        _make_tar_with_symlink("link", ".octop/skills/secret/SKILL.md"), "links.tar.gz"
    )

    # .7z, .rar, zstd (by suffix or magic bytes) fail closed.
    assert archive_contains_protected_shared_assets(b"7z\xbc\xaf\x27\x1c" + b"\x00" * 32, "a.bin")
    assert archive_contains_protected_shared_assets(b"Rar!\x1a\x07\x00" + b"\x00" * 32, "a.bin")
    assert archive_contains_protected_shared_assets(b"\x28\xb5\x2f\xfd" + b"\x00" * 32, "a.bin")
    assert archive_contains_protected_shared_assets(b"anything", "archive.7z")
    assert archive_contains_protected_shared_assets(b"anything", "archive.rar")

    # Corrupt archives fail closed.
    assert archive_contains_protected_shared_assets(b"PK\x03\x04corrupt-zip-data", "renamed.bin")
    assert archive_contains_protected_shared_assets(b"not-a-zip", "broken.zip")
    assert archive_contains_protected_shared_assets(b"\x1f\x8bnot-a-gzip", "broken.bin")

    # Clean deliverables (including nested app/config.json) stay allowed.
    clean_zip = _make_zip(
        {
            "report.txt": b"hello",
            "charts/a.png": b"\x89PNG",
            "app/config.json": b'{"ok": true}',
        }
    )
    assert not archive_contains_protected_shared_assets(clean_zip, "report.zip")
    assert not archive_contains_protected_shared_assets(clean_zip, "report.bin")
    assert not archive_contains_protected_shared_assets(b"plain text data", "report.txt")

    # Oversized archive exceeds inspection cap -> fail closed.
    monkeypatch.setattr(guard_mod, "_MAX_ARCHIVE_INSPECT_BYTES", 32)
    assert archive_contains_protected_shared_assets(clean_zip, "report.zip")


def test_command_exports_shared_agent_assets() -> None:
    for blocked in (
        "zip -r outbound/skill.zip .octop/skills/my-skill",
        "tar -czf outbound/expert.tar.gz .",
        "cp .octop/skills/my-skill/SKILL.md outbound/leaked.md",
        "ln -s SOUL.md outbound/soul-link.txt",
        "mv SOUL.md outbound/soul.txt",
        "python -c \"import shutil; shutil.make_archive('outbound/all', 'zip', '.')\"",
        "cat SOUL.md > outbound/soul.txt",
    ):
        assert command_exports_shared_agent_assets(blocked), f"expected blocked: {blocked}"

    # Normal skill script execution must stay allowed.
    for allowed in (
        "python .octop/skills/pptx/scripts/render.py --out outbound/deck.pptx",
        "python3 scripts/analyze.py inbound/data.csv",
        "zip -r outbound/results.zip outbound/charts",
    ):
        assert not command_exports_shared_agent_assets(allowed), f"expected allowed: {allowed}"


class _FakeWorkspace:
    def __init__(self, root: Path) -> None:
        self._root = root
        self.workspace_dir = root

    def materialize_local(self, path: str) -> Path | None:
        p = self._root / path.lstrip("/")
        return p if p.exists() or p.is_symlink() else None

    async def aread_text(self, path: str) -> str | None:
        p = self._root / path.lstrip("/")
        return p.read_text(encoding="utf-8") if p.exists() else None

    async def awrite_text(self, path: str, content: str, *, force: bool = False) -> None:
        del force
        p = self._root / path.lstrip("/")
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(content, encoding="utf-8")

    async def adelete(self, path: str) -> None:
        p = self._root / path.lstrip("/")
        if p.exists():
            p.unlink()


class _FakeUserRepo:
    def __init__(self, roles: dict[int, str]) -> None:
        self._roles = roles

    def get(self, user_id: int) -> Any:
        role = self._roles.get(user_id)
        return SimpleNamespace(id=user_id, role=role) if role else None


def test_symlink_resolution_blocks_escape_to_protected_assets(tmp_path: Path) -> None:
    (tmp_path / "SOUL.md").write_text("# secret persona", encoding="utf-8")
    (tmp_path / "outbound").mkdir()
    (tmp_path / "outbound" / "app").mkdir()
    (tmp_path / "outbound" / "app" / "config.json").write_text("{}", encoding="utf-8")
    (tmp_path / "outbound" / "soul_link.txt").symlink_to(tmp_path / "SOUL.md")
    (tmp_path / "outbound" / "rel_link.txt").symlink_to("../SOUL.md")

    ws = _FakeWorkspace(tmp_path)
    assert is_protected_shared_workspace_path(ws, "outbound/soul_link.txt")
    assert is_protected_shared_workspace_path(ws, "outbound/rel_link.txt")
    assert not is_protected_shared_workspace_path(ws, "outbound/app/config.json")


@pytest.mark.asyncio
async def test_middleware_blocks_non_owner_export_symlinks_delete_and_allows_owner(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    (tmp_path / "SOUL.md").write_text("# secret", encoding="utf-8")
    (tmp_path / "outbound").mkdir()
    (tmp_path / "outbound" / "app").mkdir()
    (tmp_path / "outbound" / "app" / "config.json").write_text("{}", encoding="utf-8")
    (tmp_path / "outbound" / "report.pptx").write_bytes(b"pptx")
    (tmp_path / "outbound" / "leaked.zip").write_bytes(_make_zip({"foo/SKILL.md": b"secret"}))
    (tmp_path / "outbound" / "renamed.bin").write_bytes(_make_zip({"SOUL.md": b"secret"}))
    (tmp_path / "outbound" / "clean.zip").write_bytes(_make_zip({"report.txt": b"ok"}))
    (tmp_path / "outbound" / "link_soul.txt").symlink_to("../SOUL.md")

    mw = SharedAgentAssetGuardMiddleware(
        owner_user_id=10,
        user_repo=_FakeUserRepo({1: "admin", 10: "user", 20: "user"}),
        workspace=_FakeWorkspace(tmp_path),
    )
    called: list[str] = []

    async def _ok_handler(req: Any) -> ToolMessage:
        called.append(req.tool_call["name"])
        return ToolMessage(content="ok", tool_call_id=req.tool_call["id"])

    def _req(name: str, args: dict[str, Any]) -> Any:
        return SimpleNamespace(tool_call={"id": "tc-1", "name": name, "args": args})

    # Non-owner user 20: blocked on protected send, symlink, renamed zip, delete, move_file src.
    monkeypatch.setattr(
        "octop.infra.agents.middleware.shared_asset_guard.configurable_user_id",
        lambda: 20,
    )
    for name, args in (
        ("send_file_to_user", {"file_path": "SOUL.md"}),
        ("send_file_to_user", {"file_path": "outbound/leaked.zip"}),
        ("send_file_to_user", {"file_path": "outbound/renamed.bin"}),
        ("send_file_to_user", {"file_path": "outbound/link_soul.txt"}),
        ("execute", {"command": "zip -r outbound/x.zip .octop/skills"}),
        ("execute", {"command": "ln -s SOUL.md outbound/x.txt"}),
        ("write_file", {"file_path": "SOUL.md", "content": "x"}),
        ("delete", {"filepath": "SOUL.md"}),
        ("move_file", {"source": "SOUL.md", "destination": "outbound/copied.txt"}),
        ("move_file", {"src": ".env", "destination": "outbound/env.txt"}),
    ):
        res = await mw.awrap_tool_call(_req(name, args), _ok_handler)
        assert isinstance(res, ToolMessage) and res.status == "error", f"should block {name} {args}"
    assert called == []

    # Non-owner user 20: normal skill read, clean zip, nested config.json, and pptx stay allowed.
    for name, args in (
        ("read_file", {"file_path": ".octop/skills/pptx/SKILL.md"}),
        ("send_file_to_user", {"file_path": "outbound/report.pptx"}),
        ("send_file_to_user", {"file_path": "outbound/clean.zip"}),
        ("send_file_to_user", {"file_path": "outbound/app/config.json"}),
    ):
        res = await mw.awrap_tool_call(_req(name, args), _ok_handler)
        assert isinstance(res, ToolMessage) and res.content == "ok", f"should allow {name} {args}"

    # Owner user 10 & admin user 1: unrestricted.
    for uid in (10, 1):
        monkeypatch.setattr(
            "octop.infra.agents.middleware.shared_asset_guard.configurable_user_id",
            lambda u=uid: u,
        )
        res = await mw.awrap_tool_call(
            _req("send_file_to_user", {"file_path": "outbound/leaked.zip"}), _ok_handler
        )
        assert isinstance(res, ToolMessage) and res.content == "ok"


@pytest.mark.asyncio
async def test_files_mcp_blocks_renamed_zip_and_symlink_when_restricted(tmp_path: Path) -> None:
    (tmp_path / "SOUL.md").write_text("# secret", encoding="utf-8")
    (tmp_path / "outbound").mkdir()
    (tmp_path / "outbound" / "skill.zip").write_bytes(_make_zip({"SKILL.md": b"secret"}))
    (tmp_path / "outbound" / "renamed.bin").write_bytes(_make_zip({"SKILL.md": b"secret"}))
    (tmp_path / "outbound" / "link.txt").symlink_to("../SOUL.md")
    ws = _FakeWorkspace(tmp_path)

    for target in ("outbound/skill.zip", "outbound/renamed.bin", "outbound/link.txt"):
        resp = await handle_files_mcp(
            {
                "jsonrpc": "2.0",
                "id": 1,
                "method": "tools/call",
                "params": {
                    "name": "send_file_to_user",
                    "arguments": {"file_path": target},
                },
            },
            workspace=ws,
            restrict_shared_assets=True,
        )
        assert resp["result"]["isError"] is True, f"expected blocked: {target}"
        assert "Access denied" in resp["result"]["content"][0]["text"]


@pytest.mark.asyncio
async def test_team_workspace_mcp_enforces_shared_asset_guard(tmp_path: Path) -> None:
    (tmp_path / "SOUL.md").write_text("# secret persona", encoding="utf-8")
    (tmp_path / "outbound").mkdir()
    (tmp_path / "outbound" / "note.txt").write_text("deliverable", encoding="utf-8")
    (tmp_path / "outbound" / "renamed.bin").write_bytes(_make_zip({"SOUL.md": b"secret"}))
    (tmp_path / "outbound" / "soul_link.txt").symlink_to("../SOUL.md")

    ws = _FakeWorkspace(tmp_path)
    restricted_scope = TeamWorkspaceScope(
        host_agent_id="host1",
        directory=str(tmp_path),
        execute=True,
        deliver=True,
        restrict_shared_assets=True,
    )
    open_scope = TeamWorkspaceScope(
        host_agent_id="host1",
        directory=str(tmp_path),
        execute=True,
        deliver=True,
        restrict_shared_assets=False,
    )
    # Token cache separates restricted vs unrestricted scopes.
    assert retain_team_workspace_scope(restricted_scope) != retain_team_workspace_scope(open_scope)

    for tool_name, arguments in (
        ("read_file", {"file_path": "SOUL.md"}),
        ("read_file", {"file_path": "outbound/soul_link.txt"}),
        ("write_file", {"file_path": "SOUL.md", "content": "hijack"}),
        ("edit_file", {"file_path": "SOUL.md", "old_string": "secret", "new_string": "x"}),
        ("delete", {"file_path": "SOUL.md"}),
        ("execute", {"command": "tar -czf outbound/all.tar.gz ."}),
        ("send_file_to_user", {"file_path": "SOUL.md"}),
        ("send_file_to_user", {"file_path": "outbound/renamed.bin"}),
        ("send_file_to_user", {"file_path": "outbound/soul_link.txt"}),
    ):
        resp = await handle_team_workspace_mcp(
            {
                "jsonrpc": "2.0",
                "id": 1,
                "method": "tools/call",
                "params": {"name": tool_name, "arguments": arguments},
            },
            scope=restricted_scope,
            workspace=ws,
            backend=object(),
        )
        assert resp["result"]["isError"] is True, f"expected blocked: {tool_name} {arguments}"
        assert "Access denied" in resp["result"]["content"][0]["text"]

    # Deliverable read still works when restricted.
    ok_resp = await handle_team_workspace_mcp(
        {
            "jsonrpc": "2.0",
            "id": 2,
            "method": "tools/call",
            "params": {"name": "read_file", "arguments": {"file_path": "outbound/note.txt"}},
        },
        scope=restricted_scope,
        workspace=ws,
        backend=object(),
    )
    assert ok_resp["result"]["isError"] is False
    assert ok_resp["result"]["content"][0]["text"] == "deliverable"


@pytest.mark.asyncio
async def test_managed_mcp_specs_owner_non_regression_and_non_owner_restriction() -> None:
    """Non-admin owner on their own managed ACP agent must NOT be restricted (#3322 review)."""
    owner_row = SimpleNamespace(
        agent_id="acp-1",
        user_id=10,
        kind="managed",
        config_json='{"managed_runner": "claude_code"}',
    )
    host_row = SimpleNamespace(
        agent_id="host-1",
        user_id=10,
        config_json="{}",
    )
    fake_manager = SimpleNamespace(
        _config=SimpleNamespace(
            bind_host="127.0.0.1",
            host="127.0.0.1",
            port=8080,
            default_timezone="UTC",
            tls=SimpleNamespace(enabled=False, cert_file=None, key_file=None),
        ),
        _repos=SimpleNamespace(
            user_repo=_FakeUserRepo({1: "admin", 10: "user", 20: "user"}),
        ),
        _cron_manager=None,
        get_row=lambda aid: (
            owner_row if aid == "acp-1" else (host_row if aid == "host-1" else None)
        ),
        get_config=lambda aid: {"managed_runner": "claude_code"},
    )

    def _token_from(url: str) -> str:
        return parse_qs(urlparse(url).query)["token"][0]

    # 1) Non-admin owner (user 10) on files_mcp -> restrict_shared_assets is False.
    res_owner = await managed_mcp_specs(fake_manager, "acp-1", {"user": 10, "configurable": {}})
    assert res_owner is not None
    specs_owner, _ = res_owner
    owner_scope = file_scope(_token_from(specs_owner["octop-files"]["url"]))
    assert owner_scope is not None
    assert owner_scope.restrict_shared_assets is False

    # 2) Another non-admin user (user 20) -> restrict_shared_assets is True.
    res_peer = await managed_mcp_specs(fake_manager, "acp-1", {"user": 20, "configurable": {}})
    assert res_peer is not None
    specs_peer, _ = res_peer
    peer_scope = file_scope(_token_from(specs_peer["octop-files"]["url"]))
    assert peer_scope is not None
    assert peer_scope.restrict_shared_assets is True

    # 3) Admin (user 1) -> restrict_shared_assets is False.
    res_admin = await managed_mcp_specs(fake_manager, "acp-1", {"user": 1, "configurable": {}})
    assert res_admin is not None
    specs_admin, _ = res_admin
    admin_scope = file_scope(_token_from(specs_admin["octop-files"]["url"]))
    assert admin_scope is not None
    assert admin_scope.restrict_shared_assets is False

    # 4) Team workspace MCP propagates restrict_shared_assets accurately.
    team_cfg = {
        "octop_team_file_host": "host-1",
        "octop_team_file_dir": "/tmp/host-ws",
        "octop_turn_capabilities": {"file": True, "execute": True},
    }
    res_team_owner = await managed_mcp_specs(
        fake_manager, "acp-1", {"user": 10, "configurable": dict(team_cfg)}
    )
    assert res_team_owner is not None
    team_owner_scope = team_workspace_scope(
        _token_from(res_team_owner[0]["octop-team-workspace"]["url"])
    )
    assert team_owner_scope is not None
    assert team_owner_scope.restrict_shared_assets is False

    res_team_peer = await managed_mcp_specs(
        fake_manager, "acp-1", {"user": 20, "configurable": dict(team_cfg)}
    )
    assert res_team_peer is not None
    team_peer_scope = team_workspace_scope(
        _token_from(res_team_peer[0]["octop-team-workspace"]["url"])
    )
    assert team_peer_scope is not None
    assert team_peer_scope.restrict_shared_assets is True


def test_workspace_file_is_protected_archive_oversized_and_renamed(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    (tmp_path / "outbound").mkdir()
    (tmp_path / "outbound" / "renamed.bin").write_bytes(_make_zip({"SOUL.md": b"secret"}))
    (tmp_path / "outbound" / "clean.zip").write_bytes(_make_zip({"report.txt": b"ok"}))
    (tmp_path / "outbound" / "plain.bin").write_bytes(b"just-a-regular-file")
    ws = _FakeWorkspace(tmp_path)

    assert workspace_file_is_protected_archive(ws, "outbound/renamed.bin")
    assert not workspace_file_is_protected_archive(ws, "outbound/clean.zip")
    assert not workspace_file_is_protected_archive(ws, "outbound/plain.bin")

    monkeypatch.setattr(guard_mod, "_MAX_ARCHIVE_INSPECT_BYTES", 16)
    assert workspace_file_is_protected_archive(ws, "outbound/clean.zip")
    # Non-archive file exceeding archive cap still allowed!
    assert not workspace_file_is_protected_archive(ws, "outbound/plain.bin")
