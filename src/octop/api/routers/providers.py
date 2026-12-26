"""Providers router (admin-only write operations)."""

from __future__ import annotations

import asyncio
import json
import logging
from types import SimpleNamespace
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field, field_validator

from octop.api.deps import current_user, get_server, require_permission
from octop.infra.agents.providers.codex_apply import (
    CODEX_PROVIDER_NAME,
    apply_codex_credentials,
    is_chatgpt_plan_row,
    sync_refreshed_codex_api_key,
)
from octop.infra.agents.providers.codex_callback import (
    LoopbackCallbackServer,
    PendingOAuthFlow,
    get_pending_oauth_registry,
)
from octop.infra.agents.providers.codex_catalog import sync_codex_catalog
from octop.infra.agents.providers.codex_oauth import (
    USAGE_SETTINGS_URL,
    ChatGPTOAuthError,
    complete_authorization,
    get_valid_access_token,
    has_legacy_token,
    load_credentials,
    new_authorization_request,
    parse_callback,
    plan_usage_enabled,
    revoke_and_sign_out,
)
from octop.infra.agents.providers.magpie import MAGPIE_DEFAULT_BASE_URL, discover_local_magpie
from octop.infra.agents.providers.model_flags import is_local_runtime_provider
from octop.infra.agents.providers.presets import load_provider_presets
from octop.infra.agents.providers.probe import (
    fetch_openai_compatible_models,
    make_probe_provider_row,
    parse_provider_extra,
    probe_provider_row,
    provider_headers,
)
from octop.infra.agents.providers.reasoning import reasoning_capability
from octop.infra.agents.providers.references import (
    clear_preferred_models_for_provider,
    collect_provider_references,
    provider_in_use_error,
)
from octop.infra.agents.providers.resolved import list_resolved_models as _list_resolved_models
from octop.infra.agents.providers.store import (
    ClearedAgentPin,
    clear_stale_pins_for_provider,
    merge_default_model_extra,
    merge_provider_display_name_extra,
    merge_provider_purpose_extra,
    merge_stream_usage_extra,
    resolve_provider_display_name,
    resolve_provider_purpose,
    resolve_provider_stream_usage,
    sanitize_provider_extra_json_display_name,
    stamp_embedding_models,
    validate_provider_display_name,
)
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.users.groups import RESOURCE_MODEL, GroupAccess, model_resource_key
from octop.infra.utils.locale import resolve_request_locale
from octop.infra.utils.secret_fields import Secret, coalesce_secret, model_secret_names
from octop.infra.utils.ulid import new_ulid

logger = logging.getLogger(__name__)

router = APIRouter()


class ProviderCreateBody(BaseModel):
    name: str
    display_name: str | None = None
    kind: str
    base_url: str | None = None
    api_key: Annotated[str | None, Secret()] = None
    extra_json: str | None = None
    stream_usage: bool | None = None
    purpose: Literal["chat", "embedding"] | None = None
    models: list[dict[str, Any]] | None = None
    note: str | None = None

    @field_validator("display_name")
    @classmethod
    def _validate_display_name(cls, value: str | None) -> str | None:
        return validate_provider_display_name(value)

    @field_validator("extra_json")
    @classmethod
    def _validate_extra_json(cls, value: str | None) -> str | None:
        sanitize_provider_extra_json_display_name(value)
        return value


class ProviderPatchBody(BaseModel):
    display_name: str | None = None
    kind: str | None = None
    base_url: str | None = None
    api_key: Annotated[str | None, Secret()] = None
    extra_json: str | None = None
    stream_usage: bool | None = None
    purpose: Literal["chat", "embedding"] | None = None
    models: list[dict[str, Any]] | None = None
    note: str | None = None
    enabled: bool | None = None
    # Model id used by "test connection". Null clears a previously saved choice.
    model: str | None = None

    @field_validator("display_name")
    @classmethod
    def _validate_display_name(cls, value: str | None) -> str | None:
        return validate_provider_display_name(value)

    @field_validator("extra_json")
    @classmethod
    def _validate_extra_json(cls, value: str | None) -> str | None:
        sanitize_provider_extra_json_display_name(value)
        return value


