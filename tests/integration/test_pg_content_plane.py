"""Skill-package files and knowledge vectors on a live PostgreSQL.

Uses ``OCTOP_TEST_DATABASE_URL``. Drops only ``public.knowledge_files``, ``public.knowledge_blobs``,
``public.knowledge_chunks``, and ``public.skill_package_files`` (plus the
legacy content schemas). Does not reset the rest of ``public``.
"""

from __future__ import annotations

import os
from pathlib import Path

import pytest

from octop.config import DatabaseConfig
from octop.infra.db.migrate import run_migrations
from octop.infra.db.pool import SqlitePool
from octop.infra.db.repos.skill_packages import SkillPackageRepo
from octop.infra.knowledge.blobs import KnowledgeBlobs
from octop.infra.knowledge.chunk import units
from octop.infra.knowledge.pg_index import PgVectorKnowledgeIndex
from octop.infra.knowledge.segments import group_metadata
from octop.infra.skills.skill_package_store import SkillPackageStore
from tests.support.postgresql import requires_postgresql


def _database() -> DatabaseConfig:
    from octop.config import _parse_database_url

    parsed = _parse_database_url(os.environ["OCTOP_TEST_DATABASE_URL"])
    return DatabaseConfig(
        driver="postgresql",
        host=str(parsed["host"]),
        port=int(parsed["port"]),
        database=str(parsed["database"]),
        user=str(parsed.get("user") or "postgres"),
        password=parsed.get("password"),
        url=str(parsed["url"]),
    )


def _reset_content_schemas(database: DatabaseConfig) -> None:
    import psycopg

    with psycopg.connect(database.postgresql_conninfo()) as conn:
        conn.execute("CREATE EXTENSION IF NOT EXISTS vector")
        conn.execute("DROP TABLE IF EXISTS public.knowledge_blobs")
        conn.execute("DROP TABLE IF EXISTS public.knowledge_chunks")
        conn.execute("DROP TABLE IF EXISTS public.knowledge_files")
        conn.execute("DROP TABLE IF EXISTS public.skill_package_files")
        conn.execute("DROP SCHEMA IF EXISTS octop_skill_packages CASCADE")
        conn.execute("DROP SCHEMA IF EXISTS octop_knowledge CASCADE")
        conn.commit()


@pytest.fixture
def database() -> DatabaseConfig:
    config = _database()
    _reset_content_schemas(config)
    from octop.infra.db.pool import PostgresPool

    pool = PostgresPool(config.postgresql_conninfo())
    try:
        run_migrations(pool)
    finally:
        pool.close()
    yield config
    _reset_content_schemas(config)


def _store(tmp_path: Path, database: DatabaseConfig) -> SkillPackageStore:
    pool = SqlitePool(tmp_path / "octop.db")
    run_migrations(pool)
    return SkillPackageStore(
        repo=SkillPackageRepo(pool),
        root=tmp_path / "skill-packages",
        database=database,
    )


@requires_postgresql
@pytest.mark.postgresql
def test_legacy_content_tables_move_into_public(database: DatabaseConfig) -> None:
    """Older octop_* schemas are renamed onto the public knowledge_* tables."""
    import psycopg

    from octop.infra.db.file_store import adopt_legacy_content_tables

    with psycopg.connect(database.postgresql_conninfo()) as conn:
        conn.execute("CREATE SCHEMA octop_knowledge")
        conn.execute(
            """
            CREATE TABLE octop_knowledge.chunks (
                kb_id TEXT NOT NULL,
                chunk_id TEXT NOT NULL,
                doc_id TEXT NOT NULL,
                ordinal INTEGER NOT NULL,
                text TEXT NOT NULL,
                embedding vector NOT NULL,
                meta_json JSONB NOT NULL DEFAULT '{}'::jsonb,
                PRIMARY KEY (kb_id, chunk_id)
            )
            """
        )
        conn.execute(
            """
            INSERT INTO octop_knowledge.chunks
                (kb_id, chunk_id, doc_id, ordinal, text, embedding)
            VALUES ('kb', 'c1', 'd1', 0, 'hello', '[1,0]'::vector)
            """
        )
        conn.commit()

    adopt_legacy_content_tables(database)

    with psycopg.connect(database.postgresql_conninfo()) as conn:
        row = conn.execute("SELECT text FROM public.knowledge_chunks").fetchone()
        assert row is not None
        assert row[0] == "hello"
        assert conn.execute("SELECT to_regclass('octop_knowledge.chunks')").fetchone()[0] is None
        assert (
            conn.execute("SELECT to_regclass('public.knowledge_chunks_pkey')").fetchone()[0]
            is not None
        )
        assert conn.execute("SELECT to_regclass('public.chunks_pkey')").fetchone()[0] is None


