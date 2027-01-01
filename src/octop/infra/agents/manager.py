"""AgentManager — process-wide singleton managing all HarnessAgent instances."""

from __future__ import annotations

import asyncio
import hashlib
import importlib
import json
import logging
import os
import random
import re
import shutil
import sys
import threading
import time
from collections.abc import (
    AsyncIterator,
    Awaitable,
    Callable,
    Collection,
    Iterable,
    Iterator,
    Sequence,
)
from contextlib import asynccontextmanager, contextmanager, nullcontext, suppress
from contextvars import ContextVar
from dataclasses import dataclass, field, fields, replace
from pathlib import Path
from typing import TYPE_CHECKING, Any, cast

from octop_harness import HarnessAgent, HarnessAgentConfig, HarnessAgentManager
from octop_harness.backends import (
    destroy_persistent_sandbox,
    e2b_compat_spec_lifecycle,
    e2b_compat_spec_scope,
    spec_has_ephemeral_sandbox,
    spec_has_remote_sandbox,
)
from octop_harness.registry import AgentEntry
from octop_harness.security.models import SecurityPolicy
from octop_memory import MemoryService

from octop.i18n import tr
from octop.i18n.domains.agents import (
    AGENT_START_TIMEOUT,
    NO_MODELS_CONFIGURED,
    format_agent_start_error,
)
from octop.infra.a2a import RUNNER as A2A_RUNNER
from octop.infra.a2a import is_remote
from octop.infra.agents.acp import (
    attach_managed_turn,
    install_acp_file_edits,
    install_acp_permission_queue,
    install_acp_tool_titles,
)
from octop.infra.agents.memory.backend import memory_backend_from_agent_config
from octop.infra.agents.memory.slim import MemorySlimCoordinator
from octop.infra.agents.memory_shared_access import shared_memory_tools
from octop.infra.agents.providers import HostModelFactory, ProviderStore, sync_providers_to_harness
from octop.infra.agents.providers.health import (
    ModelHealthRegistry,
    provider_status,
    transient_model_failure,
)
from octop.infra.agents.providers.reasoning import reasoning_request_parameters
from octop.infra.agents.security import SecuritySettingsStore, ToolGuardRulesStore
from octop.infra.agents.security.hitl_session import (
    HitlSessionPolicyStore,
    apply_session_bypass,
    hitl_thread_scope,
    thread_id_from_request,
)
from octop.infra.agents.settings.acp import ACPSettingsStore, runtime_acp_config
from octop.infra.agents.settings.cls_observability import (
    ClsAgentApplication,
    ClsMetadata,
    ClsObservabilitySettings,
    ClsObservabilitySettingsStore,
    env_cls_enabled,
    env_cls_harness_config,
    env_cls_settings,
    probe_env_cls_connection,
)
from octop.infra.agents.settings.compaction import (
    COMPACTION_CONFIG_KEY,
    apply_compaction_update,
    harness_summarization_kwargs,
)
from octop.infra.agents.settings.decision import DecisionSettings, DecisionSettingsStore
from octop.infra.agents.settings.langfuse import LangfuseSettings, LangfuseSettingsStore
from octop.infra.agents.settings.media_generation import (
    MediaGenerationSettings,
    MediaGenerationSettingsStore,
    MediaProviderUpdate,
)
from octop.infra.agents.settings.memory_defaults import (
    GlobalMemoryDefaults,
    infer_aux_model_mode,
    infer_extract_rules_mode,
    load_global_memory_defaults,
    resolve_effective_memory_defaults,
    save_global_memory_defaults,
)
from octop.infra.agents.settings.profile import (
    dump_id_list,
    dumps_config,
    extract_profile_from_config,
    id_list_from_row,
    overlay_skill_package_ids,
    parse_config_json,
    strip_profile_config,
)
from octop.infra.agents.settings.runtime_limits import (
    AGENT_RUNTIME_CONFIG_KEYS,
    apply_agent_runtime_to_stream_request,
    call_guard_middleware,
    merge_agent_runtime_values,
    resolve_model_retry,
)
from octop.infra.agents.settings.runtime_limits import (
    resolve_context_max_tokens as config_context_max_tokens,
)
from octop.infra.backend.adapter import cube_spec_scope
from octop.infra.backend.cube_spec import apply_cube_ssl_cert, overlay_named_cube_connection
from octop.infra.backend.docker_spec import (
    enrich_docker_backend_spec,
    inject_docker_global_environment,
    omit_docker_volumes,
)
from octop.infra.backend.resolver import (
    default_agent_backend_spec,
    resolve_agent_backend_spec,
    windows_neutralize_host_root,
)
from octop.infra.connectors.builder import (
    build_mcp_server_configs_for_user,
    gateway_mcp_server_names,
    inject_missing_gateway_tools,
)
from octop.infra.connectors.service import ConnectorService
from octop.infra.db.repos.audit import ACTOR_SYSTEM
from octop.infra.desktop import desktop_shell_enabled
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.skills.presentation import apply_skill_presentation, localize_skill_summary
from octop.infra.skills.skill_package_store import SkillPackageStore
from octop.infra.skills.workspace_catalog import (
    list_workspace_skill_summaries,
    repair_workspace_skill_manifests,
)
from octop.infra.utils.locale import DEFAULT_LOCALE, Locale, resolve_user_locale
from octop.infra.utils.stream_close import close_event_stream
from octop.infra.utils.turn_failure import turn_model_scope
from octop.infra.utils.ulid import new_short_id

if TYPE_CHECKING:
    from octop.config import OctopConfig
    from octop.infra.a2a.peers import RemotePeers
    from octop.infra.agents.experts.catalog import ExpertCatalog
    from octop.infra.agents.plugins.manager import PluginManager
    from octop.infra.cron.manager import CronManager
    from octop.infra.db.repos.agents import AgentRow
    from octop.infra.db.services import RepoBundle
    from octop.infra.proactive.scheduler import ProactiveCareScheduler
    from octop.infra.utils.paths import PathLayout

logger = logging.getLogger(__name__)
_BUILTIN_MCP_FAILURE_COOLDOWN_S = 60.0

install_acp_permission_queue()
install_acp_tool_titles()
install_acp_file_edits()


def _log_desktop_start_stage(started: float, stage: str) -> None:
    if sys.platform == "win32" and desktop_shell_enabled():
        logger.info(
            "Desktop agent startup pid=%d start=%.6f stage=%s monotonic=%.6f",
            os.getpid(),
            started,
            stage,
            time.monotonic(),
        )


def _model_retry_on_failure(
    exc: Exception,
    *,
    agent_id: str = "",
    manager: AgentManager | None = None,
) -> str:
    # Legacy formatter for callers that explicitly request a recovery prompt.
    # Active agents use on_failure="error"; their entry points log the exception.
    from octop.i18n.domains.stream import exception_display_message, model_retry_failure_prompt
    from octop.infra.agents.security.hitl_session import current_hitl_thread_id
    from octop.infra.metrics import METRICS
    from octop.infra.utils.turn_failure import current_turn_model, log_turn_failure

    thread_id = current_hitl_thread_id() or ""
    model = current_turn_model()
    if not model and manager is not None and agent_id and thread_id:
        with suppress(Exception):
            model = manager.get_thread_model(agent_id, thread_id) or ""
    if not model and manager is not None and agent_id:
        with suppress(Exception):
            row = manager.get_row(agent_id)
            if row is not None:
                model = (row.default_model or "").strip()
    log_turn_failure(
        "model_retry",
        detail=exception_display_message(exc),
        agent_id=agent_id,
        thread_id=thread_id,
        model=model,
        exc=exc,
        level=logging.ERROR,
    )
    METRICS.inc("stream_errors_total")
    return model_retry_failure_prompt(exc, "en")


# Bounded parallelism for awaited provider/active-model reload batches.
_PROVIDER_RELOAD_CONCURRENCY = 6
# One hung remote backend must not block ``octop run`` from serving HTTP.
_AGENT_BOOT_START_TIMEOUT = 60.0
_SANDBOX_BIND_HELD: ContextVar[frozenset[str]] = ContextVar(
    "sandbox_bind_held", default=frozenset()
)

_AGENT_STATES_NEEDING_MODEL_RELOAD = frozenset({"failed", "created"})

_HARNESS_AGENT_CONFIG_FIELDS = frozenset(item.name for item in fields(HarnessAgentConfig))


def _reject_shared_memory_namespace(rows: list[Any], agent_id: str) -> None:
    """Refuse an id whose normalized memory name is already in use."""
    from octop.infra.agents.memory.thread_cleanup import memory_namespace

    target = memory_namespace(agent_id)
    for row in rows:
        other = str(row.agent_id)
        if other != agent_id and memory_namespace(other) == target:
            raise OctopError(
                ErrorCode.AGENT_ID_TAKEN,
                f"agent id {agent_id!r} collides with an existing agent",
            )


def skills_disabled_set(cfg: dict[str, Any]) -> set[str]:
    """Return the set of disabled skill slugs from agent config.

    Opt-in built-ins count as disabled until the agent's ``skills_enabled`` lists them.
    """
    from octop.infra.agents.builtin_skills import effective_skills_disabled  # noqa: PLC0415

    return effective_skills_disabled(cfg)


def tools_disabled_set(cfg: dict[str, Any]) -> set[str]:
    """Return disabled built-in tool names from agent config (critical stripped)."""
    from octop.infra.agents.settings.tool_catalog import tools_disabled_set as _tools_disabled_set

    return _tools_disabled_set(cfg)


def skill_package_ids_list(cfg: dict[str, Any]) -> list[str]:
    """Return non-empty skill package ids from agent config."""
    raw = cfg.get("skill_package_ids")
    if not isinstance(raw, list):
        return []
    return [str(item) for item in raw if str(item).strip()]


def _stored_id_list(value: Any) -> list[str]:
    """Normalize a persisted id list, whether it is already a list or JSON text."""
    if isinstance(value, list):
        return [str(item) for item in value if str(item).strip()]
    if isinstance(value, str) and value.strip():
        try:
            parsed = json.loads(value)
        except (json.JSONDecodeError, TypeError):
            return []
        if isinstance(parsed, list):
            return [str(item) for item in parsed if str(item).strip()]
    return []


def _memory_aux_model_settings(
    effective_aux_model: str | None,
    supported_fields: frozenset[str],
    is_ref_usable: Callable[[str], bool] | None,
) -> dict[str, Any]:
    """Map the effective ``aux_model`` ref onto both harness extraction tiers.

    A stale ref (provider deleted / model disabled since it was saved) is
    dropped with a warning so extraction falls back to the default model
    instead of failing at call time.
    """
    if (
        not isinstance(effective_aux_model, str)
        or not effective_aux_model.strip()
        or "memory_aux_light_model" not in supported_fields
        or "memory_aux_heavy_model" not in supported_fields
    ):
        return {}
    ref = effective_aux_model.strip()
    if is_ref_usable is not None and not is_ref_usable(ref):
        logger.warning(
            "memory aux_model %r no longer usable; falling back to the default model",
            ref,
        )
        return {}
    # One user-chosen model drives both extraction tiers.
    return {"memory_aux_light_model": ref, "memory_aux_heavy_model": ref}


def _supports_memory_extract_rules(supported_fields: frozenset[str]) -> bool:
    return {"memory_extract_keep_rules", "memory_extract_skip_rules"} <= supported_fields and bool(
        getattr(MemoryService, "supports_extraction_rules", False)
    )


def memory_extract_supported_options() -> list[str]:
    """Call options supported by the installed harness, for the settings UI."""
    fields = {
        "memory_capture_enabled": "memory_capture_enabled",
        "memory_recall_inject_enabled": "memory_recall_inject_enabled",
        "extract_max_tokens": "memory_extract_max_tokens",
        "extract_light_timeout_s": "memory_aux_light_timeout_s",
        "extract_heavy_timeout_s": "memory_aux_heavy_timeout_s",
        "extract_thinking": "memory_aux_thinking",
        "extract_extra_body": "memory_aux_extra_body",
        "extract_max_retries": "memory_aux_max_retries",
        "extract_retry_backoff_s": "memory_aux_retry_backoff_s",
    }
    supported = [key for key, field in fields.items() if field in _HARNESS_AGENT_CONFIG_FIELDS]
    if _supports_memory_extract_rules(_HARNESS_AGENT_CONFIG_FIELDS):
        supported.append("extract_rules")
    return supported


def _memory_extract_settings(
    cfg: dict[str, Any],
    *,
    supported_fields: frozenset[str] = _HARNESS_AGENT_CONFIG_FIELDS,
    is_ref_usable: Callable[[str], bool] | None = None,
    reasoning_for_ref: Callable[[str], dict[str, Any] | None] | None = None,
    global_defaults: GlobalMemoryDefaults | None = None,
) -> dict[str, Any]:
    """Extract the ``memory`` config section into HarnessAgentConfig kwargs.

    Mirrors the shape written by the dashboard's ``PUT .../memory/extract-config``
    endpoint, overlaid onto *global_defaults* for inherited fields. Only
    recognized keys are forwarded; anything missing falls through to
    HarnessAgentConfig's own defaults, so an agent with no ``memory`` section
    and empty global defaults behaves exactly as before.
    """
    raw_mem = cfg.get("memory")
    mem = raw_mem if isinstance(raw_mem, dict) else {}
    effective = resolve_effective_memory_defaults(mem, global_defaults)
    out: dict[str, Any] = _memory_aux_model_settings(
        effective.effective_aux_model, supported_fields, is_ref_usable
    )
    ref = out.get("memory_aux_light_model")
    if (
        ref
        and reasoning_for_ref is not None
        and "memory_aux_extra_body" in supported_fields
        and mem.get("extract_thinking", "auto") in ("auto", "off")
    ):
        capability = reasoning_for_ref(ref)
        if capability and capability.get("toggle"):
            # Models such as HY4 can spend the entire extraction budget on thinking.
            options = reasoning_request_parameters(capability, mode="disabled", effort=None)
            if provider_body := options.get("extra_body"):
                out["memory_aux_extra_body"] = provider_body
    if _supports_memory_extract_rules(supported_fields):
        if effective.effective_keep_rules:
            out["memory_extract_keep_rules"] = effective.effective_keep_rules
        if effective.effective_skip_rules:
            out["memory_extract_skip_rules"] = effective.effective_skip_rules
    if not mem:
        return out
    for key in ("memory_enabled", "memory_capture_enabled", "memory_recall_inject_enabled"):
        if key in supported_fields and isinstance(mem.get(key), bool):
            out[key] = mem[key]
    if "memory_extract_on_session_end" in supported_fields and isinstance(
        mem.get("extract_on_session_end"), bool
    ):
        out["memory_extract_on_session_end"] = mem["extract_on_session_end"]
    mode = mem.get("extract_trigger_mode")
    if mode in ("idle", "interval") and "memory_extract_trigger_mode" in supported_fields:
        out["memory_extract_trigger_mode"] = mode
    for src, dst in (
        ("extract_idle_seconds", "memory_extract_idle_seconds"),
        ("extract_interval_seconds", "memory_extract_interval_seconds"),
    ):
        val = mem.get(src)
        if (
            dst in supported_fields
            and isinstance(val, int | float)
            and not isinstance(val, bool)
            and val > 0
        ):
            out[dst] = float(val)

    # Aux-call options (#1360): read timeouts per tier, an extraction output
    # budget, and vendor request extras for the aux LLM. Forward-compat: only
    # forwarded when the installed octop-harness knows the field.
    for src, dst in (
        ("extract_light_timeout_s", "memory_aux_light_timeout_s"),
        ("extract_heavy_timeout_s", "memory_aux_heavy_timeout_s"),
    ):
        val = mem.get(src)
        if (
            dst in supported_fields
            and isinstance(val, int | float)
            and not isinstance(val, bool)
            and val > 0
        ):
            # Older API versions accepted timeouts beyond harness limits.
            out[dst] = max(30.0, min(3600.0, float(val)))
    max_tokens = mem.get("extract_max_tokens")
    if (
        "memory_extract_max_tokens" in supported_fields
        and isinstance(max_tokens, int)
        and not isinstance(max_tokens, bool)
        and max_tokens > 0
    ):
        out["memory_extract_max_tokens"] = max(128, min(65536, max_tokens))
    thinking = mem.get("extract_thinking")
    if thinking in ("auto", "off", "on") and "memory_aux_thinking" in supported_fields:
        out["memory_aux_thinking"] = thinking
    for src, dst in (
        ("extract_max_retries", "memory_aux_max_retries"),
        ("extract_retry_backoff_s", "memory_aux_retry_backoff_s"),
    ):
        value = mem.get(src)
        if (
            dst in supported_fields
            and isinstance(value, int | float)
            and not isinstance(value, bool)
        ):
            out[dst] = value
    extra_body = mem.get("extract_extra_body")
    has_aux_override = bool(effective.effective_aux_model)
    if (
        "memory_aux_extra_body" in supported_fields
        and isinstance(extra_body, dict)
        and extra_body
        and (not has_aux_override or "memory_aux_light_model" in out)
    ):
        out["memory_aux_extra_body"] = {**out.get("memory_aux_extra_body", {}), **extra_body}

    # octop-harness 0.9.5 predates the interval trigger fields. Keep
    # hot reload working against that release and approximate interval mode
    # with its per-session idle watchdog until a newer harness is installed.
    if (
        mode == "interval"
        and "memory_extract_trigger_mode" not in supported_fields
        and "memory_extract_idle_seconds" in supported_fields
    ):
        interval = mem.get("extract_interval_seconds")
        if isinstance(interval, int | float) and not isinstance(interval, bool) and interval > 0:
            out["memory_extract_idle_seconds"] = float(interval)
        logger.warning(
            "Installed octop-harness lacks interval memory extraction; "
            "falling back to the idle watchdog for this agent"
        )
    return out


def _resolve_memory_backend_kwargs(
    cfg: dict[str, Any],
    *,
    workspace_dir: Any,
    config: Any,
) -> dict[str, Any]:
    return memory_backend_from_agent_config(cfg, octop_config=config, workspace_dir=workspace_dir)


async def _fill_missing_subagent_colors(agent: Any, rows: list[dict[str, Any]]) -> None:
    """Copy ``color`` from workspace frontmatter when harness omitted it."""
    missing = [row for row in rows if not str(row.get("color") or "").strip() and row.get("path")]
    if not missing:
        return
    workspace = getattr(agent, "workspace", None)
    aread = getattr(workspace, "aread_text", None)
    if not callable(aread):
        return
    from octop.infra.utils.frontmatter import parse_frontmatter

    for row in missing:
        path = str(row.get("path") or "")
        try:
            text = await aread(path)
        except (OSError, TypeError, ValueError):
            continue
        if not isinstance(text, str) or not text:
            continue
        meta, _body = parse_frontmatter(text)
        color = str(meta.get("color") or "").strip()
        if color:
            row["color"] = color


# ---------------------------------------------------------------------------
# Data types
# ---------------------------------------------------------------------------

# Custom agent ids become workspace directory names (~/.octop/agents/<id>/),
# so restrict to a conservative slug charset — no separators, dots, or
# unicode — to keep every downstream path/URL usage safe.
_CUSTOM_AGENT_ID_RE = re.compile(r"^[a-zA-Z0-9][a-zA-Z0-9_-]{1,62}[a-zA-Z0-9]$")


def validate_custom_agent_id(agent_id: str) -> str:
    """Validate a user-supplied agent id; raise ``OctopError`` when invalid."""
    if not _CUSTOM_AGENT_ID_RE.fullmatch(agent_id):
        raise OctopError(
            ErrorCode.AGENT_ID_INVALID,
            "agent id must be 3-64 chars of letters/digits/underscore/hyphen, "
            "starting and ending with a letter or digit",
        )
    lowered = agent_id.lower()
    if lowered in _RESERVED_AGENT_IDS:
        raise OctopError(ErrorCode.AGENT_ID_INVALID, f"agent id {agent_id!r} is reserved")
    return agent_id


# Lowercase names that would collide with workspace-adjacent directories or
# well-known URL/route segments.
_RESERVED_AGENT_IDS = frozenset({"api", "admin", "agents", "experts"})


@dataclass
class AgentCreateSpec:
    """Input for :meth:`AgentManager.create`."""

    name: str
    agent_id: str | None = None
    user_id: int | None = None
    description: str | None = None
    persona_mbti: str | None = None
    default_model: str | None = None
    system_prompt: str | None = None
    icon: str | None = None
    template_name: str | None = None
    is_shared: bool = False
    icon_name: str | None = None
    icon_url: str | None = None
    color: str | None = None
    skill_package_ids: list[str] | None = None
    published_expert_id: str | None = None
    welcome_message: str | None = None
    knowledge_base_ids: list[str] | None = None
    mcp_servers: list[str] | None = None
    runtime_config: dict[str, Any] = field(default_factory=dict)
    config: dict[str, Any] = field(default_factory=dict)
    kind: str = "expert"
    member_ids: list[str] = field(default_factory=list)


def _sanitize_bound_mcp_tools(agent: Any) -> None:
    """Clamp MCP tool names already bound on *agent* to the 64-char LLM limit."""
    from octop.infra.agents.plugins.plugin_tool_names import sanitize_plugin_tool_names

    tools = list(getattr(agent, "_mcp_tools", []) or [])
    if not tools:
        return
    before = [str(getattr(t, "name", "")) for t in tools]
    sanitize_plugin_tool_names(tools)
    if before != [str(getattr(t, "name", "")) for t in tools]:
        agent.replace_mcp_tools(tools)


def _bind_custom_mcp_tools(
    agent: Any,
    name: str,
    tools: list[Any],
    *,
    user_id: int | None,
) -> None:
    """Attach custom MCP tools, replacing that server when another user owns the slot.

    A shared expert's harness has one short name. The owner's tools and a
    viewer's same-named server both land on ``{name}_*``, and ``append`` keeps
    the first set. Record who was bound so the next turn can swap.
    """
    prefix = f"{name}_"
    current_names: Any = getattr(agent, "_mcp_tool_name_set", frozenset())
    occupied = isinstance(current_names, frozenset) and any(
        isinstance(tool_name, str) and tool_name.startswith(prefix) for tool_name in current_names
    )
    if occupied:
        existing = getattr(agent, "_mcp_tools", None)
        kept = (
            [
                tool
                for tool in existing
                if not str(getattr(tool, "name", "") or "").startswith(prefix)
            ]
            if isinstance(existing, list)
            else []
        )
        agent.replace_mcp_tools([*kept, *tools])
    else:
        agent.append_mcp_tools(tools)
    if user_id is None:
        return
    book = getattr(agent, "_mcp_attached_user", None)
    attached: dict[str, int] = book if isinstance(book, dict) else {}
    attached[name] = user_id
    agent._mcp_attached_user = attached


_WINDOWS_PROVIDER_SDKS: dict[str, str] = {
    "openai": "langchain_openai",
    "openai_responses": "langchain_openai",
    "anthropic": "langchain_anthropic",
}


def _preload_windows_provider_sdks(
    providers: object,
    *,
    platform: str | None = None,
) -> list[str]:
    """Import configured provider SDKs on the main thread on Windows.

    Prevents ``.pyd`` imports from racing with AnyIO ``WorkerThread.start()``
    during the first lazy agent build after uvicorn starts listening.
    """
    if (sys.platform if platform is None else platform) != "win32":
        return []
    if not isinstance(providers, Iterable):
        return []

    seen: set[str] = set()
    loaded: list[str] = []
    for provider in providers:
        proto = getattr(provider, "protocol", None)
        if not isinstance(proto, str):
            continue
        sdk = _WINDOWS_PROVIDER_SDKS.get(proto.strip().lower())
        if sdk is None or sdk in seen or sdk in sys.modules:
            continue
        seen.add(sdk)
        try:
            importlib.import_module(sdk)
        except Exception:
            logger.debug("failed to preload Windows provider SDK %s", sdk, exc_info=True)
            continue
        loaded.append(sdk)
    return loaded


# ---------------------------------------------------------------------------
# AgentManager
# ---------------------------------------------------------------------------