# Fields that affect harness factory / agent runtime when patched.
_PROVIDER_REHYDRATE_FIELDS = frozenset(
    {
        "kind",
        "base_url",
        "api_key",
        "extra_json",
        "stream_usage",
        "purpose",
        "models",
        "enabled",
    }
)


def _patch_requires_provider_rehydrate(body: ProviderPatchBody) -> bool:
    """True when the patch touches fields that require ``on_provider_changed``."""
    return bool(body.model_fields_set & _PROVIDER_REHYDRATE_FIELDS)


def _annotate_provider_models(server: Any, payload: dict[str, Any]) -> dict[str, Any]:
    access = GroupAccess(server.services.repos)
    provider_name = str(payload.get("name") or "")
    for model in payload.get("models") or []:
        if not isinstance(model, dict):
            continue
        model_id = str(model.get("id") or "")
        model.update(
            access.visibility(
                RESOURCE_MODEL,
                model_resource_key(provider_name, model_id),
                shared=None,
            )
        )
    return payload


def _sync_model_visibility(
    server: Any,
    provider_name: str,
    models: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    access = GroupAccess(server.services.repos)
    existing = server.services.provider_repo.get_by_name(provider_name)
    previous = (
        {str(model.get("id") or "") for model in existing.get_models()}
        if existing is not None
        else set()
    )
    cleaned: list[dict[str, Any]] = []
    kept: set[str] = set()
    for model in models:
        item = dict(model)
        model_id = str(item.get("id") or "").strip()
        visibility = item.pop("visibility", None)
        group_ids = item.pop("group_ids", None)
        if model_id:
            kept.add(model_id)
        if visibility is not None and model_id:
            access.set_visibility(
                RESOURCE_MODEL,
                model_resource_key(provider_name, model_id),
                str(visibility),
                group_ids if isinstance(group_ids, list) else [],
            )
        cleaned.append(item)
    for model_id in previous - kept:
        if model_id:
            access.clear(RESOURCE_MODEL, model_resource_key(provider_name, model_id))
    return cleaned


def _require_openai_api_key_if_needed(
    *,
    name: str,
    kind: str,
    api_key: str | None,
    base_url: str | None,
) -> None:
    if (kind or "").strip().lower() != "openai":
        return
    if name == CODEX_PROVIDER_NAME:
        return
    if is_local_runtime_provider(
        name,
        provider_api_key=api_key,
        provider_base_url=base_url,
    ):
        return
    if not _blank_to_none(api_key):
        raise OctopError(
            ErrorCode.MISSING_CREDENTIALS,
            "api_key is required for openai providers",
            status=422,
        )


def _blank_to_none(value: str | None) -> str | None:
    if value is None:
        return None
    stripped = value.strip()
    return stripped or None


def _provider_patch_updates(
    body: ProviderPatchBody,
    *,
    current_extra_json: str | None,
) -> dict[str, Any]:
    """Map an explicit JSON patch onto repo kwargs.

    Omitted fields are left out so they stay unchanged. ``null`` (and a blank
    API key) is forwarded as ``None``, which clears the stored value. Revoke
    sends ``{"api_key": null}``; treating that the same as "field absent" left
    the key in place and the provider still looked authorized.

    ``stream_usage`` / ``purpose`` / ``model`` are stored inside ``extra_json``.
    A patch that only sets those flags rewrites the current blob and must not
    clear the API key. ``model`` is the connection-test default; ``null`` clears it.
    """
    fields = body.model_fields_set
    updates: dict[str, Any] = {}
    if "kind" in fields:
        updates["kind"] = body.kind
    if "base_url" in fields:
        updates["base_url"] = _blank_to_none(body.base_url)
    if "api_key" in fields:
        updates["api_key"] = _blank_to_none(body.api_key)
    if (
        "extra_json" in fields
        or "stream_usage" in fields
        or "purpose" in fields
        or "model" in fields
        or "display_name" in fields
    ):
        extra_has_display_name = False
        if "extra_json" in fields:
            base, extra_has_display_name = sanitize_provider_extra_json_display_name(
                body.extra_json
            )
        else:
            base = current_extra_json
        if "stream_usage" in fields:
            base = merge_stream_usage_extra(base, body.stream_usage)
        if "purpose" in fields:
            base = merge_provider_purpose_extra(base, body.purpose)
        if "model" in fields:
            base = merge_default_model_extra(base, body.model)
        if "display_name" in fields:
            base = merge_provider_display_name_extra(base, body.display_name)
        elif "extra_json" in fields and not extra_has_display_name:
            existing_display_name = resolve_provider_display_name(_extra_dict(current_extra_json))
            if existing_display_name is not None:
                base = merge_provider_display_name_extra(base, existing_display_name)
        updates["extra_json"] = base
    if "models" in fields:
        models = body.models
        if models is not None:
            purpose = None
            if "purpose" in fields:
                purpose = body.purpose
            else:
                raw_extra = current_extra_json if isinstance(current_extra_json, str) else ""
                try:
                    parsed = json.loads(raw_extra) if raw_extra else {}
                except json.JSONDecodeError:
                    parsed = {}
                if isinstance(parsed, dict) and parsed.get("purpose") == "embedding":
                    purpose = "embedding"
            if purpose == "embedding":
                models = stamp_embedding_models(models)
        updates["models_json"] = json.dumps(models) if models is not None else None
    if "note" in fields:
        updates["note"] = _blank_to_none(body.note)
    if "enabled" in fields:
        updates["enabled"] = body.enabled
    return updates


class ProviderTestBody(BaseModel):
    model_id: str | None = None
    api_mode: Literal["chat_completions", "responses"] | None = None
    api_fallback: Literal["none", "chat_completions"] | None = None
    embedding: bool = False
    rerank: bool = False


class ProviderTestDraftBody(BaseModel):
    name: str
    kind: str
    api_key: Annotated[str | None, Secret()] = None
    base_url: str | None = None
    model_id: str
    api_mode: Literal["chat_completions", "responses"] = "chat_completions"
    api_fallback: Literal["none", "chat_completions"] = "none"
    extra_json: str | None = None
    embedding: bool = False
    rerank: bool = False
    provider_id: int | None = None


class ProviderFetchModelsBody(BaseModel):
    kind: str
    api_key: Annotated[str | None, Secret()] = None
    base_url: str | None = None
    extra_json: str | None = None
    name: str | None = None
    provider_id: int | None = None


async def _maybe_refresh_codex_row(server: Any, row: Any) -> Any:
    extra = parse_provider_extra(row)
    if not is_chatgpt_plan_row(name=row.name, base_url=row.base_url, extra=extra):
        return row
    paths = server.services.paths
    token = await asyncio.to_thread(get_valid_access_token, paths)
    if not token:
        return row
    if row.api_key != token:
        sync_refreshed_codex_api_key(server.services, paths, token)
        refreshed = server.services.provider_repo.get(row.id)
        return refreshed if refreshed is not None else row
    return row


def _saved_default_model(extra: dict[str, Any]) -> str | None:
    raw = extra.get("default_model")
    if not isinstance(raw, str):
        return None
    cleaned = raw.strip()
    return cleaned or None


# Local runtime rows store these placeholders, not credentials.
_PUBLIC_PLACEHOLDER_KEYS = frozenset({"onnx", "ollama"})


def _public_row(r: Any) -> dict[str, Any]:
    """Provider payload for any caller: never include a real API key."""
    data = _row_to_dict(r)
    for name in model_secret_names(ProviderCreateBody):
        raw = data.get(name)
        text = raw.strip() if isinstance(raw, str) else ""
        data[f"{name}_set"] = bool(text)
        if text.lower() not in _PUBLIC_PLACEHOLDER_KEYS:
            data[name] = None
    return data


def _resolve_provider_secret(
    server: Any,
    *,
    typed: str | None,
    provider_id: int | None,
) -> str:
    """Use the typed key, or the stored key when the client left it blank."""
    stored: str | None = None
    if provider_id is not None:
        row = server.services.provider_repo.get(provider_id)
        if row is None:
            raise OctopError(ErrorCode.NOT_FOUND, "provider not found")
        stored = row.api_key
    resolved = coalesce_secret(typed, stored)
    return resolved or ""


def _row_to_dict(r: Any) -> dict[str, Any]:
    models: list[dict[str, Any]] = []
    for stored in r.get_models():
        model = dict(stored)
        capability = reasoning_capability(model, base_url=r.base_url)
        if capability is not None:
            model["reasoning"] = True
            model["reasoning_config"] = capability
        models.append(model)
    extra = parse_provider_extra(r)
    payload = {
        "id": r.id,
        "name": r.name,
        "display_name": resolve_provider_display_name(extra),
        "kind": r.kind,
        "base_url": r.base_url,
        "api_key": r.api_key,
        "models": models,
        "note": r.note,
        "enabled": bool(r.enabled),
        "model": _saved_default_model(extra),
        "stream_usage": resolve_provider_stream_usage(provider_name=r.name, extra=extra),
        "purpose": resolve_provider_purpose(
            provider_name=r.name,
            provider_api_key=r.api_key,
            extra=extra,
            models=models,
        ),
    }
    integration = extra.get("integration")
    if isinstance(integration, str) and integration.strip():
        payload["integration"] = integration.strip()
    return payload


@router.get("/presets")
async def list_provider_presets(
    _: Any = Depends(current_user),
) -> list[dict[str, Any]]:
    """Return built-in provider presets from octop-harness."""
    return load_provider_presets()


@router.get("/resolved")
async def list_resolved_models(
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> list[dict[str, Any]]:
    """Return enabled chat models the caller may select."""
    models = _list_resolved_models(server.services.provider_repo.list_all())
    return GroupAccess(server.services.repos).filter_rows(
        models,
        user_id=user.id,
        is_admin=bool(user.is_admin),
        resource_type=RESOURCE_MODEL,
        key_of=lambda item: model_resource_key(str(item["provider_name"]), str(item["model"])),
        is_owner=lambda _item: False,
    )


class ActiveModelBody(BaseModel):
    provider_name: str
    model: str


@router.get("/active-model")
async def get_active_model(
    _: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, str]:
    """Return the globally preferred model (provider_name + model id)."""
    name, model = server.services.settings_repo.get_active_model()
    return {"provider_name": name, "model": model}


@router.put("/active-model")
async def set_active_model(
    body: ActiveModelBody,
    _: Any = Depends(require_permission("providers")),
    server: Any = Depends(get_server),
) -> dict[str, str]:
    """Set the globally preferred model used when no agent override applies."""
    server.services.settings_repo.set_active_model(body.provider_name, body.model)
    if server.app_runtime is not None:
        await server.app_runtime.agent_registry.on_provider_changed(active_model_changed=True)
    return {"provider_name": body.provider_name, "model": body.model}


@router.get("")
async def list_providers(
    _: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> list[dict[str, Any]]:
    """Return all providers. Stored API keys are omitted for every caller."""
    return [_public_row(r) for r in server.services.provider_repo.list_all()]


# ── Admin endpoints ─────────────────────────────────────────────────────────

admin_router = APIRouter()


class MagpieDiscoveryResponse(BaseModel):
    available: bool = Field(
        description="True when this Octop server reached a local Magpie hello response."
    )
    base_url: str = Field(description="OpenAI-compatible base URL of the probed local Magpie.")
    version: str | None = Field(
        default=None,
        description="Magpie version from /api/hello. Empty when discovery did not succeed.",
    )


def _extra_dict(raw: str | None) -> dict[str, Any]:
    if not isinstance(raw, str) or not raw.strip():
        return {}
    try:
        parsed = json.loads(raw)
    except json.JSONDecodeError:
        return {}
    return parsed if isinstance(parsed, dict) else {}


@admin_router.get(
    "/magpie/discovery",
    summary="Discover local Magpie",
    description=(
        "Read-only probe of Magpie on the Octop server host at the default "
        "loopback address. Failures return available=false and do not include "
        "the upstream body. This route has no URL parameter."
    ),
    response_model=MagpieDiscoveryResponse,
)
async def admin_discover_magpie(
    _: Any = Depends(require_permission("providers")),
) -> MagpieDiscoveryResponse:
    found = await discover_local_magpie()
    return MagpieDiscoveryResponse(
        available=found.available,
        base_url=found.base_url or MAGPIE_DEFAULT_BASE_URL,
        version=found.version,
    )


@admin_router.get("")
async def admin_list_providers(
    _: Any = Depends(require_permission("providers")),
    server: Any = Depends(get_server),
) -> list[dict[str, Any]]:
    return [
        _annotate_provider_models(server, _public_row(row))
        for row in server.services.provider_repo.list_all()
    ]


@admin_router.post("", status_code=201)
async def admin_create_provider(
    body: ProviderCreateBody,
    _: Any = Depends(require_permission("providers")),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    import json as _json

    if server.services.provider_repo.get_by_name(body.name) is not None:
        raise OctopError(
            ErrorCode.PROVIDER_NAME_TAKEN,
            f"provider {body.name!r} already exists",
        )
    _require_openai_api_key_if_needed(
        name=body.name,
        kind=body.kind,
        api_key=body.api_key,
        base_url=body.base_url,
    )
    models = (
        _sync_model_visibility(server, body.name, body.models) if body.models is not None else None
    )
    if body.purpose == "embedding":
        models = stamp_embedding_models(models)
    models_json = _json.dumps(models) if models is not None else None
    extra_json, _ = sanitize_provider_extra_json_display_name(body.extra_json)
    extra_json = merge_stream_usage_extra(extra_json, body.stream_usage)
    extra_json = merge_provider_purpose_extra(extra_json, body.purpose)
    if "display_name" in body.model_fields_set:
        extra_json = merge_provider_display_name_extra(extra_json, body.display_name)
    pid = server.services.provider_repo.create(
        name=body.name,
        kind=body.kind,
        base_url=body.base_url,
        api_key=body.api_key,
        extra_json=extra_json,
        models_json=models_json,
        note=body.note,
    )
    if server.app_runtime:
        await server.app_runtime.agent_registry.on_provider_changed(provider_name=body.name)
    return _annotate_provider_models(server, _public_row(server.services.provider_repo.get(pid)))


@admin_router.delete("/codex-oauth", summary="Sign out of ChatGPT OAuth")
async def codex_oauth_logout(
    _: Any = Depends(require_permission("providers")),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    confirmed = await asyncio.to_thread(revoke_and_sign_out, server.services.paths)
    row = server.services.provider_repo.get_by_name(CODEX_PROVIDER_NAME)
    if row is not None:
        server.services.provider_repo.update(row.id, api_key=None)
        if server.app_runtime is not None:
            await server.app_runtime.agent_registry.on_provider_changed(
                provider_name=CODEX_PROVIDER_NAME,
            )
    return {"revocation_confirmed": confirmed}


@admin_router.patch("/{provider_id}")
async def admin_patch_provider(
    provider_id: int,
    body: ProviderPatchBody,
    _: Any = Depends(require_permission("providers")),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    row = server.services.provider_repo.get(provider_id)
    if row is None:
        raise OctopError(ErrorCode.NOT_FOUND, "provider not found")
    next_kind = str((body.kind if "kind" in body.model_fields_set else row.kind) or "")
    next_base_url = (
        _blank_to_none(body.base_url) if "base_url" in body.model_fields_set else row.base_url
    )
    # Explicit ``{"api_key": null}`` revokes stored credentials; reject empty/blank strings
    # or switching a keyless provider to ``openai``.
    if "api_key" in body.model_fields_set and isinstance(body.api_key, str):
        _require_openai_api_key_if_needed(
            name=row.name,
            kind=next_kind,
            api_key=body.api_key,
            base_url=next_base_url,
        )
    elif "kind" in body.model_fields_set and next_kind.strip().lower() == "openai":
        effective_key = (
            _blank_to_none(body.api_key) if "api_key" in body.model_fields_set else row.api_key
        )
        _require_openai_api_key_if_needed(
            name=row.name,
            kind=next_kind,
            api_key=effective_key,
            base_url=next_base_url,
        )
    if body.models is not None:
        body.models = _sync_model_visibility(server, row.name, body.models)
    updates = _provider_patch_updates(body, current_extra_json=row.extra_json)
    server.services.provider_repo.update(
        provider_id,
        **updates,
    )
    cleared_agents: list[ClearedAgentPin] = []
    # An empty saved list means the refresh did not return usable models, not
    # that every model was removed. Passing it to the cleanup would reset every
    # pin on this provider to AUTO (issue #2976), so keep the existing pins.
    if body.models:
        cleared_agents = clear_stale_pins_for_provider(
            agent_repo=server.services.agent_repo,
            settings_repo=server.services.settings_repo,
            provider_name=row.name,
            models=body.models,
        )
        if cleared_agents:
            logger.warning(
                "Provider %s: %d expert(s) moved to AUTO because their model is no "
                "longer enabled: %s",
                row.name,
                len(cleared_agents),
                ", ".join(f"{pin['name']} ({pin['old_model']})" for pin in cleared_agents),
            )
    if server.app_runtime and _patch_requires_provider_rehydrate(body):
        await server.app_runtime.agent_registry.on_provider_changed(provider_name=row.name)
    result = _annotate_provider_models(
        server, _public_row(server.services.provider_repo.get(provider_id))
    )
    result["cleared_agents"] = cleared_agents
    return result


@admin_router.delete("/{provider_id}", status_code=204)
async def admin_delete_provider(
    provider_id: int,
    request: Request,
    _: Any = Depends(require_permission("providers")),
    server: Any = Depends(get_server),
) -> None:
    row = server.services.provider_repo.get(provider_id)
    if row is None:
        raise OctopError(ErrorCode.NOT_FOUND, "provider not found")
    if is_local_runtime_provider(
        row.name,
        provider_api_key=row.api_key,
        provider_base_url=row.base_url,
    ):
        raise OctopError(
            ErrorCode.PROVIDER_LOCAL_PROTECTED,
            "local runtime providers cannot be deleted",
        )
    refs = collect_provider_references(
        agent_repo=server.services.agent_repo,
        settings_repo=server.services.settings_repo,
        thread_repo=server.services.thread_repo,
        care_repo=server.services.proactive_care_config_repo,
        provider_id=row.id,
        provider_name=row.name,
    )
    if refs:
        raise provider_in_use_error(refs, locale=resolve_request_locale(request))
    name = row.name
    clear_preferred_models_for_provider(server.services.user_repo, name)
    server.services.provider_repo.delete(provider_id)
    server.services.repos.resource_group_grant_repo.delete_prefix(RESOURCE_MODEL, name)
    if server.app_runtime:
        await server.app_runtime.agent_registry.on_provider_changed(provider_name=name)


@admin_router.post("/test-draft", summary="Test unsaved provider draft")
async def admin_test_provider_draft(
    body: ProviderTestDraftBody,
    request: Request,
    _: Any = Depends(require_permission("providers")),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Probe connectivity for a provider draft before it is saved.

    A blank ``api_key`` reuses the key stored for ``provider_id``. The stored
    key is not included in the response.
    """
    api_key = _resolve_provider_secret(server, typed=body.api_key, provider_id=body.provider_id)
    if not api_key:
        return {"ok": False, "error": "api_key is required"}
    model_id = body.model_id.strip()
    if not model_id:
        return {"ok": False, "error": "model_id is required"}
    row = make_probe_provider_row(
        name=body.name.strip() or "draft",
        kind=body.kind,
        api_key=api_key,
        base_url=(body.base_url or "").strip() or None,
        model_id=model_id,
        api_mode=body.api_mode,
        api_fallback=body.api_fallback,
        extra_json=body.extra_json,
        embedding=body.embedding,
        rerank=body.rerank,
    )
    return await probe_provider_row(
        row,
        model_id=model_id,
        api_mode=body.api_mode,
        api_fallback=body.api_fallback,
        embedding=body.embedding,
        locale=resolve_request_locale(request),
    )


@admin_router.post("/fetch-models", summary="List models from an OpenAI-compatible draft")
async def admin_fetch_provider_models(
    body: ProviderFetchModelsBody,
    request: Request,
    _: Any = Depends(require_permission("providers")),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Fetch remote model ids via OpenAI-compatible ``GET /models`` (openai kind only).

    A blank ``api_key`` reuses the key stored for ``provider_id``. The stored
    key is not included in the response.
    """
    if body.kind != "openai":
        return {
            "ok": False,
            "error": "fetch models is only supported for openai-compatible providers",
        }
    name = (body.name or "").strip() or None
    base_url = (body.base_url or "").strip() or None
    extra = _extra_dict(body.extra_json)
    extra_json = body.extra_json
    stored = (
        server.services.provider_repo.get(body.provider_id)
        if body.provider_id is not None
        else None
    )
    if stored is not None:
        stored_extra = parse_provider_extra(stored)
        if is_chatgpt_plan_row(name=stored.name, base_url=stored.base_url, extra=stored_extra):
            # The stored OAuth token may only go where the stored binding points,
            # whatever the editor draft says. Drafts omit ``auth_mode``.
            name, base_url = stored.name, stored.base_url
            extra, extra_json = stored_extra, stored.extra_json
        await _maybe_refresh_codex_row(server, stored)
    elif is_chatgpt_plan_row(name=name, base_url=base_url, extra=extra):
        fresh = await asyncio.to_thread(get_valid_access_token, server.services.paths)
        if fresh:
            sync_refreshed_codex_api_key(server.services, server.services.paths, fresh)
    api_key = _resolve_provider_secret(server, typed=body.api_key, provider_id=body.provider_id)
    if not api_key:
        return {"ok": False, "error": "api_key is required"}
    draft = SimpleNamespace(extra_json=extra_json)
    return await fetch_openai_compatible_models(
        base_url=base_url,
        api_key=api_key,
        extra_headers=provider_headers(draft) or None,
        locale=resolve_request_locale(request),
        provider_name=name,
        extra=extra,
    )


class CodexOAuthStartBody(BaseModel):
    new_account: bool = False
    force_consent: bool = False


class CodexOAuthCallbackBody(BaseModel):
    state_id: str = Field(min_length=1)
    callback_url: str = Field(min_length=1)


async def _complete_codex_oauth_flow(
    server: Any,
    flow: PendingOAuthFlow,
    params: dict[str, str],
    *,
    allow_redirect_retry: bool = False,
) -> tuple[bool, str, str | None]:
    """Finish one Sign in with ChatGPT flow (idempotent across loopback / paste)."""
    async with flow.lock:
        if flow.is_done:
            ok = flow.result.get("status") == "ok"
            return ok, str(flow.result.get("error") or ""), None
        paths = server.services.paths
        try:
            cred = await asyncio.to_thread(complete_authorization, paths, flow.request, params)
        except ChatGPTOAuthError as exc:
            if (
                allow_redirect_retry
                and exc.code == "invalid_grant"
                and not flow.retry_used
                and flow.request.is_registration
            ):
                saved = load_credentials(paths)
                issued_client_id = (saved or {}).get("client_id") or ""
                if issued_client_id:
                    # Matches @siwc/local signIn(): retry once with the retained
                    # issued client_id on a fresh authorization attempt.
                    flow.retry_used = True
                    flow.request = new_authorization_request(
                        paths,
                        redirect_uri=flow.request.redirect_uri,
                        new_account=False,
                        force_consent=flow.request.force_consent,
                    )
                    return False, "", flow.request.authorize_url()
            if exc.code == "plan_usage_not_granted":
                saved = load_credentials(paths)
                flow.result = {
                    "status": "plan_usage_not_granted",
                    "code": exc.code,
                    "email": (saved or {}).get("email", ""),
                    "error": str(exc),
                }
                return (
                    False,
                    "ChatGPT plan usage was not granted. Return to Octop to enable it.",
                    None,
                )
            flow.result = {
                "status": "error",
                "code": exc.code,
                "error": str(exc),
            }
            return False, str(exc), None
        except Exception as exc:
            logger.exception("Sign in with ChatGPT callback failed")
            flow.result = {
                "status": "error",
                "code": "callback_failed",
                "error": str(exc),
            }
            return False, "Unexpected error while completing sign-in.", None

        pid = apply_codex_credentials(server.services, paths, cred)
        catalog = await sync_codex_catalog(server.services, access_token=cred["access_token"])
        if server.app_runtime is not None:
            await server.app_runtime.agent_registry.on_provider_changed(
                provider_name=CODEX_PROVIDER_NAME,
            )
        flow.result = {
            "status": "ok",
            "provider_id": pid,
            "catalog": catalog,
            "provider_name": CODEX_PROVIDER_NAME,
            "email": cred.get("email", ""),
            "usage_url": USAGE_SETTINGS_URL,
        }
        return True, "", None


@admin_router.post("/codex-oauth/sync-models", summary="Sync the signed-in ChatGPT model catalog")
async def codex_oauth_sync_models(
    _: Any = Depends(require_permission("providers")),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    result = await sync_codex_catalog(server.services)
    if result.get("changed") and server.app_runtime is not None:
        await server.app_runtime.agent_registry.on_provider_changed(
            provider_name=CODEX_PROVIDER_NAME
        )
    return result


@admin_router.get("/codex-oauth/status", summary="Get Sign in with ChatGPT status")
async def codex_oauth_status(
    _: Any = Depends(require_permission("providers")),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    paths = server.services.paths
    cred = load_credentials(paths)
    return {
        "connected": bool(cred and cred.get("access_token")),
        "plan_usage_enabled": plan_usage_enabled(cred),
        "email": (cred or {}).get("email", ""),
        "client_id": (cred or {}).get("client_id", ""),
        "usage_url": USAGE_SETTINGS_URL,
        "legacy_token_present": has_legacy_token(paths),
    }


@admin_router.post("/codex-oauth/start", summary="Start Sign in with ChatGPT OAuth flow")
async def codex_oauth_start(
    body: CodexOAuthStartBody | None = None,
    user: Any = Depends(require_permission("providers")),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    opts = body or CodexOAuthStartBody()
    state_id = new_ulid()
    registry = get_pending_oauth_registry()
    flow_holder: list[PendingOAuthFlow] = []

    async def _on_loopback(params: dict[str, str]) -> tuple[bool, str, str | None]:
        if not flow_holder:
            return False, "Sign-in session is not ready.", None
        return await _complete_codex_oauth_flow(
            server, flow_holder[0], params, allow_redirect_retry=True
        )

    try:
        loopback = await LoopbackCallbackServer.start(_on_loopback)
    except OSError as exc:
        logger.warning("Failed to bind Sign in with ChatGPT loopback listener: %s", exc)
        raise OctopError(
            ErrorCode.CODEX_OAUTH_START_FAILED,
            "Failed to start local OAuth callback listener",
            details={"reason": "loopback_bind_failed"},
        ) from exc

    request = new_authorization_request(
        server.services.paths,
        redirect_uri=loopback.redirect_uri,
        new_account=opts.new_account,
        force_consent=opts.force_consent,
    )
    flow = PendingOAuthFlow(
        state_id=state_id,
        user_id=user.id,
        request=request,
        server=loopback,
    )
    flow_holder.append(flow)
    await registry.register(flow)
    return {
        "state_id": state_id,
        "authorize_url": request.authorize_url(),
        "redirect_uri": request.redirect_uri,
        "is_registration": request.is_registration,
        "existing_email": request.login_hint or "",
    }


@admin_router.post(
    "/codex-oauth/callback", summary="Complete Sign in with ChatGPT via pasted callback URL"
)
async def codex_oauth_callback(
    body: CodexOAuthCallbackBody,
    user: Any = Depends(require_permission("providers")),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    flow = get_pending_oauth_registry().get(body.state_id)
    if flow is None:
        raise OctopError(ErrorCode.NOT_FOUND, "OAuth session not found or expired")
    if flow.user_id != user.id:
        raise OctopError(ErrorCode.FORBIDDEN, "not your oauth session")
    params = parse_callback(body.callback_url)
    await _complete_codex_oauth_flow(server, flow, params)
    await flow.close()
    return dict(flow.result)


@admin_router.get("/codex-oauth/pending/{state_id}", summary="Poll Sign in with ChatGPT result")
async def codex_oauth_pending(
    state_id: str,
    user: Any = Depends(require_permission("providers")),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    del server
    flow = get_pending_oauth_registry().get(state_id)
    if flow is None:
        return {
            "status": "error",
            "code": "not_found",
            "error": "OAuth session not found or expired",
        }
    if flow.user_id != user.id:
        raise OctopError(ErrorCode.FORBIDDEN, "not your oauth session")
    return dict(flow.result)


@admin_router.post("/{provider_id}/test")
async def admin_test_provider(
    provider_id: int,
    request: Request,
    body: ProviderTestBody | None = None,
    _: Any = Depends(require_permission("providers")),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Probe a saved provider using the selected model's capability."""
    row = server.services.provider_repo.get(provider_id)
    if row is None:
        raise OctopError(ErrorCode.NOT_FOUND, "provider not found")
    row = await _maybe_refresh_codex_row(server, row)
    model_id = body.model_id if body else None
    api_mode = body.api_mode if body else None
    api_fallback = body.api_fallback if body else None
    embedding = body.embedding if body else None
    rerank = body.rerank if body else None
    return await probe_provider_row(
        row,
        model_id=model_id,
        api_mode=api_mode,
        api_fallback=api_fallback,
        embedding=embedding,
        rerank=rerank,
        locale=resolve_request_locale(request),
    )
