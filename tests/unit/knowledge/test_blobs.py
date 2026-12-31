"""Dual reads, pooled writes and bulk cleanup without a running PostgreSQL server."""

from __future__ import annotations

from contextlib import nullcontext
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest
from psycopg.errors import UndefinedTable

from octop.config import DatabaseConfig
from octop.infra.knowledge.blobs import KnowledgeBlobs
from octop.infra.knowledge.files import write_document


@pytest.fixture
def pg(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> tuple[KnowledgeBlobs, MagicMock]:
    monkeypatch.setenv("OCTOP_HOME", str(tmp_path))
    pool = MagicMock(dialect="postgresql")
    pool.connect.side_effect = lambda: nullcontext(SimpleNamespace(_conn=pool.raw))
    database = DatabaseConfig(driver="postgresql")
    services = SimpleNamespace(config=SimpleNamespace(database=database), db=pool)
    return KnowledgeBlobs.from_services(services), pool


@pytest.mark.parametrize(
    ("raw", "data"),
    [
        (b"\x00\xff", b"\x00\xff"),
        ({"encoding": "BASE64", "content": "AP8="}, b"\x00\xff"),
        ({"content": ["甲", "乙"]}, "甲\n乙".encode()),
        ({"content": "plain\r\n", "encoding": "utf-8"}, b"plain\r\n"),
        ('{"encoding":"base64","content":"AP8="}', b"\x00\xff"),
        ("plain", b"plain"),
        ("", b""),
    ],
)
def test_legacy_read_through(pg, raw, data) -> None:
    blobs, pool = pg
    pool.raw.execute.return_value.fetchall.return_value = [("kb/docs/doc.pdf", raw)]
    path = blobs.ensure_local("kb", "doc", "a.PDF", blob_key="")
    assert path.read_bytes() == data
    assert path.name == "doc.pdf"
    pool.connect.assert_called_once()
    pool.raw.execute.assert_called_once_with(
        "SELECT path, content FROM public.knowledge_files WHERE path = ANY(%s)",
        (["kb/docs/doc.pdf"],),
    )


@pytest.mark.parametrize("key", ["", "kb/blobs/doc"])
@pytest.mark.parametrize("missing_table", [False, True])
def test_remote_miss_preserves_local_original(pg, key: str, missing_table: bool) -> None:
    blobs, pool = pg
    path = write_document("kb", "doc", "old.md", b"only copy")

    def execute(sql, params):
        if "public.knowledge_files" in sql and missing_table:
            raise UndefinedTable()
        return SimpleNamespace(fetchone=lambda: None, fetchall=lambda: [])

    pool.raw.execute.side_effect = execute
    assert blobs.ensure_local("kb", "doc", "old.md", blob_key=key) == path
    assert blobs.read_bytes("kb", "doc", "old.md", blob_key=key) == b"only copy"
    assert blobs.exists("kb", "doc", "old.md", blob_key=key)
    assert path.read_bytes() == b"only copy"
    with pytest.raises(FileNotFoundError):
        blobs.ensure_local("kb", "absent", "gone.md", blob_key=key)


def test_bytea_read_and_batch_delete_each_borrow_once(pg) -> None:
    blobs, pool = pg
    pool.raw.execute.return_value.fetchone.return_value = (b"\xff",)
    assert blobs.read_bytes("kb", "one", "renamed.pdf", blob_key="kb/blobs/one") == b"\xff"
    pool.connect.assert_called_once()
    pool.raw.execute.assert_called_once_with(
        "SELECT content FROM public.knowledge_blobs WHERE kb_id = %s AND blob_key = %s",
        ("kb", "kb/blobs/one"),
    )
    pool.reset_mock()
    blobs.delete_many(
        "kb", [("one", "renamed.pdf", "kb/blobs/one"), ("two", "new.txt", "kb/docs/two.md")]
    )
    pool.connect.assert_called_once()
    deletes = [
        call.args for call in pool.raw.execute.call_args_list if call.args[0].startswith("DELETE")
    ]
    assert deletes == [
        (
            "DELETE FROM public.knowledge_blobs WHERE kb_id = %s AND blob_key = ANY(%s)",
            ("kb", ["kb/blobs/one", "kb/parsed/one.txt", "kb/blobs/two", "kb/parsed/two.txt"]),
        ),
        (
            "DELETE FROM public.knowledge_files WHERE path = ANY(%s)",
            (["kb/docs/one.pdf", "kb/docs/two.md"],),
        ),
    ]


def test_parsed_preview_cache_is_capped(tmp_path, monkeypatch) -> None:
    from octop.infra.knowledge.blobs import MAX_PARSED_PREVIEW_CHARS, KnowledgeBlobs

    monkeypatch.setenv("OCTOP_HOME", str(tmp_path))
    blobs = KnowledgeBlobs(None)
    blobs.write_parsed_text("kb", "huge", "x" * (MAX_PARSED_PREVIEW_CHARS + 5000))
    cached = blobs.read_parsed_text("kb", "huge")
    assert cached is not None
    assert len(cached) == MAX_PARSED_PREVIEW_CHARS
