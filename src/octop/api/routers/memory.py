"""Per-agent memory dashboard router.

Mounts at ``/api/agents/{agent_id}/memory/*`` and forwards each
endpoint to a single JSON-RPC method on the agent's
``octop_memory.Bridge``. The router itself contains no business
logic — every handler is one ``call_memory_rpc(...)`` call.

Surface (mirrors the design doc §6.2):

* ``POST .../atoms/list``                       → ``list_atoms``
* ``GET  .../atoms/{atom_id}``                  → ``memory_get`` (path projection)
* ``POST .../atoms``                            → ``create_atom``
* ``POST .../atoms/{atom_id}:replace``          → ``replace_atom``
* ``POST .../atoms/{atom_id}:deprecate``        → ``deprecate_atom``
* ``POST .../entities/list``                    → ``list_entities``
* ``GET  .../entities/{entity_id}``             → ``memory_get`` (page projection, may be empty)
* ``POST .../episodes/list``                    → ``list_episodes``
* ``POST .../journal/list``                     → ``list_journal``
* ``POST .../candidates/list``                  → ``list_candidates``
* ``GET  .../raw_events/{event_id}``            → ``get_raw_event``
* ``GET  .../candidates/{candidate_id}``        → ``get_candidate``
* ``POST .../candidates/{id}:promote``          → ``promote_candidate``
* ``POST .../candidates/{id}:reject``           → ``reject_candidate``
* ``GET  .../stats/counts``                     → ``stats_counts``
* ``GET  .../stats/growth?days=N``              → ``stats_growth``
* ``GET  .../stats/atom_kinds``                 → ``stats_atom_kinds``
* ``GET  .../journal/recent?limit=N``           → ``recent_journal``
* ``GET  .../terminal/about_me?limit=N``        → ``terminal_about_me``
* ``GET  .../terminal/current_focus``           → ``terminal_current_focus``
* ``GET  .../terminal/things_you_told_me``      → ``terminal_things_you_told_me``
* ``GET  .../terminal/recent_stories``          → ``terminal_recent_stories``
* ``GET  .../terminal/entities``                → ``terminal_entities``
"""

from __future__ import annotations

import json
import logging
from typing import Any, Literal, cast

from fastapi import APIRouter, Body, Depends, HTTPException, Query
from pydantic import BaseModel, Field

from octop.api.common.agent import assert_agent_owner, require_agent_owner_row
from octop.api.common.memory_client import call_memory_rpc
from octop.api.common.memory_model import validate_memory_model_ref
from octop.api.deps import current_user, get_server, require_permission
from octop.infra.agents.manager import memory_extract_supported_options
from octop.infra.agents.settings.memory_defaults import (
    MAX_EXTRACT_RULE_CHARS,
    GlobalMemoryDefaults,
    MemoryOverrideMode,
    normalize_rule_text,
    resolve_effective_memory_defaults,
)
from octop.infra.errors import ErrorCode, OctopError

logger = logging.getLogger(__name__)

router = APIRouter(dependencies=[Depends(require_permission("memory"))])

# Defaults mirror ``HarnessAgentConfig`` (octop_harness.config). Kept in sync
# manually — the dashboard writes these into the agent's ``config_json`` under
# the ``memory`` section, and ``AgentManager._build_harness_config`` reads them
# back when constructing the agent.
_EXTRACT_DEFAULTS: dict[str, Any] = {
    "memory_enabled": True,
    "memory_capture_enabled": True,
    "memory_recall_inject_enabled": True,
    "extract_on_session_end": True,
    "extract_trigger_mode": "idle",
    "extract_idle_seconds": 300.0,
    "extract_interval_seconds": 21600.0,
    # Model ref ("provider/model") used for extraction / promotion; None → AUTO
    # (follow the agent's effective chat model).
    "aux_model": None,
    "aux_model_mode": "inherit",
    # Retention / skip guidance for memory extraction (TencentCloud/Octop#2963).
    "extract_rules_mode": "inherit",
    "extract_keep_rules": "",
    "extract_skip_rules": "",
    # Aux-call options (TencentCloud/Octop#1360): how long a memory call may
    # wait and how much it may generate. None → harness defaults. These are
    # independent of the idle/interval trigger above, which only decides when
    # extraction fires.
    "extract_light_timeout_s": None,
    "extract_heavy_timeout_s": None,
    "extract_max_tokens": None,
    "extract_extra_body": None,
    "extract_thinking": "auto",
    "extract_max_retries": 2,
    "extract_retry_backoff_s": 1.0,
}
# Guard rails so a bad UI value can't schedule a hot loop or a never-firing timer.
_MIN_IDLE_SECONDS = 60.0  # UI minimum: one minute; zero must not disable extraction
_MIN_INTERVAL_SECONDS = 300.0  # 5 min floor for the fixed-interval sweep
_MAX_SECONDS = 7 * 24 * 3600.0  # 7 days
_MIN_AUX_TIMEOUT_SECONDS = 30.0  # below this even a warm-up cannot finish
_MAX_AUX_TOKENS = 65536


