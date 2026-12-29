"""UserManager — process-singleton user lifecycle."""

from __future__ import annotations

import asyncio
import builtins
import hashlib
import logging
import re
import shutil
import sqlite3
import time
from pathlib import Path
from typing import Any

try:
    from psycopg import errors as pg_errors
except ImportError:  # pragma: no cover - optional PostgreSQL driver
    pg_errors = None  # type: ignore[assignment]

from octop.infra.db.repos._base import UNSET
from octop.infra.db.repos.audit import ACTOR_ADMIN
from octop.infra.db.repos.users import UserRepo
from octop.infra.db.services import SharedServices
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.users.email import normalize_email, parse_optional_email
from octop.infra.users.identity import Role, User
from octop.infra.users.password import hash_password, validate_password_policy, verify_password
from octop.infra.users.permissions import validate_permission_keys
from octop.infra.users.preferences import (
    ModelReasoningPreference,
    RemoteBrowserBookmark,
    get_remote_browser_bookmarks_from_json,
    merge_model_preferences_json,
    merge_onboarding_completed_json,
    merge_preferences_json,
    validate_remote_browser_bookmarks,
)
from octop.infra.utils.locale import normalize_locale

logger = logging.getLogger(__name__)
_USERNAME_ALLOWED = re.compile(r"[^a-zA-Z0-9_.-]")
_MAX_USERNAME_LENGTH = 64


def allocate_username(repo: UserRepo, claims: dict[str, Any], subject: str) -> str:
    """Return an available username derived from OIDC claims and subject."""
    preferred = claims.get("preferred_username")
    email = claims.get("email")
    candidate = preferred if isinstance(preferred, str) and preferred.strip() else None
    if candidate is None and isinstance(email, str) and email.strip():
        candidate = email.strip().split("@", maxsplit=1)[0]
    if candidate is None:
        candidate = f"sso_{hashlib.sha256(subject.encode()).hexdigest()[:12]}"

    base = _USERNAME_ALLOWED.sub("", candidate)[:_MAX_USERNAME_LENGTH]
    if not base:
        base = f"sso_{hashlib.sha256(subject.encode()).hexdigest()[:12]}"

    username = base
    suffix = 2
    while repo.get_by_username(username) is not None:
        marker = f"_{suffix}"
        username = f"{base[: _MAX_USERNAME_LENGTH - len(marker)]}{marker}"
        suffix += 1
    return username


def _normalized_claim_email(claims: dict[str, Any]) -> str | None:
    return normalize_email(claims.get("email") if isinstance(claims.get("email"), str) else None)


def _claim_display_name(claims: dict[str, Any]) -> str | None:
    name = claims.get("name")
    return name.strip() if isinstance(name, str) and name.strip() else None


def _is_unique_violation(exc: BaseException) -> bool:
    if isinstance(exc, sqlite3.IntegrityError):
        return "unique" in str(exc).lower()
    return pg_errors is not None and isinstance(exc, pg_errors.UniqueViolation)


