"""Unit tests for KnowledgeRepo and migration 005."""

from __future__ import annotations

from pathlib import Path

import pytest

from octop.infra.db.migrate import run_migrations
from octop.infra.db.pool import SqlitePool
from octop.infra.db.repos.knowledge import KnowledgeRepo
from octop.infra.db.repos.users import UserRepo
from octop.infra.knowledge.relpath import path_parent
from octop.infra.utils.paths import PathLayout


@pytest.fixture
def db(tmp_path: Path) -> SqlitePool:
    pool = SqlitePool(tmp_path / "octop.db")
    run_migrations(pool)
    return pool


@pytest.fixture
def repo(db: SqlitePool) -> KnowledgeRepo:
    return KnowledgeRepo(db)


@pytest.fixture
def owner_id(db: SqlitePool) -> int:
    return UserRepo(db).create(username="owner", password_hash="h", role="user")


def test_knowledge_create_with_icon(repo: KnowledgeRepo, owner_id: int) -> None:
    row = repo.create_base(owner_user_id=owner_id, name="Science", icon_name="flask-conical")
    assert len(row.id) == 6
    assert row.icon_name == "flask-conical"
    repo.update_base(row.id, icon_name="cpu")
    updated = repo.get_base(row.id)
    assert updated is not None
    assert updated.icon_name == "cpu"


def test_knowledge_tables_migrated(db: SqlitePool) -> None:
    with db.connect() as conn:
        names = {
            r["name"] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")
        }
        v = conn.execute("SELECT version FROM _schema_version").fetchone()[0]
    assert {
        "knowledge_bases",
        "knowledge_documents",
    }.issubset(names)
    assert v == 37
    assert "knowledge_blobs" not in names
    assert "knowledge_base_members" not in names
    cols = {r["name"] for r in conn.execute("PRAGMA table_info(knowledge_bases)").fetchall()}
    assert "knowledge_base_id" in cols
    assert "max_documents" in cols


@pytest.mark.parametrize("version", [35, 36, 37])
def test_blob_key_upgrade_and_repair(
    db: SqlitePool, repo: KnowledgeRepo, owner_id: int, version: int
) -> None:
    kb = repo.create_base(owner_user_id=owner_id, name="Upgrade")
    doc = repo.create_document(
        kb_id=kb.id, filename="old.md", content_type="text/markdown", byte_size=3
    )
    assert doc.blob_key == f"{kb.id}/blobs/{doc.id}"
    with db.transaction() as conn:
        conn.execute("ALTER TABLE knowledge_documents DROP COLUMN blob_key")
        conn.execute("UPDATE _schema_version SET version = ?", (version,))
    assert repo.get_document(doc.id).blob_key == ""
    run_migrations(db)
    assert repo.get_document(doc.id).blob_key == ""
    repo.update_document(doc.id, blob_key=doc.blob_key)
    run_migrations(db)
    assert repo.get_document(doc.id).blob_key == doc.blob_key
    with db.connect() as conn:
        assert conn.execute("SELECT version FROM _schema_version").fetchone()[0] == 37


@pytest.mark.parametrize("version", [32, 33])
def test_document_order_index_upgrade_and_repair(db: SqlitePool, version: int) -> None:
    with db.connect() as conn:
        conn.execute("DROP INDEX idx_knowledge_documents_kb_dir_path")
        conn.execute("UPDATE _schema_version SET version = ?", (version,))
    run_migrations(db)
    run_migrations(db)
    with db.connect() as conn:
        assert conn.execute("SELECT version FROM _schema_version").fetchone()[0] == 37
        keys = conn.execute("PRAGMA index_xinfo(idx_knowledge_documents_kb_dir_path)").fetchall()
    assert [(row["name"], row["desc"]) for row in keys if row["key"]] == [
        ("kb_id", 0),
        ("is_dir", 1),
        ("path", 0),
    ]


@pytest.mark.parametrize("version", [33, 34])
def test_parent_path_upgrade_and_repair(
    db: SqlitePool, repo: KnowledgeRepo, owner_id: int, version: int
) -> None:
    kb = repo.create_base(owner_user_id=owner_id, name="Upgrade")
    expected = {
        "": "",
        "root.pdf": "",
        "a/b": "a",
        "a/b/c.pdf": "a/b",
        "a/a/a": "a/a",
        "中文/子目录/测试.pdf": "中文/子目录",
        "folder with spaces/sub.dir/file.v2.txt": "folder with spaces/sub.dir",
        "📂/a%b_1/📂": "📂/a%b_1",
    }
    with db.transaction() as conn:
        conn.execute("DROP INDEX idx_knowledge_documents_kb_parent_order")
        conn.execute("ALTER TABLE knowledge_documents DROP COLUMN parent_path")
        conn.execute("UPDATE _schema_version SET version = ?", (version,))
        conn.executemany(
            "INSERT INTO knowledge_documents(document_id, kb_id, path, filename, is_dir, "
            "content_type, byte_size, created_at, updated_at) VALUES (?, ?, ?, ?, 0, '', 1, 1, 1)",
            [(str(i), kb.id, path, path.split("/")[-1]) for i, path in enumerate(expected)],
        )
    # Pre-v34 rows can still be mapped before the physical column is added.
    assert {doc.path: doc.parent_path for doc in repo.list_documents(kb.id)} == expected
    run_migrations(db)
    with db.connect() as conn:
        assert dict(conn.execute("SELECT path, parent_path FROM knowledge_documents")) == expected
        conn.execute("DROP INDEX idx_knowledge_documents_kb_parent_order")
    run_migrations(db)
    with db.connect() as conn:
        assert conn.execute("SELECT version FROM _schema_version").fetchone()[0] == 37
        keys = conn.execute("PRAGMA index_xinfo(idx_knowledge_documents_kb_parent_order)")
        assert [(row["name"], row["desc"]) for row in keys if row["key"]] == [
            ("kb_id", 0),
            ("parent_path", 0),
            ("is_dir", 1),
            ("path", 0),
        ]


