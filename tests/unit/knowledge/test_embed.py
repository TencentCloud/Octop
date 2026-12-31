from __future__ import annotations

import json
import math
import threading
from types import SimpleNamespace

import httpx
import pytest

from octop.infra.knowledge import embed


def test_remote_embedding_routes_to_provider_embeddings_endpoint(monkeypatch) -> None:
    provider = SimpleNamespace(base_url="https://example.test/v1/", api_key="secret")
    services = SimpleNamespace(
        settings_repo=SimpleNamespace(
            get=lambda key: {
                "knowledge_embedding_backend": "remote",
                "knowledge_embedding_model": "embed-1",
                "knowledge_embedding_provider_id": "7",
            }.get(key)
        ),
        provider_repo=SimpleNamespace(
            get=lambda provider_id: provider if provider_id == 7 else None
        ),
    )
    captured = {}

    class Response:
        def raise_for_status(self):
            return None

        def json(self):
            return {"data": [{"index": 0, "embedding": [1.0, 2.0]}]}

    class Client:
        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return None

        def post(self, url, *, headers, json):
            captured.update(url=url, headers=headers, json=json)
            return Response()

    monkeypatch.setattr(embed.httpx, "Client", lambda **_kwargs: Client())

    assert embed.embed_knowledge_texts(services, ["hello"]) == [[1.0, 2.0]]
    assert captured["url"] == "https://example.test/v1/embeddings"
    assert captured["json"] == {"model": "embed-1", "input": ["hello"]}
    assert captured["headers"]["Authorization"] == "Bearer secret"


def test_remote_embedding_merges_provider_extra_headers(monkeypatch) -> None:
    provider = SimpleNamespace(
        base_url="https://example.test/v1/",
        api_key="secret",
        extra_json='{"headers": {"X-Custom": "1"}}',
    )
    services = SimpleNamespace(
        settings_repo=SimpleNamespace(
            get=lambda key: {
                "knowledge_embedding_backend": "remote",
                "knowledge_embedding_model": "embed-1",
                "knowledge_embedding_provider_id": "7",
            }.get(key)
        ),
        provider_repo=SimpleNamespace(
            get=lambda provider_id: provider if provider_id == 7 else None
        ),
    )
    captured = {}

    class Response:
        def raise_for_status(self):
            return None

        def json(self):
            return {"data": [{"index": 0, "embedding": [0.5]}]}

    class Client:
        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return None

        def post(self, url, *, headers, json):
            captured.update(url=url, headers=headers, json=json)
            return Response()

    monkeypatch.setattr(embed.httpx, "Client", lambda **_kwargs: Client())

    assert embed.embed_knowledge_texts(services, ["hello"]) == [[0.5]]
    assert captured["headers"]["Authorization"] == "Bearer secret"
    assert captured["headers"]["X-Custom"] == "1"


