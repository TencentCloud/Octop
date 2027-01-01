"""Owner-scoped storage for explicitly saved interactive answers."""

from __future__ import annotations

import json
from typing import Any

from octop.infra.db.pool import DatabasePool
from octop.infra.db.repos._base import now_ts
from octop.infra.utils.ulid import new_ulid

_FIELDS = "artifact_id, agent_id, thread_id, title, kind, favorite, archived, revision, updated_at"


class ArtifactRepo:
    def __init__(self, db: DatabasePool):
        self._db = db

    def list_owned(self, user: int) -> list[dict[str, Any]]:
        with self._db.connect() as c:
            return [
                dict(r)
                for r in c.execute(
                    f"SELECT {_FIELDS} FROM ui_artifacts WHERE user_id=? ORDER BY updated_at DESC, id DESC",
                    (user,),
                ).fetchall()
            ]

    def get(self, user: int, key: str) -> dict[str, Any] | None:
        with self._db.connect() as c:
            row = c.execute(
                f"SELECT {_FIELDS}, versions_json FROM ui_artifacts WHERE user_id=? AND artifact_id=?",
                (user, key),
            ).fetchone()
        if row is None:
            return None
        result = dict(row)
        result["versions"] = json.loads(result.pop("versions_json"))
        return result

    def create(self, user: int, agent: str, thread: str, title: str, kind: str, source: str) -> str:
        key = new_ulid()
        with self._db.transaction() as c:
            c.execute(
                "INSERT INTO ui_artifacts (artifact_id,user_id,agent_id,thread_id,title,kind,versions_json,updated_at) VALUES(?,?,?,?,?,?,?,?)",
                (
                    key,
                    user,
                    agent,
                    thread,
                    title,
                    kind,
                    json.dumps([source], ensure_ascii=False),
                    now_ts(),
                ),
            )
        return key

    def replace(
        self,
        user: int,
        key: str,
        revision: int,
        title: str,
        favorite: bool,
        archived: bool,
        versions: list[str],
    ) -> bool:
        with self._db.transaction() as c:
            cursor = c.execute(
                "UPDATE ui_artifacts SET title=?,favorite=?,archived=?,versions_json=?,revision=revision+1,updated_at=? WHERE user_id=? AND artifact_id=? AND revision=?",
                (
                    title,
                    int(favorite),
                    int(archived),
                    json.dumps(versions, ensure_ascii=False),
                    now_ts(),
                    user,
                    key,
                    revision,
                ),
            )
            return bool(cursor.rowcount)

    def delete(self, user: int, key: str, revision: int) -> bool:
        with self._db.transaction() as c:
            return bool(
                c.execute(
                    "DELETE FROM ui_artifacts WHERE user_id=? AND artifact_id=? AND revision=?",
                    (user, key, revision),
                ).rowcount
            )
