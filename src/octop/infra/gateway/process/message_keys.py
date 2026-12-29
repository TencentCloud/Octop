"""Derive session keys and user ids from octop-gateway InboundMessage."""

from __future__ import annotations

import time
from typing import Any
from urllib.parse import quote

from octop_gateway.models import ImageContent, InboundMessage

from octop.infra.gateway.threads import ThreadRegistry
from octop.infra.utils.weixin_context import with_weixin_send_token

# Persisted on HumanMessage.additional_kwargs for dashboard history UI.
COMPOSER_CTX_KEY = "octop_composer_context"
# A drained correction is still part of the preceding user turn.
STEER_CONTINUATION_KEY = "octop_steer_continuation"
INBOUND_ATTACHMENTS_KEY = "octop_inbound_attachments"
# Who sent this user turn. Shared conversations render a different portrait per person.
AUTHOR_USER_ID_KEY = "octop_author_user_id"
# Must match octop_harness.messages.CHECKPOINT_TS_KEY (epoch-ms).
CHECKPOINT_TS_KEY = "checkpoint_ts"
# Persisted on AIMessage.additional_kwargs when a stream fails mid-turn.
STREAM_ERROR_FLAG = "octop_stream_error"
STREAM_ERROR_CODE_KEY = "error_code"


def parse_checkpoint_ts_ms(raw: Any) -> int | None:
    """Normalize a checkpoint/created_at value to epoch milliseconds."""
    if isinstance(raw, bool) or not isinstance(raw, int | float) or raw <= 0:
        return None
    return int(raw) if raw > 1_000_000_000_000 else int(raw * 1000)


def build_composer_context(
    *,
    mcp_servers: list[str] | None,
    skills: list[str] | None,
    target_agent_ids: list[str] | None,
    model_ref: str | None,
    default_model: str | None,
    knowledge_base_ids: list[str] | None = None,
) -> dict[str, Any] | None:
    """Snapshot of per-turn composer selections for history display chips.

    Shared by dashboard chat and cron agent runs so MessageBubble can render
    connector / skill / knowledge / model tags the same way.

    Only stamped on newly written HumanMessages — existing history is not
    backfilled when job/chat settings change.
    """
    ctx: dict[str, Any] = {}
    if mcp_servers:
        ctx["connectors"] = list(mcp_servers)
    if knowledge_base_ids:
        ctx["knowledgeBaseIds"] = [str(item) for item in knowledge_base_ids if str(item).strip()]
    if skills:
        ctx["skills"] = list(skills)
    if target_agent_ids:
        ctx["targetAgents"] = [str(x) for x in target_agent_ids]
    model = (model_ref or "").strip()
    default = (default_model or "").strip()
    if model and model != default:
        ctx["model"] = model
    return ctx or None


def stamp_composer_fields(request: dict[str, Any], **updates: Any) -> None:
    """Add chip fields onto the turn's human message after the request exists."""
    messages = request.get("messages")
    if not isinstance(messages, list):
        return
    for message in messages:
        kwargs = getattr(message, "additional_kwargs", None)
        if not isinstance(kwargs, dict):
            continue
        role = str(getattr(message, "type", None) or getattr(message, "role", "")).lower()
        if role not in {"human", "user"}:
            continue
        current = kwargs.get(COMPOSER_CTX_KEY)
        ctx = dict(current) if isinstance(current, dict) else {}
        connectors = updates.get("connectors")
        if isinstance(connectors, list) and connectors:
            ctx["connectors"] = [str(item) for item in connectors if str(item).strip()]
        knowledge = updates.get("knowledge_base_ids")
        if isinstance(knowledge, list) and knowledge:
            ctx["knowledgeBaseIds"] = [str(item) for item in knowledge if str(item).strip()]
        if ctx:
            kwargs[COMPOSER_CTX_KEY] = ctx
        return


try:
    from octop_gateway.push_routing import EPHEMERAL_PUSH_META
except ImportError:  # pragma: no cover - older octop-gateway
    EPHEMERAL_PUSH_META = frozenset(
        {
            "msg_id",
            "message_id",
            "_frame",
            "_ws_client",
            "response_url",
            "context_token",
            "webhook_url",
        },
    )


def user_id_from_message(msg: InboundMessage) -> int:
    """Legacy helper — prefer :func:`resolve_user_id_for_message`."""
    return resolve_user_id_for_message(msg, agent_owner_id=None)


def resolve_user_id_for_message(
    msg: InboundMessage,
    *,
    agent_owner_id: int | None,
) -> int:
    """Resolve Octop ``users.id`` for thread/session persistence.

    Dashboard and CLI use numeric ``subject_id`` values as Octop user ids.
    External IM subject ids belong to a platform-specific identity domain and
    may also be numeric, so those sessions always belong to the agent owner.
    Browser cookies follow this same id (``user-<id>``): IM members of one
    agent share the owner's profile, they are not isolated from each other.
    """
    if msg.channel_type in (
        ThreadRegistry.CHANNEL_DASHBOARD,
        ThreadRegistry.CHANNEL_CLI,
        ThreadRegistry.CHANNEL_MCP,
    ):
        sid = subject_id_from_message(msg)
        try:
            uid = int(sid)
            if uid > 0:
                return uid
        except (ValueError, TypeError):
            pass
    if agent_owner_id is not None and agent_owner_id > 0:
        return agent_owner_id
    return 0


