"""Validation for dashboard chat request models."""

from __future__ import annotations

import json

import pytest
from pydantic import ValidationError

from octop.api.routers.chat.models import ChatTurnBody, HitlResumeBody, UserTurnWsFrame


def _body(decisions: list[dict]) -> HitlResumeBody:
    return HitlResumeBody(thread_id="thr1", decisions=decisions)


def test_user_turn_accepts_smart_hitl_policy() -> None:
    frame = UserTurnWsFrame.model_validate(
        {
            "type": "user_turn",
            "thread_id": "thr_01M955KYZA1F6J4W092SVFNHEQ",
            "text": "列出工作区文件",
            "hitl_policy": {"mode": "smart"},
        }
    )
    assert frame.hitl_policy is not None
    assert frame.hitl_policy.mode == "smart"


@pytest.mark.parametrize("model_type", [ChatTurnBody, UserTurnWsFrame])
@pytest.mark.parametrize(
    "extensions",
    [
        {"context": {"name": "华东站点", "values": [1, True, None]}},
        [{"name": "温度", "value": 26.5}],
        "任意字符串",
        42,
        3.14,
        True,
        {},
    ],
    ids=["nested-object", "array", "string", "integer", "float", "boolean", "empty-object"],
)
def test_turn_extensions_accept_arbitrary_json(
    model_type: type[ChatTurnBody] | type[UserTurnWsFrame],
    extensions: object,
) -> None:
    turn = model_type(extensions=extensions)
    assert turn.extensions == extensions


def test_turn_extensions_distinguish_missing_from_explicit_null() -> None:
    missing = ChatTurnBody.from_ws_payload({"text": "hello"})
    explicit = ChatTurnBody.from_ws_payload({"text": "hello", "extensions": None})

    assert "extensions" not in missing.model_fields_set
    assert "extensions" in explicit.model_fields_set
    assert explicit.extensions is None

    missing_frame = UserTurnWsFrame(text="hello")
    explicit_frame = UserTurnWsFrame(text="hello", extensions=None)
    missing_payload = missing_frame.to_ws_payload()
    explicit_payload = explicit_frame.to_ws_payload()
    assert "extensions" not in missing_payload
    assert "extensions" in explicit_payload
    assert explicit_payload["extensions"] is None

    missing_from_frame = missing_frame.to_turn_body()
    explicit_from_frame = explicit_frame.to_turn_body()
    assert "extensions" not in missing_from_frame.model_fields_set
    assert "extensions" in explicit_from_frame.model_fields_set
    assert explicit_from_frame.extensions is None
    assert "extensions" not in json.loads(missing_from_frame.model_dump_json(exclude_unset=True))
    assert json.loads(explicit_from_frame.model_dump_json(exclude_unset=True))["extensions"] is None


def test_user_turn_ws_payload_preserves_nested_unicode_extensions() -> None:
    extensions = {
        "context": {
            "name": "华东站点",
            "description": None,
            "values": [{"label": "温度", "value": 26.5}, {"label": None}, True, None],
        }
    }
    frame = UserTurnWsFrame(text="hello", extensions=extensions)
    payload = frame.to_ws_payload()
    assert payload["extensions"] == extensions
    assert frame.to_turn_body().extensions == extensions


@pytest.mark.parametrize("model_type", [ChatTurnBody, UserTurnWsFrame])
def test_turn_extensions_enforce_compact_utf8_size_limit(
    model_type: type[ChatTurnBody] | type[UserTurnWsFrame],
) -> None:
    at_limit = "x" * (64 * 1024 - 2)
    assert model_type(extensions=at_limit).extensions == at_limit
    with pytest.raises(ValidationError, match="64 KiB"):
        model_type(extensions=at_limit + "x")


@pytest.mark.parametrize("model_type", [ChatTurnBody, UserTurnWsFrame])
@pytest.mark.parametrize(
    "extensions",
    [float("nan"), float("inf"), float("-inf"), {"nested": [float("nan")]}],
    ids=["nan", "infinity", "negative-infinity", "nested-nan"],
)
def test_turn_extensions_reject_non_standard_json_numbers(
    model_type: type[ChatTurnBody] | type[UserTurnWsFrame],
    extensions: object,
) -> None:
    with pytest.raises(ValidationError, match="valid JSON"):
        model_type(extensions=extensions)


class TestAccepted:
    def test_approve(self) -> None:
        assert _body([{"type": "approve"}]).decisions[0]["type"] == "approve"

    def test_reject_with_message(self) -> None:
        assert _body([{"type": "reject", "message": "no"}]).decisions[0]["message"] == "no"

    def test_reject_without_message(self) -> None:
        assert _body([{"type": "reject"}]).decisions[0]["type"] == "reject"

    def test_respond(self) -> None:
        assert (
            _body([{"type": "respond", "message": "PostgreSQL"}]).decisions[0]["message"]
            == "PostgreSQL"
        )

    def test_edit(self) -> None:
        decision = {"type": "edit", "edited_action": {"name": "execute", "args": {}}}
        assert _body([decision]).decisions[0]["type"] == "edit"

    def test_multiple_decisions(self) -> None:
        assert len(_body([{"type": "approve"}, {"type": "approve"}]).decisions) == 2


class TestRejected:
    def test_empty_decisions(self) -> None:
        with pytest.raises(ValidationError):
            _body([])

    def test_unknown_type(self) -> None:
        with pytest.raises(ValidationError, match="unsupported decision type"):
            _body([{"type": "detonate"}])

    def test_missing_type(self) -> None:
        with pytest.raises(ValidationError, match="unsupported decision type"):
            _body([{"message": "hi"}])

    def test_respond_without_message(self) -> None:
        with pytest.raises(ValidationError, match="non-empty 'message'"):
            _body([{"type": "respond"}])

    def test_respond_with_blank_message(self) -> None:
        with pytest.raises(ValidationError, match="non-empty 'message'"):
            _body([{"type": "respond", "message": "   "}])

    def test_edit_without_edited_action(self) -> None:
        with pytest.raises(ValidationError, match="edited_action"):
            _body([{"type": "edit"}])

    def test_non_string_message(self) -> None:
        with pytest.raises(ValidationError, match="must be a string"):
            _body([{"type": "reject", "message": 42}])

    def test_oversized_message(self) -> None:
        with pytest.raises(ValidationError, match="exceeds"):
            _body([{"type": "respond", "message": "x" * 8001}])

    def test_too_many_decisions(self) -> None:
        with pytest.raises(ValidationError):
            _body([{"type": "approve"}] * 17)
