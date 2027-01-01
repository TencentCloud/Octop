"""Tests for encrypted multi-provider media-generation settings."""

from __future__ import annotations

from pathlib import Path

import httpx
import pytest

from octop.infra.agents.settings.media_generation import (
    DEFAULT_PROVIDER_ID,
    MediaGenerationSettingsStore,
    MediaProviderUpdate,
    fetch_media_provider_models,
    verify_media_credentials,
)
from octop.infra.connectors.crypto import encrypt_credentials
from octop.infra.db.migrate import run_migrations
from octop.infra.db.pool import SqlitePool
from octop.infra.db.repos.secrets import SecretRepo
from octop.infra.db.repos.settings import SettingsRepo


@pytest.fixture
def store(
    tmp_path: Path,
) -> tuple[MediaGenerationSettingsStore, SettingsRepo, SecretRepo]:
    db = SqlitePool(tmp_path / "octop.db")
    run_migrations(db)
    settings = SettingsRepo(db)
    secrets = SecretRepo(db)
    return (
        MediaGenerationSettingsStore(
            settings_repo=settings,
            secret_repo=secrets,
        ),
        settings,
        secrets,
    )


def _provider(
    provider_id: str,
    provider: str,
    *,
    api_key: str | None = None,
    image_enabled: bool = True,
    video_enabled: bool = True,
    three_d_enabled: bool = False,
    three_d_model: str | None = None,
) -> MediaProviderUpdate:
    defaults = {
        "volcengine": (
            "https://ark.cn-beijing.volces.com/api/v3",
            "seedream-test",
            "seedance-test",
            "",
        ),
        "dashscope": (
            "https://dashscope.aliyuncs.com/api/v1",
            "wan-image-test",
            "wan-video-test",
            "",
        ),
        "tencent-tokenhub": (
            "https://tokenhub.tencentmaas.com/v1",
            "hy-image-v3.5-preview",
            "hy-video-v1.5",
            "hy-3d-3.6",
        ),
        "openai-compatible": (
            "http://127.0.0.1:8000/v1",
            "gpt-image-1",
            "wan2.2-t2v",
            "",
        ),
    }
    base_url, image_model, video_model, default_3d = defaults[provider]
    return MediaProviderUpdate(
        id=provider_id,
        provider=provider,  # type: ignore[arg-type]
        display_name=provider_id,
        enabled=True,
        base_url=base_url,
        image_enabled=image_enabled,
        video_enabled=video_enabled,
        three_d_enabled=three_d_enabled,
        image_model=image_model,
        video_model=video_model,
        three_d_model=default_3d if three_d_model is None else three_d_model,
        api_key=api_key,
    )


def test_media_generation_settings_encrypt_keys_and_build_routes(
    store: tuple[MediaGenerationSettingsStore, SettingsRepo, SecretRepo],
) -> None:
    media, settings, secrets = store
    view = media.save(
        enabled=True,
        providers=[
            _provider(
                "ark-image",
                "volcengine",
                api_key="ark-secret-test",
                video_enabled=False,
            ),
            _provider(
                "wan-video",
                "dashscope",
                api_key="dashscope-secret-test",
                image_enabled=False,
            ),
        ],
        default_image_provider="ark-image",
        default_video_provider="wan-video",
    )

    assert view.configured is True
    assert [item.api_key_set for item in view.providers] == [True, True]
    assert media.api_key("ark-image") == "ark-secret-test"
    assert media.api_key("wan-video") == "dashscope-secret-test"
    raw = secrets.get("media_generation_credentials_v2")
    assert raw is not None
    assert b"ark-secret-test" not in raw
    assert b"dashscope-secret-test" not in raw
    assert "secret-test" not in (settings.get("media_generation_config_v2") or "")

    config = media.harness_config()
    assert config is not None
    assert config.default_image_provider == "ark-image"
    assert config.default_video_provider == "wan-video"
    assert [item.id for item in config.providers] == ["ark-image", "wan-video"]
    assert [item.provider for item in config.providers] == ["volcengine", "dashscope"]


