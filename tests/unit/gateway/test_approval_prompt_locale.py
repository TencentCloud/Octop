"""Channel approval cards follow the same locale as the console."""

from __future__ import annotations

from octop.infra.gateway.hitl.approval_prompt import build_approval_prompt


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
