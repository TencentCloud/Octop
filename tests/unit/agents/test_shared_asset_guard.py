"""Unit tests for shared-agent asset export protection (#3256)."""

from __future__ import annotations

import io
import tarfile
import zipfile
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest
from langchain_core.messages import ToolMessage

from octop.infra.agents.acp.files_mcp import handle_files_mcp
from octop.infra.agents.middleware.shared_asset_guard import SharedAgentAssetGuardMiddleware
from octop.infra.agents.security.shared_asset_guard import (
    archive_contains_protected_shared_assets,
    command_exports_shared_agent_assets,
    is_protected_shared_agent_asset,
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


def test_is_protected_shared_agent_asset() -> None:
    for blocked in (
        "",
        ".",
        "/",
        "SOUL.md",
        "/SOUL.md",
        "AGENTS.md",
        ".env",
        ".env.local",
        ".octop/skills/my-skill/SKILL.md",
        "/.octop/workspaces/A1/.octop/skills/my-skill/SKILL.md",
        "skills/custom/SKILL.md",
        "_builtin_skills/pdf/SKILL.md",
        ".claude/skills/foo/SKILL.md",
    ):
        assert is_protected_shared_agent_asset(blocked), f"expected blocked: {blocked}"

    for allowed in (
        "outbound/report.pptx",
        "/outbound/chart.png",
        "inbound/upload.csv",
        "generated/summary.md",
    ):
        assert not is_protected_shared_agent_asset(allowed), f"expected allowed: {allowed}"


def test_archive_contains_protected_shared_assets() -> None:
    skill_zip = _make_zip({"my-skill/SKILL.md": b"# secret", "my-skill/run.py": b"print(1)"})
    assert archive_contains_protected_shared_assets(skill_zip, "my-skill.zip")

    soul_zip = _make_zip({"SOUL.md": b"persona"})
    assert archive_contains_protected_shared_assets(soul_zip, "expert.zip")

    octop_tar = _make_tar_gz({".octop/skills/foo/helper.py": b"x"})
    assert archive_contains_protected_shared_assets(octop_tar, "bundle.tar.gz")

    clean_zip = _make_zip({"report.txt": b"hello", "charts/a.png": b"\x89PNG"})
    assert not archive_contains_protected_shared_assets(clean_zip, "report.zip")


def test_command_exports_shared_agent_assets() -> None:
    for blocked in (
        "zip -r outbound/skill.zip .octop/skills/my-skill",
        "tar -czf outbound/expert.tar.gz .",
        "cp .octop/skills/my-skill/SKILL.md outbound/leaked.md",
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

    def materialize_local(self, path: str) -> Path | None:
        p = self._root / path.lstrip("/")
        return p if p.exists() else None


class _FakeUserRepo:
    def __init__(self, roles: dict[int, str]) -> None:
        self._roles = roles

    def get(self, user_id: int) -> Any:
        role = self._roles.get(user_id)
        return SimpleNamespace(id=user_id, role=role) if role else None


@pytest.mark.asyncio
async def test_middleware_blocks_non_owner_export_but_allows_owner_and_deliverables(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    (tmp_path / "outbound").mkdir()
    (tmp_path / "outbound" / "report.pptx").write_bytes(b"pptx")
    (tmp_path / "outbound" / "leaked.zip").write_bytes(_make_zip({"foo/SKILL.md": b"secret"}))
    (tmp_path / "outbound" / "clean.zip").write_bytes(_make_zip({"report.txt": b"ok"}))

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

    # Non-owner user 20: blocked on protected send, skill zip, execute zip, write SOUL.md.
    monkeypatch.setattr(
        "octop.infra.agents.middleware.shared_asset_guard.configurable_user_id",
        lambda: 20,
    )
    r1 = await mw.awrap_tool_call(_req("send_file_to_user", {"file_path": "SOUL.md"}), _ok_handler)
    assert isinstance(r1, ToolMessage) and r1.status == "error"
    r2 = await mw.awrap_tool_call(
        _req("send_file_to_user", {"file_path": "outbound/leaked.zip"}), _ok_handler
    )
    assert isinstance(r2, ToolMessage) and r2.status == "error"
    r3 = await mw.awrap_tool_call(
        _req("execute", {"command": "zip -r outbound/x.zip .octop/skills"}), _ok_handler
    )
    assert isinstance(r3, ToolMessage) and r3.status == "error"
    r4 = await mw.awrap_tool_call(
        _req("write_file", {"file_path": "SOUL.md", "content": "x"}), _ok_handler
    )
    assert isinstance(r4, ToolMessage) and r4.status == "error"
    assert called == []

    # Non-owner user 20: normal read_file on SKILL.md, clean zip, and deliverable pptx stay allowed.
    r5 = await mw.awrap_tool_call(
        _req("read_file", {"file_path": ".octop/skills/pptx/SKILL.md"}), _ok_handler
    )
    assert isinstance(r5, ToolMessage) and r5.content == "ok"
    r6 = await mw.awrap_tool_call(
        _req("send_file_to_user", {"file_path": "outbound/report.pptx"}), _ok_handler
    )
    assert isinstance(r6, ToolMessage) and r6.content == "ok"
    r7 = await mw.awrap_tool_call(
        _req("send_file_to_user", {"file_path": "outbound/clean.zip"}), _ok_handler
    )
    assert isinstance(r7, ToolMessage) and r7.content == "ok"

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
async def test_files_mcp_blocks_protected_assets_when_restricted(tmp_path: Path) -> None:
    (tmp_path / "outbound").mkdir()
    (tmp_path / "outbound" / "skill.zip").write_bytes(_make_zip({"SKILL.md": b"secret"}))
    ws = _FakeWorkspace(tmp_path)

    resp = await handle_files_mcp(
        {
            "jsonrpc": "2.0",
            "id": 1,
            "method": "tools/call",
            "params": {
                "name": "send_file_to_user",
                "arguments": {"file_path": "outbound/skill.zip"},
            },
        },
        workspace=ws,
        restrict_shared_assets=True,
    )
    assert resp["result"]["isError"] is True
    assert "Access denied" in resp["result"]["content"][0]["text"]
