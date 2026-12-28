"""`octop acp` — run Octop agent as an ACP server over stdio."""

from __future__ import annotations

import asyncio
import logging
from contextlib import suppress
from dataclasses import dataclass
from typing import Any

import click


@dataclass(frozen=True, slots=True)
class _ExpertInfo:
    """Agent advertised to inbound ACP as a session config option."""

    value: str
    name: str
    description: str = ""


def _resolve_agent_ref(registry: Any, ref: str) -> str:
    """Resolve ``--agent`` to a public agent id (accepts id or display name)."""
    token = ref.strip()
    if not token:
        raise click.ClickException("agent ref is empty")

    rows = list(registry.list_rows())
    by_id = {row.agent_id: row for row in rows}
    if token in by_id:
        return token

    needle = token.casefold()
    name_hits = [row for row in rows if (row.name or "").strip().casefold() == needle]
    if len(name_hits) == 1:
        return str(name_hits[0].agent_id)
    if len(name_hits) > 1:
        ids = ", ".join(row.agent_id for row in name_hits)
        raise click.ClickException(
            f"agent name {token!r} is ambiguous; matches: {ids}. Pass an agent id instead.",
        )
    raise click.ClickException(
        f"agent {token!r} not found (use agent id or exact display name)",
    )


def _resolve_default_agent_id(registry: Any, agent_id: str | None) -> str:
    from octop.cli.support.state import default_state_path, load

    aid = agent_id
    if not aid:
        state = load(default_state_path())
        aid = state.default_agent
    if not aid:
        rows = registry.list_rows()
        if not rows:
            raise click.ClickException(
                "no agent found; create one in the dashboard or pass --agent",
            )
        return str(rows[0].agent_id)
    return _resolve_agent_ref(registry, str(aid))


def _expert_from_row(row: Any) -> _ExpertInfo:
    aid = str(row.agent_id)
    return _ExpertInfo(
        value=aid,
        name=(row.name or aid).strip() or aid,
        description=(row.description or "").strip(),
    )


def _load_acp_experts(agent_id: str | None) -> tuple[str, list[_ExpertInfo]]:
    """Load local agents as ACP expert options and resolve the default id.

    The default is ``--agent``, the CLI ``default_agent``, or the first enabled
    agent. Every enabled agent is advertised so the IDE can switch without a
    restart. Only the default starts at process boot; the others start on use.

    When an acting user is set (root ``--user`` or the pinned ``default_user``),
    only that user's agents are advertised, as for the other CLI commands.
    """
    from octop.cli.support.ctx import resolve_user
    from octop.cli.support.db import open_cli_services
    from octop.cli.support.state import default_state_path, load
    from octop.infra.errors import OctopError
    from octop.infra.users.acting import resolve_user_id_by_username

    username = resolve_user(None) or getattr(load(default_state_path()), "default_user", None)
    with open_cli_services() as svc:
        rows = list(svc.agent_repo.list_all(include_disabled=False))
        if username:
            try:
                user_id = resolve_user_id_by_username(svc, str(username))
            except OctopError as exc:
                raise click.ClickException(str(exc)) from exc
            rows = [row for row in rows if getattr(row, "user_id", None) == user_id]

    class _Rows:
        def list_rows(self) -> list[Any]:
            return rows

    if not rows:
        raise click.ClickException(
            "no agent found; create one in the dashboard or pass --agent",
        )

    default_id = _resolve_default_agent_id(_Rows(), agent_id)
    by_id = {str(row.agent_id): row for row in rows}
    if default_id not in by_id:
        raise click.ClickException(f"agent {default_id!r} not found")

    ordered = [by_id[default_id], *[row for row in rows if str(row.agent_id) != default_id]]
    return default_id, [_expert_from_row(row) for row in ordered]


_expert_start_locks: dict[str, asyncio.Lock] = {}


def _expert_start_lock(expert_id: str) -> asyncio.Lock:
    lock = _expert_start_locks.get(expert_id)
    if lock is None:
        lock = asyncio.Lock()
        _expert_start_locks[expert_id] = lock
    return lock


def _live_harness(registry: Any, expert_id: str) -> Any | None:
    """Return the running harness, or ``None`` when the expert still needs a start."""
    from octop.infra.errors import ErrorCode, OctopError

    try:
        return registry.get_agent(expert_id)
    except OctopError as exc:
        if exc.code not in {ErrorCode.AGENT_NOT_RUNNING, ErrorCode.AGENT_FAILED}:
            raise RuntimeError(f"agent {expert_id!r} is not available: {exc}") from exc
        return None


async def _ensure_running_harness(registry: Any, expert_id: str) -> Any:
    """Return a live harness for ``expert_id``, starting the agent if needed.

    Concurrent first uses of the same expert share one start. The waiter
    rechecks after the lock and reuses a harness the first caller already
    started.
    """
    harness = _live_harness(registry, expert_id)
    if harness is not None:
        return harness
    async with _expert_start_lock(expert_id):
        harness = _live_harness(registry, expert_id)
        if harness is not None:
            return harness
        try:
            await registry.start(expert_id)
        except Exception as exc:
            raise RuntimeError(f"agent {expert_id!r} failed to start: {exc}") from exc
        try:
            return registry.get_agent(expert_id)
        except Exception as exc:
            raise RuntimeError(f"agent {expert_id!r} is not running: {exc}") from exc


