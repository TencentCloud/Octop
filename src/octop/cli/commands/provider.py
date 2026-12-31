"""octop provider commands."""

from __future__ import annotations

import json as _json
import sys
from typing import Any

import click

from octop.cli.support.errors import fail_octop
from octop.infra.errors import OctopError


@click.group()
def provider() -> None:
    """Provider management commands (local DB)."""


@provider.command("list")
def list_providers() -> None:
    """List providers."""
    from rich.console import Console
    from rich.table import Table

    from octop.cli.support.ctx import json_output_enabled
    from octop.cli.support.offline_ops import list_providers_offline

    rows = list_providers_offline()
    if json_output_enabled():
        safe: list[dict[str, Any]] = []
        for p in rows:
            item = dict(p)
            if item.get("api_key"):
                item["api_key"] = "***"
            safe.append(item)
        click.echo(_json.dumps(safe, indent=2))
        return
    table = Table(title="Providers")
    for col in ("id", "name", "display_name", "kind", "enabled"):
        table.add_column(col)
    for p in rows:
        table.add_row(
            str(p.get("id", "")),
            p.get("name", ""),
            p.get("display_name") or "",
            p.get("kind", ""),
            str(bool(p.get("enabled", True))),
        )
    Console(file=sys.stdout).print(table)


@provider.command("create")
@click.option("--name", required=True)
@click.option("--display-name", default=None)
@click.option("--kind", required=True)
@click.option("--base-url", default=None)
@click.option("--api-key", default=None, hide_input=True)
@click.option("--models", "models_json", default=None, help="JSON array of model objects.")
def create(
    name: str,
    display_name: str | None,
    kind: str,
    base_url: str | None,
    api_key: str | None,
    models_json: str | None,
) -> None:
    """Create a provider."""
    models = _json.loads(models_json) if models_json else None
    from octop.cli.support.provider_models import validate_provider_models

    models = validate_provider_models(models, param_hint="--models")
    from octop.cli.support.offline_ops import create_provider_offline

    try:
        row = create_provider_offline(
            name=name,
            kind=kind,
            base_url=base_url,
            api_key=api_key,
            display_name=display_name,
            models=models,
        )
    except ValueError as exc:
        raise click.ClickException(str(exc)) from exc
    except OctopError as exc:
        fail_octop(exc)
    click.echo(_json.dumps(row, indent=2))


@provider.command("delete")
@click.argument("provider_id")
def delete(provider_id: str) -> None:
    """Delete a provider."""
    from octop.cli.support.offline_ops import delete_provider_offline

    try:
        delete_provider_offline(int(provider_id))
    except OctopError as exc:
        fail_octop(exc)
    click.echo("deleted")


@provider.command("test")
@click.argument("provider_id")
@click.option("--model", "model_id", default=None)
def test(provider_id: str, model_id: str | None) -> None:
    """Probe a provider with a one-token ping."""
    from octop.cli.support.embedded_ops import probe_provider

    data = probe_provider(int(provider_id), model_id=model_id)
    if data.get("ok"):
        click.echo(f"ok ({data.get('latency_ms', '?')} ms)")
        return
    click.echo(f"failed: {data.get('error', 'unknown error')}", err=True)
    raise SystemExit(1)