# ---------------------------------------------------------------------------
# Request bodies
# ---------------------------------------------------------------------------


class _ListAtomsBody(BaseModel):
    """Request body for ``POST .../atoms/list``.

    Mirrors the bridge ``list_atoms`` params. All fields optional.
    """

    entity_id: str | None = None
    candidate_type: str | None = Field(
        default=None,
        description="One of Fact / Decision / Task / Preference / ConflictCandidate",
    )
    importance_min: str | None = Field(default=None, description="low / medium / high")
    include_deprecated: bool = False
    query: str | None = None
    order_by: str | None = Field(default=None, description="created_at / occurred_at / importance")
    order: str | None = Field(default=None, description="asc / desc")
    offset: int | None = None
    limit: int | None = None


class _ListRawEventsBody(BaseModel):
    """Request body for ``POST .../raw_events/list``.

    Mirrors the bridge ``list_raw_events`` params. All fields optional.
    """

    session_id: str | None = None
    thread_id: str | None = None
    event_type: str | None = Field(
        default=None,
        description="One of user_message / assistant_message / tool_call / tool_result / ...",
    )
    query: str | None = None
    offset: int | None = None
    limit: int | None = None


class _ListEntitiesBody(BaseModel):
    entity_type: str | None = None
    query: str | None = None
    order_by: str | None = None
    order: str | None = None
    offset: int | None = None
    limit: int | None = None


class _ListEpisodesBody(BaseModel):
    emotion: str | None = None
    intensity_min: int | None = Field(default=None, ge=1, le=5)
    date_from: str | None = None
    date_to: str | None = None
    topic: str | None = None
    query: str | None = None
    offset: int | None = None
    limit: int | None = None


class _ListJournalBody(BaseModel):
    action: str | None = None
    target_type: str | None = Field(default=None, description="atom / entity / candidate")
    actor: str | None = None
    time_from: str | None = None
    time_to: str | None = None
    target_entity_id: str | None = None
    target_atom_id: str | None = None
    target_candidate_id: str | None = None
    offset: int | None = None
    limit: int | None = None


class _ListCandidatesBody(BaseModel):
    """Request body for ``POST .../candidates/list``.

    Mirrors the bridge ``list_candidates`` params. All fields optional;
    the bridge defaults ``status`` to ``pending`` so the empty body
    returns the work queue.
    """

    status: str | None = Field(
        default=None,
        description="pending / needs_review / conflict / promoted / rejected",
    )
    candidate_type: str | None = Field(
        default=None,
        description="One of Fact / Decision / Task / Preference / ConflictCandidate",
    )
    session_id: str | None = None
    target_entity_id: str | None = None
    time_from: str | None = None
    time_to: str | None = None
    query: str | None = None
    offset: int | None = None
    limit: int | None = None


