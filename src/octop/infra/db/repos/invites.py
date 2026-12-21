"""User invite table access."""

from __future__ import annotations

import json
from dataclasses import dataclass
from typing import Any

from octop.infra.db.pool import DatabasePool
from octop.infra.db.repos._base import DbRow, insert_returning_id, map_rows, now_ts
from octop.infra.utils.ulid import new_ulid


def _optional_text(raw: object) -> str | None:
    if isinstance(raw, str) and raw.strip():
        return raw.strip()
    return None


@dataclass(frozen=True)
class InviteRow:
    id: int
    code: str
    created_by: int
    note: str | None
    created_at: int
    expires_at: int
    enabled: bool
    use_count: int = 0
    max_uses: int | None = None
    role_name: str | None = None
    role: str | None = None
    create_default_expert: bool = True
    expert_template_id: str | None = None

    @classmethod
    def from_row(cls, row: DbRow) -> InviteRow:
        keys = set(row.keys())
        return cls(
            id=int(row["id"]),
            code=str(row["code"]),
            created_by=int(row["created_by"]),
            note=row["note"],
            created_at=int(row["created_at"]),
            expires_at=int(row["expires_at"]),
            enabled=bool(row["enabled"]),
            use_count=int(row["use_count"]),
            max_uses=int(row["max_uses"]) if row["max_uses"] is not None else None,
            role_name=_optional_text(row["role_name"]) if "role_name" in keys else None,
            role=_optional_text(row["role"]) if "role" in keys else None,
            create_default_expert=(
                bool(row["create_default_expert"])
                if "create_default_expert" in keys and row["create_default_expert"] is not None
                else True
            ),
            expert_template_id=(
                _optional_text(row["expert_template_id"]) if "expert_template_id" in keys else None
            ),
        )

    @property
    def exhausted(self) -> bool:
        return self.max_uses is not None and self.use_count >= self.max_uses

    def status(self, *, now: int | None = None) -> str:
        ts = now if now is not None else now_ts()
        if not self.enabled or self.exhausted:
            return "disabled"
        if self.expires_at <= ts:
            return "expired"
        return "active"