@pytest.mark.parametrize("prefix", ["", "notes"])
def test_list_children_uses_ordered_index(
    db: SqlitePool, repo: KnowledgeRepo, owner_id: int, prefix: str
) -> None:
    kb = repo.create_base(owner_user_id=owner_id, name="Docs")
    repo.ensure_folder(kb.id, "notes/law")
    statements: list[str] = []
    with db.read_connect() as conn:
        conn.set_trace_callback(statements.append)
    try:
        assert repo.list_children(kb.id, prefix, limit=40)
    finally:
        with db.read_connect() as conn:
            conn.set_trace_callback(None)
    with db.read_connect() as conn:
        query = next(sql for sql in statements if "FROM knowledge_documents" in sql)
        plan = [row["detail"] for row in conn.execute("EXPLAIN QUERY PLAN " + query)]
    assert any(
        "SEARCH" in step
        and "idx_knowledge_documents_kb_parent_order" in step
        and "kb_id=? AND parent_path=?" in step
        for step in plan
    ), plan
    assert not any("SCAN" in step or "TEMP B-TREE" in step for step in plan)


def test_path_layout_knowledge_dir(tmp_path: Path) -> None:
    paths = PathLayout(tmp_path / ".octop")
    assert paths.knowledge_dir == tmp_path / ".octop" / "knowledge"


