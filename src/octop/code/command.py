"""The `octop code` command and the `octopcode` alias."""

from __future__ import annotations

import asyncio
import json
import logging
import os
import shlex
import sys
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import TYPE_CHECKING

import click

from octop.infra.errors import ErrorCode, OctopError, corrupt_config_error
from octop.infra.utils.json_file import JsonFileCorruptError, read_json_object
from octop.infra.utils.paths import PathLayout

if TYPE_CHECKING:
    from octop.infra.db.services import SharedServices


@contextmanager
def _logs_to_file(path: Path) -> Iterator[None]:
    """Keep log lines from being written over the full-screen interface."""
    path.parent.mkdir(parents=True, exist_ok=True)
    target = logging.FileHandler(path, encoding="utf-8")
    target.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(name)s: %(message)s"))
    loggers = [logging.getLogger(), *map(logging.getLogger, list(logging.root.manager.loggerDict))]
    saved = [(logger, logger.handlers[:]) for logger in loggers]
    for logger, handlers in saved:
        logger.handlers = [
            h
            for h in handlers
            if not (isinstance(h, logging.StreamHandler) and h.stream in (sys.stdout, sys.stderr))
        ]
    logging.getLogger().addHandler(target)
    try:
        yield
    finally:
        for logger, handlers in saved:
            logger.handlers = handlers
        target.close()


def _ensure_utf8_stdio() -> None:
    """Force UTF-8 output so the standalone ``octopcode`` entry can print help."""
    for stream in (sys.stdout, sys.stderr):
        encoding = getattr(stream, "encoding", None) or ""
        if encoding.lower().replace("_", "-") == "utf-8":
            continue
        reconfigure = getattr(stream, "reconfigure", None)
        if not callable(reconfigure):
            continue
        try:
            reconfigure(encoding="utf-8", errors="replace")
        except (AttributeError, ValueError, OSError, UnicodeError):
            continue


@contextmanager
def _open_services() -> Iterator[SharedServices]:
    """Open the local Octop database for this coding session."""
    from octop.config import load_config
    from octop.infra.db.factory import open_database
    from octop.infra.db.migrate import run_migrations
    from octop.infra.db.services import build_shared_services
    from octop.infra.utils.env_file import apply_env_file, env_file_path

    paths = PathLayout.from_env()
    apply_env_file(env_file_path(paths.root))
    config = load_config(paths.config, warn_retired_history=False)
    db = open_database(config, paths)
    run_migrations(db)
    services = build_shared_services(db=db, paths=paths, config=config)
    try:
        yield services
    finally:
        db.close()


def _root_defaults() -> tuple[str | None, str | None]:
    """``octop --user`` / ``--agent`` when this command runs under the Octop CLI."""
    try:
        ctx = click.get_current_context(silent=True)
    except RuntimeError:
        return None, None
    if ctx is None:
        return None, None
    obj = ctx.find_root().obj
    if not isinstance(obj, dict):
        return None, None
    user = obj.get("as_user")
    agent = obj.get("agent_id")
    return (str(user) if user else None, str(agent) if agent else None)


def _pinned_defaults() -> tuple[str | None, str | None]:
    """Pinned ``default_user`` / ``default_agent`` from ``cli_state.json``."""
    path = PathLayout.from_env().root / "cli_state.json"
    try:
        raw = read_json_object(path)
    except JsonFileCorruptError as exc:
        raise corrupt_config_error(exc.path, exc.detail) from exc
    if raw is None:
        return None, None
    user = raw.get("default_user")
    agent = raw.get("default_agent")
    return (str(user) if user else None, str(agent) if agent else None)


def _chosen(explicit: str | None, inherited: str | None, env_name: str) -> str | None:
    if explicit is not None:
        return explicit
    if inherited:
        return inherited
    env = os.environ.get(env_name)
    return env or None


def _resume_command(thread_id: str, *, agent_id: str | None, user: str | None) -> str:
    args = ["octop", "code", "resume", thread_id]
    if agent_id:
        args.extend(["--agent", agent_id])
    if user:
        args.extend(["--user", user])
    return shlex.join(args)


