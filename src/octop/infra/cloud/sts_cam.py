"""Tencent Cloud STS / CAM verification, AssumeRole, and presigned identity proofs."""

from __future__ import annotations

import re
import time
from dataclasses import dataclass
from typing import Any

from tencentcloud.common.credential import Credential
from tencentcloud.common.exception.tencent_cloud_sdk_exception import TencentCloudSDKException
from tencentcloud.common.profile.client_profile import ClientProfile
from tencentcloud.common.profile.http_profile import HttpProfile
from tencentcloud.sts.v20180813 import models as sts_models
from tencentcloud.sts.v20180813 import sts_client

from octop.infra.utils.tencent_sign import tc3_headers

_ROLE_ARN_RE = re.compile(r"^qcs::cam::uin/(\d+):roleName/([\w+=,.@/-]{1,128})$")
_ARN_ASSUMED_ROLE_RE = re.compile(r"assumed-role/([^/]+)/")
_ARN_ROLE_NAME_RE = re.compile(r":roleName/([^/]+)$")
_SESSION_NAME_RE = re.compile(r"[^a-zA-Z0-9+=,.@_-]")

DEFAULT_STS_REGION = "ap-guangzhou"
MIN_ROLE_DURATION_S = 900
MAX_ROLE_DURATION_S = 43200
DEFAULT_ROLE_DURATION_S = 7200

# Recommended minimum CAM policy hints for downstream resource claiming & ops.
CAM_POLICY_HINTS: dict[str, dict[str, Any]] = {
    "cvm": {
        "preset_policy": "QcloudCVMFullAccess",
        "readonly_policy": "QcloudCVMReadOnlyAccess",
        "actions": [
            "cvm:DescribeRegions",
            "cvm:DescribeInstances",
            "cvm:InquiryPriceRunInstances",
            "cvm:RunInstances",
            "monitor:GetMonitorData",
        ],
    },
    "lighthouse": {
        "preset_policy": "QcloudLighthouseFullAccess",
        "actions": [
            "lighthouse:DescribeRegions",
            "lighthouse:DescribeBundles",
            "lighthouse:DescribeInstances",
            "lighthouse:CreateInstances",
        ],
    },
    "cos": {
        "preset_policy": "QcloudCOSFullAccess",
        "actions": ["cos:GetService", "cos:PutBucket", "cos:PutObject", "cos:GetObject"],
    },
    "cls": {
        "preset_policy": "QcloudCLSFullAccess",
        "actions": ["cls:DescribeLogsets", "cls:CreateLogset", "cls:CreateTopic"],
    },
}


class CloudError(RuntimeError):
    """Raised when a Tencent Cloud auth or API call cannot complete."""


@dataclass(frozen=True)
class CallerIdentity:
    """Verified Tencent Cloud identity returned by ``sts:GetCallerIdentity``."""

    account_id: str
    user_id: str
    principal_id: str
    arn: str
    identity_type: str

    def to_dict(self) -> dict[str, str]:
        return {
            "account_id": self.account_id,
            "user_id": self.user_id,
            "principal_id": self.principal_id,
            "arn": self.arn,
            "identity_type": self.identity_type,
        }

    @classmethod
    def from_dict(cls, raw: Any) -> CallerIdentity | None:
        if not isinstance(raw, dict):
            return None
        account_id = str(raw.get("account_id") or "").strip()
        if not account_id:
            return None
        return cls(
            account_id=account_id,
            user_id=str(raw.get("user_id") or "").strip(),
            principal_id=str(raw.get("principal_id") or "").strip(),
            arn=str(raw.get("arn") or "").strip(),
            identity_type=normalize_identity_type(
                str(raw.get("identity_type") or ""),
                arn=str(raw.get("arn") or ""),
                account_id=account_id,
                user_id=str(raw.get("user_id") or ""),
            ),
        )

    def role_name(self) -> str:
        """Extract stable role name from ARN without volatile session suffixes."""
        match = _ARN_ASSUMED_ROLE_RE.search(self.arn)
        if match:
            return match.group(1)
        match = _ARN_ROLE_NAME_RE.search(self.arn)
        if match:
            return match.group(1)
        if ":" in self.principal_id:
            return self.principal_id.split(":", 1)[0]
        return self.principal_id or self.user_id

    def sso_subject(self) -> str:
        """Stable cross-auth-mode subject key for Octop user linking.

        Root accounts normalize to ``uin:<account_id>``, CAM sub-users to
        ``uin:<account_id>:sub:<user_id>``, and assumed CAM roles to
        ``uin:<account_id>:role:<role_name>`` so OAuth and CAM logins for the
        same principal resolve to the same Octop user while distinct CAM
        sub-users stay isolated.
        """
        if self.identity_type == "Root" or (
            self.user_id and self.user_id == self.account_id and self.identity_type != "CAMRole"
        ):
            return f"uin:{self.account_id}"
        if self.identity_type == "CAMRole":
            role = self.role_name() or "unknown"
            return f"uin:{self.account_id}:role:{role}"
        sub = self.user_id or self.principal_id or self.arn
        return f"uin:{self.account_id}:sub:{sub}"

    def suggested_username(self) -> str:
        if self.identity_type == "Root":
            return f"tc_{self.account_id}"
        if self.identity_type == "CAMRole":
            role = _SESSION_NAME_RE.sub("_", self.role_name())[:32].strip("_")
            return f"cam_role_{role or self.account_id}"
        sub = self.user_id or self.account_id
        return f"cam_{sub}"

    def suggested_display_name(self) -> str:
        if self.identity_type == "Root":
            return f"Tencent Cloud ({self.account_id})"
        if self.identity_type == "CAMRole":
            return f"CAM Role ({self.role_name() or self.account_id})"
        return f"CAM ({self.user_id or self.account_id})"


