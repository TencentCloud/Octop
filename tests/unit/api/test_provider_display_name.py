"""Targeted tests for #3258: editable provider display_name stored in extra_json."""

from __future__ import annotations

import json
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest

from octop.api.routers.providers import (
    ProviderPatchBody,
    _patch_requires_provider_rehydrate,
    _provider_patch_updates,
    _row_to_dict,
    admin_patch_provider,
)
from octop.infra.agents.providers.store import (
    merge_provider_display_name_extra,
    resolve_provider_display_name,
)


def test_merge_and_resolve_provider_display_name_preserves_other_extra_keys() -> None:
    initial = json.dumps({"stream_usage": True, "default_model": "gpt-4o"})
    updated = merge_provider_display_name_extra(initial, "  Corporate OpenAI  ")
    assert updated is not None
    parsed = json.loads(updated)
    assert parsed == {
        "stream_usage": True,
        "default_model": "gpt-4o",
        "display_name": "Corporate OpenAI",
    }
    assert resolve_provider_display_name(parsed) == "Corporate OpenAI"

    # Clearing display_name removes only that key and keeps existing extra metadata.
    cleared = merge_provider_display_name_extra(updated, "   ")
    assert cleared is not None
    parsed_cleared = json.loads(cleared)
    assert parsed_cleared == {"stream_usage": True, "default_model": "gpt-4o"}
    assert resolve_provider_display_name(parsed_cleared) is None


def test_provider_patch_display_name_only_does_not_rehydrate_or_touch_api_key() -> None:
    body = ProviderPatchBody(display_name="My OpenAI Mirror")
    assert _patch_requires_provider_rehydrate(body) is False

    updates = _provider_patch_updates(
        body,
        current_extra_json=json.dumps({"purpose": "chat"}),
    )
    assert "api_key" not in updates
    assert json.loads(updates["extra_json"]) == {
        "purpose": "chat",
        "display_name": "My OpenAI Mirror",
    }


@pytest.mark.asyncio
async def test_admin_patch_provider_updates_display_name_keeping_immutable_name() -> None:
    stored = SimpleNamespace(
        id=1,
        name="openai-prod",
        kind="openai",
        base_url="https://api.openai.com/v1",
        api_key="sk-secret",
        extra_json=json.dumps({"stream_usage": True}),
        note=None,
        enabled=True,
        get_models=lambda: [],
    )

    def _update(pid: int, **kwargs: object) -> None:
        assert pid == 1
        if "extra_json" in kwargs:
            stored.extra_json = kwargs["extra_json"]  # type: ignore[assignment]

    provider_repo = MagicMock()
    provider_repo.get.return_value = stored
    provider_repo.update.side_effect = _update

    on_changed = AsyncMock()
    server = SimpleNamespace(
        services=SimpleNamespace(
            provider_repo=provider_repo,
            agent_repo=MagicMock(),
            settings_repo=MagicMock(),
            repos=SimpleNamespace(
                user_group_repo=MagicMock(),
                user_group_member_repo=MagicMock(),
                resource_group_grant_repo=MagicMock(),
            ),
        ),
        app_runtime=SimpleNamespace(
            agent_registry=SimpleNamespace(on_provider_changed=on_changed),
        ),
    )

    result = await admin_patch_provider(
        1,
        ProviderPatchBody(display_name="OpenAI Primary"),
        _=None,
        server=server,
    )
    assert result["name"] == "openai-prod"
    assert result["display_name"] == "OpenAI Primary"
    assert result["api_key"] is None
    assert result["api_key_set"] is True
    on_changed.assert_not_awaited()

    # Clearing display_name resets it to None while keeping immutable name intact.
    cleared = await admin_patch_provider(
        1,
        ProviderPatchBody(display_name=None),
        _=None,
        server=server,
    )
    assert cleared["name"] == "openai-prod"
    assert cleared["display_name"] is None
    assert _row_to_dict(stored)["display_name"] is None