async def _run(
    project: Path | None,
    *,
    agent_id: str | None,
    as_user: str | None,
    resume: bool,
    session_id: str | None = None,
    prompt: str | None = None,
    yolo: bool = False,
    trust: bool = False,
    output: str = "text",
    extra_dirs: tuple[Path, ...] = (),
    sandbox: bool = True,
    effort: str | None = None,
) -> int:
    from octop.code.agent import build_coding_agent
    from octop.code.app import CodeApp, CodeContext, close_agent
    from octop.code.images import ask_cell_size, enable_graphics, remember_cell_size
    from octop.code.shell import ProjectShell
    from octop.code.store import (
        find_session,
        history_path,
        migrate_global_history,
        migrate_global_sessions,
        remember_expert,
        remembered_expert,
        sessions_path,
    )
    from octop.code.theme import ask_terminal
    from octop.code.welcome import load_welcome
    from octop.i18n import tr
    from octop.infra.agents.workspace.dir import workspace_dir_from_config_json
    from octop.infra.users.acting import resolve_acting_user_id
    from octop.infra.utils.locale import resolve_user_locale

    if project is None and session_id is None:
        project = Path.cwd().resolve()
    resume = resume or session_id is not None
    with _open_services() as services:
        home = services.paths.root

        def _store_for(expert_id: str) -> Path | None:
            found = services.agent_repo.get(expert_id)
            if found is None:
                return None
            expert_dir = workspace_dir_from_config_json(
                found.config_json, paths=services.paths, agent_id=expert_id, ensure=False
            ).resolve()
            return sessions_path(expert_dir, found.config_json)

        migrate_global_sessions(home, _store_for)

        session = None
        pinned_user, pinned_agent = _pinned_defaults()
        root_user, root_agent = _root_defaults()
        explicit_user = _chosen(as_user, root_user, "OCTOP_USER")
        aid = _chosen(agent_id, root_agent, "OCTOP_AGENT") or pinned_agent
        from octop.code.trust import ask_trust, is_trusted, project_offers_content, remember_trust

        trusted = project is not None and (trust or is_trusted(home, project))
        if prompt is None and not resume:
            from octop.code.setup import first_run

            await asyncio.to_thread(first_run, services)
        if not aid and project is not None and trusted:
            remembered = remembered_expert(project)
            if remembered and services.agent_repo.get(remembered) is not None:
                aid = remembered
        if not aid:
            user_id_hint = None
            if explicit_user or pinned_user:
                user_id_hint = resolve_acting_user_id(
                    services,
                    as_username=explicit_user,
                    pinned_username=pinned_user,
                )
            if user_id_hint is not None:
                rows = services.agent_repo.list_by_user(user_id_hint, include_disabled=False)
            else:
                rows = services.agent_repo.list_all(include_disabled=False)
            aid = next((row.agent_id for row in rows if row.kind == "expert"), None)
            if not aid and prompt is None and not resume:
                from octop.code.setup import create_coder

                users = services.user_repo.list()
                if user_id_hint is None and len(users) == 1:
                    user_id_hint = users[0].id
                if user_id_hint is not None:
                    locale = resolve_user_locale(user_repo=services.user_repo, user_id=user_id_hint)
                    if await asyncio.to_thread(click.confirm, tr("code_cli.create_coder", locale)):
                        aid = create_coder(services, user_id_hint)
        if not aid:
            raise OctopError(
                ErrorCode.AGENT_NOT_FOUND,
                "no expert found; create one with `octop agent create <name> --user <username>`",
            )
        user_id = resolve_acting_user_id(
            services,
            as_username=explicit_user,
            pinned_username=pinned_user,
            agent_id=aid,
        )
        if resume:
            try:
                store = _store_for(aid)
                match = find_session(store, project, aid, session_id) if store else None
                if match is None and not (agent_id or root_agent):
                    for row in services.agent_repo.list_by_user(user_id, include_disabled=False):
                        if row.kind != "expert" or row.agent_id == aid:
                            continue
                        other = _store_for(row.agent_id)
                        if other:
                            match = find_session(other, project, row.agent_id, session_id)
                            if match is not None:
                                break
            except JsonFileCorruptError as exc:
                locale = resolve_user_locale(user_repo=services.user_repo, user_id=user_id)
                raise click.ClickException(
                    tr("code_cli.sessions_corrupt", locale, path=str(exc.path))
                ) from exc
            if match is None:
                locale = resolve_user_locale(user_repo=services.user_repo, user_id=user_id)
                if project is None:
                    raise click.ClickException(
                        tr("code_cli.unknown_session", locale, session_id=session_id)
                    )
                key = "session_not_found" if session_id is not None else "no_previous_session"
                raise click.ClickException(
                    tr(f"code_cli.{key}", locale, project=project, session_id=session_id)
                )
            directory, session = match
            if project is None:
                project = directory.resolve()
                if not project.is_dir():
                    locale = resolve_user_locale(user_repo=services.user_repo, user_id=user_id)
                    raise click.ClickException(tr("code_cli.sidebar.missing", locale, path=project))
                trusted = trust or is_trusted(home, project)
            aid = session["agent_id"]
            user_id = resolve_acting_user_id(
                services,
                as_username=explicit_user,
                pinned_username=pinned_user,
                agent_id=aid,
            )
        assert project is not None
        chosen = services.agent_repo.get(aid)
        if chosen is not None:
            chosen_home = workspace_dir_from_config_json(
                chosen.config_json, paths=services.paths, agent_id=aid, ensure=False
            ).resolve()
            migrate_global_history(home, history_path(chosen_home, chosen.config_json))
        locale = resolve_user_locale(user_repo=services.user_repo, user_id=user_id)
        if prompt is None and not trusted and project_offers_content(project):
            trusted = await asyncio.to_thread(ask_trust, project, locale=locale)

        shell = ProjectShell(root_dir=project, virtual_mode=True, sandbox=sandbox)
        try:
            agent = build_coding_agent(
                services,
                agent_id=aid,
                user_id=user_id,
                project=project,
                shell=shell,
                trust_project=trusted,
                extra_dirs=extra_dirs,
            )
        except OctopError as exc:
            raise click.ClickException(str(exc)) from exc
        if trusted and not trust and not is_trusted(home, project):
            remember_trust(home, project)
        from octop.code.settings import agent_hooks

        hooks = agent_hooks(agent)
        if hooks is not None:
            await hooks.arun("SessionStart", {"source": "resume" if resume else "startup"})
        if prompt is not None:
            from octop.code.headless import run_print
            from octop.code.session import new_thread_id, save_session

            thread = session["thread_id"] if session else new_thread_id()
            try:
                mcp = bool(getattr(agent.config, "mcp_default_servers", None))
                code = await run_print(
                    agent,
                    prompt,
                    thread_id=thread,
                    project=project,
                    yolo=yolo,
                    output=output,
                    mcp=mcp,
                    effort=effort,
                    model_ref=str(agent.config.default_model or ""),
                    services=services,
                )
                expert_row = services.agent_repo.get(aid)
                if expert_row is not None:
                    expert_home = workspace_dir_from_config_json(
                        expert_row.config_json, paths=services.paths, agent_id=aid, ensure=False
                    ).resolve()
                    save_session(
                        sessions_path(expert_home, expert_row.config_json),
                        project,
                        thread_id=thread,
                        agent_id=aid,
                        title=prompt,
                    )
                return code
            finally:
                if hooks is not None:
                    await hooks.arun("SessionEnd", {"reason": "print"})
                from octop.code.lsp import close_all

                shell.kill_running()
                close_all()
                await agent.aclose()
        app: CodeApp | None = None
        try:
            expert_row = services.agent_repo.get(aid)
            assert expert_row is not None  # build_coding_agent checked it
            welcome, quick = await load_welcome(expert_row, agent.workspace, locale)
            remember_cell_size(ask_cell_size())
            enable_graphics()
            app = CodeApp(
                CodeContext(
                    agent=agent,
                    shell=shell,
                    agent_id=aid,
                    expert=expert_row.name or aid,
                    project=project,
                    home=home,
                    expert_home=workspace_dir_from_config_json(
                        expert_row.config_json, paths=services.paths, agent_id=aid, ensure=False
                    ).resolve(),
                    locale=locale,
                    welcome=welcome,
                    quick=quick,
                    thread_id=session["thread_id"] if session else None,
                    terminal_theme=ask_terminal(),
                    services=services,
                    user_id=user_id,
                    sessions=sessions_path(
                        workspace_dir_from_config_json(
                            expert_row.config_json, paths=services.paths, agent_id=aid, ensure=False
                        ).resolve(),
                        expert_row.config_json,
                    ),
                    trusted=trusted,
                    extra_dirs=list(extra_dirs),
                    effort=effort or "",
                )
            )
            if trusted:
                remember_expert(project, aid)
            with _logs_to_file(home / "logs" / "code.log"):
                try:
                    used = await app.run_async()
                finally:
                    for pane in app.panes:
                        pane.ctx.shell.kill_running()
            if used:
                command = _resume_command(
                    used,
                    agent_id=app.ctx.agent_id
                    if agent_id or root_agent or aid != app.ctx.agent_id
                    else None,
                    user=explicit_user,
                )
                click.echo(tr("code_cli.goodbye", locale, command=command))
            return 0
        finally:
            for ending in [pane.ctx.agent for pane in app.panes] if app is not None else [agent]:
                await close_agent(ending)
            from octop.code.lsp import close_all

            close_all()