def test_legacy_ark_settings_are_exposed_as_default_provider(
    store: tuple[MediaGenerationSettingsStore, SettingsRepo, SecretRepo],
) -> None:
    media, settings, secrets = store
    settings.set("media_generation_enabled", "true")
    settings.set("media_generation_image_enabled", "true")
    settings.set("media_generation_video_enabled", "false")
    settings.set("media_generation_image_model", "legacy-seedream")
    secrets.get_or_create(
        "media_generation_credentials",
        lambda: encrypt_credentials(secrets, {"api_key": "legacy-ark-key"}),
    )

    view = media.load()

    assert view.enabled is True
    assert view.default_image_provider == DEFAULT_PROVIDER_ID
    assert view.default_video_provider is None
    assert len(view.providers) == 1
    assert view.providers[0].provider == "volcengine"
    assert view.providers[0].image_model == "legacy-seedream"
    assert view.providers[0].api_key_set is True
    assert media.api_key(DEFAULT_PROVIDER_ID) == "legacy-ark-key"


def test_disabled_media_generation_does_not_build_harness_config(
    store: tuple[MediaGenerationSettingsStore, SettingsRepo, SecretRepo],
) -> None:
    media, _, _ = store
    media.save(
        enabled=False,
        providers=[_provider("ark-main", "volcengine")],
        default_image_provider="ark-main",
        default_video_provider="ark-main",
    )

    assert media.harness_config() is None


@pytest.mark.parametrize(
    ("provider", "base_url", "expected_url"),
    [
        (
            "volcengine",
            "https://ark.cn-beijing.volces.com/api/v3",
            "https://ark.cn-beijing.volces.com/ping",
        ),
        (
            "dashscope",
            "https://dashscope.aliyuncs.com/api/v1",
            "https://dashscope.aliyuncs.com/api/v1/models?page_no=1&page_size=1",
        ),
        (
            "minimax",
            "https://api.minimax.cn",
            "https://api.minimax.cn/v1/models",
        ),
        (
            "tencent-tokenhub",
            "https://tokenhub.tencentmaas.com/v1",
            "https://tokenhub.tencentmaas.com/v1/models",
        ),
        (
            "openai-compatible",
            "http://127.0.0.1:8000",
            "http://127.0.0.1:8000/v1/models",
        ),
        (
            "openai-compatible",
            "http://10.0.0.5:9000/custom/v1",
            "http://10.0.0.5:9000/custom/v1/models",
        ),
    ],
)
@pytest.mark.asyncio
async def test_verify_media_credentials_uses_provider_probe(
    provider: str,
    base_url: str,
    expected_url: str,
) -> None:
    seen: dict[str, str | None] = {}

    def handler(request: httpx.Request) -> httpx.Response:
        seen["url"] = str(request.url)
        seen["auth"] = request.headers.get("Authorization")
        return httpx.Response(200, json={"data": []})

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        result = await verify_media_credentials(
            provider,  # type: ignore[arg-type]
            "provider-test-key",
            base_url=base_url,
            client=client,
        )

    assert result == {"ok": True}
    assert seen == {
        "url": expected_url,
        "auth": "Bearer provider-test-key",
    }