class UserManager:
    """Owns the in-memory dict of ``User`` objects.

    User management only — agent lifecycle is now handled by AgentManager.
    """

    def __init__(self, services: SharedServices):
        self._services = services
        self._users: dict[str, User] = {}
        self._lock = asyncio.Lock()
        self._login_max_attempts = max(1, services.config.login_max_attempts)
        self._login_lockout_seconds = max(60, services.config.login_lockout_seconds)

    def replace_services(self, services: SharedServices) -> None:
        """Point at a new SharedServices (control-plane DB rebind during setup)."""
        self._services = services
        self._login_max_attempts = max(1, services.config.login_max_attempts)
        self._login_lockout_seconds = max(60, services.config.login_lockout_seconds)

    # ----- lifecycle -----

    async def boot(self) -> None:
        async with self._lock:
            for row in self._services.user_repo.list(include_disabled=False):
                user = User(
                    id=row.id,
                    username=row.username,
                    role=str(row.role),
                    display_name=row.display_name,
                    locale=normalize_locale(row.locale),
                    permissions=list(row.permissions),
                )
                self._users[row.username] = user

    async def shutdown_all(self) -> None:
        async with self._lock:
            self._users.clear()

    # ----- CRUD -----

    async def create(
        self,
        *,
        username: str,
        password: str | None = None,
        role: Role | str,
        display_name: str | None = None,
        locale: str | None = None,
        permissions: builtins.list[str] | None = None,
        email: str | None = None,
        role_name: str | None = None,
        directory_provider_id: int | None = None,
    ) -> User:
        if not username:
            raise OctopError(ErrorCode.USERNAME_TAKEN, "username must not be empty")
        from octop.infra.utils.paths import is_single_path_segment

        if not is_single_path_segment(username):
            raise OctopError(
                ErrorCode.SLASH_BAD_ARGS,
                "username must be a single directory name",
                status=400,
            )
        loc = normalize_locale(locale)
        if directory_provider_id is not None:
            # A directory reservation has no local secret. The directory bind is
            # the only way in, so a password sent alongside it is ignored.
            password_hash = None
            sso_provider_id: int | None = directory_provider_id
        else:
            if not password:
                raise OctopError(ErrorCode.PASSWORD_TOO_WEAK, "password is required")
            validate_password_policy(password)
            password_hash = hash_password(password)
            sso_provider_id = None
        try:
            keys = validate_permission_keys(permissions or [])
        except ValueError as exc:
            raise OctopError(ErrorCode.FORBIDDEN, str(exc), status=400) from exc
        normalized_email = parse_optional_email(email)
        role_id = str(role)
        async with self._lock:
            if self._services.user_repo.get_by_username(username) is not None:
                raise OctopError(
                    ErrorCode.USERNAME_TAKEN,
                    f"username {username!r} already exists",
                )
            if (
                normalized_email is not None
                and self._services.user_repo.get_by_email(normalized_email) is not None
            ):
                raise OctopError(
                    ErrorCode.EMAIL_TAKEN,
                    f"email {normalized_email!r} already exists",
                )
            try:
                uid = self._services.user_repo.create(
                    username=username,
                    password_hash=password_hash,
                    role=role_id,
                    display_name=display_name,
                    locale=loc,
                    email=normalized_email,
                    sso_provider_id=sso_provider_id,
                    permissions=keys,
                    role_name=role_name,
                )
            except Exception as exc:
                if _is_unique_violation(exc) and normalized_email is not None:
                    raise OctopError(
                        ErrorCode.EMAIL_TAKEN,
                        f"email {normalized_email!r} already exists",
                    ) from exc
                raise
            user = User(
                id=uid,
                username=username,
                role=role_id,
                display_name=display_name,
                locale=loc,
                permissions=keys,
            )
            self._users[username] = user
            self._services.audit_repo.write(actor=username, action="user.create", target=username)
            return user

    def register_cached_user(self, user: User) -> None:
        """Adopt a user row created outside ``create`` (e.g. invite redeem)."""
        self._users[user.username] = user

    async def create_from_invite(
        self,
        *,
        code: str,
        username: str,
        password: str,
        display_name: str | None = None,
        locale: str | None = None,
        email: str | None = None,
    ) -> User:
        from octop.infra.users.invites import InviteService

        async with self._lock:
            return InviteService(self._services).redeem(
                code=code,
                username=username,
                password=password,
                display_name=display_name,
                locale=locale,
                email=email,
                register_user=self.register_cached_user,
            )

    def get(self, username: str) -> User | None:
        return self._users.get(username)

    def get_by_id(self, user_id: int) -> User | None:
        for u in self._users.values():
            if u.id == user_id:
                return u
        return None

    def get_row(self, user_id: int) -> Any:
        """Return the raw UserRow (includes disabled flag) for admin read operations."""
        return self._services.user_repo.get(user_id)

    def list(self) -> list[User]:
        return sorted(self._users.values(), key=lambda u: u.username)

    def list_all(self, *, include_disabled: bool = True) -> builtins.list[Any]:
        """Return all UserRow objects (for admin listing, includes disabled users)."""
        return self._services.user_repo.list(include_disabled=include_disabled)

    def count(self) -> int:
        return self._services.user_repo.count()

    # ----- auth -----

    async def resolve_or_create_sso_user(
        self,
        *,
        provider_id: int,
        subject: str,
        claims: dict[str, Any],
    ) -> User:
        async with self._lock:
            row = self._services.user_repo.get_by_sso(provider_id, subject)
            email = _normalized_claim_email(claims)
            display_name = _claim_display_name(claims)

            if row is None:
                from octop.infra.db.repos.user_roles import seeded_user_role_assignment

                assignment = seeded_user_role_assignment(self._services.db)
                sso_role_id = assignment[0] if assignment else Role.USER
                sso_role_name = assignment[1] if assignment else None
                sso_permissions = list(assignment[2]) if assignment else []
                sso_policies = list(assignment[3]) if assignment else []
                for attempt in range(3):
                    if (
                        email is not None
                        and self._services.user_repo.get_by_email(email) is not None
                    ):
                        email = None
                    username = allocate_username(self._services.user_repo, claims, subject)
                    try:
                        uid = self._services.user_repo.create(
                            username=username,
                            password_hash=None,
                            role=sso_role_id,
                            display_name=display_name,
                            email=email,
                            sso_provider_id=provider_id,
                            sso_subject=subject,
                            permissions=sso_permissions,
                            role_name=sso_role_name,
                        )
                        if sso_policies:
                            self._services.user_policy_repo.merge(uid, dict(sso_policies))
                        self._services.user_repo.upsert_sso_identity(
                            uid, provider_id=provider_id, subject=subject
                        )
                    except Exception as exc:
                        if not _is_unique_violation(exc):
                            raise
                        row = self._services.user_repo.get_by_sso(provider_id, subject)
                        if row is not None:
                            break
                        if attempt == 2:
                            raise
                        await asyncio.sleep(0.01 * (attempt + 1))
                    else:
                        user = User(
                            id=uid,
                            username=username,
                            role=sso_role_id,
                            display_name=display_name,
                            permissions=list(sso_permissions),
                        )
                        self._users[username] = user
                        self._services.audit_repo.write(
                            actor=username, action="user.sso_create", target=username
                        )
                        return user

            assert row is not None  # The retry loop either returns, raises, or finds this identity.
            if row.disabled:
                raise OctopError(ErrorCode.USER_DISABLED, "user is disabled")
            if email is not None:
                email_owner = self._services.user_repo.get_by_email(email)
                if email_owner is not None and email_owner.id != row.id:
                    email = None
            self._services.user_repo.update_sso_profile(
                row.id,
                email=email,
            )
            cached_user = self._users.get(row.username)
            if cached_user is None:
                user = User(
                    id=row.id,
                    username=row.username,
                    role=str(row.role),
                    display_name=row.display_name,
                    locale=normalize_locale(row.locale),
                    permissions=list(row.permissions),
                )
                self._users[row.username] = user
                return user
            return cached_user

    async def bind_sso_identity(
        self,
        *,
        user_id: int,
        provider_id: int,
        subject: str,
        claims: dict[str, Any],
    ) -> User:
        async with self._lock:
            row = self._services.user_repo.get(user_id)
            if row is None:
                raise OctopError(ErrorCode.NOT_FOUND, "user not found")
            if row.disabled:
                raise OctopError(ErrorCode.USER_DISABLED, "user is disabled")
            owner = self._services.user_repo.get_by_sso(provider_id, subject)
            if owner is not None and owner.id != row.id:
                raise OctopError(
                    ErrorCode.SSO_IDENTITY_TAKEN,
                    "this identity is already linked to another user",
                )
            email = _normalized_claim_email(claims)
            if email is not None:
                email_owner = self._services.user_repo.get_by_email(email)
                if email_owner is not None and email_owner.id != row.id:
                    email = None
            try:
                self._services.user_repo.upsert_sso_identity(
                    row.id, provider_id=provider_id, subject=subject
                )
            except Exception as exc:
                if _is_unique_violation(exc):
                    raise OctopError(
                        ErrorCode.SSO_IDENTITY_TAKEN,
                        "this identity is already linked to another user",
                    ) from exc
                raise
            self._services.user_repo.update_sso_profile(
                row.id,
                email=email,
            )
            self._services.audit_repo.write(
                actor=row.username, action="user.sso_bind", target=row.username
            )
            cached = self._users.get(row.username)
            if cached is None:
                cached = User(
                    id=row.id,
                    username=row.username,
                    role=str(row.role),
                    display_name=row.display_name,
                    locale=normalize_locale(row.locale),
                    permissions=list(row.permissions),
                )
                self._users[row.username] = cached
            return cached

    async def unbind_sso_identity(self, *, user_id: int, kind: str) -> User:
        async with self._lock:
            row = self._services.user_repo.get(user_id)
            if row is None:
                raise OctopError(ErrorCode.NOT_FOUND, "user not found")
            provider = self._services.sso_repo.get_by_kind(kind)
            if provider is None:
                raise OctopError(ErrorCode.NOT_FOUND, f"SSO provider {kind!r} not configured")
            identities = self._services.user_repo.list_sso_identities(row.id)
            linked = next((item for item in identities if item.provider_id == provider.id), None)
            if linked is None:
                return self._cached_or_row_user(row)
            remaining = [item for item in identities if item.provider_id != provider.id]
            if row.password_hash is None and not remaining:
                raise OctopError(
                    ErrorCode.SSO_UNBIND_REQUIRES_PASSWORD,
                    "set a password before unlinking single sign-on",
                )
            self._services.user_repo.remove_sso_identity(row.id, provider_id=provider.id)
            self._services.audit_repo.write(
                actor=row.username, action="user.sso_unbind", target=row.username
            )
            return self._cached_or_row_user(row)

    def list_sso_identities(self, user_id: int) -> builtins.list[Any]:
        return self._services.user_repo.list_sso_identities(user_id)

    def _cached_or_row_user(self, row: Any) -> User:
        cached = self._users.get(row.username)
        if cached is not None:
            return cached
        user = User(
            id=row.id,
            username=row.username,
            role=str(row.role),
            display_name=row.display_name,
            locale=normalize_locale(row.locale),
            permissions=list(row.permissions),
        )
        self._users[row.username] = user
        return user

    def raise_if_login_locked(self, username: str) -> None:
        identifier = (username or "").strip()
        if not identifier:
            return
        row = self._services.user_repo.get_by_username(identifier)
        if row is None:
            email = normalize_email(identifier)
            if email is not None:
                row = self._services.user_repo.get_by_email(email)
        if row is None:
            return
        now = int(time.time())
        locked_until = int(row.login_locked_until or 0)
        if locked_until > now:
            retry_after = locked_until - now
            minutes = max(1, (retry_after + 59) // 60)
            raise OctopError(
                ErrorCode.LOGIN_LOCKED,
                "account temporarily locked",
                details={"retry_after_seconds": retry_after, "minutes": minutes},
            )

    async def authenticate(self, username: str, password: str) -> User | None:
        identifier = (username or "").strip()
        if not identifier:
            return None
        row = self._services.user_repo.get_by_username(identifier)
        if row is None:
            email = normalize_email(identifier)
            if email is not None:
                row = self._services.user_repo.get_by_email(email)
        if row is None:
            return None
        now = int(time.time())
        if row.disabled:
            return None
        if not row.password_hash:
            return None
        locked_until = int(row.login_locked_until or 0)
        if locked_until > now:
            retry_after = locked_until - now
            minutes = max(1, (retry_after + 59) // 60)
            raise OctopError(
                ErrorCode.LOGIN_LOCKED,
                "account temporarily locked",
                details={"retry_after_seconds": retry_after, "minutes": minutes},
            )
        if not verify_password(password, row.password_hash):
            retry_after = self._services.user_repo.record_failed_login(
                row.id,
                max_attempts=self._login_max_attempts,
                lockout_seconds=self._login_lockout_seconds,
                now=now,
            )
            self._services.audit_repo.write(
                actor=row.username, action="auth.failed", target=row.username
            )
            if retry_after > 0:
                minutes = max(1, (retry_after + 59) // 60)
                raise OctopError(
                    ErrorCode.LOGIN_LOCKED,
                    "account temporarily locked",
                    details={"retry_after_seconds": retry_after, "minutes": minutes},
                )
            return None
        self._services.user_repo.clear_login_lockout(row.id)
        user = self._users.get(row.username)
        if user is None:
            user = User(
                id=row.id,
                username=row.username,
                role=str(row.role),
                display_name=row.display_name,
                locale=normalize_locale(row.locale),
                permissions=list(row.permissions),
            )
            self._users[row.username] = user
        self._services.user_repo.touch_last_login(row.id)
        self._services.audit_repo.write(actor=row.username, action="auth.login")
        return user

    async def change_password(self, username: str, old: str, new: str) -> None:
        row = self._services.user_repo.get_by_username(username)
        if row is None:
            raise OctopError(ErrorCode.AUTH_FAILED, "current password incorrect")
        if not row.password_hash:
            # Accounts provisioned from a directory (or SSO) never hold a local
            # password, so "current password incorrect" would be misleading.
            raise OctopError(
                ErrorCode.PASSWORD_NOT_SET,
                "this account has no local password to change",
            )
        if not verify_password(old, row.password_hash):
            raise OctopError(ErrorCode.AUTH_FAILED, "current password incorrect")
        validate_password_policy(new, old_password=old)
        self._services.user_repo.set_password_hash(row.id, hash_password(new))
        self._services.user_repo.clear_login_lockout(row.id)
        self._services.audit_repo.write(
            actor=username, action="user.password_changed", target=username
        )

    async def reset_password(self, username: str, new: str) -> None:
        """Admin-driven reset (no old-password check)."""
        row = self._services.user_repo.get_by_username(username)
        if row is None:
            raise OctopError(ErrorCode.NOT_FOUND, "user not found")
        validate_password_policy(new)
        self._services.user_repo.set_password_hash(row.id, hash_password(new))
        self._services.user_repo.clear_login_lockout(row.id)
        self._services.audit_repo.write(
            actor=ACTOR_ADMIN, action="user.password_reset", target=username
        )

    async def set_permissions(self, username: str, permissions: builtins.list[str]) -> None:
        row = self._services.user_repo.get_by_username(username)
        if row is None:
            raise OctopError(ErrorCode.NOT_FOUND, "user not found")
        try:
            keys = validate_permission_keys(permissions)
        except ValueError as exc:
            raise OctopError(ErrorCode.FORBIDDEN, str(exc), status=400) from exc
        self._services.user_repo.set_permissions(row.id, keys)
        async with self._lock:
            current = self._users.get(username)
            if current is not None:
                current.permissions = list(keys)
        self._services.audit_repo.write(
            actor=ACTOR_ADMIN,
            action="user.set_permissions",
            target=username,
            payload=",".join(keys),
        )

    def _assert_role_permission_sync_safe_rows(
        self,
        role_id: str,
        new_permissions: builtins.list[str],
        active_users: builtins.list[Any],
    ) -> None:
        if role_id == Role.ADMIN or "users" in new_permissions:
            return
        role_had_manager = any(
            str(u.role) == role_id and "users" in (u.permissions or []) for u in active_users
        )
        if not role_had_manager:
            return
        remaining = [
            u
            for u in active_users
            if str(u.role) != role_id
            and (str(u.role) == Role.ADMIN or "users" in (u.permissions or []))
        ]
        if not remaining:
            raise OctopError(
                ErrorCode.FORBIDDEN,
                "cannot remove last user management permission",
            )

    def assert_role_permission_sync_safe(
        self,
        role_id: str,
        new_permissions: builtins.list[str],
    ) -> None:
        """Refuse stripping ``users`` from a role if no active user manager would remain."""
        self._assert_role_permission_sync_safe_rows(
            role_id,
            new_permissions,
            self.list_all(include_disabled=False),
        )

    def _normalize_policy_updates(
        self,
        *,
        workspace_root_dir: Any = UNSET,
        token_quota: Any = UNSET,
        token_period: Any = UNSET,
        existing_quota_value: str | None = None,
        max_agents: Any = UNSET,
        allowed_backend_types: Any = UNSET,
        default_backend_type: Any = UNSET,
    ) -> tuple[dict[str, str | None], builtins.list[tuple[str, str]]]:
        from octop.infra.users.resource_policy import (
            POLICY_ALLOWED_BACKEND_TYPES,
            POLICY_DEFAULT_BACKEND_TYPE,
            POLICY_MAX_AGENTS,
            POLICY_TOKEN_QUOTA,
            POLICY_WORKSPACE_ROOT_DIR,
            format_token_quota,
            normalize_allowed_backend_types,
            normalize_default_backend_type,
            normalize_max_agents,
            normalize_token_period,
            normalize_token_quota,
            normalize_workspace_root_dir,
            token_quota_rule_of,
        )

        updates: dict[str, str | None] = {}
        audits: builtins.list[tuple[str, str]] = []
        if workspace_root_dir is not UNSET:
            root_arg = normalize_workspace_root_dir(workspace_root_dir)
            updates[POLICY_WORKSPACE_ROOT_DIR] = root_arg
            audits.append(("user.set_workspace_root_dir", root_arg or ""))
        if token_quota is not UNSET or token_period is not UNSET:
            existing_rule = token_quota_rule_of(existing_quota_value)
            if token_quota is not UNSET:
                quota_arg = normalize_token_quota(token_quota)
            elif existing_rule is None:
                if token_period is None or token_period == "":
                    quota_arg = None
                else:
                    raise OctopError(
                        ErrorCode.FORBIDDEN,
                        "cannot set token_period without an existing token_quota",
                        status=400,
                    )
            else:
                quota_arg = existing_rule.limit
            if quota_arg is None:
                quota_value = None
            else:
                if token_period is not UNSET:
                    period_arg = normalize_token_period(token_period)
                elif existing_rule is not None:
                    period_arg = existing_rule.period
                else:
                    period_arg = None
                quota_value = format_token_quota(quota_arg, period_arg)
            updates[POLICY_TOKEN_QUOTA] = quota_value
            audits.append(("user.set_token_quota", quota_value or ""))
        if max_agents is not UNSET:
            max_agents_arg = normalize_max_agents(max_agents)
            updates[POLICY_MAX_AGENTS] = None if max_agents_arg is None else str(max_agents_arg)
            audits.append(
                (
                    "user.set_max_agents",
                    str(max_agents_arg) if max_agents_arg is not None else "",
                )
            )
        if allowed_backend_types is not UNSET:
            backend_types_arg = normalize_allowed_backend_types(allowed_backend_types)
            updates[POLICY_ALLOWED_BACKEND_TYPES] = backend_types_arg
            audits.append(("user.set_allowed_backend_types", backend_types_arg or ""))
        if default_backend_type is not UNSET:
            default_backend_arg = normalize_default_backend_type(default_backend_type)
            updates[POLICY_DEFAULT_BACKEND_TYPE] = default_backend_arg
            audits.append(("user.set_default_backend_type", default_backend_arg or ""))
        return updates, audits

    def _prepare_role_policy_updates(
        self,
        policies: builtins.list[tuple[str, str]] | None,
    ) -> tuple[dict[str, str | None] | None, builtins.list[tuple[str, str]]]:
        if policies is None:
            return None, []
        from octop.infra.users.resource_policy import (
            POLICY_ALLOWED_BACKEND_TYPES,
            POLICY_DEFAULT_BACKEND_TYPE,
            assert_default_backend_allowed,
            policy_kwargs_replace_from_pairs,
        )

        policy_kwargs = policy_kwargs_replace_from_pairs(policies)
        updates, audits = self._normalize_policy_updates(**policy_kwargs)
        default_val = updates.get(POLICY_DEFAULT_BACKEND_TYPE)
        allowed_val = updates.get(POLICY_ALLOWED_BACKEND_TYPES)
        assert_default_backend_allowed(
            default_val if isinstance(default_val, str) else None,
            allowed_val if isinstance(allowed_val, str) else None,
        )
        return updates, audits

    async def update_role_template_and_sync(
        self,
        role_id: str,
        *,
        actor: str = ACTOR_ADMIN,
        user_role_name: str | None = None,
        description: str | None | object = ...,
        permissions: builtins.list[str] | None = None,
        policies: builtins.list[tuple[str, str]] | None = None,
        avatar_icon: str | None | object = ...,
    ) -> Any:
        """Atomically update ``user_role`` and propagate changes to all users holding ``role_id``.

        Holds ``self._lock`` across safety validation, DB writes (one single
        transaction), and in-memory ``self._users`` refresh so concurrent user
        edits cannot race and a mid-sync error rolls back the entire update (#3149).
        """
        from octop.infra.db.repos.user_roles import UserRoleRepo

        is_admin_role = role_id == Role.ADMIN
        keys: builtins.list[str] | None = None
        if permissions is not None and not is_admin_role:
            try:
                keys = validate_permission_keys(permissions)
            except ValueError as exc:
                raise OctopError(ErrorCode.FORBIDDEN, str(exc), status=400) from exc

        policy_updates: dict[str, str | None] | None = None
        policy_audits: builtins.list[tuple[str, str]] = []
        if policies is not None and not is_admin_role:
            policy_updates, policy_audits = self._prepare_role_policy_updates(policies)

        role_repo = UserRoleRepo(self._services.db)
        async with self._lock:
            affected: builtins.list[Any] = []
            with self._services.db.transaction() as conn:
                current = role_repo.get(role_id, conn=conn)
                if current is None:
                    raise OctopError(ErrorCode.NOT_FOUND, "role not found")

                all_users = self._services.user_repo.list(include_disabled=True, conn=conn)
                if keys is not None:
                    self._assert_role_permission_sync_safe_rows(
                        role_id,
                        keys,
                        [u for u in all_users if not u.disabled],
                    )

                updated = role_repo.update(
                    role_id,
                    user_role_name=user_role_name,
                    description=description,
                    permissions=None if is_admin_role else keys,
                    policies=None if is_admin_role else policies,
                    avatar_icon=avatar_icon,
                    conn=conn,
                )
                assert updated is not None

                should_sync = user_role_name is not None or (
                    not is_admin_role and (keys is not None or policy_updates is not None)
                )
                if should_sync:
                    affected = [row for row in all_users if str(row.role) == role_id]
                    for row in affected:
                        if user_role_name is not None:
                            self._services.user_repo.set_role_name(
                                row.id, user_role_name, conn=conn
                            )
                        if not is_admin_role and keys is not None:
                            self._services.user_repo.set_permissions(row.id, keys, conn=conn)
                        if not is_admin_role and policy_updates is not None:
                            self._services.user_policy_repo.merge(row.id, policy_updates, conn=conn)

            # Mutate in-memory cache ONLY after the DB transaction commits.
            if not is_admin_role and keys is not None:
                for row in affected:
                    cached = self._users.get(row.username)
                    if cached is not None:
                        cached.permissions = list(keys)

        if affected and policy_audits:
            for row in affected:
                for action, payload in policy_audits:
                    self._services.audit_repo.write(
                        actor=actor,
                        action=action,
                        target=row.username,
                        payload=payload,
                    )
        if affected:
            self._services.audit_repo.write(
                actor=actor,
                action="user_role.sync_users",
                target=role_id,
                payload=str(len(affected)),
            )
        return updated

    async def sync_role_template_to_users(
        self,
        role_id: str,
        *,
        actor: str = ACTOR_ADMIN,
        user_role_name: str | None = None,
        permissions: builtins.list[str] | None = None,
        policies: builtins.list[tuple[str, str]] | None = None,
    ) -> int:
        """Propagate updated role template fields to all existing users with ``users.role == role_id``.

        Runs in a single DB transaction under ``self._lock`` and refreshes
        ``self._users`` only after commit (#3149).
        """
        is_admin_role = role_id == Role.ADMIN
        if is_admin_role and user_role_name is None:
            return 0
        if user_role_name is None and permissions is None and policies is None:
            return 0
        keys: builtins.list[str] | None = None
        if permissions is not None and not is_admin_role:
            try:
                keys = validate_permission_keys(permissions)
            except ValueError as exc:
                raise OctopError(ErrorCode.FORBIDDEN, str(exc), status=400) from exc

        policy_updates: dict[str, str | None] | None = None
        policy_audits: builtins.list[tuple[str, str]] = []
        if policies is not None and not is_admin_role:
            policy_updates, policy_audits = self._prepare_role_policy_updates(policies)

        async with self._lock:
            with self._services.db.transaction() as conn:
                all_users = self._services.user_repo.list(include_disabled=True, conn=conn)
                if keys is not None:
                    self._assert_role_permission_sync_safe_rows(
                        role_id,
                        keys,
                        [u for u in all_users if not u.disabled],
                    )
                affected = [row for row in all_users if str(row.role) == role_id]
                if not affected:
                    return 0
                for row in affected:
                    if user_role_name is not None:
                        self._services.user_repo.set_role_name(row.id, user_role_name, conn=conn)
                    if not is_admin_role and keys is not None:
                        self._services.user_repo.set_permissions(row.id, keys, conn=conn)
                    if not is_admin_role and policy_updates is not None:
                        self._services.user_policy_repo.merge(row.id, policy_updates, conn=conn)

            if not is_admin_role and keys is not None:
                for row in affected:
                    cached = self._users.get(row.username)
                    if cached is not None:
                        cached.permissions = list(keys)

        if policy_audits:
            for row in affected:
                for action, payload in policy_audits:
                    self._services.audit_repo.write(
                        actor=actor,
                        action=action,
                        target=row.username,
                        payload=payload,
                    )
        self._services.audit_repo.write(
            actor=actor,
            action="user_role.sync_users",
            target=role_id,
            payload=str(len(affected)),
        )
        return len(affected)

    async def set_resource_policy(
        self,
        username: str,
        *,
        actor: str = ACTOR_ADMIN,
        workspace_root_dir: Any = UNSET,
        token_quota: Any = UNSET,
        token_period: Any = UNSET,
        max_agents: Any = UNSET,
        allowed_backend_types: Any = UNSET,
        default_backend_type: Any = UNSET,
    ) -> None:
        from octop.infra.users.resource_policy import (
            POLICY_ALLOWED_BACKEND_TYPES,
            POLICY_DEFAULT_BACKEND_TYPE,
            POLICY_TOKEN_QUOTA,
            allowed_backend_types_of,
            assert_default_backend_allowed,
            default_backend_type_of,
        )

        row = self._services.user_repo.get_by_username(username)
        if row is None:
            raise OctopError(ErrorCode.NOT_FOUND, "user not found")
        existing_quota_row = self._services.user_policy_repo.get(row.id, POLICY_TOKEN_QUOTA)
        existing_quota_value = existing_quota_row.value if existing_quota_row else None
        updates, audits = self._normalize_policy_updates(
            workspace_root_dir=workspace_root_dir,
            token_quota=token_quota,
            token_period=token_period,
            existing_quota_value=existing_quota_value,
            max_agents=max_agents,
            allowed_backend_types=allowed_backend_types,
            default_backend_type=default_backend_type,
        )
        if not updates:
            return
        if POLICY_DEFAULT_BACKEND_TYPE in updates or POLICY_ALLOWED_BACKEND_TYPES in updates:
            if POLICY_DEFAULT_BACKEND_TYPE in updates:
                default_value = updates[POLICY_DEFAULT_BACKEND_TYPE]
            else:
                default_value = default_backend_type_of(
                    self._services.user_policy_repo.get(row.id, POLICY_DEFAULT_BACKEND_TYPE)
                )
            if POLICY_ALLOWED_BACKEND_TYPES in updates:
                allowed_value = updates[POLICY_ALLOWED_BACKEND_TYPES]
            else:
                stored_allowed = allowed_backend_types_of(
                    self._services.user_policy_repo.get(row.id, POLICY_ALLOWED_BACKEND_TYPES)
                )
                allowed_value = ",".join(stored_allowed) if stored_allowed else None
            assert_default_backend_allowed(
                default_value if isinstance(default_value, str) else None,
                allowed_value if isinstance(allowed_value, str) else None,
            )
        self._services.user_policy_repo.merge(row.id, updates)
        for action, payload in audits:
            self._services.audit_repo.write(
                actor=actor,
                action=action,
                target=username,
                payload=payload,
            )

    async def set_workspace_root_dir(self, username: str, workspace_root_dir: str | None) -> None:
        await self.set_resource_policy(username, workspace_root_dir=workspace_root_dir)

    async def set_token_quota(
        self,
        username: str,
        token_quota: int | None,
        token_period: Any = UNSET,
    ) -> None:
        await self.set_resource_policy(username, token_quota=token_quota, token_period=token_period)

    async def set_max_agents(self, username: str, max_agents: int | None) -> None:
        await self.set_resource_policy(username, max_agents=max_agents)

    async def set_role(self, username: str, role: Role | str) -> None:
        row = self._services.user_repo.get_by_username(username)
        if row is None:
            raise OctopError(ErrorCode.NOT_FOUND, "user not found")
        role_id = str(role)
        self._services.user_repo.set_role(row.id, role_id)
        async with self._lock:
            current = self._users.get(username)
            if current is not None:
                current.role = role_id
        self._services.audit_repo.write(
            actor=ACTOR_ADMIN,
            action="user.set_role",
            target=username,
            payload=role_id,
        )

    async def set_display_name(self, username: str, display_name: str | None) -> None:
        row = self._services.user_repo.get_by_username(username)
        if row is None:
            raise OctopError(ErrorCode.NOT_FOUND, "user not found")
        self._services.user_repo.set_display_name(row.id, display_name)
        async with self._lock:
            current = self._users.get(username)
            if current is not None:
                current.display_name = display_name

    async def set_email(self, username: str, email: str | None) -> None:
        row = self._services.user_repo.get_by_username(username)
        if row is None:
            raise OctopError(ErrorCode.NOT_FOUND, "user not found")
        normalized = parse_optional_email(email)
        if normalized is not None:
            owner = self._services.user_repo.get_by_email(normalized)
            if owner is not None and owner.id != row.id:
                raise OctopError(
                    ErrorCode.EMAIL_TAKEN,
                    f"email {normalized!r} already exists",
                )
        try:
            self._services.user_repo.set_email(row.id, normalized)
        except Exception as exc:
            if _is_unique_violation(exc) and normalized is not None:
                raise OctopError(
                    ErrorCode.EMAIL_TAKEN,
                    f"email {normalized!r} already exists",
                ) from exc
            raise
        self._services.audit_repo.write(
            actor=ACTOR_ADMIN,
            action="user.set_email",
            target=username,
        )

    async def set_locale(self, username: str, locale: str) -> None:
        row = self._services.user_repo.get_by_username(username)
        if row is None:
            raise OctopError(ErrorCode.NOT_FOUND, "user not found")
        loc = normalize_locale(locale)
        self._services.user_repo.set_locale(row.id, loc)
        async with self._lock:
            current = self._users.get(username)
            if current is not None:
                current.locale = loc

    def get_remote_browser_bookmarks(self, user_id: int) -> builtins.list[RemoteBrowserBookmark]:
        row = self._services.user_repo.get(user_id)
        if row is None:
            return []
        return get_remote_browser_bookmarks_from_json(row.preferences_json)

    async def set_remote_browser_bookmarks(
        self,
        username: str,
        items: builtins.list[dict[str, str]],
    ) -> builtins.list[RemoteBrowserBookmark]:
        row = self._services.user_repo.get_by_username(username)
        if row is None:
            raise OctopError(ErrorCode.NOT_FOUND, "user not found")
        bookmarks = validate_remote_browser_bookmarks(items)
        merged = merge_preferences_json(row.preferences_json, bookmarks)
        self._services.user_repo.set_preferences_json(row.id, merged)
        return bookmarks

    async def set_model_preferences(
        self,
        username: str,
        *,
        preferred_model: str | None | object = ...,
        model_reasoning: dict[str, ModelReasoningPreference] | None = None,
    ) -> None:
        row = self._services.user_repo.get_by_username(username)
        if row is None:
            raise OctopError(ErrorCode.NOT_FOUND, "user not found")
        merged = merge_model_preferences_json(
            row.preferences_json,
            preferred_model=preferred_model,
            model_reasoning=model_reasoning,
        )
        self._services.user_repo.set_preferences_json(row.id, merged)

    async def set_onboarding_completed(self, username: str, completed: bool) -> None:
        row = self._services.user_repo.get_by_username(username)
        if row is None:
            raise OctopError(ErrorCode.NOT_FOUND, "user not found")
        merged = merge_onboarding_completed_json(row.preferences_json, completed)
        self._services.user_repo.set_preferences_json(row.id, merged)

    async def disable(self, username: str) -> None:
        row = self._services.user_repo.get_by_username(username)
        if row is None:
            raise OctopError(ErrorCode.NOT_FOUND, "user not found")
        async with self._lock:
            self._users.pop(username, None)
        self._services.user_repo.set_disabled(row.id, True)
        self._services.audit_repo.write(actor=ACTOR_ADMIN, action="user.disable", target=username)

    async def enable(self, username: str) -> None:
        row = self._services.user_repo.get_by_username(username)
        if row is None:
            raise OctopError(ErrorCode.NOT_FOUND, "user not found")
        self._services.user_repo.set_disabled(row.id, False)
        user = User(
            id=row.id,
            username=row.username,
            role=str(row.role),
            display_name=row.display_name,
            locale=normalize_locale(row.locale),
            permissions=list(row.permissions),
        )
        async with self._lock:
            self._users[username] = user
        self._services.audit_repo.write(actor=ACTOR_ADMIN, action="user.enable", target=username)

    async def unlock_login(self, username: str) -> None:
        row = self._services.user_repo.get_by_username(username)
        if row is None:
            raise OctopError(ErrorCode.NOT_FOUND, "user not found")
        self._services.user_repo.clear_login_lockout(row.id)
        self._services.audit_repo.write(
            actor=ACTOR_ADMIN, action="user.unlock_login", target=username
        )

    async def remove(self, username: str, *, agent_manager: Any | None = None) -> None:
        """Delete the user, their agents' workspaces, and checkpoint data.

        Owned agent directories are removed before the user row, so a
        filesystem failure leaves the account in place and retryable.
        Threads this user opened on someone else's agent lose their
        checkpoints first; the thread rows then follow the user delete.
        ``agent_manager`` unloads a running harness before the workspace
        is removed. Without it (CLI), only the on-disk store is cleaned.
        """
        row = self._services.user_repo.get_by_username(username)
        if row is None:
            raise OctopError(ErrorCode.NOT_FOUND, "user not found")
        owned = self._services.agent_repo.list_by_user(row.id)
        owned_ids = {agent.agent_id for agent in owned}
        if agent_manager is not None:
            agent_manager.assert_agents_deletable([agent.agent_id for agent in owned])
        await self._delete_foreign_checkpoints(row.id, owned_ids, agent_manager)
        if agent_manager is not None:
            for agent in owned:
                await agent_manager.delete(agent.agent_id)
        else:
            await asyncio.to_thread(self._purge_owned_stores, owned)
            await asyncio.to_thread(self._remove_owned_dirs, owned)
        await asyncio.to_thread(self._remove_paths, self._managed_agent_dirs(owned))
        async with self._lock:
            self._users.pop(username, None)
        await asyncio.to_thread(self._remove_user_files, row.id, row.username)
        self._services.user_repo.delete(row.id)
        self._services.audit_repo.write(actor=ACTOR_ADMIN, action="user.delete", target=username)

    def _purge_owned_stores(self, owned: builtins.list[Any]) -> None:
        """CLI user delete has no harness. Still drop each agent's memory store."""
        from octop.infra.agents.memory.thread_cleanup import (
            agent_config_from_row,
            delete_agent_memory_and_checkpoints,
            runtime_memory_namespace_for,
            workspace_for_agent_row,
        )

        for agent in owned:
            delete_agent_memory_and_checkpoints(
                agent_id=agent.agent_id,
                thread_ids=self._services.thread_repo.list_ids_for_agent(agent.agent_id),
                cfg=agent_config_from_row(agent),
                octop_config=self._services.config,
                workspace_dir=workspace_for_agent_row(agent, paths=self._services.paths),
                paths=self._services.paths,
                namespace=runtime_memory_namespace_for(
                    agent.agent_id,
                    self._services.agent_repo.list_all(include_disabled=True),
                ),
            )

    def _remove_owned_dirs(self, owned: builtins.list[Any]) -> None:
        from octop.infra.agents.memory.thread_cleanup import agent_config_from_row
        from octop.infra.agents.workspace.dir import remove_agent_host_dirs

        for agent in owned:
            remove_agent_host_dirs(
                agent_config_from_row(agent),
                paths=self._services.paths,
                agent_id=agent.agent_id,
            )

    def _managed_agent_dirs(self, owned: builtins.list[Any]) -> builtins.list[Path]:
        from octop.infra.agents.memory.thread_cleanup import agent_config_from_row
        from octop.infra.agents.workspace.dir import agent_host_data_dirs

        found: builtins.list[Path] = []
        for agent in owned:
            found.extend(
                agent_host_data_dirs(
                    agent_config_from_row(agent),
                    paths=self._services.paths,
                    agent_id=agent.agent_id,
                )
            )
        return found

    async def _delete_foreign_checkpoints(
        self,
        user_id: int,
        owned_ids: set[str],
        agent_manager: Any | None,
    ) -> None:
        foreign = [
            pair
            for pair in self._services.thread_repo.list_for_user(user_id)
            if pair[0] not in owned_ids
        ]
        if not foreign:
            return
        if agent_manager is not None:
            for agent_id, thread_id in foreign:
                await agent_manager.delete_thread_checkpoint(agent_id, thread_id)
            return
        await asyncio.to_thread(self._delete_foreign_checkpoints_offline, foreign)

    def _delete_foreign_checkpoints_offline(self, foreign: builtins.list[tuple[str, str]]) -> None:
        from octop.infra.agents.memory.thread_cleanup import (
            agent_config_from_row,
            delete_stored_thread,
            workspace_for_agent_row,
        )

        for agent_id, thread_id in foreign:
            agent = self._services.agent_repo.get(agent_id)
            if agent is None:
                continue
            delete_stored_thread(
                agent_id=agent_id,
                thread_id=thread_id,
                cfg=agent_config_from_row(agent),
                octop_config=self._services.config,
                workspace_dir=workspace_for_agent_row(agent, paths=self._services.paths),
            )

    def _remove_paths(self, paths: builtins.list[Path]) -> None:
        for path in paths:
            if not path.exists():
                continue
            try:
                shutil.rmtree(path)
            except OSError as exc:
                logger.exception("rmtree failed for %s", path)
                raise OctopError(
                    ErrorCode.CHECKPOINT_DELETE_FAILED,
                    f"could not remove {path}",
                ) from exc

    def _remove_user_files(self, user_id: int, username: str) -> None:
        from octop.infra.users.profile_avatar import delete_profile_avatar

        self._remove_paths([self._services.paths.user_dir(username)])
        delete_profile_avatar(self._services.avatars("user"), str(user_id))
