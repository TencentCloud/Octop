"""Interactive answers keep their source in history and send only prose to IM."""

from __future__ import annotations

import base64
import io
import json
from itertools import pairwise
from unittest.mock import MagicMock

import pytest
from octop_gateway.models import ImageContent, TextContent
from PIL import Image

from octop.i18n import tr
from octop.infra.gateway.hitl.coordinator import HitlStreamContext
from octop.infra.gateway.process.chart_preview import _ticks, _x_ticks
from octop.infra.gateway.process.interactive_answers import ChannelAnswer
from octop.infra.gateway.process.interactive_views import MAX_SOURCE, conversation_link, read_view
from octop.infra.gateway.process.stream_project import (
    StreamProjectionState,
    project_resume_stream,
    project_stream,
)
from octop.infra.utils.llm_text import strip_thinking


@pytest.mark.parametrize(
    "block",
    [
        '```a2ui\n{"createSurface":{}}\n```',
        "```A2UI\n{}\n```",
        "~~~Octop-Artifact Example\n<p>42</p>\n~~~",
        "   ~~~octop-artifact Budget\r\n<script>run()</script>\r\n~~~~",
        '<octop-artifact title="Budget" type="text/html">\n<p>42</p></octop-artifact>',
        "<octop-artifact><p>42</p></octop-artifact>",
    ],
)
def test_channel_hides_split_views_and_notifies_once(block: str) -> None:
    source = f"净收入 42 元。\n{block}\n{block}\n下一场周五举行。"
    for width in (1, 3, 17, len(source)):
        answer = ChannelAnswer("zh")
        sent = "".join(answer.feed(source[i : i + width]) for i in range(0, len(source), width))
        assert sent + answer.finish() == (
            "净收入 42 元。\n" + tr("channel.interactive_answer", "zh") + "\n下一场周五举行。"
        )


@pytest.mark.parametrize(
    "source",
    [
        "Use `a2ui` or `<octop-artifact>` here.",
        "```html\n<div>Example</div>\n```\n```json\n{}\n```",
        "````md\n```a2ui\n{}\n```\n<octop-artifact>example</octop-artifact>\n````",
        "    ```a2ui\n    {}\n    ```",
        "  <octop-artifact type='text/plain'>Example</octop-artifact>",
        "~~~a2ui-example\n{}\n~~~",
        "Line 1\r\n\r\n  Line 2\n`code`",
    ],
)
def test_channel_preserves_ordinary_markdown(source: str) -> None:
    answer = ChannelAnswer("en")
    assert "".join(answer.feed(char) for char in source) + answer.finish() == source


@pytest.mark.parametrize("line_break", ["", "\n"])
def test_keep_summary_after_tag(line_break: str) -> None:
    source = f"<octop-artifact>hidden{line_break}</octop-artifact> 以上为汇总\n下周继续。"
    answer = ChannelAnswer("zh")
    assert "".join(answer.feed(c) for c in source) + answer.finish() == (
        tr("channel.interactive_answer", "zh") + "\n以上为汇总\n下周继续。"
    )


def test_incomplete_view_never_flushes_source() -> None:
    answer = ChannelAnswer("en")
    assert answer.feed("Revenue rose") == "Revenue rose"
    assert answer.feed(" 8%.\n``") == " 8%.\n"
    assert answer.feed("`a2ui\n{") == tr("channel.interactive_answer", "en") + "\n"
    assert answer.feed('"updateComponents":[') == ""
    assert answer.finish() == ""


