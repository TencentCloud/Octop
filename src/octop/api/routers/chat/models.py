"""Pydantic models for dashboard chat (WebSocket turn + REST helpers)."""

from __future__ import annotations

import json
from typing import Any, Literal

from pydantic import BaseModel, Field, JsonValue, field_validator

# Decision types understood by langchain's HumanInTheLoopMiddleware.
_DECISION_TYPES: frozenset[str] = frozenset({"approve", "edit", "reject", "respond"})
# One decision per interrupted tool call; the model cannot fan out further.
_MAX_DECISIONS = 16
_MAX_DECISION_MESSAGE_CHARS = 8000
_MAX_EXTENSIONS_BYTES = 64 * 1024


def _validate_extensions_json(value: JsonValue) -> JsonValue:
    """校验扩展快照是合法 JSON，且紧凑 UTF-8 编码不超过 64 KiB。"""
    try:
        encoded = json.dumps(
            value,
            ensure_ascii=False,
            separators=(",", ":"),
            allow_nan=False,
        ).encode("utf-8")
    except (TypeError, ValueError) as exc:
        raise ValueError("extensions must contain only valid JSON values") from exc
    if len(encoded) > _MAX_EXTENSIONS_BYTES:
        raise ValueError("extensions must be at most 64 KiB as compact UTF-8 JSON")
    return value


class HitlSessionPolicyBody(BaseModel):
    """Dashboard chat bypass for tool approval (does not change global HITL)."""

    mode: Literal["ask", "allow_all", "allow_tools", "smart"] = "ask"
    tools: list[str] = Field(default_factory=list)