def test_tencent_tokenhub_three_d_settings_and_non_3d_rejection(
    store: tuple[MediaGenerationSettingsStore, SettingsRepo, SecretRepo],
) -> None:
    import importlib

    from octop.infra.errors import OctopError

    media, _, _ = store
    with pytest.raises(OctopError, match="does not support 3D generation"):
        media.save(
            enabled=True,
            providers=[
                _provider(
                    "ark-3d",
                    "volcengine",
                    api_key="ark-key",
                    three_d_enabled=True,
                    three_d_model="hy-3d-3.6",
                )
            ],
            default_image_provider="ark-3d",
            default_video_provider="ark-3d",
            default_three_d_provider="ark-3d",
        )

    view = media.save(
        enabled=True,
        providers=[
            _provider(
                "tokenhub-main",
                "tencent-tokenhub",
                api_key="tokenhub-secret-test",
                image_enabled=False,
                video_enabled=False,
                three_d_enabled=True,
            )
        ],
        default_image_provider=None,
        default_video_provider=None,
        default_three_d_provider="tokenhub-main",
    )

    assert view.configured is True
    assert view.default_three_d_provider == "tokenhub-main"
    assert view.providers[0].three_d_enabled is True
    assert view.providers[0].three_d_model == "hy-3d-3.6"
    assert media.api_key("tokenhub-main") == "tokenhub-secret-test"

    media_mod = importlib.import_module("octop_harness.media")
    supported = set(getattr(media_mod, "BUILTIN_MEDIA_PROVIDERS", ()))
    config = media.harness_config()
    if "tencent-tokenhub" in supported:
        assert config is not None
        assert getattr(config, "default_three_d_provider", None) == "tokenhub-main"
        assert config.providers[0].provider == "tencent-tokenhub"
        assert getattr(config.providers[0], "three_d_model", "") == "hy-3d-3.6"
    else:
        assert config is None


@pytest.mark.asyncio
async def test_verify_media_credentials_surfaces_tokenhub_error_envelope() -> None:
    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"error": {"code": "1002", "message": "Invalid API key"}})

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        result = await verify_media_credentials(
            "tencent-tokenhub",
            "bad-key",
            base_url="https://tokenhub.tencentmaas.com/v1",
            client=client,
        )

    assert result == {"ok": False, "error": "Invalid API key"}


def test_openai_compatible_allows_http_and_optional_api_key_while_cloud_requires_https(
    store: tuple[MediaGenerationSettingsStore, SettingsRepo, SecretRepo],
) -> None:
    import importlib

    from octop.infra.errors import OctopError

    media, _, _ = store
    with pytest.raises(OctopError, match="must be an HTTPS URL"):
        media.save(
            enabled=True,
            providers=[
                MediaProviderUpdate(
                    id="ark-http",
                    provider="volcengine",
                    display_name="Ark HTTP",
                    enabled=True,
                    base_url="http://127.0.0.1:8000/api/v3",
                    image_enabled=True,
                    video_enabled=False,
                    image_model="seedream-test",
                    video_model="",
                    api_key="ark-key",
                )
            ],
            default_image_provider="ark-http",
            default_video_provider=None,
        )

    view = media.save(
        enabled=True,
        providers=[
            _provider(
                "local-video",
                "openai-compatible",
                api_key=None,
                image_enabled=False,
                video_enabled=True,
            )
        ],
        default_image_provider=None,
        default_video_provider="local-video",
    )

    assert view.configured is True
    assert view.default_video_provider == "local-video"
    assert view.providers[0].api_key_set is False
    assert view.providers[0].configured is True

    media_mod = importlib.import_module("octop_harness.media")
    supported = set(getattr(media_mod, "BUILTIN_MEDIA_PROVIDERS", ()))
    config = media.harness_config()
    if "openai-compatible" in supported:
        assert config is not None
        assert config.default_video_provider == "local-video"
        assert config.providers[0].provider == "openai-compatible"
        assert config.providers[0].api_key == ""
        assert config.providers[0].base_url == "http://127.0.0.1:8000/v1"
    else:
        assert config is None


