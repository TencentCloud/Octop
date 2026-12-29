"""Global login settings: built-in password login toggle, method overview, and lockout guards."""

from __future__ import annotations

from typing import Any

from octop.infra.auth.mfa.settings import load_view as load_webauthn_view
from octop.infra.auth.mfa.settings import passwordless_login_enabled
from octop.infra.db.repos.settings import SettingsRepo
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.users.permissions import user_has_permission

LOCAL_LOGIN_ENABLED_KEY = "auth.local_login_enabled"
_FALSE_VALUES = frozenset({"0", "false", "no", "off"})

_METHOD_PERMISSIONS: dict[str, str] = {
    "local": "users",
    "tencent_cloud": "sso_tencent_cloud",
    "feishu": "sso_feishu",
    "wecom": "sso_wecom",
    "dingtalk": "sso_dingtalk",
    "oidc": "sso_oidc",
    "ldap": "sso_ldap",
    "passkey": "captcha",
}

_SSO_DISPLAY_ORDER = ("feishu", "wecom", "dingtalk", "oidc")


def local_login_enabled(settings_repo: SettingsRepo) -> bool:
    """Whether Octop built-in username/password login is allowed (default True)."""
    raw = settings_repo.get(LOCAL_LOGIN_ENABLED_KEY)
    if raw is None or not raw.strip():
        return True
    return raw.strip().lower() not in _FALSE_VALUES


def set_local_login_enabled_offline(settings_repo: SettingsRepo, enabled: bool) -> None:
    """Persist ``auth.local_login_enabled`` directly (used by CLI escape hatch)."""
    settings_repo.set(LOCAL_LOGIN_ENABLED_KEY, "true" if enabled else "false")


def list_enabled_alternative_logins(server: Any) -> list[dict[str, str]]:
    """Return all currently active non-local login methods on ``/login``."""
    active: list[dict[str, str]] = []

    tencent = getattr(server, "tencent_cloud_auth_service", None)
    if tencent is not None:
        status = tencent.status()
        if status.get("enabled"):
            active.append(
                {
                    "kind": "tencent_cloud",
                    "display_name": str(status.get("display_name") or ""),
                }
            )

    sso = getattr(server, "sso_service", None)
    if sso is not None:
        for provider in sso.providers_status().get("providers", []):
            if provider.get("enabled"):
                active.append(
                    {
                        "kind": str(provider.get("kind") or ""),
                        "display_name": str(provider.get("display_name") or ""),
                    }
                )

    ldap = getattr(server, "ldap_service", None)
    if ldap is not None:
        status = ldap.status()
        if status.get("enabled"):
            active.append(
                {
                    "kind": "ldap",
                    "display_name": str(status.get("display_name") or ""),
                }
            )

    services = getattr(server, "services", None)
    if services is not None and passwordless_login_enabled(services.settings_repo):
        active.append({"kind": "passkey", "display_name": ""})

    return active


def ensure_not_locking_out(server: Any, *, disabling_kind: str) -> None:
    """Reject disabling the last active sign-in method when built-in login is off."""
    services = getattr(server, "services", None)
    if services is None or local_login_enabled(services.settings_repo):
        return
    remaining = [
        item for item in list_enabled_alternative_logins(server) if item["kind"] != disabling_kind
    ]
    if not remaining:
        raise OctopError(
            ErrorCode.LOCAL_LOGIN_REQUIRES_ALTERNATIVE,
            "cannot disable the last active sign-in method while built-in login is disabled",
        )


def list_login_methods_overview(server: Any, *, user: Any = None) -> list[dict[str, Any]]:
    """Return every login method with its enabled/configured state and caller capability."""
    services = server.services
    methods: list[dict[str, Any]] = [
        {
            "kind": "local",
            "display_name": "",
            "configured": True,
            "enabled": local_login_enabled(services.settings_repo),
        }
    ]

    tencent = getattr(server, "tencent_cloud_auth_service", None)
    if tencent is not None:
        methods.append(tencent.overview())

    sso = getattr(server, "sso_service", None)
    if sso is not None:
        by_kind = {item["kind"]: item for item in sso.providers_overview()}
        for kind in _SSO_DISPLAY_ORDER:
            if kind in by_kind:
                methods.append(by_kind[kind])

    ldap = getattr(server, "ldap_service", None)
    if ldap is not None:
        methods.append(ldap.overview())

    webauthn = load_webauthn_view(services.settings_repo)
    methods.append(
        {
            "kind": "passkey",
            "display_name": "",
            "configured": bool(webauthn.get("rp_id") and webauthn.get("origins")),
            "enabled": bool(webauthn.get("passwordless_login") is True),
        }
    )

    for item in methods:
        perm = _METHOD_PERMISSIONS.get(str(item["kind"]))
        item["can_manage"] = (
            bool(user_has_permission(user, perm))
            if user is not None and perm is not None
            else False
        )
    return methods


def get_login_settings_view(server: Any, *, user: Any = None) -> dict[str, Any]:
    """Admin-facing summary of global login switches and every login method."""
    services = server.services
    return {
        "local_login_enabled": local_login_enabled(services.settings_repo),
        "enabled_alternatives": list_enabled_alternative_logins(server),
        "methods": list_login_methods_overview(server, user=user),
    }


def set_local_login_enabled(
    server: Any,
    enabled: bool,
    *,
    actor: str,
    user: Any = None,
) -> dict[str, Any]:
    """Toggle built-in user login with anti-lockout validation and audit log."""
    if not enabled and not list_enabled_alternative_logins(server):
        raise OctopError(
            ErrorCode.LOCAL_LOGIN_REQUIRES_ALTERNATIVE,
            "enable at least one alternative sign-in method before disabling built-in login",
        )
    set_local_login_enabled_offline(server.services.settings_repo, enabled)
    server.services.audit_repo.write(
        actor=actor,
        action="auth.login_settings.update",
        target=f"local_login_enabled={'true' if enabled else 'false'}",
    )
    return get_login_settings_view(server, user=user)