class ChatTurnBody(BaseModel):
    """User turn payload — same fields for WebSocket ``user_turn`` and legacy HTTP bodies."""

    messages: list[dict[str, Any]] = Field(
        default_factory=list,
        description="OpenAI-style message list for the turn.",
    )
    extensions: JsonValue = Field(
        default=None,
        description="请求级只读扩展快照；支持任意合法 JSON，紧凑 UTF-8 编码最大 64 KiB。",
    )
    thread_id: str | None = Field(
        default=None,
        description="Existing conversation thread. Omit to reuse or create the dashboard session thread.",
    )
    session_key: str | None = Field(
        default=None,
        description="Dashboard session key. Defaults to the per-user dashboard key for this agent.",
    )
    mcp_servers: list[str] | None = Field(
        default=None,
        description="Connector MCP server names to attach for this request only.",
    )
    knowledge_base_ids: list[str] | None = Field(
        default=None,
        description="Knowledge base ids to retrieve for this request (empty disables defaults).",
    )
    skills: list[str] | None = Field(
        default=None,
        description="Skill names to enable for this request (empty list disables all skills).",
    )
    default_model: str | None = Field(
        default=None,
        description="Model ref override, e.g. `openai/gpt-4o`. Uses the agent default when omitted.",
    )
    reasoning_mode: Literal["auto", "enabled", "disabled"] | None = None
    reasoning_effort: str | None = None
    conversation_mode: Literal["ask", "plan", "craft"] | None = Field(
        default=None,
        description="Turn permission mode: ask (read-only), plan (write plans/*.md), craft (default).",
    )
    session_mode: str | None = Field(
        default=None,
        max_length=64,
        description="ACP session mode id for a managed expert, such as plan or bypassPermissions.",
    )
    hitl_policy: HitlSessionPolicyBody | None = Field(
        default=None,
        description="Thread-scoped tool-approval bypass for this turn (does not change global HITL).",
    )
    target_agent_ids: list[str] | None = Field(
        default=None,
        description="Optional agent ids to involve via @mention (same user only).",
    )
    locale: str | None = Field(
        default=None,
        description="Deprecated — locale is read from the user profile. Ignored when set.",
    )
    text: str | None = Field(default=None, description="Plain-text user message (WS shorthand).")
    delivery: Literal["auto", "steer", "follow_up"] | None = Field(
        default=None,
        description="Send routing: auto (steer while busy), steer, or follow_up (idle-only).",
    )
    client_pending_id: str | None = Field(
        default=None,
        description="Client UUID for mid-turn steer correlation (required while busy).",
    )
    expected_turn_id: str | None = Field(
        default=None,
        description="Active turn_id from turn.started / turn.resumed (required while busy).",
    )

    @field_validator("extensions")
    @classmethod
    def _validate_extensions(cls, value: JsonValue) -> JsonValue:
        return _validate_extensions_json(value)

    @classmethod
    def from_ws_payload(cls, payload: dict[str, Any]) -> ChatTurnBody:
        """Normalize a WebSocket ``user_turn`` frame into :class:`ChatTurnBody`."""
        text = str(payload.get("text") or "").strip()
        messages = payload.get("messages")
        if not isinstance(messages, list) or not messages:
            messages = [{"role": "user", "content": text}] if text else []
        model = payload.get("model") or payload.get("default_model")
        return cls(
            messages=messages,
            thread_id=str(payload["thread_id"]) if payload.get("thread_id") else None,
            session_key=str(payload["session_key"]) if payload.get("session_key") else None,
            mcp_servers=payload.get("mcp_servers")
            if isinstance(payload.get("mcp_servers"), list)
            else None,
            knowledge_base_ids=payload.get("knowledge_base_ids")
            if isinstance(payload.get("knowledge_base_ids"), list)
            else None,
            skills=payload.get("skills")
            if isinstance(payload.get("skills"), list)
            else payload.get("skills"),
            default_model=str(model).strip()
            if isinstance(model, str) and str(model).strip()
            else None,
            reasoning_mode=payload.get("reasoning_mode")
            if payload.get("reasoning_mode") in ("auto", "enabled", "disabled")
            else None,
            reasoning_effort=str(payload["reasoning_effort"]).strip()
            if isinstance(payload.get("reasoning_effort"), str)
            and str(payload["reasoning_effort"]).strip()
            else None,
            conversation_mode=payload.get("conversation_mode")
            if payload.get("conversation_mode") in ("ask", "plan", "craft")
            else None,
            session_mode=str(payload["session_mode"]).strip()
            if isinstance(payload.get("session_mode"), str) and str(payload["session_mode"]).strip()
            else None,
            hitl_policy=payload.get("hitl_policy")
            if isinstance(payload.get("hitl_policy"), dict)
            else None,
            target_agent_ids=(
                [str(x) for x in payload["target_agent_ids"]]
                if isinstance(payload.get("target_agent_ids"), list)
                else None
            ),
            text=text or None,
            delivery=payload.get("delivery")
            if payload.get("delivery") in ("auto", "steer", "follow_up")
            else None,
            client_pending_id=str(payload["client_pending_id"]).strip()
            if isinstance(payload.get("client_pending_id"), str)
            and str(payload["client_pending_id"]).strip()
            else None,
            expected_turn_id=str(payload["expected_turn_id"]).strip()
            if isinstance(payload.get("expected_turn_id"), str)
            and str(payload["expected_turn_id"]).strip()
            else None,
            **({"extensions": payload["extensions"]} if "extensions" in payload else {}),
        )


class UserTurnWsFrame(BaseModel):
    """Inbound WebSocket frame from the dashboard."""

    type: Literal["user_turn", "ping"] = "user_turn"
    text: str | None = None
    session_key: str | None = None
    thread_id: str | None = None
    model: str | None = None
    default_model: str | None = None
    reasoning_mode: Literal["auto", "enabled", "disabled"] | None = None
    reasoning_effort: str | None = None
    conversation_mode: Literal["ask", "plan", "craft"] | None = None
    session_mode: str | None = None
    hitl_policy: HitlSessionPolicyBody | None = None
    mcp_servers: list[str] | None = None
    knowledge_base_ids: list[str] | None = None
    skills: list[str] | None = None
    messages: list[dict[str, Any]] | None = None
    extensions: JsonValue = Field(
        default=None,
        description="请求级只读扩展快照；支持任意合法 JSON，紧凑 UTF-8 编码最大 64 KiB。",
    )
    target_agent_ids: list[str] | None = None
    delivery: Literal["auto", "steer", "follow_up"] | None = None
    client_pending_id: str | None = None
    expected_turn_id: str | None = None

    @field_validator("extensions")
    @classmethod
    def _validate_extensions(cls, value: JsonValue) -> JsonValue:
        return _validate_extensions_json(value)

    def to_ws_payload(self) -> dict[str, Any]:
        """序列化 ``user_turn``，保留嵌套 JSON 及 ``extensions`` 的缺省/显式 null 语义。"""
        payload = self.model_dump(exclude_none=True)
        if "extensions" in self.model_fields_set:
            payload["extensions"] = self.extensions
        return payload

    def to_turn_body(self) -> ChatTurnBody:
        return ChatTurnBody.from_ws_payload(self.to_ws_payload())


