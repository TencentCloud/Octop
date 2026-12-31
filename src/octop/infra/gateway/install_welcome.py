"""Ask the bound expert to introduce itself, then deliver that answer.

Registration sends only when one private person is already known (channel
config, or the single existing direct chat). Otherwise the first private
message of that channel carries the introduction, in that same conversation.
An explicit push failure can be retried in the same chat. Registration never
replays an attempted push. Groups are never addressed.
"""

from __future__ import annotations

import json
import logging
from dataclasses import dataclass
from typing import Any, cast

from octop_gateway.models import InboundMessage

from octop.i18n import tr
from octop.infra.agents.security.hitl_session import (
    HitlSessionPolicy,
    HitlSessionPolicyStore,
    ephemeral_hitl_policy,
)
from octop.infra.db.repos.channels import ChannelRow
from octop.infra.db.repos.sessions import SessionRow
from octop.infra.gateway.hitl.coordinator import iter_with_session_auto_approve
from octop.infra.gateway.process.harness_request import build_harness_request
from octop.infra.gateway.process.message_keys import (
    chat_type_from_message,
    session_metadata_from_message,
    subject_id_from_message,
)
from octop.infra.gateway.process.usage_record import UsageTracker, record_turn_usage
from octop.infra.gateway.threads import ThreadRegistry
from octop.infra.history.projection import TurnHistoryTracker
from octop.infra.utils.llm_text import strip_thinking
from octop.infra.utils.locale import resolve_user_locale

logger = logging.getLogger(__name__)

_SETTING_PREFIX = "channel.install_welcome."
_SENT = "sent"
_SENDING = "sending:"
_inflight: set[str] = set()


@dataclass(frozen=True)
class WelcomeTarget:
    """Private person who can receive the introduction."""

    subject_id: str


def welcome_setting_key(channel_id: str) -> str:
    return f"{_SETTING_PREFIX}{channel_id}"


def welcome_target_from_config(kind: str, config: dict[str, Any]) -> WelcomeTarget | None:
    """One configured private person. Group ids are never a target."""
    private = _private_user_id(kind, config)
    if private is None:
        return None
    return WelcomeTarget(subject_id=private)


def _private_user_id(kind: str, config: dict[str, Any]) -> str | None:
    if kind == "telegram":
        users = _id_list(config.get("allowed_user_ids"))
        if len(users) == 1:
            return users[0]
        return None
    for key in ("welcome_user_id", "open_id"):
        value = config.get(key)
        if isinstance(value, str) and _subject_ok(value):
            return value.strip()
    return None


def _id_list(value: Any) -> list[str]:
    if isinstance(value, str):
        parts = value.replace(",", " ").split()
        return [item for item in parts if _subject_ok(item)]
    if not isinstance(value, list):
        return []
    found: list[str] = []
    for item in value:
        text = str(item).strip()
        if _subject_ok(text) and text not in found:
            found.append(text)
    return found


def _subject_ok(value: str) -> bool:
    text = value.strip()
    return bool(text) and ":" not in text and not text.startswith("welcome-")


def _config_dict(row: ChannelRow) -> dict[str, Any]:
    try:
        parsed = json.loads(row.config_json or "{}")
    except json.JSONDecodeError:
        return {}
    return parsed if isinstance(parsed, dict) else {}


def _delivery_claimed(value: str | None) -> bool:
    return value == _SENT or (value or "").startswith(_SENDING)


def should_schedule_welcome(value: str | None) -> bool:
    """Startup cannot tell a rejected push from a lost acknowledgement."""
    return not _delivery_claimed(value) and not (value or "").startswith("ready:")


def _stored_answer_thread(value: str | None) -> str | None:
    if not value or value in (_SENT, "pending"):
        return None
    if value.startswith("ready:"):
        thread_id = value[6:].strip()
        return thread_id or None
    if value.startswith("thr_"):
        return value
    return None


def _routing_metadata(kind: str, subject_id: str) -> dict[str, Any]:
    meta: dict[str, Any] = {
        "chat_type": "dm",
        "is_group": False,
        "chat_id": subject_id,
        "sender_id": subject_id,
    }
    if kind == "qq":
        meta["msg_type"] = "c2c"
        meta["user_openid"] = subject_id
    return meta


def _content_text(content: Any) -> str:
    if isinstance(content, str):
        return content.strip()
    if not isinstance(content, list):
        return ""
    parts: list[str] = []
    for item in content:
        if isinstance(item, str):
            parts.append(item)
        elif isinstance(item, dict):
            text = item.get("text") or item.get("content")
            if isinstance(text, str):
                parts.append(text)
    return "".join(parts).strip()