@pytest.mark.parametrize("resume", [False, True])
@pytest.mark.parametrize("channel", ["telegram", "cli", "mcp", "dashboard", "custom"])
async def test_projected_view_preserves_history(channel: str, resume: bool) -> None:
    manager = MagicMock()
    history = MagicMock()
    ctx = HitlStreamContext("thread", "agent", 1, "session", channel)
    source = "Report ready.\n```octop-artifact Report\n<p>Data</p>\n```"

    async def chunks():
        for char in source:
            yield {"type": "token", "content": char}

    if resume:
        manager.resume_hitl.return_value = chunks()
        events = project_resume_stream(
            manager, "agent", "thread", [], history_tracker=history, locale="en", hitl_ctx=ctx
        )
    else:
        manager.stream.return_value = chunks()
        events = project_stream(
            manager, "agent", {}, history_tracker=history, locale="en", hitl_ctx=ctx
        )
    sent = "".join(
        [
            part.text
            async for event in events
            for part in event.content
            if isinstance(part, TextContent)
        ]
    )
    expected = "Report ready.\n" + tr("channel.interactive_answer", "en") + "\n"
    assert sent == (source if channel == "dashboard" else expected)
    assert "".join(call.args[0]["content"] for call in history.observe.call_args_list) == source


async def test_view_after_tool_does_not_continue_previous_prose() -> None:
    async def chunks():
        yield {"type": "token", "content": "Checking"}
        yield {"type": "tool_call_chunk", "name": "read_file"}
        yield {"type": "token", "content": "```a2ui\n{}\n```"}

    manager = MagicMock()
    manager.stream.return_value = chunks()
    events = project_stream(manager, "agent", {}, locale="en")
    sent = [
        part.text
        async for event in events
        for part in event.content
        if isinstance(part, TextContent)
    ]
    assert sent == ["Checking", tr("channel.interactive_answer", "en") + "\n"]


def _report() -> str:
    create = {
        "version": "1.0",
        "createSurface": {
            "surfaceId": "sales",
            "catalogId": "urn:octop:ui:1",
            "dataModel": {"secret": "PRIVATE", "sales": []},
            "components": [
                {
                    "id": "root",
                    "component": "Column",
                    "children": ["name", "sum", "chart", "field"],
                },
                {"id": "name", "component": "Text", "text": "周报"},
                {"id": "sum", "component": "Metric", "label": "订单", "value": 34},
                {
                    "id": "field",
                    "component": "TextField",
                    "label": "email",
                    "value": {"@path": "/secret"},
                },
                {
                    "id": "other",
                    "component": "Metric",
                    "label": "hidden",
                    "value": {"@path": "/secret"},
                },
                {
                    "id": "chart",
                    "component": "Chart",
                    "kind": "line",
                    "x": "day",
                    "y": "订单",
                    "rows": {"@path": "/sales"},
                },
            ],
        },
    }
    update = {
        "version": "1.0",
        "updateDataModel": {
            "surfaceId": "sales",
            "path": "/sales",
            "value": [
                {"day": "周一", "订单": 12},
                {"day": "周二", "订单": None},
                {"day": "周三", "订单": 22},
            ],
        },
    }
    return "```a2ui\n" + json.dumps(create) + "\n" + json.dumps(update) + "\n```"


@pytest.mark.parametrize("width", [1, 13, 4096])
@pytest.mark.parametrize("native", [False, True])
def test_orphan_marker_removes_private_preview_and_explains_missing_view(
    width: int, native: bool
) -> None:
    answer = ChannelAnswer("zh", link="https://example.org/session/one", native_link=native)
    source = "Private\n" + _report() + "\nDraft.</think>每天 40 杯。"
    text = "".join(answer.feed(source[i : i + width]) for i in range(0, len(source), width))
    assert strip_thinking(text + answer.finish()) == (
        "每天 40 杯。\n\n" + tr("channel.view_unavailable", "zh")
    )
    assert not answer.chart and not answer.pending_link


def test_hidden_chart_does_not_prevent_later_visible_view() -> None:
    answer = ChannelAnswer("en", link="https://example.org/session/one", native_link=True)
    text = answer.feed("<think>\n" + _report() + "\n</think>\nReport\n" + _report())
    assert strip_thinking(text + answer.finish()) == "Report"
    assert answer.chart and answer.pending_link == "https://example.org/session/one"


