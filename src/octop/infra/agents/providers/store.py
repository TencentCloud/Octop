"""Read Octop DB provider rows and build harness ``ProviderConfig`` objects."""

from __future__ import annotations

import json
import unicodedata
from collections.abc import Callable, Iterator
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any, TypedDict

from octop_harness.config import ModelConfig, ProviderConfig

from octop.infra.agents.providers.headers import (
    assemble_provider_headers,
    session_header_for_provider,
)
from octop.infra.agents.providers.model_flags import (
    has_vision_name_hint,
    is_chat_eligible_model,
    is_local_runtime_provider,
    is_rerank_model,
    is_vision_model,
)
from octop.infra.agents.providers.reasoning import reasoning_capability

if TYPE_CHECKING:
    from octop.infra.crypto.sealed_repos import SealedProviderRepo
    from octop.infra.db.repos.agents import AgentRow
    from octop.infra.db.repos.providers import ProviderRepo

KIND_TO_PROTOCOL: dict[str, str] = {
    "openai": "openai",
    "anthropic": "anthropic",
    "ollama": "openai",
    "azure": "openai",
    "gemini": "openai",
}

_PRESET_PROVIDER_KEYS: frozenset[str] | None = None


def _preset_provider_keys() -> frozenset[str]:
    """Lowercased bundled preset ids and display names."""
    global _PRESET_PROVIDER_KEYS
    if _PRESET_PROVIDER_KEYS is None:
        from octop.infra.agents.providers.presets import load_provider_presets

        keys: set[str] = set()
        for preset in load_provider_presets():
            for raw in (preset.get("id"), preset.get("name")):
                if isinstance(raw, str) and raw.strip():
                    keys.add(raw.strip().lower())
        _PRESET_PROVIDER_KEYS = frozenset(keys)
    return _PRESET_PROVIDER_KEYS


def resolve_provider_stream_usage(
    *,
    provider_name: str | None,
    extra: dict[str, Any] | None = None,
) -> bool:
    """Whether ChatOpenAI should send ``stream_options.include_usage``.

    Harness defaults this on so streamed replies carry token usage. Strict
    OpenAI-compatible stacks (Huawei MindIE, older relays) 422 on that field.
    Custom providers therefore default off; bundled presets stay on.
    ``extra_json.stream_usage`` always wins.
    """
    if extra is not None and "stream_usage" in extra:
        return bool(extra["stream_usage"])
    name = (provider_name or "").strip().lower()
    return bool(name) and name in _preset_provider_keys()


def chatgpt_oauth_config_kwargs(*, enabled: bool) -> dict[str, Any]:
    """Map a ChatGPT plan provider row onto the installed harness config.

    Harness takes ``stateless_responses`` and ``unsupported_params``. Builds that
    still lack those fields get an empty mapping; the probe then sets the
    request shape on the chat model.
    """
    if not enabled:
        return {}
    fields = ProviderConfig.__dataclass_fields__
    if "stateless_responses" not in fields and "unsupported_params" not in fields:
        return {}
    from octop.infra.agents.providers.codex_apply import CHATGPT_OAUTH_UNSUPPORTED_PARAMS

    kwargs: dict[str, Any] = {}
    if "stateless_responses" in fields:
        kwargs["stateless_responses"] = True
    if "unsupported_params" in fields:
        kwargs["unsupported_params"] = CHATGPT_OAUTH_UNSUPPORTED_PARAMS
    return kwargs


def merge_stream_usage_extra(
    extra_json: str | None,
    stream_usage: bool | None,
) -> str | None:
    """Write ``stream_usage`` into *extra_json*. ``None`` leaves the blob unchanged."""
    if stream_usage is None:
        return extra_json
    extra: dict[str, Any] = {}
    if extra_json:
        try:
            parsed = json.loads(extra_json)
            if isinstance(parsed, dict):
                extra = dict(parsed)
        except json.JSONDecodeError:
            extra = {}
    extra["stream_usage"] = bool(stream_usage)
    return json.dumps(extra)