@click.command("code", context_settings={"help_option_names": ["-h", "--help"]})
@click.argument("args", nargs=-1, metavar="[PATH] | resume SESSION_ID [PATH]")
@click.option("--agent", "agent_id", default=None, help="Expert to borrow models and skills from")
@click.option("--user", "as_user", default=None, help="Admin: act as user (username).")
@click.option("--resume", is_flag=True, help="Continue the last session of this directory")
@click.option("--print", "print_prompt", default=None, help="Run one prompt and print the reply")
@click.option(
    "--output",
    type=click.Choice(["text", "json", "jsonl"]),
    default="text",
    help="Output format for --print",
)
@click.option("--yolo", is_flag=True, help="With --print, approve writes and commands")
@click.option(
    "--trust",
    is_flag=True,
    help="Load project instructions, hooks and MCP configuration for this invocation",
)
@click.option(
    "--add-dir",
    "add_dirs",
    multiple=True,
    type=click.Path(exists=True, file_okay=False, path_type=Path),
    help="Also allow this directory",
)
@click.option("--no-sandbox", is_flag=True, help="Run commands without the write jail")
@click.option("--effort", default=None, help="Thinking effort for this session")
def code_cmd(
    args: tuple[str, ...],
    agent_id: str | None,
    as_user: str | None,
    resume: bool,
    print_prompt: str | None,
    yolo: bool,
    trust: bool,
    output: str,
    add_dirs: tuple[Path, ...],
    no_sandbox: bool,
    effort: str | None,
) -> None:
    """Start a coding agent in PATH (default: current directory).

    Use resume SESSION_ID to reopen a session in its original project.
    """
    session_id = None
    if len(args) >= 2 and args[0] == "resume":
        session_id = args[1]
        args = args[2:]
    if len(args) > 1:
        raise click.UsageError("Expected [PATH] or resume SESSION_ID [PATH]")
    path = Path(args[0]) if args else None
    if path is not None:
        click.Path(exists=True, file_okay=False).convert(path, None, click.get_current_context())
    if print_prompt is None and not (sys.stdin.isatty() and sys.stdout.isatty()):
        raise click.ClickException("octop code needs an interactive terminal")
    if output != "text" and print_prompt is None:
        raise click.UsageError("--output requires --print")
    if yolo and print_prompt is None:
        raise click.ClickException(
            "--yolo applies to --print; use /yolo in the interactive session"
        )
    try:
        code = asyncio.run(
            _run(
                path.resolve() if path is not None else None,
                agent_id=agent_id,
                as_user=as_user,
                resume=resume,
                session_id=session_id,
                prompt=print_prompt,
                yolo=yolo,
                trust=trust,
                output=output,
                extra_dirs=tuple(item.resolve() for item in add_dirs),
                sandbox=not no_sandbox,
                effort=effort,
            )
        )
    except (OctopError, click.ClickException) as exc:
        if output == "text":
            click.echo(f"error: {exc.message}", err=True)
        else:
            click.echo(
                json.dumps(
                    {
                        "type": "result",
                        "ok": False,
                        "errors": [exc.message],
                        "text": "",
                        "usage": {},
                        "thread_id": None,
                    },
                    ensure_ascii=False,
                )
            )
        raise SystemExit(1) from exc
    if code:
        raise SystemExit(code)


def octopcode() -> None:
    """Entry point of the `octopcode` script: the same as `octop code`."""
    _ensure_utf8_stdio()
    code_cmd.main(args=sys.argv[1:], prog_name="octop code")