@pytest.mark.asyncio
async def test_openai_compatible_verify_and_fetch_models_without_key() -> None:
    seen_auth: list[str | None] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen_auth.append(request.headers.get("Authorization"))
        assert str(request.url) == "http://127.0.0.1:8000/v1/models"
        return httpx.Response(
            200,
            json={
                "data": [
                    {"id": "wan2.2-t2v-local"},
                    {"id": "flux-dev"},
                    {"id": "custom-selfhosted-gen"},
                    {"id": "gpt-4o"},
                ]
            },
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        probe = await verify_media_credentials(
            "openai-compatible",
            "",
            base_url="http://127.0.0.1:8000",
            client=client,
        )
        models = await fetch_media_provider_models(
            "openai-compatible",
            "",
            base_url="http://127.0.0.1:8000",
            client=client,
        )

    assert probe == {"ok": True}
    assert seen_auth == [None, None]
    assert models["ok"] is True
    assert "wan2.2-t2v-local" in models["video_models"]  # type: ignore[operator]
    assert "custom-selfhosted-gen" in models["video_models"]  # type: ignore[operator]
    assert "flux-dev" in models["image_models"]  # type: ignore[operator]
    assert "custom-selfhosted-gen" in models["image_models"]  # type: ignore[operator]
    assert "gpt-4o" not in models["video_models"]  # type: ignore[operator]
    assert "gpt-4o" not in models["image_models"]  # type: ignore[operator]


@pytest.mark.asyncio
async def test_openai_compatible_classifies_vendor_named_image_models_correctly() -> None:
    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "data": [
                    {"id": "wan2.7-image"},
                    {"id": "wan2.6-t2i"},
                    {"id": "kling-image-v4"},
                    {"id": "vidu-image-q2"},
                    {"id": "wand-vega-image-pro"},
                    {"id": "wan2.2-t2v-local"},
                    {"id": "image-to-video-v1"},
                    {"id": "kling-video-v3"},
                ]
            },
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        models = await fetch_media_provider_models(
            "openai-compatible",
            "",
            base_url="http://127.0.0.1:8000/v1",
            client=client,
        )

    assert models["ok"] is True
    image_models = models["image_models"]
    video_models = models["video_models"]
    assert isinstance(image_models, list)
    assert isinstance(video_models, list)
    for model_id in (
        "wan2.7-image",
        "wan2.6-t2i",
        "kling-image-v4",
        "vidu-image-q2",
        "wand-vega-image-pro",
    ):
        assert model_id in image_models
        assert model_id not in video_models
    for model_id in ("wan2.2-t2v-local", "image-to-video-v1", "kling-video-v3"):
        assert model_id in video_models
        assert model_id not in image_models


@pytest.mark.asyncio
async def test_openai_compatible_openrouter_fetches_dedicated_media_model_endpoints() -> None:
    seen_urls: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen_urls.append(str(request.url))
        assert request.headers.get("Authorization") == "Bearer or-test-key"
        if request.url.path == "/api/v1/images/models":
            return httpx.Response(
                200,
                json={
                    "data": [
                        {"id": "tencent/hy-image-v3.5-preview"},
                        {"id": "bytedance-seed/seedream-5-5"},
                        {"id": "offline-image", "status": "deprecated"},
                    ]
                },
            )
        if request.url.path == "/api/v1/videos/models":
            return httpx.Response(
                200,
                json={
                    "data": [
                        {"id": "tbc/mischief-1"},
                        {"id": "bytedance/seedance-2.6"},
                    ]
                },
            )
        raise AssertionError(f"unexpected URL: {request.url}")

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        models = await fetch_media_provider_models(
            "openai-compatible",
            "or-test-key",
            base_url="https://openrouter.ai/api/v1",
            client=client,
        )

    assert set(seen_urls) == {
        "https://openrouter.ai/api/v1/images/models",
        "https://openrouter.ai/api/v1/videos/models",
    }
    assert models == {
        "ok": True,
        "image_models": [
            "bytedance-seed/seedream-5-5",
            "tencent/hy-image-v3.5-preview",
        ],
        "video_models": [
            "bytedance/seedance-2.6",
            "tbc/mischief-1",
        ],
        "three_d_models": [],
        "total_remote": 4,
    }