def merge_default_model_extra(extra_json: str | None, model: str | None) -> str | None:
    """Write or clear the connection-test model inside *extra_json*.

    A blank value removes ``default_model`` so the settings form can stay empty.
    Other keys in the blob are left in place.
    """
    extra: dict[str, Any] = {}
    if extra_json:
        try:
            parsed = json.loads(extra_json)
            if isinstance(parsed, dict):
                extra = dict(parsed)
        except json.JSONDecodeError:
            extra = {}
    cleaned = (model or "").strip()
    if cleaned:
        extra["default_model"] = cleaned
    else:
        extra.pop("default_model", None)
    return json.dumps(extra) if extra else None


PROVIDER_DISPLAY_NAME_MAX_LENGTH = 100


def validate_provider_display_name(display_name: Any) -> str | None:
    """Validate and normalize an optional provider ``display_name``.

    ``None`` and ``""`` clear the display name. Non-empty whitespace-only strings,
    ASCII/Unicode control characters (including newlines and tabs), and values
    longer than 100 characters after stripping are rejected with ``ValueError``.
    """
    if display_name is None:
        return None
    if not isinstance(display_name, str):
        raise ValueError("display_name must be a string")
    if display_name == "":
        return None
    if any(unicodedata.category(ch) in {"Cc", "Zl", "Zp"} for ch in display_name):
        raise ValueError("display_name must not contain control characters")
    cleaned = display_name.strip()
    if not cleaned:
        raise ValueError("display_name must not be whitespace-only")
    if len(cleaned) > PROVIDER_DISPLAY_NAME_MAX_LENGTH:
        raise ValueError(
            f"display_name must be at most {PROVIDER_DISPLAY_NAME_MAX_LENGTH} characters"
        )
    return cleaned


def resolve_provider_display_name(extra: dict[str, Any] | None) -> str | None:
    """Return the optional user-editable display label stored in ``extra_json``."""
    if not isinstance(extra, dict):
        return None
    raw = extra.get("display_name")
    if not isinstance(raw, str):
        return None
    try:
        return validate_provider_display_name(raw)
    except ValueError:
        return None


def provider_display_name_from_row(row: Any) -> str | None:
    """Return the validated ``display_name`` from a provider DB row, or ``None``."""
    return resolve_provider_display_name(_provider_extra_dict(row))


def sanitize_provider_extra_json_display_name(
    extra_json: str | None,
) -> tuple[str | None, bool]:
    """Validate and normalize ``display_name`` if present inside *extra_json*.

    Returns ``(sanitized_extra_json, has_display_name_key)``. Invalid
    ``display_name`` values raise ``ValueError``.
    """
    if not isinstance(extra_json, str) or not extra_json.strip():
        return extra_json, False
    try:
        parsed = json.loads(extra_json)
    except json.JSONDecodeError:
        return extra_json, False
    if not isinstance(parsed, dict) or "display_name" not in parsed:
        return extra_json, False
    cleaned = validate_provider_display_name(parsed["display_name"])
    extra = dict(parsed)
    if cleaned is not None:
        extra["display_name"] = cleaned
    else:
        extra.pop("display_name", None)
    return (json.dumps(extra) if extra else None), True


def merge_provider_display_name_extra(
    extra_json: str | None,
    display_name: str | None,
) -> str | None:
    """Write or clear ``display_name`` inside *extra_json* without changing ``providers.name``."""
    cleaned = validate_provider_display_name(display_name)
    extra: dict[str, Any] = {}
    if extra_json:
        try:
            parsed = json.loads(extra_json)
            if isinstance(parsed, dict):
                extra = dict(parsed)
        except json.JSONDecodeError:
            extra = {}
    if cleaned is not None:
        extra["display_name"] = cleaned
    else:
        extra.pop("display_name", None)
    return json.dumps(extra) if extra else None