def test_preview_keeps_weekday_labels_and_spaces_dense_ticks() -> None:
    assert _x_ticks([64] * 7, 740 / 7) == list(range(7))
    assert _x_ticks([32], 740) == [0]
    for count in (7, 31, 500):
        step = 740 / count
        ticks = _x_ticks([130] * count, step)
        assert ticks[0] == 0 and ticks[-1] == count - 1
        assert all((b - a) * step >= 146 for a, b in pairwise(ticks))


def test_chart_ticks_keep_observations_and_choose_simple_intervals() -> None:
    assert _ticks(19.6, 23.9) == [19, 20, 21, 22, 23, 24]
    assert _ticks(-4.5, 3.3) == [-6, -4, -2, 0, 2, 4]
    assert _ticks(7, 7) == [7]
    assert _ticks(0, 5e-324) == [0, 5e-324]
    assert _ticks(-1e308, 1e308) == [-1e308, 1e308]


async def test_direct_follow_up_restores_chart_without_forwarding_state() -> None:
    manager, repo = MagicMock(), MagicMock()
    repo.recent_json.return_value = [json.dumps({"data": {"content": _report()}})]
    ctx = HitlStreamContext("thread", "a", 1, "a:telegram:peer:dm", "telegram", "dm")
    patch = {
        "version": "1.0",
        "updateDataModel": {"surfaceId": "sales", "path": "/sales/2/订单", "value": 51},
    }

    async def chunks():
        for c in "```a2ui\n" + json.dumps(patch) + "\n```":
            yield {"type": "token", "content": c}

    manager.stream.return_value = chunks()
    stream = project_stream(
        manager,
        "a",
        {},
        locale="zh",
        hitl_ctx=ctx,
        projection_state=StreamProjectionState(message_repo=repo),
    )
    parts = [p async for ev in stream for p in ev.content]
    text = "".join(p.text for p in parts if isinstance(p, TextContent))
    assert (
        "周三 51" in text
        and "PRIVATE" not in text
        and any(isinstance(p, ImageContent) for p in parts)
    )
    repo.recent_json.assert_called_once_with("thread", roles=["ai", "assistant"], limit=24)


def test_bare_artifact_title_never_leaks_markup() -> None:
    answer = ChannelAnswer("zh")
    result = (
        answer.feed("<octop-artifact A4 纸折叠>\n<script>example()</script>\n</octop-artifact>")
        + answer.finish()
    )
    assert "A4 纸折叠" in result and "script" not in result and "example" not in result


@pytest.mark.parametrize("channel", ["feishu", "qq", "weixin", "telegram", "custom"])
@pytest.mark.parametrize("chat_type", ["dm", "group"])
async def test_report_projection_for_im(channel: str, chat_type: str) -> None:
    source = _report()
    manager, history = MagicMock(), MagicMock()
    manager.octop_config.public_base_url = "https://chat.example.org"
    ctx = HitlStreamContext("thr_123", "a", 1, f"a:{channel}:peer:{chat_type}", channel, chat_type)

    async def chunks():
        for char in source:
            yield {"type": "token", "content": char}

    manager.stream.return_value = chunks()
    events = project_stream(manager, "a", {}, locale="zh", history_tracker=history, hitl_ctx=ctx)
    projected = [event async for event in events]
    parts = [part for event in projected for part in event.content]
    links = [
        event.metadata["private_link"]["url"]
        for event in projected
        if "private_link" in event.metadata
    ]
    text = "".join(p.text for p in parts if isinstance(p, TextContent))
    assert "周报\n订单  34" in text and "周一 12 → 周三 22" in text
    assert "PRIVATE" not in text and "createSurface" not in text
    if chat_type == "dm" and channel != "custom":
        url = "https://chat.example.org/session/thr_123"
        assert text.count(url) + links.count(url) == 1
    else:
        assert not links and "https://" not in text and "thr_123" not in text
    images = [part for part in parts if isinstance(part, ImageContent)]
    assert "".join(c.args[0]["content"] for c in history.observe.call_args_list) == source
    if channel == "custom":
        assert not images and text.count(tr("channel.interactive_answer", "zh")) == 1
        return
    assert len(images) == 1 and images[0].alt_text == "订单"
    with Image.open(io.BytesIO(base64.b64decode(images[0].data))) as image:
        assert image.format == "PNG" and image.size == (960, 480)
        image.verify()