@requires_postgresql
@pytest.mark.postgresql
def test_legacy_files_primary_keys_do_not_collide(database: DatabaseConfig) -> None:
    """Two legacy ``files`` tables must not both keep the ``files_pkey`` index."""
    import psycopg

    from octop.infra.db.file_store import adopt_legacy_content_tables

    with psycopg.connect(database.postgresql_conninfo()) as conn:
        conn.execute("CREATE SCHEMA octop_knowledge")
        conn.execute("CREATE SCHEMA octop_skill_packages")
        for schema in ("octop_knowledge", "octop_skill_packages"):
            conn.execute(
                f"""
                CREATE TABLE {schema}.files (
                    path TEXT PRIMARY KEY,
                    content JSONB NOT NULL,
                    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                    modified_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
                )
                """
            )
            conn.execute(
                f"CREATE INDEX idx_files_path_prefix ON {schema}.files (path text_pattern_ops)"
            )
        conn.execute(
            "INSERT INTO octop_knowledge.files (path, content) VALUES ('/kb/a', '{}'::jsonb)"
        )
        conn.execute(
            "INSERT INTO octop_skill_packages.files (path, content) VALUES ('/pkg/b', '{}'::jsonb)"
        )
        # Matches the failed in-place rename: the table moved, the index name did not.
        conn.execute("ALTER TABLE octop_knowledge.files SET SCHEMA public")
        conn.execute("ALTER TABLE public.files RENAME TO knowledge_files")
        conn.commit()

    adopt_legacy_content_tables(database)

    with psycopg.connect(database.postgresql_conninfo()) as conn:
        knowledge = conn.execute("SELECT path FROM public.knowledge_files").fetchone()
        skill = conn.execute("SELECT path FROM public.skill_package_files").fetchone()
        assert knowledge is not None and knowledge[0] == "/kb/a"
        assert skill is not None and skill[0] == "/pkg/b"
        assert conn.execute("SELECT to_regclass('public.files_pkey')").fetchone()[0] is None
        assert (
            conn.execute("SELECT to_regclass('public.idx_files_path_prefix')").fetchone()[0] is None
        )
        assert (
            conn.execute("SELECT to_regclass('public.knowledge_files_pkey')").fetchone()[0]
            is not None
        )
        assert (
            conn.execute("SELECT to_regclass('public.skill_package_files_pkey')").fetchone()[0]
            is not None
        )
        assert (
            conn.execute("SELECT to_regclass('octop_skill_packages.files')").fetchone()[0] is None
        )
        assert (
            conn.execute(
                "SELECT 1 FROM pg_namespace WHERE nspname = 'octop_skill_packages'"
            ).fetchone()
            is None
        )


@requires_postgresql
@pytest.mark.postgresql
def test_skill_package_files_roundtrip_through_postgres(
    tmp_path: Path, database: DatabaseConfig
) -> None:
    origin = _store(tmp_path / "a", database)
    row = origin.create(name="Pkg", description="", created_by="7")
    origin.write_skill(
        row.id,
        "pdf",
        [
            ("SKILL.md", b"---\nname: PDF\n---\nRead PDFs.\n"),
            ("assets/blob.bin", b"\xff\xfe raw"),
            ("notes/", b""),
        ],
    )

    other = _store(tmp_path / "b", database)
    assert other.read_skill_file_bytes(row.id, "pdf", "assets/blob.bin") == b"\xff\xfe raw"
    names = {entry["path"] for entry in other.list_skill_tree(row.id, "pdf")}
    assert "skills/pdf/notes" in names
    assert any(
        entry["is_dir"]
        for entry in other.list_skill_tree(row.id, "pdf")
        if entry["path"].endswith("notes")
    )

    origin.delete_skill(row.id, "pdf")
    assert other.list_skill_summaries(row.id) == []


@requires_postgresql
@pytest.mark.postgresql
def test_pgvector_search_mixed_dimensions_and_multilingual_keywords(
    database: DatabaseConfig,
) -> None:
    import psycopg

    index = PgVectorKnowledgeIndex("kb", database)
    index.replace_doc_chunks(
        "doc",
        ["配置知识库分块大小", "wrong dimension", "configure AI", "email", "pgvector guide"],
        [[1, 0], [1, 0, 0], [0, 1], [0, 1], [0, 1]],
        metadata=[{"semantic_group": 0}, {"semantic_group": 0}, {}, {}, {}],
    )
    with psycopg.connect(database.postgresql_conninfo()) as conn:
        conn.execute(
            "INSERT INTO public.knowledge_chunks (kb_id, chunk_id, doc_id, ordinal, text, embedding) "
            "VALUES ('kb', 'doc:5', 'doc', 5, '大小', '[0,0]'::vector), "
            "('kb', 'doc:6', 'doc', 6, 'opposite', '[-1,0]'::vector)"
        )
    hits = index.search([1, 0], 10, doc_ids={"doc"})
    assert [hit.ordinal for hit in hits] == [0, 2, 3, 4, 6]
    assert hits[-1].score == -1.0
    assert hits[0].text == "配置知识库分块大小"
    matches = index.search_keyword("怎么配置知识库的分块大小", 2)
    assert [hit.ordinal for hit in matches] == [0, 5]
    assert matches[0].score > matches[1].score
    assert [hit.ordinal for hit in index.search_keyword("AI", 5)] == [2]
    mixed = index.search_keyword("how to configure pgvector 知识", 5, doc_ids={"doc"})
    assert {hit.ordinal for hit in mixed} == {0, 2, 4}


