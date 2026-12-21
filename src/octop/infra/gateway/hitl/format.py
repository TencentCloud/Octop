"""Format HITL approval cards for IM channels."""

from __future__ import annotations

import json
import re
import string
from typing import Any

from octop.i18n import tool_display_name, tr
from octop.infra.utils.locale import Locale, normalize_locale

# Tool whose HITL interrupt is a question for the user rather than an approval.
ASK_USER_TOOL_NAME = "ask_user_question"

# Option keys shown in IM cards: a) b) c) d)
_OPTION_KEYS = string.ascii_lowercase

# `1`, `a`, `opt_0`, `1,3`, `a c`, `b、d`, `opt_0; opt_2` — a pure selection reply.
_SELECTION_RE = re.compile(r"^(?:opt_[0-9]+|[0-9a-z]+)(?:[,，、;/\s]+(?:opt_[0-9]+|[0-9a-z]+))*$")


def normalize_hitl_request(raw: Any) -> dict[str, Any]:
    """Unwrap LangGraph ``Interrupt`` envelopes so ``action_requests`` is top-level.

    LangGraph v2 streams interrupts as ``{"value": HITLRequest, "id": "..."}``
    (or a dict that still has ``value`` after ``model_dump``). Hosts that look
    for top-level ``action_requests`` would otherwise register an empty pause.
    """
    current: Any = raw
    for _ in range(3):
        if not isinstance(current, dict):
            return raw if isinstance(raw, dict) else {}
        if isinstance(current.get("action_requests"), list):
            return current
        nested = current.get("value")
        if isinstance(nested, dict):
            current = nested
            continue
        break
    return raw if isinstance(raw, dict) else {}


def _parse_action_args(raw: Any) -> dict[str, Any]:
    if isinstance(raw, dict):
        return raw
    if isinstance(raw, str) and raw.strip():
        try:
            parsed = json.loads(raw)
        except ValueError:
            return {}
        return parsed if isinstance(parsed, dict) else {}
    return {}


def parse_action_requests(raw: dict[str, Any]) -> list[dict[str, Any]]:
    requests = normalize_hitl_request(raw).get("action_requests")
    if not isinstance(requests, list):
        return []
    out: list[dict[str, Any]] = []
    for item in requests:
        if not isinstance(item, dict):
            continue
        name = str(item.get("name") or "tool")
        args = _parse_action_args(item.get("args"))
        description = item.get("description")
        row: dict[str, Any] = {"name": name, "args": args}
        if isinstance(description, str) and description.strip():
            row["description"] = description.strip()
        out.append(row)
    return out


def parse_review_configs(raw: dict[str, Any]) -> list[dict[str, Any]] | None:
    configs = normalize_hitl_request(raw).get("review_configs")
    if not isinstance(configs, list):
        return None
    out = [c for c in configs if isinstance(c, dict)]
    return out or None


def is_ask_action_requests(action_requests: list[dict[str, Any]]) -> bool:
    """True when this HITL pause is an ``ask_user_question`` interrupt."""
    return any(isinstance(a, dict) and a.get("name") == ASK_USER_TOOL_NAME for a in action_requests)


