"""Interactive answers keep their source in history and send only prose to IM."""

from __future__ import annotations

from unittest.mock import MagicMock

import pytest
from octop_gateway.models import TextContent

from octop.i18n import tr
from octop.infra.gateway.hitl.coordinator import HitlStreamContext
from octop.infra.gateway.process.interactive_answers import ChannelAnswer
from octop.infra.gateway.process.stream_project import project_resume_stream, project_stream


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
@pytest.mark.parametrize("channel", ["telegram", "cli", "mcp", "dashboard"])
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