class _ExtractConfigBody(BaseModel):
    """Request body for ``PUT .../memory/extract-config``.

    Controls when L0→L2/L3 distillation runs automatically. ``trigger_mode``
    selects the (mutually exclusive) cadence; the matching seconds field
    applies. All fields optional — omitted fields keep their stored value.
    """

    memory_enabled: bool | None = None
    memory_capture_enabled: bool | None = Field(
        default=None, description="Automatically record conversation events in memory"
    )
    memory_recall_inject_enabled: bool | None = Field(
        default=None, description="Automatically inject recalled memory into the agent context"
    )
    extract_on_session_end: bool | None = None
    extract_trigger_mode: str | None = Field(default=None, description="idle / interval")
    extract_idle_seconds: float | None = Field(
        default=None, description="mode=idle: seconds of inactivity before extract"
    )
    extract_interval_seconds: float | None = Field(
        default=None, description="mode=interval: seconds between sweeps"
    )
    aux_model_mode: MemoryOverrideMode | None = Field(
        default=None,
        description="'inherit' follows global defaults; 'custom' uses this expert's aux_model",
    )
    aux_model: str | None = Field(
        default=None,
        description="'provider/model' ref for extraction; '' or null resets to AUTO",
    )
    extract_rules_mode: MemoryOverrideMode | None = Field(
        default=None,
        description="'inherit' follows global memory rules; 'custom' uses this expert's rules",
    )
    extract_keep_rules: str | None = Field(
        default=None,
        description=(
            "Custom retention guidance describing information worth keeping "
            f"(at most {MAX_EXTRACT_RULE_CHARS} chars)."
        ),
    )
    extract_skip_rules: str | None = Field(
        default=None,
        description=(
            "Custom guidance describing information to skip during extraction "
            f"(at most {MAX_EXTRACT_RULE_CHARS} chars)."
        ),
    )
    extract_light_timeout_s: float | None = Field(
        default=None,
        allow_inf_nan=False,
        description=(
            "Read timeout in seconds for light memory calls (extraction); "
            "0 resets to the harness default. Distinct from the idle trigger."
        ),
    )
    extract_heavy_timeout_s: float | None = Field(
        default=None,
        allow_inf_nan=False,
        description=(
            "Read timeout in seconds for heavy memory calls (promotion / "
            "page regen); 0 resets to the harness default."
        ),
    )
    extract_max_tokens: int | None = Field(
        default=None,
        description=(
            "Output budget for candidate and episode extraction (128..65536). "
            "0 resets to the built-in 2048 tokens."
        ),
    )
    extract_extra_body: dict[str, Any] | None = Field(
        default=None,
        description=(
            "Vendor-specific request extras for OpenAI-compatible endpoints "
            "(e.g. thinking controls or reasoning_effort); applied only to the "
            "first selected model, not fallback models. {} resets to unset."
        ),
    )

    extract_thinking: Literal["auto", "off", "on"] | None = Field(
        default=None,
        description="Memory-only thinking: auto/off for supported models; on keeps the model default.",
    )
    extract_max_retries: int | None = Field(
        default=None,
        ge=0,
        le=10,
        strict=True,
        description="Extra attempts per model for transient failures. 0 disables retries; default 2.",
    )
    extract_retry_backoff_s: float | None = Field(
        default=None,
        ge=0,
        le=60,
        strict=True,
        allow_inf_nan=False,
        description="Base retry delay in seconds; doubles per retry, capped at 60s. Default 1.",
    )


class _RejectCandidateBody(BaseModel):
    reason: str | None = None
    actor: str | None = Field(default=None, description="user / auto / rule (defaults user)")


class _DeprecateAtomBody(BaseModel):
    reason: str | None = None
    actor: str | None = None


class _CreateAtomBody(BaseModel):
    assertion: str
    entity_id: str | None = None
    entity_name: str | None = None
    entity_type: str | None = Field(
        default=None, description="User / Person / Project / Decision / Task / Fact"
    )
    kind: str | None = Field(default=None, description="Fact / Decision / Task / Preference")
    importance: str | None = None
    confidence: str | None = None
    reason: str | None = None


class _ReplaceAtomBody(BaseModel):
    assertion: str
    reason: str | None = None


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------


def _strip_none(payload: dict[str, Any]) -> dict[str, Any]:
    """Remove ``None`` keys before forwarding so the bridge sees a clean dict.

    The bridge handlers treat ``None`` and "missing" identically; we
    drop them to keep the payload smaller and to avoid surprising
    handler validation that special-cases ``param is None``.
    """
    return {k: v for k, v in payload.items() if v is not None}


# ---------------------------------------------------------------------------
# Listings
# ---------------------------------------------------------------------------


class _AtlasIndexBody(BaseModel):
    offset: int = Field(default=0, ge=0)
    limit: int = Field(default=200, ge=1, le=500)
    query: str | None = None


