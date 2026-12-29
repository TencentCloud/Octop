"""`octop acp` — run the coding agent as an ACP server over stdio."""

from __future__ import annotations

import asyncio
import logging
from pathlib import Path

import click


async def _run_acp_server(*, agent_id: str | None, debug: bool) -> None:
    from octop_harness.acp.server import run_harness_acp_server

    from octop.code.agent import build_coding_agent
    from octop.code.command import _open_services, _pinned_defaults, _root_defaults
    from octop.code.shell import ProjectShell
    from octop.code.trust import is_trusted
    from octop.infra.users.acting import resolve_acting_user_id

    level = logging.DEBUG if debug else logging.WARNING
    logging.basicConfig(level=level, format="%(levelname)s %(name)s: %(message)s")

    with _open_services() as services:
        pinned_user, pinned_agent = _pinned_defaults()
        root_user, root_agent = _root_defaults()
        aid = agent_id or root_agent or pinned_agent
        if not aid:
            rows = services.agent_repo.list_all(include_disabled=False)
            aid = next((row.agent_id for row in rows if row.kind == "expert"), None)
        if not aid:
            raise click.ClickException("no expert found; create one or pass --agent")
        user_id = resolve_acting_user_id(
            services,
            as_username=root_user,
            pinned_username=pinned_user,
            agent_id=aid,
        )
        held: dict[str, object] = {"agent": None, "shell": None, "project": None}

        async def bind(cwd: str) -> object:
            project = Path(cwd or ".").expanduser().resolve()
            if held["project"] == project and held["agent"] is not None:
                return held["agent"]
            previous = held["agent"]
            shell_prev = held["shell"]
            shell = ProjectShell(root_dir=project, virtual_mode=True, sandbox=True)
            agent = build_coding_agent(
                services,
                agent_id=aid,
                user_id=user_id,
                project=project,
                shell=shell,
                trust_project=is_trusted(services.paths.root, project),
            )
            held.update(agent=agent, shell=shell, project=project)
            if shell_prev is not None:
                shell_prev.kill_running()  # type: ignore[attr-defined]
            if previous is not None:
                await previous.aclose()  # type: ignore[attr-defined]
            return agent

        try:
            await run_harness_acp_server(None, agent_id=aid, bind=bind)
        finally:
            agent = held["agent"]
            shell = held["shell"]
            if shell is not None:
                shell.kill_running()  # type: ignore[attr-defined]
            if agent is not None:
                await agent.aclose()  # type: ignore[attr-defined]
            from octop.code.lsp import close_all

            close_all()


@click.command("acp")
@click.option("--agent", "agent_id", default=None, help="Expert to borrow models and skills from")
@click.option("--debug", is_flag=True, default=False, help="Enable debug logging to stderr")
def acp_cmd(agent_id: str | None, debug: bool) -> None:
    """Start the coding agent as an ACP server (stdio) for IDE clients."""
    from octop.cli.support.ctx import resolve_agent
    from octop.infra.errors import OctopError

    aid = resolve_agent(agent_id)
    try:
        asyncio.run(_run_acp_server(agent_id=aid, debug=debug))
    except OctopError as exc:
        raise click.ClickException(exc.message) from exc
    except KeyboardInterrupt:
        raise SystemExit(0) from None
