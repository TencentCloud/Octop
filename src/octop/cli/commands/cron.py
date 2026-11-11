"""octop cron commands."""

from __future__ import annotations

import json as _json
import sys

import click

from octop.cli.support.ctx import json_output_enabled, require_agent
from octop.cli.support.errors import fail_octop
from octop.infra.errors import OctopError


@click.group()
def cron() -> None:
    """Cron job management commands."""


@cron.command("list")
@click.option("--agent", "agent_id", default=None)
@click.option("--user", "as_user", default=None)
def list_jobs(agent_id: str | None, as_user: str | None) -> None:
    """List cron jobs for an agent."""
    from rich.console import Console
    from rich.table import Table

    from octop.cli.support.offline_ops import list_cron_offline, resolve_cron_user_id

    aid = require_agent(agent_id)
    try:
        resolve_cron_user_id(aid, as_user)
        rows = list_cron_offline(aid)
    except OctopError as exc:
        fail_octop(exc)
    if json_output_enabled():
        click.echo(_json.dumps(rows, indent=2))
        return
    table = Table(title="Cron jobs")
    for col in ("id", "trigger", "task_type", "script", "enabled"):
        table.add_column(col)
    for row in rows:
        guard = row.get("script") or {}
        table.add_row(
            row.get("id", ""),
            row.get("trigger", ""),
            row.get("task_type", ""),
            guard.get("path", "—") if isinstance(guard, dict) else "—",
            str(bool(row.get("enabled", True))),
        )
    Console(file=sys.stdout).print(table)


@cron.command("create")
@click.option("--agent", "agent_id", default=None)
@click.option("--user", "as_user", default=None)
@click.option("--trigger", required=True)
@click.option("--prompt", required=True)
@click.option(
    "--fresh-thread",
    is_flag=True,
    default=False,
    help="Start a new conversation on every run. Cannot be combined with --thread.",
)
@click.option(
    "--thread",
    "thread_id",
    default=None,
    help=(
        "Pin the job to this historical conversation. "
        "Omit to follow the latest conversation on the Dashboard channel."
    ),
)
@click.option("--task-type", default="agent")
@click.option("--allow-all", is_flag=True, default=False, help="Skip tool approval on agent runs.")
@click.option("--script-lang", default=None, help="python, bash, or powershell.")
@click.option("--script-path", default=None, help="Workspace-relative script path.")
@click.option(
    "--script",
    default=None,
    help="Guard script path relative to the agent workspace; its output gates the run.",
)
@click.option(
    "--script-arg",
    "script_args",
    multiple=True,
    help="Argument passed to the guard script (repeatable; each value is shell-split).",
)
@click.option("--script-timeout", default=60, type=click.IntRange(1, 600), show_default=True)
@click.option(
    "--extra-target",
    "extra_targets",
    multiple=True,
    help="Additional session key that also receives this job's output (repeatable).",
)
@click.option(
    "--script-env",
    "script_env",
    multiple=True,
    help="Environment variable for the guard script, KEY=VALUE (repeatable; never sent to the model).",
)
def create_job(
    agent_id: str | None,
    as_user: str | None,
    trigger: str,
    prompt: str,
    fresh_thread: bool,
    thread_id: str | None,
    task_type: str,
    allow_all: bool,
    script_lang: str | None,
    script_path: str | None,
    script: str | None,
    script_args: tuple[str, ...],
    script_timeout: int,
    script_env: tuple[str, ...],
    extra_targets: tuple[str, ...],
) -> None:
    """Create a cron job."""
    from octop.cli.support.offline_ops import create_cron_offline, resolve_cron_user_id

    if fresh_thread and (thread_id or "").strip():
        raise click.UsageError("--thread cannot be combined with --fresh-thread")

    env: dict[str, str] = {}
    for item in script_env:
        key, sep, value = item.partition("=")
        if not sep or not key.strip():
            raise click.BadParameter(
                f"expected KEY=VALUE, got {item!r}", param_hint="--script-env"
            )
        env[key.strip()] = value

    aid = require_agent(agent_id)
    try:
        uid = resolve_cron_user_id(aid, as_user)
        row = create_cron_offline(
            agent_id=aid,
            user_id=uid,
            trigger=trigger,
            prompt=prompt,
            fresh_thread=fresh_thread,
            task_type=task_type,
            thread_id=thread_id,
            allow_all=allow_all,
            script_lang=script_lang,
            script_source="file" if (script_path or "").strip() else None,
            script_path=script_path,
            script=script,
            script_args=script_args,
            script_timeout=script_timeout,
            script_env=env or None,
            extra_targets=extra_targets,
        )
    except OctopError as exc:
        fail_octop(exc)
    click.echo(_json.dumps(row, indent=2))
    click.echo("hint: restart `octop run` to load new cron jobs into the running server.")


@cron.command("delete")
@click.argument("cron_id")
@click.option("--agent", "agent_id", default=None)
@click.option("--user", "as_user", default=None)
def delete_job(agent_id: str | None, cron_id: str, as_user: str | None) -> None:
    """Delete a cron job."""
    from octop.cli.support.offline_ops import delete_cron_offline, resolve_cron_user_id

    aid = require_agent(agent_id)
    try:
        resolve_cron_user_id(aid, as_user)
        delete_cron_offline(aid, cron_id)
    except OctopError as exc:
        fail_octop(exc)
    click.echo("deleted")


@cron.command("run-now")
@click.argument("cron_id")
@click.option("--agent", "agent_id", default=None)
@click.option("--user", "as_user", default=None)
def run_now(agent_id: str | None, cron_id: str, as_user: str | None) -> None:
    """Run a cron job to completion (embedded server)."""
    from octop.cli.support.embedded_ops import cron_run_now
    from octop.cli.support.offline_ops import resolve_cron_user_id

    aid = require_agent(agent_id)
    try:
        resolve_cron_user_id(aid, as_user)
        cron_run_now(aid, cron_id)
    except OctopError as exc:
        fail_octop(exc)
    except Exception as exc:
        raise click.ClickException(str(exc) or type(exc).__name__) from exc
    click.echo("ok")
