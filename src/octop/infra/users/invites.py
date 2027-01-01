"""User invite codes — create, validate, redeem."""

from __future__ import annotations

import secrets
import string
import threading
import time
from collections import deque
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any

from octop.infra.db.repos._base import now_ts
from octop.infra.db.repos.invites import InviteRepo, InviteRow, invite_status_payload
from octop.infra.db.services import SharedServices
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.users.identity import Role, User
from octop.infra.users.password import hash_password, validate_password_policy
from octop.infra.users.permissions import assert_can_assign_permissions
from octop.infra.utils.locale import normalize_locale

DEFAULT_EXPIRES_DAYS = 7
MIN_EXPIRES_DAYS = 1
MAX_EXPIRES_DAYS = 90
DEFAULT_MAX_USES = 1
MAX_INVITE_USES = 2_147_483_647
_CODE_ALPHABET = string.ascii_letters + string.digits
_CODE_LENGTH = 11

RATE_LIMIT_BURST = 20
RATE_LIMIT_WINDOW = 60.0


@dataclass
class InviteRateLimiter:
    """Simple IP/client burst limiter for public invite endpoints."""

    now: Callable[[], float] = field(default=time.monotonic)
    _attempts: dict[str, deque[float]] = field(default_factory=dict)
    _lock: threading.Lock = field(default_factory=threading.Lock)

    def check(self, client_id: str) -> None:
        cutoff = self.now() - RATE_LIMIT_WINDOW
        with self._lock:
            bucket = self._attempts.setdefault(client_id, deque())
            while bucket and bucket[0] < cutoff:
                bucket.popleft()
            if len(bucket) >= RATE_LIMIT_BURST:
                raise OctopError(ErrorCode.INVITE_RATE_LIMITED, "too many invite attempts")
            bucket.append(self.now())


_PUBLIC_LIMITER = InviteRateLimiter()


def generate_invite_code() -> str:
    return "".join(secrets.choice(_CODE_ALPHABET) for _ in range(_CODE_LENGTH))


def invite_path(code: str) -> str:
    """Canonical share path for invite redemption UI."""
    return f"/invite?code={code}"


def build_invite_url(base_url: str, code: str) -> str:
    return f"{base_url.rstrip('/')}{invite_path(code)}"


