"""Shared title and message indexing for SQLite FTS5 and PostgreSQL GIN."""

from __future__ import annotations

from abc import ABC, abstractmethod
from collections.abc import Callable
from contextlib import AbstractContextManager
from typing import Any

from octop.infra.db.repos.thread_messages import ThreadMessageRepo
from octop.infra.db.repos.threads import ThreadRepo
from octop.infra.search.snapshot import decode_message_json
from octop.infra.search.text import extract_searchable_message_text

MESSAGE_INDEX_BATCH = 200


class SearchIndexWriter(ABC):
    def __init__(self, thread_repo: ThreadRepo, message_repo: ThreadMessageRepo) -> None:
        self._threads = thread_repo
        self._messages = message_repo

    @abstractmethod
    def _write_transaction(self) -> AbstractContextManager[Any]: ...

    @abstractmethod
    def _insert_document(
        self,
        conn: Any,
        *,
        thread_id: str,
        agent_id: str,
        user_id: int,
        contributed: bool,
        kind: str,
        source_key: str,
        msg_seq: int | None,
        generation: int,
        last_active: int,
        text: str,
    ) -> None: ...

    @abstractmethod
    def delete_thread(self, thread_id: str) -> None: ...

    def upsert_title(
        self,
        *,
        thread_id: str,
        agent_id: str,
        user_id: int,
        title: str,
        last_active: int,
        contributed: bool,
        generation: int,
    ) -> None:
        with self._write_transaction() as conn:
            self._insert_document(
                conn,
                thread_id=thread_id,
                agent_id=agent_id,
                user_id=user_id,
                contributed=contributed,
                kind="title",
                source_key="title",
                msg_seq=None,
                generation=generation,
                last_active=last_active,
                text=title,
            )

    def upsert_messages(
        self,
        *,
        thread_id: str,
        generation: int,
        seq_start: int,
        seq_end: int,
        should_continue: Callable[[], bool] | None = None,
    ) -> int:
        indexed_max = 0
        for start in range(max(1, seq_start), seq_end + 1, MESSAGE_INDEX_BATCH):
            if should_continue is not None and not should_continue():
                break
            # Each batch reads the projection generation and message bodies
            # together, releasing the primary connection before indexing.
            rows = self._messages.read_rows_if_ready(
                thread_id,
                range(start, min(start + MESSAGE_INDEX_BATCH, seq_end + 1)),
                expected_generation=generation,
            )
            if rows is None:
                break
            if not rows:
                continue
            thread = self._threads.get(thread_id)
            if thread is None:
                break
            with self._write_transaction() as conn:
                for row in rows:
                    wire = decode_message_json(row.message_json)
                    if wire is None:
                        continue
                    self._insert_document(
                        conn,
                        thread_id=thread_id,
                        agent_id=thread.agent_id,
                        user_id=thread.user_id,
                        contributed=thread.contributed,
                        kind="message",
                        source_key=f"msg:{row.message_id}"
                        if row.message_id
                        else f"seq:{generation}:{row.seq}",
                        msg_seq=row.seq,
                        generation=generation,
                        last_active=thread.last_active,
                        text=extract_searchable_message_text(wire),
                    )
            indexed_max = rows[-1].seq
        return indexed_max

    def rebuild_thread(
        self, *, thread_id: str, generation: int, should_continue: Callable[[], bool] | None = None
    ) -> int:
        status, current_gen, _wv = self._messages.get_projection_state(thread_id)
        if current_gen != generation:
            return 0
        thread = self._threads.get(thread_id)
        self.delete_thread(thread_id)
        if thread is None:
            return 0
        if thread.title:
            self.upsert_title(
                thread_id=thread_id,
                agent_id=thread.agent_id,
                user_id=thread.user_id,
                title=thread.title,
                last_active=thread.last_active,
                contributed=thread.contributed,
                generation=generation,
            )
        if status != "ready":
            return 0
        return self.upsert_messages(
            thread_id=thread_id,
            generation=generation,
            seq_start=1,
            seq_end=self._messages.head(thread_id),
            should_continue=should_continue,
        )