def _visible_text(message_json: str) -> str:
    try:
        payload = json.loads(message_json)
    except json.JSONDecodeError:
        return ""
    if not isinstance(payload, dict):
        return ""
    data = payload.get("data")
    content = data.get("content") if isinstance(data, dict) else payload.get("content")
    return strip_thinking(_content_text(content)).strip()


def _last_assistant_text(gateway: Any, thread_id: str) -> str:
    repo = getattr(gateway._repos, "thread_message_repo", None)
    if repo is None or not thread_id:
        return ""
    rows, _has_more = repo.page(thread_id, limit=30)
    for item in reversed(rows):
        if item.role not in ("ai", "assistant"):
            continue
        text = _visible_text(item.message_json)
        if text:
            return text
    return ""


async def run_install_welcome(gateway: Any, row: ChannelRow) -> str | None:
    """Introduce the expert to the one known private chat. None when nobody to send to."""
    session = await _known_private_session(gateway, row)
    if session is None:
        logger.info("install welcome has no private recipient channel=%s", row.channel_id)
        return None
    sent: str | None = None

    async def _locked() -> None:
        nonlocal sent
        sent = await _deliver(gateway, row, session, push=True)

    await gateway.run_in_session(row.agent_id, session.session_key, _locked)
    return sent


async def welcome_reply_for_inbound(gateway: Any, msg: InboundMessage) -> str | None:
    """Introduction to send before the first private reply, or None."""
    if chat_type_from_message(msg) == ThreadRegistry.CHAT_TYPE_GROUP:
        return None
    channel_type = msg.channel_type or ""
    if ThreadRegistry.is_virtual_channel(channel_type):
        return None
    subject_id = subject_id_from_message(msg)
    if not _subject_ok(subject_id):
        return None
    channel_id = (msg.channel_id or "").strip()
    row = gateway.get_channel(channel_id) if channel_id else None
    if row is None or not row.enabled:
        return None
    if row.kind != channel_type:
        return None
    session = await _session_for_subject(
        gateway,
        row,
        subject_id,
        metadata=cast(dict[str, Any], session_metadata_from_message(msg)),
    )
    return await _deliver(gateway, row, session, push=False)


async def _known_private_session(gateway: Any, row: ChannelRow) -> SessionRow | None:
    configured = welcome_target_from_config(row.kind, _config_dict(row))
    if configured is not None:
        return await _session_for_subject(gateway, row, configured.subject_id, metadata=None)
    repo = getattr(gateway._repos, "session_repo", None)
    list_dm = getattr(repo, "list_dm_by_binding", None)
    if not callable(list_dm):
        return None
    rows = list_dm(agent_id=row.agent_id, channel_type=row.kind, channel_id=row.channel_id)
    subjects: dict[str, SessionRow] = {}
    for session in rows:
        subject_id = (session.channel_subject_id or "").strip()
        if _subject_ok(subject_id) and subject_id not in subjects:
            subjects[subject_id] = session
    if len(subjects) != 1:
        return None
    return next(iter(subjects.values()))


async def _session_for_subject(
    gateway: Any,
    row: ChannelRow,
    subject_id: str,
    *,
    metadata: dict[str, Any] | None,
) -> SessionRow:
    registry = gateway.thread_registry
    session_key = ThreadRegistry.make_key(
        agent_id=row.agent_id,
        channel_type=row.kind,
        channel_subject_id=subject_id,
        channel_chat_type=ThreadRegistry.CHAT_TYPE_DM,
    )
    existing = registry.get_session(session_key)
    channel_metadata = metadata
    if channel_metadata is None and existing is None:
        channel_metadata = _routing_metadata(row.kind, subject_id)
    await registry.get_or_create(
        agent_id=row.agent_id,
        user_id=row.user_id,
        channel_type=row.kind,
        channel_subject_id=subject_id,
        channel_chat_type=ThreadRegistry.CHAT_TYPE_DM,
        channel_metadata=channel_metadata,
        channel_id=row.channel_id,
    )
    session = registry.get_session(session_key)
    if not isinstance(session, SessionRow):
        raise RuntimeError(f"install welcome session missing for {session_key}")
    return session


async def _deliver(gateway: Any, row: ChannelRow, session: SessionRow, *, push: bool) -> str | None:
    settings = getattr(gateway._repos, "settings_repo", None)
    if settings is None or not hasattr(settings, "get"):
        return None
    key = welcome_setting_key(row.channel_id)
    previous = settings.get(key)
    if _delivery_claimed(previous):
        return None
    if row.channel_id in _inflight:
        return None
    _inflight.add(row.channel_id)
    try:
        return await _deliver_locked(gateway, row, session, key, previous, push=push)
    finally:
        _inflight.discard(row.channel_id)