@requires_postgresql
@pytest.mark.postgresql
def test_knowledge_bytes_and_pgvector_search(
    tmp_path: Path, database: DatabaseConfig, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("OCTOP_HOME", str(tmp_path))
    blobs = KnowledgeBlobs(database)
    blobs.write("kb1", "doc1", "notes.md", b"# Honey\n")
    reloaded = KnowledgeBlobs(database)
    assert reloaded.read_bytes("kb1", "doc1", "notes.md") == b"# Honey\n"
    local = tmp_path / "knowledge" / "kb1" / "blobs" / "doc1"
    local.unlink()
    restored = reloaded.ensure_local("kb1", "doc1", "notes.md")
    assert restored.read_bytes() == b"# Honey\n"

    index = PgVectorKnowledgeIndex("kb1", database)
    index.replace_doc_chunks(
        "doc1",
        ["honey bees", "unrelated tax policy"],
        [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0]],
        metadata=[{"source": "a"}, {"source": "b"}],
    )
    hits = index.search([0.9, 0.1, 0.0], k=1)
    assert len(hits) == 1
    assert hits[0].text == "honey bees"
    assert hits[0].metadata == {"source": "a"}
    assert hits[0].score > 0.9

    index.replace_doc_chunks("doc2", ["stale honey"], [[1.0, 0.0, 0.0]])
    filtered = index.search([1.0, 0.0, 0.0], k=1, doc_ids={"doc1"})
    assert [hit.text for hit in filtered] == ["honey bees"]
    assert index.search([1.0, 0.0, 0.0], k=1, doc_ids=set()) == []
    content = "intro\n\nhoney bees\n\ntax"
    parts = units(content, size=800, overlap=120)
    vectors = [[0.9, 0.1, 0.0], [1.0, 0.0, 0.0], [0.0, 1.0, 0.0]]
    meta = group_metadata(content, parts, vectors, "model")
    index.replace_doc_chunks("doc2", [p.text for p in parts], vectors, metadata=meta)
    assert index.graph_passages("doc2").chunks == [(0, "intro\n\nhoney bees"), (2, "tax")]
    assert index.graph_passage_counts() == {"doc2": 2}
    assert PgVectorKnowledgeIndex("kb2", database).graph_passage_counts() == {}
    hits = index.search([1.0, 0.0, 0.0], k=2, doc_ids={"doc2"})
    assert [(h.ordinal, h.text) for h in hits] == [(1, "intro\n\nhoney bees"), (2, "tax")]
    index.delete_doc("doc2")

    with pytest.raises(ValueError, match="finite"):
        index.replace_doc_chunks("doc1", ["bad"], [[float("nan"), 0.0, 0.0]])
    assert index.list_doc_chunks("doc1") == [(0, "honey bees"), (1, "unrelated tax policy")]

    index.delete_doc("doc1")
    assert index.search([1.0, 0.0, 0.0], k=3) == []
    reloaded.delete("kb1", "doc1", "notes.md")
    assert reloaded.exists("kb1", "doc1", "notes.md") is False