def conversation_api_user_id(msg: InboundMessage) -> int | None:
    """Octop user who may call ``octop_api`` for this message, or ``None``.

    Dashboard, CLI, and MCP put the Octop user id in ``subject_id``. External IM
    subjects are a different identity space, so a numeric id there is not an
    Octop user and must not inherit the agent owner's API permissions.
    """
    if msg.channel_type not in (
        ThreadRegistry.CHANNEL_DASHBOARD,
        ThreadRegistry.CHANNEL_CLI,
        ThreadRegistry.CHANNEL_MCP,
    ):
        return None
    try:
        user_id = int(subject_id_from_message(msg))
    except (ValueError, TypeError):
        return None
    return user_id if user_id > 0 else None


def subject_id_from_message(msg: InboundMessage) -> str:
    if msg.channel_subject and msg.channel_subject.subject_id:
        return msg.channel_subject.subject_id
    return "0"


def chat_type_from_message(msg: InboundMessage) -> str:
    meta = msg.metadata or {}
    ct = meta.get("chat_type")
    if ct in (ThreadRegistry.CHAT_TYPE_DM, ThreadRegistry.CHAT_TYPE_GROUP):
        return str(ct)
    if meta.get("chat_type") == "group" or meta.get("is_group"):
        return ThreadRegistry.CHAT_TYPE_GROUP
    return ThreadRegistry.CHAT_TYPE_DM


def session_key_from_message(msg: InboundMessage, *, agent_id: str) -> str:
    meta = msg.metadata or {}
    explicit = meta.get("session_key")
    if isinstance(explicit, str) and explicit.strip():
        return explicit.strip()
    subject_id = subject_id_from_message(msg)
    if (
        msg.channel_type == "telegram"
        and meta.get("topic_isolation") is True
        and meta.get("message_thread_id") is not None
    ):
        # Keep the four-part key shape used by peer-session routing. Escaping
        # prevents separators in a channel instance ID from creating collisions.
        chat_id = meta.get("chat_id", subject_id)
        topic_id = meta.get("message_thread_id")
        subject_id = "/".join(
            quote(str(part), safe="")
            for part in (msg.channel_id, chat_id, topic_id if topic_id is not None else 0)
        )
    return ThreadRegistry.make_key(
        agent_id=agent_id,
        channel_type=msg.channel_type or "unknown",
        channel_subject_id=subject_id,
        channel_chat_type=chat_type_from_message(msg),
    )


def images_from_message(msg: InboundMessage) -> list[ImageContent]:
    return [part for part in msg.content if isinstance(part, ImageContent)]


_EPHEMERAL_SESSION_META = EPHEMERAL_PUSH_META
EPHEMERAL_IM_META = _EPHEMERAL_SESSION_META
_PERSISTED_META_KEYS = (
    "msg_type",
    "message_type",
    "chat_type",
    "chat_id",
    "message_thread_id",
    "topic_isolation",
    "chatid",
    "conversation_id",
    "user_openid",
    "group_openid",
    "to_handle",
    "event_type",
    "guild_id",
    "channel_id_native",
    "group_id",
    "account_id",
    "from_user_id",
    "ilink_user_id",
    "ws_connection_id",
    "session_id",
    "task_id",
)


def session_metadata_from_message(msg: InboundMessage) -> dict[str, object]:
    """Durable routing fields for a session row.

    ``context_token`` stays ephemeral for every channel. WeChat also keeps a
    separate copy so a later cron push can still address the conversation.
    """
    meta = sanitize_im_metadata(msg)
    if (msg.channel_type or "") != "weixin":
        return meta
    token = str((msg.metadata or {}).get("context_token") or "").strip()
    if not token:
        return meta
    return with_weixin_send_token(meta, token, int(time.time() * 1000))


def sanitize_im_metadata(msg: InboundMessage) -> dict[str, object]:
    """Extract durable IM routing fields from an inbound message for session storage.

    Persists fields needed for proactive push (msg_type, openids, chat_id, …).
    Strips ephemeral passive-reply context (msg_id, response_url, _frame, …).
    """
    raw = dict(msg.metadata or {})
    out: dict[str, object] = {}
    for key in _PERSISTED_META_KEYS:
        if key in raw and raw[key] not in (None, ""):
            out[key] = raw[key]
    if "chatid" in out and "chat_id" not in out:
        out["chat_id"] = out.pop("chatid")
    chat_type = out.get("chat_type")
    if chat_type == "single":
        out["chat_type"] = ThreadRegistry.CHAT_TYPE_DM
    for key in _EPHEMERAL_SESSION_META:
        out.pop(key, None)
    out.setdefault("channel_type", msg.channel_type or "unknown")
    return out
