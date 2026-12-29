"""Interactive setup for an empty local installation."""

import json
import os

import click

from octop.i18n import tr
from octop.infra.agents.workspace.dir import workspace_dir_from_config_json
from octop.infra.db.services import SharedServices
from octop.infra.users.password import hash_password, validate_password_policy
from octop.infra.utils.locale import normalize_locale
from octop.infra.utils.ulid import new_ulid


def first_run(services: SharedServices) -> None:
    locale = normalize_locale(os.getenv("LC_ALL") or os.getenv("LANG"))

    def label(key: str) -> str:
        return tr(f"code_cli.setup.{key}", locale)

    fresh = not services.user_repo.count()
    if fresh:
        click.echo(label("welcome"))
        username = click.prompt(label("username"), default="admin").strip()
        if not username:
            raise click.ClickException(label("username"))
        password = click.prompt(label("password"), hide_input=True, confirmation_prompt=True)
        validate_password_policy(password)
    provider = None
    if not services.provider_repo.list_all():
        kind = click.prompt(
            label("protocol"),
            type=click.Choice(["openai", "anthropic", "ollama"]),
            default="openai",
        )
        endpoint = click.prompt(
            label("url"),
            default={
                "ollama": "http://localhost:11434/v1",
                "openai": "https://api.openai.com/v1",
                "anthropic": "https://api.anthropic.com",
            }[kind],
        ).strip()
        if not endpoint:
            raise click.ClickException(label("url"))
        key = (
            "ollama"
            if kind == "ollama"
            else click.prompt(label("key"), hide_input=True, default="-", show_default=False)
        )
        model = click.prompt(label("model")).strip()
        if not model:
            raise click.ClickException(label("model"))
        provider = (kind, endpoint, key, model)
    if fresh:
        owner = services.user_repo.create(
            username=username, role="admin", password_hash=hash_password(password), locale=locale
        )
        create_coder(services, owner)
    if provider:
        kind, endpoint, key, model = provider
        services.provider_repo.create(
            name=kind,
            kind=kind,
            base_url=endpoint,
            api_key="local" if key == "-" else key,
            models_json=json.dumps([{"id": model, "name": model}]),
        )
        services.settings_repo.set_active_model(kind, model)


def create_coder(services: SharedServices, owner: int) -> str:
    aid = new_ulid()
    workspace_dir_from_config_json(None, paths=services.paths, agent_id=aid, ensure=True)
    services.agent_repo.create(agent_id=aid, user_id=owner, name="Coder")
    return aid