def test_remote_embedding_batches_large_input(monkeypatch) -> None:
    provider = SimpleNamespace(base_url="https://example.test/v1/", api_key="secret")
    services = SimpleNamespace(
        settings_repo=SimpleNamespace(
            get=lambda key: {
                "knowledge_embedding_backend": "remote",
                "knowledge_embedding_model": "embed-1",
                "knowledge_embedding_provider_id": "7",
            }.get(key)
        ),
        provider_repo=SimpleNamespace(
            get=lambda provider_id: provider if provider_id == 7 else None
        ),
    )
    calls: list[dict] = []
    # Require all three requests to overlap, and the last batch to arrive
    # before the first, regardless of the request scheduling order.
    started = threading.Barrier(3, timeout=5)
    last = threading.Event()

    class Response:
        def __init__(self, batch: list[str]) -> None:
            # One embedding per input, tagged with the input's global position.
            self._data = [
                {"index": index, "embedding": [float(t.split("-")[1])]}
                for index, t in enumerate(batch)
            ]

        def raise_for_status(self):
            return None

        def json(self):
            return {"data": self._data}

    class Client:
        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return None

        def post(self, url, *, headers, json):
            started.wait()
            if json["input"][0] == "chunk-0":
                assert last.wait(5)
            calls.append({"url": url, "json": json})
            if json["input"][0] == "chunk-40":
                last.set()
            return Response(json["input"])

    monkeypatch.setattr(embed.httpx, "Client", lambda **_kwargs: Client())

    texts = [f"chunk-{i}" for i in range(45)]
    result = embed.embed_knowledge_texts(services, texts)

    # AssertiveProviders cap at 20 -> 45 inputs => 3 requests (20/20/5).
    assert len(calls) == 3
    calls.sort(key=lambda call: texts.index(call["json"]["input"][0]))
    assert calls[0]["json"]["input"] == texts[0:20]
    assert calls[1]["json"]["input"] == texts[20:40]
    assert calls[2]["json"]["input"] == texts[40:45]
    # Merged vectors stay aligned with input order.
    assert len(result) == 45
    assert result == [[float(i)] for i in range(45)]


@pytest.mark.parametrize("status", [429, 500, 502, 503, 504])
def test_remote_embedding_retries_transient_errors_with_bounded_delay(monkeypatch, status) -> None:
    delays = []
    monkeypatch.setattr(embed.time, "sleep", delays.append)
    attempts = 0

    def respond(request):
        nonlocal attempts
        attempts += 1
        if attempts == 1:
            return httpx.Response(status, headers={"Retry-After": "600"})
        if attempts == 2:
            raise httpx.ReadTimeout("transient", request=request)
        return httpx.Response(200, json={"data": [{"index": 0, "embedding": [1.0]}]})

    with httpx.Client(transport=httpx.MockTransport(respond)) as client:
        assert embed._embed_remote_batched(client, "https://example.test", {}, "model", ["a"]) == [
            [1.0]
        ]
    assert attempts == 3
    assert delays == [10.0, 1.0]


@pytest.mark.parametrize("status", [400, 401, 403, 404, 503])
def test_remote_embedding_fails_fast_or_stops_after_three_attempts(monkeypatch, status) -> None:
    delays = []
    monkeypatch.setattr(embed.time, "sleep", delays.append)
    transport = httpx.MockTransport(lambda _: httpx.Response(status))
    with httpx.Client(transport=transport) as client, pytest.raises(httpx.HTTPStatusError):
        embed._embed_remote_batched(client, "https://example.test", {}, "model", ["a"])
    assert delays == ([0.5, 1.0] if status == 503 else [])


def test_remote_embedding_restores_order_from_response_indexes(monkeypatch) -> None:
    provider = SimpleNamespace(base_url="https://example.test/v1/", api_key="secret")
    services = SimpleNamespace(
        settings_repo=SimpleNamespace(
            get=lambda key: {
                "knowledge_embedding_backend": "remote",
                "knowledge_embedding_model": "embed-1",
                "knowledge_embedding_provider_id": "7",
            }.get(key)
        ),
        provider_repo=SimpleNamespace(
            get=lambda provider_id: provider if provider_id == 7 else None
        ),
    )

    class Response:
        def raise_for_status(self):
            return None

        def json(self):
            return {
                "data": [
                    {"index": 1, "embedding": [20.0]},
                    {"index": 0, "embedding": [10.0]},
                ]
            }

    class Client:
        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return None

        def post(self, url, *, headers, json):
            return Response()

    monkeypatch.setattr(embed.httpx, "Client", lambda **_kwargs: Client())

    assert embed.embed_knowledge_texts(services, ["first", "second"]) == [[10.0], [20.0]]


