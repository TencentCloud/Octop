"""Tests for SkillHub skillset normalization into expert templates."""

from __future__ import annotations

import io
import json
import re
import urllib.error
import zipfile
from pathlib import Path
from typing import Any

import pytest

from octop.infra.skills import skillhub_market


def _zip_bytes(files: dict[str, str]) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        for name, content in files.items():
            zf.writestr(name, content)
    return buf.getvalue()


def _has_cjk(text: str) -> bool:
    return bool(re.search(r"[\u3400-\u9fff]", text))


def test_skillhub_manifest_welcome_summarizes_capability() -> None:
    from octop.infra.agents.experts.skillhub_market import (
        SkillHubSkillset,
        _expert_manifest,
    )

    item = SkillHubSkillset(
        slug="media-longform-outline",
        display_name="长篇大纲设计",
        display_name_en="Long-form Outline Design",
        summary="把灵感扩展成可长期连载的长篇大纲。",
        summary_en="Expand ideas into serialization-ready outlines.",
        scene="media",
    )

    manifest = _expert_manifest(item, ["outline"])

    assert manifest["welcome_message"]["zh"] == "把灵感扩展成可长期连载的长篇大纲"
    assert "选下方卡片" not in manifest["welcome_message"]["zh"]
    assert "…" not in manifest["welcome_message"]["zh"]
    assert manifest["welcome_message"]["en"] == ("Expand ideas into serialization-ready outlines")
    assert "Pick a card" not in manifest["welcome_message"]["en"]
    assert manifest["icon_url"] == "/experts/avatars/news-trend.svg"


def test_skillhub_portrait_prefers_upstream_icon_url() -> None:
    from octop.infra.agents.experts.skillhub_market import (
        SkillHubSkillset,
        _expert_manifest,
        skillhub_portrait_url,
    )

    item = SkillHubSkillset(
        slug="healthcare-nursing-plan",
        display_name="护理计划",
        display_name_en="Nursing Plan",
        summary="制定护理计划",
        summary_en="Draft nursing plans",
        scene="healthcare",
        icon_url="https://cdn.skillhub.cn/icons/nursing.png",
    )
    assert skillhub_portrait_url(item) == "https://cdn.skillhub.cn/icons/nursing.png"
    assert _expert_manifest(item, ["nursing"])["icon_url"] == (
        "https://cdn.skillhub.cn/icons/nursing.png"
    )
    assert item.api_dict()["icon_url"] == "https://cdn.skillhub.cn/icons/nursing.png"

    no_icon = SkillHubSkillset(
        slug="healthcare-nursing-plan",
        display_name="护理计划",
        display_name_en="Nursing Plan",
        summary="制定护理计划",
        summary_en="Draft nursing plans",
        scene="healthcare",
    )
    assert skillhub_portrait_url(no_icon) == "/experts/avatars/cvm-ai-doctor.svg"


def test_skillhub_manifest_welcome_keeps_chinese_when_summary_is_english() -> None:
    from octop.infra.agents.experts.skillhub_market import (
        SkillHubSkillset,
        _expert_manifest,
    )

    item = SkillHubSkillset(
        slug="tarot-reading",
        display_name="塔罗占卜",
        display_name_en="Tarot Reading",
        summary=(
            "Cover tarot from crypto-random draw engines to Rider-Waite classics "
            "and rich 13-card spreads."
        ),
        summary_en="Practical tarot draws with classic spreads.",
        scene="mysticism",
    )

    manifest = _expert_manifest(item, ["tarot"])

    assert "Cover tarot" not in manifest["welcome_message"]["zh"]
    assert "…" not in manifest["welcome_message"]["zh"]
    assert manifest["welcome_message"]["zh"] == "提供专业、可落地的专家工作流支持"
    assert manifest["welcome_message"]["en"] == "Practical tarot draws with classic spreads"

    from octop.infra.agents.experts.skillhub_market import (
        SkillHubSkillset,
        _expert_manifest,
    )

    item = SkillHubSkillset(
        slug="tech-test-automation",
        display_name="技术测试自动化",
        display_name_en="Tech Test Automation",
        summary="自动生成测试方案",
        summary_en="Generate test plans",
        scene="tech",
        sub_scene="test-automation",
    )

    manifest = _expert_manifest(item, ["playwright", "pytest"])

    assert manifest["id"] == "tech-test-automation"
    assert manifest["version"] == "1.0.0"
    assert manifest["scene"] == "tech"
    assert manifest["sub_scene"] == "test-automation"
    assert manifest["prompt_files"] == ["SOUL.md"]
    assert manifest["label"]["zh"] == "技术测试自动化专家"
    assert manifest["label"]["en"] == "Tech Test Automation Expert"
    assert len(manifest["quick_prompts"]) == 6
    assert manifest["quick_prompts"][0]["title"]["zh"]
    assert manifest["quick_prompts"][0]["title"]["en"]
    assert "playwright" in manifest["skillhub"]["skill_slugs"]