class InviteRepo:
    def __init__(self, db: DatabasePool) -> None:
        self._db = db

    def create(
        self,
        *,
        code: str,
        created_by: int,
        expires_at: int,
        note: str | None = None,
        role_name: str | None = None,
        role: str | None = None,
        max_uses: int | None = None,
        create_default_expert: bool = True,
        expert_template_id: str | None = None,
    ) -> InviteRow:
        ts = now_ts()
        with self._db.transaction() as conn:
            invite_id = insert_returning_id(
                conn,
                "INSERT INTO user_invites("
                "code, created_by, note, created_at, expires_at, role_name, role, max_uses, "
                "create_default_expert, expert_template_id"
                ") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    code,
                    created_by,
                    note,
                    ts,
                    expires_at,
                    role_name,
                    role,
                    max_uses,
                    int(create_default_expert),
                    expert_template_id,
                ),
            )
        row = self.get(invite_id)
        assert row is not None
        return row

    def get(self, invite_id: int) -> InviteRow | None:
        with self._db.connect() as conn:
            row = conn.execute("SELECT * FROM user_invites WHERE id = ?", (invite_id,)).fetchone()
        return InviteRow.from_row(row) if row else None

    def get_by_code(self, code: str) -> InviteRow | None:
        with self._db.connect() as conn:
            row = conn.execute("SELECT * FROM user_invites WHERE code = ?", (code,)).fetchone()
        return InviteRow.from_row(row) if row else None

    def list_all(self) -> list[InviteRow]:
        with self._db.connect() as conn:
            rows = conn.execute(
                "SELECT * FROM user_invites ORDER BY created_at DESC, id DESC"
            ).fetchall()
        return map_rows(rows, InviteRow)

    def set_enabled(self, invite_id: int, enabled: bool) -> InviteRow | None:
        enabled_value = int(enabled)
        with self._db.transaction() as conn:
            row = conn.execute(
                "UPDATE user_invites SET enabled = ? WHERE id = ? "
                "AND (? = 0 OR max_uses IS NULL OR use_count < max_uses) RETURNING *",
                (enabled_value, invite_id, enabled_value),
            ).fetchone()
            if row is not None:
                return InviteRow.from_row(row)
            if (
                enabled
                and conn.execute("SELECT 1 FROM user_invites WHERE id = ?", (invite_id,)).fetchone()
            ):
                raise ValueError("exhausted")
            return None

    def list_users(
        self, invite_id: int, *, limit: int, offset: int
    ) -> tuple[list[dict[str, Any]], int]:
        with self._db.connect() as conn:
            total = conn.execute(
                "SELECT COUNT(*) FROM user_invite_redemptions WHERE invite_id = ?", (invite_id,)
            ).fetchone()[0]
            rows = conn.execute(
                "SELECT u.id, u.username, u.display_name, u.email, u.created_at, r.redeemed_at "
                "FROM user_invite_redemptions r JOIN users u ON u.id = r.user_id "
                "WHERE r.invite_id = ? ORDER BY r.redeemed_at DESC, r.id DESC LIMIT ? OFFSET ?",
                (invite_id, limit, offset),
            ).fetchall()
        return [dict(row) for row in rows], int(total)

    def redeem_creating_user(
        self,
        *,
        code: str,
        username: str,
        password_hash: str,
        display_name: str | None,
        locale: str,
        email: str | None = None,
        account_role: str = "user",
        permissions: list[str] | None = None,
        policies: list[tuple[str, str]] | None = None,
        role_name: str | None = None,
    ) -> tuple[int, InviteRow]:
        """Create a user and record the redemption in one transaction.

        ``account_role`` is the role-template public id written to ``users.role``.

        Returns ``(user_id, invite)`` with the updated redemption count.
        Raises ``LookupError`` when the invite is missing, ``ValueError`` with
        status ``disabled`` / ``expired`` / ``username_taken`` /
        ``email_taken``.
        """
        with self._db.transaction() as conn:
            lock = " FOR UPDATE" if self._db.dialect == "postgresql" else ""
            row = conn.execute(
                "SELECT * FROM user_invites WHERE code = ?" + lock, (code,)
            ).fetchone()
            ts = now_ts()
            if row is None:
                raise LookupError("invite not found")
            invite = InviteRow.from_row(row)
            status = invite.status(now=ts)
            if status != "active":
                raise ValueError(status)

            existing = conn.execute(
                "SELECT id FROM users WHERE username = ?", (username,)
            ).fetchone()
            if existing is not None:
                raise ValueError("username_taken")
            if email:
                email_owner = conn.execute(
                    "SELECT id FROM users WHERE email = ?", (email,)
                ).fetchone()
                if email_owner is not None:
                    raise ValueError("email_taken")

            perm_list = list(permissions or [])
            user_id = insert_returning_id(
                conn,
                "INSERT INTO users(username, password_hash, role, display_name, locale, "
                "email, sso_provider_id, sso_subject, disabled, created_at, permissions, "
                "role_name) "
                "VALUES (?, ?, ?, ?, ?, ?, NULL, NULL, 0, ?, ?, ?)",
                (
                    username,
                    password_hash,
                    account_role,
                    display_name,
                    locale,
                    email,
                    ts,
                    json.dumps(perm_list, ensure_ascii=False),
                    role_name if role_name is not None else invite.role_name,
                ),
            )
            if policies:
                _insert_named_policies(conn, user_id=user_id, policies=policies, ts=ts)
            conn.execute(
                "INSERT INTO user_invite_redemptions(invite_id, user_id, redeemed_at) "
                "VALUES (?, ?, ?)",
                (invite.id, user_id, ts),
            )
            updated = conn.execute(
                "UPDATE user_invites SET use_count = use_count + 1, "
                "enabled = CASE WHEN use_count + 1 >= max_uses THEN 0 ELSE enabled END "
                "WHERE id = ? RETURNING *",
                (invite.id,),
            ).fetchone()
            assert updated is not None
            return user_id, InviteRow.from_row(updated)


def _insert_named_policies(
    conn: Any,
    *,
    user_id: int,
    policies: list[tuple[str, str]],
    ts: int,
) -> None:
    for name, value in policies:
        conn.execute(
            """
            INSERT INTO user_policies(
              policy_id, user_id, name, enabled, value, created_at, updated_at
            )
            VALUES (?, ?, ?, 1, ?, ?, ?)
            ON CONFLICT(user_id, name) DO UPDATE SET
              enabled = 1,
              value = excluded.value,
              updated_at = excluded.updated_at
            """,
            (new_ulid(), user_id, name, value, ts, ts),
        )


def invite_status_payload(invite: InviteRow, *, now: int | None = None) -> dict[str, Any]:
    ts = now if now is not None else now_ts()
    return {
        "id": invite.id,
        "code": invite.code,
        "note": invite.note,
        "created_by": invite.created_by,
        "created_at": invite.created_at,
        "expires_at": invite.expires_at,
        "enabled": invite.enabled,
        "use_count": invite.use_count,
        "max_uses": invite.max_uses,
        "status": invite.status(now=ts),
        "role_name": invite.role_name,
        "role": invite.role,
        "create_default_expert": invite.create_default_expert,
        "expert_template_id": invite.expert_template_id,
    }
