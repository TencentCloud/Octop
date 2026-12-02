"""Search-provider settings and connectivity API (Settings → Models → Search)."""

from __future__ import annotations

from typing import Any, Literal

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field

from octop.api.deps import get_server, require_permission
from octop.infra.agents.settings.search import (
    KimiSearchRegion,
    delete_kimi_search_settings,
    load_kimi_search_settings,
    save_kimi_search_settings,
)
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.utils.search_probe import probe_search_provider

router = APIRouter(prefix="/search", tags=["search"])


class SearchSettingsResponse(BaseModel):
    region: KimiSearchRegion = Field(
        default="cn",
        description="Selected Moonshot search region: 'cn' (api.moonshot.cn) or 'intl' (api.moonshot.ai).",
    )


class SearchSettingsBody(BaseModel):
    region: Literal["cn", "intl"] = Field(
        default="cn",
        description="Moonshot search region: 'cn' (api.moonshot.cn) or 'intl' (api.moonshot.ai).",
    )


class TestSearchRequest(BaseModel):
    env_vars: dict[str, str] = Field(
        ...,
        description="Provider env vars to use for this probe (not persisted).",
    )
    settings: dict[str, Any] | None = Field(
        default=None,
        description=(
            "Optional non-secret provider settings override for this probe (not persisted). "
            "When omitted, uses the persisted settings stored in SQLite (e.g. search.kimi)."
        ),
    )


class TestSearchResponse(BaseModel):
    success: bool
    provider_id: str
    response_time_ms: int
    result_count: int | None = None
    message: str | None = None
    error: str | None = None
    error_type: str | None = Field(
        None,
        description=(
            "auth_error | insufficient_balance | rate_limit | timeout | "
            "network_error | invalid_config | unknown"
        ),
    )


def _require_kimi_settings_provider(provider_id: str) -> None:
    if provider_id != "kimi":
        raise OctopError(
            ErrorCode.NOT_FOUND,
            f"Search provider {provider_id!r} has no configurable settings",
        )


@router.get(
    "/{provider_id}/settings",
    response_model=SearchSettingsResponse,
    summary="Get search provider settings",
    description="Return persisted non-secret settings for a search provider (e.g. search.kimi).",
)
async def get_search_provider_settings(
    provider_id: str,
    _: Any = Depends(require_permission("search")),
    server: Any = Depends(get_server),
) -> SearchSettingsResponse:
    _require_kimi_settings_provider(provider_id)
    settings = load_kimi_search_settings(server.services.settings_repo)
    return SearchSettingsResponse(region=settings.region)


@router.put(
    "/{provider_id}/settings",
    response_model=SearchSettingsResponse,
    summary="Update search provider settings",
    description=(
        "Persist non-secret search provider settings under SQLite settings.<provider_id> "
        "(e.g. search.kimi) and sync runtime environment overrides."
    ),
)
async def put_search_provider_settings(
    provider_id: str,
    body: SearchSettingsBody,
    _: Any = Depends(require_permission("search")),
    server: Any = Depends(get_server),
) -> SearchSettingsResponse:
    _require_kimi_settings_provider(provider_id)
    saved = save_kimi_search_settings(server.services.settings_repo, region=body.region)
    return SearchSettingsResponse(region=saved.region)


@router.delete(
    "/{provider_id}/settings",
    response_model=SearchSettingsResponse,
    summary="Reset search provider settings",
    description="Delete persisted settings for a search provider and restore defaults.",
)
async def delete_search_provider_settings(
    provider_id: str,
    _: Any = Depends(require_permission("search")),
    server: Any = Depends(get_server),
) -> SearchSettingsResponse:
    _require_kimi_settings_provider(provider_id)
    reset = delete_kimi_search_settings(server.services.settings_repo)
    return SearchSettingsResponse(region=reset.region)


@router.post(
    "/{provider_id}/test",
    response_model=TestSearchResponse,
    summary="Test search provider API key",
    description=(
        "Run a one-shot query against a web-search provider using the supplied "
        "env vars (TAVILY_API_KEY, BRAVE_API_KEY, DEEPSEEK_API_KEY, "
        "GOOGLE_API_KEY + GOOGLE_CSE_ID, MOONSHOT_API_KEY, or "
        "TENCENTCLOUD_WSA_APIKEY) and optional non-secret settings (falls back to "
        "persisted SQLite settings such as search.kimi when omitted). "
        "Credentials are not written to ~/.octop/env."
    ),
)
async def test_search_provider(
    provider_id: str,
    body: TestSearchRequest,
    _: Any = Depends(require_permission("search")),
    server: Any = Depends(get_server),
) -> TestSearchResponse:
    probe_settings = body.settings
    if provider_id == "kimi" and probe_settings is None:
        probe_settings = load_kimi_search_settings(server.services.settings_repo).to_storage_dict()
    result = await probe_search_provider(provider_id, body.env_vars, settings=probe_settings)
    return TestSearchResponse(**result)