def test_skillhub_manifest_generates_workflow_quick_prompts() -> None:
    from octop.infra.agents.experts.skillhub_market import (
        SkillHubSkillset,
        _expert_manifest,
    )

    item = SkillHubSkillset(
        slug="media-storyboard-design",
        display_name="分镜设计",
        scene="media",
        content="""# 分镜设计工作流

## 步骤 1：剧本到分镜表格转换（获取层）
- 将剧本文本解析为结构化分镜表格

输出标准分镜表格和拍摄计划。

## 步骤 2：电影感镜头运动设计（获取层）
- 为每个分镜设计镜头运动方案

输出镜头运动设计方案和机位规划。
""",
    )

    manifest = _expert_manifest(item, ["script-to-storyboard"])

    titles_zh = [p["title"]["zh"] for p in manifest["quick_prompts"]]
    assert len(titles_zh) == 6
    assert titles_zh[:2] == [
        "剧本到分镜表格转换",
        "电影感镜头运动设计",
    ]
    assert titles_zh[2:] == [
        "开始处理任务",
        "先制定计划",
        "分析现状",
        "产出结果",
    ]
    assert manifest["quick_prompts"][0]["description"]["zh"] == "生成标准分镜表格和拍摄计划"
    prompt = manifest["quick_prompts"][0]["prompt"]["zh"]
    assert prompt == (
        "请作为「分镜设计专家」，帮我完成「剧本到分镜表格转换」。\n我的情况/目标/材料是：\n"
    )
    assert "按以下方式引导我" not in prompt
    assert "将剧本文本解析为结构化分镜表格" not in prompt
    assert manifest["quick_prompts"][0]["icon_name"] == "video"
    first = manifest["quick_prompts"][0]
    assert first["title"]["en"] == "Workflow step 1"
    assert first["description"]["en"] == "Share context for a ready result"
    assert not _has_cjk(first["title"]["en"])
    assert not _has_cjk(first["description"]["en"])
    assert not _has_cjk(first["prompt"]["en"])
    assert first["prompt"]["en"] == (
        "As the Media Storyboard Design Expert, help me with: Workflow step 1.\n"
        "My context, goals, or materials are:\n"
    )


def test_skillhub_manifest_keeps_up_to_six_workflow_quick_prompts() -> None:
    from octop.infra.agents.experts.skillhub_market import (
        SkillHubSkillset,
        _expert_manifest,
    )

    workflow = "# 工作流\n\n" + "\n\n".join(
        f"## 步骤 {idx}：步骤标题 {idx}（处理层）\n- 执行动作 {idx}\n\n输出交付物 {idx}。"
        for idx in range(1, 11)
    )
    item = SkillHubSkillset(
        slug="demo",
        display_name="演示专家",
        scene="tech",
        content=workflow,
    )

    manifest = _expert_manifest(item, ["demo"])

    assert len(manifest["quick_prompts"]) == 6
    assert manifest["quick_prompts"][0]["title"]["zh"] == "步骤标题 1"
    assert manifest["quick_prompts"][-1]["title"]["zh"] == "步骤标题 6"