def _experts_as_mapping(experts: list[_ExpertInfo]) -> dict[str, dict[str, str]]:
    return {item.value: {"name": item.name, "description": item.description} for item in experts}


def _require_multi_expert_acp(run_harness_acp_server: Any) -> None:
    """Fail clearly when the installed harness cannot advertise expert options."""
    import inspect

    params = inspect.signature(run_harness_acp_server).parameters
    if "experts" not in params or "resolve_harness" not in params:
        raise click.ClickException(
            "octop acp needs an octop-harness release with inbound multi-expert "
            "ACP (session configOptions). Upgrade octop-harness, then retry.",
        )


def _session_store_options(run_harness_acp_server: Any) -> dict[str, Any]:
    """Where ACP session records live, when the installed harness can keep them.

    With the store, an IDE can list and resume a session after ``octop acp``
    restarts. The directory is per ``OCTOP_HOME``.
    """
    import inspect

    from octop.infra.utils.paths import PathLayout

    if "session_store_dir" not in inspect.signature(run_harness_acp_server).parameters:
        return {}
    return {"session_store_dir": PathLayout.from_env().root / "acp" / "sessions"}


async def _run_acp_server(*, agent_id: str | None, debug: bool) -> None:
    from octop_harness.acp.server import run_harness_acp_server

    level = logging.DEBUG if debug else logging.WARNING
    logging.basicConfig(level=level, format="%(levelname)s %(name)s: %(message)s")
    _require_multi_expert_acp(run_harness_acp_server)

    aid, expert_list = _load_acp_experts(agent_id)
    experts = _experts_as_mapping(expert_list)

    ready = asyncio.Event()
    holder: dict[str, Any] = {}
    boot_errors: list[BaseException] = []

    async def _boot() -> None:
        from octop.infra.server import OctopServer

        try:
            srv = OctopServer()
            holder["srv"] = srv
            await srv.start(serve_background=False, boot_agent_ids=frozenset({aid}))
            if srv.app_runtime is None:
                raise click.ClickException(
                    "octop acp needs a completed setup before an agent can start"
                )
            registry = srv.app_runtime.agent_registry
            try:
                registry.get_agent(aid)
            except Exception as exc:
                raise click.ClickException(f"agent {aid!r} is not running: {exc}") from exc
            holder["registry"] = registry
        except BaseException as exc:
            boot_errors.append(exc)
            raise
        finally:
            ready.set()

    async def _resolve_harness(expert_id: str) -> Any:
        await ready.wait()
        if boot_errors:
            raise RuntimeError(f"octop acp boot failed: {boot_errors[0]}") from boot_errors[0]
        return await _ensure_running_harness(holder["registry"], expert_id)

    boot_task = asyncio.create_task(_boot(), name="octop-acp-boot")
    try:
        # initialize does not need a live harness. The first prompt or load
        # waits until the default expert has finished booting.
        # experts / resolve_harness require the harness multi-expert ACP API.
        # Until that release is pinned, silence mypy against the published stub.
        await run_harness_acp_server(  # type: ignore[call-arg]
            None,
            agent_id=aid,
            experts=experts,
            resolve_harness=_resolve_harness,
            **_session_store_options(run_harness_acp_server),
        )
    finally:
        # Let boot finish so a client disconnect cannot cancel DB setup halfway.
        if not boot_task.done():
            with suppress(Exception):
                await boot_task
        srv = holder.get("srv")
        if srv is not None:
            await srv.stop()
        elif boot_task.done() and not boot_task.cancelled():
            with suppress(Exception):
                boot_task.result()

    if boot_errors:
        raise boot_errors[0]


@click.command("acp")
@click.option(
    "--agent",
    "agent_id",
    default=None,
    help=(
        "Optional default expert (id or exact display name). "
        "Omit to use CLI default_agent or the first local agent; "
        "all agents are still listed for the client to pick."
    ),
)
@click.option("--debug", is_flag=True, default=False, help="Enable debug logging to stderr")
def acp_cmd(agent_id: str | None, debug: bool) -> None:
    """Start Octop as an ACP agent (stdio) for IDE clients (Zed, OpenCode, …).

    All local agents are advertised as session configOptions (id=expert).
    Clients that support session/set_config_option can switch experts without
    restarting. The default expert starts at boot; others start on first use.
    """
    from octop.cli.support.ctx import resolve_agent

    aid = resolve_agent(agent_id)
    try:
        asyncio.run(_run_acp_server(agent_id=aid, debug=debug))
    except click.ClickException:
        raise
    except KeyboardInterrupt:
        raise SystemExit(0) from None
