"""Channel approval cards follow the same locale as the console."""

from __future__ import annotations

from octop.infra.gateway.hitl.approval_prompt import (
    build_approval_prompt,
    parse_prompt_request_id,
)


def test_chinese_approval_matches_console_copy() -> None:
    prompt = build_approval_prompt(
        [{"name": "execute", "args": {"command": "ls"}}],
        "pend1",
        "zh",
    )
    assert prompt is not None
    assert prompt.title == "需要确认这次操作"
    assert [choice.label for choice in prompt.choices] == ["批准", "本会话允许", "放通所有", "拒绝"]
    assert [choice.choice_id for choice in prompt.choices] == [
        "approve",
        "allow_tools",
        "allow_all",
        "reject",
    ]
    assert [choice.settled for choice in prompt.choices] == [
        "已批准",
        "已本会话允许",
        "已放通所有",
        "已拒绝",
    ]
    assert "执行指令" in prompt.body
    assert "ls" in prompt.body


def test_managed_permission_shows_its_command() -> None:
    prompt = build_approval_prompt(
        [
            {
                "name": "Bash",
                "description": "Bash",
                "args": {"summary": "Bash", "command": "ps aux | head"},
            }
        ],
        "pend1",
        "zh",
    )
    assert prompt is not None
    assert "ps aux | head" in prompt.body
    assert [choice.choice_id for choice in prompt.choices] == [
        "approve",
        "allow_tools",
        "allow_all",
        "reject",
    ]


def test_open_question_does_not_ask_for_a_number() -> None:
    prompt = build_approval_prompt(
        [
            {
                "name": "ask_user_question",
                "args": {
                    "questions": [
                        {
                            "header": "猜城市",
                            "question": "你们那儿现在热不热？穿什么衣服出门？",
                        }
                    ]
                },
            }
        ],
        "pend-ask",
        "zh",
    )
    assert prompt is not None
    assert prompt.title == "猜城市"
    assert prompt.body == "你们那儿现在热不热？穿什么衣服出门？"
    assert prompt.choices == ()
    assert prompt.number_hint == ""


def test_choice_question_keeps_the_number_hint() -> None:
    prompt = build_approval_prompt(
        [
            {
                "name": "ask_user_question",
                "args": {
                    "questions": [
                        {
                            "header": "城市",
                            "question": "更像哪一种？",
                            "options": [{"label": "海边"}, {"label": "山城"}],
                        }
                    ]
                },
            }
        ],
        "pend-ask",
        "zh",
    )
    assert prompt is not None
    assert [choice.label for choice in prompt.choices] == ["海边", "山城"]
    assert [choice.choice_id for choice in prompt.choices] == ["opt_0", "opt_1"]
    assert [choice.value for choice in prompt.choices] == ["海边", "山城"]
    assert prompt.number_hint == "直接回复编号或内容即可"
    assert prompt.submit_label == "提交"
    assert "1. 海边" in prompt.fallback_text
    assert "2. 山城" in prompt.fallback_text


def test_multi_select_question_prompt_carries_descriptions_and_fallback() -> None:
    prompt = build_approval_prompt(
        [
            {
                "name": "ask_user_question",
                "args": {
                    "questions": [
                        {
                            "header": "特产",
                            "question": "有哪些特色美食？",
                            "multi_select": True,
                            "options": [
                                {"label": "火锅", "description": "麻辣鲜香"},
                                {"label": "早茶", "description": "虾饺烧麦"},
                            ],
                        }
                    ]
                },
            }
        ],
        "pend-ms",
        "en",
    )
    assert prompt.multi_select is True
    assert prompt.submit_label == "Submit"
    assert [choice.description for choice in prompt.choices] == ["麻辣鲜香", "虾饺烧麦"]
    assert "1. 火锅 — 麻辣鲜香" in prompt.fallback_text
    assert "Multi-select" in prompt.fallback_text


def test_parse_prompt_request_id() -> None:
    assert parse_prompt_request_id("pend1") == ("pend1", 0)
    assert parse_prompt_request_id("pend1-q2") == ("pend1", 1)
    assert parse_prompt_request_id("pend1-q10") == ("pend1", 9)


def test_multi_question_prompt_uses_question_index_and_unique_request_id() -> None:
    actions = [
        {
            "name": "ask_user_question",
            "args": {
                "questions": [
                    {
                        "header": "音乐",
                        "question": "平时用哪个听歌？",
                        "options": [{"label": "QQ 音乐"}, {"label": "网易云"}],
                    },
                    {
                        "header": "天气",
                        "question": "现在热不热？",
                        "options": [{"label": "很热"}, {"label": "凉爽"}],
                    },
                ]
            },
        }
    ]
    first = build_approval_prompt(actions, "pend-ask", "zh", question_index=0)
    second = build_approval_prompt(actions, "pend-ask", "zh", question_index=1)

    assert first.request_id == "pend-ask"
    assert first.title == "音乐 (1/2)"
    assert [c.label for c in first.choices] == ["QQ 音乐", "网易云"]

    assert second.request_id == "pend-ask-q2"
    assert second.title == "天气 (2/2)"
    assert second.body == "现在热不热？"
    assert [c.label for c in second.choices] == ["很热", "凉爽"]


def test_english_approval_uses_english_buttons() -> None:
    prompt = build_approval_prompt(
        [{"name": "execute", "args": {"command": "ls"}}],
        "pend1",
        "en",
    )
    assert prompt is not None
    assert prompt.title == "Confirm this action"
    assert [choice.label for choice in prompt.choices] == [
        "Approve",
        "Allow tool",
        "Allow all",
        "Reject",
    ]
    assert [choice.settled for choice in prompt.choices] == [
        "Approved",
        "This tool",
        "Allow all",
        "Rejected",
    ]
