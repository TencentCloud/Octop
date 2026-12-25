"""PostgreSQL GIN store for thread_search_docs."""

from __future__ import annotations

import json
from collections.abc import Mapping, Sequence
from typing import Any

from octop.infra.db.pool import DatabasePool
from octop.infra.db.repos.thread_messages import ThreadMessageRepo
from octop.infra.db.repos.threads import ThreadRepo
from octop.infra.search.contracts import SEARCH_CANDIDATE_BATCH_SIZE
from octop.infra.search.sqlite_store import (
    EMPTY_SCOPE_SQL,
    MESSAGE_INDEX_BATCH,
    decode_candidate_cursor,
    encode_candidate_cursor,
    sort_candidate_rows,
)
from octop.infra.search.text import (
    extract_searchable_message_text,
    stream_token_shards,
    validate_encoded_tokens,
)

_STATEMENT_TIMEOUT = "2000ms"


def _source_key(message_id: str | None, generation: int, seq: int) -> str:
    if message_id:
        return f"msg:{message_id}"
    return f"seq:{generation}:{seq}"


class PostgresSearchStore:
    """Primary-DB inverted index using array_to_tsvector + GIN."""

    def __init__(
        self,
        *,
        db: DatabasePool,
        thread_repo: ThreadRepo,
        message_repo: ThreadMessageRepo,
    ) -> None:
        self._db = db
        self._threads = thread_repo
        self._messages = message_repo
        self.fts_mode = "gin"

    def close(self) -> None:
        return None

    def _delete_logical(self, conn: Any, thread_id: str, kind: str, source_key: str) -> None:
        conn.execute(
            "DELETE FROM thread_search_docs WHERE thread_id = ? AND kind = ? AND source_key = ?",
            (thread_id, kind, source_key),
        )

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
    ) -> None:
        self._delete_logical(conn, thread_id, kind, source_key)
        shards = stream_token_shards(text) if text else [[]]
        shard_count = len(shards)
        for chunk_no, tokens in enumerate(shards):
            conn.execute(
                "INSERT INTO thread_search_docs("
                "thread_id, agent_id, user_id, contributed, kind, source_key, "
                "chunk_no, shard_count, msg_seq, generation, last_active, search_tsv"
                ") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, array_to_tsvector(?::text[]))",
                (
                    thread_id,
                    agent_id,
                    user_id,
                    1 if contributed else 0,
                    kind,
                    source_key,
                    chunk_no,
                    shard_count,
                    msg_seq,
                    generation,
                    last_active,
                    list(tokens),
                ),
            )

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
        with self._db.transaction() as conn:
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

    def _index_message_rows(self, thread_id: str, generation: int, rows: Sequence[Any]) -> None:
        thread = self._threads.get(thread_id)
        if thread is None:
            return
        with self._db.transaction() as conn:
            for row in rows:
                try:
                    wire = json.loads(row.message_json)
                except json.JSONDecodeError:
                    continue
                if not isinstance(wire, dict):
                    continue
                text = extract_searchable_message_text(wire)
                self._insert_document(
                    conn,
                    thread_id=thread_id,
                    agent_id=thread.agent_id,
                    user_id=thread.user_id,
                    contributed=thread.contributed,
                    kind="message",
                    source_key=_source_key(row.message_id, generation, row.seq),
                    msg_seq=row.seq,
                    generation=generation,
                    last_active=thread.last_active,
                    text=text,
                )

    def upsert_messages(
        self,
        *,
        thread_id: str,
        generation: int,
        seq_start: int,
        seq_end: int,
        should_continue: Any | None = None,
    ) -> int:
        status, current_gen, _wv = self._messages.get_projection_state(thread_id)
        if status != "ready" or current_gen != generation:
            return 0
        indexed_max = 0
        start = max(1, int(seq_start))
        end = int(seq_end)
        while start <= end:
            if should_continue is not None and not should_continue():
                return indexed_max
            status, current_gen, _wv = self._messages.get_projection_state(thread_id)
            if status != "ready" or current_gen != generation:
                return indexed_max
            batch_end = min(end, start + MESSAGE_INDEX_BATCH - 1)
            seqs = list(range(start, batch_end + 1))
            rows = self._messages.read_rows_if_ready(
                thread_id, seqs, expected_generation=generation
            )
            if rows:
                self._index_message_rows(thread_id, generation, rows)
                indexed_max = max(indexed_max, max(int(row.seq) for row in rows))
            start = batch_end + 1
        return indexed_max

    def rebuild_thread(
        self, *, thread_id: str, generation: int, should_continue: Any | None = None
    ) -> int:
        status, current_gen, _wv = self._messages.get_projection_state(thread_id)
        if current_gen != generation:
            return 0
        thread = self._threads.get(thread_id)
        if thread is None:
            self.delete_thread(thread_id)
            return 0
        with self._db.transaction() as conn:
            conn.execute("DELETE FROM thread_search_docs WHERE thread_id = ?", (thread_id,))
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
        indexed_max = 0
        cursor = 0
        while True:
            if should_continue is not None and not should_continue():
                return indexed_max
            status, current_gen, _wv = self._messages.get_projection_state(thread_id)
            if status != "ready" or current_gen != generation:
                return indexed_max
            rows = self._messages.range_rows(thread_id, cursor, cursor + MESSAGE_INDEX_BATCH)
            if not rows:
                break
            ready_rows = self._messages.read_rows_if_ready(
                thread_id,
                [row.seq for row in rows],
                expected_generation=generation,
            )
            if not ready_rows:
                return indexed_max
            self._index_message_rows(thread_id, generation, ready_rows)
            indexed_max = max(indexed_max, max(int(row.seq) for row in ready_rows))
            cursor = int(rows[-1].seq)
            if len(rows) < MESSAGE_INDEX_BATCH:
                break
        return indexed_max

    def sync_thread_meta(self, *, thread_id: str) -> None:
        thread = self._threads.get(thread_id)
        if thread is None:
            self.delete_thread(thread_id)
            return
        with self._db.transaction() as conn:
            conn.execute(
                "UPDATE thread_search_docs SET agent_id = ?, user_id = ?, contributed = ?, "
                "last_active = ? WHERE thread_id = ?",
                (
                    thread.agent_id,
                    thread.user_id,
                    1 if thread.contributed else 0,
                    thread.last_active,
                    thread_id,
                ),
            )

    def delete_thread(self, thread_id: str) -> None:
        with self._db.transaction() as conn:
            conn.execute("DELETE FROM thread_search_docs WHERE thread_id = ?", (thread_id,))

    def delete_agent(self, agent_id: str) -> None:
        with self._db.transaction() as conn:
            conn.execute("DELETE FROM thread_search_docs WHERE agent_id = ?", (agent_id,))

    def delete_user(self, user_id: int) -> None:
        with self._db.transaction() as conn:
            conn.execute("DELETE FROM thread_search_docs WHERE user_id = ?", (user_id,))

    def _scope_sql(
        self,
        *,
        agent_ids: Sequence[str] | None,
        thread_id: str | None,
        effective_user_id: int | None,
        kind: str | None,
        alias: str = "d",
    ) -> tuple[str, list[Any]]:
        clauses: list[str] = []
        params: list[Any] = []
        if agent_ids is not None:
            if not agent_ids:
                return EMPTY_SCOPE_SQL, []
            placeholders = ",".join("?" for _ in agent_ids)
            clauses.append(f"{alias}.agent_id IN ({placeholders})")
            params.extend(list(agent_ids))
        if thread_id:
            clauses.append(f"{alias}.thread_id = ?")
            params.append(thread_id)
        if effective_user_id is not None:
            clauses.append(f"({alias}.user_id = ? OR {alias}.contributed = 1)")
            params.append(int(effective_user_id))
        if kind:
            clauses.append(f"{alias}.kind = ?")
            params.append(kind)
        extra = (" AND " + " AND ".join(clauses)) if clauses else ""
        return extra, params

    def _keyset_sql(self, cursor: dict[str, Any] | None, alias: str = "d") -> tuple[str, list[Any]]:
        if cursor is None:
            return "", []
        sql = (
            f" AND ({alias}.last_active < ? "
            f'OR ({alias}.last_active = ? AND {alias}.thread_id COLLATE "C" < ? COLLATE "C") '
            f"OR ({alias}.last_active = ? AND {alias}.thread_id = ? AND COALESCE({alias}.msg_seq, 0) < ?) "
            f"OR ({alias}.last_active = ? AND {alias}.thread_id = ? AND COALESCE({alias}.msg_seq, 0) = ? "
            f"AND {alias}.doc_id < ?))"
        )
        last_active = int(cursor["last_active"])
        thread_id = str(cursor["thread_id"])
        msg_seq = int(cursor["msg_seq"])
        doc_id = int(cursor["doc_id"])
        return sql, [
            last_active,
            last_active,
            thread_id,
            last_active,
            thread_id,
            msg_seq,
            last_active,
            thread_id,
            msg_seq,
            doc_id,
        ]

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
    ) -> Sequence[Mapping[str, Any]]:
        if agent_ids is not None and len(agent_ids) == 0:
            return []
        cleaned = validate_encoded_tokens(tokens)
        if not cleaned:
            return []
        batch = max(1, min(int(limit), SEARCH_CANDIDATE_BATCH_SIZE))
        keyset = decode_candidate_cursor(cursor)
        extra, extra_params = self._scope_sql(
            agent_ids=agent_ids,
            thread_id=thread_id,
            effective_user_id=effective_user_id,
            kind=kind,
        )
        keyset_sql, keyset_params = self._keyset_sql(keyset)
        with self._db.transaction() as conn:
            conn.execute(f"SET LOCAL statement_timeout = '{_STATEMENT_TIMEOUT}'")
            sql = (
                "SELECT d.* FROM thread_search_docs d "
                "WHERE d.shard_count = 1 AND d.search_tsv @@ ("
                "SELECT string_agg(t, ' & ')::tsquery FROM unnest(?::text[]) AS t)"
                + extra
                + keyset_sql
                + ' ORDER BY d.last_active DESC, d.thread_id COLLATE "C" DESC, '
                "COALESCE(d.msg_seq, 0) DESC, d.doc_id DESC LIMIT ?"
            )
            rows = list(
                conn.execute(sql, [cleaned, *extra_params, *keyset_params, batch]).fetchall()
            )
            sharded = self._sharded_rows(
                conn,
                tokens=cleaned,
                extra=extra,
                extra_params=extra_params,
                keyset_sql=keyset_sql,
                keyset_params=keyset_params,
                limit=batch,
            )
        merged: dict[int, Any] = {int(row["doc_id"]): row for row in rows}
        for row in sharded:
            merged[int(row["doc_id"])] = row
        ordered = sort_candidate_rows(list(merged.values()))[:batch]
        out: list[dict[str, Any]] = []
        for row in ordered:
            msg_seq = int(row["msg_seq"]) if row["msg_seq"] is not None else 0
            cursor_value = encode_candidate_cursor(
                last_active=int(row["last_active"]),
                thread_id=str(row["thread_id"]),
                msg_seq=msg_seq,
                doc_id=int(row["doc_id"]),
            )
            out.append(
                {
                    "doc_id": int(row["doc_id"]),
                    "thread_id": str(row["thread_id"]),
                    "agent_id": str(row["agent_id"]),
                    "user_id": int(row["user_id"]),
                    "contributed": int(row["contributed"]),
                    "kind": str(row["kind"]),
                    "source_key": str(row["source_key"]),
                    "chunk_no": int(row["chunk_no"]),
                    "shard_count": int(row["shard_count"]),
                    "msg_seq": int(row["msg_seq"]) if row["msg_seq"] is not None else None,
                    "generation": int(row["generation"]),
                    "last_active": int(row["last_active"]),
                    "cursor": cursor_value,
                }
            )
        return out

    def _sharded_rows(
        self,
        conn: Any,
        *,
        tokens: Sequence[str],
        extra: str,
        extra_params: Sequence[Any],
        keyset_sql: str,
        keyset_params: Sequence[Any],
        limit: int,
    ) -> list[Any]:
        probe = conn.execute(
            "SELECT 1 FROM thread_search_docs WHERE shard_count > 1 LIMIT 1"
        ).fetchone()
        if probe is None:
            return []
        found: dict[tuple[str, str, str], set[str]] = {}
        for tok in tokens:
            hits = conn.execute(
                "SELECT d.thread_id, d.kind, d.source_key FROM thread_search_docs d "
                "WHERE d.shard_count > 1 AND d.search_tsv @@ ?::tsquery" + extra,
                [tok, *extra_params],
            ).fetchall()
            for row in hits:
                key = (str(row["thread_id"]), str(row["kind"]), str(row["source_key"]))
                found.setdefault(key, set()).add(tok)
        needed = set(tokens)
        rows: list[Any] = []
        for thread_id, kind, source_key in found:
            if not needed <= found[(thread_id, kind, source_key)]:
                continue
            sql = (
                "SELECT d.* FROM thread_search_docs d WHERE d.thread_id = ? AND d.kind = ? "
                "AND d.source_key = ? AND d.chunk_no = 0" + extra + keyset_sql
            )
            row = conn.execute(
                sql, [thread_id, kind, source_key, *extra_params, *keyset_params]
            ).fetchone()
            if row is not None:
                rows.append(row)
        return sort_candidate_rows(rows)[:limit]
