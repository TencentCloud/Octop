"""Service validation tests for the Octop Agent MCP Gateway."""

from __future__ import annotations

import pytest

from octop.i18n import tr
from octop.infra.agent_mcp.service import AgentMcpGatewayService


async def test_mcp_filters_only_the_response_and_preserves_approval_and_usage() -> None:
    async def chunks():
        yield {"type": "token", "content": "<octop-artifact><p>42</p>"}
        yield {"type": "delta", "text": "</octop-artifact> Total 42"}
        yield {"type": "usage", "usage": {"tokens": 12}}
        yield {"type": "hitl_required", "request": {"pending_id": "pause"}}

    result = await AgentMcpGatewayService._collect_result(
        chunks(), expert_id="expert", thread_id="thread", locale="en"
    )
    assert result["response"] == tr("channel.interactive_answer", "en") + "\nTotal 42"
    assert result["status"] == "approval_required"
    assert result["approval"]["pending_id"] == "pause"
    assert result["usage"] == {"tokens": 12}


@pytest.mark.parametrize(
    ("decision", "message"),
    [
        ({"type": "edit"}, "edited_action"),
        ({"type": "respond", "message": " "}, "non-empty"),
        ({"type": "reject", "message": 7}, "must be a string"),
    ],
)
def test_validate_decisions_rejects_malformed_payloads(
    decision: dict[str, object], message: str
) -> None:
    with pytest.raises(ValueError, match=message):
        AgentMcpGatewayService._validate_decisions([decision])


def test_validate_decisions_accepts_supported_payloads() -> None:
    decisions = [
        {"type": "approve"},
        {"type": "edit", "edited_action": {"name": "safe_tool"}},
        {"type": "reject", "message": "not allowed"},
        {"type": "respond", "message": "use the staging environment"},
    ]
    assert AgentMcpGatewayService._validate_decisions(decisions) == decisions
