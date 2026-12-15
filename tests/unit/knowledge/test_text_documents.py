"""KnowledgeService text create / update helpers."""

from __future__ import annotations

import os
import stat
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from unittest.mock import MagicMock

import pytest

from octop.infra.db.migrate import run_migrations
from octop.infra.db.pool import SqlitePool
from octop.infra.db.repos.knowledge import KnowledgeRepo
from octop.infra.db.repos.users import UserRepo
from octop.infra.knowledge.files import document_path, documents_dir
from octop.infra.knowledge.service import KnowledgeService
from octop.infra.utils.paths import PathLayout


@pytest.fixture
def services(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> SimpleNamespace:
    monkeypatch.setenv("OCTOP_HOME", str(tmp_path / ".octop"))
    paths = PathLayout.from_env()
    paths.ensure_root()
    db = SqlitePool(paths.db)
    run_migrations(db)
    owner_id = UserRepo(db).create(username="owner", password_hash="h", role="user")
    settings = MagicMock()
    settings.get.side_effect = lambda key, default=None: {
        "knowledge_feature_enabled": "1",
        "knowledge_embedding_backend": "onnx",
        "knowledge_embedding_model": "tiny",
    }.get(key, default)
    return SimpleNamespace(
        knowledge_repo=KnowledgeRepo(db),
        settings_repo=settings,
        provider_repo=None,
        owner_id=owner_id,
    )


def test_create_and_update_text_document(
    services: SimpleNamespace, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(
        "octop.infra.knowledge.service.assert_knowledge_usable",
        lambda *_a, **_k: None,
    )
    svc = KnowledgeService(services)
    base = svc.create_base(owner_user_id=services.owner_id, name="Docs")
    created = svc.create_text_document(
        base.id,
        actor_user_id=services.owner_id,
        name="notes",
        format="md",
        content="# Hello\n",
    )
    assert created.filename == "notes.md"
    assert created.content_type == "text/markdown"
    assert created.status == "pending"
    path = document_path(base.id, created.id, created.filename)
    assert path.read_text(encoding="utf-8") == "# Hello\n"

    updated = svc.update_text_document(
        base.id,
        created.id,
        actor_user_id=services.owner_id,
        content="# Updated\n",
    )
    assert updated.status == "pending"
    assert path.read_text(encoding="utf-8") == "# Updated\n"
    raw = svc.read_text_document(base.id, created.id, actor_user_id=services.owner_id)
    assert raw["text"] == "# Updated\n"


class _PartialWriter:
    """File wrapper that flushes a short prefix and then fails like a full disk."""

    def __init__(self, inner: Any) -> None:
        self._inner = inner

    def __enter__(self) -> _PartialWriter:
        return self

    def __exit__(self, *_exc: object) -> None:
        self._inner.close()

    def write(self, data: bytes) -> int:
        self._inner.write(bytes(data)[:3])
        self._inner.flush()
        raise OSError(28, "No space left on device")

    def __getattr__(self, name: str) -> Any:
        return getattr(self._inner, name)


def _fail_writes_in(monkeypatch: pytest.MonkeyPatch, directory: Path) -> None:
    real_open = Path.open

    def failing_open(self: Path, mode: str = "r", *args: Any, **kwargs: Any) -> Any:
        handle = real_open(self, mode, *args, **kwargs)
        if self.parent == directory and "b" in mode and ("w" in mode or "x" in mode):
            return _PartialWriter(handle)
        return handle

    monkeypatch.setattr(Path, "open", failing_open)


def test_failed_text_document_save_keeps_original(
    services: SimpleNamespace, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(
        "octop.infra.knowledge.service.assert_knowledge_usable",
        lambda *_a, **_k: None,
    )
    svc = KnowledgeService(services)
    base = svc.create_base(owner_user_id=services.owner_id, name="Docs")
    created = svc.create_text_document(
        base.id, actor_user_id=services.owner_id, name="notes", format="md", content="原始内容"
    )
    path = document_path(base.id, created.id, created.filename)
    original = path.read_bytes()

    with monkeypatch.context() as patch:
        _fail_writes_in(patch, path.parent)
        with pytest.raises(OSError, match="No space left"):
            svc.update_text_document(
                base.id, created.id, actor_user_id=services.owner_id, content="new content"
            )
        with pytest.raises(OSError, match="No space left"):
            svc.upload_document(
                base.id,
                actor_user_id=services.owner_id,
                filename="fresh.md",
                content_type="text/markdown",
                content=b"fresh upload",
            )

    assert path.read_bytes() == original
    assert list(documents_dir(base.id).iterdir()) == [path]
    row = services.knowledge_repo.get_document(created.id)
    assert row.byte_size == len(original)
    assert [doc.id for doc in services.knowledge_repo.list_documents(base.id)] == [created.id]


@pytest.mark.skipif(os.name != "posix", reason="POSIX file modes")
def test_text_document_save_preserves_file_mode(
    services: SimpleNamespace, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(
        "octop.infra.knowledge.service.assert_knowledge_usable",
        lambda *_a, **_k: None,
    )
    svc = KnowledgeService(services)
    base = svc.create_base(owner_user_id=services.owner_id, name="Docs")
    created = svc.create_text_document(
        base.id, actor_user_id=services.owner_id, name="notes", format="md", content="old"
    )
    path = document_path(base.id, created.id, created.filename)
    path.chmod(0o640)

    svc.update_text_document(base.id, created.id, actor_user_id=services.owner_id, content="new")

    assert path.read_text(encoding="utf-8") == "new"
    assert stat.S_IMODE(path.stat().st_mode) == 0o640
    assert list(documents_dir(base.id).iterdir()) == [path]


def test_read_text_document_decodes_gb18030_and_utf8_bom(
    services: SimpleNamespace, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(
        "octop.infra.knowledge.service.assert_knowledge_usable",
        lambda *_a, **_k: None,
    )
    svc = KnowledgeService(services)
    base = svc.create_base(owner_user_id=services.owner_id, name="Docs")
    text = "# 标题\r\n内容𠀀\r\n"
    gbk = svc.upload_document(
        base.id,
        actor_user_id=services.owner_id,
        filename="gbk.md",
        content_type="text/markdown",
        content=text.encode("gb18030"),
    )
    bom = svc.upload_document(
        base.id,
        actor_user_id=services.owner_id,
        filename="bom.txt",
        content_type="text/plain",
        content=b"\xef\xbb\xbf" + text.encode("utf-8"),
    )
    bad = svc.upload_document(
        base.id,
        actor_user_id=services.owner_id,
        filename="bad.txt",
        content_type="text/plain",
        content=b"ok\xff",
    )

    assert svc.read_text_document(base.id, gbk.id, actor_user_id=services.owner_id)["text"] == text
    assert svc.read_text_document(base.id, bom.id, actor_user_id=services.owner_id)["text"] == text
    with pytest.raises(ValueError, match="not valid UTF-8"):
        svc.read_text_document(base.id, bad.id, actor_user_id=services.owner_id)

    svc.update_text_document(base.id, gbk.id, actor_user_id=services.owner_id, content=text)
    path = document_path(base.id, gbk.id, gbk.filename)
    assert path.read_bytes() == text.encode("utf-8")


def test_upload_spreadsheet_documents(
    services: SimpleNamespace, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(
        "octop.infra.knowledge.service.assert_knowledge_usable",
        lambda *_a, **_k: None,
    )
    svc = KnowledgeService(services)
    base = svc.create_base(owner_user_id=services.owner_id, name="Sheets")
    xlsx = svc.upload_document(
        base.id,
        actor_user_id=services.owner_id,
        filename="sales.xlsx",
        content_type="application/octet-stream",
        content=b"fake-xlsx",
    )
    csv_doc = svc.upload_document(
        base.id,
        actor_user_id=services.owner_id,
        filename="sales.csv",
        content_type="application/vnd.ms-excel",
        content=b"a,b\n1,2\n",
    )
    xls = svc.upload_document(
        base.id,
        actor_user_id=services.owner_id,
        filename="legacy.xls",
        content_type="application/vnd.ms-excel",
        content=b"fake-xls",
    )
    html = svc.upload_document(
        base.id,
        actor_user_id=services.owner_id,
        filename="page.html",
        content_type="text/html",
        content=b"<p>hi</p>",
    )
    json_doc = svc.upload_document(
        base.id,
        actor_user_id=services.owner_id,
        filename="data.json",
        content_type="application/json",
        content=b"{}",
    )
    xlsm = svc.upload_document(
        base.id,
        actor_user_id=services.owner_id,
        filename="macro.xlsm",
        content_type="application/octet-stream",
        content=b"fake-xlsm",
    )
    assert xlsx.content_type == (
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    )
    assert csv_doc.content_type == "text/csv"
    assert xls.content_type == "application/vnd.ms-excel"
    assert html.content_type == "text/html"
    assert json_doc.content_type == "application/json"
    assert xlsm.content_type == "application/vnd.ms-excel.sheet.macroEnabled.12"


def test_image_upload_requires_ocr(
    services: SimpleNamespace, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(
        "octop.infra.knowledge.service.assert_knowledge_usable",
        lambda *_a, **_k: None,
    )
    svc = KnowledgeService(services)
    base = svc.create_base(owner_user_id=services.owner_id, name="Images")

    with pytest.raises(ValueError, match="OCR must be enabled"):
        svc.upload_document(
            base.id,
            actor_user_id=services.owner_id,
            filename="scan.png",
            content_type="image/png",
            content=b"image",
        )

    services.settings_repo.get.side_effect = lambda key, default=None: {
        "knowledge_feature_enabled": "1",
        "knowledge_embedding_backend": "onnx",
        "knowledge_embedding_model": "tiny",
        "knowledge_ocr_enabled": "true",
    }.get(key, default)
    created = svc.upload_document(
        base.id,
        actor_user_id=services.owner_id,
        filename="scan.png",
        content_type="application/octet-stream",
        content=b"image",
    )
    assert created.content_type == "image/png"
