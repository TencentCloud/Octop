"""Turn-time model group enforcement for compiled subagents."""

from __future__ import annotations

import logging
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Any

from langchain.agents.middleware import AgentMiddleware, ModelRequest, ModelResponse
from octop_harness.middleware.runtime import runtime_config

from octop.infra.agents.providers.turn_access import current_turn_model_access
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.utils.frontmatter import parse_frontmatter

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class SubagentModelGuard:
    """Host callbacks used to validate and resolve subagent models per turn."""

    model_allowed: Callable[[int, str], bool]
    is_model_usable: Callable[[str], bool]
    resolve_fallback: Callable[[int], str | None]
    get_chat_model: Callable[[str], Any]


class SubagentModelAccessMiddleware(AgentMiddleware[Any, Any]):
    """Enforce active turn model access on subagent LLM invocations.

    Handles both frontmatter-pinned ``model:`` refs and inherited AUTO routing so
    subagents never execute unauthorized models or unfiltered ``pick_default_model_ref()``.
    """

    def __init__(
        self,
        *,
        guard: SubagentModelGuard,
        pinned_ref: str | None = None,
    ) -> None:
        super().__init__()
        self._guard = guard
        cleaned = (pinned_ref or "").strip() or None
        self._pinned_ref = cleaned

    def _resolve_model(self, request: ModelRequest[Any]) -> Any:
        access = current_turn_model_access()
        config = runtime_config(request)
        configurable = config.get("configurable") if isinstance(config, dict) else None
        if not isinstance(configurable, dict):
            configurable = {}

        if self._pinned_ref is not None:
            ref = self._pinned_ref
            if "/" not in ref or not self._guard.is_model_usable(ref):
                raise OctopError(
                    ErrorCode.FORBIDDEN,
                    f"subagent model {ref!r} is unavailable",
                )
            if (
                access is not None
                and not access[1]
                and (access[0] <= 0 or not self._guard.model_allowed(access[0], ref))
            ):
                raise OctopError(
                    ErrorCode.FORBIDDEN,
                    f"subagent model {ref!r} is not accessible to this user",
                )
            return self._guard.get_chat_model(ref)

        explicit_turn_ref = configurable.get("model")
        if isinstance(explicit_turn_ref, str) and explicit_turn_ref.strip():
            turn_ref = explicit_turn_ref.strip()
            if (
                access is not None
                and not access[1]
                and (access[0] <= 0 or not self._guard.model_allowed(access[0], turn_ref))
            ):
                raise OctopError(
                    ErrorCode.FORBIDDEN,
                    f"model {turn_ref!r} is not accessible to this user",
                )
            return self._guard.get_chat_model(turn_ref)

        if access is not None and not access[1]:
            if access[0] <= 0:
                raise OctopError(ErrorCode.FORBIDDEN, "no models are accessible to this user")
            fallback = self._guard.resolve_fallback(access[0])
            if not fallback:
                raise OctopError(
                    ErrorCode.FORBIDDEN,
                    "no authorized and available model for subagent",
                )
            return self._guard.get_chat_model(fallback)

        return request.model

    def wrap_model_call(
        self,
        request: ModelRequest[Any],
        handler: Callable[[ModelRequest[Any]], ModelResponse[Any]],
    ) -> ModelResponse[Any]:
        request = request.override(model=self._resolve_model(request))
        return handler(request)

    async def awrap_model_call(
        self,
        request: ModelRequest[Any],
        handler: Callable[[ModelRequest[Any]], Awaitable[ModelResponse[Any]]],
    ) -> ModelResponse[Any]:
        request = request.override(model=self._resolve_model(request))
        return await handler(request)


def validate_subagent_frontmatter_model(
    *,
    content: str,
    agent_manager: Any,
    user_id: int,
) -> None:
    """Validate optional ``model:`` frontmatter on subagent markdown before persisting."""
    meta, _body = parse_frontmatter(content)
    raw = meta.get("model")
    if not isinstance(raw, str) or not raw.strip():
        return
    ref = raw.strip()
    if ref.lower() == "auto":
        return
    if "/" not in ref:
        raise OctopError(
            ErrorCode.FORBIDDEN,
            f"subagent model {ref!r} must reference an enabled provider/model",
        )
    providers = getattr(agent_manager, "providers", None)
    is_usable = getattr(providers, "is_model_ref_usable", None)
    if callable(is_usable):
        res = is_usable(ref)
        if res is False:
            raise OctopError(
                ErrorCode.FORBIDDEN,
                f"subagent model {ref!r} is disabled or unavailable",
            )
    assert_allowed = getattr(agent_manager, "_assert_model_ref", None)
    if callable(assert_allowed):
        assert_allowed(user_id, ref)


def install_subagent_model_guard() -> None:
    """Wrap ``HarnessAgent._resolve_subagents`` once to bind Octop's subagent model guard."""
    from octop_harness import HarnessAgent  # noqa: PLC0415

    original = HarnessAgent._resolve_subagents
    if getattr(original, "_octop_subagent_model_guard_wrapped", False):
        return

    def _wrapped_resolve_subagents(
        self: Any, *, parent_tools: list[Any] | None = None
    ) -> list[Any]:
        specs = original(self, parent_tools=parent_tools)
        guard = getattr(getattr(self, "_config", None), "_octop_subagent_model_guard", None)
        if not isinstance(guard, SubagentModelGuard):
            return specs
        protected: list[dict[str, Any]] = []
        for spec in specs:
            if not isinstance(spec, dict) or "runnable" in spec:
                protected.append(spec)
                continue
            item = dict(spec)
            raw_model = item.get("model")
            pinned = raw_model.strip() if isinstance(raw_model, str) and raw_model.strip() else None
            if pinned is not None:
                # Replace frontmatter model string before deepagents calls init_chat_model();
                # SubagentModelAccessMiddleware validates and builds the real chat model per turn.
                item["model"] = self._build_seed_model()
            middleware = list(item.get("middleware") or ())
            if not any(isinstance(m, SubagentModelAccessMiddleware) for m in middleware):
                middleware.append(SubagentModelAccessMiddleware(guard=guard, pinned_ref=pinned))
            item["middleware"] = middleware
            protected.append(item)
        return protected

    _wrapped_resolve_subagents._octop_subagent_model_guard_wrapped = True  # type: ignore[attr-defined]
    HarnessAgent._resolve_subagents = _wrapped_resolve_subagents  # type: ignore[method-assign]


__all__ = [
    "SubagentModelAccessMiddleware",
    "SubagentModelGuard",
    "install_subagent_model_guard",
    "validate_subagent_frontmatter_model",
]