def test_skillhub_manifest_defaults_task_examples_without_workflow() -> None:
    from octop.infra.agents.experts.skillhub_market import (
        SkillHubSkillset,
        _expert_manifest,
    )

    item = SkillHubSkillset(
        slug="tech-test-automation",
        display_name="技术测试自动化",
        display_name_en="Tech Test Automation",
        scene="tech",
    )

    manifest = _expert_manifest(item, ["playwright"])
    examples = manifest["task_examples"]

    assert len(examples["zh"]) == 3
    assert len(examples["en"]) == 3
    assert "技术测试自动化专家" in examples["zh"][0]
    assert "09:00" in examples["zh"][0]
    assert "任务创建后立即启用" in examples["zh"][0]
    assert "Tech Test Automation Expert" in examples["en"][0]
    assert "09:00" in examples["en"][0]


def test_skillhub_manifest_generates_workflow_task_examples() -> None:
    from octop.infra.agents.experts.skillhub_market import (
        SkillHubSkillset,
        _expert_manifest,
    )

    item = SkillHubSkillset(
        slug="media-storyboard-design",
        display_name="分镜设计",
        scene="media",
        content="""# 分镜设计工作流

## 步骤 1：剧本到分镜表格转换（获取层）
- 将剧本文本解析为结构化分镜表格

输出标准分镜表格和拍摄计划。

## 步骤 2：电影感镜头运动设计（获取层）
- 为每个分镜设计镜头运动方案

输出镜头运动设计方案和机位规划。
""",
    )

    manifest = _expert_manifest(item, ["script-to-storyboard"])
    examples = manifest["task_examples"]

    assert len(examples["zh"]) == 3
    assert len(examples["zh"]) == len(examples["en"])
    assert examples["zh"][0].startswith("每天「09:00」")
    assert "剧本到分镜表格转换" in examples["zh"][0]
    assert "任务创建后立即启用" in examples["zh"][0]
    assert "电影感镜头运动设计" in examples["zh"][1]
    assert "18:00" in examples["zh"][1]
    assert "enable immediately" in examples["en"][0]
    assert not _has_cjk(examples["en"][0])


def test_skillhub_manifest_keeps_up_to_six_task_examples() -> None:
    from octop.infra.agents.experts.skillhub_market import (
        SkillHubSkillset,
        _expert_manifest,
    )

    workflow = "# 工作流\n\n" + "\n\n".join(
        f"## 步骤 {idx}：步骤标题 {idx}（处理层）\n- 执行动作 {idx}\n\n输出交付物 {idx}。"
        for idx in range(1, 11)
    )
    item = SkillHubSkillset(
        slug="demo",
        display_name="演示专家",
        scene="tech",
        content=workflow,
    )

    examples = _expert_manifest(item, ["demo"])["task_examples"]

    assert len(examples["zh"]) == 6
    assert "步骤标题 1" in examples["zh"][0]
    assert "步骤标题 6" in examples["zh"][-1]


def test_skillhub_api_dict_includes_task_examples_with_content() -> None:
    from octop.infra.agents.experts.skillhub_market import SkillHubSkillset

    item = SkillHubSkillset(
        slug="demo",
        display_name="演示",
        display_name_en="Demo",
        scene="tech",
        content="## 步骤 1：巡检集群\n输出健康报告。",
    )

    preview = item.api_dict(include_content=True)
    listing = item.api_dict()

    assert len(listing["task_examples"]["zh"]) == 3
    assert preview["task_examples"]["zh"][0].startswith("每天「09:00」")
    assert "巡检集群" in preview["task_examples"]["zh"][0]


def test_browse_skillsets_filters_by_scene(monkeypatch) -> None:
    from octop.infra.agents.experts import skillhub_market

    monkeypatch.setattr(
        skillhub_market,
        "_fetch_all_skillsets",
        lambda: [
            skillhub_market.SkillHubSkillset(
                slug="a",
                display_name="A",
                scene="tech",
            ),
            skillhub_market.SkillHubSkillset(
                slug="b",
                display_name="B",
                scene="finance",
            ),
            skillhub_market.SkillHubSkillset(
                slug="c",
                display_name="C",
                scene="tech",
            ),
        ],
    )

    items, scenes = skillhub_market.browse_skillsets(scene="tech")

    assert [item.slug for item in items] == ["a", "c"]
    assert scenes == ["finance", "tech"]


