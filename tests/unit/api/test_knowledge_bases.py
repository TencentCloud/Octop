"""Unit tests for the knowledge-base HTTP adapter."""

from __future__ import annotations

import asyncio
import threading
from dataclasses import dataclass
from pathlib import Path
from types import SimpleNamespace

import pytest
from starlette.datastructures import Headers, UploadFile
from starlette.requests import Request

from octop.infra.errors import ErrorCode, OctopError


def _request() -> Request:
    return Request(
        {"type": "http", "method": "POST", "path": "/api/knowledge-bases", "headers": []}
    )


def _services(**extra: object) -> SimpleNamespace:
    return SimpleNamespace(
        settings_repo=SimpleNamespace(get=lambda _key: None, set=lambda *_: None),
        provider_repo=SimpleNamespace(list_all=lambda: []),
        **extra,
    )


@dataclass
class _Base:
    id: str = "kb-1"
    pk: int = 1
    owner_user_id: int = 1
    name: str = "Docs"
    description: str = ""
    default_open: bool = False
    shared: bool = False
    icon_name: str = ""
    icon_url: str = ""
    embedding_model: str = "model"
    embedding_dim: int = 0
    doc_count: int = 0
    max_documents: int = 100
    created_at: int = 1
    updated_at: int = 1


@dataclass
class _Document:
    id: str = "doc-1"
    pk: int = 1
    kb_id: str = "kb-1"
    path: str = "readme.md"
    filename: str = "readme.md"
    is_dir: bool = False
    content_type: str = "text/markdown"
    byte_size: int = 2
    content_hash: str = ""
    status: str = "pending"
    error_message: str = ""
    chunk_count: int = 0
    blob_key: str = ""
    created_at: int = 1
    updated_at: int = 1