def normalize_identity_type(
    raw_type: str,
    *,
    arn: str = "",
    account_id: str = "",
    user_id: str = "",
) -> str:
    cleaned = raw_type.strip()
    lower = cleaned.lower()
    if lower in {"root", "rootaccount"} or arn.endswith(":root"):
        return "Root"
    if lower in {"camsubuser", "camuser", "subaccount", "subuser"} or ":uin/" in arn:
        return "CAMSubUser"
    if lower in {"camrole", "assumedrole", "role"} or "assumed-role/" in arn or ":roleName/" in arn:
        return "CAMRole"
    if lower in {"federateduser", "federated"}:
        return "FederatedUser"
    if account_id and user_id and account_id == user_id:
        return "Root"
    return cleaned or "CAMSubUser"


def mask_secret_id(secret_id: str) -> str:
    text = secret_id.strip()
    if not text:
        return ""
    if len(text) <= 8:
        return f"{text[:2]}****"
    return f"{text[:4]}****{text[-4:]}"


def validate_role_arn(role_arn: str) -> str:
    cleaned = role_arn.strip()
    if not cleaned:
        raise CloudError("请填写 CAM 角色 ARN（RoleArn）")
    if not _ROLE_ARN_RE.fullmatch(cleaned):
        raise CloudError("RoleArn 格式不正确，应为 qcs::cam::uin/<主账号UIN>:roleName/<角色名>")
    return cleaned


def normalize_session_name(raw: str | None, *, fallback: str = "octop-session") -> str:
    cleaned = _SESSION_NAME_RE.sub("-", (raw or "").strip()).strip("-")
    if len(cleaned) < 2:
        cleaned = fallback
    return cleaned[:32]


def normalize_role_duration(duration_seconds: int | None) -> int:
    if duration_seconds is None:
        return DEFAULT_ROLE_DURATION_S
    if duration_seconds < MIN_ROLE_DURATION_S or duration_seconds > MAX_ROLE_DURATION_S:
        raise CloudError(
            f"角色临时凭证有效期需在 {MIN_ROLE_DURATION_S} 至 {MAX_ROLE_DURATION_S} 秒之间"
        )
    return int(duration_seconds)


def _sts_profile(timeout_seconds: int = 15) -> ClientProfile:
    http = HttpProfile()
    http.reqTimeout = timeout_seconds
    return ClientProfile(httpProfile=http)


def diagnose_cam_error(exc: Exception) -> str:
    """Turn raw Tencent Cloud SDK exceptions into actionable diagnostics."""
    if isinstance(exc, TencentCloudSDKException):
        code = str(exc.code or "")
        msg = str(exc.message or exc)
        if code in {"AuthFailure.SecretIdNotFound", "AuthFailure.SignatureFailure"}:
            return "SecretId 或 SecretKey 无效，请检查 CAM 密钥是否正确"
        if code in {"AuthFailure.TokenFailure", "AuthFailure.InvalidSecretId"}:
            return "STS 临时凭证无效或已过期，请重新获取凭证"
        if code == "AuthFailure.UnauthorizedOperation":
            return f"当前 CAM 账号缺少操作权限（{msg}），请在腾讯云 CAM 控制台授予对应策略"
        if code.startswith("ResourceNotFound") and "role" in msg.lower():
            return "指定的 CAM 角色不存在或当前凭证无权扮演该角色"
        return f"腾讯云鉴权失败（{code}）: {msg}" if code else msg
    return str(exc)


