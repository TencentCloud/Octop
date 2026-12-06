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

    # Clearing display_name via "" or None removes only that key and keeps existing extra metadata.
    cleared = merge_provider_display_name_extra(updated, "")
    assert cleared is not None
    parsed_cleared = json.loads(cleared)
    assert parsed_cleared == {"stream_usage": True, "default_model": "gpt-4o"}
    assert resolve_provider_display_name(parsed_cleared) is None
    assert merge_provider_display_name_extra(updated, None) == cleared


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


def test_patch_extra_json_preserves_display_name_and_validates_chars_and_length() -> None:
    """extra_json-only PATCH preserves stored display_name; invalid whitespace/controls fail."""
    from pydantic import ValidationError

    from octop.api.routers.providers import ProviderCreateBody

    body = ProviderPatchBody(extra_json=json.dumps({"purpose": "chat"}))
    updates = _provider_patch_updates(
        body,
        current_extra_json=json.dumps({"display_name": "Keep Me", "stream_usage": True}),
    )
    assert json.loads(updates["extra_json"]) == {
        "purpose": "chat",
        "display_name": "Keep Me",
    }

    # Surrounding spaces are accepted as long as stripped length <= 100.
    valid_padded = ProviderCreateBody(
        name="p1",
        kind="openai",
        display_name="  " + ("a" * 100) + "  ",
    )
    assert valid_padded.display_name == "a" * 100

    for bad in ("   ", "\nfoo", "bar\t", "x" * 101):
        with pytest.raises(ValidationError):
            ProviderCreateBody(name="p1", kind="openai", display_name=bad)
        with pytest.raises(ValidationError):
            ProviderPatchBody(extra_json=json.dumps({"display_name": bad}))


@pytest.mark.asyncio
async def test_display_name_exposed_in_resolved_groups_kb_and_cli(tmp_path) -> None:
    """display_name appears in resolved models, group catalog, KB options, and CLI commands."""
    from click.testing import CliRunner

    from octop.api.routers.knowledge_bases import (
        embedding_options,
        graph_options,
        ocr_options,
        rerank_options,
    )
    from octop.cli.commands.models import models as models_cli
    from octop.cli.commands.provider import provider as provider_cli
    from octop.infra.agents.providers.resolved import list_resolved_models
    from octop.infra.users.groups import _model_catalog

    chat_prov = SimpleNamespace(
        id=1,
        name="openai-prod",
        kind="openai",
        base_url="https://api.openai.com/v1",
        api_key="sk-1",
        enabled=True,
        extra_json=json.dumps({"display_name": "Corporate OpenAI"}),
        get_models=lambda: [
            {
                "id": "gpt-4o",
                "name": "GPT-4o",
                "enabled": True,
                "input": ["text", "image"],
            },
            {
                "id": "rerank-1",
                "name": "Rerank 1",
                "enabled": True,
                "task": "rerank",
            },
        ],
    )
    emb_prov = SimpleNamespace(
        id=2,
        name="emb-prod",
        kind="openai",
        base_url="https://emb.example/v1",
        api_key="sk-2",
        enabled=True,
        extra_json=json.dumps({"purpose": "embedding", "display_name": "Shared Embedding"}),
        get_models=lambda: [{"id": "text-3", "name": "Text 3", "enabled": True, "embedding": True}],
    )

    resolved = list_resolved_models([chat_prov, emb_prov])
    assert resolved[0]["provider_name"] == "openai-prod"
    assert resolved[0]["provider_display_name"] == "Corporate OpenAI"

    labels, usable = _model_catalog(
        SimpleNamespace(provider_repo=SimpleNamespace(list_all=lambda: [chat_prov]))
    )
    assert "openai-prod/gpt-4o" in usable
    assert labels["openai-prod/gpt-4o"] == "GPT-4o · Corporate OpenAI"

    server = SimpleNamespace(
        services=SimpleNamespace(
            provider_repo=SimpleNamespace(list_all=lambda: [chat_prov, emb_prov])
        )
    )
    emb_res = await embedding_options(all_onnx=False, server=server, _admin=None)  # type: ignore[arg-type]
    ocr_res = await ocr_options(server=server, _admin=None)  # type: ignore[arg-type]
    rerank_res = await rerank_options(server=server, _admin=None)  # type: ignore[arg-type]
    graph_res = await graph_options(server=server, _admin=None)  # type: ignore[arg-type]
    assert emb_res["remote"][0]["provider_display_name"] == "Shared Embedding"
    assert ocr_res["remote"][0]["provider_display_name"] == "Corporate OpenAI"
    assert rerank_res["providers"][0]["provider_display_name"] == "Corporate OpenAI"
    assert graph_res["remote"][0]["provider_display_name"] == "Corporate OpenAI"

    # CLI tests via mocked offline_ops.
    runner = CliRunner()
    created: dict[str, object] = {}

    def _fake_create(**kwargs: object) -> dict[str, object]:
        created.update(kwargs)
        return {"id": 1, "name": kwargs["name"], "display_name": kwargs["display_name"]}

    with pytest.MonkeyPatch.context() as mp:
        mp.setattr("octop.cli.support.offline_ops.create_provider_offline", _fake_create)
        mp.setattr(
            "octop.cli.support.offline_ops.list_providers_offline",
            lambda: [
                {
                    "id": 1,
                    "name": "p1",
                    "display_name": "Friendly",
                    "kind": "openai",
                    "enabled": True,
                }
            ],
        )
        mp.setattr(
            "octop.cli.support.offline_ops.list_resolved_models_offline",
            lambda: [
                {
                    "provider_name": "p1",
                    "provider_display_name": "Friendly",
                    "model": "m1",
                    "reasoning": False,
                }
            ],
        )
        res_create = runner.invoke(
            provider_cli,
            ["create", "--name", "p1", "--display-name", "Friendly", "--kind", "openai"],
        )
        assert res_create.exit_code == 0, res_create.output
        assert created["display_name"] == "Friendly"

        res_list = runner.invoke(provider_cli, ["list"])
        assert res_list.exit_code == 0 and "Friendly" in res_list.output
        res_models = runner.invoke(models_cli, ["list"])
        assert res_models.exit_code == 0 and "Friendly" in res_models.output