@pytest.mark.asyncio
async def test_enabling_without_model_maps_prerequisite_error(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from octop.api.routers import knowledge_bases

    async def ready(**_kwargs: object) -> str:
        return "ready"

    monkeypatch.setattr(knowledge_bases, "ensure_local_embedding_deps_async", ready)

    server = SimpleNamespace(services=_services())

    def fail(*_args: object, **_kwargs: object) -> None:
        raise ValueError("enabling knowledge bases requires an embedding model")

    monkeypatch.setattr(knowledge_bases, "set_feature_enabled", fail)

    with pytest.raises(OctopError) as raised:
        await knowledge_bases.put_feature(
            knowledge_bases.FeatureBody(enabled=True),
            request=_request(),
            server=server,
            _admin=object(),
        )

    assert raised.value.code == ErrorCode.KNOWLEDGE_PREREQUISITES_FAILED


@pytest.mark.asyncio
async def test_enabling_reindexes_documents_when_model_changes(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from octop.api.routers import knowledge_bases

    async def ready(**_kwargs: object) -> str:
        return "ready"

    monkeypatch.setattr(knowledge_bases, "ensure_local_embedding_deps_async", ready)
    settings = {
        "knowledge_bases_enabled": "true",
        "knowledge_embedding_model": "old-model",
        "knowledge_embedding_backend": "onnx",
        "knowledge_embedding_provider_id": "",
    }
    calls: list[tuple[object, str]] = []
    server = SimpleNamespace(
        services=SimpleNamespace(
            settings_repo=SimpleNamespace(get=settings.get, set=settings.__setitem__),
            provider_repo=SimpleNamespace(list_all=lambda: []),
        )
    )

    def set_feature(
        _get: object,
        settings_set: object,
        *,
        enabled: bool,
        model: str | None,
        backend: str | None = None,
        provider_id: str | None = None,
        provider_repo: object = None,
    ) -> None:
        assert enabled is True
        assert model == "new-model"
        settings_set("knowledge_embedding_model", model)

    monkeypatch.setattr(knowledge_bases, "set_feature_enabled", set_feature)
    monkeypatch.setattr(
        knowledge_bases,
        "reindex_all_documents",
        lambda services, model: calls.append((services, model)),
    )
    monkeypatch.setattr(
        knowledge_bases,
        "get_capability",
        lambda get, _provider_repo=None: {
            "feature_enabled": get("knowledge_bases_enabled") == "true",
            "selected_model": get("knowledge_embedding_model"),
            "backend": get("knowledge_embedding_backend") or "onnx",
            "provider_id": get("knowledge_embedding_provider_id") or "",
        },
    )

    await knowledge_bases.put_feature(
        knowledge_bases.FeatureBody(enabled=True, model="new-model"),
        request=_request(),
        server=server,
        _admin=object(),
    )

    assert calls == [(server.services, "new-model")]


@pytest.mark.asyncio
async def test_ocr_only_update_preserves_remote_embeddings_and_plain_documents(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    from octop.api.routers import knowledge_bases
    from octop.infra.db.migrate import run_migrations
    from octop.infra.db.pool import SqlitePool
    from octop.infra.db.repos.knowledge import KnowledgeRepo
    from octop.infra.db.repos.users import UserRepo
    from octop.infra.knowledge import jobs
    from octop.infra.knowledge.files import EXT_TO_CONTENT_TYPE

    settings = {
        "knowledge_bases_enabled": "true",
        "knowledge_embedding_backend": "remote",
        "knowledge_embedding_provider_id": "7",
        "knowledge_embedding_model": "text-embedding-3-small",
        "knowledge_ocr_enabled": "true",
    }
    provider = SimpleNamespace(
        id=7,
        enabled=True,
        name="remote",
        base_url="https://example.test",
        api_key="key",
        extra_json="{}",
        get_models=lambda: [{"id": "text-embedding-3-small", "task": "embedding"}],
    )
    db = SqlitePool(tmp_path / "octop.db")
    run_migrations(db)
    repo = KnowledgeRepo(db)
    owner = UserRepo(db).create(username="owner", role="user")
    kb = repo.create_base(
        owner_user_id=owner,
        name="Docs",
        embedding_dim=384,
        embedding_model="text-embedding-3-small",
    )
    services = SimpleNamespace(
        knowledge_repo=repo,
        settings_repo=SimpleNamespace(get=settings.get, set=settings.__setitem__),
        provider_repo={7: provider},
    )
    eligible = {"scan.PDF", "p.png", "j.jpg", "photo.jpeg", "x.webp"}
    documents = [
        repo.create_document(
            kb_id=kb.id,
            filename=name,
            byte_size=1,
            status="ready",
            content_type=EXT_TO_CONTENT_TYPE[Path(name).suffix.lower()],
        )
        for name in eligible | {"a.md", "b.txt", "c.csv", "d.docx"}
    ]
    for suffix, new_name in ((".png", "receipt"), (".pdf", "invoice")):
        original = repo.create_document(
            kb_id=kb.id,
            filename=new_name + suffix,
            byte_size=1,
            status="ready",
            content_type=EXT_TO_CONTENT_TYPE[suffix],
        )
        documents.append(repo.rename_document(kb.id, original.id, new_name))
        eligible.add(new_name)
    queued = []
    monkeypatch.setattr(
        jobs, "enqueue_index_document", lambda _, kb_id, doc_id: queued.append(doc_id)
    )
    monkeypatch.setattr(
        knowledge_bases,
        "ensure_local_embedding_deps_async",
        lambda **_: pytest.fail("unexpected ONNX install"),
    )
    monkeypatch.setattr(
        knowledge_bases, "_enable_onnx_service", lambda *_: pytest.fail("ONNX started")
    )
    result = await knowledge_bases.put_feature(
        knowledge_bases.FeatureBody(enabled=True, ocr_enabled=False),
        request=_request(),
        server=SimpleNamespace(services=services),
        _admin=object(),
    )
    assert result["backend"] == "remote" and result["provider_id"] == "7"
    assert result["selected_model"] == "text-embedding-3-small"
    assert result["ocr"]["enabled"] is False
    assert repo.get_base(kb.id).embedding_dim == 384
    assert sorted(queued) == sorted(d.id for d in documents if d.filename in eligible)
    for doc in documents:
        current = repo.get_document(doc.id)
        if doc.filename in eligible:
            assert (current.generation, current.status) == (2, "pending")
        else:
            assert current == doc
    db.close()


@pytest.mark.asyncio
async def test_create_base_maps_disabled_feature_error(monkeypatch: pytest.MonkeyPatch) -> None:
    from octop.api.routers import knowledge_bases

    server = SimpleNamespace(services=_services())
    user = SimpleNamespace(id=1, is_admin=False)

    def fail(*_args: object, **_kwargs: object) -> None:
        raise RuntimeError("knowledge feature is disabled")

    monkeypatch.setattr(knowledge_bases, "assert_knowledge_usable", fail)

    with pytest.raises(OctopError) as raised:
        await knowledge_bases.create_base(
            knowledge_bases.CreateBaseBody(name="Docs"),
            request=_request(),
            server=server,
            user=user,
        )

    assert raised.value.code == ErrorCode.KNOWLEDGE_FEATURE_DISABLED


@pytest.mark.asyncio
async def test_create_base_uses_selected_model_when_usable(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from octop.api.routers import knowledge_bases

    created: dict[str, object] = {}
    service = SimpleNamespace(
        create_base=lambda **kwargs: created.update(kwargs) or _Base(),
    )
    server = SimpleNamespace(services=_services())
    user = SimpleNamespace(id=1, is_admin=False)
    monkeypatch.setattr(knowledge_bases, "assert_knowledge_usable", lambda *_a, **_k: None)
    monkeypatch.setattr(knowledge_bases, "_knowledge_service", lambda _server: service)

    response = await knowledge_bases.create_base(
        knowledge_bases.CreateBaseBody(name="Docs"),
        request=_request(),
        server=server,
        user=user,
    )

    assert response["id"] == "kb-1"
    assert created == {
        "owner_user_id": 1,
        "name": "Docs",
        "description": "",
        "default_open": False,
        "shared": False,
        "icon_name": "",
        "icon_url": "",
        "max_documents": 100,
    }


@pytest.mark.asyncio
async def test_upload_enqueues_document_indexing(monkeypatch: pytest.MonkeyPatch) -> None:
    from octop.api.routers import knowledge_bases

    calls: list[tuple[object, str, str]] = []
    loop = asyncio.get_running_loop()
    loop_thread = threading.get_ident()

    def store(*_args, **kwargs):
        assert threading.get_ident() != loop_thread
        assert kwargs["content"] == b"# hi"
        return _Document()

    def enqueue(services, kb_id, doc_id):
        assert asyncio.get_running_loop() is loop
        calls.append((services, kb_id, doc_id))

    service = SimpleNamespace(upload_document=store)
    server = SimpleNamespace(services=_services())
    user = SimpleNamespace(id=1, is_admin=False)
    upload = UploadFile(
        file=__import__("io").BytesIO(b"# hi"),
        filename="readme.md",
        headers=Headers({"content-type": "text/markdown"}),
    )
    monkeypatch.setattr(knowledge_bases, "_knowledge_service", lambda _server: service)
    monkeypatch.setattr(knowledge_bases, "assert_knowledge_usable", lambda *_a, **_k: None)
    monkeypatch.setattr(knowledge_bases, "enqueue_index_document", enqueue)

    response = await knowledge_bases.upload_document(
        "kb-1", request=_request(), upload=upload, server=server, user=user
    )

    assert response["id"] == "doc-1"
    assert response["has_original"] is True
    assert calls == [(server.services, "kb-1", "doc-1")]


def test_base_payload_includes_owner_display_fields() -> None:
    from octop.api.routers import knowledge_bases

    server = SimpleNamespace(
        services=SimpleNamespace(
            user_repo=SimpleNamespace(get_names_many=lambda _ids: {7: ("Test", None)})
        )
    )
    base = _Base(owner_user_id=7)

    payload = knowledge_bases._base_payload(server, base)

    assert payload["owner_user_id"] == 7
    assert payload["owner_username"] == "Test"
    assert payload["owner_display_name"] == "Test"
    assert payload["config"] == {}
    assert payload["effective_config"]["index"]["pdf_parse_mode"] == "auto_per_page"


@pytest.mark.asyncio
@pytest.mark.parametrize("count", [4, 20])
async def test_catalog_batches_metadata_off_loop_without_avatar_bytes(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, count: int
) -> None:
    from octop.api.routers import knowledge_bases
    from octop.config import OctopConfig
    from octop.infra.db.migrate import run_migrations
    from octop.infra.db.pool import SqlitePool
    from octop.infra.db.services import build_shared_services
    from octop.infra.users.groups import RESOURCE_KNOWLEDGE_BASE
    from octop.infra.utils.paths import PathLayout

    monkeypatch.setenv("OCTOP_HOME", str(tmp_path))
    db = SqlitePool(tmp_path / "octop.db")
    run_migrations(db)
    services = build_shared_services(db=db, paths=PathLayout(tmp_path), config=OctopConfig())
    server = SimpleNamespace(services=services)
    owners = [services.user_repo.create(username=name, role="user") for name in ("ada", "bob")]
    services.user_repo.set_display_name(owners[1], "Robert")
    user = SimpleNamespace(id=owners[0], is_admin=True)
    services.settings_repo.set("knowledge_retrieval_k", "7")
    bases = [
        services.knowledge_repo.create_base(
            owner_user_id=owners[i % 2],
            name=f"KB {i:02}",
            shared=i != 0,
            icon_url="https://example.org/icon.png",
            config_json='{"query":{"retrieval_k":2}}' if i == 0 else "{}",
        )
        for i in range(count)
    ]
    group = services.repos.user_group_repo.create(name="Team", description=None)
    services.repos.resource_group_grant_repo.replace(
        RESOURCE_KNOWLEDGE_BASE, bases[1].id, [group.user_group_id]
    )
    icons = [knowledge_bases._kb_avatar_api_path(base.id) for base in bases[:3]]
    for base, url in zip(bases[:3], icons, strict=True):
        services.knowledge_repo.update_base(base.id, icon_url=url + "?v=old")
    for base in bases[:2]:
        services.profile_avatar_repo.put(RESOURCE_KNOWLEDGE_BASE, base.id, b"image", "image/png")

    loop_thread = threading.get_ident()
    trace: list[tuple[int, str]] = []
    with db.connect() as conn, db.read_connect() as reader:
        conn.set_trace_callback(lambda sql: trace.append((threading.get_ident(), sql)))
        reader.set_trace_callback(lambda sql: trace.append((threading.get_ident(), sql)))
    try:
        payloads = await knowledge_bases.list_bases(server, user)
    finally:
        with db.connect() as conn, db.read_connect() as reader:
            conn.set_trace_callback(None)
            reader.set_trace_callback(None)
    assert all(thread_id != loop_thread for thread_id, _ in trace)
    queries = [sql for _, sql in trace]
    assert len(queries) == 8  # catalog + owners + grants + avatar versions + 4 settings
    assert len([q for q in queries if "FROM settings" in q]) == 4
    assert len([q for q in queries if "FROM users" in q]) == 1
    assert len([q for q in queries if "FROM resource_group_grant" in q]) == 1
    avatars = [q for q in queries if "FROM profile_avatars" in q]
    assert len(avatars) == 1
    assert "SELECT owner_id, updated_at FROM profile_avatars" in avatars[0]
    assert [p["id"] for p in payloads] == [base.id for base in bases]
    assert [p["visibility"] for p in payloads[:3]] == ["owner", "groups", "all"]
    assert payloads[1]["group_ids"] == [group.user_group_id]
    assert [p["owner_display_name"] for p in payloads[:2]] == ["ada", "Robert"]
    assert [p["effective_config"]["query"]["retrieval_k"] for p in payloads[:2]] == [2, 7]
    assert payloads[0]["icon_url"] == services.avatars(RESOURCE_KNOWLEDGE_BASE).url(
        bases[0].id, icons[0]
    )
    assert payloads[2]["icon_url"] == icons[2]
    assert payloads[3]["icon_url"] == "https://example.org/icon.png"
    services.settings_repo.set("knowledge_retrieval_k", "9")
    refreshed = await knowledge_bases.list_bases(server, user)
    assert refreshed[1]["effective_config"]["query"]["retrieval_k"] == 9
    db.close()


@pytest.mark.asyncio
async def test_option_queries_and_onnx_probe_run_off_event_loop(monkeypatch) -> None:
    from octop.api.routers import knowledge_bases

    loop_thread = threading.get_ident()
    server = SimpleNamespace(services=_services())

    def probe(**kwargs):
        assert threading.get_ident() != loop_thread
        return []

    server.services.provider_repo.list_all = probe
    monkeypatch.setattr(knowledge_bases, "_onnx_options_for_knowledge", probe)
    for route in (
        knowledge_bases.embedding_options,
        knowledge_bases.ocr_options,
        knowledge_bases.rerank_options,
        knowledge_bases.graph_options,
    ):
        await route(server=server, _admin=object())


@pytest.mark.asyncio
async def test_avatar_reads_and_deletes_run_off_event_loop(monkeypatch) -> None:
    from octop.api.routers import knowledge_bases

    loop_thread = threading.get_ident()
    calls = []

    def probe(action):
        def run(*args, **kwargs):
            assert threading.get_ident() != loop_thread
            calls.append(action)
            return action

        return run

    avatars = SimpleNamespace(response=probe("response"), delete=probe("delete"))
    service = SimpleNamespace(
        get_readable_base=probe("read"), require_owner=probe("owner"), update_base=probe("update")
    )
    monkeypatch.setattr(knowledge_bases, "_knowledge_service", lambda _: service)
    server = SimpleNamespace(services=_services(avatars=lambda _: avatars))
    user = SimpleNamespace(id=1, is_admin=False)
    assert await knowledge_bases.get_kb_avatar("kb", _request(), server, user) == "response"
    await knowledge_bases.delete_kb_avatar("kb", _request(), server, user)
    assert calls == ["read", "response", "owner", "delete", "update"]


@pytest.mark.asyncio
async def test_capability_runs_off_event_loop(monkeypatch: pytest.MonkeyPatch) -> None:
    from octop.api.routers import knowledge_bases

    loop_thread = threading.get_ident()

    def probe(_server, *, include_probes):
        assert threading.get_ident() != loop_thread
        assert not include_probes
        return {"usable": True}

    monkeypatch.setattr(knowledge_bases, "_capability_payload", probe)
    assert await knowledge_bases.capability(SimpleNamespace(), object()) == {"usable": True}


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("backend", "enabled", "expected"),
    [("onnx", False, []), ("onnx", True, ["onnx"]), ("remote", True, [])],
)
async def test_capability_probes_only_required_ocr_dependencies(
    monkeypatch: pytest.MonkeyPatch, backend: str, enabled: bool, expected: list[str]
) -> None:
    from octop.api.routers import knowledge_bases
    from octop.infra.knowledge import ocr

    settings = {"knowledge_ocr_backend": backend, "knowledge_ocr_enabled": str(enabled).lower()}
    server = SimpleNamespace(services=_services())
    server.services.settings_repo.get = settings.get
    probes = []
    monkeypatch.setattr(ocr, "local_ocr_deps_available", lambda: probes.append("onnx") or True)
    monkeypatch.setattr(ocr, "pdf_ocr_deps_available", lambda: probes.append("remote") or True)

    catalog = await knowledge_bases.capability(server, object())
    assert probes == expected
    assert catalog["ocr"]["usable"] is (enabled and backend == "onnx")
    drawer = await knowledge_bases.capability(server, object(), include_probes=True)
    assert probes == [*expected, backend]
    assert drawer["ocr"]["checks"]["deps_available"]


def test_capability_reads_one_settings_snapshot_per_request(tmp_path: Path) -> None:
    from octop.api.routers import knowledge_bases
    from octop.infra.db.migrate import run_migrations
    from octop.infra.db.pool import SqlitePool
    from octop.infra.db.repos.settings import SettingsRepo

    db = SqlitePool(tmp_path / "octop.db")
    try:
        run_migrations(db)
        services = _services()
        services.settings_repo = SettingsRepo(db)
        server = SimpleNamespace(services=services)
        services.settings_repo.set_many(
            {
                "knowledge_bases_enabled": "true",
                "knowledge_ocr_backend": "remote",
                "knowledge_rerank_model": "rank",
                "knowledge_graph_model": "graph",
                "knowledge_retrieval_k": "7",
            }
        )
        queries: list[str] = []
        with db.connect() as conn:
            conn.set_trace_callback(queries.append)
        payload = knowledge_bases._capability_payload(server)
        assert len([sql for sql in queries if "FROM settings" in sql]) == 1
        assert payload["intent"]["enabled"]
        assert payload["ocr"]["backend"] == "remote"
        assert payload["rerank"]["model"] == "rank"
        assert payload["graph"]["model"] == "graph"
        assert payload["retrieval_k"] == 7
        services.settings_repo.set("knowledge_bases_enabled", "false")
        assert not knowledge_bases._capability_payload(server)["intent"]["enabled"]
    finally:
        db.close()


def test_capability_settings_cache_is_shared_and_request_scoped(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from octop.api.routers import knowledge_bases

    reads = []
    server = SimpleNamespace(services=_services())
    server.services.settings_repo.get = lambda key: reads.append(key) or None

    def read_shared_setting(get, _provider_repo, **_kwargs):
        return {"value": get("shared")}

    for name in (
        "get_capability",
        "get_ocr_capability",
        "get_rerank_capability",
        "get_graph_capability",
    ):
        monkeypatch.setattr(knowledge_bases, name, read_shared_setting)
    knowledge_bases._capability_payload(server)
    assert reads == ["shared"]
    knowledge_bases._capability_payload(server)
    assert reads == ["shared", "shared"]


def test_create_and_update_base_body_validate_config() -> None:
    from pydantic import ValidationError

    from octop.api.routers import knowledge_bases

    valid = knowledge_bases.UpdateBaseBody(
        config={
            "preset": "strict_qa",
            "index": {"pdf_parse_mode": "force_ocr", "chunk_size": 1000, "chunk_overlap": 100},
            "query": {"score_threshold": 0.4, "rerank_enabled": True},
        }
    )
    assert valid.config is not None
    assert valid.config["preset"] == "strict_qa"

    with pytest.raises(ValidationError):
        knowledge_bases.UpdateBaseBody(config={"query": {"score_threshold": 2.0}})

    with pytest.raises(ValidationError):
        knowledge_bases.CreateBaseBody(name="Bad", config={"unknown_section": {}})


@pytest.mark.asyncio
async def test_preview_document_returns_extracted_text(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from octop.api.routers import knowledge_bases

    loop_thread = threading.get_ident()

    def preview(*_args, **_kwargs):
        assert threading.get_ident() != loop_thread
        return {"id": "doc-1", "filename": "notes.md", "text": "# Hello"}

    service = SimpleNamespace(preview_document=preview)
    server = SimpleNamespace(services=_services())
    user = SimpleNamespace(id=1, is_admin=False)
    monkeypatch.setattr(knowledge_bases, "_knowledge_service", lambda _server: service)

    response = await knowledge_bases.preview_document(
        "kb-1", "doc-1", request=_request(), server=server, user=user
    )

    assert response == {"id": "doc-1", "filename": "notes.md", "text": "# Hello"}


@pytest.mark.asyncio
async def test_download_document_file_returns_original_bytes(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    from octop.api.routers import knowledge_bases

    path = tmp_path / "doc.pdf"
    path.write_bytes(b"%PDF-1.4 test")
    loop_thread = threading.get_ident()

    def resolve(*_args, **_kwargs):
        assert threading.get_ident() != loop_thread
        return path, "报告.pdf", "application/pdf"

    service = SimpleNamespace(resolve_document_file=resolve)
    server = SimpleNamespace(services=_services())
    user = SimpleNamespace(id=1, is_admin=False)
    monkeypatch.setattr(knowledge_bases, "_knowledge_service", lambda _server: service)

    response = await knowledge_bases.download_document_file(
        "kb-1",
        "doc-1",
        request=_request(),
        disposition="inline",
        server=server,
        user=user,
    )

    assert response.path == path
    assert response.media_type == "application/pdf"
    assert "inline" in response.headers["Content-Disposition"]
    assert "filename*" in response.headers["Content-Disposition"]


@pytest.mark.asyncio
async def test_download_document_file_missing_maps_not_found(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from octop.api.routers import knowledge_bases

    def missing(*_args: object, **_kwargs: object) -> None:
        raise FileNotFoundError("knowledge document original file not found")

    service = SimpleNamespace(resolve_document_file=missing)
    server = SimpleNamespace(services=_services())
    user = SimpleNamespace(id=1, is_admin=False)
    monkeypatch.setattr(knowledge_bases, "_knowledge_service", lambda _server: service)

    with pytest.raises(OctopError) as raised:
        await knowledge_bases.download_document_file(
            "kb-1",
            "doc-1",
            request=_request(),
            disposition="attachment",
            server=server,
            user=user,
        )

    assert raised.value.code == ErrorCode.KNOWLEDGE_NOT_FOUND


def test_row_payload_includes_has_original(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    from octop.api.routers import knowledge_bases
    from octop.infra.knowledge import files as knowledge_files

    monkeypatch.setattr(
        knowledge_files,
        "documents_dir",
        lambda _kb_id: tmp_path,
    )
    doc = _Document(filename="notes.md")
    missing = knowledge_bases._row_payload(doc)
    assert missing["has_original"] is False

    (tmp_path / f"{doc.id}.md").write_text("hi", encoding="utf-8")
    present = knowledge_bases._row_payload(doc)
    assert present["has_original"] is True
    assert present["document_id"] == doc.id


@pytest.mark.asyncio
async def test_embedding_options_excludes_onnx_local_provider() -> None:
    from octop.api.routers import knowledge_bases

    providers = [
        SimpleNamespace(
            id=1,
            name="ONNX (Local)",
            enabled=True,
            base_url="http://localhost",
            api_key="onnx",
            get_models=lambda: [
                {
                    "id": "BAAI/bge-small-zh-v1.5",
                    "name": "bge",
                    "embedding": True,
                }
            ],
        ),
        SimpleNamespace(
            id=2,
            name="OpenAI",
            enabled=True,
            base_url="https://example.test/v1",
            api_key="sk-test",
            get_models=lambda: [
                {"id": "text-embedding-3-small", "name": "embed", "embedding": True},
                {"id": "gpt-4o", "name": "GPT-4o"},
            ],
        ),
    ]
    server = SimpleNamespace(
        services=SimpleNamespace(provider_repo=SimpleNamespace(list_all=lambda: providers))
    )

    options = await knowledge_bases.embedding_options(server=server, _admin=object())

    assert [row["provider_name"] for row in options["remote"]] == ["OpenAI"]
    assert options["remote"][0]["models"] == [{"id": "text-embedding-3-small", "name": "embed"}]
    assert isinstance(options["onnx"], list)
    from octop.infra.agents.providers.onnx_catalog import ONNX_PRESET_MODEL_IDS

    onnx_ids = [row["id"] for row in options["onnx"]]
    assert onnx_ids == list(ONNX_PRESET_MODEL_IDS)
    assert all(row.get("recommended") for row in options["onnx"])
    assert all("downloaded" in row for row in options["onnx"])
    assert any(row.get("size_gb") for row in options["onnx"])


@pytest.mark.asyncio
async def test_ocr_options_only_lists_image_capable_models() -> None:
    from octop.api.routers import knowledge_bases

    provider = SimpleNamespace(
        id=2,
        name="OpenAI",
        enabled=True,
        api_key="sk-test",
        base_url="https://example.test/v1",
        get_models=lambda: [
            {"id": "text-only", "name": "Text", "input": ["text"]},
            {"id": "vision-1", "name": "Vision", "input": ["text", "image"]},
            {"id": "embed-1", "name": "Embed", "embedding": True, "input": ["image"]},
        ],
    )
    server = SimpleNamespace(
        services=SimpleNamespace(provider_repo=SimpleNamespace(list_all=lambda: [provider]))
    )

    options = await knowledge_bases.ocr_options(server=server, _admin=object())

    assert options["local"] == {"id": "rapidocr", "name": "RapidOCR (ONNX)"}
    assert options["remote"] == [
        {
            "provider_id": "2",
            "provider_name": "OpenAI",
            "provider_display_name": None,
            "models": [{"id": "vision-1", "name": "Vision"}],
        }
    ]


def _rerank_provider(**overrides: object) -> SimpleNamespace:
    values: dict[str, object] = {
        "id": 4,
        "name": "siliconflow",
        "enabled": True,
        "api_key": "sk-test",
        "base_url": "https://example.test/v1",
        "get_models": lambda: [
            {"id": "BAAI/bge-reranker-v2-m3", "name": "BGE Reranker"},
            {"id": "BAAI/bge-m3", "name": "BGE M3"},
            {"id": "BAAI/bge-large-zh-v1.5", "embedding": True},
            {"id": "Pro/BAAI/bge-m3", "enabled": False},
            {"id": "Pro/BAAI/bge-reranker-v2-m3", "enabled": False},
        ],
    }
    values.update(overrides)
    return SimpleNamespace(**values)


@pytest.mark.asyncio
async def test_knowledge_options_reuse_enabled_models_from_mixed_providers() -> None:
    from octop.api.routers import knowledge_bases

    providers = [
        _rerank_provider(),
        _rerank_provider(id=5, name="disabled", enabled=False),
        _rerank_provider(id=6, name="chat-only", get_models=lambda: [{"id": "chat-1"}]),
        _rerank_provider(id=7, name="missing-url", base_url=""),
        _rerank_provider(id=8, name="missing-key", api_key=None),
    ]
    server = SimpleNamespace(
        services=SimpleNamespace(provider_repo=SimpleNamespace(list_all=lambda: providers))
    )

    embeddings = await knowledge_bases.embedding_options(server=server, _admin=object())
    assert embeddings["remote"] == [
        {
            "provider_id": "4",
            "provider_name": "siliconflow",
            "provider_display_name": None,
            "models": [
                {"id": "BAAI/bge-m3", "name": "BGE M3"},
                {"id": "BAAI/bge-large-zh-v1.5", "name": "BAAI/bge-large-zh-v1.5"},
            ],
        }
    ]
    options = await knowledge_bases.rerank_options(server=server, _admin=object())

    assert options == {
        "providers": [
            {
                "provider_id": "4",
                "provider_name": "siliconflow",
                "provider_display_name": None,
                "models": [{"id": "BAAI/bge-reranker-v2-m3", "name": "BGE Reranker"}],
            }
        ]
    }


def _feature_server(monkeypatch: pytest.MonkeyPatch, provider: SimpleNamespace) -> SimpleNamespace:
    """A server whose settings are a dict, with the embedding side of the feature stubbed."""
    from octop.api.routers import knowledge_bases

    values: dict[str, str] = {}
    services = SimpleNamespace(
        settings_repo=SimpleNamespace(get=values.get, set=values.__setitem__),
        provider_repo=SimpleNamespace(
            list_all=lambda: [provider],
            get=lambda pid: provider if pid == provider.id else None,
        ),
    )
    monkeypatch.setattr(knowledge_bases, "set_feature_enabled", lambda *_a, **_k: None)
    monkeypatch.setattr(
        knowledge_bases,
        "get_capability",
        lambda *_a, **_k: {
            "feature_enabled": False,
            "selected_model": "",
            "backend": "onnx",
            "provider_id": "",
        },
    )
    monkeypatch.setattr(
        knowledge_bases,
        "get_ocr_capability",
        lambda *_a, **_k: {"enabled": False, "backend": "onnx", "model": "", "provider_id": ""},
    )
    return SimpleNamespace(services=services, values=values)


@pytest.mark.asyncio
async def test_put_feature_saves_rerank_and_reports_it(monkeypatch: pytest.MonkeyPatch) -> None:
    from octop.api.routers import knowledge_bases

    server = _feature_server(monkeypatch, _rerank_provider())

    capability = await knowledge_bases.put_feature(
        knowledge_bases.FeatureBody(
            enabled=False,
            rerank_enabled=True,
            rerank_provider_id="4",
            rerank_model="BAAI/bge-reranker-v2-m3",
        ),
        request=_request(),
        server=server,
        _admin=object(),
    )

    assert capability["rerank"] == {
        "enabled": True,
        "provider_id": "4",
        "model": "BAAI/bge-reranker-v2-m3",
        "ready": True,
        "usable": True,
    }


@pytest.mark.asyncio
async def test_put_feature_refuses_a_model_that_is_not_a_reranker(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from octop.api.routers import knowledge_bases

    server = _feature_server(monkeypatch, _rerank_provider())

    with pytest.raises(OctopError) as raised:
        await knowledge_bases.put_feature(
            knowledge_bases.FeatureBody(
                enabled=False,
                rerank_enabled=True,
                rerank_provider_id="4",
                rerank_model="BAAI/bge-m3",
            ),
            request=_request(),
            server=server,
            _admin=object(),
        )

    assert raised.value.code == ErrorCode.KNOWLEDGE_RERANK_NOT_READY
    assert server.values == {}


@pytest.mark.asyncio
async def test_put_feature_leaves_rerank_alone_when_not_sent(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from octop.api.routers import knowledge_bases

    server = _feature_server(monkeypatch, _rerank_provider())
    server.values.update(
        knowledge_rerank_enabled="true",
        knowledge_rerank_provider_id="4",
        knowledge_rerank_model="BAAI/bge-reranker-v2-m3",
    )

    capability = await knowledge_bases.put_feature(
        knowledge_bases.FeatureBody(enabled=False),
        request=_request(),
        server=server,
        _admin=object(),
    )

    assert capability["rerank"]["usable"] is True


@pytest.mark.asyncio
async def test_embedding_options_omits_non_recommended_onnx() -> None:
    from octop.api.routers import knowledge_bases
    from octop.infra.agents.providers.onnx_catalog import ONNX_PRESET_MODEL_IDS

    extra = "BAAI/bge-small-en-v1.5"
    server = SimpleNamespace(
        services=SimpleNamespace(
            provider_repo=SimpleNamespace(list_all=lambda: []),
            settings_repo=SimpleNamespace(
                get=lambda key: extra if key == "knowledge_embedding_model" else None
            ),
        )
    )

    options = await knowledge_bases.embedding_options(server=server, _admin=object())

    assert extra not in [row["id"] for row in options["onnx"]]
    assert [row["id"] for row in options["onnx"]] == list(ONNX_PRESET_MODEL_IDS)


@pytest.mark.asyncio
async def test_embedding_options_all_onnx_includes_extras() -> None:
    from octop.api.routers import knowledge_bases
    from octop.infra.agents.providers.onnx_catalog import ONNX_PRESET_MODEL_IDS

    server = SimpleNamespace(
        services=SimpleNamespace(provider_repo=SimpleNamespace(list_all=lambda: []))
    )

    options = await knowledge_bases.embedding_options(all_onnx=True, server=server, _admin=object())

    ids = [row["id"] for row in options["onnx"]]
    assert ids[: len(ONNX_PRESET_MODEL_IDS)] == list(ONNX_PRESET_MODEL_IDS)
    assert len(ids) > len(ONNX_PRESET_MODEL_IDS)
    assert any(not row.get("recommended") for row in options["onnx"])
    assert all("downloaded" in row for row in options["onnx"])


@pytest.mark.asyncio
async def test_reindex_document_enqueues_job(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from octop.api.routers import knowledge_bases

    calls: list[tuple[object, str, str]] = []
    service = SimpleNamespace(
        reindex_document=lambda *_args, **_kwargs: _Document(status="pending"),
    )
    server = SimpleNamespace(services=_services())
    user = SimpleNamespace(id=1, is_admin=False)
    monkeypatch.setattr(knowledge_bases, "_knowledge_service", lambda _server: service)
    monkeypatch.setattr(knowledge_bases, "_require_usable", lambda *_a, **_k: None)
    monkeypatch.setattr(
        knowledge_bases,
        "enqueue_index_document",
        lambda services, kb_id, doc_id: calls.append((services, kb_id, doc_id)),
    )

    response = await knowledge_bases.reindex_document(
        "kb-1", "doc-1", request=_request(), server=server, user=user
    )

    assert response["status"] == "pending"
    assert calls == [(server.services, "kb-1", "doc-1")]


@pytest.mark.asyncio
async def test_reindex_base_prepares_files_off_loop_then_enqueues_on_loop(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from octop.api.routers import knowledge_bases

    loop_thread = threading.get_ident()
    loop = asyncio.get_running_loop()
    events = []

    class Service:
        def get_writable_base(self, *args, **kwargs):
            assert threading.get_ident() != loop_thread

        def list_documents(self, *args, **kwargs):
            assert threading.get_ident() != loop_thread
            return [_Document(is_dir=True), _Document(id="a"), _Document(id="b")]

        def reindex_document(self, kb_id, doc_id, **kwargs):
            assert threading.get_ident() != loop_thread
            events.append(("prepare", doc_id))

    def enqueue(_services, kb_id, doc_id):
        assert asyncio.get_running_loop() is loop
        events.append(("enqueue", doc_id))

    monkeypatch.setattr(knowledge_bases, "_knowledge_service", lambda _server: Service())
    monkeypatch.setattr(knowledge_bases, "_require_usable", lambda *_: None)
    monkeypatch.setattr(knowledge_bases, "enqueue_index_document", enqueue)

    result = await knowledge_bases.reindex_base(
        "kb-1",
        _request(),
        SimpleNamespace(services=_services()),
        SimpleNamespace(id=1, is_admin=False),
    )
    assert result == {"enqueued": 2}
    assert events == [("prepare", "a"), ("enqueue", "a"), ("prepare", "b"), ("enqueue", "b")]


def test_onnx_deps_install_and_status_require_knowledge_settings(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from unittest.mock import AsyncMock

    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    from octop.api.app import _install_exception_handlers
    from octop.api.routers import knowledge_bases
    from octop.infra.agents.providers.onnx_service import (
        OnnxDepsInstallState,
        OnnxDepsInstallStatus,
    )

    state = OnnxDepsInstallState(
        status=OnnxDepsInstallStatus.INSTALLING,
        stage="installing",
        task_id="task",
        progress=0.45,
        detail="downloading",
    )
    manager = SimpleNamespace(start_install=AsyncMock(return_value=state), state=state)
    monkeypatch.setattr(knowledge_bases, "DEPS_INSTALL_MANAGER", manager)
    user = SimpleNamespace(is_admin=False, permissions=["knowledge_bases"])
    app = FastAPI()
    _install_exception_handlers(app)
    app.include_router(knowledge_bases.router, prefix="/api")
    app.dependency_overrides[knowledge_bases.current_user] = lambda: user
    path = "/api/knowledge-bases/onnx-deps-install"
    with TestClient(app) as client:
        assert client.post(path).status_code == 403
        assert client.get(path + "-status").status_code == 403
        manager.start_install.assert_not_awaited()
        user.permissions = ["knowledge_settings"]
        assert client.post(path).json() == state.to_dict()
        assert client.get(path + "-status").json() == state.to_dict()
        manager.start_install.assert_awaited_once_with()


@pytest.mark.asyncio
async def test_onnx_download_starts_catalog_model(monkeypatch: pytest.MonkeyPatch) -> None:
    from octop.api.routers import knowledge_bases

    class _State:
        def to_dict(self) -> dict[str, object]:
            return {
                "status": "downloading",
                "progress": 0.1,
                "model_name": "BAAI/bge-small-zh-v1.5",
                "error": None,
            }

    async def start(model: str) -> _State:
        assert model == "BAAI/bge-small-zh-v1.5"
        return _State()

    monkeypatch.setattr(knowledge_bases.DOWNLOAD_MANAGER, "start_download", start)

    response = await knowledge_bases.start_onnx_download(
        knowledge_bases.OnnxDownloadBody(model="BAAI/bge-small-zh-v1.5"),
        request=_request(),
        _=object(),
    )

    assert response["status"] == "downloading"
    assert response["model_name"] == "BAAI/bge-small-zh-v1.5"


@pytest.mark.asyncio
async def test_onnx_activate_enables_downloaded_service(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from octop.api.routers import knowledge_bases

    saved: dict[str, object] = {}

    async def ready(**_kwargs: object) -> str:
        return "ready"

    monkeypatch.setattr(knowledge_bases, "ensure_local_embedding_deps_async", ready)
    monkeypatch.setattr(knowledge_bases, "assert_catalog_model", lambda model: model)
    monkeypatch.setattr(knowledge_bases, "is_model_downloaded", lambda _model: True)
    monkeypatch.setattr(
        knowledge_bases,
        "save_config",
        lambda _setter, config: saved.update(config.to_dict()) or config,
    )
    monkeypatch.setattr(
        knowledge_bases,
        "status_payload",
        lambda *_args, **_kwargs: {"enabled": True, "model": "BAAI/bge-small-zh-v1.5"},
    )
    server = SimpleNamespace(services=_services())

    response = await knowledge_bases.activate_onnx_service(
        knowledge_bases.OnnxDownloadBody(model="BAAI/bge-small-zh-v1.5"),
        request=_request(),
        server=server,
        _=object(),
    )

    assert saved == {"enabled": True, "model": "BAAI/bge-small-zh-v1.5"}
    assert response["enabled"] is True


@pytest.mark.asyncio
async def test_rename_document_returns_row_payload(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from octop.api.routers import knowledge_bases

    server = SimpleNamespace(services=_services())
    renamed = _Document(id="doc-1", is_dir=True, path="docs/new", filename="new")

    class _FakeService:
        def rename_document(self, *_args: object, **_kwargs: object) -> _Document:
            return renamed

    monkeypatch.setattr(knowledge_bases, "_knowledge_service", lambda _server: _FakeService())

    result = await knowledge_bases.rename_document(
        kb_id="kb-1",
        doc_id="doc-1",
        body=knowledge_bases.RenameDocumentBody(new_name="new"),
        request=_request(),
        server=server,
        user=SimpleNamespace(id=1, is_admin=False),
    )

    assert result["document_id"] == "doc-1"
    assert result["path"] == "docs/new"
    assert result["filename"] == "new"


@pytest.mark.asyncio
async def test_move_document_passes_the_target_and_returns_the_row(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from octop.api.routers import knowledge_bases

    calls: list[dict[str, object]] = []
    moved = _Document(id="doc-1", path="archive/act.md", filename="act.md")

    class _FakeService:
        def move_document(self, kb_id: str, doc_id: str, **kwargs: object) -> _Document:
            calls.append({"kb_id": kb_id, "doc_id": doc_id, **kwargs})
            return moved

    monkeypatch.setattr(knowledge_bases, "_knowledge_service", lambda _server: _FakeService())

    result = await knowledge_bases.move_document(
        kb_id="kb-1",
        doc_id="doc-1",
        body=knowledge_bases.MoveDocumentBody(target_folder="archive"),
        request=_request(),
        server=SimpleNamespace(services=_services()),
        user=SimpleNamespace(id=7, is_admin=False),
    )

    assert calls == [
        {
            "kb_id": "kb-1",
            "doc_id": "doc-1",
            "actor_user_id": 7,
            "target_folder": "archive",
            "is_admin": False,
            "target_kb_id": None,
        }
    ]
    assert result["document_id"] == "doc-1"
    assert result["path"] == "archive/act.md"
    assert knowledge_bases.MoveDocumentBody().target_folder == ""


@pytest.mark.asyncio
async def test_move_document_to_another_base_queues_its_pending_files(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from octop.api.routers import knowledge_bases

    calls: list[dict[str, object]] = []
    moved = _Document(id="doc-1", path="act.md", filename="act.md", kb_id="kb-2")
    queued: list[object] = []
    loop = asyncio.get_running_loop()
    loop_thread = threading.get_ident()

    class _FakeService:
        def move_document(self, kb_id: str, doc_id: str, **kwargs: object) -> _Document:
            assert threading.get_ident() != loop_thread
            calls.append(kwargs)
            return moved

        def pending_file_ids(self, document: _Document) -> list[str]:
            assert threading.get_ident() != loop_thread
            return ["doc-1", "doc-2"] if document is moved else []

    def enqueue(_services, kb_id, doc_id):
        assert asyncio.get_running_loop() is loop
        queued.append((kb_id, doc_id))

    monkeypatch.setattr(knowledge_bases, "_knowledge_service", lambda _server: _FakeService())
    monkeypatch.setattr(knowledge_bases, "enqueue_index_document", enqueue)

    result = await knowledge_bases.move_document(
        kb_id="kb-1",
        doc_id="doc-1",
        body=knowledge_bases.MoveDocumentBody(target_folder="", target_kb_id="kb-2"),
        request=_request(),
        server=SimpleNamespace(services=_services()),
        user=SimpleNamespace(id=7, is_admin=False, permissions=["knowledge_bases"]),
    )

    assert calls[0]["target_kb_id"] == "kb-2"
    assert queued == [("kb-2", "doc-1"), ("kb-2", "doc-2")]
    assert result["kb_id"] == "kb-2"


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("error", "code"),
    [
        (OctopError(ErrorCode.KNOWLEDGE_MOVE_BUSY, "x"), ErrorCode.KNOWLEDGE_MOVE_BUSY),
        (LookupError("knowledge folder not found"), ErrorCode.KNOWLEDGE_NOT_FOUND),
        (PermissionError("write access required"), ErrorCode.KNOWLEDGE_FORBIDDEN),
        (OctopError(ErrorCode.KNOWLEDGE_MOVE_INVALID, "x"), ErrorCode.KNOWLEDGE_MOVE_INVALID),
        (OctopError(ErrorCode.KNOWLEDGE_MOVE_NAME_TAKEN, "x"), ErrorCode.KNOWLEDGE_MOVE_NAME_TAKEN),
    ],
)
async def test_move_document_maps_errors(
    monkeypatch: pytest.MonkeyPatch, error: Exception, code: ErrorCode
) -> None:
    from octop.api.routers import knowledge_bases

    def fail(*_args: object, **_kwargs: object) -> None:
        raise error

    monkeypatch.setattr(knowledge_bases, "_knowledge_service", fail)

    with pytest.raises(OctopError) as raised:
        await knowledge_bases.move_document(
            kb_id="kb-1",
            doc_id="doc-1",
            body=knowledge_bases.MoveDocumentBody(target_folder="archive"),
            request=_request(),
            server=SimpleNamespace(services=_services()),
            user=SimpleNamespace(id=1, is_admin=False),
        )

    assert raised.value.code == code


@pytest.mark.asyncio
async def test_rename_document_maps_not_found(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from octop.api.routers import knowledge_bases

    def fail(*_args: object, **_kwargs: object) -> None:
        raise LookupError("knowledge document not found")

    monkeypatch.setattr(knowledge_bases, "_knowledge_service", fail)

    with pytest.raises(OctopError) as raised:
        await knowledge_bases.rename_document(
            kb_id="kb-1",
            doc_id="doc-1",
            body=knowledge_bases.RenameDocumentBody(new_name="new"),
            request=_request(),
            server=SimpleNamespace(services=_services()),
            user=object(),
        )

    assert raised.value.code == ErrorCode.KNOWLEDGE_NOT_FOUND


@pytest.mark.asyncio
async def test_rename_document_maps_name_taken(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from octop.api.routers import knowledge_bases

    def fail(*_args: object, **_kwargs: object) -> None:
        raise ValueError("a knowledge document with this name already exists")

    monkeypatch.setattr(knowledge_bases, "_knowledge_service", fail)

    with pytest.raises(OctopError) as raised:
        await knowledge_bases.rename_document(
            kb_id="kb-1",
            doc_id="doc-1",
            body=knowledge_bases.RenameDocumentBody(new_name="dup"),
            request=_request(),
            server=SimpleNamespace(services=_services()),
            user=object(),
        )

    assert raised.value.code == ErrorCode.KNOWLEDGE_NAME_TAKEN


@pytest.mark.asyncio
async def test_rename_document_maps_invalid_name(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from octop.api.routers import knowledge_bases

    def fail(*_args: object, **_kwargs: object) -> None:
        raise ValueError("invalid knowledge document name")

    monkeypatch.setattr(knowledge_bases, "_knowledge_service", fail)

    with pytest.raises(OctopError) as raised:
        await knowledge_bases.rename_document(
            kb_id="kb-1",
            doc_id="doc-1",
            body=knowledge_bases.RenameDocumentBody(new_name="a/b"),
            request=_request(),
            server=SimpleNamespace(services=_services()),
            user=object(),
        )

    assert raised.value.code == ErrorCode.KNOWLEDGE_NAME_INVALID


@pytest.mark.parametrize(
    ("message", "code", "zh", "en"),
    [
        (
            "invalid knowledge document path",
            ErrorCode.KNOWLEDGE_PATH_INVALID,
            "路径无效。",
            "Invalid path.",
        ),
        (
            "invalid knowledge folder path",
            ErrorCode.KNOWLEDGE_PATH_INVALID,
            "路径无效。",
            "Invalid path.",
        ),
        (
            "invalid knowledge document filename",
            ErrorCode.KNOWLEDGE_NAME_INVALID,
            "名称无效。",
            "Invalid name.",
        ),
    ],
)
def test_map_knowledge_error_invalid_path_is_client_error(
    message: str, code: ErrorCode, zh: str, en: str
) -> None:
    from octop.api.routers.knowledge_bases import _map_knowledge_error

    # #909: these reject caller input, so they must not fall through to 500 INTERNAL_ERROR.
    err = _map_knowledge_error(ValueError(message), locale="zh")
    assert err.code == code
    assert err.status == 400
    assert err.message == zh
    assert err.details == {}
    assert _map_knowledge_error(ValueError(message), locale="en").message == en


@pytest.mark.asyncio
@pytest.mark.parametrize("path", [".", "/", "..", "a/../b"])
async def test_create_folder_maps_invalid_path(monkeypatch: pytest.MonkeyPatch, path: str) -> None:
    from octop.api.routers import knowledge_bases
    from octop.infra.db.repos.knowledge import KnowledgeRepo

    # The repo validates the path before touching the database.
    repo = KnowledgeRepo(SimpleNamespace())

    class _Svc:
        def create_folder(self, kb_id: str, *, path: str, **_: object) -> object:
            return repo.ensure_folder(kb_id, path)

    monkeypatch.setattr(knowledge_bases, "_knowledge_service", lambda _server: _Svc())

    with pytest.raises(OctopError) as raised:
        await knowledge_bases.create_folder(
            kb_id="kb-1",
            body=knowledge_bases.CreateFolderBody(path=path),
            request=_request(),
            server=SimpleNamespace(services=_services()),
            user=SimpleNamespace(id=1, is_admin=False),
        )

    assert raised.value.code == ErrorCode.KNOWLEDGE_PATH_INVALID
    assert raised.value.status == 400


@pytest.mark.asyncio
async def test_get_text_document_reads_off_event_loop(monkeypatch: pytest.MonkeyPatch) -> None:
    import threading

    from octop.api.routers import knowledge_bases

    loop_thread = threading.get_ident()
    calls: list[tuple[int, str, str, int, bool]] = []

    class _Svc:
        def read_text_document(
            self, kb_id: str, doc_id: str, *, actor_user_id: int, is_admin: bool = False
        ) -> dict[str, str]:
            calls.append((threading.get_ident(), kb_id, doc_id, actor_user_id, is_admin))
            if doc_id == "bad":
                raise LookupError("knowledge document not found")
            return {"content": "hello"}

    monkeypatch.setattr(knowledge_bases, "_knowledge_service", lambda _server: _Svc())
    user = SimpleNamespace(id=7, is_admin=False)
    server = SimpleNamespace(services=_services())

    result = await knowledge_bases.get_text_document(
        kb_id="kb-1", doc_id="doc-1", request=_request(), server=server, user=user
    )

    # #1650: the full read + UTF-8 decode must not run on the event-loop thread.
    assert result == {"content": "hello"}
    assert calls[0][1:] == ("kb-1", "doc-1", 7, False)
    assert calls[0][0] != loop_thread

    with pytest.raises(OctopError) as raised:
        await knowledge_bases.get_text_document(
            kb_id="kb-1", doc_id="bad", request=_request(), server=server, user=user
        )
    assert raised.value.code == ErrorCode.KNOWLEDGE_NOT_FOUND
    assert calls[1][0] != loop_thread


@pytest.mark.asyncio
async def test_update_base_accepts_max_documents(monkeypatch: pytest.MonkeyPatch) -> None:
    from octop.api.routers import knowledge_bases

    received: dict[str, object] = {}

    class _StubSvc:
        def update_base(self, *_: object, **kw: object) -> object:
            received.update(kw)
            return _Base(max_documents=42)

    monkeypatch.setattr(knowledge_bases, "_knowledge_service", lambda _s: _StubSvc())

    response = await knowledge_bases.update_base(
        kb_id="kb-1",
        body=knowledge_bases.UpdateBaseBody(max_documents=42),
        request=_request(),
        server=SimpleNamespace(services=_services()),
        user=SimpleNamespace(id=1, is_admin=False, permissions=["knowledge_bases"]),
    )
    assert received["max_documents"] == 42
    assert response["max_documents"] == 42


@pytest.mark.asyncio
async def test_update_base_rejects_max_documents_out_of_range() -> None:
    from pydantic import ValidationError

    from octop.api.routers import knowledge_bases

    with pytest.raises(ValidationError):
        knowledge_bases.UpdateBaseBody(max_documents=-1)
    with pytest.raises(ValidationError):
        knowledge_bases.UpdateBaseBody(max_documents=10_001)
    assert knowledge_bases.UpdateBaseBody(max_documents=0).max_documents == 0
    assert knowledge_bases.UpdateBaseBody(max_documents=10_000).max_documents == 10_000
    assert knowledge_bases.UpdateBaseBody().max_documents is None


def test_map_knowledge_error_unclassified_returns_internal_error() -> None:
    from octop.api.routers.knowledge_bases import _map_knowledge_error

    err = _map_knowledge_error(RuntimeError("column max_documents does not exist"), locale="zh")
    assert err.code == ErrorCode.INTERNAL_ERROR
    assert err.status == 500

    err_generic = _map_knowledge_error(Exception("unexpected db failure"), locale="zh")
    assert err_generic.code == ErrorCode.INTERNAL_ERROR
    assert err_generic.status == 500


def test_map_knowledge_error_prerequisites_distinguished() -> None:
    from octop.api.routers.knowledge_bases import _map_knowledge_error

    err = _map_knowledge_error(
        RuntimeError("knowledge embedding prerequisites are not satisfied"), locale="zh"
    )
    assert err.code == ErrorCode.KNOWLEDGE_PREREQUISITES_FAILED
    assert err.status == 409

    err_model = _map_knowledge_error(
        ValueError("enabling knowledge bases requires an embedding model"), locale="zh"
    )
    assert err_model.code == ErrorCode.KNOWLEDGE_PREREQUISITES_FAILED
    assert err_model.status == 409


class TestRestartRequiredMapping:
    """#1340: an install that only takes effect after a restart must say so."""

    RESTART_HINT = (
        "Local embedding components were installed but could not be loaded. "
        "Restart the server and try again."
    )

    def test_install_that_needs_a_restart_says_so(self) -> None:
        from octop.api.routers.knowledge_bases import _map_knowledge_error
        from octop.infra.errors import ErrorCode

        err = _map_knowledge_error(RuntimeError(self.RESTART_HINT), locale="zh")

        assert err.code is ErrorCode.KNOWLEDGE_PREREQUISITES_RESTART_REQUIRED
        assert "重启" in err.localized_message("zh")
        assert "restart" in err.localized_message("en").lower()

    def test_other_prerequisite_failures_keep_the_generic_error(self) -> None:
        from octop.api.routers.knowledge_bases import _map_knowledge_error
        from octop.infra.errors import ErrorCode

        err = _map_knowledge_error(RuntimeError("embedding provider is not ready"), locale="zh")

        assert err.code is ErrorCode.KNOWLEDGE_PREREQUISITES_FAILED


def _chat_provider() -> SimpleNamespace:
    return SimpleNamespace(
        id=3,
        name="Acme",
        enabled=True,
        api_key="sk-test",
        base_url="https://example.test/v1",
        get_models=lambda: [
            {"id": "chat-1", "name": "Chat One"},
            {"id": "embed-1", "name": "Embed", "embedding": True},
        ],
    )


@pytest.mark.asyncio
async def test_graph_options_lists_chat_models_per_provider() -> None:
    from octop.api.routers import knowledge_bases

    disabled = _chat_provider()
    disabled.enabled = False
    server = SimpleNamespace(
        services=SimpleNamespace(
            provider_repo=SimpleNamespace(list_all=lambda: [_chat_provider(), disabled])
        )
    )

    options = await knowledge_bases.graph_options(server=server, _admin=object())

    assert options == {
        "remote": [
            {
                "provider_id": "3",
                "provider_name": "Acme",
                "provider_display_name": None,
                "models": [{"id": "chat-1", "name": "Chat One"}],
            }
        ]
    }


def test_capability_payload_reports_graph_settings() -> None:
    from octop.api.routers import knowledge_bases

    settings = {
        "knowledge_graph_enabled": "true",
        "knowledge_graph_provider_id": "3",
        "knowledge_graph_model": "chat-1",
    }
    provider = _chat_provider()
    server = SimpleNamespace(
        services=SimpleNamespace(
            settings_repo=SimpleNamespace(get=settings.get),
            provider_repo=SimpleNamespace(get=lambda _id: provider),
            config=None,
        )
    )

    assert knowledge_bases._capability_payload(server)["graph"] == {
        "enabled": True,
        "provider_id": "3",
        "model": "chat-1",
        "ready": True,
        "usable": True,
    }


@pytest.mark.asyncio
async def test_enabling_graph_without_a_chat_model_is_rejected_before_anything_is_saved(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from octop.api.routers import knowledge_bases

    saved: dict[str, str] = {}
    provider = _chat_provider()
    server = SimpleNamespace(
        services=SimpleNamespace(
            settings_repo=SimpleNamespace(get=saved.get, set=saved.__setitem__),
            provider_repo=SimpleNamespace(get=lambda _id: provider, list_all=lambda: [provider]),
        )
    )
    monkeypatch.setattr(
        knowledge_bases,
        "set_feature_enabled",
        lambda *_a, **_k: pytest.fail("feature must not be saved"),
    )

    with pytest.raises(OctopError) as raised:
        await knowledge_bases.put_feature(
            knowledge_bases.FeatureBody(
                enabled=False, graph_enabled=True, graph_provider_id="3", graph_model="embed-1"
            ),
            request=_request(),
            server=server,
            _admin=object(),
        )

    assert raised.value.code == ErrorCode.KNOWLEDGE_GRAPH_NOT_READY
    assert raised.value.status == 409
    assert saved == {}


@pytest.mark.asyncio
async def test_put_feature_saves_graph_settings() -> None:
    from octop.api.routers import knowledge_bases

    saved: dict[str, str] = {}
    provider = _chat_provider()
    server = SimpleNamespace(
        services=SimpleNamespace(
            settings_repo=SimpleNamespace(get=saved.get, set=saved.__setitem__),
            provider_repo=SimpleNamespace(get=lambda _id: provider, list_all=lambda: [provider]),
            config=None,
        )
    )

    capability = await knowledge_bases.put_feature(
        knowledge_bases.FeatureBody(
            enabled=False, graph_enabled=True, graph_provider_id="3", graph_model="chat-1"
        ),
        request=_request(),
        server=server,
        _admin=object(),
    )

    assert capability["graph"]["usable"] is True
    assert saved["knowledge_graph_model"] == "chat-1"


def _graph_server(saved: dict[str, str]) -> SimpleNamespace:
    provider = _chat_provider()

    def get_provider(provider_id: int) -> SimpleNamespace | None:
        return provider if provider_id == provider.id else None

    return SimpleNamespace(
        services=SimpleNamespace(
            settings_repo=SimpleNamespace(get=saved.get, set=saved.__setitem__),
            provider_repo=SimpleNamespace(get=get_provider, list_all=lambda: [provider]),
            config=None,
        )
    )


@pytest.mark.asyncio
async def test_put_feature_keeps_an_unchanged_missing_graph_provider() -> None:
    from octop.api.routers import knowledge_bases

    saved = {
        "knowledge_graph_enabled": "true",
        "knowledge_graph_provider_id": "99",
        "knowledge_graph_model": "Qwen/Qwen3.5-35B-A3B",
    }
    server = _graph_server(saved)

    capability = await knowledge_bases.put_feature(
        knowledge_bases.FeatureBody(
            enabled=False,
            graph_enabled=True,
            graph_provider_id="99",
            graph_model="Qwen/Qwen3.5-35B-A3B",
        ),
        request=_request(),
        server=server,
        _admin=object(),
    )

    assert capability["graph"]["stale_reason"] == "provider_not_found"
    assert saved["knowledge_graph_provider_id"] == "99"
    assert saved["knowledge_bases_enabled"] == "false"


@pytest.mark.asyncio
async def test_put_feature_still_rejects_a_changed_missing_graph_provider() -> None:
    from octop.api.routers import knowledge_bases

    saved = {
        "knowledge_graph_enabled": "true",
        "knowledge_graph_provider_id": "99",
        "knowledge_graph_model": "Qwen/Qwen3.5-35B-A3B",
    }
    before = dict(saved)
    server = _graph_server(saved)

    with pytest.raises(OctopError) as raised:
        await knowledge_bases.put_feature(
            knowledge_bases.FeatureBody(
                enabled=False,
                graph_enabled=True,
                graph_provider_id="99",
                graph_model="other-model",
            ),
            request=_request(),
            server=server,
            _admin=object(),
        )

    assert raised.value.code == ErrorCode.KNOWLEDGE_GRAPH_NOT_READY
    assert raised.value.details["provider_id"] == "99"
    assert "99" in str(raised.value.details["reason"])
    assert saved == before


@pytest.mark.asyncio
async def test_put_feature_can_turn_graph_off_after_its_provider_was_deleted() -> None:
    from octop.api.routers import knowledge_bases

    saved = {
        "knowledge_graph_enabled": "true",
        "knowledge_graph_provider_id": "99",
        "knowledge_graph_model": "Qwen/Qwen3.5-35B-A3B",
    }
    server = _graph_server(saved)

    await knowledge_bases.put_feature(
        knowledge_bases.FeatureBody(
            enabled=False,
            graph_enabled=False,
            graph_provider_id="99",
            graph_model="Qwen/Qwen3.5-35B-A3B",
        ),
        request=_request(),
        server=server,
        _admin=object(),
    )

    assert saved["knowledge_graph_enabled"] == "false"


@pytest.mark.asyncio
async def test_get_graph_passes_limit_and_search(monkeypatch: pytest.MonkeyPatch) -> None:
    from octop.api.routers import knowledge_bases

    seen: dict[str, object] = {}
    loop_thread = threading.get_ident()

    def get_graph(kb_id: str, **kwargs: object) -> dict[str, object]:
        assert threading.get_ident() != loop_thread
        seen.update(kb_id=kb_id, **kwargs)
        return {"stats": {}, "nodes": [], "edges": []}

    monkeypatch.setattr(
        knowledge_bases, "_knowledge_service", lambda _server: SimpleNamespace(get_graph=get_graph)
    )

    response = await knowledge_bases.get_graph(
        "kb-1",
        request=_request(),
        limit=20,
        q="apollo",
        server=SimpleNamespace(services=_services()),
        user=SimpleNamespace(id=5, is_admin=False),
    )

    assert response == {"stats": {}, "nodes": [], "edges": []}
    assert seen == {
        "kb_id": "kb-1",
        "actor_user_id": 5,
        "is_admin": False,
        "limit": 20,
        "search": "apollo",
    }


@pytest.mark.asyncio
async def test_get_graph_entity_maps_missing_entity_to_not_found(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from octop.api.routers import knowledge_bases

    loop_thread = threading.get_ident()

    def missing(*_args: object, **_kwargs: object) -> None:
        assert threading.get_ident() != loop_thread
        raise LookupError("knowledge graph entity not found")

    monkeypatch.setattr(
        knowledge_bases,
        "_knowledge_service",
        lambda _server: SimpleNamespace(get_graph_entity=missing),
    )

    with pytest.raises(OctopError) as raised:
        await knowledge_bases.get_graph_entity(
            "kb-1",
            request=_request(),
            name="nobody",
            server=SimpleNamespace(services=_services()),
            user=SimpleNamespace(id=5, is_admin=False),
        )

    assert raised.value.code == ErrorCode.KNOWLEDGE_NOT_FOUND


@pytest.mark.asyncio
async def test_build_graph_enqueues_indexed_documents(monkeypatch: pytest.MonkeyPatch) -> None:
    from octop.api.routers import knowledge_bases

    calls: list[tuple[object, str, list[str]]] = []
    server = SimpleNamespace(services=_services())
    loop = asyncio.get_running_loop()
    loop_thread = threading.get_ident()

    def check_usable(*_args: object) -> None:
        assert threading.get_ident() != loop_thread

    def targets(*_args: object, **_kwargs: object) -> list[str]:
        assert threading.get_ident() != loop_thread
        return ["doc-1", "doc-2"]

    monkeypatch.setattr(
        knowledge_bases,
        "_knowledge_service",
        lambda _server: SimpleNamespace(graph_build_targets=targets),
    )
    monkeypatch.setattr(knowledge_bases, "assert_knowledge_usable", check_usable)

    async def enqueue(services: object, kb_id: str, doc_ids: list[str]) -> int:
        assert asyncio.get_running_loop() is loop
        calls.append((services, kb_id, doc_ids))
        return len(doc_ids)

    monkeypatch.setattr(knowledge_bases, "enqueue_base_graph", enqueue)

    response = await knowledge_bases.build_graph(
        "kb-1", request=_request(), server=server, user=SimpleNamespace(id=1, is_admin=False)
    )

    assert response == {"enqueued": 2}
    assert calls == [(server.services, "kb-1", ["doc-1", "doc-2"])]


@pytest.mark.asyncio
async def test_build_graph_without_an_extraction_model_maps_not_ready(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from octop.api.routers import knowledge_bases

    def not_ready(*_args: object, **_kwargs: object) -> None:
        raise RuntimeError("knowledge graph extraction is not ready")

    monkeypatch.setattr(
        knowledge_bases,
        "_knowledge_service",
        lambda _server: SimpleNamespace(graph_build_targets=not_ready),
    )
    monkeypatch.setattr(knowledge_bases, "_require_usable", lambda *_a, **_k: None)
    monkeypatch.setattr(
        knowledge_bases, "enqueue_base_graph", lambda *_a: pytest.fail("must not be queued")
    )

    with pytest.raises(OctopError) as raised:
        await knowledge_bases.build_graph(
            "kb-1",
            request=_request(),
            server=SimpleNamespace(services=_services()),
            user=SimpleNamespace(id=1, is_admin=False),
        )

    assert raised.value.code == ErrorCode.KNOWLEDGE_GRAPH_NOT_READY


@pytest.mark.asyncio
async def test_delete_graph_requires_write_access(monkeypatch: pytest.MonkeyPatch) -> None:
    from octop.api.routers import knowledge_bases

    loop_thread = threading.get_ident()

    def forbidden(*_args: object, **_kwargs: object) -> None:
        assert threading.get_ident() != loop_thread
        raise PermissionError("knowledge base write access is required")

    monkeypatch.setattr(
        knowledge_bases,
        "_knowledge_service",
        lambda _server: SimpleNamespace(clear_graph=forbidden),
    )

    with pytest.raises(OctopError) as raised:
        await knowledge_bases.delete_graph(
            "kb-1",
            request=_request(),
            server=SimpleNamespace(services=_services()),
            user=SimpleNamespace(id=2, is_admin=False),
        )

    assert raised.value.code == ErrorCode.KNOWLEDGE_FORBIDDEN


def _web_page() -> object:
    from octop.infra.knowledge.web import WebPage

    return WebPage(
        url="https://example.com/guide",
        filename="Guide.md",
        content_type="text/markdown",
        content=b"hi",
    )


@pytest.mark.asyncio
async def test_add_web_page_fetches_stores_and_indexes(monkeypatch: pytest.MonkeyPatch) -> None:
    from octop.api.routers import knowledge_bases

    fetched: list[str] = []
    stored: list[dict[str, object]] = []
    calls: list[tuple[str, str]] = []

    async def fetch(url: str, *, max_bytes: int) -> object:
        fetched.append(url)
        return _web_page()

    def create(kb_id: str, **kwargs: object) -> _Document:
        stored.append(kwargs)
        return _Document(filename="Guide.md", path="web/Guide.md")

    service = SimpleNamespace(
        get_writable_base=lambda *_a, **_k: _Base(), create_web_document=create
    )
    monkeypatch.setattr(knowledge_bases, "_knowledge_service", lambda _server: service)
    monkeypatch.setattr(knowledge_bases, "assert_knowledge_usable", lambda *_a, **_k: None)
    monkeypatch.setattr(knowledge_bases, "fetch_web_page", fetch)
    monkeypatch.setattr(
        knowledge_bases,
        "enqueue_index_document",
        lambda _services, kb_id, doc_id: calls.append((kb_id, doc_id)),
    )

    response = await knowledge_bases.add_web_page(
        "kb-1",
        knowledge_bases.AddWebPageBody(url="example.com/guide#top", path="web"),
        request=_request(),
        server=SimpleNamespace(services=_services()),
        user=SimpleNamespace(id=1, is_admin=False),
    )

    assert fetched == ["https://example.com/guide"]
    assert stored[0]["folder"] == "web"
    assert response["path"] == "web/Guide.md"
    assert calls == [("kb-1", "doc-1")]


@pytest.mark.asyncio
async def test_add_web_page_maps_unsafe_and_failed_fetches(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from octop.api.routers import knowledge_bases
    from octop.infra.knowledge.web import WebFetchError

    service = SimpleNamespace(get_writable_base=lambda *_a, **_k: _Base())
    monkeypatch.setattr(knowledge_bases, "_knowledge_service", lambda _server: service)
    monkeypatch.setattr(knowledge_bases, "assert_knowledge_usable", lambda *_a, **_k: None)

    async def unsafe(_url: str, **_k: object) -> None:
        raise ValueError("invalid knowledge web url: private or reserved IP addresses")

    async def broken(_url: str, **_k: object) -> None:
        raise WebFetchError("web page returned HTTP 404")

    for fetch, code in (
        (unsafe, ErrorCode.KNOWLEDGE_WEB_URL_INVALID),
        (broken, ErrorCode.KNOWLEDGE_WEB_FETCH_FAILED),
    ):
        monkeypatch.setattr(knowledge_bases, "fetch_web_page", fetch)
        with pytest.raises(OctopError) as raised:
            await knowledge_bases.add_web_page(
                "kb-1",
                knowledge_bases.AddWebPageBody(url="https://10.0.0.1/"),
                request=_request(),
                server=SimpleNamespace(services=_services()),
                user=SimpleNamespace(id=1, is_admin=False),
            )
        assert raised.value.code == code


@pytest.mark.asyncio
async def test_refetch_web_page_uses_the_stored_source(monkeypatch: pytest.MonkeyPatch) -> None:
    from octop.api.routers import knowledge_bases

    fetched: list[str] = []

    async def fetch(url: str, *, max_bytes: int) -> object:
        fetched.append(url)
        return _web_page()

    async def refresh(*args: object, **kwargs: object) -> tuple[_Document, bool]:
        return _Document(status="ready"), False

    service = SimpleNamespace(
        web_document=lambda *_a, **_k: SimpleNamespace(
            status="ready", source_url="https://example.com/guide"
        ),
        refresh_web_document=refresh,
    )
    monkeypatch.setattr(knowledge_bases, "_knowledge_service", lambda _server: service)
    monkeypatch.setattr(knowledge_bases, "assert_knowledge_usable", lambda *_a, **_k: None)
    monkeypatch.setattr(knowledge_bases, "fetch_web_page", fetch)
    monkeypatch.setattr(
        knowledge_bases,
        "enqueue_index_document",
        lambda *_: pytest.fail("unexpected reindex"),
    )

    response = await knowledge_bases.refetch_web_page(
        "kb-1",
        "doc-1",
        request=_request(),
        server=SimpleNamespace(services=_services()),
        user=SimpleNamespace(id=1, is_admin=False),
    )

    assert fetched == ["https://example.com/guide"]
    assert response["status"] == "ready" and response["changed"] is False


@pytest.mark.asyncio
async def test_web_preview_rechecks_body_and_permissions(monkeypatch: pytest.MonkeyPatch) -> None:
    from octop.api.routers import knowledge_bases
    from octop.infra.knowledge.web import WebPage

    calls: list[str] = []

    async def fetch(url: str, **kwargs: object) -> WebPage:
        calls.append(url)
        return WebPage(url=url, filename="Intro.md", content=str(len(calls)).encode())

    service = SimpleNamespace(get_writable_base=lambda *_a, **_k: _Base())
    monkeypatch.setattr(knowledge_bases, "_knowledge_service", lambda _server: service)
    monkeypatch.setattr(knowledge_bases, "assert_knowledge_usable", lambda *_a, **_k: None)
    monkeypatch.setattr(knowledge_bases, "fetch_web_page", fetch)
    server = SimpleNamespace(services=_services())
    user = SimpleNamespace(id=1, is_admin=False)
    body = knowledge_bases.WebPageRequest(url="example.com")
    preview = await knowledge_bases.preview_web_page("kb-1", body, _request(), server, user)
    assert preview["excerpt"] == "1"
    with pytest.raises(OctopError) as raised:
        await knowledge_bases.add_web_page(
            "kb-1",
            knowledge_bases.AddWebPageBody(url=body.url, preview_hash=preview["preview_hash"]),
            _request(),
            server,
            user,
        )
    assert raised.value.code == ErrorCode.KNOWLEDGE_WEB_CONFLICT

    def denied(*args: object, **kwargs: object) -> None:
        raise PermissionError

    service.get_writable_base = denied
    with pytest.raises(OctopError) as denied_request:
        await knowledge_bases.preview_web_page("kb-1", body, _request(), server, user)
    assert denied_request.value.code == ErrorCode.KNOWLEDGE_FORBIDDEN
    assert calls == ["https://example.com"] * 2


def test_hit_test_body_rejects_blank_query_and_bad_override() -> None:
    from pydantic import ValidationError

    from octop.api.routers import knowledge_bases

    with pytest.raises(ValidationError):
        knowledge_bases.HitTestBody(query="   ")
    with pytest.raises(ValidationError):
        knowledge_bases.HitTestBody(query="", config_override=None)
    with pytest.raises(ValidationError):
        knowledge_bases.HitTestBody(query="plans", config_override={"not_a_query_key": 1})
    with pytest.raises(ValidationError):
        knowledge_bases.HitTestBody(query="plans", config_override={"retrieval_k": 0})
    with pytest.raises(ValidationError):
        knowledge_bases.HitTestBody(query="plans", config_override={"score_threshold": 1.5})

    accepted = knowledge_bases.HitTestBody(
        query="  plans  ",
        config_override={"retrieval_k": 3, "score_threshold": 0.25},
    )
    assert accepted.query == "  plans  "
    assert accepted.config_override == {"retrieval_k": 3, "score_threshold": 0.25}


@pytest.mark.asyncio
async def test_hit_test_maps_unreadable_and_missing_bases(tmp_path, monkeypatch) -> None:
    from octop.api.routers import knowledge_bases
    from octop.infra.db.migrate import run_migrations
    from octop.infra.db.pool import SqlitePool
    from octop.infra.db.repos.knowledge import KnowledgeRepo
    from octop.infra.db.repos.settings import SettingsRepo
    from octop.infra.db.repos.users import UserRepo

    monkeypatch.setenv("OCTOP_HOME", str(tmp_path / "home"))
    pool = SqlitePool(tmp_path / "octop.db")
    run_migrations(pool)
    services = SimpleNamespace(
        knowledge_repo=KnowledgeRepo(pool),
        settings_repo=SettingsRepo(pool),
        user_repo=UserRepo(pool),
    )
    owner = services.user_repo.create(username="owner", password_hash="h", role="user")
    reader = services.user_repo.create(username="reader", password_hash="h", role="user")
    kb = services.knowledge_repo.create_base(owner_user_id=owner, name="Private")
    server = SimpleNamespace(services=services)
    body = knowledge_bases.HitTestBody(query="plans")

    loop_thread = threading.get_ident()
    get_base = services.knowledge_repo.get_base

    def checked_get_base(kb_id):
        assert threading.get_ident() != loop_thread
        return get_base(kb_id)

    monkeypatch.setattr(services.knowledge_repo, "get_base", checked_get_base)
    with pytest.raises(OctopError) as forbidden:
        await knowledge_bases.hit_test(
            kb.id,
            body,
            _request(),
            server,
            SimpleNamespace(id=reader, is_admin=False),
        )
    assert forbidden.value.code == ErrorCode.KNOWLEDGE_FORBIDDEN

    with pytest.raises(OctopError) as missing:
        await knowledge_bases.hit_test(
            "missing-kb",
            body,
            _request(),
            server,
            SimpleNamespace(id=owner, is_admin=False),
        )
    assert missing.value.code == ErrorCode.KNOWLEDGE_NOT_FOUND


@pytest.mark.asyncio
async def test_hit_test_returns_diagnostics_without_persisting_override(
    tmp_path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from octop.api.routers import knowledge_bases
    from octop.infra.db.migrate import run_migrations
    from octop.infra.db.pool import SqlitePool
    from octop.infra.db.repos.knowledge import KnowledgeRepo
    from octop.infra.db.repos.settings import SettingsRepo
    from octop.infra.db.repos.users import UserRepo
    from octop.infra.knowledge import retrieve as retrieve_module
    from octop.infra.knowledge.index import KnowledgeIndex
    from octop.infra.knowledge.params import dump_kb_config, resolve_kb_config

    monkeypatch.setenv("OCTOP_HOME", str(tmp_path / "home"))
    pool = SqlitePool(tmp_path / "octop.db")
    run_migrations(pool)
    services = SimpleNamespace(
        knowledge_repo=KnowledgeRepo(pool),
        settings_repo=SettingsRepo(pool),
        user_repo=UserRepo(pool),
    )
    owner = services.user_repo.create(username="owner", password_hash="h", role="user")
    stored = dump_kb_config({"query": {"score_threshold": 0.1, "retrieval_k": 4}})
    kb = services.knowledge_repo.create_base(owner_user_id=owner, name="Docs", config_json=stored)
    doc = services.knowledge_repo.create_document(
        kb_id=kb.id,
        filename="notes.md",
        content_type="text/markdown",
        byte_size=8,
        status="ready",
    )
    KnowledgeIndex(kb.id).replace_doc_chunks(
        doc.id,
        ["visible passage", "borderline passage"],
        [[1.0, 0.0], [0.5, 0.86602540378]],
    )
    monkeypatch.setattr(retrieve_module, "assert_knowledge_usable", lambda *_a: None)
    monkeypatch.setattr(retrieve_module, "embed_knowledge_texts", lambda _s, _t: [[1.0, 0.0]])
    before = services.knowledge_repo.get_base(kb.id)

    def settings_rows() -> list[tuple[str, str]]:
        with pool.connect() as conn:
            return [
                (str(row["key"]), str(row["value"]))
                for row in conn.execute("SELECT key, value FROM settings ORDER BY key")
            ]

    settings_before = settings_rows()
    server = SimpleNamespace(services=services)
    override = {"score_threshold": 0.95}

    response = await knowledge_bases.hit_test(
        kb.id,
        knowledge_bases.HitTestBody(query="  visible passage  ", config_override=override),
        _request(),
        server,
        SimpleNamespace(id=owner, is_admin=False),
    )

    assert services.knowledge_repo.get_base(kb.id) == before
    assert settings_rows() == settings_before
    assert response["kb_id"] == kb.id
    assert response["query"] == "visible passage"
    expected = resolve_kb_config(
        services.settings_repo.get, stored, overrides={"query": override}
    ).to_dict()["query"]
    expected["rerank_enabled"] = False
    expected["graph_enabled"] = False
    expected["rerank_candidate_k"] = None
    assert response["effective_config"] == expected
    assert set(response["timings_ms"]) == {
        "embed_ms",
        "search_ms",
        "graph_ms",
        "rerank_ms",
        "total_ms",
    }
    assert all(isinstance(value, int) and value >= 0 for value in response["timings_ms"].values())
    assert response["facts"] == []
    assert response["formatted_context_chars"] > len("visible passage")
    by_text = {hit["text"]: hit for hit in response["hits"]}
    assert by_text["visible passage"]["status"] == "kept"
    assert by_text["borderline passage"]["status"] == "filtered_score"
    assert by_text["visible passage"]["keyword_score"] is None


def test_capability_payload_advertises_document_browsing_v2() -> None:
    from octop.api.routers import knowledge_bases

    server = SimpleNamespace(services=_services())
    payload = knowledge_bases._capability_payload(server)
    assert payload["document_browsing_v2"] is True


def test_static_document_routes_precede_dynamic_doc_id_routes_and_openapi() -> None:
    from fastapi import FastAPI

    from octop.api.routers import knowledge_bases

    paths = [getattr(route, "path", "") for route in knowledge_bases.router.routes]
    nav_idx = paths.index("/knowledge-bases/{kb_id}/documents/navigation")
    batch_idx = paths.index("/knowledge-bases/{kb_id}/documents/batch")
    dynamic_indices = [idx for idx, path in enumerate(paths) if "/documents/{doc_id}" in path]
    assert dynamic_indices
    assert nav_idx < min(dynamic_indices)
    assert batch_idx < min(dynamic_indices)

    app = FastAPI()
    app.include_router(knowledge_bases.router, prefix="/api", tags=["knowledge-bases"])
    schema = app.openapi()
    assert "/api/knowledge-bases/{kb_id}/documents" in schema["paths"]
    assert "/api/knowledge-bases/{kb_id}/documents/navigation" in schema["paths"]
    assert "/api/knowledge-bases/{kb_id}/documents/batch" in schema["paths"]
    list_params = {
        p["name"]
        for p in schema["paths"]["/api/knowledge-bases/{kb_id}/documents"]["get"]["parameters"]
    }
    assert {"prefix", "limit", "after_id", "kind", "include_excerpt"}.issubset(list_params)


def test_document_batch_body_validates_limits_before_dedup() -> None:
    from pydantic import ValidationError

    from octop.api.routers import knowledge_bases

    with pytest.raises(ValidationError):
        knowledge_bases.DocumentBatchBody(ids=[], view="metadata")
    with pytest.raises(ValidationError):
        knowledge_bases.DocumentBatchBody(ids=["d1"] * 101, view="status")
    with pytest.raises(ValidationError):
        knowledge_bases.DocumentBatchBody(ids=["  "], view="excerpt")
    with pytest.raises(ValidationError):
        knowledge_bases.DocumentBatchBody(ids=["d1"], view="raw")  # type: ignore[arg-type]

    ok = knowledge_bases.DocumentBatchBody(ids=["d2", "d1", "d2"], view="metadata")
    assert ok.ids == ["d2", "d1", "d2"]


@pytest.mark.asyncio
async def test_list_documents_rejects_pagination_without_prefix_or_limit() -> None:
    from fastapi import HTTPException

    from octop.api.routers import knowledge_bases

    server = SimpleNamespace(services=_services())
    user = SimpleNamespace(id=1, is_admin=False)

    for kwargs in (
        {"prefix": None, "limit": 10, "after_id": None, "kind": None},
        {"prefix": None, "after_id": "d1", "limit": 10, "kind": None},
        {"prefix": None, "limit": None, "after_id": None, "kind": "folders"},
        {"prefix": "", "after_id": "d1", "limit": None, "kind": None},
        {"prefix": "", "after_id": "   ", "limit": 10, "kind": None},
    ):
        with pytest.raises(HTTPException) as exc_info:
            await knowledge_bases.list_documents(
                "kb-1",
                request=_request(),
                include_excerpt=True,
                server=server,
                user=user,
                **kwargs,  # type: ignore[arg-type]
            )
        assert exc_info.value.status_code == 422


def test_list_documents_search_in_subtree(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    from octop.api.routers import knowledge_bases
    from octop.infra.db.migrate import run_migrations
    from octop.infra.db.pool import SqlitePool
    from octop.infra.db.repos.knowledge import KnowledgeRepo
    from octop.infra.db.repos.users import UserRepo

    monkeypatch.setenv("OCTOP_HOME", str(tmp_path))
    pool = SqlitePool(tmp_path / "octop.db")
    run_migrations(pool)
    owner = UserRepo(pool).create(username="owner", password_hash="h", role="user")
    repo = KnowledgeRepo(pool)
    kb = repo.create_base(owner_user_id=owner, name="Test")
    for path, status in (
        ("docs/A%_report.txt", "failed"),
        ("docs/Bxyreport.txt", "failed"),
        ("docs/sub/C%_report.txt", "failed"),
        ("docs/sub/D%_report.txt", "ready"),
        ("outside/E%_report.txt", "failed"),
    ):
        repo.create_document(
            kb_id=kb.id,
            filename=path.split("/")[-1],
            path=path,
            status=status,
            byte_size=1,
            content_type="text/plain",
        )

    app = FastAPI()
    app.include_router(knowledge_bases.router, prefix="/api")
    app.dependency_overrides[knowledge_bases.get_server] = lambda: SimpleNamespace(
        services=_services(knowledge_repo=repo)
    )
    app.dependency_overrides[knowledge_bases.current_user] = lambda: SimpleNamespace(
        id=owner, is_admin=False
    )
    url = f"/api/knowledge-bases/{kb.id}/documents"
    with TestClient(app) as client:
        params = {
            "prefix": "docs",
            "q": " %_REPORT ",
            "status": "failed",
            "limit": 1,
            "include_excerpt": False,
        }
        first = client.get(url, params=params)
        assert first.status_code == 200, first.text
        assert [d["path"] for d in first.json()] == ["docs/A%_report.txt"]
        params["after_id"] = first.json()[0]["id"]
        second = client.get(url, params=params)
        assert [d["path"] for d in second.json()] == ["docs/sub/C%_report.txt"]
        assert client.get(url, params={**params, "prefix": "outside"}).status_code == 409
        assert client.get(url, params={**params, "status": "ready"}).status_code == 409
        for invalid in (
            {"q": "report"},
            {"status": "failed"},
            {"prefix": "", "q": "a" * 201},
            {"prefix": "", "status": "invalid"},
            {"prefix": "", "kind": "folders", "q": "docs"},
        ):
            assert client.get(url, params=invalid).status_code == 422


def test_blobs_exists_many_local_does_not_mkdir_and_normalizes_suffix(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from octop.infra.knowledge.blobs import KnowledgeBlobs

    monkeypatch.setenv("OCTOP_HOME", str(tmp_path))
    blobs = KnowledgeBlobs(None)
    missing_doc = _Document(id="d1", kb_id="kb-fresh", filename="REPORT.PDF")
    folder = _Document(id="f1", kb_id="kb-fresh", filename="dir", is_dir=True)

    got = blobs.exists_many([missing_doc, folder])
    assert got == {"d1": False, "f1": False}
    assert not (tmp_path / "knowledge" / "kb-fresh").exists()

    # New originals have no suffix. Old uploads still normalize the suffix.
    missing_doc.blob_key = "kb-fresh/blobs/d1"
    blobs.write("kb-fresh", "d1", "REPORT.PDF", b"%PDF")
    assert blobs.exists_many([missing_doc, folder]) == {"d1": True, "f1": False}
    old = _Document(id="old", kb_id="kb-fresh", filename="REPORT.PDF")
    legacy = tmp_path / "knowledge" / "kb-fresh" / "docs" / "old.pdf"
    legacy.parent.mkdir()
    legacy.write_bytes(b"%PDF")
    assert blobs.exists_many([old, missing_doc]) == {"old": True, "d1": True}


def test_blobs_exists_many_postgres_batches_path_only_handles_missing_legacy_and_errors(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from contextlib import contextmanager

    from octop.config import DatabaseConfig
    from octop.infra.db import file_store
    from octop.infra.knowledge import blobs as blobs_module

    monkeypatch.setattr(
        file_store,
        "open_postgres_files",
        lambda *_a, **_k: (_ for _ in ()).throw(
            AssertionError("PostgresBackend must not be initialized during batch has_original")
        ),
    )

    db_cfg = DatabaseConfig(driver="postgresql", host="localhost", database="octop")
    docs = [
        _Document(id="d1", kb_id="kb1", filename="REPORT.PDF"),
        _Document(id="d2", kb_id="kb1", filename="notes.md"),
        _Document(id="f1", kb_id="kb1", filename="folder", is_dir=True),
    ]

    # 1. Normal path query: 1 borrow, 1 SELECT path, 0 download_files.
    queries: list[tuple[str, object]] = []
    borrows = 0

    class _NormalPool:
        dialect = "postgresql"

        @contextmanager
        def connect(self):
            nonlocal borrows
            borrows += 1

            class _Conn:
                def execute(self, sql: str, params=None):
                    queries.append((sql, params))
                    return SimpleNamespace(fetchall=lambda: [("kb1/docs/d1.pdf",)])

            yield SimpleNamespace(_conn=_Conn())

    pg_blobs = blobs_module.KnowledgeBlobs(db_cfg, pool=_NormalPool())  # type: ignore[arg-type]
    assert pg_blobs.exists_many(docs) == {"d1": True, "d2": False, "f1": False}
    assert borrows == 1
    assert len(queries) == 1
    assert queries[0][0] == "SELECT path FROM public.knowledge_files WHERE path = ANY(%s)"
    assert queries[0][1] == (["kb1/docs/d1.pdf", "kb1/docs/d2.md"],)

    # Folder-only / empty list borrows 0 connections.
    assert pg_blobs.exists_many([docs[2]]) == {"f1": False}
    assert pg_blobs.exists_many([]) == {}
    assert borrows == 1

    # 2. Missing table (42P01) with no legacy table -> all False.
    class _MissingTablePool:
        dialect = "postgresql"

        @contextmanager
        def connect(self):
            class _Conn:
                def execute(self, sql: str, params=None):
                    if "to_regclass" in sql:
                        return SimpleNamespace(fetchone=lambda: (None,))
                    err = RuntimeError("relation public.knowledge_files does not exist")
                    err.sqlstate = "42P01"  # type: ignore[attr-defined]
                    raise err

                def rollback(self) -> None:
                    pass

            yield SimpleNamespace(_conn=_Conn())

    missing_blobs = blobs_module.KnowledgeBlobs(db_cfg, pool=_MissingTablePool())  # type: ignore[arg-type]
    assert missing_blobs.exists_many(docs) == {"d1": False, "d2": False, "f1": False}

    # 3. Missing table (42P01) WITH legacy octop_knowledge.files -> read through without DDL.
    adopted_called = False

    def _fake_adopt(_conn: object) -> None:
        nonlocal adopted_called
        adopted_called = True

    monkeypatch.setattr(file_store, "_adopt_legacy_content_tables", _fake_adopt)

    class _LegacyPool:
        dialect = "postgresql"

        @contextmanager
        def connect(self):
            class _Conn:
                def execute(self, sql: str, params=None):
                    if "to_regclass" in sql:
                        return SimpleNamespace(fetchone=lambda: ("octop_knowledge.files",))
                    if "public.knowledge_files" in sql:
                        err = RuntimeError("relation public.knowledge_files does not exist")
                        err.sqlstate = "42P01"  # type: ignore[attr-defined]
                        raise err
                    return SimpleNamespace(fetchall=lambda: [("kb1/docs/d1.pdf",)])

                def rollback(self) -> None:
                    pass

                def commit(self) -> None:
                    pass

            yield SimpleNamespace(_conn=_Conn())

    legacy_blobs = blobs_module.KnowledgeBlobs(db_cfg, pool=_LegacyPool())  # type: ignore[arg-type]
    assert legacy_blobs.exists_many(docs) == {"d1": True, "d2": False, "f1": False}
    assert adopted_called is False

    # 4. Real connection/operational error must propagate, never mark originals missing.
    class _BrokenPool:
        dialect = "postgresql"

        @contextmanager
        def connect(self):
            raise ConnectionError("postgres unreachable")
            yield  # pragma: no cover

    broken_blobs = blobs_module.KnowledgeBlobs(db_cfg, pool=_BrokenPool())  # type: ignore[arg-type]
    with pytest.raises(ConnectionError, match="postgres unreachable"):
        broken_blobs.exists_many(docs)


@pytest.mark.asyncio
async def test_read_endpoints_do_not_swallow_metadata_or_auth_errors(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from octop.api.routers import knowledge_bases

    def _boom(*_a: object, **_k: object) -> object:
        raise RuntimeError("control-plane sqlite I/O error")

    service = SimpleNamespace(
        list_documents_view=_boom,
        batch_documents=_boom,
        list_navigation_documents=_boom,
    )
    server = SimpleNamespace(services=_services())
    user = SimpleNamespace(id=1, is_admin=False)
    monkeypatch.setattr(knowledge_bases, "_knowledge_service", lambda _server: service)

    with pytest.raises(OctopError) as list_err:
        await knowledge_bases.list_documents(
            "kb-1",
            request=_request(),
            prefix="",
            limit=40,
            after_id=None,
            kind=None,
            include_excerpt=False,
            server=server,
            user=user,
        )
    assert list_err.value.code == ErrorCode.INTERNAL_ERROR

    with pytest.raises(OctopError) as batch_err:
        await knowledge_bases.batch_documents(
            "kb-1",
            body=knowledge_bases.DocumentBatchBody(ids=["d1"], view="metadata"),
            request=_request(),
            server=server,
            user=user,
        )
    assert batch_err.value.code == ErrorCode.INTERNAL_ERROR

    with pytest.raises(OctopError) as nav_err:
        await knowledge_bases.list_document_navigation(
            "kb-1",
            request=_request(),
            server=server,
            user=user,
        )
    assert nav_err.value.code == ErrorCode.INTERNAL_ERROR


@pytest.mark.asyncio
async def test_graph_build_post_batches_writes_off_the_loop(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from fastapi import FastAPI
    from httpx import ASGITransport, AsyncClient

    from octop.api.routers import knowledge_bases
    from octop.infra.knowledge import graph
    from octop.infra.knowledge.graph_store import (
        STATUS_PENDING,
        STATUS_READY,
        SqliteKnowledgeGraphStore,
    )

    monkeypatch.setenv("OCTOP_HOME", str(tmp_path))
    server = SimpleNamespace(services=_services())
    store = SqliteKnowledgeGraphStore("kb")
    store.mark_document("done", STATUS_READY)
    store.mark_document("stale", STATUS_READY)
    loop = asyncio.get_running_loop()
    main = threading.get_ident()
    scheduled = []
    writes = []
    connect = SqliteKnowledgeGraphStore._connect

    def writer(self: SqliteKnowledgeGraphStore) -> object:
        writes.append(threading.get_ident())
        return connect(self)

    def schedule(_services: object, kb: str, doc: str) -> None:
        assert asyncio.get_running_loop() is loop
        scheduled.append((kb, doc))

    monkeypatch.setattr(SqliteKnowledgeGraphStore, "_connect", writer)
    monkeypatch.setattr(graph, "enqueue_document_graph", schedule)
    monkeypatch.setattr(knowledge_bases, "assert_knowledge_usable", lambda *_: None)
    monkeypatch.setattr(
        knowledge_bases,
        "_knowledge_service",
        lambda _: SimpleNamespace(graph_build_targets=lambda *_a, **_kw: ["done", "new1", "new2"]),
    )
    app = FastAPI()
    app.include_router(knowledge_bases.router, prefix="/api")
    app.dependency_overrides[knowledge_bases.get_server] = lambda: server
    app.dependency_overrides[knowledge_bases._knowledge_writer] = lambda: SimpleNamespace(
        id=1, is_admin=False
    )
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        response = await client.post("/api/knowledge-bases/kb/graph/build")
    assert response.status_code == 200
    assert response.json() == {"enqueued": 2}
    assert len(writes) == 1 and main not in writes
    assert scheduled == [("kb", "new1"), ("kb", "new2")]
    assert {doc: state.status for doc, state in store.document_states().items()} == {
        "done": STATUS_READY,
        "new1": STATUS_PENDING,
        "new2": STATUS_PENDING,
    }
