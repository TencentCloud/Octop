"""Admin configuration model for Tencent Cloud / CAM login."""

from __future__ import annotations

import os
import re
from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any, Literal

from octop.infra.db.repos.sso import SsoProviderRow

TENCENT_CLOUD_KIND = "tencent_cloud"
DEFAULT_DISPLAY_NAME = "腾讯云"
DEFAULT_OAUTH_AUTHORIZE_URL = "https://cloud.tencent.com/open/authorize"
DEFAULT_OAUTH_STS_URL = "https://cli.cloud.tencent.com/get_temp_cred"
DEFAULT_OAUTH_SCOPE = "login"

OAuthFlowMode = Literal["tccli", "callback"]

_UIN_RE = re.compile(r"^\d{4,20}$")
_SPLIT_RE = re.compile(r"[\s,;，；]+")


def _env_bool(name: str, default: bool = False) -> bool:
    raw = os.environ.get(name)
    if raw is None or not raw.strip():
        return default
    return raw.strip().lower() in {"1", "true", "yes", "on"}


def parse_allowed_account_ids(raw: object) -> tuple[str, ...]:
    if raw is None:
        return ()
    if isinstance(raw, (list, tuple)):
        parts = [str(item).strip() for item in raw if str(item).strip()]
    elif isinstance(raw, str):
        parts = [part.strip() for part in _SPLIT_RE.split(raw) if part.strip()]
    else:
        return ()
    seen: list[str] = []
    for item in parts:
        if item not in seen:
            seen.append(item)
    return tuple(seen)


def _bool_val(value: object, default: bool) -> bool:
    if isinstance(value, bool):
        return value
    if isinstance(value, int):
        return bool(value)
    if isinstance(value, str):
        lower = value.strip().lower()
        if lower in {"1", "true", "yes", "on"}:
            return True
        if lower in {"0", "false", "no", "off"}:
            return False
    return default


def _oauth_flow(value: object, default: OAuthFlowMode = "tccli") -> OAuthFlowMode:
    if isinstance(value, str):
        lower = value.strip().lower()
        if lower == "callback":
            return "callback"
        if lower == "tccli":
            return "tccli"
    return default


def _str_val(value: object, default: str = "") -> str:
    if isinstance(value, str):
        return value.strip()
    return default


def _nullable_str(value: object, default: str | None = None) -> str | None:
    if value is None:
        return None
    if isinstance(value, str):
        cleaned = value.strip()
        return cleaned or None
    return default


