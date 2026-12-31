"""Build a channel approval prompt from a HITL request.

An older ``octop-gateway`` gets the same value shape locally. Its channels
have no native-card entry point, so callers still use the plain-text card.
"""

from __future__ import annotations

import importlib
import re
from dataclasses import dataclass, fields, is_dataclass
from typing import Any, Literal

from octop.i18n.domains.slash import tr
from octop.i18n.domains.tools import tool_display_name
from octop.infra.gateway.hitl.format import (
    extract_questions,
    format_question_fallback_text,
    is_ask_action_requests,
)
from octop.infra.utils.locale import Locale, normalize_locale


def _load_gateway_approval() -> Any:
    """Return the gateway approval module, or None on an older release.

    A direct import plus ``type: ignore`` does not type-check on both the
    published wheel (missing module, so the ignore is unused) and a local
    checkout (module exists, so ``None`` is not assignable).
    """
    try:
        return importlib.import_module("octop_gateway.approval")
    except ImportError:
        return None


_gateway_approval = _load_gateway_approval()

_DETAIL_KEYS = ("command", "cmd", "path", "file_path", "url", "query", "summary")
_QUESTION_REQ_RE = re.compile(r"^(.+)-q([1-9][0-9]*)$")


def parse_prompt_request_id(request_id: str) -> tuple[str, int]:
    """Split a channel prompt id into ``(pending_id, question_index)``.

    Question 1 uses bare ``pending_id`` (index 0); follow-up questions use
    ``{pending_id}-q{n}`` (index ``n - 1``).
    """
    cleaned = request_id.strip()
    match = _QUESTION_REQ_RE.match(cleaned)
    if match:
        return match.group(1), int(match.group(2)) - 1
    return cleaned, 0


def _dataclass_field_names(cls: Any) -> frozenset[str]:
    if is_dataclass(cls):
        return frozenset(f.name for f in fields(cls))
    return frozenset()


@dataclass(frozen=True)
class _ApprovalChoice:
    choice_id: str
    label: str
    style: Literal["primary", "danger", "default"] = "default"
    settled: str = ""
    description: str = ""
    value: str = ""


@dataclass(frozen=True)
class _ApprovalPrompt:
    request_id: str
    kind: Literal["approval", "question"]
    title: str
    body: str
    choices: tuple[_ApprovalChoice, ...] = ()
    ack: str = ""
    reject_ack: str = ""
    number_hint: str = ""
    multi_select: bool = False
    submit_label: str = ""
    fallback_text: str = ""


def build_approval_prompt(
    action_requests: list[dict[str, Any]],
    pending_id: str,
    locale: str | None = None,
    *,
    question_index: int = 0,
) -> Any:
    """Return an ``ApprovalPrompt`` for *action_requests*.

    Title, body, and buttons follow the same locale as the console card.
    """
    ApprovalChoice = getattr(_gateway_approval, "ApprovalChoice", _ApprovalChoice)
    ApprovalPrompt = getattr(_gateway_approval, "ApprovalPrompt", _ApprovalPrompt)

    loc = normalize_locale(locale)
    if is_ask_action_requests(action_requests):
        return _question_prompt(
            action_requests,
            pending_id,
            loc,
            ApprovalChoice,
            ApprovalPrompt,
            question_index=question_index,
        )

    choice_fields = _dataclass_field_names(ApprovalChoice)

    def _approval_choice(
        cid: str,
        label: str,
        style: Literal["primary", "danger", "default"],
        settled: str,
        value: str,
    ) -> Any:
        extra: dict[str, Any] = {"value": value} if "value" in choice_fields else {}
        return ApprovalChoice(cid, label, style, settled, **extra)

    return ApprovalPrompt(
        pending_id,
        "approval",
        tr("hitl.native_title", loc),
        _approval_body(action_requests, loc),
        (
            _approval_choice(
                "approve",
                tr("hitl.native_approve", loc),
                "primary",
                tr("hitl.native_settled_approve", loc),
                f"/approve {pending_id}".strip(),
            ),
            _approval_choice(
                "allow_tools",
                tr("hitl.native_allow_session", loc),
                "default",
                tr("hitl.native_settled_allow_session", loc),
                f"/approve {pending_id} tool".strip(),
            ),
            _approval_choice(
                "allow_all",
                tr("hitl.native_allow_all", loc),
                "default",
                tr("hitl.native_settled_allow_all", loc),
                f"/approve {pending_id} all".strip(),
            ),
            _approval_choice(
                "reject",
                tr("hitl.native_reject", loc),
                "danger",
                tr("hitl.native_settled_reject", loc),
                "/reject",
            ),
        ),
        ack=tr("hitl.approved_ack", loc),
        reject_ack=tr("hitl.rejected_ack", loc),
        number_hint=tr("hitl.native_number_hint", loc),
    )