@requires_postgresql
@pytest.mark.postgresql
def test_postgres_batch_has_original_excerpts_and_download_counts(
    tmp_path: Path, database: DatabaseConfig, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Live PostgreSQL verification of batch has_original, excerpts, legacy adoption, and downloads."""
    from contextlib import contextmanager
    from types import SimpleNamespace

    import psycopg

    from octop.infra.db import file_store
    from octop.infra.db.pool import PostgresPool
    from octop.infra.knowledge import plane as plane_module

    monkeypatch.setenv("OCTOP_HOME", str(tmp_path))

    pool = PostgresPool(database.postgresql_conninfo())
    try:
        borrows = 0

        class _CountingPool:
            dialect = "postgresql"

            @contextmanager
            def connect(self):
                nonlocal borrows
                borrows += 1
                with pool.connect() as conn:
                    yield conn

        counting_pool = _CountingPool()
        doc_upper = SimpleNamespace(
            id="doc-upper", kb_id="kb-pg", filename="REPORT.PDF", is_dir=False
        )
        doc_lower = SimpleNamespace(
            id="doc-lower", kb_id="kb-pg", filename="notes.md", is_dir=False
        )
        doc_missing = SimpleNamespace(
            id="doc-miss", kb_id="kb-pg", filename="gone.txt", is_dir=False
        )
        doc_dir = SimpleNamespace(id="dir-1", kb_id="kb-pg", filename="folder", is_dir=True)

        # 1. Missing public.knowledge_files table on a fresh DB -> all False.
        fresh_blobs = KnowledgeBlobs(database, pool=counting_pool)  # type: ignore[arg-type]
        assert fresh_blobs.exists_many([doc_upper, doc_missing, doc_dir]) == {
            "doc-upper": False,
            "doc-miss": False,
            "dir-1": False,
        }

        # 2. New BYTEA writes (mixed-case suffix) -> batch path-only check (1 borrow/page, 0 downloads).
        writer = KnowledgeBlobs(database)
        writer.write("kb-pg", "doc-upper", "REPORT.PDF", b"%PDF-upper")
        writer.write("kb-pg", "doc-lower", "notes.md", b"# Lower")

        doc_upper.blob_key = "kb-pg/blobs/doc-upper"
        doc_lower.blob_key = "kb-pg/blobs/doc-lower"
        reader = KnowledgeBlobs(database, pool=counting_pool)  # type: ignore[arg-type]
        monkeypatch.setattr(
            file_store,
            "open_postgres_files",
            lambda *_a, **_k: (_ for _ in ()).throw(
                AssertionError("batch exists_many must not initialize PostgresBackend")
            ),
        )
        borrows = 0
        got = reader.exists_many([doc_upper, doc_lower, doc_missing, doc_dir])
        assert got == {
            "doc-upper": True,
            "doc-lower": True,
            "doc-miss": False,
            "dir-1": False,
        }
        assert borrows == 1
        # Second page borrows one more connection; folder-only borrows zero.
        assert reader.exists_many([doc_upper]) == {"doc-upper": True}
        assert borrows == 2
        assert reader.exists_many([doc_dir]) == {"dir-1": False}
        assert borrows == 2

        # Original download still works via normal read path.
        monkeypatch.undo()
        monkeypatch.setenv("OCTOP_HOME", str(tmp_path))
        downloader = KnowledgeBlobs(database)
        assert downloader.read_bytes("kb-pg", "doc-upper", "REPORT.PDF") == b"%PDF-upper"

        # 3. Read through an unmigrated legacy table, without adopting on the request path.
        doc_upper.blob_key = ""
        (tmp_path / "knowledge" / "kb-pg" / "blobs" / "doc-upper").unlink()
        with psycopg.connect(database.postgresql_conninfo()) as conn:
            conn.execute("DROP TABLE IF EXISTS public.knowledge_files")
            conn.execute("CREATE SCHEMA octop_knowledge")
            conn.execute(
                """
                CREATE TABLE octop_knowledge.files (
                    path TEXT PRIMARY KEY,
                    content JSONB NOT NULL,
                    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                    modified_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
                )
                """
            )
            conn.execute(
                "INSERT INTO octop_knowledge.files (path, content) "
                "VALUES ('kb-pg/docs/doc-upper.pdf', '{}'::jsonb)"
            )
            conn.commit()
        legacy_reader = KnowledgeBlobs(database, pool=counting_pool)  # type: ignore[arg-type]
        assert legacy_reader.exists_many([doc_upper, doc_missing]) == {
            "doc-upper": True,
            "doc-miss": False,
        }

        # 4. Read-only PG excerpts scope to kb_id and fall back once for legacy chunk_id.
        idx_a = PgVectorKnowledgeIndex("kb-a", database)
        idx_b = PgVectorKnowledgeIndex("kb-b", database)
        idx_a.replace_doc_chunks("d1", ["kb-a primary"], [[1.0, 0.0]])
        idx_b.replace_doc_chunks("d1", ["kb-b primary"], [[1.0, 0.0]])
        with psycopg.connect(database.postgresql_conninfo()) as conn:
            conn.execute(
                """
                INSERT INTO public.knowledge_chunks (kb_id, chunk_id, doc_id, ordinal, text, embedding)
                VALUES ('kb-a', 'legacy-chunk-0', 'd2', 0, 'kb-a legacy', '[1,0]'::vector)
                """
            )
            conn.commit()
        services = SimpleNamespace(config=SimpleNamespace(database=database), db=pool)
        assert plane_module.read_first_chunk_texts(services, "kb-a", ["d1", "d2"]) == {
            "d1": "kb-a primary",
            "d2": "kb-a legacy",
        }
        assert plane_module.read_first_chunk_texts(services, "kb-b", ["d1", "d2"]) == {
            "d1": "kb-b primary",
        }
    finally:
        pool.close()