def test_fetch_skillset_uses_detail_endpoint(monkeypatch) -> None:
    from octop.infra.agents.experts import skillhub_market

    calls: list[str] = []

    def fake_json_get(url: str) -> dict[str, object]:
        calls.append(url)
        return {
            "slug": "tech-code-review",
            "displayName": "代码审查",
            "scene": "tech",
            "summary": "review PRs",
        }

    monkeypatch.setattr(skillhub_market, "_http_json_get", fake_json_get)

    monkeypatch.setenv("SKILLSET_ORIGIN", "http://sets.example:9000")
    item = skillhub_market.fetch_skillset("tech-code-review")

    assert item.slug == "tech-code-review"
    assert item.scene == "tech"
    assert calls == ["http://sets.example:9000/api/v1/skillsets/tech-code-review"]


def test_fetch_skillsets_uses_skillhub_pagination(monkeypatch) -> None:
    from octop.infra.agents.experts import skillhub_market

    calls: list[str] = []

    def fake_json_get(url: str) -> dict[str, object]:
        calls.append(url)
        if "page=1" in url:
            return {
                "skillSets": [
                    {"slug": "one", "displayName": "One"},
                    {"slug": "two", "displayName": "Two"},
                ],
                "total": 3,
            }
        return {
            "skillSets": [{"slug": "three", "displayName": "Three"}],
            "total": 3,
        }

    monkeypatch.setattr(skillhub_market, "_SKILLSET_PAGE_SIZE", 2)
    monkeypatch.setattr(skillhub_market, "_skillset_list_cache", None)
    monkeypatch.setattr(skillhub_market, "_skillset_list_cache_at", 0.0)
    monkeypatch.setattr(skillhub_market, "_http_json_get", fake_json_get)

    items = skillhub_market.fetch_skillsets()

    assert [item.slug for item in items] == ["one", "two", "three"]
    assert "page=1" in calls[0]
    assert "pageSize=2" in calls[0]
    assert "page=2" in calls[1]


def test_skillhub_manifest_skill_slugs_are_deduped() -> None:
    from octop.infra.agents.experts.skillhub_market import _manifest_skill_slugs

    manifest = {
        "skillSets": [
            {"skillSlugs": ["alpha", "beta"]},
            {"skillSlugs": ["beta", "gamma"]},
        ]
    }

    assert _manifest_skill_slugs(manifest) == ["alpha", "beta", "gamma"]


def test_parse_skillset_package_prefers_matching_skillsets_prompt() -> None:
    from octop.infra.agents.experts.skillhub_market import _parse_skillset_package

    manifest = {"skillSets": [{"slug": "target", "skillSlugs": ["alpha"]}]}
    package = _zip_bytes(
        {
            "manifest.json": json.dumps(manifest),
            "identify.md": "# Wrong prompt\n",
            "skillsets/other.md": "# Other prompt\n",
            "skillsets/target.md": "# Target workflow\n",
        }
    )

    parsed_manifest, prompt = _parse_skillset_package(
        package,
        skillset_slug="target",
        fallback_content="# Fallback\n",
    )

    assert parsed_manifest == manifest
    assert prompt == "# Target workflow\n"


def test_extract_zip_repairs_invalid_utf8_skill_md(tmp_path: Path) -> None:
    from octop.infra.agents.experts.skillhub_market import _extract_zip

    corrupted = "---\nname: humanizer\n---\n每句 ".encode() + b"\xe2j$" + "15 字\n".encode()
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr("SKILL.md", corrupted)

    target = tmp_path / "skill"
    _extract_zip(buf.getvalue(), target)

    text = (target / "SKILL.md").read_text(encoding="utf-8")
    assert text == "---\nname: humanizer\n---\n每句 ≤15 字\n"


def test_extract_zip_rejects_unrepairable_skill_md(tmp_path: Path) -> None:
    from octop.infra.agents.experts.skillhub_market import (
        SkillHubMarketError,
        SkillHubMarketErrorKind,
        _extract_zip,
    )

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr("SKILL.md", b"---\nname: bad\n---\n\xff\xfe")

    with pytest.raises(SkillHubMarketError) as exc_info:
        _extract_zip(buf.getvalue(), tmp_path / "skill")
    assert exc_info.value.kind == SkillHubMarketErrorKind.PACKAGE_INVALID


