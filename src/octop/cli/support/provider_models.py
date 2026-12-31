"""Shared model-collection validation for provider creation commands."""

from __future__ import annotations

from typing import Any

import click


def validate_provider_models(value: object, *, param_hint: str) -> list[dict[str, Any]] | None:
    """Match the API's nullable object-array shape without changing model fields."""
    if value is None:
        return None
    if not isinstance(value, list) or any(not isinstance(model, dict) for model in value):
        from octop.cli.support.db import resolve_cli_locale
        from octop.i18n import tr

        raise click.BadParameter(
            tr("agents.cli.provider_models_invalid", resolve_cli_locale()), param_hint=param_hint
        )
    return value