def _question_prompt(
    action_requests: list[dict[str, Any]],
    pending_id: str,
    loc: Locale,
    choice_type: Any,
    prompt_type: Any,
    *,
    question_index: int = 0,
) -> Any:
    questions = extract_questions(action_requests)
    total = len(questions)
    current = min(max(question_index, 0), total - 1) if total else 0
    question = questions[current] if total else {}
    header = str(question.get("header") or "").strip()
    text = str(question.get("question") or "").strip()
    base_title = header or tr("ask.native_title", loc)
    if total > 1:
        suffix = f" ({current + 1}/{total})"
        title = f"{base_title[: max(1, 80 - len(suffix))]}{suffix}"
    else:
        title = base_title[:80]
    body = text or base_title
    raw_options = question.get("options")
    options: list[Any] = raw_options if isinstance(raw_options, list) else []
    choice_fields = _dataclass_field_names(choice_type)
    prompt_fields = _dataclass_field_names(prompt_type)
    multi_select = bool(question.get("multi_select"))

    choices: list[Any] = []
    for idx, option in enumerate(options):
        if isinstance(option, dict):
            label = str(option.get("label") or option.get("value") or "").strip()
            description = str(option.get("description") or "").strip()
        else:
            label = str(option).strip()
            description = ""
        if not label:
            continue
        settled = tr("ask.native_settled", loc).replace("{answer}", label)
        choice_id = f"opt_{idx}" if "value" in choice_fields else label
        extra_choice: dict[str, Any] = {}
        if "description" in choice_fields:
            extra_choice["description"] = description
        if "value" in choice_fields:
            extra_choice["value"] = label
        choices.append(choice_type(choice_id, label, "primary", settled, **extra_choice))

    request_id = pending_id if current == 0 else f"{pending_id}-q{current + 1}"
    hint_key = "ask.native_multi_hint" if multi_select else "ask.native_number_hint"
    extra_prompt: dict[str, Any] = {}
    if "multi_select" in prompt_fields:
        extra_prompt["multi_select"] = multi_select
    if "submit_label" in prompt_fields:
        extra_prompt["submit_label"] = tr("ask.native_submit", loc)
    if "fallback_text" in prompt_fields:
        extra_prompt["fallback_text"] = format_question_fallback_text(
            questions,
            locale=loc,
            question_index=current,
        )
    return prompt_type(
        request_id,
        "question",
        title,
        body,
        tuple(choices),
        ack=tr("ask.answer_ack", loc),
        reject_ack=tr("ask.answer_ack", loc),
        number_hint=tr(hint_key, loc) if choices else "",
        **extra_prompt,
    )


def _approval_body(action_requests: list[dict[str, Any]], loc: Locale) -> str:
    lines: list[str] = []
    for action in action_requests:
        if not isinstance(action, dict):
            continue
        name = str(action.get("name") or "").strip()
        label = tool_display_name(name, loc) if name else tr("hitl.native_title", loc)
        args = action.get("args")
        detail = ""
        if isinstance(args, dict):
            for key in _DETAIL_KEYS:
                value = args.get(key)
                if isinstance(value, str) and value.strip():
                    detail = value.strip()
                    break
        if not detail:
            description = str(action.get("description") or "").strip()
            if description and description != label:
                detail = description
        lines.append(f"{label}\n{detail}" if detail else label)
    return "\n\n".join(lines) or tr("hitl.native_title", loc)


__all__ = ["build_approval_prompt", "parse_prompt_request_id"]