def test_remote_embedding_rejects_duplicate_response_indexes() -> None:
    class Response:
        def raise_for_status(self):
            return None

        def json(self):
            return {
                "data": [
                    {"index": 0, "embedding": [10.0]},
                    {"index": 0, "embedding": [20.0]},
                ]
            }

    class Client:
        def post(self, url, *, headers, json):
            return Response()

    with pytest.raises(RuntimeError, match="duplicate index"):
        embed._embed_remote_batched(
            Client(), "https://example.test/v1", {}, "embed-1", ["first", "second"]
        )


class _VectorClient:
    """Answer each batch with the next vectors from ``vectors``, in input order."""

    def __init__(self, vectors: list[list[float]]) -> None:
        self._vectors = list(vectors)

    def post(self, url, *, headers, json):
        data = [
            {"index": index, "embedding": self._vectors.pop(0)}
            for index in range(len(json["input"]))
        ]
        return SimpleNamespace(raise_for_status=lambda: None, json=lambda: {"data": data})


@pytest.mark.parametrize(
    ("vectors", "message"),
    [
        ([[1.0, 0.0], [1.0, 0.0, 0.0]], "inconsistent dimensions"),
        ([[1.0, 0.0]] * 20 + [[1.0, 0.0, 0.0]], "inconsistent dimensions"),
        ([[], []], "inconsistent dimensions"),
        ([[1.0, 0.0], []], "inconsistent dimensions"),
        ([[1.0, math.nan]], "non-finite values"),
        ([[True]], "non-finite values"),
        ([[1.0, 0.0], [math.inf, 0.0]], "non-finite values"),
        ([[1.0, 0.0]] * 20 + [[-math.inf, 0.0]], "non-finite values"),
    ],
)
def test_remote_embedding_rejects_malformed_vectors(
    vectors: list[list[float]], message: str
) -> None:
    texts = [f"chunk-{i}" for i in range(len(vectors))]

    with pytest.raises(RuntimeError, match=message):
        embed._embed_remote_batched(
            _VectorClient(vectors), "https://example.test/v1", {}, "embed-1", texts
        )


@pytest.mark.parametrize(
    ("base", "model"),
    [
        ("https://ark.cn-beijing.volces.com/api/v3/", "doubao-embedding-vision-251215"),
        ("https://example.test/v3/embeddings/multimodal/", "ep-example"),
    ],
)
def test_ark_embeds_one_text_per_request_and_preserves_order(base, model) -> None:
    texts = [f"chunk-{n}" for n in range(21)]
    last = threading.Event()

    def respond(request):
        assert request.url.path.endswith("/v3/embeddings/multimodal")
        body = json.loads(request.content)
        assert body["model"] == model
        (item,) = body["input"]
        assert item["type"] == "text"
        index = texts.index(item["text"])
        if index == 0:
            assert last.wait(timeout=5)
        elif index == 1:
            last.set()
        return httpx.Response(200, json={"data": {"embedding": [float(index)]}})

    with httpx.Client(transport=httpx.MockTransport(respond)) as client:
        vectors = embed._embed_remote_batched(client, base, {}, model, texts)
    assert vectors == [[float(i)] for i in range(len(texts))]


@pytest.mark.parametrize(
    ("base", "model"),
    [
        ("https://ark.cn-beijing.volces.com/api/v3", "doubao-embedding-large"),
        ("https://ark.cn-beijing.volces.com/api/coding/v3", "doubao-embedding-vision"),
        ("https://example.test/v1", "doubao-embedding-vision-251215"),
    ],
)
def test_openai_compatible_doubao_models_retain_text_batching(base, model) -> None:
    def respond(request):
        assert str(request.url) == f"{base}/embeddings"
        assert json.loads(request.content) == {"model": model, "input": ["a", "b"]}
        data = [{"index": 0, "embedding": [1]}, {"index": 1, "embedding": [2]}]
        return httpx.Response(200, json={"data": data})

    with httpx.Client(transport=httpx.MockTransport(respond)) as client:
        assert embed._embed_remote_batched(client, base, {}, model, ["a", "b"]) == [[1], [2]]