async def _deliver_locked(
    gateway: Any,
    row: ChannelRow,
    session: SessionRow,
    key: str,
    previous: str | None,
    *,
    push: bool,
) -> str | None:
    settings = gateway._repos.settings_repo
    stored_thread = _stored_answer_thread(previous)
    if stored_thread and stored_thread != session.thread_id:
        return None
    answer = _last_assistant_text(gateway, stored_thread or "")
    if not answer:
        try:
            answer = await _ask_expert(gateway, row, session)
        except Exception:
            logger.exception("install welcome failed channel=%s", row.channel_id)
            return None
    if not answer:
        logger.info("install welcome produced no text channel=%s", row.channel_id)
        return None
    # Claim immediately before the external side effect. Cancellation or a
    # crash leaves an ambiguous delivery claimed, never automatically resent.
    claimed = f"{_SENDING}{session.thread_id}" if push else _SENT
    if not settings.compare_and_set(key, previous, claimed):
        return None
    if push:
        try:
            await gateway.push_session_text(session, answer)
        except Exception:
            logger.exception("install welcome push failed channel=%s", row.channel_id)
            settings.set(key, f"ready:{session.thread_id}")
            return None
        settings.set(key, _SENT)
    _title_from_first_message(gateway, session, answer)
    return answer


def _title_from_first_message(gateway: Any, session: SessionRow, text: str) -> None:
    """Name the thread the same way a first chat message does.

    The greeting is that first message when it goes out before the user
    speaks. A later user message keeps the usual title path when the thread
    is still untitled.
    """
    processor = getattr(gateway, "_processor", None)
    schedule = getattr(processor, "_schedule_auto_thread_title", None)
    if not callable(schedule):
        return
    schedule(session.thread_id, text, user_id=session.user_id)


async def _ask_expert(gateway: Any, row: ChannelRow, session: SessionRow) -> str:
    locale = resolve_user_locale(
        user_repo=gateway._repos.user_repo,
        user_id=row.user_id,
        channel_type=row.kind,
    )
    prompt = tr("channel.install_welcome_prompt", locale)
    request = build_harness_request(
        thread_id=session.thread_id,
        user_id=session.user_id,
        agent_id=row.agent_id,
        session_key=session.session_key,
        source=f"{row.kind}/{row.channel_id}",
        text=prompt,
    )
    tracker = TurnHistoryTracker.from_request(request)
    usage = UsageTracker()
    parts: list[str] = []
    store = getattr(gateway._agent_manager, "_hitl_session_store", None)
    source = gateway._agent_manager.stream(row.agent_id, request)
    if isinstance(store, HitlSessionPolicyStore):
        source = iter_with_session_auto_approve(
            source,
            thread_id=session.thread_id,
            policies=store,
            resume=lambda decisions: gateway._agent_manager.resume_hitl(
                row.agent_id,
                session.thread_id,
                decisions,
            ),
        )
    policy_store = store if isinstance(store, HitlSessionPolicyStore) else None
    with ephemeral_hitl_policy(
        policy_store, session.thread_id, HitlSessionPolicy(mode="allow_all")
    ):
        async for chunk in source:
            if not isinstance(chunk, dict):
                continue
            tracker.observe(chunk)
            usage.observe(chunk)
            kind = chunk.get("type")
            if kind in ("token", "delta"):
                parts.append(str(chunk.get("content") or chunk.get("text") or ""))
            elif kind == "hitl_required":
                raise RuntimeError("install welcome paused for approval")
    answer = strip_thinking("".join(parts)).strip()
    if not answer:
        return ""
    projected = tracker.inputs
    repo = getattr(gateway._repos, "thread_message_repo", None)
    if repo is not None and projected:
        repo.append_if_ready(session.thread_id, projected)
    try:
        gateway.thread_registry.touch_last_active(session.thread_id)
    except Exception:
        logger.warning(
            "install welcome failed to touch thread=%s",
            session.thread_id,
            exc_info=True,
        )
    _record_usage(gateway, row, session, usage)
    return answer


def _record_usage(gateway: Any, row: ChannelRow, session: SessionRow, usage: UsageTracker) -> None:
    if usage.usage is None:
        return
    usage_repo = getattr(gateway._repos, "usage_repo", None)
    if usage_repo is None:
        return
    agent_row = None
    user_row = None
    try:
        agent_row = gateway._agent_manager.get_row(row.agent_id)
    except Exception:
        agent_row = None
    try:
        user_row = gateway._repos.user_repo.get(session.user_id)
    except Exception:
        user_row = None
    record_turn_usage(
        usage_repo,
        agent_id=row.agent_id,
        user_id=session.user_id,
        thread_id=session.thread_id,
        usage=usage.usage,
        source="chat",
        agent_name=str(getattr(agent_row, "name", "") or ""),
        username=str(getattr(user_row, "username", "") or ""),
    )
