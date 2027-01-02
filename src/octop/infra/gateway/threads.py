"""ThreadRegistry — session_key → thread_id binding backed by sessions + threads tables."""

from __future__ import annotations

import asyncio
from collections.abc import Collection
from typing import Any, Literal

from octop.infra.db.repos.sessions import SessionRepo, SessionRow, virtual_dm_channel
from octop.infra.db.repos.threads import ThreadArchiveFilter, ThreadRepo, ThreadRow
from octop.infra.utils.ulid import new_ulid


class ThreadRegistry:
    """Maps session_key → active thread_id; threads table holds history metadata."""

    CHANNEL_DASHBOARD = "dashboard"
    CHANNEL_CLI = "cli"
    CHANNEL_MCP = "mcp"
    CHAT_TYPE_DM = "dm"
    CHAT_TYPE_GROUP = "group"

    @classmethod
    def is_virtual_channel(cls, channel_type: str) -> bool:
        """In-process channels are not IM outbound targets."""
        return channel_type in {
            cls.CHANNEL_DASHBOARD,
            cls.CHANNEL_CLI,
            cls.CHANNEL_MCP,
        }

    @classmethod
    def is_im_session(cls, session: SessionRow) -> bool:
        return bool(session.channel_id) and not cls.is_virtual_channel(session.channel_type)

    @staticmethod
    def make_key(
        *,
        agent_id: str,
        channel_type: str,
        channel_subject_id: str,
        channel_chat_type: str = CHAT_TYPE_DM,
    ) -> str:
        """Globally unique session key: agent:channel:subject:chat_type."""
        return f"{agent_id}:{channel_type}:{channel_subject_id}:{channel_chat_type}"

    @staticmethod
    def peer_session_key(source_session_key: str, agent_id: str) -> str | None:
        """Rewrite the agent segment of a session key; keep channel / subject / chat type."""
        parts = source_session_key.split(":", 3)
        if len(parts) != 4:
            return None
        _src_agent, channel_type, subject_id, chat_type = parts
        if not channel_type or not subject_id or not chat_type:
            return None
        return ThreadRegistry.make_key(
            agent_id=agent_id,
            channel_type=channel_type,
            channel_subject_id=subject_id,
            channel_chat_type=chat_type,
        )

    @staticmethod
    def peer_room_session_key(
        source_session_key: str,
        agent_id: str,
        *,
        room_thread_id: str,
        group: bool,
    ) -> str | None:
        """Session for a peer thread that must not collide with the callee's 1:1 DM."""
        parts = source_session_key.split(":", 3)
        if len(parts) != 4:
            return None
        _src_agent, channel_type, subject_id, _chat = parts
        room = room_thread_id.strip()
        if not channel_type or not subject_id or not room:
            return None
        kind = "team" if group else "peer"
        return ThreadRegistry.make_key(
            agent_id=agent_id,
            channel_type=channel_type,
            channel_subject_id=subject_id,
            channel_chat_type=f"{kind}:{room}",
        )

    @staticmethod
    def dashboard_key(*, agent_id: str, user_id: int) -> str:
        return ThreadRegistry.make_key(
            agent_id=agent_id,
            channel_type=ThreadRegistry.CHANNEL_DASHBOARD,
            channel_subject_id=str(user_id),
            channel_chat_type=ThreadRegistry.CHAT_TYPE_DM,
        )

    @staticmethod
    def cli_key(*, agent_id: str, user_id: int) -> str:
        return ThreadRegistry.make_key(
            agent_id=agent_id,
            channel_type=ThreadRegistry.CHANNEL_CLI,
            channel_subject_id=str(user_id),
            channel_chat_type=ThreadRegistry.CHAT_TYPE_DM,
        )

    @staticmethod
    def mcp_key(*, agent_id: str, user_id: int, call_id: str) -> str:
        """Return an isolated session key for one external MCP conversation."""
        return ThreadRegistry.make_key(
            agent_id=agent_id,
            channel_type=ThreadRegistry.CHANNEL_MCP,
            channel_subject_id=str(user_id),
            channel_chat_type=f"call-{call_id}",
        )

    def __init__(self, *, session_repo: SessionRepo, thread_repo: ThreadRepo) -> None:
        self._sessions = session_repo
        self._threads = thread_repo
        self._lock = asyncio.Lock()

    def replace_repos(self, *, session_repo: SessionRepo, thread_repo: ThreadRepo) -> None:
        """Point at repos from a rebound control-plane pool."""
        self._sessions = session_repo
        self._threads = thread_repo

    def _refresh_session_if_needed(
        self,
        row: SessionRow,
        *,
        channel_id: str | None,
        channel_metadata: dict[str, Any] | None,
    ) -> None:
        """Update a live session when inbound channel id or routing metadata changed."""
        merged_meta = dict(row.channel_metadata or {})
        if channel_metadata:
            merged_meta.update(channel_metadata)
        if channel_id:
            merged_meta["channel_id"] = channel_id
        if not (
            (channel_id and channel_id != row.channel_id)
            or merged_meta != (row.channel_metadata or {})
        ):
            return
        self._sessions.upsert(
            session_key=row.session_key,
            agent_id=row.agent_id,
            user_id=row.user_id,
            channel_type=row.channel_type,
            chat_type=row.chat_type,
            thread_id=row.thread_id,
            channel_subject_id=row.channel_subject_id,
            channel_chat_type=row.channel_chat_type,
            channel_metadata=merged_meta,
            channel_id=channel_id or row.channel_id,
        )

    async def get_or_create(
        self,
        *,
        agent_id: str,
        user_id: int,
        channel_type: str,
        channel_subject_id: str,
        channel_chat_type: str = "dm",
        channel_metadata: dict[str, Any] | None = None,
        channel_id: str | None = None,
        session_key: str | None = None,
    ) -> str:
        session_key = session_key or self.make_key(
            agent_id=agent_id,
            channel_type=channel_type,
            channel_subject_id=channel_subject_id,
            channel_chat_type=channel_chat_type,
        )
        row = self._sessions.get(session_key)
        if row is not None:
            thread = self._threads.get(row.thread_id)
            if thread is not None and (
                not thread.archived or not self.is_virtual_channel(row.channel_type)
            ):
                self._refresh_session_if_needed(
                    row, channel_id=channel_id, channel_metadata=channel_metadata
                )
                return row.thread_id
        async with self._lock:
            row = self._sessions.get(session_key)
            if row is not None:
                thread = self._threads.get(row.thread_id)
                if thread is not None and (
                    not thread.archived or not self.is_virtual_channel(row.channel_type)
                ):
                    self._refresh_session_if_needed(
                        row, channel_id=channel_id, channel_metadata=channel_metadata
                    )
                    return row.thread_id
            tid = _new_thread_id()
            meta = dict(channel_metadata or {})
            meta.setdefault("channel_type", channel_type)
            meta.setdefault("user_id", user_id)
            if channel_id:
                meta["channel_id"] = channel_id
            self._threads.insert(
                thread_id=tid,
                agent_id=agent_id,
                user_id=user_id,
                channel_type=channel_type,
                session_key=session_key,
                last_active=0,
            )
            self._sessions.upsert(
                session_key=session_key,
                agent_id=agent_id,
                user_id=user_id,
                channel_type=channel_type,
                chat_type=channel_chat_type,
                thread_id=tid,
                channel_subject_id=channel_subject_id,
                channel_chat_type=channel_chat_type,
                channel_metadata=meta,
                channel_id=channel_id,
            )
            return tid

    async def get_or_create_by_key(
        self,
        *,
        session_key: str,
        agent_id: str,
        user_id: int,
        channel_type: str,
        channel_chat_type: str = "dm",
        channel_metadata: dict[str, Any] | None = None,
        channel_channel_id: str | None = None,
    ) -> str:
        row = self._sessions.get(session_key)
        if row is not None:
            if row.agent_id != agent_id:
                msg = f"session {session_key!r} belongs to agent {row.agent_id!r}, not {agent_id!r}"
                raise ValueError(msg)
            thread = self._threads.get(row.thread_id)
            if thread is not None and (
                not thread.archived or not self.is_virtual_channel(row.channel_type)
            ):
                self._refresh_session_if_needed(
                    row, channel_id=channel_channel_id, channel_metadata=channel_metadata
                )
                return row.thread_id
            # Bound thread was deleted (or archived virtual session): fall through
            # so get_or_create rebinds this session to a fresh thread.
        parts = session_key.split(":", 3)
        subject_id = parts[2] if len(parts) >= 3 else str(user_id)
        return await self.get_or_create(
            agent_id=agent_id,
            user_id=user_id,
            channel_type=channel_type,
            channel_subject_id=subject_id,
            channel_chat_type=channel_chat_type if len(parts) < 4 else parts[3],
            channel_metadata=channel_metadata,
            channel_id=channel_channel_id,
            session_key=session_key,
        )

    def get_bound_thread_id(self, session_key: str) -> str | None:
        """Return the live thread bound to *session_key*, or None when unbound.

        A session whose thread was deleted reads as unbound so callers fall
        back to the create path instead of writing turns to a dead thread.
        """
        row = self._sessions.get(session_key)
        if row is None:
            return None
        thread = self._threads.get(row.thread_id)
        if thread is None:
            return None
        if thread.archived and self.is_virtual_channel(row.channel_type):
            return None
        return row.thread_id

    def get_session(self, session_key: str) -> SessionRow | None:
        return self._sessions.get(session_key)

    def sessions_for_thread(self, thread_id: str) -> list[SessionRow]:
        """Return every session still bound to *thread_id*."""
        tid = str(thread_id or "").strip()
        if not tid:
            return []
        return self._sessions.list_by_thread(tid)

    def im_sessions_for_thread(self, thread_id: str) -> list[SessionRow]:
        """IM sessions bound to *thread_id* (excludes dashboard / CLI)."""
        return [row for row in self.sessions_for_thread(thread_id) if self.is_im_session(row)]

    async def rebind(
        self,
        *,
        session_key: str,
        thread_id: str,
        agent_id: str,
        acting_user_id: int | None = None,
    ) -> None:
        row = self._threads.get(thread_id)
        if row is None:
            msg = f"thread {thread_id!r} not found"
            raise ValueError(msg)
        if row.agent_id != agent_id:
            msg = f"thread {thread_id!r} does not belong to agent {agent_id!r}"
            raise ValueError(msg)
        async with self._lock:
            session = self._sessions.get(session_key)
            session_user_id = acting_user_id if acting_user_id is not None else row.user_id
            local = virtual_dm_channel(session_key, agent_id=agent_id, user_id=session_user_id)
            if session is None and local:
                # Bind the chosen history without inheriting its transport or recipient.
                self._sessions.upsert(
                    session_key=session_key,
                    agent_id=agent_id,
                    user_id=session_user_id,
                    channel_type=local,
                    chat_type=self.CHAT_TYPE_DM,
                    thread_id=thread_id,
                )
                return
            ref = self._sessions.get(row.session_key)
            if ref is not None:
                channel_type = ref.channel_type
                chat_type = ref.chat_type
                subject_id = ref.channel_subject_id
                channel_chat_type = ref.channel_chat_type
                metadata = ref.channel_metadata
                channel_id = ref.channel_id
            else:
                channel_type = row.channel_type
                chat_type = "dm"
                subject_id = str(row.user_id)
                channel_chat_type = chat_type
                metadata = {"channel_type": row.channel_type, "user_id": row.user_id}
                channel_id = None
            if session is None:
                if acting_user_id is not None:
                    subject_id = str(acting_user_id)
                    metadata = {"channel_type": channel_type, "user_id": acting_user_id}
                self._sessions.upsert(
                    session_key=session_key,
                    agent_id=agent_id,
                    user_id=session_user_id,
                    channel_type=channel_type,
                    chat_type=chat_type,
                    thread_id=thread_id,
                    channel_subject_id=subject_id,
                    channel_chat_type=channel_chat_type,
                    channel_metadata=metadata,
                    channel_id=channel_id,
                )
            else:
                if session.agent_id != agent_id:
                    self._sessions.set_agent_id(session_key, agent_id)
                self._sessions.set_thread(session_key, thread_id)

    async def reset(
        self,
        *,
        agent_id: str,
        user_id: int,
        channel_type: str,
        channel_subject_id: str,
        channel_chat_type: str = "dm",
        channel_metadata: dict[str, Any] | None = None,
        channel_id: str | None = None,
    ) -> str:
        session_key = self.make_key(
            agent_id=agent_id,
            channel_type=channel_type,
            channel_subject_id=channel_subject_id,
            channel_chat_type=channel_chat_type,
        )
        meta = dict(channel_metadata or {})
        meta.setdefault("channel_type", channel_type)
        meta.setdefault("user_id", user_id)
        if channel_id:
            meta["channel_id"] = channel_id
        async with self._lock:
            tid = _new_thread_id()
            self._threads.insert(
                thread_id=tid,
                agent_id=agent_id,
                user_id=user_id,
                channel_type=channel_type,
                session_key=session_key,
                last_active=0,
            )
            self._sessions.upsert(
                session_key=session_key,
                agent_id=agent_id,
                user_id=user_id,
                channel_type=channel_type,
                chat_type=channel_chat_type,
                thread_id=tid,
                channel_subject_id=channel_subject_id,
                channel_chat_type=channel_chat_type,
                channel_metadata=meta,
                channel_id=channel_id,
            )
            return tid

    async def reset_by_session_key(self, session_key: str) -> str:
        session = self._sessions.get(session_key)
        if session is None:
            msg = f"session {session_key!r} not found"
            raise ValueError(msg)
        async with self._lock:
            tid = _new_thread_id()
            self._threads.insert(
                thread_id=tid,
                agent_id=session.agent_id,
                user_id=session.user_id,
                channel_type=session.channel_type,
                session_key=session_key,
                last_active=0,
            )
            self._sessions.upsert(
                session_key=session_key,
                agent_id=session.agent_id,
                user_id=session.user_id,
                channel_type=session.channel_type,
                chat_type=session.chat_type,
                thread_id=tid,
                channel_subject_id=session.channel_subject_id,
                channel_chat_type=session.channel_chat_type,
                channel_metadata=session.channel_metadata,
                channel_id=session.channel_id,
            )
            return tid

    def set_title_if_null(self, thread_id: str, title: str) -> None:
        self._threads.set_title_if_null(thread_id, title)

    def update_title(self, thread_id: str, title: str) -> None:
        self._threads.update_title(thread_id, title)

    def set_pinned(self, thread_id: str, pinned: bool) -> None:
        self._threads.set_pinned(thread_id, pinned)

    def set_archived(
        self,
        thread_id: str,
        archived: bool,
        *,
        user_id: int | None = None,
    ) -> int | None:
        """Archive or unarchive a thread; archiving clears unread and unbinds virtual sessions."""
        ts = self._threads.set_archived(thread_id, archived)
        if archived:
            if user_id is not None:
                self._sessions.clear_unread_for_user_thread(thread_id, user_id)
                self._sessions.delete_virtual_for_user_thread(thread_id, user_id)
            else:
                self._sessions.clear_unread_for_thread(thread_id)
        return ts

    def unarchive_thread(self, thread_id: str) -> bool:
        """Clear ``archived_at`` if the thread is currently archived."""
        return self._threads.unarchive_if_archived(thread_id)

    def archived_counts_by_group(self, user_id: int) -> list[tuple[str | None, str, int]]:
        return self._threads.archived_counts_by_group(user_id)

    def list_archived_for_user(
        self,
        *,
        user_id: int,
        active_workspace_ids: Collection[str] | None = None,
        scope: Literal["all", "workspace", "bot", "ungrouped"] = "all",
        workspace_id: str | None = None,
        agent_id: str | None = None,
        q: str | None = None,
        limit: int = 50,
        offset: int = 0,
    ) -> tuple[list[ThreadRow], int]:
        return self._threads.list_archived_for_user(
            user_id,
            active_workspace_ids=active_workspace_ids,
            scope=scope,
            workspace_id=workspace_id,
            agent_id=agent_id,
            q=q,
            limit=limit,
            offset=offset,
        )

    def update_composer(
        self,
        thread_id: str,
        *,
        model_ref: str | None | object = ...,
        reasoning_mode: str | None | object = ...,
        reasoning_effort: str | None | object = ...,
        conversation_mode: str | None | object = ...,
        pending_plan_path: str | None | object = ...,
        hitl_policy: str | None | object = ...,
    ) -> None:
        self._threads.update_composer(
            thread_id,
            model_ref=model_ref,
            reasoning_mode=reasoning_mode,
            reasoning_effort=reasoning_effort,
            conversation_mode=conversation_mode,
            pending_plan_path=pending_plan_path,
            hitl_policy=hitl_policy,
        )

    def touch_last_active(self, thread_id: str) -> None:
        self._threads.touch_last_active(thread_id)

    def append_artifacts(
        self,
        thread_id: str,
        paths: list[str] | tuple[str, ...],
        *,
        agent_id: str = "",
    ) -> None:
        self._threads.append_artifacts(thread_id, paths, agent_id=agent_id)

    def save_turn(self, thread_id: str, turn_id: str, data: str, expected: str | None) -> bool:
        return self._threads.save_turn(thread_id, turn_id, data, expected)

    def set_workspace(
        self,
        thread_id: str,
        *,
        workspace_id: str | None,
        cwd: str | None | object = ...,
        workspace_snapshot_json: str | None | object = ...,
        expert_id: str | None | object = ...,
    ) -> None:
        self._threads.set_workspace(
            thread_id,
            workspace_id=workspace_id,
            cwd=cwd,
            workspace_snapshot_json=workspace_snapshot_json,
            expert_id=expert_id,
        )

    def set_expert(self, thread_id: str, expert_id: str | None) -> ThreadRow | None:
        return self._threads.set_expert(thread_id, expert_id)

    def list_by_workspace(
        self,
        *,
        workspace_id: str,
        user_id: int,
        limit: int = 200,
        archived: ThreadArchiveFilter = "active",
    ) -> list[ThreadRow]:
        return self._threads.list_by_workspace(
            workspace_id, user_id, limit=limit, archived=archived
        )

    def claim_turn_lease(
        self,
        thread_id: str,
        *,
        owner: str,
        lease_seconds: int = 90,
    ) -> str | None:
        return self._threads.claim_turn_lease(thread_id, owner=owner, lease_seconds=lease_seconds)

    def renew_turn_lease(
        self,
        thread_id: str,
        *,
        token: str,
        lease_seconds: int = 90,
    ) -> bool:
        return self._threads.renew_turn_lease(thread_id, token=token, lease_seconds=lease_seconds)

    def release_turn_lease(self, thread_id: str, *, token: str) -> bool:
        return self._threads.release_turn_lease(thread_id, token=token)

    def list_threads_for_user(
        self,
        *,
        user_id: int,
        limit: int = 500,
        archived: ThreadArchiveFilter = "active",
    ) -> list[ThreadRow]:
        return self._threads.list_threads_for_user(user_id=user_id, limit=limit, archived=archived)

    def get_thread(self, thread_id: str) -> ThreadRow | None:
        return self._threads.get(thread_id)

    def list_threads(
        self,
        *,
        agent_id: str,
        user_id: int,
        limit: int = 50,
        archived: ThreadArchiveFilter = "active",
    ) -> list[ThreadRow]:
        return self._threads.list_by_agent_user(
            agent_id=agent_id, user_id=user_id, limit=limit, archived=archived
        )

    def list_visible_threads(
        self,
        *,
        agent_id: str,
        user_id: int,
        limit: int = 50,
        archived: ThreadArchiveFilter = "active",
    ) -> list[ThreadRow]:
        """Threads this user owns, plus ones contributed on the same expert."""
        return self._threads.list_visible(
            agent_id=agent_id, user_id=user_id, limit=limit, archived=archived
        )

    def set_contributed(self, thread_id: str, contributed: bool) -> None:
        self._threads.set_contributed(thread_id, contributed)

    def list_threads_for_session(
        self,
        *,
        session_key: str,
        limit: int = 50,
        archived: ThreadArchiveFilter = "active",
    ) -> list[ThreadRow]:
        return self._threads.list_by_session(
            session_key=session_key, limit=limit, archived=archived
        )

    def latest_active_thread(self, *, session_key: str) -> ThreadRow | None:
        """Most recent conversation on this channel, ignoring empty threads."""
        return self._threads.latest_active_for_session(session_key=session_key)

    def create_thread(
        self,
        *,
        agent_id: str,
        user_id: int,
        channel_type: str,
        session_key: str,
        title: str | None = None,
        last_active: int = 0,
        thread_id: str | None = None,
    ) -> str:
        """Insert a thread row without rebinding the active session."""
        tid = thread_id or _new_thread_id()
        self._threads.insert(
            thread_id=tid,
            agent_id=agent_id,
            user_id=user_id,
            channel_type=channel_type,
            session_key=session_key,
            title=title,
            last_active=last_active,
        )
        return tid

    def ensure_thread(
        self,
        *,
        thread_id: str,
        agent_id: str,
        user_id: int,
        channel_type: str,
        session_key: str,
    ) -> str:
        """Insert *thread_id* if missing. Does not rebind the active session."""
        existing = self.get_thread(thread_id)
        if existing is not None:
            return existing.thread_id
        return self.create_thread(
            agent_id=agent_id,
            user_id=user_id,
            channel_type=channel_type,
            session_key=session_key,
            thread_id=thread_id,
            last_active=0,
        )

    def delete_thread(self, thread_id: str) -> None:
        self._threads.delete(thread_id)
        self._sessions.delete_for_thread(thread_id)

    def increment_unread(self, session_key: str, *, delta: int = 1) -> None:
        self._sessions.increment_unread(session_key, delta=delta)

    def mark_thread_read(self, thread_id: str) -> None:
        self._sessions.clear_unread_for_thread(thread_id)

    def mark_thread_read_for_user(self, thread_id: str, user_id: int) -> None:
        self._sessions.clear_unread_for_user_thread(thread_id, user_id)

    def mark_agent_read(self, agent_id: str, user_id: int) -> None:
        self._sessions.clear_unread_for_agent(agent_id, user_id)

    def unread_totals_by_agent(self, user_id: int, agent_ids: list[str]) -> dict[str, int]:
        return self._sessions.unread_totals_by_agent(user_id, agent_ids)

    def unread_counts_for_threads(self, thread_ids: list[str]) -> dict[str, int]:
        return self._sessions.unread_counts_for_threads(thread_ids)


def _new_thread_id() -> str:
    return f"thr_{new_ulid()}"


def thread_visible_to(row: ThreadRow, user_id: int) -> bool:
    """Owner, or anyone who can open an expert that this thread was contributed to.

    Rows that predate the column, and test fakes, have no ``contributed`` flag.
    Those stay private to the owner.
    """
    return row.user_id == user_id or bool(getattr(row, "contributed", False))


def thread_row_has_messages(row: ThreadRow) -> bool:
    """Infer conversation activity from thread metadata (no checkpoint I/O).

    New threads are inserted with ``last_active=0``; the first user/agent turn
    bumps ``last_active`` and usually sets ``title`` from the user text.
    """
    if row.title:
        return True
    return row.last_active > 0