def test_parse_skillset_package_uses_identify_for_single_skillset() -> None:
    from octop.infra.agents.experts.skillhub_market import _parse_skillset_package

    manifest = {"skillSlugs": ["alpha"]}
    package = _zip_bytes(
        {
            "manifest.json": json.dumps(manifest),
            "identify.md": "# Single skillset workflow\n",
        }
    )

    _parsed_manifest, prompt = _parse_skillset_package(
        package,
        skillset_slug="target",
        fallback_content="# Fallback\n",
    )

    assert prompt == "# Single skillset workflow\n"


def test_skillhub_dedupes_repeated_frontmatter() -> None:
    from octop.infra.agents.experts.skillhub_market import _dedupe_frontmatter

    text = "---\ntitle: Demo\n---\n---\ntitle: Demo\n---\n# Body\n"

    assert _dedupe_frontmatter(text) == "---\ntitle: Demo\n---\n\n# Body\n"


def test_skillset_from_raw_tolerates_bad_skill_count() -> None:
    from octop.infra.agents.experts.skillhub_market import _skillset_from_raw

    item = _skillset_from_raw(
        {
            "slug": "demo",
            "displayName": "Demo",
            "skillSlugs": ["a", "b"],
            "skillCount": "not-a-number",
        }
    )

    assert item.skill_count == 2


def test_validate_zip_rejects_path_traversal() -> None:
    import io
    import zipfile

    import pytest

    from octop.infra.agents.experts.skillhub_market import (
        SkillHubMarketError,
        SkillHubMarketErrorKind,
        _validate_zip,
    )

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr("../evil.txt", "x")
    with (
        zipfile.ZipFile(io.BytesIO(buf.getvalue())) as zf,
        pytest.raises(SkillHubMarketError) as exc,
    ):
        _validate_zip(zf)
    assert exc.value.kind == SkillHubMarketErrorKind.PACKAGE_INVALID


def test_validate_zip_rejects_too_many_entries(monkeypatch) -> None:
    import io
    import zipfile

    import pytest

    from octop.infra.agents.experts import skillhub_market

    monkeypatch.setattr(skillhub_market, "_MAX_ZIP_ENTRIES", 2)
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr("a.txt", "a")
        zf.writestr("b.txt", "b")
        zf.writestr("c.txt", "c")
    with (
        zipfile.ZipFile(io.BytesIO(buf.getvalue())) as zf,
        pytest.raises(skillhub_market.SkillHubMarketError) as exc,
    ):
        skillhub_market._validate_zip(zf)
    assert exc.value.kind == skillhub_market.SkillHubMarketErrorKind.PACKAGE_TOO_LARGE


def test_fetch_all_skillsets_serves_stale_on_refresh_failure(monkeypatch) -> None:
    from octop.infra.agents.experts import skillhub_market

    cached = [
        skillhub_market.SkillHubSkillset(slug="cached", display_name="Cached"),
    ]
    monkeypatch.setattr(skillhub_market, "_skillset_list_cache", cached)
    monkeypatch.setattr(skillhub_market, "_skillset_list_cache_at", 0.0)
    monkeypatch.setattr(skillhub_market, "_skillset_list_loading", False)

    def boom() -> list[skillhub_market.SkillHubSkillset]:
        raise skillhub_market.SkillHubMarketError(
            "upstream down",
            kind=skillhub_market.SkillHubMarketErrorKind.UPSTREAM_FAILED,
        )

    monkeypatch.setattr(skillhub_market, "_load_all_skillsets_uncached", boom)

    items = skillhub_market._fetch_all_skillsets()
    assert [item.slug for item in items] == ["cached"]


