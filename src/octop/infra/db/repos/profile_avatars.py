"""Uploaded portraits stored in the control-plane database."""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass
from itertools import batched
from typing import Any

from octop.infra.db.pool import DatabasePool
from octop.infra.db.repos._base import now_ts, sql_in_placeholders


def _as_bytes(value: Any) -> bytes:
    if isinstance(value, memoryview):
        return value.tobytes()
    return bytes(value)


@dataclass(frozen=True)
class ProfileAvatar:
    media_type: str
    content: bytes
    updated_at: int


class ProfileAvatarRepo:
    def __init__(self, db: DatabasePool) -> None:
        self._db = db

    def get_updated_at(self, owner_kind: str, owner_id: str) -> int | None:
        return self.get_updated_at_many(owner_kind, [owner_id]).get(owner_id)

    def get_updated_at_many(self, owner_kind: str, owner_ids: Iterable[str]) -> dict[str, int]:
        """Read URL versions without fetching the portrait bytes."""
        versions: dict[str, int] = {}
        with self._db.connect() as conn:
            for batch in batched(dict.fromkeys(owner_ids), 900):
                placeholders = sql_in_placeholders(len(batch))
                rows = conn.execute(
                    "SELECT owner_id, updated_at FROM profile_avatars "
                    f"WHERE owner_kind = ? AND owner_id IN ({placeholders})",
                    (owner_kind, *batch),
                ).fetchall()
                versions.update((str(row["owner_id"]), int(row["updated_at"])) for row in rows)
        return versions

    def get(self, owner_kind: str, owner_id: str) -> ProfileAvatar | None:
        with self._db.connect() as conn:
            row = conn.execute(
                """
                SELECT media_type, content, updated_at
                FROM profile_avatars
                WHERE owner_kind = ? AND owner_id = ?
                """,
                (owner_kind, owner_id),
            ).fetchone()
        if row is None:
            return None
        return ProfileAvatar(
            media_type=str(row["media_type"]),
            content=_as_bytes(row["content"]),
            updated_at=int(row["updated_at"]),
        )

    def put(self, owner_kind: str, owner_id: str, content: bytes, media_type: str) -> int:
        updated_at = now_ts()
        with self._db.transaction() as conn:
            conn.execute(
                """
                INSERT INTO profile_avatars(owner_kind, owner_id, media_type, content, updated_at)
                VALUES (?, ?, ?, ?, ?)
                ON CONFLICT(owner_kind, owner_id) DO UPDATE SET
                  media_type = excluded.media_type,
                  content = excluded.content,
                  updated_at = excluded.updated_at
                """,
                (owner_kind, owner_id, media_type, content, updated_at),
            )
        return updated_at

    def delete(self, owner_kind: str, owner_id: str) -> None:
        with self._db.transaction() as conn:
            conn.execute(
                "DELETE FROM profile_avatars WHERE owner_kind = ? AND owner_id = ?",
                (owner_kind, owner_id),
            )
