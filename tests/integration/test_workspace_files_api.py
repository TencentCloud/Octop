"""Integration tests for /api/workspaces/{id} file ops and explicit upload separation."""

from __future__ import annotations

from pathlib import Path
from typing import Any


async def test_project_workspace_files_upload_and_symlink_guard(
    env_with_agent: Any,
    tmp_path: Path,
) -> None:
    client, _srv, auth, aid = env_with_agent
    proj = tmp_path / "files-proj"
    proj.mkdir()
    outside = tmp_path / "outside-secret.txt"
    outside.write_text("top-secret", encoding="utf-8")

    # Symlink inside project pointing outside must be blocked
    escape_link = proj / "escape.txt"
    escape_link.symlink_to(outside)

    r_ws = await client.post("/api/workspaces", json={"path": str(proj)}, headers=auth)
    assert r_ws.status_code == 200
    ws_id = r_ws.json()["workspace"]["workspace_id"]

    # Mkdir + write + read + tree
    r_mkdir = await client.post(f"/api/workspaces/{ws_id}/mkdir?path=/docs", headers=auth)
    assert r_mkdir.status_code == 200, r_mkdir.text

    r_put = await client.put(
        f"/api/workspaces/{ws_id}/file?path=/docs/readme.md",
        json={"content": "# Project Readme\n"},
        headers=auth,
    )
    assert r_put.status_code == 200, r_put.text

    r_get = await client.get(f"/api/workspaces/{ws_id}/file?path=/docs/readme.md", headers=auth)
    assert r_get.status_code == 200
    assert r_get.json()["content"] == "# Project Readme\n"

    # Tree must omit symlink pointing outside workspace
    r_tree = await client.get(f"/api/workspaces/{ws_id}/tree?path=/", headers=auth)
    assert r_tree.status_code == 200
    names = [item["path"] for item in r_tree.json()]
    assert "/docs" in names
    assert "/escape.txt" not in names

    # Direct read of symlink escaping workspace must be forbidden
    r_escape = await client.get(f"/api/workspaces/{ws_id}/file?path=/escape.txt", headers=auth)
    assert r_escape.status_code == 403

    # Explicit "upload to current folder" writes into project dir (/docs)
    r_up_proj = await client.post(
        f"/api/workspaces/{ws_id}/upload?dir=/docs",
        files={"file": ("spec.txt", b"project-file-bytes", "text/plain")},
        headers=auth,
    )
    assert r_up_proj.status_code == 200, r_up_proj.text
    assert r_up_proj.json()["path"] == "/docs/spec.txt"
    assert (proj / "docs" / "spec.txt").read_bytes() == b"project-file-bytes"

    # Chat attachment upload still lands in Agent Home inbound/, NOT inside project repo
    r_up_chat = await client.post(
        f"/api/agents/{aid}/upload",
        files={"file": ("chat-ref.txt", b"chat-inbound-bytes", "text/plain")},
        headers=auth,
    )
    assert r_up_chat.status_code == 200, r_up_chat.text
    assert r_up_chat.json()["workspace_path"].startswith("inbound/")
    assert not (proj / "inbound").exists()
