"""Build a channel approval prompt from a HITL request.

An older ``octop-gateway`` gets the same value shape locally. Its channels
have no native-card entry point, so callers still use the plain-text card.
"""

from __future__ import annotations

import importlib
from dataclasses import dataclass
from typing import Any, Literal

from octop.i18n.domains.slash import tr
from octop.i18n.domains.tools import tool_display_name
from octop.infra.gateway.hitl.format import extract_questions, is_ask_action_requests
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


@dataclass(frozen=True)
class _ApprovalChoice:
    choice_id: str
    label: str
    style: Literal["primary", "danger", "default"] = "default"
    settled: str = ""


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


def build_approval_prompt(
    action_requests: list[dict[str, Any]],
    pending_id: str,
    locale: str | None = None,
) -> Any:
    """Return an ``ApprovalPrompt`` for *action_requests*.

    Title, body, and buttons follow the same locale as the console card.
    """
    ApprovalChoice = getattr(_gateway_approval, "ApprovalChoice", _ApprovalChoice)
    ApprovalPrompt = getattr(_gateway_approval, "ApprovalPrompt", _ApprovalPrompt)

    loc = normalize_locale(locale)
    if is_ask_action_requests(action_requests):
        return _question_prompt(action_requests, pending_id, loc, ApprovalChoice, ApprovalPrompt)

    return ApprovalPrompt(
        pending_id,
        "approval",
        tr("hitl.native_title", loc),
        _approval_body(action_requests, loc),
        (
            ApprovalChoice(
                "approve",
                tr("hitl.native_approve", loc),
                "primary",
                tr("hitl.native_settled_approve", loc),
            ),
            ApprovalChoice(
                "allow_tools",
                tr("hitl.native_allow_session", loc),
                "default",
                tr("hitl.native_settled_allow_session", loc),
            ),
            ApprovalChoice(
                "allow_all",
                tr("hitl.native_allow_all", loc),
                "default",
                tr("hitl.native_settled_allow_all", loc),
            ),
            ApprovalChoice(
                "reject",
                tr("hitl.native_reject", loc),
                "danger",
                tr("hitl.native_settled_reject", loc),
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
) -> Any:
    questions = extract_questions(action_requests)
    question = questions[0] if questions else {}
    header = str(question.get("header") or "").strip()
    text = str(question.get("question") or "").strip()
    title = header or tr("ask.native_title", loc)
    body = text or title
    raw_options = question.get("options")
    options: list[Any] = raw_options if isinstance(raw_options, list) else []
    choices: list[Any] = []
    for option in options:
        if isinstance(option, dict):
            label = str(option.get("label") or option.get("value") or "").strip()
        else:
            label = str(option).strip()
        if label:
            settled = tr("ask.native_settled", loc).replace("{answer}", label)
            choices.append(choice_type(label, label, "primary", settled))
    return prompt_type(
        pending_id,
        "question",
        title[:80],
        body,
        tuple(choices),
        ack=tr("ask.answer_ack", loc),
        reject_ack=tr("ask.answer_ack", loc),
        number_hint=tr("ask.native_number_hint", loc),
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


__all__ = ["build_approval_prompt"]
