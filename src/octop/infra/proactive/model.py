"""Select the same authorized care model for settings and scheduled runs."""

from __future__ import annotations

from typing import TYPE_CHECKING

from octop.infra.agents.settings.memory_defaults import resolve_effective_memory_defaults

if TYPE_CHECKING:
    from octop.infra.agents.manager import AgentManager
    from octop.infra.db.repos.agents import AgentRow


def resolve_care_model_ref(
    manager: AgentManager, row: AgentRow | None, user_id: int, *, model_ref: str | None = None
) -> str | None:
    """Honor a pinned model or follow memory extraction, then the authorized chat route."""
    if row is None or user_id <= 0:
        return None

    def allowed(ref: str) -> bool:
        return manager.providers.is_model_ref_usable(ref) and manager.model_ref_allowed_for_user(
            user_id, ref
        )

    if model_ref:
        # Never silently send private episodes to a different provider for a pinned model.
        if (
            row.user_id is not None
            and row.user_id != user_id
            and not manager.model_ref_allowed_for_user(row.user_id, model_ref)
        ):
            return None
        return model_ref if allowed(model_ref) else None

    cfg = manager.get_config(row.agent_id)
    memory = resolve_effective_memory_defaults(
        cfg.get("memory"), manager.get_global_memory_defaults()
    )
    light = memory.effective_aux_model
    if light and allowed(light):
        return light
    default = manager.providers.resolve_explicit_default_model(row, cfg)
    if default and allowed(default):
        return default
    return manager.resolve_fallback_model_ref(user_id=user_id)