def merge_provider_purpose_extra(
    extra_json: str | None,
    purpose: str | None,
) -> str | None:
    """Write ``purpose`` (``chat`` / ``embedding``) into *extra_json*.

    ``None`` leaves the blob unchanged. Unknown values are ignored.
    """
    if purpose is None:
        return extra_json
    normalized = purpose.strip().lower()
    if normalized not in {"chat", "embedding"}:
        return extra_json
    extra: dict[str, Any] = {}
    if extra_json:
        try:
            parsed = json.loads(extra_json)
            if isinstance(parsed, dict):
                extra = dict(parsed)
        except json.JSONDecodeError:
            extra = {}
    extra["purpose"] = normalized
    return json.dumps(extra)


def resolve_provider_purpose(
    *,
    provider_name: str | None,
    provider_api_key: str | None = None,
    extra: dict[str, Any] | None = None,
    models: list[dict[str, Any]] | None = None,
) -> str:
    """Return the UI purpose for a provider: ``embedding`` or ``chat``."""
    from octop.infra.agents.providers.model_flags import is_embedding_provider

    if is_embedding_provider(
        provider_name=provider_name,
        provider_api_key=provider_api_key,
        extra=extra,
        models=models,
    ):
        return "embedding"
    return "chat"


def stamp_embedding_models(models: list[dict[str, Any]] | None) -> list[dict[str, Any]] | None:
    """Mark models in an embedding service while preserving its rerankers."""
    if models is None:
        return None
    stamped: list[dict[str, Any]] = []
    for model in models:
        entry = dict(model)
        if is_rerank_model(entry):
            entry.pop("embedding", None)
            entry["task"] = "rerank"
        else:
            entry["embedding"] = True
            entry["task"] = "embedding"
        stamped.append(entry)
    return stamped


def _provider_extra_dict(row: Any) -> dict[str, Any]:
    raw = getattr(row, "extra_json", None)
    if not isinstance(raw, str) or not raw.strip():
        return {}
    try:
        extra = json.loads(raw)
    except json.JSONDecodeError:
        return {}
    return extra if isinstance(extra, dict) else {}


def sync_provider_preset_models(provider_repo: ProviderRepo | SealedProviderRepo) -> int:
    """Append newly bundled cloud models, enabled, without replacing user settings."""
    from octop.infra.agents.providers.presets import load_provider_presets

    presets = load_provider_presets()
    added = 0
    for row in provider_repo.list_all():
        if is_local_runtime_provider(row.name, provider_api_key=row.api_key):
            continue
        models = row.get_models()
        purpose = resolve_provider_purpose(
            provider_name=row.name,
            provider_api_key=row.api_key,
            extra=_provider_extra_dict(row),
            models=models,
        )
        preset = next(
            (
                p
                for p in presets
                if row.name in {p["id"], p["name"]}
                and KIND_TO_PROTOCOL.get(row.kind, row.kind) == p["protocol"]
                and (row.base_url or "").strip().rstrip("/")
                == (p.get("base_url") or "").strip().rstrip("/")
                and purpose == (p.get("purpose") or "chat")
            ),
            None,
        )
        if preset is None:
            continue
        existing = {model["id"] for model in models}
        missing = [
            dict(model, enabled=True) for model in preset["models"] if model["id"] not in existing
        ]
        if missing:
            provider_repo.update(row.id, models_json=json.dumps([*models, *missing]))
            added += len(missing)
    return added


@dataclass(frozen=True)
class AutoRouteCandidate:
    """One usable model and its effective prompt capacity."""

    ref: str
    max_input_tokens: int