def test_map_skillhub_error_hides_upstream_details() -> None:
    from octop.api.routers.experts import _map_skillhub_error
    from octop.infra.agents.experts.skillhub_market import (
        SkillHubMarketError,
        SkillHubMarketErrorKind,
    )
    from octop.infra.errors import ErrorCode

    err = SkillHubMarketError(
        "SkillHub request failed: https://secret.example/path",
        kind=SkillHubMarketErrorKind.UPSTREAM_FAILED,
    )
    mapped = _map_skillhub_error(err)
    assert mapped.code == ErrorCode.EXPERT_MARKET_FAILED
    assert "secret.example" not in mapped.message
    assert mapped.details["kind"] == "upstream_failed"
    assert "secret.example" not in str(mapped.details.get("reason", ""))


def test_http_get_ssl_urlerror_raises_ssl_kind(monkeypatch) -> None:
    from urllib.error import URLError

    from octop.infra.agents.experts import skillhub_market

    def boom(*_args: object, **_kwargs: object) -> object:
        raise URLError("[SSL: RECORD_LAYER_FAILURE] record layer failure")

    monkeypatch.setattr(skillhub_market, "urlopen", boom)

    with pytest.raises(skillhub_market.SkillHubMarketError) as exc:
        skillhub_market._http_get("https://example.test/x", accept="application/json")
    assert exc.value.kind == skillhub_market.SkillHubMarketErrorKind.SSL_ERROR


def test_map_skillhub_ssl_error() -> None:
    from octop.api.routers.experts import _map_skillhub_error
    from octop.infra.agents.experts.skillhub_market import (
        SkillHubMarketError,
        SkillHubMarketErrorKind,
    )
    from octop.infra.errors import ErrorCode

    mapped = _map_skillhub_error(
        SkillHubMarketError("ssl broken", kind=SkillHubMarketErrorKind.SSL_ERROR)
    )
    assert mapped.code == ErrorCode.SKILLHUB_SSL_FAILED
    assert mapped.details["kind"] == "ssl_error"


def test_map_skillhub_not_found() -> None:
    from octop.api.routers.experts import _map_skillhub_error
    from octop.infra.agents.experts.skillhub_market import (
        SkillHubMarketError,
        SkillHubMarketErrorKind,
    )
    from octop.infra.errors import ErrorCode

    mapped = _map_skillhub_error(
        SkillHubMarketError("missing", kind=SkillHubMarketErrorKind.NOT_FOUND)
    )
    assert mapped.code == ErrorCode.NOT_FOUND


class _Response:
    def __init__(self, payload: dict[str, Any]) -> None:
        self._stream = io.BytesIO(json.dumps(payload).encode())

    def __enter__(self) -> _Response:
        return self

    def __exit__(self, *_args: object) -> None:
        return None

    def read(self, size: int = -1) -> bytes:
        return self._stream.read(size)


def test_fetch_ranking_json_uses_showcase_endpoint(monkeypatch: pytest.MonkeyPatch) -> None:
    seen: dict[str, Any] = {}

    def fake_urlopen(request: Any, timeout: float) -> _Response:
        seen["url"] = request.full_url
        seen["accept"] = request.headers["Accept"]
        seen["timeout"] = timeout
        return _Response({"section": "hot_downloads", "skills": [], "total": 0})

    monkeypatch.setattr(skillhub_market.urllib.request, "urlopen", fake_urlopen)

    result = skillhub_market._fetch_ranking_json(
        "https://api.example.com",
        "hot",
        timeout=7,
    )

    assert result["section"] == "hot_downloads"
    assert seen == {
        "url": "https://api.example.com/api/v1/showcase/hot",
        "accept": "application/json",
        "timeout": 7,
    }


@pytest.mark.asyncio
async def test_fetch_all_returns_partial_results(monkeypatch: pytest.MonkeyPatch) -> None:
    def fake_fetch(
        _host: str,
        ranking_type: str,
        *,
        timeout: float,
    ) -> dict[str, Any]:
        assert timeout == 10
        if ranking_type == "hot":
            raise skillhub_market.SkillHubMarketError("hot unavailable")
        return {"section": ranking_type, "skills": [], "total": 0}

    monkeypatch.setattr(skillhub_market, "_fetch_ranking_json", fake_fetch)

    result = await skillhub_market.fetch_skillhub_rankings("all")

    assert "hot" not in result["rankings"]
    assert result["rankings"]["recommended"]["section"] == "recommended"
    assert result["errors"] == {"hot": "hot unavailable"}


