"""HTTP ACL for knowledge-base instance settings vs page CRUD."""

from __future__ import annotations

import asyncio
from typing import Any

import pytest

from tests.support.auth import create_user


@pytest.fixture
def kb_env(env: Any, monkeypatch: pytest.MonkeyPatch) -> Any:
    from octop.api.routers import knowledge_bases as router
    from octop.infra.knowledge import service

    for module in (router, service):
        monkeypatch.setattr(module, "assert_knowledge_usable", lambda *_args: None)
    return env


async def test_html_document_file_is_sandboxed(
    kb_env: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    from octop.api.routers import knowledge_bases as router

    monkeypatch.setattr(router, "enqueue_index_document", lambda *_args: None)
    client, _, admin = kb_env
    base = await client.post("/api/knowledge-bases", headers=admin, json={"name": "Web"})
    path = f"/api/knowledge-bases/{base.json()['id']}/documents"
    content = b"<html><body>Preview</body></html>"
    upload = await client.post(
        path, headers=admin, files={"upload": ("preview.html", content, "text/html")}
    )
    assert upload.status_code == 201, upload.text
    for disposition in ("inline", "attachment"):
        response = await client.get(
            f"{path}/{upload.json()['id']}/file?disposition={disposition}", headers=admin
        )
        assert response.status_code == 200, response.text
        assert response.content == content
        assert response.headers["content-type"].startswith("text/html")
        assert response.headers["content-disposition"].startswith(disposition)
        assert response.headers["content-security-policy"] == "sandbox"
        assert response.headers["x-content-type-options"] == "nosniff"


async def test_kb_group_grant_failure_rolls_back_sharing(kb_env: Any) -> None:
    client, server, admin = kb_env
    repos = server.services.repos
    path = "/api/knowledge-bases"
    private = await client.post(path, headers=admin, json={"name": "Private"})
    kb_id = private.json()["id"]
    body: dict[str, Any] = {"name": "Restricted", "visibility": "groups"}
    missing = await client.post(path, headers=admin, json={**body, "group_ids": ["missing"]})
    assert missing.status_code == 404, missing.text

    group = repos.user_group_repo.create(name="Team", description=None)
    # Fail the actual grant write after group validation has succeeded.
    with repos.db.transaction() as conn:
        conn.execute(
            "CREATE TRIGGER reject_kb_grant BEFORE INSERT ON resource_group_grant "
            "WHEN NEW.resource_type = 'knowledge_base' "
            "BEGIN SELECT RAISE(ABORT, 'grant write failed'); END"
        )
    body["group_ids"] = [group.user_group_id]
    created = await client.post(path, headers=admin, json=body)
    assert created.status_code == 500, created.text
    assert [row.id for row in repos.knowledge_repo.list_all()] == [kb_id]
    updated = await client.patch(f"{path}/{kb_id}", headers=admin, json=body)
    assert updated.status_code == 500, updated.text
    assert not repos.knowledge_repo.get_base(kb_id).shared


@pytest.mark.parametrize("revoke", [{"shared": False}, {"visibility": "owner"}])
async def test_kb_unshare_clears_group_grants(kb_env: Any, revoke: dict[str, Any]) -> None:
    from octop.infra.users.groups import RESOURCE_KNOWLEDGE_BASE

    client, server, admin = kb_env
    repos = server.services.repos
    group = repos.user_group_repo.create(name="Team", description=None)
    path = "/api/knowledge-bases"
    created = await client.post(
        path,
        headers=admin,
        json={"name": "Restricted", "visibility": "groups", "group_ids": [group.user_group_id]},
    )
    assert created.status_code == 201, created.text
    kb_id = created.json()["id"]
    assert created.json()["shared"] and created.json()["visibility"] == "groups"
    grants = repos.resource_group_grant_repo
    assert grants.group_ids(RESOURCE_KNOWLEDGE_BASE, kb_id) == {group.user_group_id}
    outsider = await create_user(client, admin, username="kb_outsider")
    assert (await client.get(f"{path}/{kb_id}", headers=outsider)).status_code == 403

    private = await client.patch(f"{path}/{kb_id}", headers=admin, json=revoke)
    assert private.status_code == 200 and not private.json()["shared"]
    assert not grants.group_ids(RESOURCE_KNOWLEDGE_BASE, kb_id)
    public = await client.patch(f"{path}/{kb_id}", headers=admin, json={"shared": True})
    assert public.status_code == 200 and public.json()["visibility"] == "all"
    assert public.json()["group_ids"] == []
    assert (await client.get(f"{path}/{kb_id}", headers=outsider)).status_code == 200


async def test_kb_avatar_upload_stores_off_loop(
    kb_env: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    import threading

    client, server, admin = kb_env
    base = await client.post("/api/knowledge-bases", headers=admin, json={"name": "Portrait"})
    path = f"/api/knowledge-bases/{base.json()['id']}/avatar"
    loop_thread = threading.get_ident()
    repo = server.services.profile_avatar_repo
    put = repo.put

    def store(*args: Any, **kwargs: Any) -> int:
        assert threading.get_ident() != loop_thread
        return put(*args, **kwargs)

    monkeypatch.setattr(repo, "put", store)
    png = b"\x89PNG\r\n\x1a\n" + b"\x00" * 16
    uploaded = await client.post(
        path, headers=admin, files={"file": ("face.png", png, "image/png")}
    )
    assert uploaded.status_code == 201, uploaded.text
    url = uploaded.json()["icon_url"]
    assert url.startswith(f"{path}?v=")
    assert (await client.get(url, headers=admin)).content == png


async def test_kb_avatar_caps_stream_before_storage(
    kb_env: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    from starlette.datastructures import UploadFile

    from octop.infra.agents.experts.avatar import MAX_AVATAR_BYTES

    client, _, admin = kb_env
    base = await client.post("/api/knowledge-bases", headers=admin, json={"name": "Portrait"})
    path = f"/api/knowledge-bases/{base.json()['id']}/avatar"
    pulled = 0

    async def read_stream(self: UploadFile, size: int = -1) -> bytes:
        nonlocal pulled
        assert 0 < size <= MAX_AVATAR_BYTES
        assert pulled <= MAX_AVATAR_BYTES
        pulled += size
        return b"x" * size

    monkeypatch.setattr(UploadFile, "read", read_stream)
    response = await client.post(
        path, headers=admin, files={"file": ("face.png", b"x", "image/png")}
    )
    assert response.status_code == 413, response.text
    assert response.json()["error"]["code"] == "AVATAR_TOO_LARGE"
    assert pulled > MAX_AVATAR_BYTES
    assert (await client.get(path, headers=admin)).status_code == 404


async def test_feature_toggle_requires_knowledge_settings(env: Any) -> None:
    client, _server, admin_auth = env
    page_auth = await create_user(client, admin_auth, username="kb_page_user")
    denied = await client.put(
        "/api/knowledge-bases/feature",
        headers=page_auth,
        json={"enabled": False},
    )
    assert denied.status_code == 403, denied.text
    assert denied.json()["error"]["code"] == "FORBIDDEN"

    settings_auth = await create_user(
        client,
        admin_auth,
        username="kb_settings_user",
        permissions=["knowledge_bases", "knowledge_settings"],
    )
    allowed = await client.put(
        "/api/knowledge-bases/feature",
        headers=settings_auth,
        json={"enabled": False},
    )
    assert allowed.status_code == 200, allowed.text
    assert allowed.json()["feature_enabled"] is False


async def test_advanced_settings_permission_round_trip_and_validation(env: Any) -> None:
    client, _server, admin_auth = env
    base = "/api/knowledge-bases"
    payload = {
        "chunk_size": 1000,
        "chunk_overlap": 0,
        "retrieval_k": 5,
        "context_char_budget": 4000,
    }
    page_auth = await create_user(client, admin_auth, username="kb_advanced_reader")
    settings_auth = await create_user(
        client, admin_auth, username="kb_advanced_editor", permissions=["knowledge_settings"]
    )
    denied = await client.put(f"{base}/advanced-settings", headers=page_auth, json=payload)
    assert denied.status_code == 403, denied.text
    saved = await client.put(f"{base}/advanced-settings", headers=settings_auth, json=payload)
    assert saved.status_code == 200, saved.text
    assert saved.json() == payload

    for invalid in ({"chunk_overlap": 1200}, {"retrieval_k": 21}, {"chunk_size": 800.5}):
        rejected = await client.put(
            f"{base}/advanced-settings",
            headers=settings_auth,
            json={**payload, "chunk_size": 1200, **invalid},
        )
        assert rejected.status_code == 422, rejected.text

    capability = await client.get(f"{base}/capability", headers=settings_auth)
    assert capability.status_code == 200, capability.text
    data = capability.json()
    assert not data["feature_enabled"]
    assert {key: data[key] for key in payload} == payload


async def test_embedding_options_require_knowledge_settings(env: Any) -> None:
    client, _server, admin_auth = env
    page_auth = await create_user(client, admin_auth, username="kb_options_user")
    denied = await client.get("/api/knowledge-bases/embedding-options", headers=page_auth)
    assert denied.status_code == 403, denied.text

    settings_auth = await create_user(
        client,
        admin_auth,
        username="kb_options_admin",
        permissions=["knowledge_settings"],
    )
    allowed = await client.get("/api/knowledge-bases/embedding-options", headers=settings_auth)
    assert allowed.status_code == 200, allowed.text
    assert "onnx" in allowed.json()


async def _wait_for_status(client: Any, auth: Any, kb_id: str, doc_id: str, want: str) -> None:
    for _ in range(100):
        rows = (await client.get(f"/api/knowledge-bases/{kb_id}/documents", headers=auth)).json()
        if any(row["document_id"] == doc_id and row["status"] == want for row in rows):
            return
        await asyncio.sleep(0.05)
    raise AssertionError(f"{doc_id} never reached {want}: {rows}")


async def test_rename_suffix_keeps_document_endpoints_readable(
    env: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    from octop.api.routers import knowledge_bases as router
    from octop.infra.knowledge import jobs, service

    for module in (router, service, jobs):
        monkeypatch.setattr(module, "assert_knowledge_usable", lambda *_args: None)
    monkeypatch.setattr(jobs, "embed_knowledge_texts", lambda *_: [[1.0]])
    client, _, auth = env
    base = await client.post("/api/knowledge-bases", headers=auth, json={"name": "Docs"})
    kb_id = base.json()["id"]
    docs = f"/api/knowledge-bases/{kb_id}/documents"
    created = await client.post(
        f"{docs}/text", headers=auth, json={"name": "notes", "format": "md", "content": "hello"}
    )
    doc_id = created.json()["document_id"]
    await _wait_for_status(client, auth, kb_id, doc_id, "ready")
    url = f"{docs}/{doc_id}"
    renamed = await client.post(f"{url}/rename", headers=auth, json={"new_name": "notes.txt"})
    assert renamed.status_code == 200 and renamed.json()["has_original"]
    assert "blob_key" not in renamed.json()
    assert (await client.get(f"{url}/file", headers=auth)).content == b"hello"
    assert (await client.get(f"{url}/content", headers=auth)).json()["text"] == "hello"
    assert (await client.get(f"{url}/preview", headers=auth)).json() == {
        "id": doc_id,
        "filename": "notes.txt",
        "text": "hello",
    }
    assert (await client.post(f"{url}/reindex", headers=auth)).is_success
    await _wait_for_status(client, auth, kb_id, doc_id, "ready")
    assert (await client.delete(url, headers=auth)).is_success
    assert (await client.get(f"{url}/file", headers=auth)).status_code == 404


async def test_move_document_into_another_knowledge_base(
    env: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    from octop.api.routers import knowledge_bases as router
    from octop.infra.knowledge import jobs, service

    for module in (router, service, jobs):
        monkeypatch.setattr(module, "assert_knowledge_usable", lambda *_args: None)
    monkeypatch.setattr(
        jobs, "embed_knowledge_texts", lambda _services, texts: [[1.0, 0.0] for _ in texts]
    )
    client, _server, admin_auth = env
    source = (
        await client.post("/api/knowledge-bases", headers=admin_auth, json={"name": "产品资料库"})
    ).json()
    target = (
        await client.post("/api/knowledge-bases", headers=admin_auth, json={"name": "客服话术"})
    ).json()
    folder = await client.post(
        f"/api/knowledge-bases/{target['id']}/folders", headers=admin_auth, json={"path": "售后"}
    )
    assert folder.status_code in (200, 201), folder.text
    created = await client.post(
        f"/api/knowledge-bases/{source['id']}/documents/text",
        headers=admin_auth,
        json={"name": "退款流程", "format": "md", "content": "七天内可以无理由退款。"},
    )
    assert created.status_code == 201, created.text
    doc_id = created.json()["document_id"]
    await _wait_for_status(client, admin_auth, source["id"], doc_id, "ready")

    moved = await client.post(
        f"/api/knowledge-bases/{source['id']}/documents/{doc_id}/move",
        headers=admin_auth,
        json={"target_folder": "售后", "target_kb_id": target["id"]},
    )

    assert moved.status_code == 200, moved.text
    assert (moved.json()["kb_id"], moved.json()["path"]) == (target["id"], "售后/退款流程.md")
    # A new target has no known embedding dimension, so the move queues indexing.
    assert moved.json()["status"] == "pending"
    await _wait_for_status(client, admin_auth, target["id"], doc_id, "ready")
    left = await client.get(f"/api/knowledge-bases/{source['id']}/documents", headers=admin_auth)
    assert left.json() == []
    chunks = await client.get(
        f"/api/knowledge-bases/{target['id']}/documents/{doc_id}/chunks", headers=admin_auth
    )
    assert chunks.status_code == 200, chunks.text
    assert "七天内可以无理由退款" in str(chunks.json())
    original = await client.get(
        f"/api/knowledge-bases/{target['id']}/documents/{doc_id}/file", headers=admin_auth
    )
    assert original.status_code == 200, original.text
    assert "七天内可以无理由退款" in original.content.decode("utf-8")
    bases = {
        row["id"]: row["doc_count"]
        for row in (await client.get("/api/knowledge-bases", headers=admin_auth)).json()
    }
    assert (bases[source["id"]], bases[target["id"]]) == (0, 1)


async def test_document_browsing_v2_endpoints_pagination_batch_navigation_and_isolation(
    env: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    import sqlite3
    import struct

    from octop.infra.knowledge import blobs as blobs_module
    from octop.infra.knowledge import index as index_module
    from octop.infra.knowledge import plane as plane_module
    from octop.infra.knowledge.files import write_document

    client, server, admin_auth = env
    assert server.services is not None
    repo = server.services.knowledge_repo
    owner_user = server.services.user_repo.get_by_username("admin")
    assert owner_user is not None

    cap = await client.get("/api/knowledge-bases/capability", headers=admin_auth)
    assert cap.status_code == 200, cap.text
    assert cap.json()["document_browsing_v2"] is True

    kb = repo.create_base(owner_user_id=owner_user.id, name="Browsing", max_documents=0)
    other_kb = repo.create_base(owner_user_id=owner_user.id, name="Foreign", max_documents=0)
    foreign_doc = repo.create_document(
        kb_id=other_kb.id,
        filename="secret.md",
        content_type="text/markdown",
        byte_size=5,
        status="ready",
    )

    folder_special = repo.ensure_folder(kb.id, "产品 📁/a_b")
    repo.ensure_folder(kb.id, "产品 📁/a%b")
    repo.ensure_folder(kb.id, "Docs")
    repo.ensure_folder(kb.id, "docs")

    root_files = []
    for idx in range(41):
        doc = repo.create_document(
            kb_id=kb.id,
            filename=f"doc_{idx:03d}.MD",
            path=f"doc_{idx:03d}.MD",
            content_type="text/markdown",
            byte_size=10,
            status="ready" if idx < 40 else "pending",
        )
        root_files.append(doc)
    nested_doc = repo.create_document(
        kb_id=kb.id,
        filename="nested.txt",
        path="产品 📁/a_b/nested.txt",
        content_type="text/plain",
        byte_size=6,
        status="ready",
        source_url="https://example.com/nested",
    )
    # Write originals only for doc_000 (uppercase suffix) and nested_doc.
    write_document(kb.id, root_files[0].id, root_files[0].filename, b"hello")
    write_document(kb.id, nested_doc.id, nested_doc.filename, b"nested")

    # 1. Missing index.sqlite: list works, missing file is NOT created.
    kb_index_path = server.paths.knowledge_dir / kb.id / "index.sqlite"
    assert not kb_index_path.exists()
    res_no_idx = await client.get(
        f"/api/knowledge-bases/{kb.id}/documents?prefix=&limit=40&include_excerpt=true",
        headers=admin_auth,
    )
    assert res_no_idx.status_code == 200, res_no_idx.text
    assert not kb_index_path.exists()
    assert len(res_no_idx.json()) == 40
    assert all(row["chunk_excerpt"] == "" for row in res_no_idx.json())

    # 2. Seed SQLite sidecar with EMPTY chunks_fts + legacy chunk_id; verify ZERO backfill.
    kb_index_path.parent.mkdir(parents=True, exist_ok=True)
    long_text = "word " * 100
    with sqlite3.connect(kb_index_path) as conn:
        conn.executescript(
            """
            CREATE TABLE chunks (
                chunk_id TEXT PRIMARY KEY,
                doc_id TEXT NOT NULL,
                ordinal INTEGER NOT NULL,
                text TEXT NOT NULL,
                embedding BLOB NOT NULL,
                meta_json TEXT NOT NULL DEFAULT '{}'
            );
            CREATE INDEX idx_chunks_doc ON chunks(doc_id);
            CREATE VIRTUAL TABLE chunks_fts USING fts5(chunk_id UNINDEXED, doc_id UNINDEXED, text);
            """
        )
        conn.executemany(
            "INSERT INTO chunks(chunk_id, doc_id, ordinal, text, embedding) VALUES (?, ?, ?, ?, ?)",
            [
                (f"{root_files[0].id}:0", root_files[0].id, 0, long_text, struct.pack("<1f", 1.0)),
                (
                    "legacy-nested-0",
                    nested_doc.id,
                    0,
                    "nested   excerpt\nline",
                    struct.pack("<1f", 1.0),
                ),
            ],
        )
        conn.commit()

    monkeypatch.setattr(
        index_module.KnowledgeIndex,
        "__init__",
        lambda *_a, **_k: (_ for _ in ()).throw(
            AssertionError("KnowledgeIndex.__init__ must not run on list/batch/navigation")
        ),
    )

    # Legacy GET /documents (no prefix): full KB array, preserves fields & 280-char excerpt, 0 FTS writes.
    legacy = await client.get(f"/api/knowledge-bases/{kb.id}/documents", headers=admin_auth)
    assert legacy.status_code == 200, legacy.text
    legacy_rows = legacy.json()
    assert len(legacy_rows) == 41 + 5 + 1  # 41 root files + 5 folders + 1 nested file
    by_id = {row["id"]: row for row in legacy_rows}
    assert by_id[root_files[0].id]["has_original"] is True
    assert by_id[root_files[1].id]["has_original"] is False
    assert by_id[folder_special.id]["has_original"] is False
    assert len(by_id[root_files[0].id]["chunk_excerpt"]) == 280
    assert by_id[root_files[0].id]["chunk_excerpt"].endswith("…")
    assert by_id[nested_doc.id]["chunk_excerpt"] == "nested excerpt line"
    with sqlite3.connect(kb_index_path) as conn:
        assert conn.execute("SELECT COUNT(*) FROM chunks_fts").fetchone() == (0,)

    # Paginated root listing with include_excerpt=false: zero index reads, exact stitching.
    index_reads = 0
    orig_read = plane_module.read_first_chunk_texts

    def _counting_read(*args: Any, **kwargs: Any) -> dict[str, str]:
        nonlocal index_reads
        index_reads += 1
        return orig_read(*args, **kwargs)

    monkeypatch.setattr(plane_module, "read_first_chunk_texts", _counting_read)
    from octop.infra.knowledge import service as service_module

    monkeypatch.setattr(service_module, "read_first_chunk_texts", _counting_read)

    stitched: list[dict[str, Any]] = []
    after_id: str | None = None
    while True:
        params = "prefix=&limit=40&include_excerpt=false"
        if after_id:
            params += f"&after_id={after_id}"
        resp = await client.get(
            f"/api/knowledge-bases/{kb.id}/documents?{params}", headers=admin_auth
        )
        assert resp.status_code == 200, resp.text
        batch = resp.json()
        stitched.extend(batch)
        if len(batch) < 40:
            break
        after_id = batch[-1]["id"]
    assert index_reads == 0
    assert len(stitched) == 44  # 3 root dirs (Docs, docs, 产品 📁) + 41 root files
    assert [row["path"] for row in stitched[:3]] == ["Docs", "docs", "产品 📁"]
    assert all(row["chunk_excerpt"] == "" for row in stitched)

    # Folders-only query skips index reads even when include_excerpt=true.
    folders_resp = await client.get(
        f"/api/knowledge-bases/{kb.id}/documents?prefix=%E4%BA%A7%E5%93%81%20%F0%9F%93%81&kind=folders",
        headers=admin_auth,
    )
    assert folders_resp.status_code == 200, folders_resp.text
    assert [row["path"] for row in folders_resp.json()] == ["产品 📁/a%b", "产品 📁/a_b"]
    assert index_reads == 0

    # Invalid / cross-KB / moved / wrong-kind cursor returns 409.
    for bad_query in (
        f"prefix=&limit=10&after_id={foreign_doc.id}",
        "prefix=&limit=10&after_id=does-not-exist",
        f"prefix=&limit=10&after_id={nested_doc.id}",
        f"prefix=&limit=10&kind=folders&after_id={root_files[0].id}",
    ):
        conflict = await client.get(
            f"/api/knowledge-bases/{kb.id}/documents?{bad_query}", headers=admin_auth
        )
        assert conflict.status_code == 409, (bad_query, conflict.text)

    # Batch metadata: deduped input order, accurate has_original, empty chunk_excerpt, 0 index reads, omits foreign/missing.
    meta_resp = await client.post(
        f"/api/knowledge-bases/{kb.id}/documents/batch",
        headers=admin_auth,
        json={
            "ids": [nested_doc.id, "missing-id", foreign_doc.id, root_files[0].id, nested_doc.id],
            "view": "metadata",
        },
    )
    assert meta_resp.status_code == 200, meta_resp.text
    meta_rows = meta_resp.json()
    assert [row["id"] for row in meta_rows] == [nested_doc.id, root_files[0].id]
    assert all(row["has_original"] is True and row["chunk_excerpt"] == "" for row in meta_rows)
    assert index_reads == 0

    # Batch status & navigation: ZERO original checks and ZERO index reads!
    orig_exists_many = blobs_module.KnowledgeBlobs.exists_many
    orig_checks = 0

    def _counting_exists(self: Any, documents: Any) -> dict[str, bool]:
        nonlocal orig_checks
        orig_checks += 1
        return orig_exists_many(self, documents)

    monkeypatch.setattr(blobs_module.KnowledgeBlobs, "exists_many", _counting_exists)

    status_resp = await client.post(
        f"/api/knowledge-bases/{kb.id}/documents/batch",
        headers=admin_auth,
        json={"ids": [root_files[40].id, root_files[0].id, foreign_doc.id], "view": "status"},
    )
    assert status_resp.status_code == 200, status_resp.text
    status_rows = status_resp.json()
    assert [row["id"] for row in status_rows] == [root_files[40].id, root_files[0].id]
    assert set(status_rows[0].keys()) == {
        "id",
        "status",
        "chunk_count",
        "error_message",
        "updated_at",
    }
    assert status_rows[0]["status"] == "pending"
    assert status_rows[1]["status"] == "ready"
    assert orig_checks == 0
    assert index_reads == 0

    nav_resp = await client.get(
        f"/api/knowledge-bases/{kb.id}/documents/navigation", headers=admin_auth
    )
    assert nav_resp.status_code == 200, nav_resp.text
    nav_rows = nav_resp.json()
    assert len(nav_rows) == 42  # 41 root files + 1 nested file; 0 folders
    assert set(nav_rows[0].keys()) == {"id", "path", "filename", "content_type", "source_url"}
    assert [row["path"] for row in nav_rows] == sorted(row["path"] for row in nav_rows)
    assert any(
        row["id"] == nested_doc.id and row["source_url"] == "https://example.com/nested"
        for row in nav_rows
    )
    assert orig_checks == 0
    assert index_reads == 0

    # Batch excerpt: only ready files, exact 3 keys, 0 original checks, skips index for pending/folder-only.
    skip_excerpt = await client.post(
        f"/api/knowledge-bases/{kb.id}/documents/batch",
        headers=admin_auth,
        json={"ids": [folder_special.id, root_files[40].id, foreign_doc.id], "view": "excerpt"},
    )
    assert skip_excerpt.status_code == 200, skip_excerpt.text
    assert skip_excerpt.json() == []
    assert orig_checks == 0
    assert index_reads == 0

    excerpt_resp = await client.post(
        f"/api/knowledge-bases/{kb.id}/documents/batch",
        headers=admin_auth,
        json={
            "ids": [nested_doc.id, root_files[40].id, root_files[0].id, nested_doc.id],
            "view": "excerpt",
        },
    )
    assert excerpt_resp.status_code == 200, excerpt_resp.text
    excerpt_rows = excerpt_resp.json()
    assert [row["id"] for row in excerpt_rows] == [nested_doc.id, root_files[0].id]
    assert set(excerpt_rows[0].keys()) == {"id", "updated_at", "chunk_excerpt"}
    assert excerpt_rows[0]["chunk_excerpt"] == "nested excerpt line"
    assert len(excerpt_rows[1]["chunk_excerpt"]) == 280
    assert orig_checks == 0
    assert index_reads == 1
    with sqlite3.connect(kb_index_path) as conn:
        assert conn.execute("SELECT COUNT(*) FROM chunks_fts").fetchone() == (0,)

    # Full-KB reindex still covers ALL files across root + nested folders (>40).
    from octop.api.routers import knowledge_bases as kb_router
    from octop.infra.knowledge import service as kb_service

    enqueued: list[str] = []
    monkeypatch.setattr(kb_router, "assert_knowledge_usable", lambda *_a: None)
    monkeypatch.setattr(kb_service, "assert_knowledge_usable", lambda *_a: None)
    monkeypatch.setattr(
        kb_router,
        "enqueue_index_document",
        lambda _services, _kb_id, doc_id: enqueued.append(doc_id),
    )
    reindex_resp = await client.post(f"/api/knowledge-bases/{kb.id}/reindex", headers=admin_auth)
    assert reindex_resp.status_code == 200, reindex_resp.text
    assert reindex_resp.json() == {"enqueued": 42}
    assert nested_doc.id in enqueued


async def test_document_read_endpoints_enforce_per_base_acl(env: Any) -> None:
    from octop.infra.users.groups import RESOURCE_KNOWLEDGE_BASE, GroupAccess

    client, server, admin_auth = env
    assert server.services is not None
    repo = server.services.knowledge_repo

    owner_auth = await create_user(client, admin_auth, username="kb_acl_owner")
    member_auth = await create_user(client, admin_auth, username="kb_acl_member")
    outsider_auth = await create_user(client, admin_auth, username="kb_acl_outsider")
    owner = server.services.user_repo.get_by_username("kb_acl_owner")
    member = server.services.user_repo.get_by_username("kb_acl_member")
    assert owner is not None and member is not None

    private_kb = repo.create_base(owner_user_id=owner.id, name="Private", shared=False)
    private_doc = repo.create_document(
        kb_id=private_kb.id,
        filename="p.md",
        content_type="text/markdown",
        byte_size=1,
        status="ready",
    )
    group_kb = repo.create_base(owner_user_id=owner.id, name="GroupOnly", shared=True)
    group_doc = repo.create_document(
        kb_id=group_kb.id,
        filename="g.md",
        content_type="text/markdown",
        byte_size=1,
        status="ready",
    )
    group = server.services.repos.user_group_repo.create(
        user_group_id="kb-read-team", name="KB Read Team", description=""
    )
    server.services.repos.user_group_member_repo.add(group.user_group_id, member.id)
    GroupAccess(server.services.repos).set_visibility(
        RESOURCE_KNOWLEDGE_BASE, group_kb.id, "groups", [group.user_group_id]
    )

    # Unauthenticated requests are rejected across all read endpoints.
    for method, path, body in (
        ("GET", "/api/knowledge-bases/capability", None),
        ("GET", f"/api/knowledge-bases/{private_kb.id}/documents?prefix=&limit=10", None),
        ("GET", f"/api/knowledge-bases/{private_kb.id}/documents/navigation", None),
        (
            "POST",
            f"/api/knowledge-bases/{private_kb.id}/documents/batch",
            {"ids": [private_doc.id], "view": "metadata"},
        ),
    ):
        resp = await client.request(method, path, json=body)
        assert resp.status_code == 401, (path, resp.text)

    # Private KB: owner & admin allowed; outsider forbidden on every endpoint.
    for auth, expected in ((owner_auth, 200), (admin_auth, 200), (outsider_auth, 403)):
        r_list = await client.get(
            f"/api/knowledge-bases/{private_kb.id}/documents?prefix=&limit=10&include_excerpt=false",
            headers=auth,
        )
        r_nav = await client.get(
            f"/api/knowledge-bases/{private_kb.id}/documents/navigation", headers=auth
        )
        assert r_list.status_code == expected, r_list.text
        assert r_nav.status_code == expected, r_nav.text
        for view in ("metadata", "status", "excerpt"):
            r_batch = await client.post(
                f"/api/knowledge-bases/{private_kb.id}/documents/batch",
                headers=auth,
                json={"ids": [private_doc.id], "view": view},
            )
            assert r_batch.status_code == expected, (view, r_batch.text)

    # Group-scoped shared KB: group member allowed; outsider forbidden on every endpoint.
    for auth, expected in ((member_auth, 200), (outsider_auth, 403)):
        r_list = await client.get(
            f"/api/knowledge-bases/{group_kb.id}/documents?prefix=&limit=10&include_excerpt=false",
            headers=auth,
        )
        r_nav = await client.get(
            f"/api/knowledge-bases/{group_kb.id}/documents/navigation", headers=auth
        )
        assert r_list.status_code == expected, r_list.text
        assert r_nav.status_code == expected, r_nav.text
        for view in ("metadata", "status", "excerpt"):
            r_batch = await client.post(
                f"/api/knowledge-bases/{group_kb.id}/documents/batch",
                headers=auth,
                json={"ids": [group_doc.id], "view": view},
            )
            assert r_batch.status_code == expected, (view, r_batch.text)

    # Nonexistent KB returns 404 across all read endpoints.
    for method, path, body in (
        ("GET", "/api/knowledge-bases/nonexistent/documents?prefix=&limit=10", None),
        ("GET", "/api/knowledge-bases/nonexistent/documents/navigation", None),
        (
            "POST",
            "/api/knowledge-bases/nonexistent/documents/batch",
            {"ids": [private_doc.id], "view": "status"},
        ),
    ):
        resp = await client.request(method, path, headers=owner_auth, json=body)
        assert resp.status_code == 404, (path, resp.text)


async def test_private_knowledge_grant_disallows_sharing_and_writes_to_shared_bases(
    env: Any,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from octop.api.routers import knowledge_bases as router
    from octop.infra.knowledge import service
    from octop.infra.users.groups import RESOURCE_KNOWLEDGE_BASE

    for module in (router, service):
        monkeypatch.setattr(module, "assert_knowledge_usable", lambda *_args: None)
    client, server, admin = env
    path = "/api/knowledge-bases"
    user = await create_user(
        client, admin, username="private_kb", permissions=["knowledge_bases_private"]
    )
    created = await client.post(
        path, headers=user, json={"name": "Personal", "visibility": "owner"}
    )
    assert created.status_code == 201, created.text
    own_id = created.json()["id"]
    own = f"{path}/{own_id}"
    assert not created.json()["shared"]
    assert (await client.patch(own, headers=user, json={"name": "New name"})).status_code == 200
    folder = await client.post(f"{own}/folders", headers=user, json={"path": "notes"})
    assert folder.status_code == 201, folder.text
    denied = await client.put(f"{path}/feature", headers=user, json={"enabled": False})
    assert denied.status_code == 403

    for sharing in (
        {"shared": True},
        {"visibility": "all", "shared": False},
        {"visibility": "groups", "group_ids": ["example"]},
        {"visibility": "owner", "shared": True},
        {"group_ids": ["example"]},
    ):
        post = await client.post(path, headers=user, json={"name": "Blocked", **sharing})
        patch = await client.patch(own, headers=user, json=sharing)
        assert post.status_code == patch.status_code == 403, (post.text, patch.text)
    rows = (await client.get(path, headers=user)).json()
    assert [row["id"] for row in rows] == [own_id]
    assert not rows[0]["shared"]

    public = await client.post(path, headers=admin, json={"name": "Published", "shared": True})
    other = f"{path}/{public.json()['id']}"
    assert (await client.get(other, headers=user)).status_code == 200
    assert (await client.patch(other, headers=user, json={"shared": False})).status_code == 403

    # An owner downgraded from full access may revoke sharing, but cannot
    # publish more content via uploads, edits, or a cross-base move.
    previously_shared = server.services.knowledge_repo.create_base(
        owner_user_id=created.json()["owner_user_id"], name="Earlier", shared=True
    )
    shared = f"{path}/{previously_shared.id}"
    assert (await client.delete(shared, headers=user)).status_code == 403
    changed = await client.patch(shared, headers=user, json={"description": "private notes"})
    assert changed.status_code == 403
    moved = await client.post(
        f"{own}/documents/{folder.json()['id']}/move",
        headers=user,
        json={"target_kb_id": previously_shared.id},
    )
    assert moved.status_code == 403, moved.text
    write = await client.post(f"{shared}/folders", headers=user, json={"path": "notes"})
    assert write.status_code == 403
    revoked = await client.patch(shared, headers=user, json={"visibility": "owner"})
    assert revoked.status_code == 200 and not revoked.json()["shared"]
    repos = server.services.repos
    group = repos.user_group_repo.create(name="Previous team", description=None)
    restrict = {"visibility": "groups", "group_ids": [group.user_group_id]}
    assert (await client.patch(shared, headers=admin, json=restrict)).status_code == 200
    revoked = await client.patch(shared, headers=user, json={"shared": False})
    assert revoked.status_code == 200 and not revoked.json()["shared"]
    assert not repos.resource_group_grant_repo.group_ids(
        RESOURCE_KNOWLEDGE_BASE, previously_shared.id
    )
    assert (await client.delete(shared, headers=user)).status_code == 204


async def test_full_knowledge_grant_still_allows_sharing(
    env: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    from octop.api.routers import knowledge_bases as router
    from octop.infra.knowledge import service

    for module in (router, service):
        monkeypatch.setattr(module, "assert_knowledge_usable", lambda *_args: None)
    client, _server, admin = env
    user = await create_user(
        client,
        admin,
        username="kb_manager",
        permissions=["knowledge_bases", "knowledge_bases_private"],
    )
    created = await client.post(
        "/api/knowledge-bases", headers=user, json={"name": "Managed", "visibility": "all"}
    )
    assert created.status_code == 201 and created.json()["shared"]
