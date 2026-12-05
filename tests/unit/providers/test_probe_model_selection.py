"""Model selection for the provider "test connection" probe (issue #3330).

The dashboard's lightning button posts to ``/api/admin/providers/{id}/test``
without ``model_id``. The server used to probe ``models[0]`` no matter whether
that entry had already been switched off, so a provider whose first entry was a
retired upstream model failed the probe with that stale model's error even
though usable models were enabled.

``enabled`` is optional in ``models_json`` (older rows never wrote it), so an
absent flag must keep the entry usable instead of skipping it.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from octop.infra.agents.providers.probe import _probe_model_id


@dataclass
class _Row:
    models: list[dict[str, Any]]

    def get_models(self) -> list[dict[str, Any]]:
        return self.models


def test_explicit_model_id_wins_even_when_disabled() -> None:
    row = _Row([{"id": "gpt-4o-mini", "enabled": True}, {"id": "retired", "enabled": False}])
    assert _probe_model_id(row, "retired") == "retired"


def test_skips_a_disabled_first_entry() -> None:
    row = _Row(
        [
            {"id": "mimo-v2.5", "enabled": False},
            {"id": "deepseek-v3", "enabled": True},
        ]
    )
    assert _probe_model_id(row, None) == "deepseek-v3"


def test_entries_without_the_enabled_flag_stay_usable() -> None:
    row = _Row([{"id": "legacy-model"}])
    assert _probe_model_id(row, None) == "legacy-model"


def test_falls_back_to_the_first_entry_when_every_model_is_disabled() -> None:
    row = _Row([{"id": "a", "enabled": False}, {"id": "b", "enabled": False}])
    assert _probe_model_id(row, None) == "a"


def test_ignores_entries_without_an_id() -> None:
    row = _Row([{"id": "", "enabled": True}, {"id": "kept", "enabled": True}])
    assert _probe_model_id(row, None) == "kept"


def test_defaults_when_the_provider_has_no_models() -> None:
    assert _probe_model_id(_Row([]), None) == "gpt-4o-mini"


def test_provider_without_get_models_falls_back_to_the_default() -> None:
    assert _probe_model_id(object(), None) == "gpt-4o-mini"