def extract_questions(action_requests: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Pull the normalized ``questions`` list out of an ask action request."""
    for action in action_requests:
        if not isinstance(action, dict) or action.get("name") != ASK_USER_TOOL_NAME:
            continue
        args = action.get("args")
        if not isinstance(args, dict):
            continue
        raw = args.get("questions")
        if isinstance(raw, str) and raw.strip():
            from octop.infra.utils.llm_text import loads_llm_json  # noqa: PLC0415

            try:
                parsed = loads_llm_json(raw)
            except ValueError:
                continue
            raw = parsed
        if not isinstance(raw, list):
            continue
        return [q for q in raw if isinstance(q, dict)]
    return []


def _options_of(question: dict[str, Any]) -> list[dict[str, Any]]:
    raw = question.get("options")
    if not isinstance(raw, list):
        return []
    return [o for o in raw if isinstance(o, dict)]


def _format_args(args: dict[str, Any], *, limit: int = 400) -> str:
    try:
        text = json.dumps(args, ensure_ascii=False, indent=2)
    except TypeError:
        text = str(args)
    if len(text) > limit:
        return text[: limit - 3] + "..."
    return text


def format_hitl_card(
    record_action_requests: list[dict[str, Any]],
    *,
    pending_id: str,
    locale: str | Locale,
) -> str:
    """Render the IM card for a paused turn (approval or question)."""
    if is_ask_action_requests(record_action_requests):
        return format_ask_card(
            extract_questions(record_action_requests),
            pending_id=pending_id,
            locale=locale,
        )
    loc = normalize_locale(str(locale))
    lines = [
        tr("slash.hitl.card_title", loc),
        "",
        tr("slash.hitl.card_intro", loc),
        "",
    ]
    for idx, action in enumerate(record_action_requests, start=1):
        name = str(action.get("name") or "tool")
        label = tool_display_name(name, loc)
        args = action.get("args")
        if not isinstance(args, dict):
            args = {}
        args_text = _format_args(args)
        lines.append(tr("slash.hitl.action_line", loc, index=idx, name=label))
        if args_text.strip() and args_text.strip() != "{}":
            lines.append(f"```\n{args_text}\n```")
        desc = action.get("description")
        if isinstance(desc, str) and desc.strip():
            lines.append(desc.strip())
        lines.append("")
    lines.extend(
        [
            tr("slash.hitl.card_footer", loc),
            tr("slash.hitl.card_pending_id", loc, pending_id=pending_id),
        ]
    )
    return "\n".join(lines).strip()


def format_ask_card(
    questions: list[dict[str, Any]],
    *,
    pending_id: str,
    locale: str | Locale,
    question_index: int = 0,
) -> str:
    """Render one ``ask_user_question`` item as a plain-text IM card.

    IM clients do not provide the dashboard's interactive multi-question card.
    Showing one item at a time also lets letter/number replies map unambiguously
    to the visible option list.
    """
    loc = normalize_locale(str(locale))
    lines = [tr("slash.ask.card_title", loc), ""]
    total = len(questions)
    if total == 0:
        lines.extend(
            [
                tr("slash.ask.open_hint", loc),
                "",
                tr("slash.ask.card_footer", loc),
                tr("slash.ask.card_pending_id", loc, pending_id=pending_id),
            ]
        )
        return "\n".join(lines).strip()

    current = min(max(question_index, 0), total - 1)
    if total > 1:
        lines.extend(
            [
                tr("slash.ask.progress", loc, current=current + 1, total=total),
                "",
            ]
        )

    question = questions[current]
    idx = current + 1
    text = str(question.get("question") or "").strip()
    header = question.get("header")
    if isinstance(header, str) and header.strip():
        lines.append(
            tr(
                "slash.ask.question_line_headed",
                loc,
                index=idx,
                header=header.strip(),
                question=text,
            )
        )
    else:
        lines.append(tr("slash.ask.question_line", loc, index=idx, question=text))
    lines.append("")
    options = _options_of(question)
    for opt_idx, option in enumerate(options):
        if opt_idx >= len(_OPTION_KEYS):
            break
        label = str(option.get("label") or "").strip()
        description = str(option.get("description") or "").strip()
        opt = _OPTION_KEYS[opt_idx]
        if description:
            lines.append(
                tr(
                    "slash.ask.option_line_desc",
                    loc,
                    opt=opt,
                    label=label,
                    description=description,
                )
            )
        else:
            lines.append(tr("slash.ask.option_line", loc, opt=opt, label=label))
        # A blank paragraph is preserved by plain-text IM clients such as Weixin,
        # while a single newline may be collapsed into one dense line.
        lines.append("")
    if not options:
        lines.append(tr("slash.ask.open_hint", loc))
        lines.append("")
    elif question.get("multi_select"):
        lines.append(tr("slash.ask.multi_hint", loc))
        lines.append("")
    lines.extend(
        [
            tr("slash.ask.card_footer", loc),
            tr("slash.ask.card_pending_id", loc, pending_id=pending_id),
        ]
    )
    return "\n".join(lines).strip()


def format_question_fallback_text(
    questions: list[dict[str, Any]],
    *,
    locale: str | Locale,
    question_index: int = 0,
) -> str:
    """Authoritative plain-text rendering for channels without native question cards.

    Used for open-ended questions, text-only IM channels, multi-select questions
    on button-only channels, and any card-send failure fallback.
    """
    loc = normalize_locale(str(locale))
    total = len(questions)
    if total == 0:
        return tr("slash.ask.native_title", loc)

    current = min(max(question_index, 0), total - 1)
    question = questions[current]
    header = str(question.get("header") or "").strip()
    text = str(question.get("question") or "").strip()
    base_title = header or tr("slash.ask.native_title", loc)
    title = f"{base_title} ({current + 1}/{total})" if total > 1 else base_title

    lines: list[str] = [title]
    if text and text != base_title:
        lines.append(text)

    options = _options_of(question)
    if options:
        lines.append("")
        for idx, option in enumerate(options, start=1):
            label = str(option.get("label") or option.get("value") or "").strip()
            if not label:
                continue
            description = str(option.get("description") or "").strip()
            if description:
                lines.append(f"{idx}. {label} — {description}")
            else:
                lines.append(f"{idx}. {label}")
        lines.append("")
        hint_key = (
            "slash.ask.native_multi_hint"
            if question.get("multi_select")
            else "slash.ask.native_number_hint"
        )
        lines.append(tr(hint_key, loc))

    return "\n".join(lines).strip()


def _resolve_selection(token: str, options: list[dict[str, Any]]) -> str | None:
    """Map one reply token (``a`` / ``1`` / ``opt_0``) to an option label, if it matches."""
    if not options:
        return None
    index: int | None = None
    if token.startswith("opt_") and token[4:].isdigit():
        index = int(token[4:])
    elif token.isdigit():
        index = int(token) - 1
    elif len(token) == 1 and token in _OPTION_KEYS:
        index = _OPTION_KEYS.index(token)
    if index is None or not (0 <= index < len(options)):
        return None
    label = str(options[index].get("label") or "").strip()
    return label or None


def parse_ask_reply(
    text: str,
    questions: list[dict[str, Any]],
    *,
    locale: str | Locale,
) -> str:
    """Turn a plain IM reply into the ``respond`` message sent back to the model.

    Selection shorthands (``a``, ``2``, ``a,c``) are expanded to their option
    labels so the model sees the semantic choice rather than an index. Anything
    else is forwarded verbatim — free-form answers, counter-proposals and even
    topic switches are all valid replies, and the model handles them better than
    any parser could.
    """
    loc = normalize_locale(str(locale))
    stripped = text.strip()
    # Shorthand selection only makes sense against a single option list.
    if len(questions) == 1:
        options = _options_of(questions[0])
        candidate = stripped.lower()
        if options and _SELECTION_RE.match(candidate):
            tokens = [t for t in re.split(r"[,，、;/\s]+", candidate) if t]
            labels = [_resolve_selection(t, options) for t in tokens]
            picked = [label for label in labels if label]
            if picked and len(picked) == len(tokens):
                if not questions[0].get("multi_select") and len(picked) > 1:
                    picked = picked[:1]
                return tr("slash.ask.answered_prefix", loc) + "; ".join(picked)

    return stripped


__all__ = [
    "ASK_USER_TOOL_NAME",
    "extract_questions",
    "format_ask_card",
    "format_hitl_card",
    "format_question_fallback_text",
    "is_ask_action_requests",
    "normalize_hitl_request",
    "parse_action_requests",
    "parse_ask_reply",
    "parse_review_configs",
]