def test_knowledge_migrate_and_create(
    repo: KnowledgeRepo, owner_id: int, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("OCTOP_HOME", str(tmp_path))
    paths = PathLayout.from_env()
    assert paths.knowledge_dir == tmp_path / "knowledge"

    row = repo.create_base(owner_user_id=owner_id, name="Docs", description="team docs")
    assert row.id
    assert row.owner_user_id == owner_id
    assert row.name == "Docs"
    assert row.description == "team docs"
    assert row.default_open is False
    assert repo.count_documents(row.id) == 0


def test_list_visible_owner_and_shared_base(
    repo: KnowledgeRepo, db: SqlitePool, owner_id: int
) -> None:
    users = UserRepo(db)
    member_id = users.create(username="member", password_hash="h", role="user")
    other_id = users.create(username="other", password_hash="h", role="user")

    kb = repo.create_base(owner_user_id=owner_id, name="Shared", shared=True)

    owner_visible = {r.id for r in repo.list_visible(owner_id)}
    member_visible = {r.id for r in repo.list_visible(member_id)}
    other_visible = {r.id for r in repo.list_visible(other_id)}

    assert kb.id in owner_visible
    assert kb.id in member_visible
    assert kb.id in other_visible
    assert kb.shared is True


def test_knowledge_folders_and_nested_documents(repo: KnowledgeRepo, owner_id: int) -> None:
    kb = repo.create_base(owner_user_id=owner_id, name="Nested")
    folder = repo.ensure_folder(kb.id, "notes/law")
    assert folder.is_dir is True
    assert folder.path == "notes/law"
    doc = repo.create_document(
        kb_id=kb.id,
        filename="act.md",
        path="notes/law/act.md",
        content_type="text/markdown",
        byte_size=4,
    )
    assert doc.path == "notes/law/act.md"
    children = repo.list_children(kb.id, "notes")
    assert {row.path for row in children} == {"notes/law"}
    nested = repo.list_children(kb.id, "notes/law")
    assert [row.path for row in nested] == ["notes/law/act.md"]
    removed = repo.delete_document(folder.id)
    assert {row.path for row in removed} == {"notes/law", "notes/law/act.md"}
    assert repo.count_documents(kb.id) == 0


def test_knowledge_document_crud(repo: KnowledgeRepo, owner_id: int) -> None:
    kb = repo.create_base(owner_user_id=owner_id, name="Docs")
    doc = repo.create_document(
        kb_id=kb.id,
        filename="readme.md",
        content_type="text/markdown",
        byte_size=42,
        content_hash="abc",
    )
    assert doc.status == "pending"
    assert repo.count_documents(kb.id) == 1

    listed = repo.list_documents(kb.id)
    assert len(listed) == 1
    assert listed[0].id == doc.id

    repo.update_document(doc.id, status="ready", chunk_count=3)
    updated = repo.get_document(doc.id)
    assert updated is not None
    assert updated.status == "ready"
    assert updated.chunk_count == 3

    repo.delete_document(doc.id)
    assert repo.get_document(doc.id) is None
    assert repo.count_documents(kb.id) == 0


def test_create_document_applies_limit_within_insert_transaction(
    repo: KnowledgeRepo, owner_id: int
) -> None:
    kb = repo.create_base(owner_user_id=owner_id, name="Docs")
    repo.create_document(
        kb_id=kb.id,
        filename="first.md",
        content_type="text/markdown",
        byte_size=1,
        max_documents=1,
    )

    assert repo.count_documents(kb.id) == 1


def test_migration_007_rebuilds_text_primary_keys(tmp_path: Path) -> None:
    db_path = tmp_path / "octop.db"
    pool = SqlitePool(db_path)
    with pool.connect() as conn:
        conn.executescript(
            (
                Path(__file__).resolve().parents[3]
                / "src/octop/infra/db/migrations/001_initial.sql"
            ).read_text(encoding="utf-8")
        )
        conn.execute("UPDATE _schema_version SET version = 6")
        conn.executescript(
            """
            CREATE TABLE knowledge_bases (
              id TEXT PRIMARY KEY,
              owner_user_id INTEGER NOT NULL,
              name TEXT NOT NULL,
              description TEXT NOT NULL DEFAULT '',
              default_open INTEGER NOT NULL DEFAULT 0,
              shared INTEGER NOT NULL DEFAULT 0,
              icon_name TEXT NOT NULL DEFAULT '',
              embedding_model TEXT NOT NULL DEFAULT '',
              embedding_dim INTEGER NOT NULL DEFAULT 0,
              doc_count INTEGER NOT NULL DEFAULT 0,
              created_at INTEGER NOT NULL,
              updated_at INTEGER NOT NULL
            );
            CREATE TABLE knowledge_base_members (
              kb_id TEXT NOT NULL,
              user_id INTEGER NOT NULL,
              role TEXT NOT NULL,
              created_at INTEGER NOT NULL,
              PRIMARY KEY (kb_id, user_id)
            );
            CREATE TABLE knowledge_documents (
              id TEXT PRIMARY KEY,
              kb_id TEXT NOT NULL,
              filename TEXT NOT NULL,
              content_type TEXT NOT NULL,
              byte_size INTEGER NOT NULL,
              content_hash TEXT NOT NULL DEFAULT '',
              status TEXT NOT NULL DEFAULT 'pending',
              error_message TEXT NOT NULL DEFAULT '',
              chunk_count INTEGER NOT NULL DEFAULT 0,
              created_at INTEGER NOT NULL,
              updated_at INTEGER NOT NULL
            );
            INSERT INTO users(username, password_hash, role, created_at)
            VALUES ('owner', 'h', 'user', 1);
            INSERT INTO knowledge_bases(
              id, owner_user_id, name, description, default_open, shared, icon_name,
              embedding_model, embedding_dim, doc_count, created_at, updated_at
            ) VALUES ('kbabcd', 1, 'Docs', '', 0, 0, '', '', 0, 1, 1, 1);
            INSERT INTO knowledge_documents(
              id, kb_id, filename, content_type, byte_size, content_hash, status,
              error_message, chunk_count, created_at, updated_at
            ) VALUES ('doc1', 'kbabcd', 'a.md', 'text/markdown', 1, '', 'ready', '', 1, 1, 1);
            """
        )
    run_migrations(pool)
    repo = KnowledgeRepo(pool)
    base = repo.get_base("kbabcd")
    assert base is not None
    assert base.pk >= 1
    assert base.id == "kbabcd"
    doc = repo.get_document("doc1")
    assert doc is not None
    assert doc.path == "a.md"
    assert doc.is_dir is False
    with pool.connect() as conn:
        tables = {
            row["name"]
            for row in conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()
        }
    assert "knowledge_base_members" not in tables


def test_rename_folder_updates_descendant_paths(repo: KnowledgeRepo, owner_id: int) -> None:
    kb = repo.create_base(owner_user_id=owner_id, name="Docs")
    folder = repo.ensure_folder(kb.id, "notes/law")
    doc = repo.create_document(
        kb_id=kb.id,
        filename="act.md",
        path="notes/law/act.md",
        content_type="text/markdown",
        byte_size=4,
    )
    renamed = repo.rename_document(kb.id, folder.id, "legal")
    assert renamed is not None
    assert renamed.is_dir is True
    assert renamed.filename == "legal"
    assert renamed.path == "notes/legal"

    children = repo.list_children(kb.id, "notes")
    assert {row.path for row in children} == {"notes/legal"}
    nested = repo.list_children(kb.id, "notes/legal")
    assert [row.path for row in nested] == ["notes/legal/act.md"]
    moved = repo.get_document(doc.id)
    assert moved is not None
    assert moved.path == "notes/legal/act.md"
    assert moved.filename == "act.md"


def test_rename_root_folder(repo: KnowledgeRepo, owner_id: int) -> None:
    kb = repo.create_base(owner_user_id=owner_id, name="Docs")
    folder = repo.ensure_folder(kb.id, "notes")
    renamed = repo.rename_document(kb.id, folder.id, "chapters")
    assert renamed is not None
    assert renamed.path == "chapters"
    assert renamed.filename == "chapters"


def test_parent_path_tracks_folder_and_document_writes(
    db: SqlitePool, repo: KnowledgeRepo, owner_id: int
) -> None:
    def check_paths() -> None:
        with db.read_connect() as conn:
            rows = conn.execute("SELECT path, parent_path FROM knowledge_documents").fetchall()
        assert rows
        for row in rows:
            assert row["parent_path"] == path_parent(row["path"]), row["path"]

    source = repo.create_base(owner_user_id=owner_id, name="Source")
    target = repo.create_base(owner_user_id=owner_id, name="Target")
    folder = repo.ensure_folder(source.id, "docs/资料")
    check_paths()
    doc = repo.create_document(
        kb_id=source.id,
        path="docs/资料/sub dir/readme.md",
        filename="readme.md",
        content_type="text/markdown",
        byte_size=1,
    )
    check_paths()
    assert repo.rename_document(source.id, folder.id, "项目📁")
    check_paths()
    moved = repo.move_document(source.id, folder.id, "")
    assert moved is not None and moved.path == "项目📁"
    check_paths()
    repo.ensure_folder(target.id, "archive")
    assert repo.move_to_base(
        moved, target_kb_id=target.id, target_folder="archive", max_documents=0
    )
    check_paths()
    assert [r.id for r in repo.list_children(target.id, "archive/项目📁/sub dir")] == [doc.id]
    repo.update_document(doc.id, path="/archive//readme.md")
    check_paths()
    moved_file = repo.move_document(target.id, doc.id, "")
    assert moved_file is not None and moved_file.path == "readme.md"
    check_paths()
    assert repo.move_to_base(
        moved_file, target_kb_id=source.id, target_folder="docs", max_documents=0
    )
    check_paths()


def test_rename_file_updates_path_and_filename(repo: KnowledgeRepo, owner_id: int) -> None:
    kb = repo.create_base(owner_user_id=owner_id, name="Docs")
    doc = repo.create_document(
        kb_id=kb.id,
        filename="readme.md",
        content_type="text/markdown",
        byte_size=4,
    )
    renamed = repo.rename_document(kb.id, doc.id, "guide.md")
    assert renamed is not None
    assert renamed.filename == "guide.md"
    assert renamed.path == "guide.md"


def test_rename_document_missing_or_wrong_kb_returns_none(
    repo: KnowledgeRepo, owner_id: int
) -> None:
    kb = repo.create_base(owner_user_id=owner_id, name="Docs")
    other = repo.create_base(owner_user_id=owner_id, name="Other")
    folder = repo.ensure_folder(kb.id, "notes")
    assert repo.rename_document("missing-kb", folder.id, "x") is None
    assert repo.rename_document(other.id, folder.id, "x") is None
    assert repo.rename_document(kb.id, "missing-doc", "x") is None


def test_update_base_persists_max_documents(repo: KnowledgeRepo, owner_id: int) -> None:
    kb = repo.create_base(owner_user_id=owner_id, name="Docs")
    assert kb.max_documents == 100
    repo.update_base(kb.id, max_documents=42)
    refreshed = repo.get_base(kb.id)
    assert refreshed is not None
    assert refreshed.max_documents == 42
    repo.update_base(kb.id, description="unchanged")
    assert repo.get_base(kb.id).max_documents == 42  # type: ignore[union-attr]


def test_create_document_uses_kb_max_documents_for_limit(
    repo: KnowledgeRepo, owner_id: int
) -> None:
    # The repo enforces whatever max_documents the caller passes (the service
    # layer forwards kb.max_documents). A cap of 2 must reject the 3rd.
    kb = repo.create_base(owner_user_id=owner_id, name="Tiny", max_documents=2)
    assert kb.max_documents == 2
    for i in range(2):
        repo.create_document(
            kb_id=kb.id,
            filename=f"d{i}.md",
            content_type="text/markdown",
            byte_size=2,
            max_documents=kb.max_documents,
        )
    with pytest.raises(ValueError, match="at most 2 documents"):
        repo.create_document(
            kb_id=kb.id,
            filename="d2.md",
            content_type="text/markdown",
            byte_size=2,
            max_documents=kb.max_documents,
        )


def test_create_document_zero_max_means_unlimited(repo: KnowledgeRepo, owner_id: int) -> None:
    kb = repo.create_base(owner_user_id=owner_id, name="Unbounded", max_documents=0)
    assert kb.max_documents == 0
    for i in range(150):
        repo.create_document(
            kb_id=kb.id,
            filename=f"d{i:03}.md",
            content_type="text/markdown",
            byte_size=2,
            max_documents=kb.max_documents,
        )
    assert repo.get_base(kb.id).doc_count == 150  # type: ignore[union-attr]


def _folder_with_doc(repo: KnowledgeRepo, kb_id: str, folder: str, doc: str) -> tuple[str, str]:
    folder_id = repo.ensure_folder(kb_id, folder).id
    doc_id = repo.create_document(
        kb_id=kb_id,
        filename=doc.split("/")[-1],
        path=doc,
        content_type="text/plain",
        byte_size=1,
    ).id
    return folder_id, doc_id


def test_delete_folder_does_not_match_like_wildcards(repo: KnowledgeRepo, owner_id: int) -> None:
    """``_`` in a folder name is a LIKE wildcard, so ``a_b`` used to delete ``axb/...`` too."""
    kb = repo.create_base(owner_user_id=owner_id, name="Wildcards")
    target, _ = _folder_with_doc(repo, kb.id, "a_b", "a_b/keep.txt")
    _, survivor = _folder_with_doc(repo, kb.id, "axb", "axb/survive.txt")

    removed = repo.delete_document(target)

    assert {row.path for row in removed} == {"a_b", "a_b/keep.txt"}
    assert repo.get_document(survivor) is not None


def test_delete_folder_is_case_sensitive(repo: KnowledgeRepo, owner_id: int) -> None:
    """SQLite's LIKE is case-insensitive (PostgreSQL's is not); folder deletes must agree."""
    kb = repo.create_base(owner_user_id=owner_id, name="Case")
    target, _ = _folder_with_doc(repo, kb.id, "Docs", "Docs/upper.txt")
    _, survivor = _folder_with_doc(repo, kb.id, "docs", "docs/lower.txt")

    removed = repo.delete_document(target)

    assert {row.path for row in removed} == {"Docs", "Docs/upper.txt"}
    assert repo.get_document(survivor) is not None


def test_v30_upgrade_keeps_existing_document_and_source_on_replay(tmp_path: Path) -> None:
    pool = SqlitePool(tmp_path / "upgrade.db")
    run_migrations(pool)
    repo = KnowledgeRepo(pool)
    owner = UserRepo(pool).create(username="web", password_hash="h", role="user")
    kb = repo.create_base(owner_user_id=owner, name="Docs", embedding_model="model")
    doc = repo.create_document(
        kb_id=kb.id, filename="before.md", content_type="text/markdown", byte_size=5
    )
    with pool.connect() as conn:
        conn.execute("ALTER TABLE knowledge_documents DROP COLUMN source_url")
        conn.execute("UPDATE _schema_version SET version = 29")
    run_migrations(pool)
    existing = repo.get_document(doc.id)
    assert existing is not None and existing.source_url == ""
    web = repo.create_document(
        kb_id=kb.id,
        filename="web.md",
        content_type="text/markdown",
        byte_size=7,
        source_url="https://example.com",
    )
    with pool.connect() as conn:
        conn.execute("UPDATE _schema_version SET version = 29")
    run_migrations(pool)
    assert repo.get_document(web.id) == web


def test_list_children_root_returns_top_level_only(repo: KnowledgeRepo, owner_id: int) -> None:
    """Opening a base must not pull nested rows: the root level is one query."""
    kb = repo.create_base(owner_user_id=owner_id, name="Deep")
    repo.ensure_folder(kb.id, "notes/law")
    repo.create_document(
        kb_id=kb.id,
        filename="readme.md",
        path="readme.md",
        content_type="text/markdown",
        byte_size=1,
    )

    assert {row.path for row in repo.list_children(kb.id)} == {"notes", "readme.md"}


def test_list_children_ignores_like_wildcards_and_case(repo: KnowledgeRepo, owner_id: int) -> None:
    kb = repo.create_base(owner_user_id=owner_id, name="Branch")
    _folder_with_doc(repo, kb.id, "a_b", "a_b/keep.txt")
    _folder_with_doc(repo, kb.id, "axb", "axb/other.txt")
    _folder_with_doc(repo, kb.id, "a%b", "a%b/percent.txt")
    _folder_with_doc(repo, kb.id, "Docs", "Docs/upper.txt")
    _folder_with_doc(repo, kb.id, "docs", "docs/lower.txt")
    _folder_with_doc(repo, kb.id, "产品 📁/子目录/深层", "产品 📁/子目录/深层/说明.md")

    assert [row.path for row in repo.list_children(kb.id, "a_b")] == ["a_b/keep.txt"]
    assert [row.path for row in repo.list_children(kb.id, "a%b")] == ["a%b/percent.txt"]
    assert [row.path for row in repo.list_children(kb.id, "Docs")] == ["Docs/upper.txt"]
    assert [row.path for row in repo.list_children(kb.id, "docs")] == ["docs/lower.txt"]
    assert [row.path for row in repo.list_children(kb.id, "产品 📁")] == ["产品 📁/子目录"]
    assert [row.path for row in repo.list_children(kb.id, "产品 📁/子目录")] == [
        "产品 📁/子目录/深层"
    ]
    assert [row.path for row in repo.list_children(kb.id, "产品 📁/子目录/深层")] == [
        "产品 📁/子目录/深层/说明.md"
    ]
    assert repo.list_children(kb.id, "不存在") == []


def test_list_children_filters_files_recursively_and_validates_cursor(
    repo: KnowledgeRepo, owner_id: int
) -> None:
    from octop.infra.db.repos.knowledge import InvalidDocumentCursorError

    kb = repo.create_base(owner_user_id=owner_id, name="Search")
    other = repo.create_base(owner_user_id=owner_id, name="Other")
    folder, first = _folder_with_doc(repo, kb.id, "Docs", "Docs/A%_1.md")
    _, second = _folder_with_doc(repo, kb.id, "Docs/Sub", "Docs/Sub/B%_2.md")
    _, wildcard = _folder_with_doc(repo, kb.id, "Docs", "Docs/A%x1.md")
    _, sibling = _folder_with_doc(repo, kb.id, "Docs2", "Docs2/C%_3.md")
    _, foreign = _folder_with_doc(repo, other.id, "Docs", "Docs/D%_4.md")
    repo.update_document(wildcard, status="failed")

    assert [d.id for d in repo.list_children(kb.id, query="%_")] == [first, second, sibling]
    assert [d.id for d in repo.list_children(kb.id, query="docs/SUB")] == [second]
    assert [d.id for d in repo.list_children(kb.id, "Docs", status="failed")] == [wildcard]
    assert repo.list_children(kb.id, "docs", query=".md") == []
    page = repo.list_children(kb.id, "Docs", query=".MD", status="pending", limit=1)
    assert [d.id for d in page] == [first]
    next_page = repo.list_children(
        kb.id, "Docs", query=".MD", status="pending", limit=1, after_id=first
    )
    assert [d.id for d in next_page] == [second]
    assert repo.list_children(kb.id, "Docs", query=".MD", limit=1, after_id=second) == []
    for invalid in (folder, wildcard, sibling, foreign):
        with pytest.raises(InvalidDocumentCursorError):
            repo.list_children(
                kb.id, "Docs", query="%_", status="pending", limit=1, after_id=invalid
            )
    with pytest.raises(InvalidDocumentCursorError):
        repo.list_children(kb.id, "Docs", query="Sub", limit=1, after_id=first)


def test_list_children_folders_kind_and_pagination_boundaries(
    repo: KnowledgeRepo, owner_id: int
) -> None:
    from octop.infra.db.repos.knowledge import InvalidDocumentCursorError

    other_kb = repo.create_base(owner_user_id=owner_id, name="Other", max_documents=0)
    other_doc = repo.create_document(
        kb_id=other_kb.id,
        filename="foreign.md",
        content_type="text/markdown",
        byte_size=1,
    )

    for count in (0, 39, 40, 41, 262):
        kb = repo.create_base(owner_user_id=owner_id, name=f"Scale-{count}", max_documents=0)
        folder_count = min(count, 5)
        file_count = count - folder_count
        with repo._db.transaction() as conn:
            for idx in range(folder_count):
                name = f"dir_{idx:04d}"
                conn.execute(
                    "INSERT INTO knowledge_documents("
                    "document_id, kb_id, path, filename, is_dir, content_type, byte_size, "
                    "content_hash, status, error_message, chunk_count, created_at, updated_at"
                    ") VALUES (?, ?, ?, ?, 1, 'application/x-directory', 0, '', 'ready', '', 0, 1, 1)",
                    (f"{kb.id}-d-{idx:04d}", kb.id, name, name),
                )
            for idx in range(file_count):
                name = f"file_{idx:04d}.md"
                conn.execute(
                    "INSERT INTO knowledge_documents("
                    "document_id, kb_id, path, filename, is_dir, content_type, byte_size, "
                    "content_hash, status, error_message, chunk_count, created_at, updated_at"
                    ") VALUES (?, ?, ?, ?, 0, 'text/markdown', 1, '', 'ready', '', 0, 1, 1)",
                    (f"{kb.id}-f-{idx:04d}", kb.id, name, name),
                )
        expected_all = repo.list_children(kb.id, "")
        assert len(expected_all) == count
        stitched = []
        cursor: str | None = None
        pages = 0
        while True:
            page = repo.list_children(kb.id, "", limit=40, after_id=cursor)
            pages += 1
            stitched.extend(page)
            if len(page) < 40:
                break
            cursor = page[-1].id
        assert [row.id for row in stitched] == [row.id for row in expected_all]
        if count == 40:
            # Exact full page fetches one trailing empty page to confirm end.
            assert pages == 2
        if count > 0:
            folders = repo.list_children(kb.id, "", kind="folders")
            assert len(folders) == folder_count
            assert all(row.is_dir for row in folders)
            # Cross-KB cursor must be rejected.
            with pytest.raises(InvalidDocumentCursorError):
                repo.list_children(kb.id, "", limit=40, after_id=other_doc.id)


def test_list_children_paginates_ten_thousand_items(repo: KnowledgeRepo, owner_id: int) -> None:
    kb = repo.create_base(owner_user_id=owner_id, name="TenK", max_documents=0)
    with repo._db.transaction() as conn:
        conn.executemany(
            "INSERT INTO knowledge_documents("
            "document_id, kb_id, path, filename, is_dir, content_type, byte_size, "
            "content_hash, status, error_message, chunk_count, created_at, updated_at"
            ") VALUES (?, ?, ?, ?, 0, 'text/markdown', 1, '', 'ready', '', 0, 1, 1)",
            [(f"tenk-{i:05d}", kb.id, f"doc_{i:05d}.md", f"doc_{i:05d}.md") for i in range(10_000)],
        )

    stitched: list[str] = []
    cursor: str | None = None
    pages = 0
    while True:
        page = repo.list_children(kb.id, "", limit=100, after_id=cursor)
        pages += 1
        stitched.extend(row.path for row in page)
        if len(page) < 100:
            break
        cursor = page[-1].id

    assert pages == 101
    assert len(stitched) == 10_000
    assert stitched == [f"doc_{i:05d}.md" for i in range(10_000)]


def test_list_children_rejects_invalid_moved_and_wrong_kind_cursors(
    repo: KnowledgeRepo, owner_id: int
) -> None:
    from octop.infra.db.repos.knowledge import InvalidDocumentCursorError

    kb = repo.create_base(owner_user_id=owner_id, name="Cursor")
    kb2 = repo.create_base(owner_user_id=owner_id, name="Other")
    folder_a = repo.ensure_folder(kb.id, "alpha")
    repo.ensure_folder(kb.id, "beta")
    root_file = repo.create_document(
        kb_id=kb.id, filename="root.md", content_type="text/markdown", byte_size=1
    )
    nested_file = repo.create_document(
        kb_id=kb.id,
        filename="child.md",
        path="alpha/child.md",
        content_type="text/markdown",
        byte_size=1,
    )
    other_file = repo.create_document(
        kb_id=kb2.id, filename="other.md", content_type="text/markdown", byte_size=1
    )

    with pytest.raises(ValueError, match="after_id requires limit"):
        repo.list_children(kb.id, "", after_id=root_file.id)
    with pytest.raises(InvalidDocumentCursorError):
        repo.list_children(kb.id, "", limit=10, after_id="missing-id")
    with pytest.raises(InvalidDocumentCursorError):
        repo.list_children(kb.id, "", limit=10, after_id=other_file.id)
    with pytest.raises(InvalidDocumentCursorError):
        repo.list_children(kb.id, "", limit=10, after_id=nested_file.id)
    with pytest.raises(InvalidDocumentCursorError):
        repo.list_children(kb.id, "alpha", limit=10, after_id=folder_a.id)
    with pytest.raises(InvalidDocumentCursorError):
        repo.list_children(kb.id, "", limit=10, after_id=root_file.id, kind="folders")
    with pytest.raises(InvalidDocumentCursorError):
        repo.list_children(kb.id, "empty_missing", limit=10, after_id=root_file.id)

    # Moving the anchor out of its directory invalidates the cursor.
    repo.move_document(kb.id, nested_file.id, "beta")
    with pytest.raises(InvalidDocumentCursorError):
        repo.list_children(kb.id, "alpha", limit=10, after_id=nested_file.id)


def test_list_children_sql_binds_like_pattern_without_raw_percent(
    db: SqlitePool, owner_id: int
) -> None:
    from octop.infra.db.pool import qmark_to_pyformat

    repo = KnowledgeRepo(db)
    kb = repo.create_base(owner_user_id=owner_id, name="SqlCheck")
    folder = repo.ensure_folder(kb.id, "dir_1")
    doc = repo.create_document(
        kb_id=kb.id,
        filename="a.md",
        path="dir_1/a.md",
        content_type="text/markdown",
        byte_size=1,
    )

    captured: list[str] = []

    class _TracingPool:
        dialect = "sqlite"

        def read_connect(self):
            from contextlib import contextmanager

            @contextmanager
            def _ctx():
                with db.read_connect() as conn:

                    class _Proxy:
                        def execute(self, sql: str, params=()):
                            captured.append(sql)
                            return conn.execute(sql, params)

                    yield _Proxy()

            return _ctx()

    traced = KnowledgeRepo(_TracingPool())  # type: ignore[arg-type]
    traced.list_children(kb.id, "", limit=40)
    traced.list_children(kb.id, "", query="dir_%", status="pending", limit=40)
    traced.list_children(kb.id, "", limit=40, after_id=folder.id, kind="folders")
    traced.list_children(kb.id, "dir_1", limit=40)
    traced.list_children(kb.id, "dir_1", limit=40, after_id=doc.id)

    assert captured
    for sql in captured:
        assert "%" not in sql, f"raw percent in SQL breaks psycopg placeholder conversion: {sql}"
        converted = qmark_to_pyformat(sql)
        try:
            from psycopg._queries import _query2pg  # type: ignore[import-not-found]
        except ImportError:
            continue
        _query2pg(converted.encode("utf-8"), "utf8")


def test_get_documents_by_ids_and_navigation_projection(repo: KnowledgeRepo, owner_id: int) -> None:
    kb = repo.create_base(owner_user_id=owner_id, name="Batch")
    other = repo.create_base(owner_user_id=owner_id, name="Other")
    folder = repo.ensure_folder(kb.id, "guide")
    doc_b = repo.create_document(
        kb_id=kb.id,
        filename="b.md",
        path="guide/b.md",
        content_type="text/markdown",
        byte_size=1,
        source_url="https://example.com/b",
    )
    doc_a = repo.create_document(
        kb_id=kb.id,
        filename="a.txt",
        path="a.txt",
        content_type="text/plain",
        byte_size=1,
    )
    other_doc = repo.create_document(
        kb_id=other.id, filename="x.md", content_type="text/markdown", byte_size=1
    )

    picked = repo.get_documents_by_ids(
        kb.id, [doc_b.id, "missing", other_doc.id, folder.id, doc_b.id, doc_a.id]
    )
    assert [row.id for row in picked] == [doc_b.id, folder.id, doc_a.id]
    assert repo.get_documents_by_ids(kb.id, []) == []

    nav = repo.list_navigation_documents(kb.id)
    assert [(row.id, row.path, row.filename, row.content_type, row.source_url) for row in nav] == [
        (doc_a.id, "a.txt", "a.txt", "text/plain", ""),
        (doc_b.id, "guide/b.md", "b.md", "text/markdown", "https://example.com/b"),
    ]


@pytest.mark.parametrize("version", [36, 37])
def test_job_migration_and_repair(
    db: SqlitePool, repo: KnowledgeRepo, owner_id: int, version: int
) -> None:
    base = repo.create_base(owner_user_id=owner_id, name="Upgrade")
    doc = repo.create_document(
        kb_id=base.id, filename="a.txt", byte_size=1, content_type="text/plain"
    )
    with db.transaction() as conn:
        conn.execute("DROP TABLE knowledge_jobs")
        conn.execute("ALTER TABLE knowledge_documents DROP COLUMN generation")
        conn.execute("UPDATE _schema_version SET version = ?", (version,))
    run_migrations(db)
    assert repo.get_document(doc.id).generation == 1
    repo.update_document(doc.id, status="pending")
    run_migrations(db)
    assert repo.get_document(doc.id).generation == 2
    with db.read_connect() as conn:
        assert conn.execute("SELECT version FROM _schema_version").fetchone()[0] == 37
        assert conn.execute("SELECT generation FROM knowledge_jobs").fetchone()[0] == 2
        assert {row["name"] for row in conn.execute("PRAGMA index_list(knowledge_jobs)")} >= {
            "idx_knowledge_jobs_claim",
            "idx_knowledge_jobs_doc",
        }


def test_job_leases_and_cancellation(db: SqlitePool, repo: KnowledgeRepo, owner_id: int) -> None:
    base = repo.create_base(owner_user_id=owner_id, name="Jobs")
    doc = repo.create_document(
        kb_id=base.id, filename="a.txt", byte_size=1, content_type="text/plain"
    )
    jobs = repo.jobs
    key = (base.id, doc.id, "index")
    job_id = jobs.enqueue_job(*key, doc.generation)
    first = jobs.claim_job(*key, "first", 60)
    assert first and first.job_id == job_id and first.attempts == 1
    assert jobs.enqueue_job(*key, doc.generation) == first.job_id
    assert jobs.claim_next("index", "second", 60) is None
    assert not jobs.renew_lease(job_id, "second", 120)
    assert not jobs.fail_job(job_id, "second", "stale")
    assert not jobs.complete_job(job_id, "second")
    assert jobs.renew_lease(job_id, "first", 120)
    assert jobs.reclaim_expired_jobs(first.lease_until) == 0
    with db.transaction() as conn:
        conn.execute("UPDATE knowledge_jobs SET lease_until = 1 WHERE job_id = ?", (job_id,))
    assert not jobs.renew_lease(job_id, "first", 120)
    assert jobs.reclaim_expired_jobs(1) == 1
    second = jobs.claim_next("index", "second", 60)
    assert second and second.job_id == job_id and second.attempts == 2
    assert not jobs.complete_job(job_id, "first")
    with jobs.publish_index(first, 1, 512, None) as current:
        assert not current
    assert jobs.fail_job(job_id, "second", "broken")
    assert repo.get_document(doc.id).error_message == "broken"
    graph_id = jobs.enqueue_job(base.id, doc.id, "graph", doc.generation)
    assert jobs.claim_next("graph", "builder", 10)
    assert jobs.complete_job(graph_id, "builder")
    assert not jobs.fail_job(graph_id, "builder", "too late")
    assert jobs.enqueue_job(*key, doc.generation)
    assert jobs.cancel_for_document(base.id, doc.id) == 1
    assert jobs.claim_next("index", "third", 60) is None
    assert jobs.enqueue_job(base.id, doc.id, "graph", doc.generation)
    assert jobs.claim_next("graph", "builder", 10)
    assert jobs.cancel_for_base(base.id) == 1
    assert jobs.reclaim_expired_jobs(first.lease_until + 1000) == 0


def test_reconcile_cancels_orphans_without_resetting_newer_documents(
    db: SqlitePool, repo: KnowledgeRepo, owner_id: int
) -> None:
    base = repo.create_base(owner_user_id=owner_id, name="Orphans")
    deleted, newer, folder = [
        repo.create_document(kb_id=base.id, filename=name, byte_size=1, content_type="text/plain")
        for name in ("deleted.txt", "newer.txt", "folder")
    ]
    for doc in (deleted, newer, folder):
        assert repo.jobs.claim_job(base.id, doc.id, "index", "lost", 0)
    with db.transaction() as conn:
        conn.execute("DELETE FROM knowledge_documents WHERE document_id = ?", (deleted.id,))
        conn.execute(
            "UPDATE knowledge_documents SET generation = 2 WHERE document_id = ?", (newer.id,)
        )
        conn.execute(
            "UPDATE knowledge_documents SET is_dir = 1 WHERE document_id = ?", (folder.id,)
        )
    assert repo.jobs.reclaim_expired_targets() == []
    assert repo.get_document(newer.id).status == "processing"
    with db.read_connect() as conn:
        rows = conn.execute("SELECT status, cancel_requested FROM knowledge_jobs").fetchall()
        assert [tuple(row) for row in rows] == [("cancelled", 1)] * 3


def test_resume_respects_live_peer_and_recovers_expired_and_legacy(
    db: SqlitePool, repo: KnowledgeRepo, owner_id: int
) -> None:
    base = repo.create_base(owner_user_id=owner_id, name="Jobs")
    live, dead, legacy = [
        repo.create_document(kb_id=base.id, filename=name, byte_size=1, content_type="text/plain")
        for name in ("live.txt", "dead.txt", "legacy.txt")
    ]
    assert repo.jobs.claim_job(base.id, live.id, "index", "peer", 90)
    assert repo.jobs.claim_job(base.id, dead.id, "index", "lost", 90)
    with db.transaction() as conn:
        conn.execute("UPDATE knowledge_jobs SET lease_until = 0 WHERE doc_id = ?", (dead.id,))
        conn.execute("DELETE FROM knowledge_jobs WHERE doc_id = ?", (legacy.id,))
        conn.execute(
            "UPDATE knowledge_documents SET status = 'processing' WHERE document_id = ?",
            (legacy.id,),
        )
    second = SqlitePool(db.path)
    try:
        peer = KnowledgeRepo(second)
        for _ in range(2):
            resumed = peer.resume_pending_documents()
            assert {row.id for row in resumed} == {dead.id, legacy.id}
            assert all(row.status == "pending" for row in resumed)
        assert peer.get_document(live.id).status == "processing"
        assert not peer.jobs.claim_job(base.id, live.id, "index", "new", 90)
        assert peer.jobs.claim_job(base.id, dead.id, "index", "new", 90).attempts == 2
        assert peer.jobs.claim_job(base.id, legacy.id, "index", "new", 90).attempts == 1
        assert peer.jobs.claim_next("index", "new", 90) is None
    finally:
        second.close()
