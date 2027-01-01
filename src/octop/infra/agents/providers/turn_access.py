"""Per-turn model access used to keep AUTO failover inside the caller's grants."""

from __future__ import annotations

from collections.abc import Iterator, Sequence
from contextlib import contextmanager
from contextvars import ContextVar, Token
from typing import Any

from octop.infra.users.groups import model_ref_allowed

_TURN_ACCESS: ContextVar[tuple[int, bool] | None] = ContextVar(
    "octop_turn_model_access",
    default=None,
)


def current_turn_model_access() -> tuple[int, bool] | None:
    """``(user_id, is_admin)`` for the active turn, or ``None`` when unset."""
    return _TURN_ACCESS.get()


@contextmanager
def turn_model_access(user_id: int, *, is_admin: bool) -> Iterator[None]:
    """Bind the caller whose model grants constrain this turn's AUTO failover."""
    token: Token[tuple[int, bool] | None] = _TURN_ACCESS.set((user_id, is_admin))
    try:
        yield
    finally:
        _TURN_ACCESS.reset(token)


def canonicalize_model_ref_for_grants(repos: Any, model_ref: str | None) -> str | None:
    """Normalize provider prefix casing against stored ProviderRow.name when exact lookup misses."""
    ref = (model_ref or "").strip()
    if not ref or "/" not in ref:
        return ref or None
    provider_name, _, model_id = ref.partition("/")
    provider_repo = getattr(repos, "provider_repo", None)
    if provider_repo is None:
        return ref
    get_by_name = getattr(provider_repo, "get_by_name", None)
    if callable(get_by_name) and get_by_name(provider_name) is not None:
        return ref
    list_all = getattr(provider_repo, "list_all", None)
    if callable(list_all):
        rows = list_all()
        if isinstance(rows, list):
            lowered = provider_name.lower()
            for row in rows:
                rname = getattr(row, "name", None)
                if isinstance(rname, str) and rname.lower() == lowered:
                    return f"{rname}/{model_id}"
    return ref


def filter_auto_route_candidates[T](candidates: Sequence[T], *, repos: Any) -> list[T]:
    """Drop candidates the current turn's user is not allowed to call.

    When no turn access is bound, the candidate list is unchanged.
    """
    access = current_turn_model_access()
    if access is None:
        return list(candidates)
    user_id, is_admin = access
    if not is_admin and user_id <= 0:
        return []
    return [
        candidate
        for candidate in candidates
        if model_ref_allowed(
            repos,
            user_id=user_id,
            is_admin=is_admin,
            model_ref=canonicalize_model_ref_for_grants(repos, str(getattr(candidate, "ref", ""))),
        )
    ]