@dataclass(frozen=True)
class TencentCloudAuthConfig:
    enabled: bool = False
    display_name: str = DEFAULT_DISPLAY_NAME
    allow_oauth: bool = True
    allow_cam: bool = True
    oauth_flow: OAuthFlowMode = "tccli"
    oauth_app_id: str = ""
    oauth_authorize_url: str = DEFAULT_OAUTH_AUTHORIZE_URL
    oauth_token_url: str = ""
    oauth_sts_url: str = DEFAULT_OAUTH_STS_URL
    oauth_scope: str = DEFAULT_OAUTH_SCOPE
    dashboard_origin: str | None = None
    auto_provision: bool = True
    allowed_account_ids: tuple[str, ...] = ()
    grant_cloud_permission: bool = True

    def validate(self, *, require_complete: bool = True, has_client_secret: bool = False) -> None:
        for uin in self.allowed_account_ids:
            if not _UIN_RE.fullmatch(uin):
                raise ValueError(f"invalid Tencent Cloud account UIN: {uin}")
        if require_complete and not (self.allow_oauth or self.allow_cam):
            raise ValueError("enable at least one sign-in method (Tencent Cloud OAuth or CAM)")
        if require_complete and self.allow_oauth and self.oauth_flow == "callback":
            if not self.oauth_app_id:
                raise ValueError("OAuth callback mode requires oauth_app_id")
            if not self.oauth_authorize_url.startswith(("https://", "http://")):
                raise ValueError("oauth_authorize_url must be a valid HTTP(S) URL")
            if not self.oauth_token_url.startswith(("https://", "http://")):
                raise ValueError("OAuth callback mode requires a valid oauth_token_url")
            if not has_client_secret:
                raise ValueError("OAuth callback mode requires oauth_client_secret")

    def warnings(self) -> list[str]:
        out: list[str] = []
        if self.enabled and self.auto_provision and not self.allowed_account_ids:
            out.append("open_auto_provision")
        return out

    def allows_account(self, account_id: str) -> bool:
        if not self.allowed_account_ids:
            return True
        return account_id.strip() in self.allowed_account_ids

    def to_extra(self) -> dict[str, Any]:
        return {
            "allow_oauth": self.allow_oauth,
            "allow_cam": self.allow_cam,
            "oauth_flow": self.oauth_flow,
            "oauth_authorize_url": self.oauth_authorize_url,
            "oauth_token_url": self.oauth_token_url,
            "oauth_sts_url": self.oauth_sts_url,
            "auto_provision": self.auto_provision,
            "allowed_account_ids": ",".join(self.allowed_account_ids),
            "grant_cloud_permission": self.grant_cloud_permission,
        }

    def to_admin_json(
        self,
        *,
        has_client_secret: bool = False,
        redirect_uri: str = "",
    ) -> dict[str, Any]:
        return {
            "enabled": self.enabled,
            "display_name": self.display_name,
            "allow_oauth": self.allow_oauth,
            "allow_cam": self.allow_cam,
            "oauth_flow": self.oauth_flow,
            "oauth_app_id": self.oauth_app_id,
            "has_oauth_client_secret": has_client_secret,
            "oauth_authorize_url": self.oauth_authorize_url,
            "oauth_token_url": self.oauth_token_url,
            "oauth_sts_url": self.oauth_sts_url,
            "oauth_scope": self.oauth_scope,
            "dashboard_origin": self.dashboard_origin,
            "redirect_uri": redirect_uri,
            "auto_provision": self.auto_provision,
            "allowed_account_ids": ",".join(self.allowed_account_ids),
            "grant_cloud_permission": self.grant_cloud_permission,
            "warnings": self.warnings(),
        }


def default_config_from_env() -> TencentCloudAuthConfig:
    """Fallback defaults when no admin configuration row exists in DB yet."""
    return TencentCloudAuthConfig(
        enabled=_env_bool("OCTOP_TENCENT_LOGIN_ENABLED", False),
        display_name=(os.environ.get("OCTOP_TENCENT_LOGIN_DISPLAY_NAME") or "").strip()
        or DEFAULT_DISPLAY_NAME,
        allow_oauth=_env_bool("OCTOP_TENCENT_LOGIN_ALLOW_OAUTH", True),
        allow_cam=_env_bool("OCTOP_TENCENT_LOGIN_ALLOW_CAM", True),
        oauth_flow=_oauth_flow(os.environ.get("OCTOP_TENCENT_OAUTH_FLOW"), "tccli"),
        oauth_app_id=(os.environ.get("OCTOP_TENCENT_OAUTH_APP_ID") or "").strip(),
        oauth_authorize_url=(os.environ.get("OCTOP_TENCENT_OAUTH_AUTHORIZE_URL") or "").strip()
        or DEFAULT_OAUTH_AUTHORIZE_URL,
        oauth_token_url=(os.environ.get("OCTOP_TENCENT_OAUTH_TOKEN_URL") or "").strip(),
        oauth_sts_url=(os.environ.get("OCTOP_TENCENT_OAUTH_STS_URL") or "").strip()
        or DEFAULT_OAUTH_STS_URL,
        oauth_scope=(os.environ.get("OCTOP_TENCENT_OAUTH_SCOPE") or "").strip()
        or DEFAULT_OAUTH_SCOPE,
        auto_provision=_env_bool("OCTOP_TENCENT_LOGIN_AUTO_PROVISION", True),
        allowed_account_ids=parse_allowed_account_ids(
            os.environ.get("OCTOP_TENCENT_LOGIN_ALLOWED_UINS")
        ),
        grant_cloud_permission=_env_bool("OCTOP_TENCENT_LOGIN_GRANT_CLOUD_PERM", True),
    )