def verify_caller_identity(
    secret_id: str,
    secret_key: str,
    token: str = "",
    *,
    region: str = DEFAULT_STS_REGION,
    timeout_seconds: int = 15,
) -> CallerIdentity:
    """Verify credentials with ``sts:GetCallerIdentity`` and return caller metadata."""
    sid = secret_id.strip()
    skey = secret_key.strip()
    tok = token.strip()
    if not sid or not skey:
        raise CloudError("SecretId 和 SecretKey 不能为空")
    cred = Credential(sid, skey, tok or None)
    client = sts_client.StsClient(cred, region, _sts_profile(timeout_seconds))
    try:
        resp = client.GetCallerIdentity(sts_models.GetCallerIdentityRequest())
    except TencentCloudSDKException as exc:
        raise CloudError(diagnose_cam_error(exc)) from exc
    except Exception as exc:  # noqa: BLE001 - network / transport errors
        raise CloudError(f"无法连接腾讯云 STS 服务校验身份: {exc}") from exc

    account_id = str(resp.AccountId or "").strip()
    user_id = str(resp.UserId or "").strip()
    principal_id = str(resp.PrincipalId or "").strip()
    arn = str(resp.Arn or "").strip()
    raw_type = str(resp.Type or "").strip()
    if not account_id:
        raise CloudError("腾讯云 STS 未返回主账号 UIN（AccountId）")
    return CallerIdentity(
        account_id=account_id,
        user_id=user_id or account_id,
        principal_id=principal_id or user_id or account_id,
        arn=arn,
        identity_type=normalize_identity_type(
            raw_type,
            arn=arn,
            account_id=account_id,
            user_id=user_id,
        ),
    )


def assume_role(
    base_secret_id: str,
    base_secret_key: str,
    *,
    role_arn: str,
    role_session_name: str = "",
    external_id: str = "",
    duration_seconds: int = DEFAULT_ROLE_DURATION_S,
    region: str = DEFAULT_STS_REGION,
    timeout_seconds: int = 15,
) -> dict[str, Any]:
    """Call ``sts:AssumeRole`` and return fresh temporary credentials."""
    sid = base_secret_id.strip()
    skey = base_secret_key.strip()
    if not sid or not skey:
        raise CloudError("扮演角色需要提供基础 CAM SecretId 和 SecretKey")
    validated_arn = validate_role_arn(role_arn)
    duration = normalize_role_duration(duration_seconds)
    session_name = normalize_session_name(role_session_name)

    cred = Credential(sid, skey)
    client = sts_client.StsClient(cred, region, _sts_profile(timeout_seconds))
    req = sts_models.AssumeRoleRequest()
    req.RoleArn = validated_arn
    req.RoleSessionName = session_name
    req.DurationSeconds = duration
    if external_id.strip():
        req.ExternalId = external_id.strip()

    try:
        resp = client.AssumeRole(req)
    except TencentCloudSDKException as exc:
        raise CloudError(diagnose_cam_error(exc)) from exc
    except Exception as exc:  # noqa: BLE001 - network / transport errors
        raise CloudError(f"调用腾讯云 AssumeRole 失败: {exc}") from exc

    creds = resp.Credentials
    if creds is None or not creds.TmpSecretId or not creds.TmpSecretKey or not creds.Token:
        raise CloudError("AssumeRole 响应缺少临时凭证字段")
    expires_at = float(resp.ExpiredTime or (time.time() + duration))
    return {
        "secret_id": str(creds.TmpSecretId),
        "secret_key": str(creds.TmpSecretKey),
        "token": str(creds.Token),
        "expires_at": expires_at,
        "role_arn": validated_arn,
        "role_session_name": session_name,
        "duration_seconds": duration,
    }


def build_presigned_caller_identity_proof(
    secret_id: str,
    secret_key: str,
    token: str = "",
    *,
    region: str = DEFAULT_STS_REGION,
) -> dict[str, Any]:
    """Produce a signed ``sts:GetCallerIdentity`` request envelope without exposing keys.

    Downstream free-resource claim services can forward this signed envelope to
    ``https://sts.tencentcloudapi.com/`` to cryptographically prove that the
    caller owns the claimed Tencent Cloud root UIN without ever receiving the
    user's SecretKey.
    """
    host = "sts.tencentcloudapi.com"
    headers, payload_str = tc3_headers(
        secret_id=secret_id.strip(),
        secret_key=secret_key.strip(),
        service="sts",
        host=host,
        action="GetCallerIdentity",
        version="2018-08-13",
        payload={},
        region=region,
    )
    if token.strip():
        headers["X-TC-Token"] = token.strip()
    return {
        "method": "POST",
        "url": f"https://{host}/",
        "headers": headers,
        "body": payload_str,
    }