class PolishBody(BaseModel):
    text: str
    default_model: str | None = None


class RebindSessionBody(BaseModel):
    thread_id: str


class ForkThreadBody(BaseModel):
    message_id: str | None = Field(
        default=None,
        description="Selected assistant message id from the chat UI (optional with turns locator).",
    )
    content: str | None = Field(
        default=None,
        description="Plain text of that assistant message, used when ids differ.",
    )
    assistant_turns_from_end: int | None = Field(
        default=None,
        ge=1,
        description="1 = latest assistant answer, 2 = second-to-last, … (preferred locator).",
    )


class RenameThreadBody(BaseModel):
    title: str | None = None
    pinned: bool | None = None
    contributed: bool | None = Field(
        default=None,
        description="Share this conversation with other users of the expert.",
    )
    model_ref: str | None = None
    reasoning_mode: Literal["auto", "enabled", "disabled"] | None = None
    reasoning_effort: str | None = None
    conversation_mode: Literal["ask", "plan", "craft"] | None = None
    session_mode: str | None = Field(
        default=None,
        max_length=64,
        description="ACP session mode id for a managed expert.",
    )
    hitl_policy: HitlSessionPolicyBody | None = None


class HitlResumeBody(BaseModel):
    thread_id: str = Field(..., description="Conversation thread awaiting approval.")
    decisions: list[dict[str, Any]] = Field(
        ...,
        min_length=1,
        max_length=_MAX_DECISIONS,
        description=(
            'Human decisions, e.g. [{"type": "approve"}], '
            '[{"type": "reject", "message": "..."}] or '
            '[{"type": "respond", "message": "<answer>"}].'
        ),
    )
    hitl_policy: HitlSessionPolicyBody | None = Field(
        default=None,
        description="Optional thread-scoped tool-approval bypass applied before resume.",
    )
    pending_id: str | None = Field(
        default=None,
        description="Approval card to resume. Required when several cards are open.",
    )

    @field_validator("decisions")
    @classmethod
    def _validate_decisions(cls, value: list[dict[str, Any]]) -> list[dict[str, Any]]:
        """Reject malformed decisions before they reach the agent graph.

        ``respond``/``reject`` messages are injected into the model context
        verbatim, so their payload is validated here rather than downstream.
        """
        for decision in value:
            kind = decision.get("type")
            if kind not in _DECISION_TYPES:
                msg = f"unsupported decision type: {kind!r}"
                raise ValueError(msg)
            if kind == "edit" and not isinstance(decision.get("edited_action"), dict):
                msg = "edit decision requires an 'edited_action' object"
                raise ValueError(msg)
            message = decision.get("message")
            if kind == "respond" and (not isinstance(message, str) or not message.strip()):
                msg = "respond decision requires a non-empty 'message'"
                raise ValueError(msg)
            if message is not None:
                if not isinstance(message, str):
                    msg = "decision 'message' must be a string"
                    raise ValueError(msg)
                if len(message) > _MAX_DECISION_MESSAGE_CHARS:
                    msg = f"decision 'message' exceeds {_MAX_DECISION_MESSAGE_CHARS} characters"
                    raise ValueError(msg)
        return value
