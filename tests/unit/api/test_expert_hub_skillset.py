"""Skill-package market keeps only portal cards that are skillsets."""

from __future__ import annotations

import pytest

from octop.api.routers import experts as experts_router
from octop.infra.agents.experts.skillhub_market import (
    SkillHubMarketError,
    SkillHubMarketErrorKind,
)
from octop.infra.errors import ErrorCode, OctopError


def _card(slug: str, scene: str) -> dict[str, str]:
    return {"slug": slug, "scene": scene}


async def test_expert_hub_without_skillset_keeps_the_full_catalog(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def fail_skillsets() -> set[str]:
        raise AssertionError("skillset catalog should stay unused")

    def fake_list(
        q: str,
        scene: str,
        *,
        only_slugs: set[str] | None = None,
    ) -> tuple[list[dict[str, str]], list[str]]:
        del q, scene
        assert only_slugs is None
        return [_card("wechat-ops", "tech"), _card("writing", "content-creation")], [
            "content-creation",
            "tech",
        ]

    monkeypatch.setattr(experts_router, "skillset_slugs", fail_skillsets)
    monkeypatch.setattr(experts_router, "list_market_experts", fake_list)
    monkeypatch.setattr(experts_router, "featured_expert_template_ids", lambda: frozenset())

    body = await experts_router.list_expert_hub(_=None)
    assert [item["slug"] for item in body["items"]] == ["wechat-ops", "writing"]


async def test_expert_hub_skillset_keeps_matching_slugs(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def fake_list(
        q: str,
        scene: str,
        *,
        only_slugs: set[str] | None = None,
    ) -> tuple[list[dict[str, str]], list[str]]:
        del q, scene
        assert only_slugs == {"writing"}
        return [_card("writing", "content-creation")], ["content-creation"]

    monkeypatch.setattr(experts_router, "skillset_slugs", lambda: {"writing"})
    monkeypatch.setattr(experts_router, "list_market_experts", fake_list)
    monkeypatch.setattr(experts_router, "featured_expert_template_ids", lambda: frozenset())

    body = await experts_router.list_expert_hub(skillset=True, _=None)
    assert [item["slug"] for item in body["items"]] == ["writing"]
    assert body["scenes"] == ["content-creation"]


async def test_expert_hub_skillset_maps_catalog_failure(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def fail_skillsets() -> set[str]:
        raise SkillHubMarketError(
            "skillset list down",
            kind=SkillHubMarketErrorKind.UPSTREAM_FAILED,
        )

    monkeypatch.setattr(experts_router, "skillset_slugs", fail_skillsets)

    with pytest.raises(OctopError) as raised:
        await experts_router.list_expert_hub(skillset=True, _=None)
    assert raised.value.code == ErrorCode.EXPERT_MARKET_FAILED