def test_form_summary_shows_only_visible_literal_field_names() -> None:
    create = {
        "surfaceId": "signup",
        "catalogId": "urn:octop:ui:1",
        "dataModel": {"email": "PRIVATE", "show": False},
        "components": [
            {"id": "root", "component": "Column", "children": ["email", "name", "extra"]},
            {
                "id": "email",
                "component": "TextField",
                "label": "邮箱",
                "value": {"@path": "/email"},
            },
            {"id": "name", "component": "TextField", "label": {"@path": "/email"}},
            {
                "id": "extra",
                "component": "CheckBox",
                "label": "隐藏选项",
                "visibleWhen": {"value": {"@path": "/show"}, "equals": True},
            },
        ],
    }
    source = json.dumps({"version": "1.0", "createSurface": create})
    answer = ChannelAnswer("zh")
    text = answer.feed("```a2ui\n" + source + "\n```") + answer.finish()
    assert text.strip() == (
        tr("channel.view_fields", "zh", labels="邮箱")
        + "\n"
        + tr("channel.interactive_answer", "zh")
    )


def test_board_summary_keeps_counts_without_row_details() -> None:
    create = {
        "surfaceId": "board",
        "catalogId": "urn:octop:ui:1",
        "dataModel": {
            "tasks": [
                {"label": "A", "status": "Open", "detail": "PRIVATE"},
                {"label": "B", "status": "Done"},
                {"label": "C", "status": "Open"},
            ]
        },
        "components": [{"id": "root", "component": "Kanban", "rows": {"@path": "/tasks"}}],
    }
    source = json.dumps({"version": "1.0", "createSurface": create})
    view = read_view("a2ui", "", source, "en")
    assert view and view.summary == tr("channel.view_items", "en", count=3) + " · Open 2 · Done 1"


@pytest.mark.parametrize(
    "origin",
    [
        None,
        "",
        "http://chat.example.org",
        "https://127.0.0.1",
        "https://127.1",
        "https://localhost",
        "https://10.0.0.1",
        "https://dev.internal",
        "https://user:password@example.org",
        "https://example.org/path",
        "https://example.org?token=secret",
        "https://[::1]",
    ],
)
def test_no_private_links(origin: object) -> None:
    assert not conversation_link(origin, "thread")


@pytest.mark.parametrize("chat_type", ["group", None])
async def test_session_key_alone_cannot_enable_a_private_link(chat_type: str | None) -> None:
    manager = MagicMock()
    manager.octop_config.public_base_url = "https://chat.example.org"
    ctx = HitlStreamContext("thr_123", "a", 1, "a:telegram:peer:dm", "telegram", chat_type)

    async def chunks():
        yield {"type": "token", "content": "```octop-artifact Report\n<main>42</main>\n```"}

    manager.stream.return_value = chunks()
    events = project_stream(manager, "a", {}, locale="en", hitl_ctx=ctx)
    parts = [part async for event in events for part in event.content]
    text = "".join(p.text for p in parts if isinstance(p, TextContent))
    assert text.strip() == "Report\n" + tr("channel.interactive_answer", "en")


async def test_preview_failure_preserves_text(monkeypatch: pytest.MonkeyPatch) -> None:
    from octop.infra.gateway.process import chart_preview

    monkeypatch.setattr(chart_preview, "chart_preview", MagicMock(side_effect=ValueError))
    manager = MagicMock()
    ctx = HitlStreamContext("thread", "a", 1, "a:telegram:peer:group", "telegram", "group")

    async def chunks():
        yield {"type": "token", "content": _report()}

    manager.stream.return_value = chunks()
    events = project_stream(manager, "a", {}, locale="zh", hitl_ctx=ctx)
    parts = [part async for event in events for part in event.content]
    assert all(isinstance(p, TextContent) for p in parts)
    assert "周一 12 → 周三 22" in "".join(p.text for p in parts)