class InviteService:
    def __init__(self, services: SharedServices) -> None:
        self._services = services

    @property
    def _repo(self) -> InviteRepo:
        return self._services.invite_repo

    def create(
        self,
        *,
        created_by: int,
        actor_username: str,
        note: str | None = None,
        expires_in_days: int = DEFAULT_EXPIRES_DAYS,
        max_uses: int = DEFAULT_MAX_USES,
        role_name: str | None = None,
        role: str | None = None,
        create_default_expert: bool = True,
        expert_template_id: str | None = None,
    ) -> InviteRow:
        days = int(expires_in_days)
        if days < MIN_EXPIRES_DAYS or days > MAX_EXPIRES_DAYS:
            raise OctopError(
                ErrorCode.FORBIDDEN,
                f"expires_in_days must be between {MIN_EXPIRES_DAYS} and {MAX_EXPIRES_DAYS}",
                status=400,
            )
        cleaned = note.strip() if isinstance(note, str) else None
        if cleaned == "":
            cleaned = None
        expires_at = now_ts() + days * 86400
        # Extremely unlikely collision; retry a few times.
        for _ in range(8):
            code = generate_invite_code()
            if self._repo.get_by_code(code) is None:
                row = self._repo.create(
                    code=code,
                    created_by=created_by,
                    expires_at=expires_at,
                    note=cleaned,
                    max_uses=max_uses,
                    role_name=role_name,
                    role=role,
                    create_default_expert=create_default_expert,
                    expert_template_id=expert_template_id,
                )
                self._services.audit_repo.write(
                    actor=actor_username,
                    action="invite.create",
                    target=code,
                )
                return row
        raise OctopError(ErrorCode.INTERNAL_ERROR, "failed to allocate invite code")

    def list_all(self) -> list[dict[str, object]]:
        return [invite_status_payload(row) for row in self._repo.list_all()]

    def set_enabled(self, invite_id: int, *, enabled: bool, actor: User) -> dict[str, object]:
        if enabled and not actor.is_admin:
            invite = self._repo.get(invite_id)
            if invite is None:
                raise OctopError(ErrorCode.NOT_FOUND, "invite not found")
            role_id, permissions, _, _ = _role_defaults_for_invite(self._services.db, invite)
            if role_id == Role.ADMIN:
                raise OctopError(
                    ErrorCode.FORBIDDEN,
                    "only an administrator can invite the administrator role",
                )
            assert_can_assign_permissions(actor, permissions)
        try:
            after = self._repo.set_enabled(invite_id, enabled)
        except ValueError as exc:
            raise OctopError(
                ErrorCode.INVITE_EXHAUSTED, "invite has reached its registration limit"
            ) from exc
        if after is None:
            raise OctopError(ErrorCode.NOT_FOUND, "invite not found")
        self._services.audit_repo.write(
            actor=actor.username,
            action="invite.enable" if enabled else "invite.disable",
            target=after.code,
        )
        return invite_status_payload(after)

    def list_users(self, invite_id: int, *, page: int, page_size: int) -> dict[str, object]:
        if self._repo.get(invite_id) is None:
            raise OctopError(ErrorCode.NOT_FOUND, "invite not found")
        users, total = self._repo.list_users(
            invite_id, limit=page_size, offset=(page - 1) * page_size
        )
        return {"users": users, "total": total, "page": page, "page_size": page_size}

    def _usable_invite(self, code: str) -> InviteRow:
        row = self._repo.get_by_code(code)
        if row is None:
            raise OctopError(ErrorCode.INVITE_INVALID, "invite not found")
        status = row.status()
        if status == "expired":
            raise OctopError(ErrorCode.INVITE_EXPIRED, "invite expired")
        if status == "disabled":
            raise OctopError(ErrorCode.INVITE_DISABLED, "invite disabled")
        return row

    def validate(self, code: str) -> dict[str, object]:
        cleaned = (code or "").strip()
        if not cleaned:
            raise OctopError(ErrorCode.INVITE_INVALID, "invite code required", status=400)
        row = self._usable_invite(cleaned)
        _role_defaults_for_invite(self._services.db, row)
        return {"ok": True, "expires_at": row.expires_at}

    def redeem(
        self,
        *,
        code: str,
        username: str,
        password: str,
        display_name: str | None,
        locale: str | None,
        register_user: Callable[[User], None],
        email: str | None = None,
    ) -> User:
        from octop.infra.users.email import parse_optional_email

        cleaned_code = (code or "").strip()
        cleaned_username = (username or "").strip()
        if not cleaned_code:
            raise OctopError(ErrorCode.INVITE_INVALID, "invite code required", status=400)
        if not cleaned_username:
            raise OctopError(ErrorCode.USERNAME_TAKEN, "username must not be empty", status=400)
        from octop.infra.utils.paths import is_single_path_segment

        if not is_single_path_segment(cleaned_username):
            raise OctopError(
                ErrorCode.SLASH_BAD_ARGS,
                "username must be a single directory name",
                status=400,
            )
        validate_password_policy(password)
        loc = normalize_locale(locale)
        name = display_name.strip() if isinstance(display_name, str) else None
        if name == "":
            name = None
        normalized_email = parse_optional_email(email)
        account_role, perm_list, policy_pairs, role_name = _role_defaults_for_invite(
            self._services.db,
            self._usable_invite(cleaned_code),
        )
        try:
            user_id, _invite = self._repo.redeem_creating_user(
                code=cleaned_code,
                username=cleaned_username,
                password_hash=hash_password(password),
                display_name=name,
                locale=loc,
                email=normalized_email,
                account_role=account_role,
                permissions=perm_list,
                policies=policy_pairs,
                role_name=role_name,
            )
        except LookupError as exc:
            raise OctopError(ErrorCode.INVITE_INVALID, "invite not found") from exc
        except ValueError as exc:
            reason = str(exc)
            if reason == "username_taken":
                raise OctopError(
                    ErrorCode.USERNAME_TAKEN,
                    f"username {cleaned_username!r} already exists",
                ) from exc
            if reason == "email_taken":
                raise OctopError(
                    ErrorCode.EMAIL_TAKEN,
                    f"email {normalized_email!r} already exists",
                ) from exc
            if reason == "expired":
                raise OctopError(ErrorCode.INVITE_EXPIRED, "invite expired") from exc
            if reason == "disabled":
                raise OctopError(ErrorCode.INVITE_DISABLED, "invite disabled") from exc
            raise OctopError(ErrorCode.INVITE_INVALID, "invite not usable") from exc

        user = User(
            id=user_id,
            username=cleaned_username,
            role=account_role,
            display_name=name,
            locale=loc,
            permissions=perm_list,
        )
        register_user(user)
        self._services.audit_repo.write(
            actor=cleaned_username,
            action="invite.redeem",
            target=cleaned_code,
        )
        return user


def _role_defaults_for_invite(
    db: Any, invite: Any
) -> tuple[str, list[str], list[tuple[str, str]], str | None]:
    """Resolve the role template named on the invite into users.role defaults.

    ``users.role`` stores the template public id. Legacy invites with no role
    id/name create a plain ``user``. A stored id/name that no longer matches a
    template fails redeem.
    """
    if invite is None:
        return Role.USER, [], [], None
    role_id = getattr(invite, "role", None)
    if not isinstance(role_id, str) or not role_id:
        role_id = None
    role_name = getattr(invite, "role_name", None)
    from octop.infra.db.repos.user_roles import UserRoleRepo
    from octop.infra.users.permissions import PERMISSIONS, is_plugin_app_permission

    repo = UserRoleRepo(db)
    if role_id is not None:
        role = repo.get(role_id)
    elif isinstance(role_name, str) and role_name:
        role = repo.get_by_name(role_name)
    else:
        return Role.USER, [], [], None
    if role is None:
        raise OctopError(
            ErrorCode.INVITE_ROLE_MISSING,
            "invite role no longer exists",
            status=409,
        )
    if role.is_admin:
        return role.user_role_id, [], [], role.user_role_name
    permissions = [
        key for key in role.permissions if key in PERMISSIONS or is_plugin_app_permission(key)
    ]
    return (
        role.user_role_id,
        permissions,
        list(role.policies),
        role.user_role_name,
    )


def check_invite_rate_limit(client_id: str) -> None:
    _PUBLIC_LIMITER.check(client_id)