@router.post("/agents/{agent_id}/memory/atlas/{source}/index")
async def list_atlas_index(
    agent_id: str,
    source: Literal["atoms", "candidates"],
    body: _AtlasIndexBody,
    as_user: int | None = None,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Project the existing scoped listings to layout metadata; details use the single-record routes."""
    page = call_memory_rpc(
        agent_id=agent_id,
        method="list_atoms" if source == "atoms" else "list_candidates",
        params=_strip_none(body.model_dump()),
        user=user,
        as_user=as_user,
        server=server,
    )
    fields: tuple[str, ...] = ("id", "importance", "confidence")
    if source == "atoms":
        fields += ("entity_id", "candidate_id", "kind")
    else:
        fields += (
            "target_entity_id",
            "candidate_type",
            "status",
            "subject_name",
            "subject_entity_type",
        )
    items = []
    for row in page["items"]:
        item = {field: row.get(field) for field in fields}
        if source == "candidates":
            # Review adapters sometimes copy the assertion into the subject as a placeholder.
            subject = (row.get("subject_name") or "").strip()
            assertion = (row.get("assertion") or "").strip()
            item["subject_name"] = "" if subject in (assertion, assertion[:80]) else subject
        items.append(item)
    return {"items": items, "total": page["total"], "has_more": page["has_more"]}


@router.post("/agents/{agent_id}/memory/atoms/list")
async def list_atoms(
    agent_id: str,
    body: _ListAtomsBody = Body(default_factory=_ListAtomsBody),
    as_user: int | None = None,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    return cast(
        dict[str, Any],
        call_memory_rpc(
            agent_id=agent_id,
            method="list_atoms",
            params=_strip_none(body.model_dump()),
            user=user,
            as_user=as_user,
            server=server,
        ),
    )


@router.post("/agents/{agent_id}/memory/raw_events/list")
async def list_raw_events(
    agent_id: str,
    body: _ListRawEventsBody = Body(default_factory=_ListRawEventsBody),
    as_user: int | None = None,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    return cast(
        dict[str, Any],
        call_memory_rpc(
            agent_id=agent_id,
            method="list_raw_events",
            params=_strip_none(body.model_dump()),
            user=user,
            as_user=as_user,
            server=server,
        ),
    )


@router.post("/agents/{agent_id}/memory/entities/list")
async def list_entities(
    agent_id: str,
    body: _ListEntitiesBody = Body(default_factory=_ListEntitiesBody),
    as_user: int | None = None,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    return cast(
        dict[str, Any],
        call_memory_rpc(
            agent_id=agent_id,
            method="list_entities",
            params=_strip_none(body.model_dump()),
            user=user,
            as_user=as_user,
            server=server,
        ),
    )


@router.post("/agents/{agent_id}/memory/episodes/list")
async def list_episodes(
    agent_id: str,
    body: _ListEpisodesBody = Body(default_factory=_ListEpisodesBody),
    as_user: int | None = None,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    return cast(
        dict[str, Any],
        call_memory_rpc(
            agent_id=agent_id,
            method="list_episodes",
            params=_strip_none(body.model_dump()),
            user=user,
            as_user=as_user,
            server=server,
        ),
    )


@router.post("/agents/{agent_id}/memory/journal/list")
async def list_journal(
    agent_id: str,
    body: _ListJournalBody = Body(default_factory=_ListJournalBody),
    as_user: int | None = None,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    return cast(
        dict[str, Any],
        call_memory_rpc(
            agent_id=agent_id,
            method="list_journal",
            params=_strip_none(body.model_dump()),
            user=user,
            as_user=as_user,
            server=server,
        ),
    )


@router.post("/agents/{agent_id}/memory/candidates/list")
async def list_candidates(
    agent_id: str,
    body: _ListCandidatesBody = Body(default_factory=_ListCandidatesBody),
    as_user: int | None = None,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    return cast(
        dict[str, Any],
        call_memory_rpc(
            agent_id=agent_id,
            method="list_candidates",
            params=_strip_none(body.model_dump()),
            user=user,
            as_user=as_user,
            server=server,
        ),
    )


# ---------------------------------------------------------------------------
# Single-row fetches
# ---------------------------------------------------------------------------


@router.get("/agents/{agent_id}/memory/raw_events/{event_id}")
async def get_raw_event(
    agent_id: str,
    event_id: str,
    as_user: int | None = None,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    return cast(
        dict[str, Any],
        call_memory_rpc(
            agent_id=agent_id,
            method="get_raw_event",
            params={"event_id": event_id},
            user=user,
            as_user=as_user,
            server=server,
        ),
    )


@router.get("/agents/{agent_id}/memory/candidates/{candidate_id}")
async def get_candidate(
    agent_id: str,
    candidate_id: str,
    as_user: int | None = None,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    return cast(
        dict[str, Any],
        call_memory_rpc(
            agent_id=agent_id,
            method="get_candidate",
            params={"candidate_id": candidate_id},
            user=user,
            as_user=as_user,
            server=server,
        ),
    )


@router.get("/agents/{agent_id}/memory/atoms/{atom_id}")
async def get_atom(
    agent_id: str,
    atom_id: str,
    as_user: int | None = None,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    return cast(
        dict[str, Any],
        call_memory_rpc(
            agent_id=agent_id,
            method="get_atom",
            params={"atom_id": atom_id},
            user=user,
            as_user=as_user,
            server=server,
        ),
    )


@router.get("/agents/{agent_id}/memory/entities/{entity_id}")
async def get_entity(
    agent_id: str,
    entity_id: str,
    as_user: int | None = None,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    return cast(
        dict[str, Any],
        call_memory_rpc(
            agent_id=agent_id,
            method="get_entity",
            params={"entity_id": entity_id},
            user=user,
            as_user=as_user,
            server=server,
        ),
    )


@router.get("/agents/{agent_id}/memory/episodes/{episode_id}")
async def get_episode(
    agent_id: str,
    episode_id: str,
    as_user: int | None = None,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    return cast(
        dict[str, Any],
        call_memory_rpc(
            agent_id=agent_id,
            method="get_episode",
            params={"episode_id": episode_id},
            user=user,
            as_user=as_user,
            server=server,
        ),
    )


# ---------------------------------------------------------------------------
# Stats / overview
# ---------------------------------------------------------------------------


@router.get("/agents/{agent_id}/memory/stats/counts")
async def stats_counts(
    agent_id: str,
    as_user: int | None = None,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    return cast(
        dict[str, Any],
        call_memory_rpc(
            agent_id=agent_id,
            method="stats_counts",
            params={},
            user=user,
            as_user=as_user,
            server=server,
        ),
    )


@router.get("/agents/{agent_id}/memory/stats/growth")
async def stats_growth(
    agent_id: str,
    days: int = Query(default=7, ge=1, le=90),
    as_user: int | None = None,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    return cast(
        dict[str, Any],
        call_memory_rpc(
            agent_id=agent_id,
            method="stats_growth",
            params={"days": days},
            user=user,
            as_user=as_user,
            server=server,
        ),
    )


@router.get("/agents/{agent_id}/memory/stats/atom_kinds")
async def stats_atom_kinds(
    agent_id: str,
    as_user: int | None = None,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    return cast(
        dict[str, Any],
        call_memory_rpc(
            agent_id=agent_id,
            method="stats_atom_kinds",
            params={},
            user=user,
            as_user=as_user,
            server=server,
        ),
    )


@router.get("/agents/{agent_id}/memory/journal/recent")
async def recent_journal(
    agent_id: str,
    limit: int = Query(default=5, ge=1, le=100),
    as_user: int | None = None,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    return cast(
        dict[str, Any],
        call_memory_rpc(
            agent_id=agent_id,
            method="recent_journal",
            params={"limit": limit},
            user=user,
            as_user=as_user,
            server=server,
        ),
    )


# ---------------------------------------------------------------------------
# Write actions
# ---------------------------------------------------------------------------


@router.post("/agents/{agent_id}/memory/candidates/{candidate_id}:promote")
async def promote_candidate(
    agent_id: str,
    candidate_id: str,
    as_user: int | None = None,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    return cast(
        dict[str, Any],
        call_memory_rpc(
            agent_id=agent_id,
            method="promote_candidate",
            params={"candidate_id": candidate_id},
            user=user,
            as_user=as_user,
            server=server,
        ),
    )


@router.post("/agents/{agent_id}/memory/candidates/{candidate_id}:reject")
async def reject_candidate(
    agent_id: str,
    candidate_id: str,
    body: _RejectCandidateBody = Body(default_factory=_RejectCandidateBody),
    as_user: int | None = None,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    params = _strip_none({"candidate_id": candidate_id, **body.model_dump()})
    return cast(
        dict[str, Any],
        call_memory_rpc(
            agent_id=agent_id,
            method="reject_candidate",
            params=params,
            user=user,
            as_user=as_user,
            server=server,
        ),
    )


@router.post("/agents/{agent_id}/memory/atoms/{atom_id}:deprecate")
async def deprecate_atom(
    agent_id: str,
    atom_id: str,
    body: _DeprecateAtomBody = Body(default_factory=_DeprecateAtomBody),
    as_user: int | None = None,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    params = _strip_none({"atom_id": atom_id, **body.model_dump()})
    return cast(
        dict[str, Any],
        call_memory_rpc(
            agent_id=agent_id,
            method="deprecate_atom",
            params=params,
            user=user,
            as_user=as_user,
            server=server,
        ),
    )


@router.post(
    "/agents/{agent_id}/memory/atoms",
    summary="Create a long-term memory",
    description=(
        "Creates a canonical memory under an existing or new entity. The request is recorded as actor=user; clients "
        "cannot override the audit actor."
    ),
)
async def create_atom(
    agent_id: str,
    body: _CreateAtomBody,
    as_user: int | None = None,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    return cast(
        dict[str, Any],
        call_memory_rpc(
            agent_id=agent_id,
            method="create_atom",
            params=_strip_none(body.model_dump()),
            user=user,
            as_user=as_user,
            server=server,
        ),
    )


@router.post(
    "/agents/{agent_id}/memory/atoms/{atom_id}:replace",
    summary="Correct a long-term memory",
    description=(
        "Creates a successor Atom and supersedes the active Atom without creating a conversation event or extraction "
        "candidate. The request is recorded as actor=user; clients cannot override the audit actor."
    ),
)
async def replace_atom(
    agent_id: str,
    atom_id: str,
    body: _ReplaceAtomBody,
    as_user: int | None = None,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    params = _strip_none({"atom_id": atom_id, **body.model_dump()})
    return cast(
        dict[str, Any],
        call_memory_rpc(
            agent_id=agent_id,
            method="replace_atom",
            params=params,
            user=user,
            as_user=as_user,
            server=server,
        ),
    )


# ---------------------------------------------------------------------------
# Terminal aggregator endpoints
# ---------------------------------------------------------------------------


def _terminal_endpoint(method_name: str) -> Any:
    """Build a no-body terminal_* endpoint with a ``limit`` query param.

    The 5 terminal cards have the same shape; this factory keeps the
    router compact without introducing a second router-mounting layer.
    """

    async def _handler(
        agent_id: str,
        limit: int = Query(default=5, ge=1, le=20),
        as_user: int | None = None,
        user: Any = Depends(current_user),
        server: Any = Depends(get_server),
    ) -> dict[str, Any]:
        return cast(
            dict[str, Any],
            call_memory_rpc(
                agent_id=agent_id,
                method=method_name,
                params={"limit": limit},
                user=user,
                as_user=as_user,
                server=server,
            ),
        )

    _handler.__name__ = method_name
    return _handler


router.add_api_route(
    "/agents/{agent_id}/memory/terminal/about_me",
    _terminal_endpoint("terminal_about_me"),
    methods=["GET"],
)
router.add_api_route(
    "/agents/{agent_id}/memory/terminal/current_focus",
    _terminal_endpoint("terminal_current_focus"),
    methods=["GET"],
)
router.add_api_route(
    "/agents/{agent_id}/memory/terminal/things_you_told_me",
    _terminal_endpoint("terminal_things_you_told_me"),
    methods=["GET"],
)
router.add_api_route(
    "/agents/{agent_id}/memory/terminal/recent_stories",
    _terminal_endpoint("terminal_recent_stories"),
    methods=["GET"],
)
router.add_api_route(
    "/agents/{agent_id}/memory/terminal/entities",
    _terminal_endpoint("terminal_entities"),
    methods=["GET"],
)


# ---------------------------------------------------------------------------
# Memory runtime and extraction config (read/write the agent's ``memory`` section)
# ---------------------------------------------------------------------------


def _read_extract_config(row: Any) -> dict[str, Any]:
    """Merge the stored ``memory`` config section over the defaults."""
    try:
        cfg = json.loads(row.config_json or "{}")
    except (TypeError, ValueError):
        cfg = {}
    mem = cfg.get("memory") if isinstance(cfg, dict) else None
    stored = mem if isinstance(mem, dict) else {}
    out = dict(_EXTRACT_DEFAULTS)
    for key in _EXTRACT_DEFAULTS:
        if key in stored:
            out[key] = stored[key]
    resolved = resolve_effective_memory_defaults(stored)
    out["aux_model_mode"] = resolved.aux_model_mode
    out["aux_model"] = resolved.aux_model
    out["extract_rules_mode"] = resolved.extract_rules_mode
    out["extract_keep_rules"] = resolved.extract_keep_rules
    out["extract_skip_rules"] = resolved.extract_skip_rules
    return out


def _extract_config_response(
    merged: dict[str, Any],
    *,
    global_defaults: GlobalMemoryDefaults,
    providers: Any,
) -> dict[str, Any]:
    """Attach global defaults summary, resolved effective values, and capabilities."""
    resolved = resolve_effective_memory_defaults(merged, global_defaults)
    global_aux = global_defaults.aux_model
    global_aux_usable = bool(providers.is_model_ref_usable(global_aux)) if global_aux else True
    effective_aux = resolved.effective_aux_model
    effective_aux_usable = (
        bool(providers.is_model_ref_usable(effective_aux)) if effective_aux else True
    )
    return {
        **merged,
        "aux_model_mode": resolved.aux_model_mode,
        "aux_model": resolved.aux_model,
        "extract_rules_mode": resolved.extract_rules_mode,
        "extract_keep_rules": resolved.extract_keep_rules,
        "extract_skip_rules": resolved.extract_skip_rules,
        "global_defaults": {
            "aux_model": global_aux,
            "aux_model_usable": global_aux_usable,
            "extract_keep_rules": global_defaults.extract_keep_rules,
            "extract_skip_rules": global_defaults.extract_skip_rules,
        },
        "effective": {
            "aux_model": effective_aux if effective_aux_usable else None,
            "aux_model_configured": effective_aux,
            "aux_model_usable": effective_aux_usable,
            "extract_keep_rules": resolved.effective_keep_rules,
            "extract_skip_rules": resolved.effective_skip_rules,
        },
        "supported_call_options": memory_extract_supported_options(),
    }


def _coerce_rule_text(name: str, value: Any) -> str:
    try:
        return normalize_rule_text(value, strict=True)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=f"{name}: {exc}") from exc


def _coerce_seconds(value: Any, *, minimum: float) -> float:
    seconds = float(value)
    if seconds < minimum:
        return minimum
    if seconds > _MAX_SECONDS:
        return _MAX_SECONDS
    return seconds


def _coerce_aux_timeout(value: Any) -> float | None:
    """Clamp an aux read timeout; ``<= 0`` resets to the harness default."""
    seconds = float(value)
    if seconds <= 0:
        return None
    return min(3600.0, _coerce_seconds(seconds, minimum=_MIN_AUX_TIMEOUT_SECONDS))


def _coerce_aux_max_tokens(value: Any) -> int | None:
    """Clamp the aux completion budget; ``<= 0`` resets to automatic."""
    tokens = int(value)
    if tokens <= 0:
        return None
    return max(128, min(tokens, _MAX_AUX_TOKENS))


def _coerce_aux_extra_body(value: Any) -> dict[str, Any] | None:
    """Normalize the aux ``extra_body``; empty object resets to unset."""
    if not isinstance(value, dict):
        raise HTTPException(status_code=400, detail="extract_extra_body must be a JSON object")
    return dict(value) or None


@router.get("/agents/{agent_id}/memory/extract-config")
async def get_extract_config(
    agent_id: str,
    as_user: int | None = None,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Return memory extraction timing, inheritance modes, and independent call options."""
    row = require_agent_owner_row(agent_id, user=user, as_user=as_user, server=server)
    registry = server.app_runtime.agent_registry
    return _extract_config_response(
        _read_extract_config(row),
        global_defaults=registry.get_global_memory_defaults(),
        providers=registry.providers,
    )


@router.put("/agents/{agent_id}/memory/extract-config")
async def put_extract_config(
    agent_id: str,
    body: _ExtractConfigBody = Body(default_factory=_ExtractConfigBody),
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Persist the extraction-trigger config and hot-reload the agent.

    Only owner or admin may write. Unknown/omitted fields keep their stored
    value; seconds are clamped to safe bounds and ``trigger_mode`` validated.
    """
    registry = server.app_runtime.agent_registry
    row = registry.get_row(agent_id)
    if row is None:
        raise OctopError(ErrorCode.AGENT_NOT_FOUND, f"agent {agent_id!r} not found")
    assert_agent_owner(row, user)

    merged = _read_extract_config(row)
    fields_set = body.model_fields_set
    patch = body.model_dump(exclude_none=True)

    for key in ("memory_enabled", "memory_capture_enabled", "memory_recall_inject_enabled"):
        if key in patch:
            merged[key] = bool(patch[key])
    if "extract_on_session_end" in patch:
        merged["extract_on_session_end"] = bool(patch["extract_on_session_end"])
    if "extract_trigger_mode" in patch:
        mode = str(patch["extract_trigger_mode"])
        if mode not in ("idle", "interval"):
            raise HTTPException(
                status_code=400, detail="extract_trigger_mode must be 'idle' or 'interval'"
            )
        merged["extract_trigger_mode"] = mode
    if "extract_idle_seconds" in patch:
        merged["extract_idle_seconds"] = _coerce_seconds(
            patch["extract_idle_seconds"], minimum=_MIN_IDLE_SECONDS
        )
    if "extract_interval_seconds" in patch:
        merged["extract_interval_seconds"] = _coerce_seconds(
            patch["extract_interval_seconds"], minimum=_MIN_INTERVAL_SECONDS
        )

    # Extraction model inheritance / custom override (#2963)
    if "aux_model_mode" in fields_set and body.aux_model_mode is not None:
        if body.aux_model_mode == "inherit":
            merged["aux_model_mode"] = "inherit"
            merged["aux_model"] = None
        else:
            merged["aux_model_mode"] = "custom"
            if "aux_model" in fields_set:
                merged["aux_model"] = validate_memory_model_ref(body.aux_model, registry, user.id)
    elif "aux_model" in patch:
        # Backward-compatible callers that only send ``aux_model``.
        validated = validate_memory_model_ref(body.aux_model, registry, user.id)
        merged["aux_model"] = validated
        merged["aux_model_mode"] = "custom" if validated is not None else "inherit"

    # Memory retention/skip rules inheritance / custom override (#2963)
    if "extract_rules_mode" in fields_set and body.extract_rules_mode is not None:
        if body.extract_rules_mode == "inherit":
            merged["extract_rules_mode"] = "inherit"
            merged["extract_keep_rules"] = ""
            merged["extract_skip_rules"] = ""
        else:
            merged["extract_rules_mode"] = "custom"
            if "extract_keep_rules" in fields_set:
                merged["extract_keep_rules"] = _coerce_rule_text(
                    "extract_keep_rules", body.extract_keep_rules
                )
            if "extract_skip_rules" in fields_set:
                merged["extract_skip_rules"] = _coerce_rule_text(
                    "extract_skip_rules", body.extract_skip_rules
                )
    elif "extract_keep_rules" in fields_set or "extract_skip_rules" in fields_set:
        if "extract_keep_rules" in fields_set:
            merged["extract_keep_rules"] = _coerce_rule_text(
                "extract_keep_rules", body.extract_keep_rules
            )
        if "extract_skip_rules" in fields_set:
            merged["extract_skip_rules"] = _coerce_rule_text(
                "extract_skip_rules", body.extract_skip_rules
            )
        if merged["extract_keep_rules"] or merged["extract_skip_rules"]:
            merged["extract_rules_mode"] = "custom"

    if "extract_light_timeout_s" in patch:
        merged["extract_light_timeout_s"] = _coerce_aux_timeout(patch["extract_light_timeout_s"])
    if "extract_heavy_timeout_s" in patch:
        merged["extract_heavy_timeout_s"] = _coerce_aux_timeout(patch["extract_heavy_timeout_s"])
    if "extract_max_tokens" in patch:
        merged["extract_max_tokens"] = _coerce_aux_max_tokens(patch["extract_max_tokens"])
    if "extract_extra_body" in patch:
        merged["extract_extra_body"] = _coerce_aux_extra_body(patch["extract_extra_body"])
    for key in ("extract_thinking", "extract_max_retries", "extract_retry_backoff_s"):
        if key in patch:
            merged[key] = patch[key]

    try:
        cfg = json.loads(row.config_json or "{}")
        if not isinstance(cfg, dict):
            cfg = {}
    except (TypeError, ValueError):
        cfg = {}
    existing_mem = cfg.get("memory")
    mem_section = dict(existing_mem) if isinstance(existing_mem, dict) else {}
    mem_section.update(merged)
    cfg["memory"] = mem_section

    await registry.update(agent_id, config_json=json.dumps(cfg))
    return _extract_config_response(
        merged,
        global_defaults=registry.get_global_memory_defaults(),
        providers=registry.providers,
    )


__all__ = ["router"]