@pytest.mark.asyncio
async def test_fetch_all_raises_timeout_when_every_request_times_out(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def fake_fetch(
        _host: str,
        ranking_type: str,
        *,
        timeout: float,
    ) -> dict[str, Any]:
        raise skillhub_market.SkillHubMarketTimeout(f"{ranking_type} timed out")

    monkeypatch.setattr(skillhub_market, "_fetch_ranking_json", fake_fetch)

    with pytest.raises(
        skillhub_market.SkillHubMarketTimeout,
        match="All SkillHub ranking requests timed out",
    ):
        await skillhub_market.fetch_skillhub_rankings("all")


def test_fetch_ranking_maps_url_timeout(monkeypatch: pytest.MonkeyPatch) -> None:
    def fake_urlopen(_request: Any, timeout: float) -> _Response:
        raise urllib.error.URLError(TimeoutError())

    monkeypatch.setattr(skillhub_market.urllib.request, "urlopen", fake_urlopen)

    with pytest.raises(skillhub_market.SkillHubMarketTimeout):
        skillhub_market._fetch_ranking_json(
            "https://api.example.com",
            "recommended",
            timeout=7,
        )


def test_write_expert_template_adds_missing_skill_frontmatter_fields(tmp_path: Path) -> None:
    import yaml

    from octop.infra.agents.experts.skillhub_market import (
        SkillHubSkillset,
        _write_expert_template,
    )

    item = SkillHubSkillset(
        slug="academic-paper-search",
        display_name="论文检索专家",
        display_name_en="Paper Search Expert",
        summary="检索并整理学术论文",
        summary_en="Search and organize academic papers",
        scene="academic",
    )
    prompt = '---\nscene: "academic"\nsub_scene: "paper-search"\nskills:\n  - deepxiv\n---\n\n# Workflow\nStep 1\n'
    _write_expert_template(
        expert_dir=tmp_path,
        item=item,
        skill_slugs=["deepxiv"],
        skillset_prompt=prompt,
    )
    text = (tmp_path / "skills" / item.slug / "SKILL.md").read_text(encoding="utf-8")
    parts = text.split("---", 2)
    meta = yaml.safe_load(parts[1])
    assert meta == {
        "name": "academic-paper-search",
        "description": "检索并整理学术论文",
        "scene": "academic",
        "sub_scene": "paper-search",
        "skills": ["deepxiv"],
    }
    assert parts[2].strip() == "# Workflow\nStep 1"


def test_ensure_skillset_frontmatter_handles_missing_existing_and_empty() -> None:
    import yaml

    from octop.infra.agents.experts.skillhub_market import (
        SkillHubSkillset,
        _ensure_skillset_skill_frontmatter,
    )

    item = SkillHubSkillset(
        slug="ops-helper",
        display_name="Ops Helper",
        summary='排查: "超时" 与异常',
        scene="tech",
    )

    # No frontmatter at all -> prepends valid YAML with escaped quotes/colons/CJK
    no_fm = _ensure_skillset_skill_frontmatter("# Body only\n", item)
    parts = no_fm.split("---", 2)
    assert yaml.safe_load(parts[1]) == {
        "name": "ops-helper",
        "description": '排查: "超时" 与异常',
    }
    assert parts[2].strip() == "# Body only"

    # Already complete -> untouched verbatim
    complete = "---\nname: custom-name\ndescription: Custom desc\n---\n# Keep\n"
    assert _ensure_skillset_skill_frontmatter(complete, item) == complete

    # Existing empty keys -> populated via YAML re-serialization
    empty_keys = '---\nname: ""\ndescription:\nscene: tech\n---\n# Body\n'
    updated = _ensure_skillset_skill_frontmatter(empty_keys, item)
    meta = yaml.safe_load(updated.split("---", 2)[1])
    assert meta == {
        "name": "ops-helper",
        "description": '排查: "超时" 与异常',
        "scene": "tech",
    }
    assert updated.endswith("\n# Body\n")