@pytest.mark.parametrize(
    "actual,expected,visible",
    [(0, False, False), (True, 1, False), (True, True, True), (1, 1.0, True)],
)
def test_conditions_match_dashboard_strict_equality(
    actual: object, expected: object, visible: bool
) -> None:
    source = json.dumps(
        {
            "version": "1.0",
            "createSurface": {
                "surfaceId": "info",
                "catalogId": "urn:octop:ui:1",
                "dataModel": {"value": actual},
                "components": [
                    {
                        "id": "root",
                        "component": "Text",
                        "text": "details",
                        "visibleWhen": {"value": {"path": "/value"}, "equals": expected},
                    }
                ],
            },
        }
    )
    view = read_view("a2ui", "", source, "en")
    assert view and ("details" in view.summary) == visible


def test_fallback_titles_and_explicit_summaries() -> None:
    answer = ChannelAnswer("en")
    assert (answer.feed("Net total 34\n" + _report()) + answer.finish()).strip() == (
        "Net total 34\n" + tr("channel.interactive_answer", "en")
    )
    answer = ChannelAnswer("en")
    result = answer.feed('<octop-artifact title="Report"><script>never()</script></octop-artifact>')
    assert result + answer.finish() == "Report\n" + tr("channel.interactive_answer", "en")
    assert answer.chart is None


def test_large_unclosed_or_invalid_views_do_not_emit_data() -> None:
    invalid_surface = _report().split("\n", 1)[1].rsplit("\n", 1)[0].replace("sales", "secret", 1)
    for payload in ("{", "x" * (MAX_SOURCE + 1), invalid_surface):
        answer = ChannelAnswer("en")
        source = "```a2ui\n" + payload + "\n```"
        text = answer.feed(source) + answer.finish()
        assert text.strip() == tr("channel.interactive_answer", "en")
        assert answer.chart is None


def test_preview_uses_only_the_default_tab_and_survives_missing_fonts(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from octop.infra.gateway.process import chart_preview

    monkeypatch.setattr(chart_preview, "_cjk_font", lambda: None)
    messages = [json.loads(line) for line in _report().splitlines()[1:-1]]
    components = messages[0]["createSurface"]["components"]
    components[0] = {
        "id": "root",
        "component": "Tabs",
        "tabs": [{"title": "Info", "child": "summary"}, {"title": "More", "child": "other"}],
    }
    components.extend(
        [
            {"id": "summary", "component": "Column", "children": ["note", "chart"]},
            {"id": "note", "component": "Callout", "title": "Report", "text": "Ready"},
        ]
    )
    next(node for node in components if node["id"] == "chart")["kind"] = "bar"
    view = read_view("a2ui", "", json.dumps(messages), "en")
    assert view and view.chart and view.chart.kind == "bar"
    assert view.summary == "Report\nReady\n订单  周一 12 → 周三 22"
    preview = chart_preview.chart_preview(view.chart)
    assert preview.alt_text == "订单" and preview.mime_type == "image/png"


def test_array_updates_and_deletion_preserve_wire_data() -> None:
    messages = [json.loads(line) for line in _report().splitlines()[1:-1]]

    def update(path: str, **kwargs: object) -> dict[str, object]:
        return {"version": "1.0", "updateDataModel": {"surfaceId": "sales", "path": path, **kwargs}}

    messages.extend([update("/sales/0/订单", value=-5), update("/sales/1")])
    view = read_view("a2ui", "", json.dumps(messages), "zh")
    assert view and view.chart and view.data == messages
    assert view.chart.points == [("周一", -5), ("周三", 22)]
    for bad in [update("/sales/900"), update("/__proto__"), update("/bad", value=float("nan"))]:
        assert not read_view("a2ui", "", json.dumps([*messages, bad]), "zh")
    messages.append({"version": "1.0", "deleteSurface": {"surfaceId": "sales"}})
    view = read_view("a2ui", "", json.dumps(messages), "zh")
    assert view and view.data == messages and not view.summary and not view.chart