@pytest.mark.asyncio
async def test_openai_compatible_openrouter_partial_failure_and_auth_error() -> None:
    def partial_handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/api/v1/images/models":
            return httpx.Response(200, json={"data": [{"id": "qwen/qwen-image-3-pro"}]})
        return httpx.Response(503, json={"error": {"message": "unavailable"}})

    def auth_handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(401, json={"error": {"message": "unauthorized"}})

    def both_fail_handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(502, text="bad gateway")

    async with httpx.AsyncClient(transport=httpx.MockTransport(partial_handler)) as client:
        partial = await fetch_media_provider_models(
            "openai-compatible",
            "or-key",
            base_url="https://openrouter.ai/api/v1",
            client=client,
        )
    assert partial == {
        "ok": True,
        "image_models": ["qwen/qwen-image-3-pro"],
        "video_models": [],
        "three_d_models": [],
        "total_remote": 1,
    }

    async with httpx.AsyncClient(transport=httpx.MockTransport(auth_handler)) as client:
        auth_fail = await fetch_media_provider_models(
            "openai-compatible",
            "bad-key",
            base_url="https://openrouter.ai/api/v1",
            client=client,
        )
    assert auth_fail == {"ok": False, "error": "Media provider authentication failed"}

    async with httpx.AsyncClient(transport=httpx.MockTransport(both_fail_handler)) as client:
        both_fail = await fetch_media_provider_models(
            "openai-compatible",
            "or-key",
            base_url="https://openrouter.ai/api/v1",
            client=client,
        )
    assert both_fail == {"ok": False, "error": "Model list endpoint returned HTTP 502"}


@pytest.mark.asyncio
async def test_openai_compatible_clear_api_key_skips_stored_key_on_probe_and_fetch(
    store: tuple[MediaGenerationSettingsStore, SettingsRepo, SecretRepo],
) -> None:
    from unittest.mock import AsyncMock, patch

    media, _, _ = store
    media.save(
        enabled=True,
        providers=[
            _provider(
                "compat-keyed",
                "openai-compatible",
                api_key="old-secret-key",
                image_enabled=True,
                video_enabled=False,
            )
        ],
        default_image_provider="compat-keyed",
        default_video_provider=None,
    )
    cleared = MediaProviderUpdate(
        id="compat-keyed",
        provider="openai-compatible",
        display_name="compat-keyed",
        enabled=True,
        base_url="http://127.0.0.1:8000/v1",
        image_enabled=True,
        video_enabled=False,
        image_model="gpt-image-1",
        video_model="",
        api_key=None,
        clear_api_key=True,
    )
    with (
        patch(
            "octop.infra.agents.settings.media_generation.verify_media_credentials",
            new=AsyncMock(return_value={"ok": True}),
        ) as mock_verify,
        patch(
            "octop.infra.agents.settings.media_generation.fetch_media_provider_models",
            new=AsyncMock(return_value={"ok": True, "image_models": [], "video_models": []}),
        ) as mock_fetch,
    ):
        await media.test_connection(cleared)
        await media.fetch_models(cleared)

    assert mock_verify.await_args is not None
    assert mock_verify.await_args.args[1] == ""
    assert mock_fetch.await_args is not None
    assert mock_fetch.await_args.args[1] == ""


@pytest.mark.asyncio
async def test_fetch_models_and_probe_allow_empty_model_ids(
    store: tuple[MediaGenerationSettingsStore, SettingsRepo, SecretRepo],
) -> None:
    from unittest.mock import AsyncMock, patch

    media, _, _ = store
    draft = MediaProviderUpdate(
        id="compat-empty-models",
        provider="openai-compatible",
        display_name="OpenAI Compatible",
        enabled=True,
        base_url="http://127.0.0.1:8000/v1",
        image_enabled=True,
        video_enabled=True,
        image_model="",
        video_model="",
        api_key=None,
    )
    with (
        patch(
            "octop.infra.agents.settings.media_generation.verify_media_credentials",
            new=AsyncMock(return_value={"ok": True}),
        ) as mock_verify,
        patch(
            "octop.infra.agents.settings.media_generation.fetch_media_provider_models",
            new=AsyncMock(
                return_value={"ok": True, "image_models": ["m1"], "video_models": ["v1"]}
            ),
        ) as mock_fetch,
        patch(
            "octop.infra.agents.settings.media_generation.verify_media_model",
            new=AsyncMock(return_value={"ok": True}),
        ) as mock_test_model,
    ):
        assert await media.test_connection(draft) == {"ok": True}
        assert await media.fetch_models(draft) == {
            "ok": True,
            "image_models": ["m1"],
            "video_models": ["v1"],
        }
        image_only = MediaProviderUpdate(
            id="compat-empty-models",
            provider="openai-compatible",
            display_name="OpenAI Compatible",
            enabled=True,
            base_url="http://127.0.0.1:8000/v1",
            image_enabled=True,
            video_enabled=True,
            image_model="gpt-image-1",
            video_model="",
            api_key=None,
        )
        assert await media.test_model(image_only, kind="image") == {"ok": True}

    assert mock_verify.await_count == 1
    assert mock_fetch.await_count == 1
    assert mock_test_model.await_count == 1


