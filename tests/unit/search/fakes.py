"""In-memory worker/store doubles for PR 3 search tests."""

from __future__ import annotations

import json
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from typing import Any

from tests.unit.search.text_double import TextDouble, build_search_tokens

from octop.infra.search.contracts import SearchScopeFilter, SearchStatusSnapshot


def _desc_text(value: str) -> tuple[int, ...]:
    return tuple(-ord(ch) for ch in value)


@dataclass
class FakeDoc:
    doc_id: int
    thread_id: str
    agent_id: str
    user_id: int
    contributed: bool
    kind: str
    source_key: str
    msg_seq: int | None
    generation: int
    last_active: int
    text: str
    tokens: set[str] = field(default_factory=set)

    def cursor(self) -> str:
        seq = self.msg_seq if self.msg_seq is not None else 0
        return f"{self.last_active}|{self.thread_id}|{seq}|{self.doc_id}"

    def sort_key(self) -> tuple[Any, ...]:
        seq = self.msg_seq if self.msg_seq is not None else 0
        return (-self.last_active, _desc_text(self.thread_id), -seq, -self.doc_id)

    def as_candidate(self) -> dict[str, Any]:
        return {
            "doc_id": self.doc_id,
            "thread_id": self.thread_id,
            "agent_id": self.agent_id,
            "user_id": self.user_id,
            "contributed": int(self.contributed),
            "kind": self.kind,
            "source_key": self.source_key,
            "chunk_no": 0,
            "shard_count": 1,
            "msg_seq": self.msg_seq,
            "generation": self.generation,
            "last_active": self.last_active,
            "cursor": self.cursor(),
        }


class FakeSearchStore:
    def __init__(self) -> None:
        self.docs: list[FakeDoc] = []
        self._next_id = 1

    def add(self, **kwargs: Any) -> FakeDoc:
        text = str(kwargs.pop("text", ""))
        doc = FakeDoc(
            doc_id=self._next_id, text=text, tokens=set(build_search_tokens(text)), **kwargs
        )
        self._next_id += 1
        self.docs.append(doc)
        return doc

    def search_candidates(
        self,
        *,
        tokens: Sequence[str],
        agent_ids: Sequence[str] | None,
        thread_id: str | None,
        limit: int,
        cursor: str | None,
        effective_user_id: int | None = None,
        kind: str | None = None,
    ) -> list[Mapping[str, Any]]:
        wanted = set(tokens)
        rows = []
        for doc in self.docs:
            if kind is not None and doc.kind != kind:
                continue
            if thread_id is not None and doc.thread_id != thread_id:
                continue
            if agent_ids is not None and doc.agent_id not in set(agent_ids):
                continue
            if effective_user_id is not None and not (
                doc.user_id == effective_user_id or doc.contributed
            ):
                continue
            if wanted and not wanted.issubset(doc.tokens):
                continue
            rows.append(doc)
        rows.sort(key=lambda item: item.sort_key())
        if cursor:
            keys = [doc.cursor() for doc in rows]
            if cursor in keys:
                rows = rows[keys.index(cursor) + 1 :]
            else:
                # Cursor may be a title-fallback token; ignore unknown forms.
                pass
        return [doc.as_candidate() for doc in rows[:limit]]

    def set_contributed(self, thread_id: str, contributed: bool) -> None:
        for doc in self.docs:
            if doc.thread_id == thread_id:
                doc.contributed = contributed


class FakeSearchWorker:
    def __init__(self, store: FakeSearchStore | None = None) -> None:
        self.store = store
        self.activated = False
        self.build_epoch = 1
        self.state = "idle"
        self.warmup_calls: list[SearchScopeFilter] = []

    def warmup(
        self, *, scope: SearchScopeFilter, retry_failed: bool = False
    ) -> SearchStatusSnapshot:
        del retry_failed
        self.warmup_calls.append(scope)
        self.activated = True
        self.state = "complete"
        return self.status(scope=scope)

    def status(self, *, scope: SearchScopeFilter) -> SearchStatusSnapshot:
        del scope
        return SearchStatusSnapshot(
            activated=self.activated,
            state=self.state if self.activated else "idle",
            build_epoch=self.build_epoch,
            total_threads=0,
            ready_threads=0,
            pending_ready_threads=0,
            pending_legacy_threads=0,
            failed_threads=0,
            running=False,
        )


def message_json(text: str, *, message_id: str | None = None) -> str:
    payload: dict[str, Any] = {"type": "human", "content": text, "role": "user"}
    if message_id:
        payload["id"] = message_id
    return json.dumps(payload, ensure_ascii=False)


TEXT = TextDouble()