def config_from_row(row: SsoProviderRow | None) -> TencentCloudAuthConfig:
    if row is None:
        return default_config_from_env()
    extra = row.extra or {}
    return TencentCloudAuthConfig(
        enabled=bool(row.enabled),
        display_name=row.display_name.strip() or DEFAULT_DISPLAY_NAME,
        allow_oauth=_bool_val(extra.get("allow_oauth"), True),
        allow_cam=_bool_val(extra.get("allow_cam"), True),
        oauth_flow=_oauth_flow(extra.get("oauth_flow"), "tccli"),
        oauth_app_id=row.client_id.strip(),
        oauth_authorize_url=_str_val(extra.get("oauth_authorize_url"), DEFAULT_OAUTH_AUTHORIZE_URL)
        or DEFAULT_OAUTH_AUTHORIZE_URL,
        oauth_token_url=_str_val(extra.get("oauth_token_url"), ""),
        oauth_sts_url=_str_val(extra.get("oauth_sts_url"), DEFAULT_OAUTH_STS_URL)
        or DEFAULT_OAUTH_STS_URL,
        oauth_scope=row.scopes.strip() or DEFAULT_OAUTH_SCOPE,
        dashboard_origin=row.dashboard_origin,
        auto_provision=_bool_val(extra.get("auto_provision"), True),
        allowed_account_ids=parse_allowed_account_ids(extra.get("allowed_account_ids")),
        grant_cloud_permission=_bool_val(extra.get("grant_cloud_permission"), True),
    )


def merge_config(
    row: SsoProviderRow | None,
    body: Mapping[str, object],
) -> TencentCloudAuthConfig:
    base = config_from_row(row)
    raw_display = body.get("display_name")
    display_name = (
        raw_display.strip() if isinstance(raw_display, str) else base.display_name
    ) or DEFAULT_DISPLAY_NAME
    allowed = (
        parse_allowed_account_ids(body.get("allowed_account_ids"))
        if "allowed_account_ids" in body
        else base.allowed_account_ids
    )
    dashboard_origin = (
        _nullable_str(body.get("dashboard_origin"), base.dashboard_origin)
        if "dashboard_origin" in body
        else base.dashboard_origin
    )
    return TencentCloudAuthConfig(
        enabled=_bool_val(body.get("enabled"), base.enabled) if "enabled" in body else base.enabled,
        display_name=display_name,
        allow_oauth=(
            _bool_val(body.get("allow_oauth"), base.allow_oauth)
            if "allow_oauth" in body
            else base.allow_oauth
        ),
        allow_cam=(
            _bool_val(body.get("allow_cam"), base.allow_cam)
            if "allow_cam" in body
            else base.allow_cam
        ),
        oauth_flow=(
            _oauth_flow(body.get("oauth_flow"), base.oauth_flow)
            if "oauth_flow" in body
            else base.oauth_flow
        ),
        oauth_app_id=(
            _str_val(body.get("oauth_app_id"), base.oauth_app_id)
            if "oauth_app_id" in body
            else base.oauth_app_id
        ),
        oauth_authorize_url=(
            _str_val(body.get("oauth_authorize_url"), DEFAULT_OAUTH_AUTHORIZE_URL)
            or DEFAULT_OAUTH_AUTHORIZE_URL
            if "oauth_authorize_url" in body
            else base.oauth_authorize_url
        ),
        oauth_token_url=(
            _str_val(body.get("oauth_token_url"), base.oauth_token_url)
            if "oauth_token_url" in body
            else base.oauth_token_url
        ),
        oauth_sts_url=(
            _str_val(body.get("oauth_sts_url"), DEFAULT_OAUTH_STS_URL) or DEFAULT_OAUTH_STS_URL
            if "oauth_sts_url" in body
            else base.oauth_sts_url
        ),
        oauth_scope=(
            _str_val(body.get("oauth_scope"), DEFAULT_OAUTH_SCOPE) or DEFAULT_OAUTH_SCOPE
            if "oauth_scope" in body
            else base.oauth_scope
        ),
        dashboard_origin=dashboard_origin,
        auto_provision=(
            _bool_val(body.get("auto_provision"), base.auto_provision)
            if "auto_provision" in body
            else base.auto_provision
        ),
        allowed_account_ids=allowed,
        grant_cloud_permission=(
            _bool_val(body.get("grant_cloud_permission"), base.grant_cloud_permission)
            if "grant_cloud_permission" in body
            else base.grant_cloud_permission
        ),
    )