def test_save_prefers_new_api_key_over_clear_api_key(
    store: tuple[MediaGenerationSettingsStore, SettingsRepo, SecretRepo],
) -> None:
    media, _, _ = store
    media.save(
        enabled=True,
        providers=[
            _provider(
                "compat-keyed",
                "openai-compatible",
                api_key="old-secret-key",
                image_enabled=True,
                video_enabled=False,
            )
        ],
        default_image_provider="compat-keyed",
        default_video_provider=None,
    )

    view = media.save(
        enabled=True,
        providers=[
            MediaProviderUpdate(
                id="compat-keyed",
                provider="openai-compatible",
                display_name="compat-keyed",
                enabled=True,
                base_url="http://127.0.0.1:8000/v1",
                image_enabled=True,
                video_enabled=False,
                image_model="gpt-image-1",
                video_model="",
                api_key="new-secret-key",
                clear_api_key=True,
            )
        ],
        default_image_provider="compat-keyed",
        default_video_provider=None,
    )

    assert view.providers[0].api_key_set is True
    assert media.api_key("compat-keyed") == "new-secret-key"

    cleared = media.save(
        enabled=True,
        providers=[
            MediaProviderUpdate(
                id="compat-keyed",
                provider="openai-compatible",
                display_name="compat-keyed",
                enabled=True,
                base_url="http://127.0.0.1:8000/v1",
                image_enabled=True,
                video_enabled=False,
                image_model="gpt-image-1",
                video_model="",
                api_key=None,
                clear_api_key=True,
            )
        ],
        default_image_provider="compat-keyed",
        default_video_provider=None,
    )
    assert cleared.providers[0].api_key_set is False
    assert media.api_key("compat-keyed") is None


@pytest.mark.asyncio
async def test_openai_compatible_filters_reasoning_and_legacy_text_models_without_overblocking() -> (
    None
):
    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "data": [
                    {"id": "o1"},
                    {"id": "o1-mini"},
                    {"id": "o1-preview"},
                    {"id": "o3"},
                    {"id": "o3-mini-2025-01-31"},
                    {"id": "o4-mini"},
                    {"id": "openai/o3-pro"},
                    {"id": "chatgpt-4o-latest"},
                    {"id": "babbage-002"},
                    {"id": "davinci-002"},
                    {"id": "codex-mini-latest"},
                    {"id": "kling-image-o1"},
                    {"id": "kling-video-o1"},
                    {"id": "studio3-custom"},
                    {"id": "photo1-custom"},
                ]
            },
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        models = await fetch_media_provider_models(
            "openai-compatible",
            "",
            base_url="https://api.openai.com/v1",
            client=client,
        )

    assert models["ok"] is True
    image_models = models["image_models"]
    video_models = models["video_models"]
    assert isinstance(image_models, list)
    assert isinstance(video_models, list)
    for text_only in (
        "o1",
        "o1-mini",
        "o1-preview",
        "o3",
        "o3-mini-2025-01-31",
        "o4-mini",
        "openai/o3-pro",
        "chatgpt-4o-latest",
        "babbage-002",
        "davinci-002",
        "codex-mini-latest",
    ):
        assert text_only not in image_models
        assert text_only not in video_models
    assert "kling-image-o1" in image_models
    assert "kling-video-o1" in video_models
    assert "studio3-custom" in image_models and "studio3-custom" in video_models
    assert "photo1-custom" in image_models and "photo1-custom" in video_models