def _infer_model_input_modalities(
    model_id: str,
    explicit: list[str] | None = None,
) -> list[str]:
    """Return explicit ``input`` modalities, or infer from *model_id* when omitted."""
    cleaned = [str(m).strip().lower() for m in (explicit or []) if str(m).strip()]
    if cleaned:
        inputs: set[str] = set(cleaned)
        inputs.add("text")
        return sorted(inputs)
    lower = model_id.strip().lower()
    inputs = {"text"}
    if has_vision_name_hint(lower):
        inputs.add("image")
    if "audio" in lower or "whisper" in lower:
        inputs.add("audio")
    return sorted(inputs)


def _model_dict_supports_image(model: dict[str, Any]) -> bool:
    return is_vision_model(model)


def enabled_model_refs(
    provider_name: str,
    models: list[dict[str, Any]],
    *,
    provider_api_key: str | None = None,
) -> set[str]:
    """Return ``provider/model`` refs for chat-eligible enabled entries."""
    refs: set[str] = set()
    for model in models:
        if not is_chat_eligible_model(
            model, provider_name=provider_name, provider_api_key=provider_api_key
        ):
            continue
        model_id = str(model.get("id") or "").strip()
        refs.add(f"{provider_name}/{model_id}")
    return refs


class ClearedAgentPin(TypedDict):
    """An expert pin reset to AUTO because its model is no longer enabled."""

    id: str
    name: str
    old_model: str


def clear_stale_pins_for_provider(
    *,
    agent_repo: Any,
    settings_repo: Any,
    provider_name: str,
    models: list[dict[str, Any]],
) -> list[ClearedAgentPin]:
    """Clear agent / active-model pins for *provider_name* missing from *models*.

    One pass over agents. Returns each cleared pin with the expert name and the
    dropped model ref, so callers can surface the reset instead of silently
    degrading to AUTO (issue #2976). Covers models removed in the current patch
    and pins left stale by earlier deletes.

    The store itself does not judge whether an empty *models* list means "all
    models removed" or "the list failed to load"; callers must skip this function
    for an empty list to avoid wiping every pin on the provider.
    """
    valid = enabled_model_refs(provider_name, models)
    prefix = f"{provider_name}/"
    cleared: list[ClearedAgentPin] = []
    for row in agent_repo.list_all():
        dm = (row.default_model or "").strip()
        if not dm.startswith(prefix) or dm in valid:
            continue
        agent_repo.update_config(row.agent_id, default_model=None)
        cleared.append(
            {
                "id": str(row.agent_id),
                "name": str(getattr(row, "name", "") or ""),
                "old_model": dm,
            }
        )
    active_name, active_model = settings_repo.get_active_model()
    if active_name == provider_name and active_model:
        ref = f"{active_name}/{active_model}"
        if ref not in valid:
            settings_repo.delete("active_model")
    return cleared