class AgentManager:
    """Process-wide singleton: owns harness HarnessAgentManager + all HarnessAgent instances.

    On boot, reads enabled agents from the DB. Agents already marked ``running``
    stay unloaded until this process actually uses them. Provides CRUD that
    stays in sync between DB and runtime.

    Row data is always read directly from the DB — no in-process row cache —
    so callers always see the latest persisted state.

    Public surface (by concern):
      - Lifecycle: boot / shutdown, start / stop individual agents
      - CRUD: create / update / delete
      - Reads: get_row, list_*, get_config, resolve_user_agent
      - Runtime: get_agent, stream / call / HITL / thread model
      - Hot-reload: reload*, on_provider_changed, reload_octop_harnesss
      - Connectors: reload_connectors*, prepare_chat_mcp
      - Settings stores: langfuse, security, acp_settings, tool_guard_rules, providers
    """

    # ------------------------------------------------------------------
    # Lifecycle — construction, wiring, boot / shutdown
    # ------------------------------------------------------------------

    def __init__(
        self,
        *,
        repos: RepoBundle,
        paths: PathLayout,
        config: OctopConfig | None = None,
        expert_catalog: ExpertCatalog | None = None,
        plugin_manager: PluginManager | None = None,
    ) -> None:
        self._repos = repos
        self._remote_peers: RemotePeers | None = None
        self._paths = paths
        from octop.config import OctopConfig as _OctopConfig  # noqa: PLC0415

        self._config = config or _OctopConfig()
        self._expert_catalog = expert_catalog
        self._plugin_manager = plugin_manager
        self._cron_manager: CronManager | None = None
        self._proactive_scheduler: ProactiveCareScheduler | None = None
        self._on_agent_started: Callable[[str], Awaitable[None]] | None = None
        self._team_processor: Any | None = None
        self._hitl_session_store: HitlSessionPolicyStore | None = None
        from octop.infra.agents.teams import TeamJobTracker, TeamService

        self._team_jobs = TeamJobTracker()
        self._teams = TeamService(
            repos,
            self._team_jobs,
            workspace_for=self.workspace_for_agent,
        )
        self._harness_manager: HarnessAgentManager | None = None
        self.memory_slim = MemorySlimCoordinator(self)
        self._lock = asyncio.Lock()
        # Serialize start/reload per agent so parallel provider reloads cannot
        # double-register the same harness id ("already exists in the registry").
        self._agent_lifecycle_locks: dict[str, asyncio.Lock] = {}
        # Serialize harness execution per thread. Dashboard turns are queued by
        # the channel debounce lock, but POST /chat/hitl/resume (and cron)
        # drive the same checkpoint without it — two concurrent executions on
        # one thread interleave LangGraph checkpoint writes.
        self._thread_execution_locks: dict[tuple[str, str], asyncio.Lock] = {}
        self._active_invocations: dict[str, int] = {}
        # Background workspace archives of CubeSandbox turns (one task per agent).
        self._archive_tasks: dict[str, asyncio.Task[None]] = {}
        self._archive_dirty: set[str] = set()
        self._invocation_waiters: dict[str, int] = {}
        self._history_backfills: dict[str, asyncio.Event] = {}
        # Agents whose SQLite file should be rebuilt once they are idle.
        self._reclaim_pending: set[str] = set()
        self._maintenance_holds: dict[str, asyncio.Event] = {}
        self._reclaim_task: asyncio.Task[None] | None = None
        self._reclaim_sweep_task: asyncio.Task[None] | None = None
        self._reclaim_wake: asyncio.Event | None = None
        # Pending rebuilds, carrying the connector user for shared agents.
        self._reload_dirty: dict[str, int | None] = {}
        self._bootstrap_graph_refresh_pending: set[str] = set()
        # Completion latch set by the bootstrap callback. Do not cache False:
        # the middleware can complete between dashboard polls.
        self._bootstrap_known: dict[str, bool] = {}
        # Chat user id used to resolve connectors when agent.user_id is NULL (shared agents).
        self._connector_user_override: dict[str, int] = {}
        self._langfuse = LangfuseSettingsStore(
            settings_repo=repos.settings_repo,
            secret_repo=repos.secret_repo,
        )
        self._cls_observability = ClsObservabilitySettingsStore(
            settings_repo=repos.settings_repo,
            secret_repo=repos.secret_repo,
        )
        self._decision = DecisionSettingsStore(
            settings_repo=repos.settings_repo,
            secret_repo=repos.secret_repo,
        )
        self._media_generation = MediaGenerationSettingsStore(
            settings_repo=repos.settings_repo,
            secret_repo=repos.secret_repo,
        )
        self._security = SecuritySettingsStore(settings_repo=repos.settings_repo)
        self._acp_settings = ACPSettingsStore(
            settings_repo=repos.settings_repo,
            agents_repo=repos.agent_repo,
        )
        self._tool_guard_rules = ToolGuardRulesStore(paths=paths, settings=repos.settings_repo)
        self._providers = ProviderStore(
            provider_repo=repos.provider_repo,
            paths=paths,
        )
        self._host_models = HostModelFactory()
        self._model_health = ModelHealthRegistry()
        self._connector_svc = ConnectorService(
            repo=repos.connector_repo,
            secret_repo=repos.secret_repo,
            settings_repo=repos.settings_repo,
            config=self._config,
        )
        # User-scoped custom MCP tools: (user_id, server_name, fingerprint) -> tools
        self._mcp_tool_cache: dict[tuple[int, str, str], list[Any]] = {}
        self._mcp_tool_cache_locks: dict[tuple[int, str], asyncio.Lock] = {}
        self._mcp_tool_cache_guard = asyncio.Lock()
        self._mcp_tool_cache_global_gen: int = 0
        self._mcp_tool_cache_user_gen: dict[int, int] = {}
        self._mcp_tool_cache_entry_gen: dict[tuple[int, str], int] = {}
        self._builtin_mcp_failures: dict[tuple[int, str], tuple[float, int | None, str]] = {}
        # Sanitized plugin tool name → original label (per agent, rebuilt on reload).
        self._plugin_tool_labels: dict[str, dict[str, str]] = {}

    def replace_persistence(self, repos: RepoBundle, config: OctopConfig) -> None:
        """Retarget repos/config and rebuild settings stores after control-plane rebind."""
        self._repos = repos
        self._remote_peers = None
        self._config = config
        self._langfuse = LangfuseSettingsStore(
            settings_repo=repos.settings_repo,
            secret_repo=repos.secret_repo,
        )
        self._cls_observability = ClsObservabilitySettingsStore(
            settings_repo=repos.settings_repo,
            secret_repo=repos.secret_repo,
        )
        self._decision = DecisionSettingsStore(
            settings_repo=repos.settings_repo,
            secret_repo=repos.secret_repo,
        )
        self._media_generation = MediaGenerationSettingsStore(
            settings_repo=repos.settings_repo,
            secret_repo=repos.secret_repo,
        )
        self._security = SecuritySettingsStore(settings_repo=repos.settings_repo)
        self._acp_settings = ACPSettingsStore(
            settings_repo=repos.settings_repo,
            agents_repo=repos.agent_repo,
        )
        self._tool_guard_rules = ToolGuardRulesStore(
            paths=self._paths, settings=repos.settings_repo
        )
        self._providers = ProviderStore(
            provider_repo=repos.provider_repo,
            paths=self._paths,
        )
        self._connector_svc = ConnectorService(
            repo=repos.connector_repo,
            secret_repo=repos.secret_repo,
            settings_repo=repos.settings_repo,
            config=self._config,
        )

    def set_cron_manager(self, cron_manager: CronManager) -> None:
        """Attach the process-wide CronManager (must be set before boot())."""
        self._cron_manager = cron_manager

    def set_on_agent_started(self, callback: Callable[[str], Awaitable[None]] | None) -> None:
        """Run after an expert finishes loading. Used to deliver a pending channel intro."""
        self._on_agent_started = callback

    def set_proactive_scheduler(self, scheduler: ProactiveCareScheduler) -> None:
        """Attach the process-wide proactive-care scheduler (optional; used after create/delete)."""
        self._proactive_scheduler = scheduler

    def set_team_processor(self, team_processor: Any | None) -> None:
        """Attach harness TeamProcessor (GlobalProcessor); required before boot()."""
        self._team_processor = team_processor
        if self._harness_manager is not None:
            self._install_team_host_dispatch()

    def set_hitl_session_store(self, store: HitlSessionPolicyStore | None) -> None:
        """Attach the thread-scoped HITL bypass store (set before boot())."""
        self._hitl_session_store = store

    @property
    def teams(self) -> Any:
        return self._teams

    async def boot(self, *, agent_ids: frozenset[str] | None = None) -> None:
        """Start the harness runtime and agents.

        When ``agent_ids`` is set (``octop acp``), only those agents start,
        including rows whose ``last_state`` is ``stopped`` or ``running``.
        Full ``octop run`` leaves a previously running expert unloaded until
        the next use, and starts an enabled expert that has not run yet.
        """
        from octop.infra.agents.middleware.lazy_prompt_caching import (  # noqa: PLC0415
            install_lazy_prompt_caching,
        )
        from octop.infra.agents.middleware.subagent_model_access import (  # noqa: PLC0415
            install_subagent_model_guard,
        )

        install_lazy_prompt_caching()
        install_subagent_model_guard()
        self._tool_guard_rules.ensure_seeded()
        providers = self._providers.build_harness_configs()
        _preload_windows_provider_sdks(providers)
        self._harness_manager = HarnessAgentManager(
            providers=providers,
            langfuse=self._resolve_observability_harness_config(),
            team_processor=self._team_processor,
            file_logging=False,
        )
        self._host_models.sync(providers)
        if self._harness_manager is not None:
            self._harness_manager.team.bind_peer_enrich(self._refresh_peer_entry)
            proc = self._team_processor
            if proc is not None:
                prepare = getattr(proc, "prepare_peer_session", None)
                after = getattr(proc, "record_peer_turn", None)
                if prepare is not None or after is not None:
                    self._harness_manager.team.bind_peer_session(prepare=prepare, after=after)
            self._install_team_host_dispatch()
            from octop.infra.agents.teams.team_manager import (  # noqa: PLC0415
                wire_shared_member_peers,
            )

            wire_shared_member_peers(
                self._harness_manager.team,
                load_agent=self.get_row,
                load_user=self._repos.user_repo.get,
                roster_visible=self._teams.viewer_may_run_roster_member,
                list_user_agents=lambda uid: self._repos.agent_repo.list_by_user(
                    uid, include_disabled=False
                ),
                is_runtime_pending=self._expert_runtime_pending,
            )
            self._harness_manager.set_security_policy(self._security.harness_policy())

        rows = self._repos.agent_repo.list_all(include_disabled=False)
        for row in rows:
            if agent_ids is not None:
                if row.agent_id not in agent_ids:
                    continue
            else:
                if row.last_state == "stopped":
                    continue
                # ``running`` survives restart, but the harness does not. The next
                # conversation or scheduled run loads it. Pending covers a failed
                # first start that has not succeeded yet. ``octop acp`` passes
                # ``agent_ids`` and needs those harnesses in this process now.
                if row.last_state == "running" or self._expert_runtime_pending(row):
                    continue
            try:
                await asyncio.wait_for(
                    self._start_agent(row),
                    timeout=_AGENT_BOOT_START_TIMEOUT,
                )
            except TimeoutError:
                if self._octop_harness_or_none(row.agent_id) is not None:
                    self._repos.agent_repo.set_state(row.agent_id, "running", error=None)
                    logger.warning(
                        "Agent %s start exceeded %.0fs but is already registered",
                        row.agent_id,
                        _AGENT_BOOT_START_TIMEOUT,
                    )
                    continue
                logger.error(
                    "Agent %s start timed out after %.0fs; continuing boot",
                    row.agent_id,
                    _AGENT_BOOT_START_TIMEOUT,
                )
                self._repos.agent_repo.set_state(
                    row.agent_id,
                    "failed",
                    error=AGENT_START_TIMEOUT,
                )

    async def shutdown(self) -> None:
        self._reload_dirty.clear()
        # The idle sweep reads the control-plane DB on a worker thread. Wait for
        # that read to finish before the caller closes the shared connection.
        sweep = self._reclaim_sweep_task
        self._reclaim_sweep_task = None
        if sweep is not None and not sweep.done():
            try:
                await sweep
            except Exception:
                logger.warning("idle reclaim sweep failed during shutdown", exc_info=True)
        self._reclaim_pending.clear()
        # The idle sweep runs list_all on a worker thread. Cancelling that
        # task does not stop the thread, so wait until the scan returns before
        # the caller closes the control-plane connection.
        sweep_task = self._reclaim_sweep_task
        self._reclaim_sweep_task = None
        if sweep_task is not None and not sweep_task.done():
            await sweep_task
        reclaim_task = self._reclaim_task
        self._reclaim_task = None
        if reclaim_task is not None and not reclaim_task.done():
            reclaim_task.cancel()
            with suppress(asyncio.CancelledError):
                await reclaim_task
        await self.memory_slim.close()
        async with self._lock:
            if self._harness_manager:
                try:
                    # Drain SQLite workers before the owning event loop can close.
                    await self._harness_manager.aclose()
                except Exception:
                    logger.exception("harness_manager.aclose() failed")
                self._harness_manager = None
            self._host_models.close()

    # ------------------------------------------------------------------
    # Exposed stores & paths (read-only accessors)
    # ------------------------------------------------------------------

    @property
    def providers(self) -> ProviderStore:
        return self._providers

    @property
    def host_models(self) -> HostModelFactory:
        """One-shot model access outside an agent turn."""
        return self._host_models

    @property
    def security(self) -> SecuritySettingsStore:
        return self._security

    @property
    def acp_settings(self) -> ACPSettingsStore:
        return self._acp_settings

    @property
    def tool_guard_rules(self) -> ToolGuardRulesStore:
        return self._tool_guard_rules

    @property
    def langfuse(self) -> LangfuseSettingsStore:
        return self._langfuse

    @property
    def cls_observability(self) -> ClsObservabilitySettingsStore:
        return self._cls_observability

    def active_observability_backend(self) -> str:
        """Return which tracing backend is currently active: cls | langfuse | cls_env | none."""
        if self._cls_observability.load().configured:
            return "cls"
        if self._langfuse.load().configured:
            return "langfuse"
        if env_cls_enabled():
            return "cls_env"
        return "none"

    def effective_cls_settings(self) -> tuple[str, ClsObservabilitySettings]:
        backend = self.active_observability_backend()
        if backend == "cls_env":
            return backend, env_cls_settings()
        return backend, self._cls_observability.load()

    async def test_effective_cls_connection(self, locale: str) -> dict[str, Any]:
        backend, cfg = self.effective_cls_settings()
        if not cfg.can_probe:
            key = "environment_incomplete" if backend == "cls_env" else "saved_incomplete"
            return {
                "ok": False,
                "api_ok": None,
                "otlp_ok": None,
                "error": tr(f"cls_cli.{key}", locale),
            }
        if backend == "cls_env":
            return await probe_env_cls_connection(cfg)
        return await self._cls_observability.test_connection()

    def _resolve_observability_harness_config(self) -> Any | None:
        cls_cfg = self._cls_observability.harness_config()
        if cls_cfg is not None:
            return cls_cfg
        if self._langfuse.load().configured:
            return self._langfuse.harness_config()
        env_cfg = env_cls_harness_config()
        if env_cfg is not None:
            return env_cfg
        return self._langfuse.harness_config()

    def _sync_observability_to_harness(self) -> None:
        if self._harness_manager is not None:
            self._harness_manager.set_langfuse(self._resolve_observability_harness_config())

    @property
    def decision(self) -> DecisionSettingsStore:
        return self._decision

    @property
    def media_generation(self) -> MediaGenerationSettingsStore:
        return self._media_generation

    @property
    def paths(self) -> PathLayout:
        return self._paths

    def _runtime_memory_namespace(self, agent_id: str) -> str:
        from octop.infra.agents.memory.thread_cleanup import runtime_memory_namespace_for

        return runtime_memory_namespace_for(
            agent_id,
            self._repos.agent_repo.list_all(include_disabled=True),
        )

    @property
    def harness_manager(self) -> HarnessAgentManager | None:
        return self._harness_manager

    @property
    def octop_config(self) -> OctopConfig:
        return self._config

    # ------------------------------------------------------------------
    # CRUD — persist agent rows and sync harness runtime
    # ------------------------------------------------------------------

    async def create(
        self,
        spec: AgentCreateSpec,
        *,
        defer_bootstrap: bool = False,
        workspace_initializer: Callable[[AgentRow, Any], Awaitable[None]] | None = None,
    ) -> AgentRow:
        """Create a new agent, persist to DB, and register with harness."""
        async with self._lock:
            self._assert_agent_name_available(spec.user_id, spec.name)
            if spec.agent_id:
                validate_custom_agent_id(spec.agent_id)
                if is_remote(spec.agent_id) and not (
                    spec.kind == "managed" and spec.config.get("managed_runner") == A2A_RUNNER
                ):
                    raise OctopError(ErrorCode.AGENT_ID_INVALID, "Reserved A2A id")
                if self._repos.agent_repo.get(spec.agent_id) is not None:
                    raise OctopError(
                        ErrorCode.AGENT_ID_TAKEN,
                        f"agent_id {spec.agent_id!r} already exists",
                    )
                agent_id = spec.agent_id
            else:
                for _ in range(16):
                    agent_id = new_short_id()
                    if self._repos.agent_repo.get(agent_id) is None:
                        break
                else:
                    raise RuntimeError("failed to allocate unique agent_id")
            _reject_shared_memory_namespace(
                self._repos.agent_repo.list_all(include_disabled=True),
                agent_id,
            )
            runtime_config = dict(spec.runtime_config)
            compaction_set = COMPACTION_CONFIG_KEY in runtime_config
            compaction_value = runtime_config.pop(COMPACTION_CONFIG_KEY, None)
            config = merge_agent_runtime_values(spec.config, runtime_config)
            if compaction_set:
                config = apply_compaction_update(config, compaction_value)
            if spec.persona_mbti:
                config["persona"] = spec.persona_mbti.upper()
            from octop.infra.agents.workspace.dir import (  # noqa: PLC0415
                DEFAULT_SYSTEM_FILES_PATH,
                assert_backend_not_control_plane,
                assert_safe_workspace_dir,
                default_agent_workspace_dir,
                seed_workspace_dir_on_create,
            )
            from octop.infra.users.resource_policy import (
                POLICY_MAX_AGENTS,
                POLICY_WORKSPACE_ROOT_DIR,
                apply_default_backend_type,
                apply_workspace_root_to_config,
                assert_agent_quota_available,
                effective_workspace_root_dir,
                max_agents_of,
                raise_if_backend_outside_user_root,
                raise_if_backend_types_disallowed,
                raise_if_workspace_dir_outside_user_root,
            )

            kind = spec.kind if spec.kind in {"expert", "team", "managed"} else "expert"
            if kind == "managed":
                from octop.infra.agents.managed import (  # noqa: PLC0415
                    apply_managed_backend,
                    managed_default_workspace,
                    pin_managed_runtime,
                    require_managed_fields,
                )

                apply_managed_backend(config)
                pin_managed_runtime(config)
                raw_workspace = config.get("workspace_dir")
                if spec.user_id is None and (
                    not isinstance(raw_workspace, str) or not raw_workspace.strip()
                ):
                    config["workspace_dir"] = managed_default_workspace(agent_id)
                runner_raw = config.get("managed_runner")
                if not isinstance(runner_raw, str) or not runner_raw.strip():
                    require_managed_fields(config)
            elif spec.user_id is not None:
                apply_default_backend_type(self._repos.user_policy_repo, spec.user_id, config)
            if spec.user_id is not None:
                if kind != "team":
                    assert_agent_quota_available(
                        self._repos.user_policy_repo,
                        self._repos.agent_repo,
                        spec.user_id,
                    )
                apply_workspace_root_to_config(
                    self._repos.user_policy_repo,
                    spec.user_id,
                    config,
                    fill_missing=True,
                )
                raise_if_backend_outside_user_root(
                    self._repos.user_policy_repo,
                    spec.user_id,
                    config.get("backend"),
                )
                allowed_workspace_root = effective_workspace_root_dir(
                    self._repos.user_policy_repo.get(spec.user_id, POLICY_WORKSPACE_ROOT_DIR)
                )
                if allowed_workspace_root is None:
                    # Without an admin-configured workspace_root_dir policy, ignore
                    # any request-supplied workspace_dir and use the server-assigned
                    # directory for this agent.
                    config.pop("workspace_dir", None)
                else:
                    raise_if_workspace_dir_outside_user_root(
                        self._repos.user_policy_repo,
                        spec.user_id,
                        config,
                    )
                self._assert_named_storage_backends(spec.user_id, config.get("backend"))
                raise_if_backend_types_disallowed(
                    self._repos.user_policy_repo,
                    spec.user_id,
                    config.get("backend"),
                    named_kind=self._named_storage_kind,
                )
                self._assert_model_ref(spec.user_id, spec.default_model)

            assert_backend_not_control_plane(
                config.get("backend"),
                paths=self._paths,
                agent_id=agent_id,
                storage_backend_repo=getattr(self._repos, "storage_backend_repo", None),
            )
            raw_explicit_ws = config.get("workspace_dir")
            workspace_dir_was_configured = isinstance(raw_explicit_ws, str) and bool(
                raw_explicit_ws.strip()
            )
            if isinstance(raw_explicit_ws, str) and raw_explicit_ws.strip():
                assert_safe_workspace_dir(
                    raw_explicit_ws,
                    config,
                    paths=self._paths,
                    agent_id=agent_id,
                )

            # Create-time: user-assigned workspace_dir wins when allowed by policy;
            # otherwise allocate the server-assigned default directory.
            # After insert, resolve_workspace_dir reads the DB value as source of truth.
            # Defer mkdir until the atomic quota check succeeds.
            seed_workspace_dir_on_create(config, paths=self._paths, agent_id=agent_id, ensure=False)
            if kind == "managed":
                from octop.infra.agents.managed import require_managed_fields  # noqa: PLC0415

                require_managed_fields(config)
            # ``system_files_path`` is an internal layout control and must not
            # be user-configurable. New agents always use the default prefix.
            config.pop("system_files_path", None)
            config["system_files_path"] = DEFAULT_SYSTEM_FILES_PATH
            if kind == "managed":
                from octop.infra.agents.managed import managed_project_root  # noqa: PLC0415

                runner = config.get("managed_runner")
                if isinstance(runner, str) and runner.strip():
                    config["system_files_path"] = managed_project_root(runner)
            profile = extract_profile_from_config(config)
            config = strip_profile_config(config)
            from octop.infra.agents.experts.lazy_runtime import (  # noqa: PLC0415
                mark_runtime_pending,
                should_defer_expert_runtime,
            )

            template_for_defer = spec.template_name or profile.get("template_name")
            published_for_defer = spec.published_expert_id or profile.get("published_expert_id")
            kind_for_defer = spec.kind if spec.kind in {"expert", "team"} else "expert"
            defer_runtime = should_defer_expert_runtime(
                kind=kind_for_defer,
                template_name=template_for_defer if isinstance(template_for_defer, str) else None,
                published_expert_id=(
                    published_for_defer if isinstance(published_for_defer, str) else None
                ),
            )
            if defer_runtime:
                mark_runtime_pending(config)
            package_ids_json = (
                dump_id_list(spec.skill_package_ids)
                if spec.skill_package_ids is not None
                else profile.get("skill_package_ids")
            )
            knowledge_ids_json = (
                dump_id_list(spec.knowledge_base_ids)
                if spec.knowledge_base_ids is not None
                else profile.get("knowledge_base_ids")
            )
            if spec.kind == "team":
                mcp_servers_json: str | None = dump_id_list([])
            elif spec.mcp_servers is not None:
                mcp_servers_json = dump_id_list(spec.mcp_servers)
            else:
                raw_mcp = profile.get("mcp_servers")
                mcp_servers_json = raw_mcp if isinstance(raw_mcp, str) else None
            if spec.user_id is not None:
                self._assert_skill_packages_visible(
                    spec.user_id,
                    _stored_id_list(package_ids_json),
                )
                self.validate_knowledge_base_ids(
                    spec.user_id,
                    _stored_id_list(knowledge_ids_json),
                )
            self._repos.agent_repo.create(
                agent_id=agent_id,
                user_id=spec.user_id,
                name=spec.name,
                description=spec.description,
                persona_mbti=spec.persona_mbti,
                default_model=spec.default_model,
                system_prompt=spec.system_prompt,
                config_json=json.dumps(config) if config else None,
                icon=spec.icon,
                template_name=spec.template_name or profile.get("template_name"),
                color=spec.color or profile.get("color"),
                icon_name=spec.icon_name or profile.get("icon_name"),
                icon_url=spec.icon_url or profile.get("icon_url"),
                skill_package_ids=package_ids_json,
                published_expert_id=spec.published_expert_id or profile.get("published_expert_id"),
                welcome_message=(
                    spec.welcome_message
                    if spec.welcome_message is not None
                    else profile.get("welcome_message")
                ),
                knowledge_base_ids=knowledge_ids_json,
                mcp_servers=mcp_servers_json,
                kind=kind,
                max_agents=(
                    max_agents_of(self._repos.user_policy_repo.get(spec.user_id, POLICY_MAX_AGENTS))
                    if spec.user_id is not None and kind != "team"
                    else None
                ),
            )
            try:
                if workspace_dir_was_configured:
                    seed_workspace_dir_on_create(config, paths=self._paths, agent_id=agent_id)
                else:
                    default_agent_workspace_dir(
                        self._paths,
                        agent_id,
                        cfg=config,
                        ensure=True,
                    )
            except OSError:
                self._repos.agent_repo.delete(agent_id)
                raise
            row = self._repos.agent_repo.get(agent_id)
            assert row is not None
            if spec.is_shared:
                self._repos.agent_repo.set_shared(agent_id, True)
                row = self._repos.agent_repo.get(agent_id)
                assert row is not None
            if spec.kind == "team":
                from octop.infra.agents.teams.service import seed_team_template

                try:
                    workspace = await asyncio.to_thread(self._backend_workspace_for_row, row)
                    await seed_team_template(
                        workspace,
                        member_ids=list(spec.member_ids or []),
                    )
                except Exception:
                    await self._abort_incomplete_create(agent_id)
                    raise
            elif spec.template_name:
                await self._seed_expert_template(row, spec.template_name)
            if workspace_initializer is not None:
                try:
                    workspace = await asyncio.to_thread(self._backend_workspace_for_row, row)
                    await workspace_initializer(row, workspace)
                    row = self._repos.agent_repo.get(agent_id)
                    assert row is not None
                except Exception:
                    await self._abort_incomplete_create(agent_id)
                    raise
            if defer_runtime:
                # Chat treats ``running`` as ready. The harness stays unloaded
                # until the first turn or an explicit start.
                self._repos.agent_repo.set_state(agent_id, "running", error=None)
                row = self._repos.agent_repo.get(agent_id)
                assert row is not None
            elif defer_bootstrap:
                self._repos.agent_repo.set_state(agent_id, "starting")
                row = self._repos.agent_repo.get(agent_id)
                assert row is not None
                asyncio.create_task(
                    self._complete_create_bootstrap(row),
                    name=f"bootstrap-agent-{agent_id}",
                )
            else:
                try:
                    agent = await self._start_agent(row, init_workspace=True)
                except Exception:
                    if spec.kind == "team":
                        await self._abort_incomplete_create(agent_id)
                    raise
                if agent is not None and spec.kind == "team":
                    team_backend = self._backend_spec_for_row(row)
                    if spec_has_ephemeral_sandbox(team_backend):
                        from octop.infra.agents.teams.service import seed_team_template

                        workspace = await asyncio.to_thread(self._backend_workspace_for_row, row)
                        await seed_team_template(
                            workspace,
                            member_ids=list(spec.member_ids or []),
                        )
                elif agent is not None and spec.template_name:
                    expert_backend = self._backend_spec_for_row(row)
                    if spec_has_ephemeral_sandbox(expert_backend):
                        await self._seed_expert_template(row, spec.template_name)
                    reload = getattr(agent, "reload_subagents", None)
                    if callable(reload):
                        await asyncio.to_thread(reload)
            self._repos.audit_repo.write(
                actor=ACTOR_SYSTEM, action="agent.create", target=agent_id, payload=spec.name
            )
            if self._proactive_scheduler is not None:
                self._proactive_scheduler.ensure_scheduled(agent_id)
            return row

    async def _abort_incomplete_create(self, agent_id: str) -> None:
        """Best-effort rollback after a failed create. Caller holds ``_lock``."""
        try:
            if self._harness_manager is not None:
                await self._harness_manager.aremove_agent(agent_id)
        except Exception:
            logger.exception("abort team create: harness remove failed for %s", agent_id)
        try:
            row = self._repos.agent_repo.get(agent_id)
            workspace_dir = self.resolve_workspace_dir(agent_id, persist_if_missing=False)
            if row is not None:
                from octop.infra.agents.memory.thread_cleanup import (  # noqa: PLC0415
                    agent_config_from_row,
                    delete_agent_memory_and_checkpoints,
                )

                cfg = agent_config_from_row(row)
                await asyncio.to_thread(
                    delete_agent_memory_and_checkpoints,
                    agent_id=agent_id,
                    thread_ids=self._repos.thread_repo.list_ids_for_agent(agent_id),
                    cfg=cfg,
                    octop_config=self._config,
                    workspace_dir=workspace_dir,
                    paths=self._paths,
                    namespace=self._runtime_memory_namespace(agent_id),
                )
                from octop.infra.agents.workspace.dir import remove_agent_host_dirs  # noqa: PLC0415

                await asyncio.to_thread(
                    remove_agent_host_dirs, cfg, paths=self._paths, agent_id=agent_id
                )
            elif await asyncio.to_thread(workspace_dir.exists):
                managed = {
                    self._paths.agent_workspace(agent_id).resolve(),
                    (self._paths.root / "workspaces" / agent_id).resolve(),
                }
                if workspace_dir.resolve() in managed:
                    await asyncio.to_thread(shutil.rmtree, workspace_dir)
        except OSError:
            logger.exception("abort team create: rmtree failed for %s", agent_id)
        except Exception:
            logger.exception("abort team create: memory purge failed for %s", agent_id)
        try:
            self._repos.agent_repo.delete(agent_id)
        except Exception:
            logger.exception("abort team create: db delete failed for %s", agent_id)

    def _preserve_internal_layout(
        self,
        agent_id: str,
        cfg: dict[str, Any],
        *,
        pin_workspace_dir: bool = False,
    ) -> dict[str, Any]:
        """Keep the internal layout keys that user-facing config updates must not rewrite.

        ``system_files_path`` stays exactly as stored: a legacy agent without it keeps the root
        layout, so a value a client invents is dropped.

        ``pin_workspace_dir`` additionally pins ``workspace_dir`` to the stored value. User-facing
        updates need it — rewriting the directory relocates the agent's workspace, so a scoped or
        container agent would resolve to the classic layout and lose sight of its skills, sessions
        and generated files. The directory is chosen at create and stays fixed. Internal persists
        do not pin: the resolver and the create path must still be able to write it.
        """
        out = dict(cfg)
        row = self._repos.agent_repo.get(agent_id)
        current_raw = parse_config_json(row.config_json) if row and row.config_json else {}
        if "system_files_path" in current_raw:
            out["system_files_path"] = current_raw["system_files_path"]
        else:
            out.pop("system_files_path", None)
        if pin_workspace_dir:
            if "workspace_dir" in current_raw:
                out["workspace_dir"] = current_raw["workspace_dir"]
            else:
                out.pop("workspace_dir", None)
        return out

    async def update(self, agent_id: str, **kwargs: Any) -> AgentRow:
        """Update agent config in DB and reload harness agent in the background."""
        runtime_updates = {
            key: kwargs.pop(key) for key in AGENT_RUNTIME_CONFIG_KEYS if key in kwargs
        }
        compaction_set = COMPACTION_CONFIG_KEY in kwargs
        compaction_value = kwargs.pop(COMPACTION_CONFIG_KEY, None)
        if runtime_updates or compaction_set:
            raw_config = kwargs.get("config_json")
            if raw_config is None:
                current_row = self._repos.agent_repo.get(agent_id)
                if current_row is None:
                    raise OctopError(ErrorCode.AGENT_NOT_FOUND, f"agent {agent_id!r} not found")
                raw_config = current_row.config_json
            try:
                parsed_config = json.loads(raw_config or "{}")
            except (json.JSONDecodeError, TypeError):
                parsed_config = {}
            if not isinstance(parsed_config, dict):
                parsed_config = {}
            if runtime_updates:
                parsed_config = merge_agent_runtime_values(parsed_config, runtime_updates)
            if compaction_set:
                parsed_config = apply_compaction_update(parsed_config, compaction_value)
            kwargs["config_json"] = json.dumps(parsed_config)
        if "config_json" in kwargs:
            parsed_profile_cfg = parse_config_json(
                kwargs["config_json"] if isinstance(kwargs["config_json"], str) else None
            )
            parsed_profile_cfg = self._preserve_internal_layout(
                agent_id, parsed_profile_cfg, pin_workspace_dir=True
            )
            owner_row = self._repos.agent_repo.get(agent_id)
            previous_cfg = parse_config_json(owner_row.config_json) if owner_row is not None else {}
            if owner_row is not None and getattr(owner_row, "kind", None) == "managed":
                from octop.infra.agents.managed import preserve_managed_config  # noqa: PLC0415

                preserve_managed_config(
                    parsed_profile_cfg,
                    previous_cfg,
                )
            if "backend" not in parsed_profile_cfg and "backend" in previous_cfg:
                parsed_profile_cfg["backend"] = previous_cfg["backend"]
            if (
                not compaction_set
                and COMPACTION_CONFIG_KEY not in parsed_profile_cfg
                and owner_row is not None
            ):
                previous = previous_cfg.get(COMPACTION_CONFIG_KEY)
                if isinstance(previous, dict):
                    parsed_profile_cfg[COMPACTION_CONFIG_KEY] = previous
            from octop.infra.agents.workspace.dir import (  # noqa: PLC0415
                assert_backend_not_control_plane,
            )

            assert_backend_not_control_plane(
                parsed_profile_cfg.get("backend"),
                paths=self._paths,
                agent_id=agent_id,
                storage_backend_repo=getattr(self._repos, "storage_backend_repo", None),
            )
            if owner_row is not None and owner_row.user_id is not None:
                from octop.infra.users.resource_policy import (
                    POLICY_WORKSPACE_ROOT_DIR,
                    apply_workspace_root_to_config,
                    effective_workspace_root_dir,
                    persisted_workspace_within_root,
                    raise_if_backend_outside_user_root,
                    raise_if_backend_types_disallowed,
                )

                allowed_root = effective_workspace_root_dir(
                    self._repos.user_policy_repo.get(owner_row.user_id, POLICY_WORKSPACE_ROOT_DIR)
                )
                workspace_in_jail = persisted_workspace_within_root(
                    parsed_profile_cfg, allowed_root
                )
                if workspace_in_jail:
                    apply_workspace_root_to_config(
                        self._repos.user_policy_repo,
                        owner_row.user_id,
                        parsed_profile_cfg,
                        fill_missing=False,
                    )
                raise_if_backend_outside_user_root(
                    self._repos.user_policy_repo,
                    owner_row.user_id,
                    parsed_profile_cfg.get("backend"),
                    reject_host_root=bool(allowed_root) and not workspace_in_jail,
                )
                self._assert_named_storage_backends(
                    owner_row.user_id,
                    parsed_profile_cfg.get("backend"),
                )
                raise_if_backend_types_disallowed(
                    self._repos.user_policy_repo,
                    owner_row.user_id,
                    parsed_profile_cfg.get("backend"),
                    named_kind=self._named_storage_kind,
                    previous=previous_cfg.get("backend"),
                )
            lifted = extract_profile_from_config(parsed_profile_cfg)
            kwargs["config_json"] = dumps_config(parsed_profile_cfg)
            for key, value in lifted.items():
                kwargs.setdefault(key, value)
        if "default_model" in kwargs:
            model_owner = self._repos.agent_repo.get(agent_id)
            if model_owner is not None and model_owner.user_id is not None:
                self._assert_model_ref(model_owner.user_id, kwargs.get("default_model"))
        new_name = kwargs.get("name")
        if isinstance(new_name, str):
            row = self._repos.agent_repo.get(agent_id)
            if row is None:
                raise OctopError(ErrorCode.AGENT_NOT_FOUND, f"agent {agent_id!r} not found")
            if new_name != row.name:
                self._assert_agent_name_available(
                    row.user_id,
                    new_name,
                    exclude_agent_id=agent_id,
                )
        self._repos.agent_repo.update_config(agent_id, **kwargs)
        row = self._repos.agent_repo.get(agent_id)
        if row is None:
            raise OctopError(ErrorCode.AGENT_NOT_FOUND, f"agent {agent_id!r} not found")
        self._schedule_reload(agent_id)
        return row

    async def set_shared(self, agent_id: str, shared: bool) -> AgentRow:
        """Persist whether other users may access this agent."""
        existing = self._repos.agent_repo.get(agent_id)
        if existing is None:
            raise OctopError(ErrorCode.AGENT_NOT_FOUND, f"agent {agent_id!r} not found")
        self._repos.agent_repo.set_shared(agent_id, shared)
        row = self._repos.agent_repo.get(agent_id)
        if row is None:
            raise OctopError(ErrorCode.AGENT_NOT_FOUND, f"agent {agent_id!r} not found")
        return row

    def set_icon_url(self, agent_id: str, icon_url: str | None) -> AgentRow:
        """Persist display avatar URL without reloading the harness agent."""
        row = self._repos.agent_repo.get(agent_id)
        if row is None:
            raise OctopError(ErrorCode.AGENT_NOT_FOUND, f"agent {agent_id!r} not found")
        self._repos.agent_repo.update_config(agent_id, icon_url=icon_url)
        updated = self._repos.agent_repo.get(agent_id)
        if updated is None:
            raise OctopError(ErrorCode.AGENT_NOT_FOUND, f"agent {agent_id!r} not found")
        return updated

    async def delete(self, agent_id: str) -> None:
        """Remove agent from DB, harness runtime, workspace, memory, and checkpoints.

        Checkpoint rows and Postgres memory namespaces are not foreign keys
        of ``agents``. They are deleted before the agent row. If that purge
        fails, the row stays so the delete can be retried.
        """
        row = self._repos.agent_repo.get(agent_id)
        if row is None:
            raise OctopError(ErrorCode.AGENT_NOT_FOUND, f"agent {agent_id!r} not found")
        self._teams.assert_can_delete_agent(agent_id)
        from octop.infra.agents.memory.thread_cleanup import (  # noqa: PLC0415
            agent_config_from_row,
            delete_agent_memory_and_checkpoints,
        )
        from octop.infra.agents.teams import is_team_agent

        cfg = agent_config_from_row(row)
        affected_teams: list[str] = []
        thread_ids = self._repos.thread_repo.list_ids_for_agent(agent_id)
        workspace_dir = self.resolve_workspace_dir(agent_id, persist_if_missing=False)
        async with self._lock:
            if not is_team_agent(row):
                try:
                    affected_teams = self._teams.drop_member(agent_id)
                except Exception:
                    logger.exception("failed to drop deleted expert %s from team rosters", agent_id)
            await asyncio.to_thread(self._quiesce_octop_memory, agent_id)
            await self._harness_manager.aremove_agent(agent_id)  # type: ignore[union-attr]
            try:
                # ``named`` refs must be expanded before the sandbox is detected.
                backend_spec = self._backend_spec_for_row(row, cfg=cfg)
            except (OctopError, ValueError):
                logger.warning("cannot resolve backend of %s; skip CubeSandbox cleanup", agent_id)
                backend_spec = None
            if (
                self._agent_cube_spec(backend_spec) is not None
                or self._agent_persistent_e2b_compat_spec(backend_spec) is not None
                or self._agent_persistent_opensandbox_spec(backend_spec) is not None
            ):
                async with self._ahold_sandbox_bind(row):
                    prepared = self._prepare_opensandbox_backend(
                        self._prepare_e2b_compat_backend(
                            self._prepare_cube_backend(
                                backend_spec, row, include_workspace_backup=False
                            ),
                            row,
                        ),
                        row,
                    )
                    await asyncio.to_thread(
                        destroy_persistent_sandbox,
                        prepared,
                        scopes=("agent",),
                    )
                    self._clear_agent_sandbox_binding(row, prepared)
            elif self._agent_docker_spec(backend_spec) is not None:
                async with self._ahold_sandbox_bind(row):
                    prepared = self._prepare_docker_backend(backend_spec, row)
                    self._clear_agent_sandbox_binding(row, prepared)
        self._bootstrap_known.pop(agent_id, None)
        self._plugin_tool_labels.pop(agent_id, None)
        await asyncio.to_thread(
            delete_agent_memory_and_checkpoints,
            agent_id=agent_id,
            thread_ids=thread_ids,
            cfg=cfg,
            octop_config=self._config,
            workspace_dir=workspace_dir,
            paths=self._paths,
            namespace=self._runtime_memory_namespace(agent_id),
        )
        try:
            from octop.infra.agents.workspace.dir import remove_agent_host_dirs  # noqa: PLC0415

            await asyncio.to_thread(
                remove_agent_host_dirs, cfg, paths=self._paths, agent_id=agent_id
            )
        except OSError:
            logger.exception("rmtree failed for %s; agent removed from DB anyway", workspace_dir)
        self._repos.agent_repo.delete(agent_id)
        if getattr(self, "_remote_peers", None) is not None:
            self.remote_peers.forget(agent_id)
        if getattr(row, "id", None) and hasattr(self._repos, "settings_repo"):
            await asyncio.to_thread(self._repos.settings_repo.delete, f"a2a.{row.id}")
            await asyncio.to_thread(self._repos.settings_repo.delete, f"a2ajobs.{row.id}")
        from octop.infra.users.groups import RESOURCE_EXPERT, GroupAccess  # noqa: PLC0415

        GroupAccess(self._repos).clear(RESOURCE_EXPERT, agent_id)
        if self._proactive_scheduler is not None:
            self._proactive_scheduler.cancel(agent_id)
        self._repos.audit_repo.write(actor=ACTOR_SYSTEM, action="agent.delete", target=agent_id)
        for team_id in affected_teams:
            try:
                await self.reload(team_id)
            except Exception:
                logger.exception("failed to reload team %s after dropping %s", team_id, agent_id)

    async def start(self, agent_id: str) -> None:
        """Load agent into harness runtime (no-op config merge)."""
        async with self._lock:
            row = self._repos.agent_repo.get(agent_id)
            if row is None:
                raise OctopError(ErrorCode.AGENT_NOT_FOUND, f"agent {agent_id!r} not found")
            cfg = self._agent_config_dict(row)
            try:
                self._assert_backend_types_allowed_for_row(row, cfg.get("backend"))
            except OctopError as exc:
                self._repos.agent_repo.set_state(
                    agent_id, "failed", error=format_agent_start_error(exc)
                )
                raise
            if self._expert_runtime_pending(row):
                await self.ensure_expert_runtime(agent_id, honor_stopped=False)
                return
            await self._start_agent(row, init_workspace=False)

    def _expert_runtime_pending(self, row: AgentRow) -> bool:
        from octop.infra.agents.experts.lazy_runtime import runtime_pending  # noqa: PLC0415

        return runtime_pending(self._agent_config_dict(row))

    def _clear_expert_runtime_pending(self, agent_id: str) -> None:
        from octop.infra.agents.experts.lazy_runtime import (  # noqa: PLC0415
            PENDING_KEY,
            runtime_pending,
        )

        cfg = self.get_config(agent_id)
        if not runtime_pending(cfg):
            return
        cfg.pop(PENDING_KEY, None)
        self.persist_harness_config(agent_id, cfg)

    def is_project_runtime(self, agent_id: str) -> bool:
        """True when *agent_id* refers to a decoupled project workspace runtime."""
        from octop.infra.agents.project_runtime import is_project_runtime_id  # noqa: PLC0415

        repos = getattr(self, "_repos", None)
        ws_repo = getattr(repos, "workspace_repo", None) if repos is not None else None
        return is_project_runtime_id(agent_id, ws_repo)

    def get_workspace_row(self, workspace_id: str) -> Any | None:
        repos = getattr(self, "_repos", None)
        ws_repo = getattr(repos, "workspace_repo", None) if repos is not None else None
        if ws_repo is None:
            return None
        return ws_repo.get(workspace_id)

    async def ensure_project_runtime(self, workspace_id: str) -> HarnessAgent | None:
        """Lazily create and register a neutral :class:`HarnessAgent` for *workspace_id*."""
        if not hasattr(self, "_harness_manager") or self._harness_manager is None:
            return None
        if self._harness_manager.shared_factory is None:
            return None
        if getattr(self, "_repos", None) is None:
            return None
        from octop.infra.agents.project_runtime import (  # noqa: PLC0415
            build_project_harness_config,
            build_ungrouped_harness_config,
            parse_ungrouped_runtime_user_id,
        )

        owner_uid = parse_ungrouped_runtime_user_id(workspace_id)
        if owner_uid is not None:
            async with self._lifecycle_lock_for(workspace_id):
                existing = self._octop_harness_or_none(workspace_id)
                if existing is not None:
                    return existing
                cfg = build_ungrouped_harness_config(
                    self,
                    runtime_id=workspace_id,
                    user_id=owner_uid,
                )
                entry = await self._harness_manager.acreate_agent(
                    cfg,
                    agent_id=workspace_id,
                    metadata={"ungrouped_runtime": True, "user_id": owner_uid},
                    tags=["project_workspace", "ungrouped_workspace"],
                    init_workspace=False,
                )
                logger.info("Ungrouped neutral runtime %s started", workspace_id)
                return entry.agent
        ws_row = self.get_workspace_row(workspace_id)
        if ws_row is None or ws_row.deleted_at is not None:
            return None
        async with self._lifecycle_lock_for(workspace_id):
            existing = self._octop_harness_or_none(workspace_id)
            if existing is not None:
                return existing
            cfg = await asyncio.to_thread(build_project_harness_config, self, ws_row)
            entry = await self._harness_manager.acreate_agent(
                cfg,
                agent_id=ws_row.workspace_id,
                metadata={"project_workspace_id": ws_row.workspace_id, "user_id": ws_row.user_id},
                tags=["project_workspace"],
                init_workspace=False,
            )
            logger.info("Project runtime %s (%s) started", ws_row.workspace_id, ws_row.title)
            return entry.agent

    async def close_project_runtime(self, workspace_id: str) -> None:
        """Stop and remove a project runtime from memory when its workspace is deleted."""
        if not hasattr(self, "_harness_manager") or self._harness_manager is None:
            return
        async with self._lifecycle_lock_for(workspace_id):
            remove = getattr(self._harness_manager, "aremove_agent", None)
            if callable(remove):
                with suppress(KeyError, Exception):
                    await remove(workspace_id)

    async def ensure_expert_runtime(self, agent_id: str, *, honor_stopped: bool = True) -> None:
        """Load a harness the process does not have yet.

        Used on the first conversation or scheduled run after start, and for
        a template expert that has never been seeded. No-op once loaded, and
        when the user has stopped the agent (unless ``honor_stopped`` is
        false, i.e. an explicit start).
        """
        # object.__new__ stubs never attach a harness manager; a live manager
        # always has the attribute, even before boot.
        if not hasattr(self, "_harness_manager"):
            return
        if self._octop_harness_or_none(agent_id) is not None:
            return
        # Unit stubs construct AgentManager without repos; a live manager always has them.
        if getattr(self, "_repos", None) is None:
            return
        row = self._repos.agent_repo.get(agent_id)
        if row is None:
            if self.is_project_runtime(agent_id):
                await self.ensure_project_runtime(agent_id)
            return
        state = (row.last_state or "").strip().lower()
        if honor_stopped and state == "stopped":
            return
        pending = self._expert_runtime_pending(row)
        if state != "running" and not pending:
            return
        # ``_start_agent`` already serializes registration. A second caller
        # sees the harness in place; re-seeding an OpenSandbox workspace is an
        # overwrite of the same files.
        agent = await self._start_agent(row, init_workspace=True)
        if agent is None and self._octop_harness_or_none(row.agent_id) is None:
            return
        if pending and self._spec_is_ephemeral_remote(self._authorized_backend_spec_for_row(row)):
            live = agent or self._octop_harness_or_none(row.agent_id)
            if row.template_name:
                # Create wrote these files only when the backend was a local disk.
                # The live sandbox is still empty, so seed it now.
                await self._seed_expert_template(row, row.template_name)
            elif (row.published_expert_id or "").strip():
                # Published snapshots were copied onto the host stand-in at create.
                await self._push_host_seed_into_live(row, live)
            reload = getattr(live, "reload_subagents", None) if live is not None else None
            if callable(reload):
                await asyncio.to_thread(reload)
        if pending:
            self._clear_expert_runtime_pending(row.agent_id)

    async def ensure_opensandbox_expert_runtime(self, agent_id: str) -> None:
        """Start a cold expert whose files live in a remote sandbox.

        Local templates are copied at create. OpenSandbox and ephemeral E2B
        skip that copy until a harness exists, so publishing the workspace
        has to load it.
        """
        row = self._repos.agent_repo.get(agent_id)
        if row is None or not self._spec_is_ephemeral_remote(
            self._authorized_backend_spec_for_row(row)
        ):
            return
        await self.ensure_expert_runtime(agent_id)

    def _lifecycle_lock_for(self, agent_id: str) -> asyncio.Lock:
        lock = self._agent_lifecycle_locks.get(agent_id)
        if lock is None:
            lock = asyncio.Lock()
            self._agent_lifecycle_locks[agent_id] = lock
        return lock

    def _thread_execution_lock(self, agent_id: str, thread_id: str) -> asyncio.Lock:
        key = (agent_id, thread_id)
        lock = self._thread_execution_locks.get(key)
        if lock is None:
            lock = asyncio.Lock()
            self._thread_execution_locks[key] = lock
        return lock

    @staticmethod
    def _is_already_registered_error(exc: BaseException) -> bool:
        return "already exists in the registry" in str(exc)

    def _octop_harness_or_none(self, agent_id: str) -> HarnessAgent | None:
        harness = getattr(self, "_harness_manager", None)
        if harness is None:
            return None
        getter = getattr(harness, "get_agent", None)
        if not callable(getter):
            return None
        try:
            entry = getter(agent_id)
        except KeyError:
            return None
        agent = getattr(entry, "agent", None)
        if agent is None:
            return None
        return cast(HarnessAgent, agent)

    async def stop(self, agent_id: str) -> None:
        """Unload agent from harness runtime and persist ``last_state=stopped``."""
        async with self._lock:
            row = self._repos.agent_repo.get(agent_id)
            if row is None:
                raise OctopError(ErrorCode.AGENT_NOT_FOUND, f"agent {agent_id!r} not found")
            async with self._lifecycle_lock_for(agent_id):
                await asyncio.to_thread(self._quiesce_octop_memory, agent_id)
                await self._harness_manager.aremove_agent(agent_id)  # type: ignore[union-attr]
                self._bootstrap_known.pop(agent_id, None)
                self._repos.agent_repo.set_state(agent_id, "stopped", error=None)

    def _quiesce_octop_memory(self, agent_id: str) -> None:
        """Stop memory GC before the harness closes the SQLite backend.

        ``octop-memory`` runs lifecycle GC on a daemon thread. Closing the
        store while ``list_candidates`` is in flight segfaults (Linux live CI
        and Windows unit tests with a real HarnessAgentManager).
        """
        hm = self._harness_manager
        if hm is None:
            return
        try:
            entry = hm.get_agent(agent_id)
        except KeyError:
            return
        agent = getattr(entry, "agent", entry)
        runtime = getattr(agent, "_memory_runtime", None)
        mw = getattr(runtime, "_middleware", None) if runtime is not None else None
        if mw is None:
            return
        shutdown = getattr(mw, "shutdown", None)
        if callable(shutdown):
            with suppress(Exception):
                shutdown()
        self._wait_memory_maintenance_idle(mw)

    async def restore_memory_store(
        self, agent_id: str, memory: Any, operation: Callable[[], dict[str, Any]], *, locale: str
    ) -> dict[str, Any]:
        """Drain and recreate only this expert; caller owns its turn reservation."""
        from octop_harness.memory.store import shared_memory_store

        from octop.i18n import tr

        assert self._harness_manager is not None
        async with self._lifecycle_lock_for(agent_id):
            agent = self.get_agent(agent_id)
            runtime = agent._memory_runtime
            if runtime.memory is not memory:
                raise ValueError(tr("memory_storage.restore_changed", locale))
            key = runtime._memory_key
            if key is not None and shared_memory_store().refs(key) != 1:
                raise ValueError(tr("memory_storage.shared_sqlite", locale))
            mw = runtime._middleware
            pause_background = getattr(mw, "pause_background", None)
            if not callable(pause_background):
                raise ValueError(tr("memory_storage.incompatible", locale))
            pause = pause_background(timeout=120)
            draining = asyncio.create_task(asyncio.to_thread(pause.__enter__))
            try:
                await asyncio.shield(draining)
            except asyncio.CancelledError:
                await draining
                await asyncio.to_thread(pause.__exit__, None, None, None)
                raise
            removed = False
            try:
                row = self.get_row(agent_id)
                if row is None:
                    raise ValueError(tr("memory_storage.restore_changed", locale))
                cfg, metadata, tags, user_display = await asyncio.to_thread(
                    self._agent_runtime_bundle, row
                )
                removed = True
                await self._harness_manager.aremove_agent(agent_id)
                if runtime.memory is not None or (
                    key is not None and shared_memory_store().peek(key) is not None
                ):
                    raise ValueError(tr("memory_storage.restore_changed", locale))
                worker = asyncio.create_task(asyncio.to_thread(operation))
                try:
                    return await asyncio.shield(worker)
                except asyncio.CancelledError:
                    await worker
                    raise
            finally:
                try:
                    if removed:
                        try:
                            assert row is not None
                            entry = await self._harness_manager.acreate_agent(
                                cfg,
                                agent_id=agent_id,
                                metadata=metadata,
                                tags=tags,
                                init_workspace=False,
                            )
                            await self._post_start_agent(
                                row, entry.agent, cfg, user_display=user_display
                            )
                            self._repos.agent_repo.set_state(agent_id, "running", error=None)
                        except Exception as exc:
                            self._repos.agent_repo.set_state(
                                agent_id, "failed", error=format_agent_start_error(exc)
                            )
                            raise ValueError(
                                tr("memory_storage.restore_reload_failed", locale)
                            ) from exc
                finally:
                    await asyncio.to_thread(pause.__exit__, None, None, None)

    @staticmethod
    def _wait_memory_maintenance_idle(mw: object, *, timeout: float = 5.0) -> None:
        deadline = time.monotonic() + timeout
        lock = getattr(mw, "_maintenance_running", None)
        while time.monotonic() < deadline:
            named_busy = any(
                thread.is_alive() and thread.name == "hm-maintenance"
                for thread in threading.enumerate()
            )
            lock_busy = isinstance(lock, type(threading.Lock())) and lock.locked()
            if not named_busy and not lock_busy:
                return
            time.sleep(0.05)
        if isinstance(lock, type(threading.Lock())):
            acquired = lock.acquire(timeout=max(0.0, deadline - time.monotonic()))
            if acquired:
                lock.release()

    # ------------------------------------------------------------------
    # Row & config reads — DB lookups, no harness required
    # ------------------------------------------------------------------

    def get_row(self, agent_id: str) -> AgentRow | None:
        """Look up an agent row by its public agent_id (ULID). Returns None if absent."""
        return self._repos.agent_repo.get(agent_id)

    @property
    def connector_service(self) -> ConnectorService:
        """The connector service agents load MCP specs from."""
        return self._connector_svc

    def workspace_for_agent(self, agent_id: str) -> Any | None:
        """Return the agent's :class:`BackendWorkspace`.

        Reuses the live harness agent's workspace when the agent is running;
        only falls back to building a fresh backend from the row's spec when
        no live handle exists (agent stopped, failed, or harness not booted).
        """
        row = self.get_row(agent_id)
        if row is None:
            ws_row = self.get_workspace_row(agent_id)
            if ws_row is not None and ws_row.deleted_at is None:
                if self._harness_manager is not None:
                    try:
                        return self._harness_manager.get_agent(agent_id).agent.workspace
                    except KeyError:
                        pass
                from octop.infra.agents.project_runtime import (  # noqa: PLC0415
                    project_backend_workspace,
                )

                return project_backend_workspace(self, ws_row)
            from octop.infra.agents.project_runtime import (  # noqa: PLC0415
                is_ungrouped_runtime_id,
                ungrouped_backend_workspace,
            )

            if is_ungrouped_runtime_id(agent_id):
                if self._harness_manager is not None:
                    try:
                        return self._harness_manager.get_agent(agent_id).agent.workspace
                    except KeyError:
                        pass
                return ungrouped_backend_workspace(self, agent_id)
            return None
        if self._harness_manager is not None:
            try:
                return self._harness_manager.get_agent(agent_id).agent.workspace
            except KeyError:
                pass
        return self._backend_workspace_for_row(row)

    async def save_manual_memory_document(self, agent_id: str, filename: str, content: str) -> None:
        """Serialize owner edits with document review and lifecycle changes."""
        if filename not in {"USER.md", "MEMORY.md"}:
            raise ValueError("Unsupported manual memory document")
        async with self._lifecycle_lock_for(agent_id):
            workspace = await asyncio.to_thread(self.workspace_for_agent, agent_id)
            if workspace is None:
                raise self._unavailable_error(agent_id)
            await workspace.awrite_text(filename, content, force=True)

    async def review_manual_memory_documents(self, agent_id: str) -> dict[str, Any]:
        """Review current files, including for stopped agents, without changing session snapshots."""
        async with self._lifecycle_lock_for(agent_id):
            if self.memory_slim.busy and self.memory_slim.status(agent_id) is not None:
                raise OctopError.localized(ErrorCode.AGENT_BUSY)
            workspace = await asyncio.to_thread(self.workspace_for_agent, agent_id)
            if workspace is None:
                raise self._unavailable_error(agent_id)
            documents = {}
            for filename in ("USER.md", "MEMORY.md"):
                data = await workspace.adownload_bytes(filename)
                documents[filename] = data.decode("utf-8") if data is not None else ""

            def run() -> dict[str, Any]:
                from octop_harness.llm.factory import ChatModelFactory
                from octop_harness.memory.runtime import MemoryRuntime

                temporary = None
                owned_factory = None
                try:
                    try:
                        service = self.get_agent(agent_id)._memory_runtime.service
                    except OctopError:
                        row = self.get_row(agent_id)
                        if row is None:
                            raise self._unavailable_error(agent_id) from None
                        cfg = self._build_harness_config(row)
                        if not cfg.memory_enabled:
                            return {"status": "disabled"}
                        factory = (
                            self._harness_manager.shared_factory
                            if self._harness_manager is not None
                            else None
                        )
                        if factory is None:
                            factory = owned_factory = ChatModelFactory(
                                cfg.providers, agent_config=cfg
                            )
                        temporary = MemoryRuntime(
                            config=cfg,
                            workspace_path=Path(cfg.workspace_dir),
                            model_factory=factory,
                            workspace=workspace,
                        )
                        service = temporary.service
                    if service is None:
                        return {"status": "disabled"}

                    def current() -> bool:
                        return all(
                            (workspace.download_bytes(name) or b"").decode("utf-8") == body
                            for name, body in documents.items()
                        )

                    return dict(service.reconcile_manual_documents(documents, is_current=current))
                finally:
                    if temporary is not None:
                        temporary.close()
                    if owned_factory is not None:
                        owned_factory.close()

            worker = asyncio.create_task(asyncio.to_thread(run))
            try:
                return await asyncio.shield(worker)
            except asyncio.CancelledError:
                await worker
                raise

    def list_agents(self, user_id: int) -> list[AgentRow]:
        return self._repos.agent_repo.list_by_user(user_id, include_disabled=False)

    def list_rows(self) -> list[AgentRow]:
        """Return all enabled agent rows (all users), sorted by creation time."""
        return self._repos.agent_repo.list_all(include_disabled=False)

    def resolve_user_agent(self, user_id: int, query: str) -> AgentRow | None:
        """Match an agent owned by *user_id* by id suffix, full id, or name."""
        q = query.strip()
        if not q:
            return None
        rows = self.list_agents(user_id)
        ql = q.lower()
        for row in rows:
            if row.agent_id == q or row.agent_id.endswith(q):
                return row
        for row in rows:
            if row.name.lower() == ql:
                return row
        partial = [r for r in rows if ql in r.name.lower()]
        return partial[0] if len(partial) == 1 else None

    def get_config(self, agent_id: str) -> dict[str, Any]:
        """Return harness config for agent_id, overlaying column skill_package_ids."""
        row = self._repos.agent_repo.get(agent_id)
        if row is None:
            return {}
        return self._agent_config_dict(row)

    def persist_harness_config(self, agent_id: str, cfg: dict[str, Any], **extra: Any) -> None:
        """Write harness keys to ``config_json`` and lift leftover profile fields.

        ``dumps_config`` strips profile keys (including ``skill_package_ids``). If those
        still only live in the dict, copy them onto empty columns so a later overlay
        does not drop mounts.
        """
        cfg = self._preserve_internal_layout(agent_id, cfg)
        lifted = extract_profile_from_config(cfg)
        row = self._repos.agent_repo.get(agent_id)
        kwargs: dict[str, Any] = {"config_json": dumps_config(cfg)}
        if row is not None:
            for key, value in lifted.items():
                current = getattr(row, key, None)
                if current is None or (isinstance(current, str) and not str(current).strip()):
                    kwargs[key] = value
        kwargs.update(extra)
        self._repos.agent_repo.update_config(agent_id, **kwargs)

    def resolve_workspace_dir(self, agent_id: str, *, persist_if_missing: bool = True) -> Path:
        """On-disk workspace for Octop host FS ops (delete, memory path, …).

        May map agent-facing ``/.octop/workspaces/…`` onto scoped ``root_dir``.
        ``_build_harness_config`` parses the persisted string directly from
        config — do not route harness through this host join.
        """
        if self.is_project_runtime(agent_id):
            return (
                self._paths.ensure_project_data_dir(agent_id)
                if persist_if_missing
                else self._paths.project_data_dir(agent_id)
            )

        from octop.infra.agents.workspace.dir import (  # noqa: PLC0415
            neutralize_unwritable_local_root,
            resolve_workspace_host_path,
            workspace_dir_from_config,
        )

        cfg = self.get_config(agent_id)
        raw = cfg.get("workspace_dir")
        if isinstance(raw, str) and raw.strip():
            out = workspace_dir_from_config(cfg, paths=self._paths, agent_id=agent_id)
            try:
                intended = resolve_workspace_host_path(raw, cfg)
            except ValueError:
                intended = out
            if persist_if_missing and out.resolve() != intended.resolve():
                logger.warning(
                    "Agent %s: workspace %s is not writable; remapping to %s",
                    agent_id,
                    intended,
                    out,
                )
                new_cfg = neutralize_unwritable_local_root(dict(cfg))
                new_cfg["workspace_dir"] = str(out.resolve())
                if self._repos.agent_repo.get(agent_id) is not None:
                    self.persist_harness_config(agent_id, new_cfg)
            return out

        # Legacy / incomplete row: classic Octop layout only (not scoped create default).
        out = self._paths.ensure_agent_workspace(agent_id)
        if persist_if_missing and self._repos.agent_repo.get(agent_id) is not None:
            new_cfg = dict(cfg)
            new_cfg["workspace_dir"] = str(out.resolve())
            self.persist_harness_config(agent_id, new_cfg)
        return out

    def is_bootstrapped(self, agent_id: str) -> bool:
        """Whether onboarding has completed for a running agent."""
        from octop.infra.agents.teams import is_team_agent  # noqa: PLC0415

        # Team hosts skip BOOTSTRAP.md; they are ready as soon as the row exists.
        if is_team_agent(self.get_row(agent_id)):
            return True
        try:
            agent = self.get_agent(agent_id)
        except OctopError:
            # A cold expert is not unloaded onboarding. The marker lives on the
            # workspace, which can be read without registering the harness.
            return self._bootstrap_marker_on_workspace(agent_id)
        if self._bootstrap_known.get(agent_id) is True:
            return True
        try:
            known = agent.is_bootstrapped()
        except OctopError:
            return False
        except Exception:
            logger.warning(
                "bootstrap check failed for agent %s; assuming bootstrapped",
                agent_id,
                exc_info=True,
            )
            return True
        if known:
            self._bootstrap_known[agent_id] = True
        return known

    def _bootstrap_marker_on_workspace(self, agent_id: str) -> bool:
        if self.get_row(agent_id) is None:
            return False
        from octop_harness.middleware.bootstrap import bootstrap_marker_exists

        try:
            workspace = self.workspace_for_agent(agent_id)
        except Exception:
            logger.warning(
                "bootstrap marker check failed for cold agent %s; assuming bootstrapped",
                agent_id,
                exc_info=True,
            )
            return True
        if workspace is None:
            return False
        try:
            return bool(bootstrap_marker_exists(workspace))
        except Exception:
            logger.warning(
                "bootstrap marker check failed for cold agent %s; assuming bootstrapped",
                agent_id,
                exc_info=True,
            )
            return True

    def find_agents_using_provider(self, provider_name: str) -> list[dict[str, str]]:
        """Return agents referencing *provider_name* in config or default_model."""
        return self._providers.find_agents_using_provider(
            agent_repo=self._repos.agent_repo,
            get_config=self.get_config,
            provider_name=provider_name,
        )

    def find_agents_using_storage_backend(self, backend_name: str) -> list[dict[str, str]]:
        """Return agents whose ``config.backend`` references a storage backend by name."""
        from octop.infra.backend.resolver import find_agents_using_storage_backend  # noqa: PLC0415

        return find_agents_using_storage_backend(
            agent_repo=self._repos.agent_repo,
            get_config=self.get_config,
            backend_name=backend_name,
        )

    # ------------------------------------------------------------------
    # Runtime access — live HarnessAgent handle
    # ------------------------------------------------------------------

    def get_agent(self, agent_id: str) -> HarnessAgent:
        """Return the live HarnessAgent for agent_id (ULID).

        Raises:
            AGENT_NOT_FOUND — no such agent row
            AGENT_FAILED — agent exists but last start failed
            AGENT_NOT_RUNNING — agent exists but is not loaded in harness
        """
        if self._harness_manager is None:
            raise self._unavailable_error(agent_id)
        try:
            return self._harness_manager.get_agent(agent_id).agent
        except KeyError:
            raise self._unavailable_error(agent_id) from None

    def is_loaded(self, agent_id: str) -> bool:
        """True when this process currently holds a live harness handle."""
        return self._octop_harness_or_none(agent_id) is not None

    def uses_live_remote_workspace(self, agent_id: str) -> bool:
        """True when workspace files live in a sandbox that exists only with a harness."""
        row = self.get_row(agent_id)
        if row is None:
            return False
        try:
            spec = self._authorized_backend_spec_for_row(row)
        except Exception:
            return False
        return self._spec_is_ephemeral_remote(spec)

    def _unavailable_error(self, agent_id: str) -> OctopError:
        """Map a missing live harness handle to the right public error code."""
        row = self.get_row(agent_id)
        if row is None:
            return OctopError(ErrorCode.AGENT_NOT_FOUND, f"agent {agent_id!r} not found")
        state = (row.last_state or "").strip().lower()
        if state in ("failed", "error"):
            return OctopError(ErrorCode.AGENT_FAILED, f"agent {agent_id!r} failed to start")
        return OctopError(ErrorCode.AGENT_NOT_RUNNING, f"agent {agent_id!r} not running")

    def assert_agents_deletable(self, agent_ids: Sequence[str]) -> None:
        """Raise when any owned agent has an in-flight team job."""
        for agent_id in agent_ids:
            self._teams.assert_can_delete_agent(agent_id)

    async def delete_thread_checkpoint(
        self, agent_id: str, thread_id: str, *, reclaim: bool = True
    ) -> None:
        """Delete a thread's conversation data from the checkpoint store.

        Uses the live harness checkpointer when the agent is loaded.
        Otherwise opens the configured SQLite or Postgres memory store
        directly, so a restart does not skip the delete. Raises
        ``CHECKPOINT_DELETE_FAILED`` when persisted data could not be
        removed. Returns normally when the store has nothing for this
        thread. Callers should invoke this *before* removing their own
        thread row, so a failure leaves the thread visible and retryable.

        ``reclaim=False`` skips the incremental SQLite vacuum. Delete-only
        uses that so the request itself does not vacuum.
        """
        row = self.get_row(agent_id)
        harness = None
        try:
            harness = self.get_agent(agent_id)
        except OctopError as exc:
            if exc.code == ErrorCode.AGENT_NOT_FOUND or row is None:
                raise
            harness = None
        live_error: Exception | None = None
        if harness is not None:
            adelete = getattr(harness, "adelete_thread", None)
            if adelete is not None:
                try:
                    await adelete(thread_id)
                except OctopError:
                    raise
                except Exception as exc:
                    live_error = exc
        if row is None:
            if live_error is not None:
                raise OctopError(
                    ErrorCode.CHECKPOINT_DELETE_FAILED,
                    f"could not delete conversation data for thread {thread_id!r}",
                ) from live_error
            return
        try:
            await asyncio.to_thread(
                self._delete_thread_from_store, agent_id, thread_id, row, reclaim
            )
        except OctopError:
            if live_error is not None:
                raise OctopError(
                    ErrorCode.CHECKPOINT_DELETE_FAILED,
                    f"could not delete conversation data for thread {thread_id!r}",
                ) from live_error
            raise

    def _delete_thread_from_store(
        self, agent_id: str, thread_id: str, row: Any, reclaim: bool = True
    ) -> None:
        from octop.infra.agents.memory.thread_cleanup import (  # noqa: PLC0415
            delete_thread_from_agent_stores,
            workspace_for_agent_row,
        )

        cfg = self._agent_config_dict(row)
        workspace = workspace_for_agent_row(row, paths=self._paths)
        delete_thread_from_agent_stores(
            agent_id=agent_id,
            thread_id=thread_id,
            cfg=cfg,
            octop_config=self._config,
            workspace_dir=workspace,
            paths=self._paths,
            reclaim=reclaim,
        )

    def _reclaim_thread_store(self, agent_id: str, thread_id: str, row: Any) -> None:
        if row is None:
            return
        from octop.infra.agents.memory.thread_cleanup import (  # noqa: PLC0415
            reclaim_stored_thread,
            workspace_for_agent_row,
        )

        reclaim_stored_thread(
            agent_id=agent_id,
            thread_id=thread_id,
            cfg=self._agent_config_dict(row),
            octop_config=self._config,
            workspace_dir=workspace_for_agent_row(row, paths=self._paths),
        )

    def schedule_store_reclaim(self, agent_id: str) -> None:
        """Shrink this agent's database after it is idle.

        Used when compact-now could not run, and when the idle sweep finds
        a large freelist. Delete-only does not call this.
        """
        self._reclaim_pending.add(agent_id)
        self._ensure_reclaim_task()

    def schedule_idle_reclaim_sweep(self) -> None:
        """Queue loaded stores whose freelist is already large enough to compact."""
        try:
            loop = asyncio.get_running_loop()
        except RuntimeError:
            return
        current = self._reclaim_sweep_task
        if current is not None and not current.done():
            return
        self._reclaim_sweep_task = loop.create_task(
            self._sweep_bloated_stores(), name="store-reclaim-sweep"
        )

    async def compact_agent_database(self, agent_id: str, *, wait_s: float = 60) -> bool:
        """Rebuild the database now. False means it was deferred until idle."""
        deadline = time.monotonic() + wait_s
        while True:
            if self._try_acquire_maintenance(agent_id):
                try:
                    done = await asyncio.to_thread(self._compact_agent_database_sync, agent_id)
                finally:
                    self._release_maintenance(agent_id)
                if done:
                    self._reclaim_pending.discard(agent_id)
                    return True
                self.schedule_store_reclaim(agent_id)
                return False
            if time.monotonic() >= deadline:
                self.schedule_store_reclaim(agent_id)
                return False
            await asyncio.sleep(0.25)

    def _agent_busy(self, agent_id: str) -> bool:
        return (
            self.is_agent_active(agent_id)
            or self._invocation_waiters.get(agent_id, 0) > 0
            or agent_id in self._maintenance_holds
            or agent_id in self._history_backfills
        )

    def _try_acquire_maintenance(self, agent_id: str) -> bool:
        """Reserve an idle agent for compaction or reload before the first await."""
        if self._agent_busy(agent_id):
            return False
        self._maintenance_holds[agent_id] = asyncio.Event()
        return True

    def _release_maintenance(self, agent_id: str) -> None:
        event = self._maintenance_holds.pop(agent_id, None)
        if event is not None:
            event.set()
            self._start_pending_reload(agent_id)

    def _ensure_reclaim_task(self) -> None:
        if self._reclaim_wake is None:
            self._reclaim_wake = asyncio.Event()
        self._reclaim_wake.set()
        task = self._reclaim_task
        if task is not None and not task.done():
            return
        try:
            loop = asyncio.get_running_loop()
        except RuntimeError:
            return
        self._reclaim_task = loop.create_task(self._reclaim_pending_loop(), name="store-reclaim")

    async def _sweep_bloated_stores(self) -> None:
        try:
            queued = await asyncio.to_thread(self._queue_bloated_sqlite_stores)
            if queued:
                self._ensure_reclaim_task()
        finally:
            current = asyncio.current_task()
            if self._reclaim_sweep_task is current:
                self._reclaim_sweep_task = None

    def _queue_bloated_sqlite_stores(self) -> int:
        from octop.infra.agents.memory.thread_cleanup import (  # noqa: PLC0415
            RECLAIM_MIN_FREELIST_BYTES,
            agent_config_from_row,
            agent_sqlite_freelist_bytes,
            workspace_for_agent_row,
        )

        queued = 0
        for row in self._repos.agent_repo.list_all(include_disabled=True):
            try:
                nbytes = agent_sqlite_freelist_bytes(
                    agent_id=row.agent_id,
                    cfg=agent_config_from_row(row),
                    octop_config=self._config,
                    workspace_dir=workspace_for_agent_row(row, paths=self._paths),
                    paths=self._paths,
                )
            except Exception:
                logger.warning("freelist scan failed agent=%s", row.agent_id, exc_info=True)
                continue
            if nbytes < RECLAIM_MIN_FREELIST_BYTES:
                continue
            self._reclaim_pending.add(row.agent_id)
            queued += 1
        return queued

    async def _reclaim_pending_loop(self) -> None:
        try:
            while self._reclaim_pending:
                finished_one = False
                for agent_id in list(self._reclaim_pending):
                    if not self._try_acquire_maintenance(agent_id):
                        continue
                    try:
                        done = await asyncio.to_thread(self._compact_agent_database_sync, agent_id)
                    except Exception:
                        logger.warning("idle compact failed agent=%s", agent_id, exc_info=True)
                        done = False
                    finally:
                        self._release_maintenance(agent_id)
                    if done:
                        self._reclaim_pending.discard(agent_id)
                        finished_one = True
                if not self._reclaim_pending:
                    break
                if finished_one:
                    continue
                wake = self._reclaim_wake
                if wake is None:
                    await asyncio.sleep(30)
                    continue
                wake.clear()
                try:
                    await asyncio.wait_for(wake.wait(), timeout=30)
                except TimeoutError:
                    continue
        finally:
            current = asyncio.current_task()
            if self._reclaim_task is current:
                self._reclaim_task = None
            if self._reclaim_pending and (self._reclaim_task is None or self._reclaim_task.done()):
                self._ensure_reclaim_task()

    def _compact_agent_database_sync(self, agent_id: str) -> bool:
        from octop.infra.agents.memory.thread_cleanup import (  # noqa: PLC0415
            agent_config_from_row,
            compact_agent_store_file,
            compact_live_sqlite,
            workspace_for_agent_row,
        )

        row = self.get_row(agent_id)
        if row is None:
            return True
        harness = self._octop_harness_or_none(agent_id)
        if harness is not None:
            memory = getattr(getattr(harness, "_memory_runtime", None), "memory", None)
            if memory is None:
                return True
            return compact_live_sqlite(memory)
        return compact_agent_store_file(
            agent_id=agent_id,
            cfg=agent_config_from_row(row),
            octop_config=self._config,
            workspace_dir=workspace_for_agent_row(row, paths=self._paths),
        )

    # ------------------------------------------------------------------
    # Chat / invoke — stream, call, HITL, thread model overrides
    # ------------------------------------------------------------------

    def is_agent_active(self, agent_id: str) -> bool:
        """Whether the agent is currently executing a user-visible invocation."""
        return self._active_invocations.get(agent_id, 0) > 0

    def try_begin_history_backfill(self, agent_id: str) -> bool:
        """Reserve an idle agent for one history backfill without racing a new turn."""
        if self._agent_busy(agent_id):
            return False
        self._history_backfills[agent_id] = asyncio.Event()
        return True

    def end_history_backfill(self, agent_id: str) -> None:
        """Release one history-backfill reservation and wake waiting invocations."""
        event = self._history_backfills.pop(agent_id, None)
        if event is not None:
            event.set()
            self._start_pending_reload(agent_id)

    async def _begin_invocation(self, agent_id: str) -> None:
        self._invocation_waiters[agent_id] = self._invocation_waiters.get(agent_id, 0) + 1
        try:
            while True:
                event = self._history_backfills.get(agent_id) or self._maintenance_holds.get(
                    agent_id
                )
                if event is None:
                    break
                await event.wait()
            self._active_invocations[agent_id] = self._active_invocations.get(agent_id, 0) + 1
        finally:
            waiting = self._invocation_waiters.get(agent_id, 1) - 1
            if waiting > 0:
                self._invocation_waiters[agent_id] = waiting
            else:
                self._invocation_waiters.pop(agent_id, None)
                # Cancellation can leave no turn to deliver the next idle transition.
                if not self.is_agent_active(agent_id):
                    self._start_pending_reload(agent_id)

    def _end_invocation(self, agent_id: str) -> None:
        active = self._active_invocations.get(agent_id, 1) - 1
        if active > 0:
            self._active_invocations[agent_id] = active
        else:
            self._active_invocations.pop(agent_id, None)
            self._start_pending_reload(agent_id)
            if agent_id in self._reclaim_pending:
                self._ensure_reclaim_task()
            # A sandbox only keeps its workspace in the writable layer; mirror it
            # after the turn so a rebuild on another node can restore it.
            self._schedule_workspace_archive(agent_id)

    def schedule_workspace_archive(self, agent_id: str) -> None:
        """Archive a CubeSandbox workspace in the background, coalescing overlaps.

        Runs after a turn or workspace file mutation, so it never delays the
        reply or upload response. If an archive is already in flight for this
        agent, marks it dirty so one follow-up pass runs after the current pass
        finishes. Backends without ``archive_workspace`` (local, docker,
        filesystem) are skipped silently.
        """
        if self._workspace_archiver(agent_id) is None:
            return
        dirty = getattr(self, "_archive_dirty", None)
        if dirty is None:
            dirty = set()
            self._archive_dirty = dirty
        if agent_id in self._archive_tasks:
            dirty.add(agent_id)
            return

        async def _run() -> None:
            try:
                while True:
                    dirty.discard(agent_id)
                    current = self._workspace_archiver(agent_id)
                    if current is None:
                        return
                    try:
                        await asyncio.to_thread(current)
                    except Exception:  # noqa: BLE001 - never fail a turn over a mirror
                        logger.warning("workspace archive failed for %s", agent_id, exc_info=True)
                        return
                    if agent_id not in dirty:
                        return
            finally:
                self._archive_tasks.pop(agent_id, None)

        self._archive_tasks[agent_id] = asyncio.get_running_loop().create_task(_run())

    def _schedule_workspace_archive(self, agent_id: str) -> None:
        self.schedule_workspace_archive(agent_id)

    def _workspace_archiver(self, agent_id: str) -> Callable[[], int] | None:
        """Return the backend's archive callable, if this agent runs in a sandbox."""
        if self._harness_manager is None:
            return None
        try:
            agent = self._harness_manager.get_agent(agent_id).agent
        except Exception:  # noqa: BLE001 - agent may be reloading or gone
            return None
        backend = getattr(agent, "backend", None)
        if not getattr(backend, "archives_workspace", False):
            default = getattr(backend, "default", None)
            if not getattr(default, "archives_workspace", False):
                return None
            backend = default
        archive = getattr(backend, "archive_workspace", None)
        return archive if callable(archive) else None

    @asynccontextmanager
    async def _track_invocation(self, agent_id: str) -> AsyncIterator[None]:
        await self._begin_invocation(agent_id)
        try:
            yield
        finally:
            self._end_invocation(agent_id)

    def _chat_recovery(
        self, agent_id: str, req: dict[str, Any], state: dict[str, Any]
    ) -> dict[str, Any]:
        from octop.infra.agents.managed import is_managed_agent

        agent = self._octop_harness_or_none(agent_id)
        protocol = getattr(agent, "protocol", None)
        manual = state.pop("resume_checkpoint", None)
        if getattr(protocol, "supports_model_resume", False) is not True or is_managed_agent(
            self.get_row(agent_id)
        ):
            if manual:
                raise ValueError("This agent does not support model recovery")
            return {}
        cfg = self.get_config(agent_id)
        retry = resolve_model_retry(cfg)
        attempts = cfg.get("turn_resume_max_attempts")
        maximum = min(10, max(0, attempts)) if isinstance(attempts, int) else 0
        # The signature is a guard, never a source of authority. Every request
        # is rebuilt with the current user's permissions and resource policies.
        scope = {
            k: req.get(k)
            for k in (
                "agent_id",
                "thread_id",
                "user",
                "allowed_tools",
                "skills",
                "mcp_servers",
                "conversation_mode",
            )
        }
        fingerprint = hashlib.sha256(
            json.dumps(scope, sort_keys=True, default=str).encode()
        ).hexdigest()
        state.update(scope=fingerprint, maximum=maximum)
        state.pop("checkpoint", None)
        if manual and state.pop("resume_scope", None) != fingerprint:
            raise ValueError("Turn resources changed, cannot resume")
        opts = req.get("configurable") or {}
        automatic = opts.get("octop_auto_route") is True
        ref = str(req.get("model") or opts.get("model") or "")

        def decide(exc: Exception, checkpoint: dict[str, Any]) -> float | None:
            from langgraph.errors import GraphRecursionError

            if isinstance(exc, GraphRecursionError) or transient_model_failure(exc):
                state["checkpoint"] = checkpoint
            count = int(state.get("count", 0))
            if (
                not transient_model_failure(exc)
                or count >= maximum
                or state.get("sent_partial")
                or state.get("stopped")
            ):
                return None
            state["interruption"] = provider_status(exc) or type(exc).__name__
            delay = min(retry.max_delay, retry.initial_delay * 2**count) * random.uniform(0.8, 1.0)
            return float(max(delay, self._model_health.retry_after(ref) if automatic else 0.0))

        return {"on_model_failure": decide, "resume_checkpoint": manual}

    @property
    def remote_peers(self) -> RemotePeers:
        if self._remote_peers is None:
            from octop.infra.a2a.peers import RemotePeers

            self._remote_peers = RemotePeers(self._repos)
        return self._remote_peers

    async def stream(self, agent_id: str, request: dict[str, Any]) -> AsyncIterator[Any]:
        """Stream harness chunks (Langfuse tracing handled inside octop-harness)."""
        if self._harness_manager is None:
            raise self._unavailable_error(agent_id)

        thread_id = str(request.get("thread_id") or "")
        async with (
            self._thread_execution_lock(agent_id, thread_id),
            self._track_invocation(agent_id),
        ):
            if is_remote(agent_id):
                text = await self.remote_peers.turn(agent_id, request)
                yield {"type": "token", "content": text}
                yield {"type": "done"}
                return
            await self.ensure_expert_runtime(agent_id)
            self._apply_pending_bootstrap_graph_refresh(agent_id)
            request = dict(request)
            recovery = request.pop("_octop_turn", None)
            req = self._prepare_stream_request(agent_id, request)
            if recovery is not None:
                recovery["recursion_limit"] = req.get("recursion_limit") or 9999
            await attach_managed_turn(self, agent_id, req)
            from octop.infra.agents.teams.file_target import (  # noqa: PLC0415
                bind_turn_file_target,
            )

            with (
                hitl_thread_scope(thread_id_from_request(req)),
                turn_model_scope(self._stream_model_label(agent_id, req, thread_id)),
                self._turn_model_access_from_request(req),
                bind_turn_file_target(req),
            ):
                options = (
                    self._chat_recovery(agent_id, req, recovery) if recovery is not None else {}
                )
                chunk_stream = self._harness_manager.stream(agent_id, cast(Any, req), **options)
                try:
                    async for chunk in chunk_stream:
                        yield chunk
                finally:
                    await close_event_stream(chunk_stream)
            self._apply_pending_bootstrap_graph_refresh(agent_id)

    def _turn_model_access_from_request(self, request: dict[str, Any]) -> Any:
        raw = request.get("user")
        if isinstance(raw, bool) or not isinstance(raw, int | str):
            return nullcontext()
        try:
            user_id = int(raw)
        except ValueError:
            return nullcontext()
        return self._turn_model_access_for_user(user_id)

    def _turn_model_access_for_thread(self, thread_id: str) -> Any:
        repos = getattr(self, "_repos", None)
        thread_repo = getattr(repos, "thread_repo", None) if repos is not None else None
        if thread_repo is None:
            return nullcontext()
        row = thread_repo.get(thread_id)
        user_id = row.user_id if row is not None else 0
        return self._turn_model_access_for_user(user_id)

    def _turn_model_access_for_user(self, user_id: int) -> Any:
        from octop.infra.agents.providers.turn_access import turn_model_access

        return turn_model_access(user_id, is_admin=self._user_is_admin(user_id))

    def _auto_route_candidates(self, *, needs_multimodal: bool) -> list[Any]:
        from octop.infra.agents.providers.turn_access import filter_auto_route_candidates

        return filter_auto_route_candidates(
            self._providers.list_auto_route_candidates(needs_multimodal=needs_multimodal),
            repos=self._repos,
        )

    async def call(self, agent_id: str, request: dict[str, Any]) -> dict[str, Any]:
        """Non-streaming harness invocation (one-shot agent call)."""
        if is_remote(agent_id):
            from langchain_core.messages import AIMessage

            async with self._thread_execution_lock(agent_id, str(request.get("thread_id") or "")):
                text = await self.remote_peers.turn(agent_id, request)
            return {"messages": [AIMessage(content=text)]}
        if self._harness_manager is None:
            raise self._unavailable_error(agent_id)
        async with self._track_invocation(agent_id):
            await self.ensure_expert_runtime(agent_id)
            self._apply_pending_bootstrap_graph_refresh(agent_id)
            req = self._prepare_stream_request(agent_id, request)
            thread_id = str(req.get("thread_id") or thread_id_from_request(req) or "")
            await attach_managed_turn(self, agent_id, req)
            from octop.infra.agents.teams.file_target import (  # noqa: PLC0415
                bind_turn_file_target,
            )

            with (
                hitl_thread_scope(thread_id_from_request(req)),
                turn_model_scope(self._stream_model_label(agent_id, req, thread_id)),
                self._turn_model_access_from_request(req),
                bind_turn_file_target(req),
            ):
                result = await self._harness_manager.call(agent_id, cast(Any, req))
            self._apply_pending_bootstrap_graph_refresh(agent_id)
        if not isinstance(result, dict):
            return {"result": result}
        return result

    async def resume_hitl(
        self,
        agent_id: str,
        thread_id: str,
        decisions: list[dict[str, Any]],
    ) -> AsyncIterator[Any]:
        """Resume a paused HITL interrupt for *thread_id*."""
        if self._harness_manager is None:
            raise self._unavailable_error(agent_id)
        async with (
            self._thread_execution_lock(agent_id, thread_id),
            self._track_invocation(agent_id),
        ):
            await self.ensure_expert_runtime(agent_id)
            self._apply_pending_bootstrap_graph_refresh(agent_id)
            from octop.infra.agents.middleware.project_workspace import (  # noqa: PLC0415
                WORKSPACE_CWD_KEY,
                WORKSPACE_ID_KEY,
            )

            repos = getattr(self, "_repos", None)
            thread_row = (
                repos.thread_repo.get(thread_id)
                if repos is not None and getattr(repos, "thread_repo", None) is not None
                else None
            )
            resume_configurable: dict[str, Any] = {}
            if thread_row is not None:
                if isinstance(thread_row.cwd, str) and thread_row.cwd.strip():
                    resume_configurable[WORKSPACE_CWD_KEY] = thread_row.cwd.strip()
                if isinstance(thread_row.workspace_id, str) and thread_row.workspace_id.strip():
                    resume_configurable[WORKSPACE_ID_KEY] = thread_row.workspace_id.strip()
            with (
                hitl_thread_scope(thread_id),
                turn_model_scope(self._stream_model_label(agent_id, {}, thread_id)),
                self._turn_model_access_for_thread(thread_id),
            ):
                if resume_configurable:
                    chunk_stream = self._harness_manager.resume_hitl(
                        agent_id, thread_id, decisions, configurable=resume_configurable
                    )
                else:
                    chunk_stream = self._harness_manager.resume_hitl(agent_id, thread_id, decisions)
                try:
                    async for chunk in chunk_stream:
                        yield chunk
                finally:
                    await close_event_stream(chunk_stream)
            self._apply_pending_bootstrap_graph_refresh(agent_id)

    def cancel_stream(self, agent_id: str, thread_id: str) -> None:
        """Signal octop-harness to stop the active stream for *(agent_id, thread_id)*."""
        if is_remote(agent_id):
            if worker := self.remote_peers.running.get((agent_id, thread_id)):
                worker.cancel()
            return
        if self._harness_manager is not None:
            self._harness_manager.cancel(agent_id, thread_id)

    def get_thread_model(self, agent_id: str, thread_id: str) -> str | None:
        if self._harness_manager is None:
            return None
        model_ref = self._harness_manager.get_thread_model(agent_id, thread_id)
        if not isinstance(model_ref, str) or not model_ref.strip():
            return None
        ref = model_ref.strip()
        providers = getattr(self, "_providers", None)
        is_usable = getattr(providers, "is_model_ref_usable", None)
        if callable(is_usable) and is_usable(ref) is False:
            self.clear_thread_model(agent_id, thread_id)
            return None
        return ref

    def set_thread_model(self, agent_id: str, thread_id: str, model: str) -> None:
        if self._harness_manager is not None:
            self._harness_manager.set_thread_model(agent_id, thread_id, model)

    def clear_thread_model(self, agent_id: str, thread_id: str) -> None:
        if self._harness_manager is not None:
            self._harness_manager.clear_thread_model(agent_id, thread_id)
        repos = getattr(self, "_repos", None)
        thread_repo = getattr(repos, "thread_repo", None) if repos is not None else None
        clear_db = (
            getattr(thread_repo, "clear_model_ref", None) if thread_repo is not None else None
        )
        if callable(clear_db):
            clear_db(thread_id)

    def _resolve_configured_fallback_model_ref(self) -> str | None:
        """Return the configured fallback without applying runtime health."""
        name, model_id = self._repos.settings_repo.get_active_model()
        if name and model_id:
            ref = f"{name}/{model_id}"
            if self._providers.is_model_ref_usable(ref):
                return ref
        return self._providers.resolve_first_model_ref()

    def resolve_fallback_model_ref(self, *, user_id: int | None = None) -> str | None:
        """Return the first healthy model for an automatic route (filtered by user grants)."""
        from octop.infra.agents.providers.turn_access import current_turn_model_access

        effective_uid = user_id
        if effective_uid is None:
            access = current_turn_model_access()
            if access is not None and not access[1]:
                effective_uid = access[0]

        def _allowed(ref: str) -> bool:
            if effective_uid is None:
                return True
            if effective_uid <= 0:
                return False
            return self.model_ref_allowed_for_user(effective_uid, ref)

        configured = self._resolve_configured_fallback_model_ref()
        if configured and self._model_health.is_routable(configured) and _allowed(configured):
            return configured
        for candidate in self._providers.list_auto_route_candidates(needs_multimodal=False):
            if self._model_health.is_routable(candidate.ref) and _allowed(candidate.ref):
                return candidate.ref
        return None

    def is_auto_route_model_available(self, ref: str) -> bool:
        """Return whether a usable model can start an automatic route now."""
        return self._providers.is_model_ref_usable(ref) and self._model_health.is_routable(ref)

    # ------------------------------------------------------------------
    # Hot-reload — rebuild harness agents after config / provider changes
    # ------------------------------------------------------------------

    async def reload(self, agent_id: str) -> None:
        """Rebuild now if idle, otherwise queue one reload after the last turn."""
        await self._reload_agent(agent_id)

    async def reload_all(self) -> None:
        """Rebuild harness runtime for every enabled agent (bounded parallel)."""
        self.invalidate_mcp_tool_cache(None)
        agent_ids = [
            row.agent_id for row in self._repos.agent_repo.list_all(include_disabled=False)
        ]
        await self._reload_agents(agent_ids)

    def reload_octop_harnesss(self) -> None:
        """Rebuild harness agents in place (e.g. after tool-guard rules changed on disk).

        Does not rebuild Octop-side agent config from the DB — use :meth:`reload` for that.
        """
        if self._harness_manager is not None:
            self._harness_manager.rebuild_all_agents()

    def _agent_uses_auto_default(self, row: AgentRow) -> bool:
        cfg = self.get_config(row.agent_id)
        return self._providers.resolve_explicit_default_model(row, cfg) is None

    def _provider_reload_impact_ids(
        self,
        *,
        provider_name: str | None = None,
        active_model_changed: bool = False,
    ) -> list[str]:
        """Agent IDs that must be rebuilt after a provider / active-model change.

        AUTO agents bake a resolved fallback model ref into their harness config
        at build time (active model first, else first usable) and that ref is
        invisible to the DB config scan, so a provider change can strand it
        (#2388). An AUTO agent is rebuilt when the active model changed or,
        for a named provider change, when its baked ref points at that provider
        or no longer matches what a build would resolve now. Explicit refs to
        other providers are left alone.
        """
        rows = self._repos.agent_repo.list_all(include_disabled=False)
        if provider_name is None and not active_model_changed:
            return [row.agent_id for row in rows]

        enabled_ids = {row.agent_id for row in rows}
        auto_ids = {row.agent_id for row in rows if self._agent_uses_auto_default(row)}
        impact: set[str] = set()
        for row in rows:
            if row.last_state in _AGENT_STATES_NEEDING_MODEL_RELOAD or (
                active_model_changed and row.agent_id in auto_ids
            ):
                impact.add(row.agent_id)

        if provider_name:
            for ref in self.find_agents_using_provider(provider_name):
                aid = ref.get("agent_id")
                if isinstance(aid, str) and aid in enabled_ids:
                    impact.add(aid)
            impact.update(
                self._stale_auto_default_ids(
                    provider_name=provider_name,
                    enabled_ids=enabled_ids,
                    auto_ids=auto_ids,
                )
            )
            impact.update(
                self._memory_aux_provider_impact_ids(
                    provider_name=provider_name,
                    rows=rows,
                )
            )

        return sorted(impact)

    def _memory_aux_provider_impact_ids(
        self,
        *,
        provider_name: str,
        rows: list[AgentRow],
    ) -> set[str]:
        """Agents whose effective or live memory aux model references *provider_name*."""
        prefix = f"{provider_name}/"
        global_defaults = self.get_global_memory_defaults()
        impact: set[str] = set()
        memory_enabled_ids: set[str] = set()
        for row in rows:
            cfg = parse_config_json(row.config_json)
            raw_mem = cfg.get("memory")
            mem = raw_mem if isinstance(raw_mem, dict) else {}
            if mem.get("memory_enabled") is False:
                continue
            memory_enabled_ids.add(row.agent_id)
            effective = resolve_effective_memory_defaults(mem, global_defaults)
            if effective.effective_aux_model and effective.effective_aux_model.startswith(prefix):
                impact.add(row.agent_id)
        if self._harness_manager is not None:
            for entry in self._harness_manager.list_agents():
                aid = getattr(entry, "agent_id", None)
                if not isinstance(aid, str) or aid not in memory_enabled_ids:
                    continue
                built_cfg = getattr(entry, "config", None)
                if getattr(built_cfg, "memory_enabled", True) is False:
                    continue
                for field_name in ("memory_aux_light_model", "memory_aux_heavy_model"):
                    ref = getattr(built_cfg, field_name, None)
                    if isinstance(ref, str) and ref.startswith(prefix):
                        impact.add(aid)
        return impact

    def get_global_memory_defaults(self) -> GlobalMemoryDefaults:
        """Return the process-wide default memory extraction settings."""
        return load_global_memory_defaults(self._repos.settings_repo)

    async def save_global_memory_defaults(
        self,
        defaults: GlobalMemoryDefaults,
    ) -> tuple[GlobalMemoryDefaults, list[str]]:
        """Persist global memory defaults and reload all inheriting enabled agents."""
        before = self.get_global_memory_defaults()
        saved = save_global_memory_defaults(self._repos.settings_repo, defaults)
        affected = await self.on_global_memory_defaults_changed(
            aux_model_changed=before.aux_model != saved.aux_model,
            rules_changed=(
                before.extract_keep_rules != saved.extract_keep_rules
                or before.extract_skip_rules != saved.extract_skip_rules
            ),
        )
        return saved, affected

    async def on_global_memory_defaults_changed(
        self,
        *,
        aux_model_changed: bool,
        rules_changed: bool,
    ) -> list[str]:
        """Return affected enabled agents, refreshing active runtimes when available."""
        if not aux_model_changed and not rules_changed:
            return []
        rows = self._repos.agent_repo.list_all(include_disabled=False)
        impact: list[str] = []
        for row in rows:
            cfg = parse_config_json(row.config_json)
            raw_mem = cfg.get("memory")
            mem = raw_mem if isinstance(raw_mem, dict) else {}
            if mem.get("memory_enabled") is False:
                continue
            inherits_model = aux_model_changed and infer_aux_model_mode(mem) == "inherit"
            inherits_rules = rules_changed and infer_extract_rules_mode(mem) == "inherit"
            if inherits_model or inherits_rules:
                impact.append(row.agent_id)
        if self._harness_manager is not None and impact:
            stopped = {row.agent_id for row in rows if row.last_state == "stopped"}
            await self._reload_agents([aid for aid in impact if aid not in stopped])
        return impact

    def _stale_auto_default_ids(
        self,
        *,
        provider_name: str,
        enabled_ids: set[str],
        auto_ids: set[str],
    ) -> set[str]:
        """AUTO agents whose baked fallback ref went stale after a provider change.

        The DB config only shows AUTO, so read the built harness configs:
        rebuild when the baked ref points at the changed provider or differs
        from what a build would resolve now. An agent built while no model was
        usable has no baked ref at all, so it is rebuilt as soon as a fallback
        exists — otherwise it would keep running without a model until restart.
        """
        if self._harness_manager is None or not auto_ids:
            return set()
        new_fallback = self._resolve_configured_fallback_model_ref()
        prefix = f"{provider_name}/"
        stale: set[str] = set()
        for entry in self._harness_manager.list_agents():
            aid = getattr(entry, "agent_id", None)
            if not isinstance(aid, str) or aid not in auto_ids:
                continue
            built = getattr(getattr(entry, "config", None), "default_model", None)
            if not isinstance(built, str) or not built:
                if new_fallback is not None:
                    stale.add(aid)
                continue
            if built.startswith(prefix) or (new_fallback is not None and built != new_fallback):
                stale.add(aid)
        return stale & enabled_ids

    async def _reload_agents(self, agent_ids: list[str]) -> None:
        """Reload agents concurrently with a fixed concurrency cap."""
        if not agent_ids:
            return
        sem = asyncio.Semaphore(_PROVIDER_RELOAD_CONCURRENCY)

        async def _one(agent_id: str) -> None:
            async with sem:
                try:
                    await self._reload_agent(agent_id)
                except Exception:
                    logger.exception("Parallel reload failed for agent %s", agent_id)

        await asyncio.gather(*(_one(agent_id) for agent_id in agent_ids))

    def _prune_stale_thread_models(
        self,
        *,
        provider_name: str | None = None,
        user_ids: Collection[int] | None = None,
    ) -> None:
        """Evict unusable or disallowed thread model overrides from memory and DB."""
        prefix = f"{provider_name}/" if provider_name else None
        user_filter = {int(uid) for uid in user_ids} if user_ids is not None else None
        repos = getattr(self, "_repos", None)
        thread_repo = getattr(repos, "thread_repo", None) if repos is not None else None

        def _is_thread_model_valid(uid: int, ref: str) -> bool:
            is_usable = getattr(self._providers, "is_model_ref_usable", None)
            if callable(is_usable) and is_usable(ref) is False:
                return False
            return not (
                repos is not None
                and getattr(repos, "user_repo", None) is not None
                and (uid <= 0 or not self.model_ref_allowed_for_user(uid, ref))
            )

        clear_stale = getattr(thread_repo, "clear_stale_model_refs", None) if thread_repo else None
        if callable(clear_stale):
            clear_stale(
                is_valid=_is_thread_model_valid,
                provider_name=provider_name,
                user_ids=user_filter,
            )

        if self._harness_manager is None:
            return
        get_thread = getattr(thread_repo, "get", None) if thread_repo is not None else None
        for entry in self._harness_manager.list_agents():
            agent = getattr(entry, "agent", None)
            thread_models = getattr(agent, "_thread_models", None)
            if not isinstance(thread_models, dict) or not thread_models:
                continue
            for tid, ref in list(thread_models.items()):
                if not isinstance(ref, str) or not ref.strip():
                    continue
                if prefix is not None and not ref.lower().startswith(prefix.lower()):
                    continue
                thread_uid: int | None = None
                if callable(get_thread):
                    thread_row = get_thread(tid)
                    if thread_row is not None:
                        thread_uid = int(thread_row.user_id or 0)
                if user_filter is not None and (
                    thread_uid is None or thread_uid not in user_filter
                ):
                    continue
                stale = self._providers.is_model_ref_usable(ref) is False
                if (
                    not stale
                    and thread_uid is not None
                    and repos is not None
                    and getattr(repos, "user_repo", None) is not None
                ):
                    stale = thread_uid <= 0 or not self.model_ref_allowed_for_user(thread_uid, ref)
                if stale:
                    clear = getattr(agent, "clear_thread_model", None)
                    if callable(clear):
                        clear(tid)
                    else:
                        thread_models.pop(tid, None)

    def prune_thread_models(
        self,
        *,
        provider_name: str | None = None,
        user_ids: Collection[int] | None = None,
    ) -> None:
        """Public entry point to prune stale/disallowed thread model selections."""
        self._prune_stale_thread_models(provider_name=provider_name, user_ids=user_ids)

    async def on_provider_changed(
        self,
        *,
        provider_name: str | None = None,
        active_model_changed: bool = False,
    ) -> None:
        """Sync harness factory from DB, then reload impacted agents (awaited).

        When *provider_name* or *active_model_changed* is set, only the impact set
        is rebuilt. With neither set (backup restore, OAuth, unknown), all enabled
        agents are rebuilt in parallel.
        """
        if self._harness_manager is None:
            return
        providers = self._providers.build_harness_configs()
        self._host_models.sync(providers)
        sync_providers_to_harness(
            self._harness_manager,
            providers,
            shared_factory=self._harness_manager.shared_factory,
        )
        self._prune_stale_thread_models(provider_name=provider_name)
        if self._harness_manager.shared_factory is None:
            return
        await self._reload_agents(
            self._provider_reload_impact_ids(
                provider_name=provider_name,
                active_model_changed=active_model_changed,
            )
        )

    # ------------------------------------------------------------------
    # Connectors & MCP — OAuth refresh and pre-chat tool loading
    # ------------------------------------------------------------------

    async def reload_connectors(
        self,
        agent_id: str,
        *,
        connector_user_id: int | None = None,
    ) -> None:
        """Refresh connector OAuth tokens and reload harness MCP tool registrations."""
        from octop.infra.agents.teams import is_team_agent

        row = self.get_row(agent_id)
        if row is None or is_team_agent(row):
            return
        # A concurrent rebuild may have an override for a different user.
        uid = connector_user_id if connector_user_id is not None else row.user_id
        if uid is None:
            logger.warning(
                "agent %s: skip connector reload — agent.user_id is NULL and no connector_user_id",
                agent_id,
            )
            return
        svc = self._connector_svc
        for inst in self._repos.connector_repo.list_visible(uid):
            if inst.status != "active":
                continue
            await svc.ensure_fresh_credentials(inst.instance_id, inst.kind)
        await self._reload_agent(agent_id, connector_user_id=uid)

    async def reload_connectors_for_user(self, user_id: int) -> None:
        self.invalidate_mcp_tool_cache(user_id)
        reloaded: set[str] = set()
        for row in self._repos.agent_repo.list_by_user(user_id, include_disabled=False):
            await self.reload_connectors(row.agent_id, connector_user_id=user_id)
            reloaded.add(row.agent_id)
        # Shared agents (user_id IS NULL) still need this user's connector MCP configs.
        for row in self._repos.agent_repo.list_all(include_disabled=False):
            if row.user_id is not None or row.agent_id in reloaded:
                continue
            await self.reload_connectors(row.agent_id, connector_user_id=user_id)

    def _mcp_cache_gen_snapshot(self, user_id: int, server_name: str) -> tuple[int, int, int]:
        global_gen = getattr(self, "_mcp_tool_cache_global_gen", 0)
        user_gens: dict[int, int] = getattr(self, "_mcp_tool_cache_user_gen", {})
        entry_gens: dict[tuple[int, str], int] = getattr(self, "_mcp_tool_cache_entry_gen", {})
        return (
            global_gen,
            user_gens.get(user_id, 0),
            entry_gens.get((user_id, server_name), 0),
        )

    def _bump_mcp_entry_gen(self, user_id: int, server_name: str) -> None:
        entry_gens = getattr(self, "_mcp_tool_cache_entry_gen", None)
        if entry_gens is None:
            entry_gens = {}
            self._mcp_tool_cache_entry_gen = entry_gens
        key = (user_id, server_name)
        entry_gens[key] = entry_gens.get(key, 0) + 1

    def invalidate_mcp_tool_cache(self, user_id: int | None = None) -> None:
        """Drop cached custom MCP tools without deleting in-use per-server locks.

        Bumps generation counters so any in-flight ``_get_or_load_mcp_tools``
        load that started before invalidation discards its stale cache write.
        """
        if user_id is None:
            self._mcp_tool_cache_global_gen = getattr(self, "_mcp_tool_cache_global_gen", 0) + 1
            self._mcp_tool_cache.clear()
            builtin_failures: dict[tuple[int, str], tuple[float, int | None, str]] | None = getattr(
                self, "_builtin_mcp_failures", None
            )
            if builtin_failures is not None:
                builtin_failures.clear()
            return
        user_gens = getattr(self, "_mcp_tool_cache_user_gen", None)
        if user_gens is None:
            user_gens = {}
            self._mcp_tool_cache_user_gen = user_gens
        user_gens[user_id] = user_gens.get(user_id, 0) + 1
        for cache_key in [k for k in self._mcp_tool_cache if k[0] == user_id]:
            del self._mcp_tool_cache[cache_key]
        builtin_failures = getattr(self, "_builtin_mcp_failures", None)
        if builtin_failures is not None:
            for fail_key in [k for k in builtin_failures if k[0] == user_id]:
                del builtin_failures[fail_key]

    def _invalidate_mcp_cache_for_agent(self, row: AgentRow | None) -> None:
        """Drop custom MCP tool cache entries reachable by *row* during agent reload."""
        if row is None or not isinstance(row.user_id, int):
            self.invalidate_mcp_tool_cache(None)
            return
        self.invalidate_mcp_tool_cache(row.user_id)

        from octop.infra.connectors.custom_mcp import (  # noqa: PLC0415
            CUSTOM_MCP_KIND,
            parse_shared_mcp_server_name,
        )

        repos = getattr(self, "_repos", None)
        connector_repo = getattr(repos, "connector_repo", None) if repos is not None else None

        # 1) If *row.user_id* owns a custom-mcp instance, invalidate every other
        #    user's cached entries for servers shared from that parent instance
        #    (named ``custom__<parent_instance_id>__<server_name>``).
        get_by_user_kind = getattr(connector_repo, "get_by_user_kind", None)
        if callable(get_by_user_kind):
            parent = get_by_user_kind(row.user_id, CUSTOM_MCP_KIND)
            parent_id = getattr(parent, "instance_id", None) if parent is not None else None
            if isinstance(parent_id, str) and parent_id:
                shared_prefix = f"custom__{parent_id}__"
                for cache_key in [
                    k for k in self._mcp_tool_cache if k[1].startswith(shared_prefix)
                ]:
                    del self._mcp_tool_cache[cache_key]
                    self._bump_mcp_entry_gen(cache_key[0], cache_key[1])
                for lock_key in list(self._mcp_tool_cache_locks):
                    if lock_key[1].startswith(shared_prefix):
                        self._bump_mcp_entry_gen(lock_key[0], lock_key[1])

        # 2) If this agent references shared custom MCP servers owned by another
        #    user (``custom__<parent_id>__<short_name>``), invalidate that owner's
        #    matching ``(owner_id, short_name)`` entry without touching unrelated users.
        raw_servers = self.default_mcp_servers(row.agent_id)
        if not raw_servers:
            return
        get_inst = getattr(connector_repo, "get", None)
        for name in raw_servers:
            parsed = parse_shared_mcp_server_name(str(name).strip())
            if parsed is None:
                continue
            parent_id, short_name = parsed
            owner_uid: int | None = None
            if callable(get_inst):
                inst = get_inst(parent_id)
                raw_uid = getattr(inst, "user_id", None) if inst is not None else None
                if isinstance(raw_uid, int):
                    owner_uid = raw_uid
            if owner_uid is not None:
                self._bump_mcp_entry_gen(owner_uid, short_name)
                for cache_key in [
                    k for k in self._mcp_tool_cache if k[0] == owner_uid and k[1] == short_name
                ]:
                    del self._mcp_tool_cache[cache_key]

    def mcp_server_labels_for_user(self, user_id: int) -> dict[str, str]:
        labels: dict[str, str] = {}
        for inst in self._connector_svc.list_instances_for_api(user_id):
            name = str(inst["mcp_server_name"])
            display_name = str(inst.get("display_name") or name)
            labels[name] = display_name.strip() or name
        return labels

    def resolve_tool_display_name_for_chat(
        self,
        *,
        agent_id: str,
        user_id: int | None,
        tool_name: str,
        locale: str,
    ) -> str:
        from octop.i18n.domains.tools import resolve_tool_display_name

        uid = user_id
        if uid is None:
            row = self.get_row(agent_id)
            uid = self._connector_uid_for(row) if row is not None else None
        mcp_labels = self.mcp_server_labels_for_user(uid) if uid is not None else {}
        return resolve_tool_display_name(
            tool_name,
            locale,
            mcp_server_labels=mcp_labels,
            plugin_labels=self._plugin_tool_labels.get(agent_id, {}),
        )

    async def _server_lock(self, user_id: int, server_name: str) -> asyncio.Lock:
        key = (user_id, server_name)
        async with self._mcp_tool_cache_guard:
            lock = self._mcp_tool_cache_locks.get(key)
            if lock is None:
                lock = asyncio.Lock()
                self._mcp_tool_cache_locks[key] = lock
            return lock

    async def _get_or_load_mcp_tools(
        self,
        user_id: int,
        server_name: str,
        spec: dict[str, Any],
    ) -> list[Any]:
        """Load custom MCP tools once per user/server/fingerprint; share across agents."""
        from octop_harness.mcp import aload_mcp_tools

        from octop.infra.connectors.mcp_tool_cache import (
            fingerprint_mcp_spec,
            wrap_tools_for_shared_use,
        )

        fp = fingerprint_mcp_spec(spec)
        cache_key = (user_id, server_name, fp)
        cached = self._mcp_tool_cache.get(cache_key)
        if cached is not None:
            return cached

        async with self._mcp_tool_cache_guard:
            cached = self._mcp_tool_cache.get(cache_key)
            if cached is not None:
                return cached
            load_lock = self._mcp_tool_cache_locks.get((user_id, server_name))
            if load_lock is None:
                load_lock = asyncio.Lock()
                self._mcp_tool_cache_locks[(user_id, server_name)] = load_lock

        async with load_lock:
            async with self._mcp_tool_cache_guard:
                cached = self._mcp_tool_cache.get(cache_key)
                if cached is not None:
                    return cached
                start_gen = self._mcp_cache_gen_snapshot(user_id, server_name)
            from octop.infra.utils.env_file import (  # noqa: PLC0415
                env_file_path,
                load_env_file,
                overlay_stdio_spec_env,
            )

            global_env = load_env_file(env_file_path(self._paths.root))
            load_spec = overlay_stdio_spec_env(spec, global_env)
            raw = await aload_mcp_tools({server_name: load_spec})
            from octop.infra.agents.plugins.plugin_tool_names import (  # noqa: PLC0415
                sanitize_plugin_tool_names,
            )

            sanitize_plugin_tool_names(raw)
            server_lock = await self._server_lock(user_id, server_name)
            wrapped = wrap_tools_for_shared_use(raw, server_lock)
            async with self._mcp_tool_cache_guard:
                if self._mcp_cache_gen_snapshot(user_id, server_name) == start_gen:
                    self._mcp_tool_cache[cache_key] = wrapped
                    stale = [
                        key
                        for key in self._mcp_tool_cache
                        if key[0] == user_id and key[1] == server_name and key[2] != fp
                    ]
                    for key in stale:
                        del self._mcp_tool_cache[key]
                    logger.info(
                        "mcp tool cache store user=%s server=%s fingerprint=%s tools=%d",
                        user_id,
                        server_name,
                        fp,
                        len(wrapped),
                    )
                else:
                    logger.info(
                        "mcp tool cache discarded stale load user=%s server=%s fingerprint=%s",
                        user_id,
                        server_name,
                        fp,
                    )
            return wrapped

    def merge_turn_mcp_servers(
        self,
        user_id: int,
        explicit: list[str] | None,
        *,
        apply_defaults: bool | None = None,
        extra_defaults: list[str] | None = None,
        agent_owner_id: int | None = None,
    ) -> list[str] | None:
        """Resolve turn MCP servers vs default_open plus optional expert defaults."""
        return self._connector_svc.merge_turn_mcp_servers(
            user_id,
            explicit,
            apply_defaults=apply_defaults,
            extra_defaults=extra_defaults,
            agent_owner_id=agent_owner_id,
        )

    def present_mcp_names_for_viewer(
        self,
        owner_user_id: int,
        viewer_user_id: int,
        names: list[str],
    ) -> list[str]:
        """Catalog names a non-owner selects for this expert's stored MCP picks."""
        return self._connector_svc.present_mcp_names_for_viewer(
            owner_user_id=owner_user_id,
            viewer_user_id=viewer_user_id,
            names=names,
        )

    def align_mcp_names_to_harness(
        self,
        owner_user_id: int,
        viewer_user_id: int,
        names: list[str],
    ) -> list[str]:
        """Viewer catalog names → names registered on the expert owner's harness."""
        return self._connector_svc.align_mcp_names_to_harness(
            owner_user_id=owner_user_id,
            viewer_user_id=viewer_user_id,
            names=names,
        )

    def mcp_names_for_chips(
        self,
        owner_user_id: int,
        viewer_user_id: int,
        requested: list[str],
        harness_names: list[str],
    ) -> list[str]:
        """History-chip names for the MCP servers actually attached to the turn."""
        return self._connector_svc.mcp_names_for_chips(
            owner_user_id=owner_user_id,
            viewer_user_id=viewer_user_id,
            requested=requested,
            harness_names=harness_names,
        )

    def default_mcp_servers(self, agent_id: str) -> list[str]:
        """Composer MCP servers selected on the expert for new sessions."""
        from octop.infra.agents.teams import is_team_agent

        row = self._repos.agent_repo.get(agent_id)
        if row is None or is_team_agent(row):
            return []
        return id_list_from_row(row, "mcp_servers")

    def default_knowledge_base_ids(self, agent_id: str) -> list[str]:
        """Composer knowledge bases selected on the expert for new sessions."""
        row = self._repos.agent_repo.get(agent_id)
        if row is None:
            return []
        return id_list_from_row(row, "knowledge_base_ids")

    async def prepare_chat_mcp(
        self,
        agent_id: str,
        names: list[str] | None,
        *,
        connector_user_id: int | None = None,
    ) -> list[str]:
        """Ensure requested MCP servers are configured and tools are loaded before chat.

        Custom MCP tools are loaded on demand and shared via a user-level cache.
        Built-in connectors still use reload_connectors when missing.

        Returns server names that still have no loaded tools after reload/retry.
        """
        if not names:
            return []
        from octop.infra.agents.teams import is_team_agent

        if is_team_agent(self.get_row(agent_id)):
            return []
        await self.ensure_expert_runtime(agent_id)
        agent = self.get_agent(agent_id)
        row = self.get_row(agent_id)
        uid = self._connector_uid_for(row, connector_user_id=connector_user_id) if row else None
        if uid is None and connector_user_id is not None:
            uid = connector_user_id
        owner_raw = getattr(row, "user_id", None) if row is not None else None
        owner_id = owner_raw if isinstance(owner_raw, int) else None
        requested = list(names)
        aliases: dict[str, str] = {}
        if owner_id is not None and uid is not None and owner_id != uid:
            aliases = self._connector_svc.shared_custom_harness_aliases(owner_id)
            names = []
            for name in requested:
                mapped = aliases.get(name, name)
                if mapped not in names:
                    names.append(mapped)

        custom_configs: dict[str, Any] = {}
        load_user: dict[str, int] = {}
        if uid is not None:
            # Renew OAuth tokens that are about to expire, and flag the ones that
            # cannot be renewed, before building the specs the tools load from.
            for token_owner in {i for i in (uid, owner_id) if i is not None}:
                try:
                    await self._connector_svc.ensure_fresh_custom_servers(token_owner)
                except Exception:
                    logger.warning(
                        "prepare_chat_mcp agent=%s: custom MCP token refresh failed",
                        agent_id,
                        exc_info=True,
                    )
            custom_configs = self._connector_svc.custom_harness_configs(uid)
            load_user = dict.fromkeys(custom_configs, uid)
        # Tools stay cached on the agent after the first load, so a token that
        # lapsed since then is only caught by checking the stored status.
        awaiting_auth: set[str] = set()
        if uid is not None:
            try:
                awaiting_auth = {
                    str(item["server"])
                    for item in await self._connector_svc.auth_blocked_servers(
                        uid, requested, probe=False
                    )
                }
            except Exception:
                logger.warning(
                    "prepare_chat_mcp agent=%s: connector auth check failed",
                    agent_id,
                    exc_info=True,
                )
        if awaiting_auth:
            logger.info(
                "prepare_chat_mcp agent=%s: waiting for authorization %s",
                agent_id,
                sorted(awaiting_auth),
            )
            # Keep loading the rest. Callers that need every server still see
            # the blocked names in the returned list.
            mapped_blocked = {aliases.get(name, name) for name in awaiting_auth}
            names = [
                name for name in names if name not in awaiting_auth and name not in mapped_blocked
            ]
        if aliases and uid is not None and owner_id is not None:
            # Load the owner's spec when the turn asked for the shared server.
            # A viewer's own server with the same short name stays theirs unless
            # the collision-safe name was selected too.
            viewer_own = set(self._connector_svc.get_custom_servers(uid))
            owner_backed = {
                short
                for long_name, short in aliases.items()
                if long_name in requested or (short in requested and short not in viewer_own)
            }
            if owner_backed:
                owner_configs = self._connector_svc.custom_harness_configs(owner_id)
                for name in owner_backed:
                    spec = owner_configs.get(name)
                    if isinstance(spec, dict):
                        custom_configs[name] = spec
                        load_user[name] = owner_id

        tool_set: frozenset[str] = getattr(agent, "_mcp_tool_name_set", frozenset())
        attached_raw = getattr(agent, "_mcp_attached_user", None)
        attached: dict[str, int] = attached_raw if isinstance(attached_raw, dict) else {}
        missing_tools: list[str] = []
        for name in names:
            has_tools = any(tool_name.startswith(f"{name}_") for tool_name in tool_set)
            expected = load_user.get(name)
            if has_tools and (expected is None or attached.get(name) == expected):
                continue
            missing_tools.append(name)
        logger.info(
            "prepare_chat_mcp agent=%s connector_user_id=%s requested=%s tool_count=%d missing=%s",
            agent_id,
            connector_user_id,
            names,
            len(tool_set),
            missing_tools,
        )
        if not missing_tools:
            matched = sorted(t for t in tool_set if any(t.startswith(f"{n}_") for n in names))
            logger.info(
                "prepare_chat_mcp agent=%s: MCP already ready, matching_tools=%s",
                agent_id,
                matched,
            )
            return sorted(awaiting_auth)

        custom_missing = [n for n in missing_tools if n in custom_configs]
        builtin_missing = [n for n in missing_tools if n not in custom_configs]

        if custom_missing and uid is not None:
            for name in custom_missing:
                spec = custom_configs[name]
                if not isinstance(spec, dict) or not spec.get("transport"):
                    continue
                try:
                    tools = await self._get_or_load_mcp_tools(load_user.get(name, uid), name, spec)
                except Exception:
                    logger.exception(
                        "prepare_chat_mcp agent=%s: failed loading custom MCP %s",
                        agent_id,
                        name,
                    )
                    continue
                if tools:
                    try:
                        bound_user = load_user.get(name, uid)
                        _bind_custom_mcp_tools(
                            agent,
                            name,
                            tools,
                            user_id=bound_user if isinstance(bound_user, int) else None,
                        )
                    except Exception:
                        logger.exception(
                            "prepare_chat_mcp agent=%s: append_mcp_tools failed for %s",
                            agent_id,
                            name,
                        )
                        continue
                agent.config.mcp_server_configs[name] = dict(spec)

        gateway_missing: list[str] = []
        if builtin_missing and uid is not None:
            gateway_names = gateway_mcp_server_names(
                connector_repo=self._repos.connector_repo,
                user_id=uid,
            )
            gateway_missing = [n for n in builtin_missing if n in gateway_names]
            builtin_missing = [n for n in builtin_missing if n not in gateway_names]

        if gateway_missing and uid is not None:
            await self._attach_gateway_tools(
                agent,
                agent_id=agent_id,
                user_id=uid,
                server_names=gateway_missing,
            )

        if builtin_missing:
            now = time.monotonic()
            builtin_failures = self._get_builtin_mcp_failures()
            retry_builtin = [
                n
                for n in builtin_missing
                if uid is None
                or (uid, n) not in builtin_failures
                or builtin_failures[(uid, n)][0] <= now
            ]
            if not retry_builtin:
                logger.debug(
                    "prepare_chat_mcp agent=%s: skipping builtin MCP reload during cooldown (%s)",
                    agent_id,
                    builtin_missing,
                )
            else:
                logger.info(
                    "Reloading agent %s MCP tools (builtin_missing=%s)",
                    agent_id,
                    retry_builtin,
                )
                await self.reload_connectors(agent_id, connector_user_id=connector_user_id)
                agent = self.get_agent(agent_id)
                tool_set = getattr(agent, "_mcp_tool_name_set", frozenset())
                still_builtin = [
                    n
                    for n in retry_builtin
                    if n in agent.config.mcp_server_configs
                    and not any(t.startswith(f"{n}_") for t in tool_set)
                ]
                still_builtin.extend(
                    n for n in retry_builtin if n not in agent.config.mcp_server_configs
                )
                still_builtin = sorted(set(still_builtin))
                if uid is not None:
                    for n in retry_builtin:
                        if n not in still_builtin:
                            builtin_failures.pop((uid, n), None)
                if still_builtin:
                    import octop_harness.mcp as harness_mcp

                    from octop.infra.utils.env_file import (
                        env_file_path,
                        load_env_file,
                        overlay_stdio_mcp_configs,
                    )

                    subset = {
                        n: agent.config.mcp_server_configs[n]
                        for n in still_builtin
                        if isinstance(agent.config.mcp_server_configs.get(n), dict)
                        and agent.config.mcp_server_configs[n].get("transport")
                    }
                    if subset:
                        logger.info(
                            "prepare_chat_mcp agent=%s: targeted MCP reload for %s",
                            agent_id,
                            sorted(subset),
                        )
                        global_env = load_env_file(env_file_path(self._paths.root))
                        overlaid = overlay_stdio_mcp_configs(subset, global_env)
                        aload_diag = getattr(harness_mcp, "aload_mcp_tools_with_diagnostics", None)
                        if callable(aload_diag):
                            load_result = await aload_diag(overlaid)
                            extra = load_result.tools
                            failures = load_result.failures
                        else:
                            extra = await harness_mcp.aload_mcp_tools(overlaid)
                            failures = {}
                        if extra:
                            from octop.infra.agents.plugins.plugin_tool_names import (  # noqa: PLC0415
                                sanitize_plugin_tool_names,
                            )

                            sanitize_plugin_tool_names(extra)
                            agent.append_mcp_tools(extra)
                        if uid is not None:
                            cooldown_until = time.monotonic() + _BUILTIN_MCP_FAILURE_COOLDOWN_S
                            for failed_name, failure in failures.items():
                                builtin_failures[(uid, failed_name)] = (
                                    cooldown_until,
                                    failure.status_code,
                                    failure.message,
                                )
                            for loaded_name in subset:
                                if loaded_name not in failures:
                                    builtin_failures.pop((uid, loaded_name), None)

            # Full reload drops previously appended custom tools — re-inject from cache.
            if custom_configs and uid is not None:
                agent = self.get_agent(agent_id)
                tool_set = getattr(agent, "_mcp_tool_name_set", frozenset())
                for name in names:
                    if name not in custom_configs:
                        continue
                    if any(t.startswith(f"{name}_") for t in tool_set):
                        continue
                    spec = custom_configs[name]
                    if not isinstance(spec, dict) or not spec.get("transport"):
                        continue
                    try:
                        tools = await self._get_or_load_mcp_tools(
                            load_user.get(name, uid), name, spec
                        )
                    except Exception:
                        logger.exception(
                            "prepare_chat_mcp agent=%s: re-inject custom MCP %s failed",
                            agent_id,
                            name,
                        )
                        continue
                    if tools:
                        bound_user = load_user.get(name, uid)
                        _bind_custom_mcp_tools(
                            agent,
                            name,
                            tools,
                            user_id=bound_user if isinstance(bound_user, int) else None,
                        )
                        agent.config.mcp_server_configs[name] = dict(spec)
                    tool_set = getattr(agent, "_mcp_tool_name_set", frozenset())

        agent = self.get_agent(agent_id)
        tool_set = getattr(agent, "_mcp_tool_name_set", frozenset())
        still_missing = sorted(n for n in names if not any(t.startswith(f"{n}_") for t in tool_set))
        if still_missing:
            logger.warning(
                "prepare_chat_mcp agent=%s: tools still missing for %s",
                agent_id,
                still_missing,
            )
        if aliases:
            short_to_long = {short: long for long, short in aliases.items()}
            still_missing = [
                short_to_long[name]
                if name in short_to_long and short_to_long[name] in requested
                else name
                for name in still_missing
            ]
        if awaiting_auth:
            missing = list(still_missing)
            for name in sorted(awaiting_auth):
                if name not in missing:
                    missing.append(name)
            still_missing = missing
        return still_missing

    def _get_builtin_mcp_failures(
        self,
    ) -> dict[tuple[int, str], tuple[float, int | None, str]]:
        store: dict[tuple[int, str], tuple[float, int | None, str]] | None = getattr(
            self, "_builtin_mcp_failures", None
        )
        if store is None:
            store = {}
            self._builtin_mcp_failures = store
        return store

    async def connector_auth_blocked(
        self, user_id: int, server_names: list[str]
    ) -> list[dict[str, Any]]:
        """Of the MCP servers that failed to load, the ones waiting for authorization."""
        blocked: list[dict[str, Any]] = []
        try:
            blocked = await self._connector_svc.auth_blocked_servers(user_id, server_names)
        except Exception:
            logger.warning("connector auth check failed for user=%s", user_id, exc_info=True)
        seen = {str(item.get("server_name") or item.get("kind") or "") for item in blocked}
        failures = self._get_builtin_mcp_failures()
        for name in server_names:
            if name in seen:
                continue
            entry = failures.get((user_id, name))
            if entry is not None and entry[1] in (401, 403):
                blocked.append(
                    {
                        "server_name": name,
                        "display_name": name,
                        "kind": name,
                        "status": "auth_failed",
                        "http_status": entry[1],
                    }
                )
        return blocked

    async def _attach_gateway_tools(
        self,
        agent: HarnessAgent,
        *,
        agent_id: str,
        user_id: int,
        server_names: list[str],
    ) -> None:
        """Add gateway connector tools to the running agent without rebuilding it.

        A rebuild would drop the harness instance (and with it the checkpointer
        pool an in-flight turn still writes to) only to run the very same
        in-process injection at the end of ``_post_start_agent``.
        """
        repo = self._repos.connector_repo
        if not repo.connector_feature_allows(user_id):
            return
        for inst in repo.list_visible(user_id):
            if inst.status != "active" or inst.mcp_server_name not in server_names:
                continue
            try:
                await self._connector_svc.ensure_fresh_credentials(inst.instance_id, inst.kind)
            except Exception:
                logger.exception(
                    "prepare_chat_mcp agent=%s: credential refresh failed for %s",
                    agent_id,
                    inst.mcp_server_name,
                )
        for name in server_names:
            agent.config.mcp_server_configs.setdefault(name, {})
        extra = self._agently_write_interrupts(user_id)
        if extra:
            current = {**(getattr(agent.config, "interrupt_on", None) or {}), **extra}
            store = getattr(self, "_hitl_session_store", None)
            if store is not None:
                current = apply_session_bypass(current, store) or current
            agent.config.interrupt_on = current
        inject_missing_gateway_tools(
            agent,
            svc=self._connector_svc,
            connector_repo=repo,
            user_id=user_id,
            agent_id=agent_id,
            mcp_server_configs=agent.config.mcp_server_configs,
        )

    # ------------------------------------------------------------------
    # Settings persistence — push global policy into harness runtime
    # ------------------------------------------------------------------

    def save_langfuse(
        self,
        *,
        enabled: bool,
        public_key: str,
        host: str,
        secret_key: str | None = None,
    ) -> LangfuseSettings:
        """Persist Langfuse settings and push them into the harness runtime."""
        view = self._langfuse.save(
            enabled=enabled,
            public_key=public_key,
            host=host,
            secret_key=secret_key,
        )
        if enabled and self._cls_observability.load().enabled:
            self._repos.settings_repo.set("observability_cls_enabled", "false")
        self._sync_observability_to_harness()
        return view

    async def save_cls(
        self,
        *,
        enabled: bool,
        region: str = "",
        topic_id: str = "",
        application_id: str = "",
        application_name: str = "octop",
        access_type: str = "Langfuse",
        use_internal_endpoint: bool = False,
        endpoint: str | None = None,
        mask_content: bool = False,
        metadata: ClsMetadata | None = None,
        auth_mode: str | None = None,
        api_key: str | None = None,
        secret_id: str | None = None,
        secret_key: str | None = None,
        auto_create_app: bool = False,
        logset_id: str | None = None,
        reuse_existing: bool = True,
    ) -> tuple[ClsObservabilitySettings, ClsAgentApplication | None]:
        """Persist Tencent Cloud CLS observability settings and hot-update the harness runtime.

        Supports both API Key (``auth_mode="api_key"``) and Cloud API keys
        (``auth_mode="aksk"``). When ``enabled=True``, ``auto_create_app=True``, and
        ``topic_id`` is empty under ``aksk`` mode, automatically creates (or reuses) a
        CLS AgentObs application via ``CreateAgentApplication``.
        """
        resolved_topic = topic_id.strip()
        resolved_app_id = application_id.strip()
        resolved_app_name = application_name.strip() or "octop"
        resolved_access_type = access_type.strip() or "Langfuse"
        provisioned_app: ClsAgentApplication | None = None
        effective_auth_mode = self._cls_observability.resolve_auth_mode(
            auth_mode=auth_mode,
            api_key=api_key,
            secret_id=secret_id,
            secret_key=secret_key,
        )

        if enabled and auto_create_app and not resolved_topic:
            if effective_auth_mode == "api_key":
                raise OctopError(
                    ErrorCode.SLASH_BAD_ARGS,
                    "auto_create_app requires SecretId/SecretKey (auth_mode='aksk'); "
                    "in API Key mode please provide topic_id directly",
                )
            provisioned_app = await self._cls_observability.create_application(
                region=region,
                application_name=resolved_app_name,
                access_type=resolved_access_type,
                logset_id=logset_id,
                reuse_existing=reuse_existing,
                secret_id=secret_id,
                secret_key=secret_key,
            )
            resolved_topic = provisioned_app.topic_id
            resolved_app_id = provisioned_app.application_id
            resolved_app_name = provisioned_app.application_name
            resolved_access_type = provisioned_app.access_type

        view = self._cls_observability.save(
            enabled=enabled,
            region=region,
            topic_id=resolved_topic,
            application_id=resolved_app_id,
            application_name=resolved_app_name,
            access_type=resolved_access_type,
            use_internal_endpoint=use_internal_endpoint,
            endpoint=endpoint,
            mask_content=mask_content,
            metadata=metadata,
            auth_mode=auth_mode,
            api_key=api_key,
            secret_id=secret_id,
            secret_key=secret_key,
        )
        self._sync_observability_to_harness()
        return view, provisioned_app

    async def save_decision(
        self,
        *,
        enabled: bool,
        provider: str,
        endpoint: str,
        model: str,
        skills: bool,
        tools: bool,
        team: bool,
        threshold: float,
        tool_min_count: int,
        api_key: str | None = None,
        services: list[dict[str, object]] | None = None,
    ) -> DecisionSettings:
        """Persist the decision switch and rebuild agents so the middleware mounts or not."""
        view = self._decision.save(
            enabled=enabled,
            provider=provider,
            endpoint=endpoint,
            model=model,
            skills=skills,
            tools=tools,
            team=team,
            threshold=threshold,
            tool_min_count=tool_min_count,
            api_key=api_key,
            services=services,
        )
        await self.reload_all()
        return view

    async def probe_decision(
        self,
        *,
        endpoint: str | None = None,
        api_key: str | None = None,
        model: str | None = None,
        provider: str | None = None,
    ) -> dict[str, Any]:
        return await self._decision.probe(
            endpoint=endpoint,
            api_key=api_key,
            model=model,
            provider=provider,
        )

    async def save_media_generation(
        self,
        *,
        enabled: bool,
        providers: list[MediaProviderUpdate],
        default_image_provider: str | None,
        default_video_provider: str | None,
        default_three_d_provider: str | None = None,
    ) -> MediaGenerationSettings:
        """Persist media settings and rebuild running harness agents."""
        view = self._media_generation.save(
            enabled=enabled,
            providers=providers,
            default_image_provider=default_image_provider,
            default_video_provider=default_video_provider,
            default_three_d_provider=default_three_d_provider,
        )
        await self.reload_all()
        return view

    def save_security(self, policy: SecurityPolicy | dict[str, Any]) -> SecurityPolicy:
        """Persist security policy and push it into harness agents."""
        resolved = self._security.save(policy)
        if self._harness_manager is not None:
            try:
                self._harness_manager.set_security_policy(self._security.harness_policy())
            except Exception:
                logger.exception("failed to apply security policy to running harness agents")
        return resolved

    # ------------------------------------------------------------------
    # Agent config mutations — persona, skills, config_json patches
    # ------------------------------------------------------------------

    async def apply_persona_mbti(self, agent_id: str, code: str) -> AgentRow:
        """Persist MBTI persona on the agent row and reload harness runtime."""
        norm = code.upper()
        row = self._repos.agent_repo.get(agent_id)
        if row is None:
            raise OctopError(ErrorCode.AGENT_NOT_FOUND, f"agent {agent_id!r} not found")

        from octop.infra.agents.persona import PersonaLoader  # noqa: PLC0415

        loader = PersonaLoader()
        persona_text = loader.render(
            mbti=norm,
            agent_name=row.name,
            user_display="User",
            custom=None,
        )

        cfg = self.get_config(agent_id)
        cfg["persona"] = norm
        self.persist_harness_config(
            agent_id,
            cfg,
            persona_mbti=norm,
            system_prompt=persona_text,
        )
        row = self._repos.agent_repo.get(agent_id)
        if row is None:
            raise OctopError(ErrorCode.AGENT_NOT_FOUND, f"agent {agent_id!r} not found")
        self._schedule_reload(agent_id)
        return row

    async def update_config_json(self, agent_id: str, config_json: str) -> AgentRow:
        """Patch ``config_json`` and reload the harness runtime in the background."""
        parsed = self._preserve_internal_layout(
            agent_id, parse_config_json(config_json), pin_workspace_dir=True
        )
        lifted = extract_profile_from_config(parsed)
        self._repos.agent_repo.update_config(
            agent_id,
            config_json=dumps_config(parsed),
            **lifted,
        )
        row = self._repos.agent_repo.get(agent_id)
        if row is None:
            raise OctopError(ErrorCode.AGENT_NOT_FOUND, f"agent {agent_id!r} not found")
        self._schedule_reload(agent_id)
        return row

    async def persist_skills_disabled(self, agent_id: str, disabled: set[str]) -> None:
        """Persist ``skills_disabled`` and hot-sync the running agent (no rebuild).

        Unlike :meth:`update_config_json`, this does not schedule a harness reload.
        Skill enable/disable and marketplace install only need the filter set updated.
        """
        from octop.infra.agents.builtin_skills import store_skills_disabled  # noqa: PLC0415

        cfg = self.get_config(agent_id)
        store_skills_disabled(cfg, disabled)
        self.persist_harness_config(agent_id, cfg)
        self.sync_skills_disabled(agent_id, skills_disabled_set(cfg))

    async def persist_tools_disabled(self, agent_id: str, disabled: set[str]) -> None:
        """Persist builtin ``tools_disabled`` and hot-sync the effective denylist."""
        from octop.infra.agents.settings.tool_catalog import normalize_tools_disabled

        cfg = self.get_config(agent_id)
        cleaned = normalize_tools_disabled(sorted(disabled))
        cfg["tools_disabled"] = cleaned
        self.persist_harness_config(agent_id, cfg)
        self.sync_effective_tools_disabled(agent_id)

    async def persist_plugin_tools_config(
        self,
        agent_id: str,
        plugins: dict[str, Any],
    ) -> None:
        """Persist ``config.plugins`` and hot-sync tool denylist (no harness reload)."""
        cfg = self.get_config(agent_id)
        cfg["plugins"] = plugins
        self.persist_harness_config(agent_id, cfg)
        self.sync_effective_tools_disabled(agent_id)

    def _skill_package_store(self) -> SkillPackageStore:
        return SkillPackageStore(
            repo=self._repos.skill_package_repo,
            root=self._paths.skill_packages_dir,
            database=self._config.database,
        )

    def _resolve_skill_package_dirs(self, agent_id: str) -> list[str]:
        """Resolve persisted package ids to existing absolute package skill directories."""
        store = self._skill_package_store()
        row = self._repos.agent_repo.get(agent_id)
        owner_id = row.user_id if row is not None else None
        roots: list[str] = []
        for package_id in skill_package_ids_list(self.get_config(agent_id)):
            package = self._repos.skill_package_repo.get(package_id)
            if package is None:
                continue
            if owner_id is not None and not self._skill_package_visible(owner_id, package):
                continue
            roots.append(str(store.package_skills_dir(package_id).resolve()))
        return roots

    @staticmethod
    def _normalize_skills_dir_config(value: Any) -> list[str]:
        if isinstance(value, str | bytes):
            text = str(value).strip()
            return [text] if text else []
        if isinstance(value, Sequence):
            out: list[str] = []
            for item in value:
                text = str(item).strip()
                if text:
                    out.append(text)
            return out
        return []

    @staticmethod
    def _backend_supports_host_skill_packages(
        spec: Any,
        *,
        workspace_dir: Path | None = None,
    ) -> bool:
        """Local backends that can mount global package host paths via skills_dir.

        POSIX defaults use ``root_dir='/'``. Windows defaults scope the backend to
        the agent workspace (``root_dir='/'`` is unsafe across drives) — both are
        local host backends and may attach absolute ``skills_dir`` package roots.
        """
        if not isinstance(spec, dict):
            return False
        kind = str(spec.get("type") or "").lower()
        if kind not in {"local_shell", "filesystem"}:
            return False
        root_dir = str(spec.get("root_dir") or "").strip()
        if not root_dir:
            return False
        from octop.infra.agents.workspace.dir import is_explicit_host_root  # noqa: PLC0415

        # ``/`` on POSIX, or a drive root (``C:/``) on Windows. Both can see the
        # host path of a global skill package.
        if is_explicit_host_root(root_dir):
            return True
        if workspace_dir is None:
            return False
        try:
            return Path(root_dir).resolve() == Path(workspace_dir).resolve()
        except OSError:
            return False

    @staticmethod
    def _backend_blocks_acp_outbound(
        spec: Any,
        *,
        workspace_dir: Path | None = None,
    ) -> bool:
        """True when a scoped directory sandbox is active for this backend.

        Used by the dashboard ACP page (via the mirrored TS helper) to lock
        runner enable/edit while viewing a jailed agent. Host-rooted local
        backends (``/``, ``\\``, or empty) and the agent workspace root are
        not treated as a jail. Non-local backends count as blocked for that
        UI. Inbound ``octop acp`` and the per-agent ``acp_runner`` tool toggle
        are unaffected.
        """
        if not isinstance(spec, dict):
            return True
        kind = str(spec.get("type") or "").lower()
        if kind not in {"local_shell", "filesystem"}:
            return True
        root_dir = str(spec.get("root_dir") or "").strip()
        if root_dir in {"", "/", "\\"}:
            return False
        if workspace_dir is not None:
            try:
                if Path(root_dir).resolve() == Path(workspace_dir).resolve():
                    return False
            except OSError:
                pass
        return True

    async def persist_skill_package_ids(self, agent_id: str, package_ids: list[str]) -> None:
        """Persist package ids after validation and hot-sync a running agent.

        Unlike :meth:`update_config_json`, this does not schedule a harness rebuild.
        Mounting packages only needs ``skills_dir`` updated so list/enable keep working.
        """
        row = self._repos.agent_repo.get(agent_id)
        if row is None:
            raise OctopError(ErrorCode.AGENT_NOT_FOUND, f"agent {agent_id!r} not found")
        normalized_ids = self.validate_skill_package_ids(package_ids)
        if row.user_id is not None:
            self._assert_skill_packages_visible(row.user_id, normalized_ids)
        workspace_dir = self.resolve_workspace_dir(agent_id)
        if normalized_ids and not self._backend_supports_host_skill_packages(
            self._backend_spec_for_row(row),
            workspace_dir=workspace_dir,
        ):
            raise OctopError(
                ErrorCode.SKILL_PACKAGE_BACKEND_UNSUPPORTED,
                "skill packages currently support only local_shell/filesystem backends "
                "with host root '/' or the agent workspace root",
            )
        cfg = self.get_config(agent_id)
        self._repos.agent_repo.update_config(
            agent_id,
            skill_package_ids=dump_id_list(normalized_ids),
            config_json=dumps_config(cfg),
        )
        if getattr(row, "kind", None) == "managed":
            fresh = self._repos.agent_repo.get(agent_id)
            if fresh is not None:
                self._link_managed_skill_packages(fresh)
        self.sync_skill_package_dirs(agent_id)

    def _link_managed_skill_packages(self, row: AgentRow) -> None:
        """Point the runner's skills directory at the selected packages."""
        cfg = self.get_config(row.agent_id)
        runner = cfg.get("managed_runner")
        if not isinstance(runner, str) or not runner.strip():
            return
        from octop.infra.agents.managed import link_managed_skill_packages  # noqa: PLC0415

        link_managed_skill_packages(
            self.resolve_workspace_dir(row.agent_id),
            runner.strip(),
            [Path(item) for item in self._resolve_skill_package_dirs(row.agent_id)],
        )

    def sync_skill_package_dirs(self, agent_id: str) -> None:
        """Hot-update ``skills_dir`` on the running harness agent (no rebuild)."""
        try:
            agent = self.get_agent(agent_id)
        except OctopError:
            return
        row = self._repos.agent_repo.get(agent_id)
        if row is None:
            return
        cfg = self.get_config(agent_id)
        backend = self._backend_spec_for_row(row)
        workspace_dir = self.resolve_workspace_dir(agent_id)
        supports_packages = self._backend_supports_host_skill_packages(
            backend,
            workspace_dir=workspace_dir,
        )
        configured = self._normalize_skills_dir_config(cfg.get("skills"))
        package_dirs = self._resolve_skill_package_dirs(agent_id) if supports_packages else []
        if getattr(row, "kind", None) == "managed":
            from octop.infra.agents.managed import managed_skill_dir  # noqa: PLC0415

            runner = cfg.get("managed_runner")
            runner_dir = (
                managed_skill_dir(runner.strip())
                if isinstance(runner, str) and runner.strip()
                else ""
            )
            skill_dirs = [runner_dir, *package_dirs] if runner_dir else list(package_dirs)
        else:
            skill_dirs = configured + package_dirs
        config = getattr(agent, "config", None)
        if config is None:
            config = getattr(agent, "_config", None)
        if config is not None and hasattr(config, "skills_dir"):
            config.skills_dir = skill_dirs or None
        reload = getattr(agent, "reload_subagents", None)
        if callable(reload):
            reload()
        else:
            init_graph = getattr(agent, "_init_graph", None)
            if callable(init_graph):
                init_graph()

    def validate_skill_package_ids(self, package_ids: list[str]) -> list[str]:
        """Normalize package ids and ensure each package still exists."""
        normalized_ids = skill_package_ids_list({"skill_package_ids": package_ids})
        for package_id in normalized_ids:
            if self._repos.skill_package_repo.get(package_id) is None:
                raise OctopError(
                    ErrorCode.SKILL_PACKAGE_NOT_FOUND,
                    f"skill package {package_id!r} not found",
                )
        return normalized_ids

    def _user_is_admin(self, user_id: int | None) -> bool:
        if user_id is None or user_id <= 0:
            return False
        user = self._repos.user_repo.get(user_id)
        return user is not None and user.role == "admin"

    def model_ref_allowed_for_user(self, user_id: int, model_ref: str | None) -> bool:
        from octop.infra.agents.providers.turn_access import canonicalize_model_ref_for_grants
        from octop.infra.users.groups import model_ref_allowed

        if user_id <= 0:
            return False
        canonical = canonicalize_model_ref_for_grants(self._repos, model_ref)
        return model_ref_allowed(
            self._repos,
            user_id=user_id,
            is_admin=self._user_is_admin(user_id),
            model_ref=canonical,
        )

    def _assert_model_ref(self, user_id: int, model_ref: str | None) -> None:
        from octop.infra.agents.providers.turn_access import canonicalize_model_ref_for_grants
        from octop.infra.users.groups import RESOURCE_MODEL, GroupAccess

        ref = (canonicalize_model_ref_for_grants(self._repos, model_ref) or "").strip()
        if not ref or ref.lower() == "auto" or "/" not in ref:
            return
        if user_id <= 0:
            raise OctopError(
                ErrorCode.RESOURCE_NOT_ALLOWED,
                "resource is not visible to this user",
            )
        GroupAccess(self._repos).assert_allowed(
            user_id=user_id,
            is_admin=self._user_is_admin(user_id),
            resource_type=RESOURCE_MODEL,
            resource_key=ref,
            is_owner=False,
        )

    def _named_storage_kind(self, name: str) -> str | None:
        row = self._repos.storage_backend_repo.get_by_name(name)
        if row is None:
            return None
        kind = (row.kind or "").strip().lower()
        return kind or None

    def _assert_named_storage_backends(self, user_id: int, backend: Any) -> None:
        from octop.infra.backend.resolver import collect_named_storage_backend_refs
        from octop.infra.users.groups import RESOURCE_STORAGE_BACKEND, GroupAccess

        refs = collect_named_storage_backend_refs(backend)
        if not refs:
            return
        access = GroupAccess(self._repos)
        is_admin = self._user_is_admin(user_id)
        for name in refs:
            access.assert_allowed(
                user_id=user_id,
                is_admin=is_admin,
                resource_type=RESOURCE_STORAGE_BACKEND,
                resource_key=str(name),
                is_owner=False,
            )

    def _skill_package_shared_with(self, user_id: int, package: Any) -> bool:
        """Private packages stay with the owner. Groups cannot open them."""
        if self._user_is_admin(user_id):
            return True
        if str(user_id) == str(getattr(package, "created_by", "")):
            return True
        return bool(getattr(package, "shared", False))

    def _skill_package_visible(self, user_id: int, package: Any) -> bool:
        from octop.infra.users.groups import RESOURCE_SKILL_PACKAGE, GroupAccess

        if not self._skill_package_shared_with(user_id, package):
            return False
        return GroupAccess(self._repos).allows(
            user_id=user_id,
            is_admin=self._user_is_admin(user_id),
            resource_type=RESOURCE_SKILL_PACKAGE,
            resource_key=str(package.id),
            is_owner=str(user_id) == str(package.created_by),
        )

    def _assert_skill_packages_visible(self, user_id: int, package_ids: list[str]) -> None:
        from octop.infra.users.groups import RESOURCE_SKILL_PACKAGE, GroupAccess

        access = GroupAccess(self._repos)
        is_admin = self._user_is_admin(user_id)
        for package_id in package_ids:
            package = self._repos.skill_package_repo.get(package_id)
            if package is None:
                continue
            if not self._skill_package_shared_with(user_id, package):
                raise OctopError(ErrorCode.SKILL_PACKAGE_NOT_FOUND, "skill package not found")
            access.assert_allowed(
                user_id=user_id,
                is_admin=is_admin,
                resource_type=RESOURCE_SKILL_PACKAGE,
                resource_key=str(package.id),
                is_owner=str(user_id) == str(package.created_by),
            )

    def persist_knowledge_base_ids(self, agent_id: str, knowledge_base_ids: list[str]) -> None:
        """Persist composer knowledge-base defaults without reloading harness."""
        row = self._repos.agent_repo.get(agent_id)
        if row is None:
            raise OctopError(ErrorCode.AGENT_NOT_FOUND, f"agent {agent_id!r} not found")
        normalized = (
            self.validate_knowledge_base_ids(row.user_id, knowledge_base_ids)
            if row.user_id is not None
            else skill_package_ids_list({"skill_package_ids": knowledge_base_ids})
        )
        self._repos.agent_repo.update_config(
            agent_id,
            knowledge_base_ids=dump_id_list(normalized),
        )

    def persist_mcp_servers(self, agent_id: str, mcp_servers: list[str]) -> None:
        """Persist composer connector defaults without reloading harness."""
        from octop.infra.agents.teams import is_team_agent

        row = self._repos.agent_repo.get(agent_id)
        if row is None:
            raise OctopError(ErrorCode.AGENT_NOT_FOUND, f"agent {agent_id!r} not found")
        if is_team_agent(row):
            self._repos.agent_repo.update_config(agent_id, mcp_servers=dump_id_list([]))
            return
        normalized = (
            self.validate_mcp_servers(row.user_id, mcp_servers)
            if row.user_id is not None
            else skill_package_ids_list({"skill_package_ids": mcp_servers})
        )
        self._repos.agent_repo.update_config(
            agent_id,
            mcp_servers=dump_id_list(normalized),
        )

    def validate_knowledge_base_ids(self, user_id: int, knowledge_base_ids: list[str]) -> list[str]:
        """Normalize ids and ensure each knowledge base is visible to *user_id*."""
        normalized = skill_package_ids_list({"skill_package_ids": knowledge_base_ids})
        if not normalized:
            return []
        visible = {base.id for base in self._repos.knowledge_repo.list_visible(user_id)}
        unknown = [kb_id for kb_id in normalized if kb_id not in visible]
        if unknown:
            raise OctopError(
                ErrorCode.KNOWLEDGE_NOT_FOUND,
                f"knowledge base(s) not found: {', '.join(unknown)}",
            )
        return normalized

    def validate_mcp_servers(self, user_id: int, mcp_servers: list[str]) -> list[str]:
        """Normalize MCP server names and ensure they are available to *user_id*."""
        normalized = skill_package_ids_list({"skill_package_ids": mcp_servers})
        if not normalized:
            return []
        try:
            return list(self._connector_svc.validate_mcp_servers_for_user(user_id, normalized))
        except ValueError as exc:
            raise OctopError(ErrorCode.CONNECTOR_NOT_BOUND, str(exc)) from exc

    def assert_backend_supports_skill_packages(
        self,
        backend_spec: Any | None,
        *,
        workspace_dir: Path | None = None,
    ) -> None:
        """Raise when *backend_spec* cannot mount host skill-package paths."""
        resolved_workspace = workspace_dir or self._paths.agent_workspace("_probe")
        if backend_spec is None:
            resolved = default_agent_backend_spec(resolved_workspace)
        else:
            resolved = resolve_agent_backend_spec(
                backend_spec,
                repo=self._repos.storage_backend_repo,
            )
        if self._backend_supports_host_skill_packages(
            resolved,
            workspace_dir=resolved_workspace,
        ):
            return
        raise OctopError(
            ErrorCode.SKILL_PACKAGE_BACKEND_UNSUPPORTED,
            "skill packages currently support only local_shell/filesystem backends "
            "with host root '/' or the agent workspace root",
        )

    async def refresh_agents_for_package(self, package_id: str) -> None:
        """Hot-sync running agents that mount a changed package."""
        for row in self._repos.agent_repo.list_all(include_disabled=False):
            if package_id not in skill_package_ids_list(self.get_config(row.agent_id)):
                continue
            self.sync_skill_package_dirs(row.agent_id)

    async def strip_skill_package_id(self, package_id: str) -> None:
        """Remove a deleted package id from every agent and hot-sync running agents."""
        for row in self._repos.agent_repo.list_all():
            cfg = self.get_config(row.agent_id)
            package_ids = skill_package_ids_list(cfg)
            if package_id not in package_ids:
                continue
            remaining = [item for item in package_ids if item != package_id]
            self._repos.agent_repo.update_config(
                row.agent_id,
                skill_package_ids=dump_id_list(remaining),
                config_json=dumps_config(cfg),
            )
            self.sync_skill_package_dirs(row.agent_id)

    def resolve_context_max_tokens(self, agent_id: str, *, fallback: int = 128_000) -> int:
        """Return the configured context cap for *agent_id* (``max_input_length``)."""
        return config_context_max_tokens(self.get_config(agent_id), fallback=fallback)

    async def list_skill_summaries(
        self,
        agent_id: str,
        *,
        locale: Locale | None = None,
    ) -> list[dict[str, Any]]:
        """Installed skills for *agent_id* (harness catalog + package ``kind`` labels).

        Harness lists builtin / workspace / ``skills_dir`` entries (all non-builtin as
        ``kind="workspace"``). Octop relabels mounted skill-package slugs to
        ``kind="package"`` unless the agent workspace has its own copy.
        """
        from octop.infra.utils.frontmatter import parse_frontmatter

        await self.ensure_expert_runtime(agent_id)
        agent = self.get_agent(agent_id)
        cfg = self.get_config(agent_id)
        workspace_dir = self.resolve_workspace_dir(agent_id)
        repaired = repair_workspace_skill_manifests(workspace_dir)
        if repaired:
            logger.warning(
                "repaired invalid UTF-8 skill manifests for agent %s: %s",
                agent_id,
                ", ".join(repaired),
            )

        try:
            harness_rows = list(await agent.list_skill_summaries())
        except (OSError, PermissionError, UnicodeDecodeError, UnicodeError) as exc:
            logger.warning(
                "harness list_skill_summaries failed for agent %s; using workspace fallback: %s",
                agent_id,
                exc,
            )
            harness_rows = list_workspace_skill_summaries(
                workspace_dir,
                skills_disabled=skills_disabled_set(cfg),
            )
        except ExceptionGroup as exc:
            # Starlette/anyio may wrap a single UnicodeDecodeError in a group.
            if not any(
                isinstance(inner, OSError | PermissionError | UnicodeDecodeError | UnicodeError)
                for inner in exc.exceptions
            ):
                raise
            logger.warning(
                "harness list_skill_summaries failed for agent %s; using workspace fallback: %s",
                agent_id,
                exc,
            )
            harness_rows = list_workspace_skill_summaries(
                workspace_dir,
                skills_disabled=skills_disabled_set(cfg),
            )
        # Surface unrepairable manifests that harness silently skipped.
        present = {
            str(row.get("slug") or "").strip()
            for row in harness_rows
            if str(row.get("slug") or "").strip()
        }
        for row in list_workspace_skill_summaries(
            workspace_dir,
            skills_disabled=skills_disabled_set(cfg),
            include_corrupt=True,
        ):
            if not row.get("corrupt"):
                continue
            slug = str(row.get("slug") or "").strip()
            if not slug or slug in present:
                continue
            harness_rows.append(row)
            logger.warning(
                "agent %s skill %s skipped: %s",
                agent_id,
                slug,
                row.get("error") or "corrupt",
            )
        from octop_harness.skills import catalog as harness_skill_catalog  # noqa: PLC0415

        if getattr(harness_skill_catalog, "SKILL_PRESENTATION_METADATA_VERSION", 0) < 1:
            workspace = getattr(agent, "workspace", None)
            aread = getattr(workspace, "aread_text", None)
            if callable(aread):
                for index, row in enumerate(harness_rows):
                    if row.get("label") or row.get("display_name"):
                        continue
                    slug = str(row.get("slug") or "").strip()
                    if not slug:
                        continue
                    root = "_builtin_skills" if row.get("kind") == "builtin" else "skills"
                    manifest = await aread(f"{root}/{slug}/SKILL.md")
                    if manifest is None:
                        continue
                    meta, _body = parse_frontmatter(manifest)
                    harness_rows[index] = apply_skill_presentation(row, meta)
        package_ids = skill_package_ids_list(cfg)
        if not package_ids:
            if locale is not None:
                return [localize_skill_summary(row, locale) for row in harness_rows]
            return harness_rows

        disabled = skills_disabled_set(cfg)
        store = self._skill_package_store()
        package_by_slug: dict[str, dict[str, Any]] = {}
        agent_row = self._repos.agent_repo.get(agent_id)
        owner_id = agent_row.user_id if agent_row is not None else None
        for package_id in package_ids:
            package = self._repos.skill_package_repo.get(package_id)
            if package is None:
                continue
            if owner_id is not None and not self._skill_package_visible(owner_id, package):
                continue
            for summary in store.list_skill_summaries(package_id):
                slug = str(summary.get("slug") or "").strip()
                if not slug:
                    continue
                name = str(summary.get("name") or slug)
                package_by_slug[slug] = {
                    **summary,
                    "kind": "package",
                    "package_id": package_id,
                    "enabled": slug not in disabled and name not in disabled,
                }

        merged: dict[str, dict[str, Any]] = {}
        for row in harness_rows:
            slug = str(row.get("slug") or "").strip()
            if slug:
                merged[slug] = dict(row)

        workspace = getattr(agent, "workspace", None)
        for slug, package_row in package_by_slug.items():
            has_workspace = False
            if workspace is not None:
                aread = getattr(workspace, "aread_text", None)
                if callable(aread):
                    manifest = await aread(f"skills/{slug}/SKILL.md")
                    if manifest is not None:
                        meta, _body = parse_frontmatter(manifest)
                        has_workspace = not bool(meta.get("removed"))
            if has_workspace:
                if slug in merged:
                    merged[slug]["kind"] = "workspace"
                continue
            merged[slug] = package_row

        kind_order = {"builtin": 0, "package": 1, "workspace": 2}
        rows = sorted(
            merged.values(),
            key=lambda row: (
                kind_order.get(str(row.get("kind")), 99),
                str(row.get("slug", "")),
            ),
        )
        if locale is not None:
            return [localize_skill_summary(row, locale) for row in rows]
        return rows

    async def list_subagent_summaries(self, agent_id: str) -> list[dict[str, Any]]:
        """Installed subagents for *agent_id* (delegates to octop-harness catalog)."""
        await self.ensure_expert_runtime(agent_id)
        agent = self.get_agent(agent_id)
        rows = [dict(row) for row in await agent.list_subagent_summaries()]
        await _fill_missing_subagent_colors(agent, rows)
        return rows

    def sync_skills_disabled(self, agent_id: str, disabled: set[str]) -> None:
        """Push ``skills_disabled`` to the running harness agent (hot update).

        No-op when the agent is not loaded — persisted config still applies on
        the next start via ``_build_harness_config``.
        """
        try:
            agent = self.get_agent(agent_id)
        except OctopError:
            return
        agent.set_skills_disabled(disabled)

    def sync_tools_disabled(self, agent_id: str, disabled: set[str]) -> None:
        """Push ``tools_disabled`` to the running harness agent (hot update).

        No-op when the agent is not loaded — persisted config still applies on
        the next start via ``_build_harness_config``.
        """
        try:
            agent = self.get_agent(agent_id)
        except OctopError:
            return
        setter = getattr(agent, "set_tools_disabled", None)
        if callable(setter):
            setter(disabled)

    def strip_team_host_runtime_tools(self, agent_id: str) -> None:
        """Drop leftover MCP / connector tools on a running team host."""
        from octop.infra.agents.teams import is_team_agent

        if not is_team_agent(self.get_row(agent_id)):
            return
        try:
            agent = self.get_agent(agent_id)
        except OctopError:
            return
        configs = getattr(agent.config, "mcp_server_configs", None)
        mcp_tools = getattr(agent, "_mcp_tools", None)
        if configs:
            agent.config.mcp_server_configs = {}
        if mcp_tools:
            replace = getattr(agent, "replace_mcp_tools", None)
            if callable(replace):
                replace([])
        self.sync_effective_tools_disabled(agent_id)

    def sync_effective_tools_disabled(self, agent_id: str) -> None:
        """Hot-sync builtin + plugin denylist derived from current agent config."""
        from octop_harness.plugins import PluginRegistry

        from octop.infra.agents.settings.tool_catalog import effective_tools_disabled
        from octop.infra.agents.teams import host_tools_disabled, is_team_agent

        cfg = self.get_config(agent_id)
        global_plugins = (
            self._plugin_manager.global_enabled_map() if self._plugin_manager is not None else {}
        )
        registered = [(reg.plugin_id, reg.name) for reg in PluginRegistry().all_tools()]
        disabled = effective_tools_disabled(
            cfg,
            registered_plugin_tools=registered,
            global_plugins=global_plugins,
        )
        if is_team_agent(self.get_row(agent_id)):
            disabled = set(host_tools_disabled(disabled))
        self.sync_tools_disabled(agent_id, disabled)

    # ------------------------------------------------------------------
    # Internal — validation
    # ------------------------------------------------------------------

    def _assert_agent_name_available(
        self,
        user_id: int | None,
        name: str,
        *,
        exclude_agent_id: str | None = None,
    ) -> None:
        if user_id is None:
            return
        for row in self._repos.agent_repo.list_by_user(user_id):
            if row.name == name and row.agent_id != exclude_agent_id:
                raise OctopError(
                    ErrorCode.AGENT_NAME_TAKEN,
                    f"agent name {name!r} already in use",
                )

    # ------------------------------------------------------------------
    # Internal — agent startup & workspace seeding
    # ------------------------------------------------------------------

    async def _complete_create_bootstrap(self, row: AgentRow) -> None:
        """Start harness runtime after create (expert files are already seeded on disk)."""
        try:
            fresh = self._repos.agent_repo.get(row.agent_id)
            if fresh is None:
                return
            agent = await self._start_agent(fresh, init_workspace=True)
            if agent is not None and fresh.template_name:
                reload = getattr(agent, "reload_subagents", None)
                if callable(reload):
                    await asyncio.to_thread(reload)
        except Exception:
            logger.exception("Deferred bootstrap failed for agent %s", row.agent_id)

    async def _start_agent(
        self, row: AgentRow, *, init_workspace: bool = True
    ) -> HarnessAgent | None:
        assert self._harness_manager is not None, "_start_agent called before boot()"
        if self._harness_manager.shared_factory is None:
            self._repos.agent_repo.set_state(row.agent_id, "failed", error=NO_MODELS_CONFIGURED)
            return None
        async with self._lifecycle_lock_for(row.agent_id):
            existing = self._octop_harness_or_none(row.agent_id)
            if existing is not None:
                # Idempotent: a concurrent reload/boot may have already registered.
                self._repos.agent_repo.set_state(row.agent_id, "running", error=None)
                logger.info(
                    "Agent %s (%s) already in harness registry — skip create",
                    row.agent_id,
                    row.name,
                )
                return existing
            self._bootstrap_known.pop(row.agent_id, None)
            try:
                from octop.infra.agents.teams import is_team_agent  # noqa: PLC0415

                started = time.monotonic()
                async with self._ahold_sandbox_bind(row):
                    _log_desktop_start_stage(started, "config_begin")
                    cfg, metadata, tags, user_display = await asyncio.to_thread(
                        self._agent_runtime_bundle, row
                    )
                    cfg = replace(cfg, backend=self._inject_persisted_sandbox_ids(cfg.backend, row))
                    _log_desktop_start_stage(started, "config_ready")
                    # Team hosts already have AGENTS/SOUL/MEMORY from seed_team_template.
                    # Managed agents only keep AGENTS.md; the ACP runner owns skills
                    # and subagents under its own project directory.
                    seed_workspace = (
                        init_workspace
                        and not is_team_agent(row)
                        and getattr(row, "kind", None) != "managed"
                    )
                    _log_desktop_start_stage(started, "harness_create_begin")
                    entry = await self._harness_manager.acreate_agent(
                        cfg,
                        agent_id=row.agent_id,
                        metadata=metadata,
                        tags=tags,
                        init_workspace=seed_workspace,
                    )
                    _log_desktop_start_stage(started, "harness_create_resumed")
                    self._persist_sandbox_id(row, entry.agent.backend)
                    await self._post_start_agent(row, entry.agent, cfg, user_display=user_display)
                    _log_desktop_start_stage(started, "post_start_done")
                    self._repos.agent_repo.set_state(row.agent_id, "running", error=None)
                    logger.info("Agent %s (%s) started", row.agent_id, row.name)
                    return entry.agent
            except Exception as exc:
                recovered = self._octop_harness_or_none(row.agent_id)
                if recovered is not None and self._is_already_registered_error(exc):
                    self._persist_sandbox_id(row, recovered.backend)
                    self._repos.agent_repo.set_state(row.agent_id, "running", error=None)
                    logger.warning(
                        "Agent %s create raced with another loader; using existing registry entry",
                        row.agent_id,
                    )
                    return recovered
                logger.exception("Failed to start agent %s", row.agent_id)
                self._repos.agent_repo.set_state(
                    row.agent_id,
                    "failed",
                    error=format_agent_start_error(exc),
                )
                return None

    async def _post_start_agent(
        self,
        row: AgentRow,
        agent: HarnessAgent,
        cfg: HarnessAgentConfig,
        *,
        user_display: str = "User",
    ) -> None:
        from octop.infra.agents.teams import is_team_agent  # noqa: PLC0415

        team_host = is_team_agent(row)
        uid = self._connector_uid_for(row)
        if uid is not None and not team_host:
            inject_missing_gateway_tools(
                agent,
                svc=self._connector_svc,
                connector_repo=self._repos.connector_repo,
                user_id=uid,
                agent_id=row.agent_id,
                mcp_server_configs=cfg.mcp_server_configs,
            )
        if not team_host:
            _sanitize_bound_mcp_tools(agent)
        if team_host:
            self.strip_team_host_runtime_tools(row.agent_id)
        tool_set: frozenset[str] = getattr(agent, "_mcp_tool_name_set", frozenset())
        logger.info(
            "Agent %s started with mcp_servers=%s mcp_tool_count=%d tools_sample=%s",
            row.agent_id,
            sorted(agent.config.mcp_server_configs.keys()),
            len(tool_set),
            sorted(tool_set)[:8],
        )
        if not team_host and getattr(row, "kind", None) != "managed":
            ws = agent.workspace
            try:
                from octop.infra.agents.builtin_skills import (  # noqa: PLC0415
                    sync_octop_builtin_skills,
                )

                synced_skills = await sync_octop_builtin_skills(ws)
                logger.info(
                    "Agent %s: synced Octop built-in skills=%s",
                    row.agent_id,
                    synced_skills,
                )
            except Exception:
                logger.warning(
                    "Agent %s: failed to sync Octop built-in skills",
                    row.agent_id,
                    exc_info=True,
                )
            if getattr(row, "template_name", None) == "general-assistant":
                try:
                    from octop.infra.agents.experts.supplements import (  # noqa: PLC0415
                        install_supplements,
                    )

                    await install_supplements(ws)
                except Exception:
                    logger.warning(
                        "Agent %s: failed to sync supplement skills",
                        row.agent_id,
                        exc_info=True,
                    )
            if self._plugin_manager is not None:
                agent_plugins = self.get_config(row.agent_id).get("plugins")
                await asyncio.to_thread(
                    self._plugin_manager.sync_skills_to_workspace,
                    ws,
                    agent_plugins=agent_plugins,
                )

        # Patch config when bootstrap finishes, but defer graph recompile until
        # the in-flight turn has fully drained (sync _init_graph mid-stream segfaults).
        if not team_host and not agent.is_bootstrapped():
            agent_id = row.agent_id

            def _on_bootstrap_complete() -> None:
                self._bootstrap_known[agent_id] = True
                self._mark_bootstrap_graph_refresh_pending(agent_id, agent)

            agent.on_bootstrap_complete = _on_bootstrap_complete
        await self._notify_agent_started(row.agent_id)

    async def _notify_agent_started(self, agent_id: str) -> None:
        callback = self._on_agent_started
        if callback is None:
            return
        try:
            await callback(agent_id)
        except Exception:
            logger.exception("agent started callback failed agent=%s", agent_id)

    def _mark_bootstrap_graph_refresh_pending(self, agent_id: str, agent: HarnessAgent) -> None:
        """Record DB-backed config updates; graph rebuild runs on the next turn."""
        row = self._repos.agent_repo.get(agent_id)
        if row is None:
            return
        agent._config.system_prompt = row.system_prompt
        if agent._config.memory == ():
            agent._config.memory = None
        self._bootstrap_graph_refresh_pending.add(agent_id)
        logger.info(
            "Bootstrap complete for agent %s — graph refresh deferred to next turn",
            agent_id,
        )

    def _apply_pending_bootstrap_graph_refresh(self, agent_id: str) -> None:
        """Recompile harness graph after bootstrap once no stream is in progress."""
        if agent_id not in self._bootstrap_graph_refresh_pending:
            return
        if self._harness_manager is None:
            return
        try:
            entry = self._harness_manager.get_agent(agent_id)
        except KeyError:
            return
        self._bootstrap_graph_refresh_pending.discard(agent_id)
        try:
            entry.agent._init_graph()
            logger.info("Bootstrap graph refresh applied for agent %s", agent_id)
        except Exception:
            logger.exception("Bootstrap graph refresh failed for agent %s", agent_id)
            self._bootstrap_graph_refresh_pending.add(agent_id)

    def _agent_config_dict(self, row: AgentRow) -> dict[str, Any]:
        cfg = parse_config_json(row.config_json)
        return overlay_skill_package_ids(cfg, row)

    def _assert_backend_types_allowed_for_row(
        self,
        row: AgentRow,
        backend_spec: Any,
    ) -> None:
        if row.user_id is None:
            return
        from octop.infra.users.resource_policy import raise_if_backend_types_disallowed

        raise_if_backend_types_disallowed(
            self._repos.user_policy_repo,
            row.user_id,
            backend_spec,
            named_kind=self._named_storage_kind,
        )

    def _backend_spec_for_row(
        self,
        row: AgentRow,
        *,
        cfg: dict[str, Any] | None = None,
        workspace_dir: Path | None = None,
    ) -> Any:
        if cfg is None:
            cfg = self._agent_config_dict(row)
        backend_spec = cfg.get("backend")
        if workspace_dir is None:
            workspace_dir = self.resolve_workspace_dir(row.agent_id)
        if row.user_id is not None:
            from octop.infra.users.resource_policy import (
                POLICY_WORKSPACE_ROOT_DIR,
                clamp_backend_to_workspace_root,
                effective_workspace_root_dir,
                persisted_workspace_within_root,
            )

            allowed = effective_workspace_root_dir(
                self._repos.user_policy_repo.get(row.user_id, POLICY_WORKSPACE_ROOT_DIR)
            )
            # Only rewrite a root the files already live under. Creating an
            # expert persists the snapped backend before the workspace exists;
            # startup must not jail a host workspace that was seeded earlier.
            if allowed and persisted_workspace_within_root(cfg, allowed):
                try:
                    backend_spec = clamp_backend_to_workspace_root(backend_spec, allowed)
                except ValueError as exc:
                    raise OctopError(ErrorCode.WORKSPACE_ROOT_RESTRICTED, str(exc)) from exc
        if backend_spec is None:
            return default_agent_backend_spec(workspace_dir)
        resolved = resolve_agent_backend_spec(
            backend_spec,
            repo=self._repos.storage_backend_repo,
        )
        # Windows: the dashboard defaults local backends to root_dir "/", which
        # resolves to a drive other than the workspace and breaks path checks.
        resolved = windows_neutralize_host_root(resolved, workspace_dir=workspace_dir)
        return omit_docker_volumes(resolved)

    def _authorized_backend_spec_for_row(
        self,
        row: AgentRow,
        *,
        cfg: dict[str, Any] | None = None,
        workspace_dir: Path | None = None,
    ) -> Any:
        effective_cfg = self._agent_config_dict(row) if cfg is None else cfg
        self._assert_backend_types_allowed_for_row(row, effective_cfg.get("backend"))
        return self._backend_spec_for_row(row, cfg=effective_cfg, workspace_dir=workspace_dir)

    def resolved_backend_spec(self, agent_id: str) -> Any:
        """Backend spec for *agent_id* with Octop docker enrichments applied."""
        row = self._repos.agent_repo.get(agent_id)
        if row is None:
            return None
        spec = self._authorized_backend_spec_for_row(row)
        return self._prepare_opensandbox_backend(
            self._prepare_e2b_compat_backend(
                self._prepare_cube_backend(self._prepare_docker_backend(spec, row), row),
                row,
            ),
            row,
        )

    def _owner_username(self, row: AgentRow) -> str | None:
        if row.user_id is None:
            return None
        owner = self._repos.user_repo.get(row.user_id)
        if owner is None:
            return None
        return owner.username or None

    @staticmethod
    def _spec_is_opensandbox(spec: Any) -> bool:
        return isinstance(spec, dict) and str(spec.get("type") or "").lower() == "opensandbox"

    @staticmethod
    def _spec_is_cubesandbox(spec: Any) -> bool:
        return spec == "cubesandbox" or (
            isinstance(spec, dict) and spec.get("type") == "cubesandbox"
        )

    @staticmethod
    def _spec_is_e2b_compat(spec: Any) -> bool:
        if spec == "e2b_compat":
            return True
        if not isinstance(spec, dict):
            return False
        if str(spec.get("type") or "").lower() == "e2b_compat":
            return True
        if spec.get("type") == "composite":
            routes = spec.get("routes")
            children = routes.values() if isinstance(routes, dict) else ()
            return any(
                AgentManager._spec_is_e2b_compat(child)
                for child in (spec.get("default"), *children)
            )
        return False

    def _spec_is_ephemeral_remote(self, spec: Any) -> bool:
        """OpenSandbox or ephemeral E2B: files are not on the host until a harness exists."""
        return spec_has_ephemeral_sandbox(spec)

    def _prepare_e2b_compat_backend(
        self, backend: Any, row: AgentRow, *, inject_sandbox_id: bool = True
    ) -> Any:
        """Strip untrusted connection fields and bind persistent e2b_compat ownership."""
        if isinstance(backend, dict) and backend.get("type") == "composite":
            return {
                **backend,
                "default": self._prepare_e2b_compat_backend(
                    backend.get("default"), row, inject_sandbox_id=inject_sandbox_id
                ),
                "routes": {
                    prefix: self._prepare_e2b_compat_backend(
                        route, row, inject_sandbox_id=inject_sandbox_id
                    )
                    for prefix, route in (backend.get("routes") or {}).items()
                },
            }
        if not self._spec_is_e2b_compat(backend):
            return backend
        spec = backend if isinstance(backend, dict) else {"type": "e2b_compat"}
        allowed = {
            "template",
            "timeout",
            "command_timeout",
            "auto_pause",
            "octop_backend",
        }
        lifecycle = e2b_compat_spec_lifecycle(spec)
        prepared: dict[str, Any] = {
            "type": "e2b_compat",
            "lifecycle": lifecycle,
            **{key: value for key, value in spec.items() if key in allowed},
        }
        if lifecycle != "persistent":
            return self._overlay_named_e2b_connection(prepared, row)
        if row.user_id is None:
            raise ValueError("Persistent e2b_compat sandbox requires an agent with an owner")
        scope = e2b_compat_spec_scope(spec)
        prepared.update(
            {
                "octop_scope": scope,
                "octop_user": str(row.user_id),
                "octop_agent": row.agent_id,
            }
        )
        prepared = self._overlay_named_e2b_connection(prepared, row)
        if inject_sandbox_id:
            return self._inject_persisted_sandbox_ids(prepared, row)
        return prepared

    def _overlay_named_e2b_connection(self, prepared: Any, row: AgentRow) -> Any:
        original = self._agent_config_dict(row).get("backend")
        repo = getattr(self._repos, "storage_backend_repo", None)
        if repo is None or not isinstance(original, dict) or original.get("type") != "named":
            return prepared
        name = str(original.get("name") or "").strip()
        stored = repo.get_by_name(name) if name else None
        if stored is None or (stored.kind or "").lower() != "e2b_compat":
            return prepared
        from octop.infra.backend.adapter import row_to_backend_spec

        named = row_to_backend_spec(stored) or {}
        merged = dict(prepared)
        for key in ("api_url", "api_key", "domain"):
            value = named.get(key)
            if value:
                merged[key] = value
        return merged

    def _prepare_opensandbox_backend(
        self, backend: Any, row: AgentRow, *, inject_sandbox_id: bool = True
    ) -> Any:
        if isinstance(backend, dict) and backend.get("type") == "composite":
            return {
                **backend,
                "default": self._prepare_opensandbox_backend(
                    backend.get("default"), row, inject_sandbox_id=inject_sandbox_id
                ),
                "routes": {
                    prefix: self._prepare_opensandbox_backend(
                        route, row, inject_sandbox_id=inject_sandbox_id
                    )
                    for prefix, route in (backend.get("routes") or {}).items()
                },
            }
        if not self._spec_is_opensandbox(backend):
            return backend
        spec = dict(backend) if isinstance(backend, dict) else {"type": "opensandbox"}
        spec.pop("workspace_dir", None)
        from octop_harness.backends.opensandbox_sandbox import opensandbox_spec_lifecycle

        if opensandbox_spec_lifecycle(spec) != "persistent":
            return spec
        if row.user_id is None:
            raise ValueError("Persistent OpenSandbox requires an agent with an owner")
        from octop.infra.backend.sandbox_bind import sandbox_spec_scope

        scope = sandbox_spec_scope(spec)
        spec["octop_scope"] = scope
        spec["octop_user"] = str(row.user_id)
        spec["octop_agent"] = row.agent_id
        if inject_sandbox_id:
            return self._inject_persisted_sandbox_ids(spec, row)
        return spec

    @classmethod
    def _agent_persistent_opensandbox_spec(cls, backend: Any) -> dict[str, Any] | None:
        if not isinstance(backend, dict):
            return None
        if str(backend.get("type") or "").lower() == "opensandbox":
            from octop_harness.backends.opensandbox_sandbox import opensandbox_spec_lifecycle

            if opensandbox_spec_lifecycle(backend) == "persistent":
                return backend
            return None
        if backend.get("type") == "composite":
            routes = backend.get("routes")
            children = routes.values() if isinstance(routes, dict) else ()
            for spec in (backend.get("default"), *children):
                found = cls._agent_persistent_opensandbox_spec(spec)
                if found is not None:
                    return found
        return None

    @classmethod
    def _agent_persistent_e2b_compat_spec(cls, backend: Any) -> dict[str, Any] | None:
        """Find an agent-owned persistent e2b_compat sandbox, including inside composite."""
        if not isinstance(backend, dict):
            return None
        if (
            str(backend.get("type") or "").lower() == "e2b_compat"
            and e2b_compat_spec_lifecycle(backend) == "persistent"
            and e2b_compat_spec_scope(backend) == "agent"
        ):
            return backend
        if backend.get("type") == "composite":
            routes = backend.get("routes")
            children = routes.values() if isinstance(routes, dict) else ()
            for spec in (backend.get("default"), *children):
                found = cls._agent_persistent_e2b_compat_spec(spec)
                if found is not None:
                    return found
        return None

    def _sandbox_binding_repo(self) -> Any:
        return getattr(self._repos, "sandbox_binding_repo", None)

    def _sandbox_bind_key_for_row(self, row: AgentRow) -> str | None:
        if row.user_id is None:
            return None
        try:
            spec = self._prepare_e2b_compat_backend(
                self._prepare_cube_backend(
                    self._prepare_docker_backend(self._authorized_backend_spec_for_row(row), row),
                    row,
                    inject_sandbox_id=False,
                ),
                row,
                inject_sandbox_id=False,
            )
            spec = self._prepare_opensandbox_backend(spec, row, inject_sandbox_id=False)
        except (OctopError, ValueError):
            return None
        from octop.infra.backend.sandbox_bind import (
            iter_sandbox_specs,
            sandbox_bind_key_for_spec,
            sandbox_spec_persistent,
        )

        leaves = [leaf for leaf in iter_sandbox_specs(spec) if sandbox_spec_persistent(leaf)]
        if not leaves:
            return None
        return sandbox_bind_key_for_spec(leaves[0], user_id=row.user_id, agent_id=row.agent_id)

    def _inject_persisted_sandbox_ids(self, spec: Any, row: AgentRow) -> Any:
        repo = self._sandbox_binding_repo()
        bind_key = self._sandbox_bind_key_for_row(row)
        if repo is None or bind_key is None:
            return spec
        from octop.infra.backend.sandbox_bind import inject_sandbox_id

        return inject_sandbox_id(spec, repo.get_sandbox_id(bind_key))

    def _persist_sandbox_id(self, row: AgentRow, backend: Any) -> None:
        repo = self._sandbox_binding_repo()
        bind_key = self._sandbox_bind_key_for_row(row)
        if repo is None or bind_key is None:
            return
        from octop.infra.backend.sandbox_bind import sandbox_id_from_backend

        if bind_key.startswith("docker:"):
            return
        sandbox_id = sandbox_id_from_backend(backend)
        if sandbox_id:
            repo.set_sandbox_id(bind_key, sandbox_id)

    def _clear_agent_sandbox_binding(self, row: AgentRow, spec: Any) -> None:
        repo = self._sandbox_binding_repo()
        bind_key = self._sandbox_bind_key_for_row(row)
        if repo is None or bind_key is None:
            return
        from octop.infra.backend.sandbox_bind import iter_sandbox_specs, sandbox_spec_scope

        leaves = iter_sandbox_specs(spec)
        if leaves and sandbox_spec_scope(leaves[0]) == "agent":
            repo.delete(bind_key)

    def _wait_sandbox_bind_claim(self, bind_key: str) -> Any:
        repo = self._sandbox_binding_repo()
        if repo is None:
            return None
        from octop.infra.backend.sandbox_bind import wait_sandbox_bind_claim

        return wait_sandbox_bind_claim(repo, bind_key)

    @contextmanager
    def _hold_sandbox_bind(self, row: AgentRow) -> Iterator[str | None]:
        bind_key = self._sandbox_bind_key_for_row(row)
        if bind_key is None or self._sandbox_binding_repo() is None:
            yield None
            return
        held = _SANDBOX_BIND_HELD.get()
        if bind_key in held:
            yield bind_key
            return
        token = _SANDBOX_BIND_HELD.set(held | {bind_key})
        claim = None
        stop_renew = threading.Event()
        renew_thread: threading.Thread | None = None
        try:
            claim = self._wait_sandbox_bind_claim(bind_key)
            if claim is not None:
                renew_thread = threading.Thread(
                    target=self._renew_sandbox_bind_sync,
                    args=(claim, stop_renew),
                    name=f"sandbox-bind-renew-{bind_key}",
                    daemon=True,
                )
                renew_thread.start()
            yield bind_key
        finally:
            stop_renew.set()
            if renew_thread is not None:
                renew_thread.join(timeout=1)
            if claim is not None:
                self._sandbox_binding_repo().release(claim)
            _SANDBOX_BIND_HELD.reset(token)

    @asynccontextmanager
    async def _ahold_sandbox_bind(self, row: AgentRow) -> AsyncIterator[str | None]:
        bind_key = await asyncio.to_thread(self._sandbox_bind_key_for_row, row)
        repo = self._sandbox_binding_repo()
        if bind_key is None or repo is None:
            yield None
            return
        held = _SANDBOX_BIND_HELD.get()
        if bind_key in held:
            yield bind_key
            return
        token = _SANDBOX_BIND_HELD.set(held | {bind_key})
        claim = None
        renew_task: asyncio.Task[None] | None = None
        try:
            claim = await asyncio.to_thread(self._wait_sandbox_bind_claim, bind_key)
            renew_task = asyncio.create_task(self._renew_sandbox_bind_loop(claim))
            yield bind_key
        finally:
            if renew_task is not None:
                renew_task.cancel()
                with suppress(asyncio.CancelledError):
                    await renew_task
            if claim is not None:
                await asyncio.to_thread(repo.release, claim)
            _SANDBOX_BIND_HELD.reset(token)

    async def _renew_sandbox_bind_loop(self, claim: Any) -> None:
        from octop.infra.db.lease import RENEW_SECONDS

        repo = self._sandbox_binding_repo()
        if repo is None or claim is None:
            return
        while True:
            await asyncio.sleep(RENEW_SECONDS)
            alive = await asyncio.to_thread(repo.renew, claim)
            if not alive:
                return

    def _renew_sandbox_bind_sync(self, claim: Any, stop: threading.Event) -> None:
        from octop.infra.db.lease import RENEW_SECONDS

        repo = self._sandbox_binding_repo()
        if repo is None or claim is None:
            return
        while not stop.wait(RENEW_SECONDS):
            if not repo.renew(claim):
                return

    def _prepare_cube_backend(
        self,
        backend: Any,
        row: AgentRow,
        *,
        include_workspace_backup: bool = True,
        inject_named_connection: bool = True,
        inject_sandbox_id: bool = True,
    ) -> Any:
        """Bind CubeSandbox ownership to the persisted agent and trusted host settings."""
        if isinstance(backend, dict) and backend.get("type") == "composite":
            prepared = {
                **backend,
                "default": self._prepare_cube_backend(
                    backend.get("default"),
                    row,
                    include_workspace_backup=include_workspace_backup,
                    inject_named_connection=False,
                    inject_sandbox_id=False,
                ),
                "routes": {
                    prefix: self._prepare_cube_backend(
                        route,
                        row,
                        include_workspace_backup=include_workspace_backup,
                        inject_named_connection=False,
                        inject_sandbox_id=False,
                    )
                    for prefix, route in (backend.get("routes") or {}).items()
                },
            }
            if inject_named_connection:
                prepared = apply_cube_ssl_cert(self._inject_named_cube_connection(prepared, row))
                if inject_sandbox_id:
                    return self._inject_persisted_sandbox_ids(prepared, row)
                return prepared
            return prepared
        if not self._spec_is_cubesandbox(backend):
            return backend
        if row.user_id is None:
            raise ValueError("CubeSandbox requires an agent with an owner")
        spec = backend if isinstance(backend, dict) else {}
        allowed = {"template", "timeout", "command_timeout"}
        scope = cube_spec_scope(spec)
        prepared = {
            "type": "cubesandbox",
            **{key: value for key, value in spec.items() if key in allowed},
            "octop_scope": scope,
            "octop_user": str(row.user_id),
            "octop_agent": row.agent_id,
        }
        # Runtime startup resolves the backup spec. Deletion only reuses an
        # existing sandbox, so it must not pass the raw restore configuration.
        if include_workspace_backup:
            prepared.update(self._cube_workspace_backup())
        if inject_named_connection:
            prepared = apply_cube_ssl_cert(self._inject_named_cube_connection(prepared, row))
            if inject_sandbox_id:
                return self._inject_persisted_sandbox_ids(prepared, row)
            return prepared
        return prepared

    def _inject_named_cube_connection(self, prepared: Any, row: AgentRow) -> Any:
        """Restore connection fields from named Cube backends after untrusted keys are dropped."""
        original = self._agent_config_dict(row).get("backend")
        repo = getattr(self._repos, "storage_backend_repo", None)
        return overlay_named_cube_connection(prepared, original, repo)

    @staticmethod
    def _cube_workspace_backup() -> dict[str, Any]:
        """Host-level object-storage mirror for CubeSandbox workspaces.

        Read from the environment rather than agent config: an agent must not be
        able to point its own workspace backup at an arbitrary bucket. Absent
        config means no mirror, and a sandbox that is rebuilt starts empty.
        """
        raw = os.environ.get("OCTOP_CUBE_WORKSPACE_BACKUP", "").strip()
        if not raw:
            return {}
        try:
            spec = json.loads(raw)
        except json.JSONDecodeError as exc:
            raise ValueError("OCTOP_CUBE_WORKSPACE_BACKUP must be a JSON backend spec") from exc
        if not isinstance(spec, dict) or "type" not in spec:
            raise ValueError("OCTOP_CUBE_WORKSPACE_BACKUP must be a JSON object with a 'type' key")
        options: dict[str, Any] = {"workspace_backup": spec}
        path = os.environ.get("OCTOP_CUBE_WORKSPACE_BACKUP_PATH", "").strip()
        if path:
            options["workspace_backup_path"] = path
        prefix = os.environ.get("OCTOP_CUBE_WORKSPACE_BACKUP_PREFIX", "").strip()
        if prefix:
            options["workspace_backup_prefix"] = prefix
        return options

    @classmethod
    def _agent_docker_spec(cls, backend: Any) -> dict[str, Any] | None:
        """Find a Docker sandbox spec, including inside a composite backend."""
        if backend == "docker":
            return {"type": "docker"}
        if not isinstance(backend, dict):
            return None
        if str(backend.get("type") or "").lower() == "docker":
            return backend
        if backend.get("type") == "composite":
            routes = backend.get("routes")
            children = routes.values() if isinstance(routes, dict) else ()
            for spec in (backend.get("default"), *children):
                found = cls._agent_docker_spec(spec)
                if found is not None:
                    return found
        return None

    @classmethod
    def _agent_cube_spec(cls, backend: Any) -> dict[str, Any] | None:
        """Find an agent-owned sandbox, including inside a composite backend."""
        if backend == "cubesandbox":
            return {"type": "cubesandbox"}
        if not isinstance(backend, dict):
            return None
        if backend.get("type") == "cubesandbox" and cube_spec_scope(backend) == "agent":
            return backend
        if backend.get("type") == "composite":
            routes = backend.get("routes")
            children = routes.values() if isinstance(routes, dict) else ()
            for spec in (backend.get("default"), *children):
                cube = cls._agent_cube_spec(spec)
                if cube is not None:
                    return cube
        return None

    def _prepare_docker_backend(self, backend: Any, row: AgentRow, *, original: Any = None) -> Any:
        """Inject Octop docker defaults and trusted named-backend daemon settings."""
        if original is None:
            original = self._agent_config_dict(row).get("backend")
        if isinstance(backend, dict) and backend.get("type") == "composite":
            original_spec = original if isinstance(original, dict) else {}
            original_routes = original_spec.get("routes")
            routes_orig = original_routes if isinstance(original_routes, dict) else {}
            return {
                **backend,
                "default": self._prepare_docker_backend(
                    backend.get("default"), row, original=original_spec.get("default")
                ),
                "routes": {
                    prefix: self._prepare_docker_backend(
                        route, row, original=routes_orig.get(prefix)
                    )
                    for prefix, route in (backend.get("routes") or {}).items()
                },
            }
        if not isinstance(backend, dict) or backend.get("type") != "docker":
            return backend
        from octop.infra.backend.docker_spec import overlay_named_docker_connection
        from octop.infra.utils.env_file import env_file_path  # noqa: PLC0415

        trusted = overlay_named_docker_connection(
            backend,
            original,
            getattr(self._repos, "storage_backend_repo", None),
        )
        if not isinstance(trusted, dict):
            trusted = backend
        enriched = enrich_docker_backend_spec(
            trusted,
            agent_id=row.agent_id,
            username=self._owner_username(row),
        )
        return inject_docker_global_environment(enriched, env_file_path(self._paths.root))

    def _backend_workspace_for_row(
        self,
        row: AgentRow,
        *,
        cfg: dict[str, Any] | None = None,
        workspace_dir: Path | None = None,
        allow_ephemeral_remote: bool = False,
    ) -> Any:
        """Resolve :class:`BackendWorkspace` for *row* without a running harness agent."""
        from octop_harness.backends.workspace import BackendWorkspace  # noqa: PLC0415

        from octop.infra.agents.workspace.dir import system_files_path_from_config  # noqa: PLC0415
        from octop.infra.backend.opensandbox_deps import ensure_opensandbox_deps  # noqa: PLC0415
        from octop.infra.backend.resolve_backend import resolve_octop_backend  # noqa: PLC0415

        if cfg is None:
            cfg = self._agent_config_dict(row)
        if workspace_dir is None:
            workspace_dir = self.resolve_workspace_dir(row.agent_id)
        backend = self._prepare_docker_backend(
            self._authorized_backend_spec_for_row(row, cfg=cfg, workspace_dir=workspace_dir),
            row,
        )
        with self._hold_sandbox_bind(row):
            backend = self._prepare_cube_backend(backend, row)
            backend = self._prepare_e2b_compat_backend(backend, row)
            backend = self._prepare_opensandbox_backend(backend, row)
            if spec_has_ephemeral_sandbox(backend) and not allow_ephemeral_remote:
                # Stopped-agent / seed fallback: do not create a throwaway remote sandbox.
                backend = {
                    "type": "filesystem",
                    "root_dir": str(workspace_dir),
                    "virtual_mode": True,
                }
            elif self._spec_is_opensandbox(backend):
                ensure_opensandbox_deps(allow_install=True)
            from octop.infra.backend.compat import adapt_backend_protocol  # noqa: PLC0415

            resolved = adapt_backend_protocol(
                resolve_octop_backend(backend, workspace_dir=workspace_dir)
            )
            self._persist_sandbox_id(row, resolved)
        return BackendWorkspace(
            resolved,
            workspace_dir,
            system_files_path=system_files_path_from_config(cfg),
        )

    async def _seed_expert_template(self, row: AgentRow, template_name: str) -> None:
        """Copy bundled expert files into the agent workspace before harness start."""
        if self._expert_catalog is None:
            logger.warning(
                "Agent %s: template_name=%r set but no expert_catalog configured; skipping",
                row.agent_id,
                template_name,
            )
            return

        expert = self._expert_catalog.get(template_name)
        if expert is None:
            logger.warning(
                "Agent %s: expert %r not found in catalog; skipping template copy",
                row.agent_id,
                template_name,
            )
            return

        from octop.infra.agents.experts.catalog import (  # noqa: PLC0415
            MANIFEST_FILENAME,
            seed_expert_directory,
        )

        expert_dir = self._expert_catalog.expert_dir(template_name)
        if not expert.files and not (expert_dir / MANIFEST_FILENAME).is_file():
            return

        seed_backend = self._authorized_backend_spec_for_row(row)
        if spec_has_ephemeral_sandbox(seed_backend):
            if self._harness_manager is None:
                logger.info(
                    "Agent %s: skip expert template seed until runtime (ephemeral remote sandbox)",
                    row.agent_id,
                )
                return
            try:
                workspace = self._harness_manager.get_agent(row.agent_id).agent.workspace
            except KeyError:
                logger.info(
                    "Agent %s: skip expert template seed until runtime (ephemeral remote sandbox)",
                    row.agent_id,
                )
                return
        else:
            workspace = await asyncio.to_thread(self._backend_workspace_for_row, row)
        try:
            count = await seed_expert_directory(
                expert_dir=expert_dir,
                workspace=workspace,
                seed_paths=expert.files,
            )
        except Exception as exc:
            logger.warning(
                "Agent %s: expert template %r seed failed: %s",
                row.agent_id,
                template_name,
                exc,
            )
            return
        logger.info(
            "Agent %s: seeded expert template %r (%d files)",
            row.agent_id,
            template_name,
            count,
        )

    async def _push_host_seed_into_live(self, row: AgentRow, agent: HarnessAgent | None) -> None:
        """Copy create-time host files into a remote sandbox that was still cold.

        Published installs write the snapshot through the local stand-in.
        Runtime databases and session logs stay on the host.
        """
        if agent is None:
            return
        host = self.resolve_workspace_dir(row.agent_id)
        if not host.is_dir():
            return
        skip_names = {
            "checkpoints.sqlite",
            "checkpoints.sqlite-wal",
            "checkpoints.sqlite-shm",
            "memory.sqlite",
            "memory.sqlite-wal",
            "memory.sqlite-shm",
        }
        pairs: list[tuple[str, bytes]] = []
        for path in host.rglob("*"):
            if not path.is_file() or path.name in skip_names:
                continue
            rel = path.relative_to(host).as_posix()
            if rel.startswith("sessions/"):
                continue
            pairs.append((rel, path.read_bytes()))
        if not pairs:
            return
        await agent.workspace.aupload_many(pairs)

    # ------------------------------------------------------------------
    # Internal — background reload worker
    # ------------------------------------------------------------------

    async def _reload_agent(self, agent_id: str, *, connector_user_id: int | None = None) -> None:
        # A turn can save its own configuration. Waiting for it here would deadlock.
        if connector_user_id is not None:
            self._reload_dirty[agent_id] = connector_user_id
        if not self._try_acquire_maintenance(agent_id):
            self._reload_dirty.setdefault(agent_id, None)
            return
        uid = self._reload_dirty.pop(agent_id, None)
        try:
            if uid is not None:
                self._connector_user_override[agent_id] = uid
            await self._rebuild_idle_agent(agent_id)
        finally:
            if uid is not None:
                self._connector_user_override.pop(agent_id, None)
            self._release_maintenance(agent_id)

    async def _rebuild_idle_agent(self, agent_id: str) -> None:
        assert self._harness_manager is not None
        async with self._lifecycle_lock_for(agent_id):
            self._bootstrap_graph_refresh_pending.discard(agent_id)
            row = self._repos.agent_repo.get(agent_id)
            if (
                row is not None
                and self._octop_harness_or_none(agent_id) is None
                and (row.last_state == "running" or self._expert_runtime_pending(row))
            ):
                return
            if row is not None and self._expert_runtime_pending(row):
                return
            if not row or not row.enabled or row.last_state == "stopped":
                await asyncio.to_thread(self._quiesce_octop_memory, agent_id)
                await self._harness_manager.aremove_agent(agent_id)
                return
            if self._harness_manager.shared_factory is None:
                return
            self._invalidate_mcp_cache_for_agent(row)
            try:
                async with self._ahold_sandbox_bind(row):
                    cfg, metadata, tags, user_display = await asyncio.to_thread(
                        self._agent_runtime_bundle, row
                    )
                    entry = await self._harness_manager.arebuild_agent(
                        agent_id,
                        cfg,
                        metadata=metadata,
                        tags=tags,
                    )
                    self._persist_sandbox_id(row, entry.agent.backend)
                    await self._post_start_agent(row, entry.agent, cfg, user_display=user_display)
                    self._repos.agent_repo.set_state(agent_id, "running", error=None)
            except Exception as exc:
                recovered = self._octop_harness_or_none(agent_id)
                if recovered is not None and self._is_already_registered_error(exc):
                    self._repos.agent_repo.set_state(agent_id, "running", error=None)
                    logger.warning(
                        "Agent %s reload raced; keeping existing registry entry",
                        agent_id,
                    )
                    return
                logger.exception("Background reload failed for agent %s", agent_id)
                if isinstance(exc, OctopError) and exc.code is ErrorCode.BACKEND_TYPE_NOT_ALLOWED:
                    await asyncio.to_thread(self._quiesce_octop_memory, agent_id)
                    await self._harness_manager.aremove_agent(agent_id)
                self._repos.agent_repo.set_state(
                    agent_id,
                    "failed",
                    error=format_agent_start_error(exc),
                )

    def _schedule_reload(self, agent_id: str) -> None:
        """Queue one rebuild that reads the latest config when the agent is idle."""
        if agent_id not in self._reload_dirty:
            self._reload_dirty[agent_id] = None
            self._start_pending_reload(agent_id)

    def _start_pending_reload(self, agent_id: str) -> None:
        if agent_id in self._reload_dirty and not self._agent_busy(agent_id):
            asyncio.create_task(self._reload_worker(agent_id), name=f"reload-agent-{agent_id}")

    async def _reload_worker(self, agent_id: str) -> None:
        # A direct reload may have consumed the request, or a new turn may
        # have begun since scheduling. Recheck admission on the event loop.
        if agent_id in self._reload_dirty:
            try:
                await self._reload_agent(agent_id)
            except Exception:
                logger.exception("Background reload failed for agent %s", agent_id)

    # ------------------------------------------------------------------
    # Internal — harness config assembly & stream request prep
    # ------------------------------------------------------------------

    def _agent_runtime_bundle(
        self, row: AgentRow
    ) -> tuple[HarnessAgentConfig, dict[str, Any], list[str], str]:
        from octop.infra.utils.browser_media import (  # noqa: PLC0415
            agent_outbound_screenshots_dir,
            configure_browser_profiles_dir,
            configure_browser_screenshots_dir,
            octop_browser_profiles_dir,
        )

        configure_browser_screenshots_dir(
            agent_outbound_screenshots_dir(self.resolve_workspace_dir(row.agent_id)),
        )
        # Shared across agents — not under a single agent workspace.
        configure_browser_profiles_dir(octop_browser_profiles_dir(self._paths))
        user_display = "User"
        if row.user_id is not None:
            owner = self._repos.user_repo.get(row.user_id)
            if owner is not None:
                user_display = owner.display_name or owner.username or user_display
        cfg = self._build_harness_config(row)
        metadata: dict[str, Any] = {
            "user_id": row.user_id,
            "description": row.description,
            "display_name": row.name,
            "icon": row.icon,
            "template_name": row.template_name,
        }
        self._apply_peer_profile_metadata(metadata, row.agent_id, row.description)
        tags: list[str] = []
        if getattr(row, "kind", None) == "team":
            tags.append("team")
        if row.template_name:
            tags.append(row.template_name)
        return cfg, metadata, tags, user_display

    def _refresh_peer_entry(self, entry: AgentEntry) -> None:
        """Re-read description / guidance cards into a running registry entry."""
        row = self._repos.agent_repo.get(entry.agent_id)
        row_desc = row.description if row is not None else None
        if row is not None and str(row.name or "").strip():
            entry.metadata["display_name"] = row.name
        self._apply_peer_profile_metadata(entry.metadata, entry.agent_id, row_desc)

    def _apply_peer_profile_metadata(
        self,
        metadata: dict[str, Any],
        agent_id: str,
        row_description: str | None,
    ) -> None:
        extra = self._peer_manifest_metadata(agent_id, row_description)
        if row_description and str(row_description).strip():
            metadata["description"] = row_description
        elif extra.get("description"):
            metadata["description"] = extra["description"]
        if "quick_prompts" not in extra:
            return
        prompts = extra["quick_prompts"]
        if isinstance(prompts, list) and prompts:
            metadata["quick_prompts"] = prompts
        else:
            metadata.pop("quick_prompts", None)

    def _peer_manifest_metadata(
        self,
        agent_id: str,
        row_description: str | None,
    ) -> dict[str, Any]:
        """Guidance cards (and fallback description) from workspace ``manifest.json``."""
        extra: dict[str, Any] = {}
        try:
            host = self.resolve_workspace_dir(agent_id, persist_if_missing=False)
        except Exception:
            return extra
        from octop.infra.agents.workspace.dir import system_files_path_from_config  # noqa: PLC0415

        prefix = system_files_path_from_config(self.get_config(agent_id)) or ".octop"
        for rel in (
            Path(prefix) / "manifest.json",
            Path(".octop") / "manifest.json",
            Path("manifest.json"),
        ):
            path = host / rel
            if not path.is_file():
                continue
            try:
                data = json.loads(path.read_text(encoding="utf-8"))
            except (OSError, json.JSONDecodeError, TypeError, ValueError):
                break
            if not isinstance(data, dict):
                break
            prompts = data.get("quick_prompts")
            extra["quick_prompts"] = prompts if isinstance(prompts, list) else []
            if not (row_description or "").strip():
                desc = data.get("description")
                if isinstance(desc, str | dict) and desc:
                    extra["description"] = desc
            break
        return extra

    def _connector_uid_for(
        self,
        row: AgentRow,
        *,
        connector_user_id: int | None = None,
    ) -> int | None:
        override = self._connector_user_override.get(row.agent_id)
        if override is not None:
            return override
        if connector_user_id is not None:
            return connector_user_id
        return row.user_id

    def _prepare_stream_request(self, agent_id: str, request: dict[str, Any]) -> dict[str, Any]:
        from octop_harness.plugins import collect_plugin_tool_configs  # noqa: PLC0415

        req = dict(request)
        if req.get("agent_id") is None:
            req["agent_id"] = agent_id
        agent_cfg = self.get_config(agent_id)
        plugins_cfg = agent_cfg.get("plugins")
        tool_configs = collect_plugin_tool_configs(
            plugins_cfg if isinstance(plugins_cfg, dict) else None
        )
        if tool_configs:
            configurable = dict(req.get("configurable") or {})
            configurable["plugin_tool_configs"] = tool_configs
            req["configurable"] = configurable
        self._stamp_observability_identity(req)
        return apply_agent_runtime_to_stream_request(req, agent_cfg)

    def _stamp_observability_identity(self, req: dict[str, Any]) -> None:
        """Attach readable identity fields for observability trace metadata.

        octop-harness forwards every ``ChatRequest.metadata`` entry into the
        root run's metadata next to its own ``langfuse_user_id`` / ``source``
        keys, so each Langfuse trace gains a ``username`` (login name),
        ``user_display_name``, ``expert_name`` and ``channel`` (``wecom`` /
        ``feishu`` / ``dashboard`` ...) for cost dashboards and audit trails.

        Field semantics: ``username`` is the unique login name — safe to
        aggregate cost by. ``user_display_name`` is the human-readable label
        and may repeat across users, so it is display-only. The authoritative
        identifiers remain the harness-stamped ``langfuse_user_id`` (user) and
        ``agent_id`` (expert).

        Values already present in the caller-supplied metadata win over the
        derived ones, and a present field skips its DB lookup entirely: no
        users-table read happens when ``username`` is supplied, and no
        agents-table read happens when ``expert_name`` is supplied. The
        request's own config read (``get_config``) is left untouched so its
        callers/mocks keep working.
        """
        metadata = dict(req.get("metadata") or {})

        if "username" not in metadata:
            user_row = None
            raw_user = req.get("user")
            if not isinstance(raw_user, bool) and isinstance(raw_user, int | str):
                try:
                    user_id = int(raw_user)
                except ValueError:
                    user_id = 0
                if user_id > 0:
                    user_row = self._repos.user_repo.get(user_id)
            if user_row is not None:
                metadata.setdefault("username", user_row.username.strip())
                metadata.setdefault("user_display_name", (user_row.display_name or "").strip())
            else:
                metadata.setdefault("username", "")
                metadata.setdefault("user_display_name", "")

        if "expert_name" not in metadata:
            agent_key = str(req.get("agent_id") or "").strip()
            row = self.get_row(agent_key) if agent_key else None
            metadata["expert_name"] = (row.name or "").strip() if row is not None else ""

        if "channel" not in metadata:
            source = str(req.get("source") or "").strip()
            metadata["channel"] = source.split("/", 1)[0] if source else ""

        req["metadata"] = metadata

    def _stream_model_label(self, agent_id: str, request: dict[str, Any], thread_id: str) -> str:
        raw = request.get("model")
        if isinstance(raw, str) and raw.strip():
            return raw.strip()
        cfg = request.get("configurable")
        if isinstance(cfg, dict):
            nested = cfg.get("model")
            if isinstance(nested, str) and nested.strip():
                return nested.strip()
        if thread_id:
            with suppress(Exception):
                override = self.get_thread_model(agent_id, thread_id)
                if override:
                    return override
        with suppress(Exception):
            row = self.get_row(agent_id)
            if row is not None and (row.default_model or "").strip():
                return str(row.default_model).strip()
        return ""

    def _managed_harness_config(
        self,
        row: AgentRow,
        *,
        cfg: dict[str, Any],
        harness_workspace: Path,
        backend: Any,
    ) -> HarnessAgentConfig:
        """Harness config for an ACP-backed agent.

        Chat, workspace files, skills, and subagents still go through the
        same surfaces as an expert. Bootstrap and the model tool stack stay
        off: the connected runner executes the turn. Memory follows this
        expert's stored config and stays off unless that config enables it.
        """
        from octop.infra.agents.managed import (  # noqa: PLC0415
            managed_skill_dir,
            managed_subagent_dir,
        )
        from octop.infra.agents.workspace.dir import (  # noqa: PLC0415
            system_files_path_from_config,
        )

        acp_user_id = row.user_id
        if acp_user_id is None:
            acp_user_id = self._connector_user_override.get(row.agent_id)
        runners = self._acp_settings.load_runners(acp_user_id) if acp_user_id is not None else {}
        acp_config = runtime_acp_config(runners)
        runner = cfg.get("managed_runner")
        runner_id = runner.strip() if isinstance(runner, str) else ""
        memory_settings = _memory_extract_settings(
            cfg,
            is_ref_usable=self._providers.is_model_ref_usable,
            reasoning_for_ref=self._providers.get_model_reasoning_capability,
            global_defaults=self.get_global_memory_defaults(),
        )
        if memory_settings.get("memory_enabled") is not True:
            memory_settings = {
                key: False
                for key in (
                    "memory_enabled",
                    "memory_capture_enabled",
                    "memory_recall_inject_enabled",
                    "memory_extract_on_session_end",
                )
                if key in _HARNESS_AGENT_CONFIG_FIELDS
            }
        built = HarnessAgentConfig(
            name=self._runtime_memory_namespace(row.agent_id),
            workspace_dir=harness_workspace,
            system_files_path=system_files_path_from_config(cfg),
            language=resolve_user_locale(
                user_repo=self._repos.user_repo,
                user_id=row.user_id or 0,
            ),
            backend=backend,
            bootstrap_enabled=False,
            acp_runners=acp_config.runners,
            acp_delegate_enabled=False,
            default_timezone=self._config.default_timezone,
            **memory_settings,
        )
        if runner_id and "managed_runner" in _HARNESS_AGENT_CONFIG_FIELDS:
            built.managed_runner = runner_id
            from octop.infra.agents.managed import link_managed_skill_packages  # noqa: PLC0415

            package_dirs = self._resolve_skill_package_dirs(row.agent_id)
            link_managed_skill_packages(
                harness_workspace,
                runner_id,
                [Path(item) for item in package_dirs],
            )
            built.skills_dir = [managed_skill_dir(runner_id), *package_dirs]
            if "subagents_path" in _HARNESS_AGENT_CONFIG_FIELDS:
                built.subagents_path = managed_subagent_dir(runner_id)
        return built

    def _make_aux_usage_callback(self, row: AgentRow) -> Callable[[Any], None]:
        """Record token usage emitted by harness background LLM calls."""
        agent_id = row.agent_id
        owner_id = int(row.user_id or 0)

        def _on_aux_usage(event: Any) -> None:
            usage_repo = getattr(self._repos, "usage_repo", None)
            if usage_repo is None or owner_id <= 0:
                return
            raw_usage = getattr(event, "usage", None)
            if not isinstance(raw_usage, dict):
                return
            from octop.infra.gateway.process.usage_record import record_turn_usage  # noqa: PLC0415

            source = str(getattr(event, "source", "") or "memory_extract")
            model_ref = str(getattr(event, "model_ref", "") or "").strip()
            response_model = str(getattr(event, "response_model", "") or "").strip()
            thread_id = str(getattr(event, "thread_id", "") or "")
            record_turn_usage(
                usage_repo,
                agent_id=agent_id,
                user_id=owner_id,
                thread_id=thread_id,
                usage={**raw_usage, "model": response_model or model_ref},
                source=source,
            )

        return _on_aux_usage

    def _build_harness_config(self, row: AgentRow) -> HarnessAgentConfig:
        """Convert an AgentRow into a HarnessAgentConfig."""
        from octop_harness.middleware.bootstrap import bootstrap_marker_exists  # noqa: PLC0415

        from octop.infra.agents.workspace.dir import (  # noqa: PLC0415
            harness_workspace_path,
            resolve_workspace_host_path,
            system_files_path_from_config,
        )

        cfg = self._agent_config_dict(row)
        raw = cfg.get("workspace_dir")
        stored = self._repos.agent_repo.get(row.agent_id) is not None
        if isinstance(raw, str) and raw.strip() and stored:
            # Host mkdir may remap an unwritable leftover (e.g. /root/.octop/…)
            # and persist the new path; re-read so harness gets that string.
            workspace_dir = self.resolve_workspace_dir(row.agent_id)
            persisted = self.get_config(row.agent_id)
            if persisted:
                cfg = persisted
            raw = cfg.get("workspace_dir")
            if isinstance(raw, str) and raw.strip():
                harness_workspace = harness_workspace_path(raw, cfg)
            else:
                harness_workspace = workspace_dir
        elif isinstance(raw, str) and raw.strip():
            # Unit tests pass an in-memory row that is not in the repo.
            harness_workspace = harness_workspace_path(raw, cfg)
            workspace_dir = resolve_workspace_host_path(raw, cfg)
            workspace_dir.mkdir(parents=True, exist_ok=True)
        else:
            # Legacy / incomplete row: backfill classic host workspace (also
            # lifts profile keys such as skill_package_ids into columns).
            workspace_dir = self.resolve_workspace_dir(row.agent_id)
            harness_workspace = workspace_dir
            persisted = self.get_config(row.agent_id)
            if persisted:
                cfg = persisted

        backend = self._prepare_opensandbox_backend(
            self._prepare_e2b_compat_backend(
                self._prepare_cube_backend(
                    self._authorized_backend_spec_for_row(
                        row, cfg=cfg, workspace_dir=workspace_dir
                    ),
                    row,
                ),
                row,
            ),
            row,
        )
        if getattr(row, "kind", None) == "managed":
            # The ACP runner is the agent. Reuse the workspace and runner
            # binding; do not assemble the expert tool or bootstrap stack.
            # Memory starts only when this expert's config enables it.
            return self._managed_harness_config(
                row,
                cfg=cfg,
                harness_workspace=harness_workspace,
                backend=backend,
            )
        ws = self._backend_workspace_for_row(
            row,
            cfg=cfg,
            workspace_dir=workspace_dir,
            allow_ephemeral_remote=spec_has_ephemeral_sandbox(backend),
        )

        from octop.infra.agents.teams import is_team_agent  # noqa: PLC0415

        team_host = is_team_agent(row)

        cron_tools: list[Any] | None = None
        if not team_host and self._cron_manager is not None:
            from octop.infra.cron.tools import build_cronjob_tools  # noqa: PLC0415

            cron_tools = build_cronjob_tools(self._cron_manager)

        from octop.infra.knowledge.tools import (  # noqa: PLC0415
            KnowledgeToolServices,
            build_knowledge_tools,
        )

        knowledge_tools: list[Any] = []
        if not team_host:
            knowledge_tools = build_knowledge_tools(KnowledgeToolServices(self))

        api_tools: list[Any] = []
        if not team_host:
            from octop.infra.agents.octop_api import build_octop_api_tool  # noqa: PLC0415

            api_tools = [build_octop_api_tool(self._repos)]

        mobile_tools: list[Any] = []
        if not team_host and self._config.capabilities.mobile.enabled:
            from octop.infra.control.mobile.tools import build_mobile_tools  # noqa: PLC0415

            def _mobile_workspace_for(agent_id: str) -> Any:
                # Prefer the running agent's workspace — authoritative for
                # docker / ephemeral remote sandboxes; ws is the start-time
                # fallback for the agent being configured here.
                if self._harness_manager is not None:
                    with suppress(Exception):
                        return self._harness_manager.get_agent(agent_id).agent.workspace
                return ws if agent_id == row.agent_id else None

            mobile_tools = build_mobile_tools(
                self._config,
                user_repo=self._repos.user_repo,
                workspace_for=_mobile_workspace_for,
            )

        from octop_harness.plugins import PluginRegistry, build_plugin_tools  # noqa: PLC0415

        from octop.infra.agents.plugins.plugin_tool_defaults import (  # noqa: PLC0415
            agent_plugin_enabled,
            expand_plugin_tools_default_on,
        )

        global_plugins = (
            self._plugin_manager.global_enabled_map() if self._plugin_manager is not None else {}
        )
        registered = [(reg.plugin_id, reg.name) for reg in PluginRegistry().all_tools()]
        agent_plugins = cfg.get("plugins")
        agent_plugins_map = agent_plugins if isinstance(agent_plugins, dict) else {}
        effective_plugins = dict(global_plugins)
        plugin_tools: list[Any] = []
        if not team_host:
            for plugin in PluginRegistry().list_plugins():
                if not agent_plugin_enabled(agent_plugins_map, plugin.manifest.id):
                    effective_plugins[plugin.manifest.id] = False
            mount_plugins = expand_plugin_tools_default_on(
                agent_plugins_map,
                registered_tools=registered,
                global_plugins=effective_plugins,
            )
            plugin_tools = build_plugin_tools(
                agent_plugins=mount_plugins,
                global_plugins=effective_plugins,
            )
        else:
            for plugin in PluginRegistry().list_plugins():
                effective_plugins[plugin.manifest.id] = False
        # Plugin authors may register tools with non-ASCII (e.g. Chinese) names,
        # which strict LLM tool-name APIs reject. Rewrite them to legal names
        # before binding, keeping the original in the description. Config keys
        # and the plugin-side closures still use the original names.
        from octop.infra.agents.plugins.plugin_tool_names import (  # noqa: PLC0415
            extract_original_plugin_label,
            sanitize_plugin_tool_names,
        )

        sanitize_plugin_tool_names(
            plugin_tools,
            reserved={
                str(getattr(t, "name", ""))
                for t in [*(cron_tools or []), *knowledge_tools, *api_tools, *mobile_tools]
            },
        )
        self._plugin_tool_labels[row.agent_id] = {
            str(getattr(tool, "name", "")): label
            for tool in plugin_tools
            if (label := extract_original_plugin_label(str(getattr(tool, "description", "") or "")))
        }
        plugin_middleware = PluginRegistry().build_middleware_chain(
            global_enabled=effective_plugins
        )
        global_policy = self._security.harness_policy()
        agent_override = cfg.get("security") if isinstance(cfg.get("security"), dict) else None
        policy = SecurityPolicy.merge(global_policy, agent_override)

        from octop.infra.agents.middleware.binary_read_guard import BinaryReadGuardMiddleware
        from octop.infra.agents.middleware.browser_profile import BrowserProfileMiddleware
        from octop.infra.agents.middleware.computer_use_activity import (
            ComputerUseActivityMiddleware,
        )
        from octop.infra.agents.middleware.host_dispatch_guard import HostDispatchGuardMiddleware
        from octop.infra.agents.middleware.live_control import LiveControlMiddleware
        from octop.infra.agents.middleware.mcp_output_schema import (
            McpOutputSchemaMiddleware,
            harness_handles_mcp_tool_errors,
        )
        from octop.infra.agents.middleware.octop_ui_offload import OctopUiOffloadMiddleware
        from octop.infra.agents.middleware.project_workspace import ProjectWorkspaceMiddleware
        from octop.infra.agents.middleware.reasoning import ReasoningRequestMiddleware
        from octop.infra.agents.middleware.shared_asset_guard import (
            SharedAgentAssetGuardMiddleware,
        )
        from octop.infra.agents.middleware.team_dispatch import TeamDispatchBriefingMiddleware
        from octop.infra.agents.middleware.team_file_target import TeamFileTargetMiddleware
        from octop.infra.agents.middleware.thread_artifacts import ThreadArtifactsMiddleware
        from octop.infra.agents.middleware.token_quota import TokenQuotaMiddleware
        from octop.infra.agents.middleware.workspace_image import (
            WorkspaceImageMaterializeMiddleware,
        )
        from octop.infra.knowledge.hint import KnowledgeSearchHintMiddleware

        # FilesystemGuard + ModelSettings live in octop-harness (auto-mounted).
        # BinaryReadGuard stays Octop-specific (inbound/attachment product policy).
        # ThreadArtifacts writes workspace paths onto threads after successful tools.
        # WorkspaceImageMaterialize expands path-only vision refs at model-call time.
        # OctopUiOffload stays innermost so every outer middleware observes the
        # slimmed content consistently; it only touches octop_ui plugin envelopes,
        # disjoint from the file-tool results ThreadArtifacts cares about.
        uid = getattr(row, "user_id", None)
        agent_locale = (
            resolve_user_locale(user_repo=self._repos.user_repo, user_id=uid)
            if isinstance(uid, int) and uid > 0
            else DEFAULT_LOCALE
        )
        agent_middleware: list[Any] = [
            *plugin_middleware,
            TokenQuotaMiddleware(
                policy_repo=self._repos.user_policy_repo,
                usage_repo=self._repos.usage_repo,
                timezone=self._config.default_timezone,
            ),
            ReasoningRequestMiddleware(),
            ProjectWorkspaceMiddleware(workspace=ws),
            TeamDispatchBriefingMiddleware(),
            LiveControlMiddleware(),
            TeamFileTargetMiddleware(agent_id=row.agent_id, lookup=self.get_agent),
            KnowledgeSearchHintMiddleware(),
            BrowserProfileMiddleware(workspace_dir=workspace_dir),
            ComputerUseActivityMiddleware(agent_name=row.name or row.agent_id, locale=agent_locale),
            BinaryReadGuardMiddleware(),
            SharedAgentAssetGuardMiddleware(
                owner_user_id=uid if isinstance(uid, int) else None,
                user_repo=self._repos.user_repo,
                workspace=ws,
            ),
            *(() if harness_handles_mcp_tool_errors() else (McpOutputSchemaMiddleware(),)),
            WorkspaceImageMaterializeMiddleware(workspace=ws, locale=agent_locale),
            ThreadArtifactsMiddleware(
                thread_repo=self._repos.thread_repo,
                workspace_dir=harness_workspace,
                agent_id=row.agent_id,
            ),
            OctopUiOffloadMiddleware(),
        ]
        if team_host:
            agent_middleware.append(HostDispatchGuardMiddleware(locale=agent_locale))

        merged_tools: list[Any] = []
        if cron_tools:
            merged_tools.extend(cron_tools)
        merged_tools.extend(knowledge_tools)
        merged_tools.extend(api_tools)
        merged_tools.extend(mobile_tools)
        merged_tools.extend(plugin_tools)
        merged_tools.extend(
            shared_memory_tools(row, self._repos.secret_repo, self._repos.agent_repo.get)
        )
        # agent_list / ask_agent: PeerAgentMiddleware (team_enabled=True), not config.tools.

        acp_section = cfg.get("acp")
        acp_raw: dict[str, Any] = acp_section if isinstance(acp_section, dict) else {}
        from octop_harness.acp.models import ACPConfig

        if team_host:
            acp_raw = {}
            acp_config = ACPConfig.from_dict({"runners": {}})
        else:
            acp_user_id = row.user_id
            if acp_user_id is None:
                acp_user_id = self._connector_user_override.get(row.agent_id)
            runners_dict = (
                self._acp_settings.load_runners(acp_user_id) if acp_user_id is not None else {}
            )
            acp_config = runtime_acp_config(runners_dict)

        system_prompt = row.system_prompt
        memory: tuple[str, ...] | None = None
        if not team_host and not bootstrap_marker_exists(ws):
            system_prompt = None
            memory = ()

        mcp_server_configs: dict[str, Any] = {}
        if not team_host:
            uid = self._connector_uid_for(row)
            if uid is not None:
                mcp_server_configs = build_mcp_server_configs_for_user(
                    svc=self._connector_svc,
                    connector_repo=self._repos.connector_repo,
                    user_id=uid,
                    agent_id=row.agent_id,
                    agent_user_id=row.user_id,
                    config=self._config,
                )
            elif row.user_id is None:
                logger.warning(
                    "_build_harness_config agent=%s agent.user_id=NULL and no "
                    "connector_user_override — mcp_server_configs will be empty "
                    "(shared agent needs chat user id)",
                    row.agent_id,
                )

            from octop.infra.utils.env_file import (  # noqa: PLC0415
                env_file_path,
                load_env_file,
                overlay_stdio_mcp_configs,
            )

            mcp_server_configs = overlay_stdio_mcp_configs(
                mcp_server_configs,
                load_env_file(env_file_path(self._paths.root)),
            )

        skill_dirs: list[str] = []
        plugin_skills_disabled: set[str] = set()
        if not team_host:
            configured_skill_dirs = self._normalize_skills_dir_config(cfg.get("skills"))
            package_skill_dirs = (
                self._resolve_skill_package_dirs(row.agent_id)
                if self._backend_supports_host_skill_packages(
                    backend,
                    workspace_dir=workspace_dir,
                )
                else []
            )
            skill_dirs = configured_skill_dirs + package_skill_dirs
            if self._plugin_manager is not None:
                for plugin_item in self._plugin_manager.list_installed():
                    plugin_id = str(plugin_item.get("id") or "")
                    if plugin_id and (
                        plugin_item.get("enabled", True) is False
                        or not agent_plugin_enabled(agent_plugins_map, plugin_id)
                    ):
                        plugin_skills_disabled.update(
                            self._plugin_manager.plugin_skill_names(plugin_id)
                        )

        from octop.infra.agents.workspace.execute_env import (
            inject_agent_execute_env,  # noqa: PLC0415
        )

        backend = inject_agent_execute_env(
            self._prepare_docker_backend(backend, row),
            paths=self._paths,
            row=row,
            workspace_dir=workspace_dir,
            cfg=cfg,
        )
        # OpenSandbox.create is not idempotent — reuse the instance already
        # wrapped by ``ws`` so start does not spawn a second remote sandbox.
        # The same reuse applies when the workspace wrap adapted an older
        # read/ls surface (S3 / Postgres / COS / …) to ReadResult/LsResult.
        from octop.infra.backend.compat import (  # noqa: PLC0415
            is_adapted_backend,
            is_remote_backend_spec,
        )

        harness_backend: Any = (
            ws.backend
            if (
                spec_has_remote_sandbox(backend)
                or is_adapted_backend(ws.backend)
                or is_remote_backend_spec(backend)
            )
            else backend
        )

        harness_fields: dict[str, Any] = {}
        if "inject_current_time" in _HARNESS_AGENT_CONFIG_FIELDS:
            harness_fields["inject_current_time"] = self._config.inject_current_time
        if "decision" in _HARNESS_AGENT_CONFIG_FIELDS:
            harness_fields["decision"] = self._decision.harness_config()
        if "on_aux_usage" in _HARNESS_AGENT_CONFIG_FIELDS:
            harness_fields["on_aux_usage"] = self._make_aux_usage_callback(row)

        harness_cfg = HarnessAgentConfig(
            name=self._runtime_memory_namespace(row.agent_id),
            workspace_dir=harness_workspace,
            system_files_path=system_files_path_from_config(cfg),
            # Owner's stored locale only. Per-message language would change
            # the cached system prefix on every switch.
            language=resolve_user_locale(
                user_repo=self._repos.user_repo,
                user_id=row.user_id or 0,
            ),
            # Memory aux LLM (extraction / promotion) needs a concrete ref; fall
            # back to the same resolution AUTO chat routing uses (active model
            # first, else first usable) — so promotion works whenever chat does.
            # Per-turn AUTO routing is unaffected: the gateway resolves models via
            # ``resolve_explicit_default_model`` directly.
            default_model=(
                self._providers.resolve_explicit_default_model(row, cfg)
                or self._resolve_configured_fallback_model_ref()
            ),
            system_prompt=system_prompt,
            memory=memory,
            backend=harness_backend,  # spec, or live OpenSandbox instance
            mcp_server_configs=mcp_server_configs,
            tools=merged_tools or None,
            middleware=agent_middleware or None,
            bootstrap_enabled=not team_host,
            acp_runners=acp_config.runners,
            acp_delegate_enabled=bool(acp_raw.get("tool_enabled", False)),
            skills_disabled=frozenset(skills_disabled_set(cfg) | plugin_skills_disabled),
            skills_dir=skill_dirs or None,
            default_timezone=self._config.default_timezone,
            media_generation=self._media_generation.harness_config(),
            **harness_fields,
            **_memory_extract_settings(
                cfg,
                is_ref_usable=self._providers.is_model_ref_usable,
                reasoning_for_ref=self._providers.get_model_reasoning_capability,
                global_defaults=self.get_global_memory_defaults(),
            ),
            **_resolve_memory_backend_kwargs(cfg, workspace_dir=workspace_dir, config=self._config),
            **harness_summarization_kwargs(cfg, supported_fields=_HARNESS_AGENT_CONFIG_FIELDS),
        )
        if "tools_disabled" in _HARNESS_AGENT_CONFIG_FIELDS:
            from octop.infra.agents.settings.tool_catalog import effective_tools_disabled
            from octop.infra.agents.teams import host_tools_disabled

            disabled = effective_tools_disabled(
                cfg,
                registered_plugin_tools=registered,
                global_plugins=global_plugins,
            )
            if team_host:
                disabled = set(host_tools_disabled(disabled))
            harness_cfg.tools_disabled = frozenset(disabled)
        applied = policy.apply_to_config(harness_cfg)
        applied = self._apply_team_host_config(applied, row)
        applied = self._merge_agently_write_interrupts(
            applied, self._connector_uid_for(row) if not team_host else None
        )
        if api_tools:
            from octop.infra.agents.octop_api import write_interrupt_on  # noqa: PLC0415

            applied = replace(
                applied, interrupt_on={**(applied.interrupt_on or {}), **write_interrupt_on()}
            )
        interrupt_on = apply_session_bypass(applied.interrupt_on, self._hitl_session_store)
        if interrupt_on is not applied.interrupt_on:
            applied = replace(applied, interrupt_on=interrupt_on)
        model_retry = resolve_model_retry(cfg)
        prefix: list[Any] = call_guard_middleware(cfg)
        if model_retry.enabled and applied.model_retry_enabled:
            factory = (
                self._harness_manager.shared_factory if self._harness_manager is not None else None
            )
            get_chat_model = getattr(factory, "get_chat_model", None)
            if callable(get_chat_model):
                from octop.infra.agents.middleware.model_failover import (
                    SafeModelFailoverMiddleware,
                )

                prefix.append(
                    SafeModelFailoverMiddleware(
                        health=self._model_health,
                        candidates=lambda _current_ref, needs_multimodal: (
                            self._auto_route_candidates(needs_multimodal=needs_multimodal)
                        ),
                        model_for_ref=get_chat_model,
                        max_retries=model_retry.max_retries,
                        initial_delay=model_retry.initial_delay,
                        max_delay=model_retry.max_delay,
                        on_failure="error",
                    )
                )
            else:
                from langchain.agents.middleware import ModelRetryMiddleware

                prefix.append(
                    ModelRetryMiddleware(
                        max_retries=model_retry.max_retries,
                        initial_delay=model_retry.initial_delay,
                        max_delay=model_retry.max_delay,
                        on_failure="error",
                    )
                )
        # The host owns model retry, so harness must not mount a second copy.
        applied = replace(
            applied,
            model_retry_enabled=False,
            middleware=[*prefix, *(applied.middleware or [])],
        )
        self._tool_guard_rules.ensure_seeded()
        final_cfg = replace(
            applied,
            tool_guard_rules_dir=str(self._tool_guard_rules.rules_dir),
        )
        factory = (
            self._harness_manager.shared_factory if self._harness_manager is not None else None
        )
        get_chat_model = getattr(factory, "get_chat_model", None)
        if callable(get_chat_model):
            from octop.infra.agents.middleware.subagent_model_access import (  # noqa: PLC0415
                SubagentModelGuard,
            )

            final_cfg._octop_subagent_model_guard = SubagentModelGuard(  # type: ignore[attr-defined]
                model_allowed=self.model_ref_allowed_for_user,
                is_model_usable=self._providers.is_model_ref_usable,
                resolve_fallback=lambda uid: self.resolve_fallback_model_ref(user_id=uid),
                get_chat_model=get_chat_model,
            )
        return final_cfg

    def _install_team_host_dispatch(self) -> None:
        """Team hosts always enqueue inbox work, even on harness 1.0.8 (default sync)."""
        from octop.infra.agents.teams import is_team_agent
        from octop.infra.agents.teams.team_manager import wire_host_dispatch

        team = getattr(self._harness_manager, "team", None)
        if team is None:
            return
        proc = self._team_processor
        room = getattr(proc, "teams", proc)
        installer = getattr(room, "install_host_dispatch", None)
        if callable(installer):
            installer(team)
            return
        wire_host_dispatch(
            team,
            is_team=lambda agent_id: is_team_agent(self.get_row(agent_id)),
            stream_peer=getattr(room, "stream_peer_to_room", None)
            or getattr(proc, "stream_team_peer_to_room", None),
            stream_host=getattr(room, "stream_host_followup_to_room", None),
            take_prompt=getattr(room, "take_peer_prompt", None)
            or getattr(proc, "take_team_peer_prompt", None),
            prepare_member=getattr(room, "_prepare_member_request", None),
        )

    def _agently_write_interrupts(self, user_id: int | None) -> dict[str, Any]:
        from octop.infra.connectors.gateway.adapters.agently_cli import write_interrupt_on

        if user_id is None:
            return {}
        if not self._repos.connector_repo.connector_feature_allows(user_id):
            return {}
        return write_interrupt_on(
            [
                inst.mcp_server_name
                for inst in self._repos.connector_repo.list_visible(user_id)
                if inst.kind == "agently-cli" and inst.status == "active"
            ]
        )

    def _merge_agently_write_interrupts(
        self, cfg: HarnessAgentConfig, user_id: int | None
    ) -> HarnessAgentConfig:
        extra = self._agently_write_interrupts(user_id)
        if not extra:
            return cfg
        return replace(cfg, interrupt_on={**(cfg.interrupt_on or {}), **extra})

    def _apply_team_host_config(self, cfg: HarnessAgentConfig, row: Any) -> HarnessAgentConfig:
        from octop.infra.agents.teams import host_system_prompt, host_tools_disabled, is_team_agent

        if not is_team_agent(row):
            if "peer_invoke_mode" in _HARNESS_AGENT_CONFIG_FIELDS:
                return replace(cfg, peer_invoke_mode="sync")
            return cfg
        updates: dict[str, Any] = {}
        if "tools_disabled" in _HARNESS_AGENT_CONFIG_FIELDS:
            updates["tools_disabled"] = host_tools_disabled(
                frozenset(getattr(cfg, "tools_disabled", ()) or ())
            )
        if "team_peers" in _HARNESS_AGENT_CONFIG_FIELDS:
            updates["team_peers"] = tuple(self._teams.member_ids(row.agent_id))
        if "peer_invoke_mode" in _HARNESS_AGENT_CONFIG_FIELDS:
            updates["peer_invoke_mode"] = "async"
        if "mcp_server_configs" in _HARNESS_AGENT_CONFIG_FIELDS:
            updates["mcp_server_configs"] = {}
        if "skills_dir" in _HARNESS_AGENT_CONFIG_FIELDS:
            updates["skills_dir"] = None
        if "tools" in _HARNESS_AGENT_CONFIG_FIELDS:
            updates["tools"] = None
        if "subagents_auto_load" in _HARNESS_AGENT_CONFIG_FIELDS:
            updates["subagents_auto_load"] = False
        if "bootstrap_enabled" in _HARNESS_AGENT_CONFIG_FIELDS:
            updates["bootstrap_enabled"] = False
        if "todos_enabled" in _HARNESS_AGENT_CONFIG_FIELDS:
            updates["todos_enabled"] = False
        if "system_prompt" in _HARNESS_AGENT_CONFIG_FIELDS:
            updates["system_prompt"] = host_system_prompt(row, self._repos.user_repo)
        return replace(cfg, **updates) if updates else cfg