class ProviderStore:
    """Maps persisted provider rows to harness runtime provider configs."""

    def __init__(
        self,
        provider_repo: ProviderRepo | SealedProviderRepo,
        *,
        paths: Any | None = None,
    ) -> None:
        self._provider_repo = provider_repo
        self._paths = paths

    def iter_usable_rows(self) -> Iterator[Any]:
        """Yield enabled DB providers that have credentials and at least one enabled model."""
        for row in self._provider_repo.list_all():
            if not row.enabled:
                continue
            if not row.base_url or not row.api_key:
                continue
            models = row.get_models()
            if not models:
                continue
            if any(
                is_chat_eligible_model(m, provider_name=row.name, provider_api_key=row.api_key)
                for m in models
            ):
                yield row

    def has_usable_providers(self) -> bool:
        """True when at least one enabled provider has credentials and a model."""
        return next(self.iter_usable_rows(), None) is not None

    def build_harness_configs(self) -> list[ProviderConfig]:
        out: list[ProviderConfig] = []
        for row in self.iter_usable_rows():
            protocol = KIND_TO_PROTOCOL.get(row.kind, "openai")
            raw_models = json.loads(row.models_json) if getattr(row, "models_json", None) else []
            models = [
                self._model_config_from_row(m)
                for m in raw_models
                if is_chat_eligible_model(m, provider_name=row.name, provider_api_key=row.api_key)
            ]
            if not models:
                continue
            extra = _provider_extra_dict(row)
            raw_headers = extra.get("headers")
            stored_headers = (
                {str(k): str(v) for k, v in raw_headers.items()}
                if isinstance(raw_headers, dict)
                else {}
            )
            headers = assemble_provider_headers(
                row.name,
                stored_headers,
                base_url=row.base_url,
                extra=extra,
                probe=False,
            )
            from octop.infra.agents.providers.codex_apply import is_chatgpt_plan_row
            from octop.infra.agents.providers.codex_oauth import make_access_token_provider

            chatgpt_oauth = is_chatgpt_plan_row(
                name=row.name,
                base_url=row.base_url,
                extra=extra,
            )
            config_kwargs: dict[str, Any] = {
                "id": row.name,
                "base_url": row.base_url,
                "api_key": row.api_key,
                "protocol": protocol,
                "name": row.name,
                "models": models,
                "headers": headers,
                "session_header": session_header_for_provider(row.name, row.base_url, extra=extra),
                "stream_usage": resolve_provider_stream_usage(
                    provider_name=row.name,
                    extra=extra,
                ),
            }
            config_kwargs.update(chatgpt_oauth_config_kwargs(enabled=chatgpt_oauth))
            if (
                chatgpt_oauth
                and self._paths is not None
                and "api_key_provider" in ProviderConfig.__dataclass_fields__
            ):
                config_kwargs["api_key_provider"] = make_access_token_provider(
                    self._paths, row.api_key
                )
            out.append(ProviderConfig(**config_kwargs))
        return out

    @staticmethod
    def _model_config_from_row(raw: dict[str, object]) -> ModelConfig:
        data = dict(raw)
        model_id = str(data.get("id") or "")
        explicit = data.get("input")
        inputs = [str(m) for m in explicit] if isinstance(explicit, list) else None
        data["input"] = _infer_model_input_modalities(model_id, inputs)
        # ModelConfig keeps total context, prompt cap, and output cap distinct,
        # while still accepting legacy rows that only contain one context key.
        return ModelConfig.from_dict(data)

    def is_model_ref_multimodal(self, ref: str) -> bool:
        """True when *ref* resolves to a model that accepts images."""
        ref = ref.strip()
        if not ref or "/" not in ref:
            return False
        provider_name, _, model_id = ref.partition("/")
        row = self._provider_repo.get_by_name(provider_name)
        if row is None:
            return False
        for model in row.get_models():
            if model.get("id") == model_id and is_chat_eligible_model(
                model, provider_name=provider_name, provider_api_key=row.api_key
            ):
                return _model_dict_supports_image(model)
        return False

    def resolve_multimodal_model_ref(
        self,
        *,
        allowed: Callable[[str], bool] | None = None,
    ) -> str | None:
        """First enabled image-capable model across usable providers."""
        for row in self.iter_usable_rows():
            for model in row.get_models():
                if not is_chat_eligible_model(
                    model, provider_name=row.name, provider_api_key=row.api_key
                ):
                    continue
                if _model_dict_supports_image(model):
                    candidate = f"{row.name}/{model['id']}"
                    if allowed is None or allowed(candidate):
                        return candidate
        return None

    def resolve_model_for_multimodal_turn(
        self,
        model_ref: str | None,
        *,
        needs_multimodal: bool,
        allowed: Callable[[str], bool] | None = None,
    ) -> str | None:
        """Keep explicit ref when it supports vision; else upgrade to a vision model."""
        if not needs_multimodal:
            return model_ref
        ref = (model_ref or "").strip() or None
        if ref and self.is_model_ref_multimodal(ref):
            return ref
        upgraded = self.resolve_multimodal_model_ref(allowed=allowed)
        return upgraded or ref

    def resolve_first_model_ref(self) -> str | None:
        """First chat-eligible enabled model across usable providers."""
        for row in self.iter_usable_rows():
            for model in row.get_models():
                if not is_chat_eligible_model(
                    model, provider_name=row.name, provider_api_key=row.api_key
                ):
                    continue
                model_id = str(model.get("id") or "").strip()
                if model_id:
                    return f"{row.name}/{model_id}"
        return None

    def list_auto_route_candidates(
        self,
        *,
        needs_multimodal: bool,
    ) -> list[AutoRouteCandidate]:
        """Return stable, usable candidates for one automatic route."""
        candidates: list[AutoRouteCandidate] = []
        for row in self.iter_usable_rows():
            for model in row.get_models():
                if not is_chat_eligible_model(
                    model,
                    provider_name=row.name,
                    provider_api_key=row.api_key,
                ):
                    continue
                if needs_multimodal and not _model_dict_supports_image(model):
                    continue
                model_id = str(model.get("id") or "").strip()
                if not model_id:
                    continue
                raw_capacity = model.get("max_input_tokens") or model.get("context_window") or 0
                try:
                    capacity = max(0, int(raw_capacity))
                except (TypeError, ValueError):
                    capacity = 0
                candidates.append(
                    AutoRouteCandidate(
                        ref=f"{row.name}/{model_id}",
                        max_input_tokens=capacity,
                    )
                )
        return candidates

    def is_model_ref_usable(self, ref: str) -> bool:
        """Return True when *ref* points at a chat-eligible model on a usable provider."""
        ref = ref.strip()
        if not ref or ref.lower() == "auto" or "/" not in ref:
            return False
        provider_name, _, model_id = ref.partition("/")
        if not provider_name or not model_id:
            return False
        row = self._provider_repo.get_by_name(provider_name)
        if row is None or not row.enabled or not row.api_key or not row.base_url:
            return False
        for model in row.get_models():
            if model.get("id") != model_id:
                continue
            return is_chat_eligible_model(
                model, provider_name=provider_name, provider_api_key=row.api_key
            )
        return False

    def get_model_reasoning_capability(self, ref: str) -> dict[str, Any] | None:
        """Return normalized reasoning metadata for a usable model ref."""
        if not self.is_model_ref_usable(ref):
            return None
        provider_name, _, model_id = ref.partition("/")
        row = self._provider_repo.get_by_name(provider_name)
        if row is None:
            return None
        for model in row.get_models():
            if model.get("id") == model_id and model.get("enabled", True):
                return reasoning_capability(model, base_url=row.base_url)
        return None

    def resolve_explicit_default_model(
        self,
        row: AgentRow,
        cfg: dict[str, Any],
    ) -> str | None:
        """Pinned expert default when set and usable; otherwise ``None`` (AUTO)."""
        for candidate in (row.default_model, cfg.get("default_model")):
            if not isinstance(candidate, str):
                continue
            ref = candidate.strip()
            if ref and ref.lower() != "auto" and self.is_model_ref_usable(ref):
                return ref
        return None

    def find_agents_using_provider(
        self,
        *,
        agent_repo: Any,
        get_config: Callable[[str], dict[str, Any]],
        provider_name: str,
    ) -> list[dict[str, str]]:
        """Return agents referencing *provider_name* in config or default_model."""
        refs: list[dict[str, str]] = []
        prefix = f"{provider_name}/"
        for row in agent_repo.list_all():
            cfg = get_config(row.agent_id)
            if provider_name in (cfg.get("providers") or []):
                refs.append({"agent_id": row.agent_id, "name": row.name})
                continue
            if row.default_model and (
                row.default_model == provider_name or row.default_model.startswith(prefix)
            ):
                refs.append({"agent_id": row.agent_id, "name": row.name})
        return refs


__all__ = [
    "AutoRouteCandidate",
    "ClearedAgentPin",
    "KIND_TO_PROTOCOL",
    "ProviderStore",
    "clear_stale_pins_for_provider",
    "enabled_model_refs",
]
