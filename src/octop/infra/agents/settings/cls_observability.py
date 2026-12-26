"""Tencent Cloud CLS (AgentObs) observability integration via Langfuse SDK OTLP export.

Supports two authentication modes for OTLP trace ingestion:
1. API Key (recommended, ``auth_mode="api_key"``): push traces to
   ``https://{region}.cls.tencentcs.com/v1/traces`` (or internal ``cls.tencentyun.com``)
   using the ``x-cls-apikey`` and ``topic_id`` headers without requiring CAM policies.
2. Cloud API keys (``auth_mode="aksk"``):
   - Control plane: create (or discover and reuse) an Agent application in CLS via
     ``CreateAgentApplication`` / ``DescribeAgentApplications`` and extract its trace
     ``TopicId``, or create an API Key for an application via ``CreateApiKey``.
   - Data plane: push traces using HTTP Basic Auth (``SecretId:SecretKey`` or
     ``TmpSecretId#Token:TmpSecretKey``) and the ``topic_id`` header.

Also supports reporting directly to an existing CLS application / ``TopicId`` without
requiring management-plane permissions (API Key or ``cls:pushLog``-only sub-account).
"""

from __future__ import annotations

import asyncio
import base64
import json
import logging
import os
import re
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass, field
from functools import partial
from typing import Annotated, Any
from uuid import uuid4

from pydantic import AfterValidator, Field, StrictBool, StrictInt, TypeAdapter, ValidationError

from octop.i18n import tr
from octop.infra.crypto.fernet import PURPOSE_SETTINGS, open_secret_bytes, seal_secret_bytes
from octop.infra.db.repos.secrets import SecretRepo
from octop.infra.db.repos.settings import SettingsRepo
from octop.infra.errors import ErrorCode, OctopError

logger = logging.getLogger(__name__)

CLS_ACCESS_TYPES: tuple[str, ...] = ("Langfuse", "Agent")
CLS_AUTH_MODES: tuple[str, ...] = ("aksk", "api_key")
CLS_DEFAULT_APPLICATION_NAME = "octop"


def _check_otlp_number(value: int | float) -> int | float:
    # Check after union resolution so an oversized integer cannot silently become a float.
    if isinstance(value, int) and not -(2**63) <= value < 2**63:
        raise ValueError("OTLP integers must fit in 64 bits")
    return value


ClsMetadata = dict[
    Annotated[str, Field(pattern=r"^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$")],
    Annotated[str, Field(max_length=200)]
    | Annotated[
        StrictInt | Annotated[float, Field(strict=True, allow_inf_nan=False)],
        AfterValidator(_check_otlp_number),
    ]
    | StrictBool,
]
CLS_METADATA = TypeAdapter(ClsMetadata)

_REGION_RE = re.compile(r"^[a-z][a-z0-9-]*$")
_STANDARD_CLS_HOST_RE = re.compile(r"^([a-z][a-z0-9-]*)\.cls\.(tencentcs|tencentyun)\.com$")

_KEY_ENABLED = "observability_cls_enabled"
_KEY_AUTH_MODE = "observability_cls_auth_mode"
_KEY_REGION = "observability_cls_region"
_KEY_ENDPOINT = "observability_cls_endpoint"
_KEY_TOPIC_ID = "observability_cls_topic_id"
_KEY_APP_ID = "observability_cls_application_id"
_KEY_APP_NAME = "observability_cls_application_name"
_KEY_ACCESS_TYPE = "observability_cls_access_type"
_KEY_INTERNAL = "observability_cls_use_internal_endpoint"
_KEY_MASK_CONTENT = "observability_cls_mask_content"
_KEY_METADATA = "observability_cls_metadata"
_KEY_SECRET_ID_MASKED = "observability_cls_secret_id_masked"
_KEY_API_KEY_MASKED = "observability_cls_api_key_masked"

_SECRET_ID_KEY = "cls_observability_secret_id"
_SECRET_KEY_KEY = "cls_observability_secret_key"
_API_KEY_KEY = "cls_observability_api_key"

_LANGFUSE_CONTENT_ATTRS = frozenset(
    {
        "langfuse.observation.input",
        "langfuse.observation.output",
        "langfuse.trace.input",
        "langfuse.trace.output",
        "input.value",
        "output.value",
        "gen_ai.prompt",
        "gen_ai.completion",
    }
)

_AGENT_GENAI_ATTR_MAP = {
    "session.id": "gen_ai.session.id",
    "user.id": "gen_ai.user.id",
    "langfuse.trace.metadata.agent_id": "gen_ai.agent.id",
    "langfuse.observation.model.name": "gen_ai.request.model",
}


def mask_secret_id(secret_id: str) -> str:
    """Return a display-safe masked preview of a Tencent Cloud SecretId."""
    cleaned = secret_id.strip()
    if not cleaned:
        return ""
    if len(cleaned) <= 8:
        return "*" * len(cleaned)
    return f"{cleaned[:4]}****{cleaned[-4:]}"


def mask_api_key(api_key: str) -> str:
    """Return a display-safe masked preview of a Tencent Cloud CLS API Key."""
    cleaned = api_key.strip()
    if not cleaned:
        return ""
    if len(cleaned) <= 8:
        return "*" * len(cleaned)
    if cleaned.startswith("cls_ik_") and len(cleaned) > 14:
        return f"cls_ik_****{cleaned[-4:]}"
    return f"{cleaned[:4]}****{cleaned[-4:]}"


def validate_auth_mode(auth_mode: str) -> str:
    cleaned = auth_mode.strip().lower()
    if cleaned not in CLS_AUTH_MODES:
        raise OctopError(
            ErrorCode.SLASH_BAD_ARGS,
            f"auth_mode must be one of {', '.join(CLS_AUTH_MODES)}",
        )
    return cleaned


def validate_api_key_name(name: str) -> str:
    cleaned = name.strip()
    if len(cleaned) > 128:
        raise OctopError(
            ErrorCode.SLASH_BAD_ARGS,
            "api_key_name must not exceed 128 characters",
        )
    return cleaned


def validate_cls_region(region: str) -> str:
    cleaned = region.strip().lower()
    if not cleaned or not _REGION_RE.fullmatch(cleaned):
        raise OctopError(
            ErrorCode.SLASH_BAD_ARGS,
            "Invalid CLS region (expected format like ap-guangzhou)",
        )
    return cleaned


def validate_application_name(name: str) -> str:
    cleaned = name.strip()
    if not cleaned:
        raise OctopError(ErrorCode.SLASH_BAD_ARGS, "application_name must not be empty")
    if "|" in cleaned:
        raise OctopError(ErrorCode.SLASH_BAD_ARGS, "application_name must not contain '|'")
    if len(cleaned) > 64:
        raise OctopError(
            ErrorCode.SLASH_BAD_ARGS,
            "application_name must not exceed 64 characters",
        )
    return cleaned


def validate_access_type(access_type: str) -> str:
    cleaned = access_type.strip()
    if cleaned not in CLS_ACCESS_TYPES:
        raise OctopError(
            ErrorCode.SLASH_BAD_ARGS,
            f"access_type must be one of {', '.join(CLS_ACCESS_TYPES)}",
        )
    return cleaned


@dataclass(frozen=True)
class ParsedClsEndpoint:
    """Normalized CLS OTLP endpoint and optional inferred region/network mode."""

    endpoint: str
    region: str = ""
    use_internal_endpoint: bool = False
    is_custom: bool = False


def parse_cls_endpoint(raw_endpoint: str) -> ParsedClsEndpoint:
    """Parse a CLS endpoint URL or host into a normalized OTLP ``/v1/traces`` URL.

    Accepts bare hosts (``ap-guangzhou.cls.tencentcs.com``), base URLs
    (``https://ap-guangzhou.cls.tencentyun.com``), full OTLP URLs
    (``https://ap-guangzhou.cls.tencentcs.com/v1/traces``), as well as custom
    ``http://``/``https://`` endpoints.
    """
    cleaned = raw_endpoint.strip()
    if not cleaned or any(ch.isspace() for ch in cleaned):
        raise OctopError(
            ErrorCode.SLASH_BAD_ARGS,
            "Invalid CLS endpoint (expected host or URL like ap-guangzhou.cls.tencentcs.com)",
        )
    candidate = cleaned if "://" in cleaned else f"https://{cleaned}"
    parsed = urllib.parse.urlparse(candidate)
    scheme = parsed.scheme.lower()
    if scheme not in {"http", "https"} or not parsed.netloc or not parsed.hostname:
        raise OctopError(
            ErrorCode.SLASH_BAD_ARGS,
            "Invalid CLS endpoint (expected http:// or https:// URL or CLS domain)",
        )
    host = parsed.hostname.lower()
    port = parsed.port
    netloc = f"{host}:{port}" if port is not None else host
    raw_path = parsed.path.rstrip("/")
    path = raw_path if raw_path else "/v1/traces"
    normalized = f"{scheme}://{netloc}{path}"

    match = _STANDARD_CLS_HOST_RE.fullmatch(host)
    if match:
        region = match.group(1)
        is_internal = match.group(2) == "tencentyun"
        is_standard = scheme == "https" and port is None and path == "/v1/traces"
        return ParsedClsEndpoint(
            endpoint=normalized,
            region=region,
            use_internal_endpoint=is_internal,
            is_custom=not is_standard,
        )
    return ParsedClsEndpoint(
        endpoint=normalized,
        region="",
        use_internal_endpoint=False,
        is_custom=True,
    )


def build_cls_host(region: str, *, use_internal_endpoint: bool = False) -> str:
    validated = validate_cls_region(region)
    domain = "cls.tencentyun.com" if use_internal_endpoint else "cls.tencentcs.com"
    return f"https://{validated}.{domain}"


def build_cls_traces_endpoint(region: str, *, use_internal_endpoint: bool = False) -> str:
    return f"{build_cls_host(region, use_internal_endpoint=use_internal_endpoint)}/v1/traces"


def build_cls_basic_auth(secret_id: str, secret_key: str, *, token: str = "") -> str:
    """Build HTTP Basic Authorization value for CLS OTLP ingestion."""
    sid = secret_id.strip()
    skey = secret_key.strip()
    tok = token.strip()
    identity = f"{sid}#{tok}" if tok else sid
    encoded = base64.b64encode(f"{identity}:{skey}".encode()).decode("ascii")
    return f"Basic {encoded}"


def build_cls_otlp_headers(
    topic_id: str,
    *,
    api_key: str = "",
    secret_id: str = "",
    secret_key: str = "",
    token: str = "",
) -> dict[str, str]:
    """Build OTLP/HTTP headers for CLS ingestion.

    Follows Tencent Cloud AgentObs precedence: API Key (``x-cls-apikey``) takes
    priority over Cloud API keys / STS (``Authorization: Basic``).
    """
    cleaned_topic = topic_id.strip()
    cleaned_api_key = api_key.strip()
    headers = {"topic_id": cleaned_topic}
    if cleaned_api_key:
        headers["x-cls-apikey"] = cleaned_api_key
    else:
        headers["Authorization"] = build_cls_basic_auth(secret_id, secret_key, token=token)
    return headers


@dataclass(frozen=True)
class ClsAgentApiKey:
    """Result of CLS ``CreateApiKey`` for an AgentObs application."""

    api_key: str
    application_id: str
    region: str
    api_key_name: str = ""

    def to_dict(self) -> dict[str, Any]:
        return {
            "api_key": self.api_key,
            "api_key_masked": mask_api_key(self.api_key),
            "application_id": self.application_id,
            "region": self.region,
            "api_key_name": self.api_key_name,
        }


@dataclass(frozen=True)
class ClsAgentApplication:
    """Normalized CLS AgentObs application descriptor."""

    application_id: str
    application_name: str
    access_type: str
    region: str
    topic_id: str
    logset_id: str = ""
    log_topics: tuple[dict[str, str], ...] = ()
    created: bool = False

    def to_dict(self) -> dict[str, Any]:
        return {
            "application_id": self.application_id,
            "application_name": self.application_name,
            "access_type": self.access_type,
            "region": self.region,
            "topic_id": self.topic_id,
            "logset_id": self.logset_id,
            "log_topics": list(self.log_topics),
            "created": self.created,
        }


@dataclass(frozen=True)
class ClsObservabilitySettings:
    """Admin-visible Tencent Cloud CLS observability configuration (secrets never exposed)."""

    enabled: bool
    region: str
    topic_id: str
    application_id: str
    application_name: str
    access_type: str
    use_internal_endpoint: bool
    mask_content: bool
    secret_id_masked: str
    secret_id_set: bool
    secret_key_set: bool
    auth_mode: str = "aksk"
    api_key_masked: str = ""
    api_key_set: bool = False
    custom_endpoint: str = ""
    metadata: ClsMetadata = field(default_factory=dict)

    @property
    def configured(self) -> bool:
        return self.enabled and self.can_probe

    @property
    def has_credentials(self) -> bool:
        if self.auth_mode == "api_key":
            return self.api_key_set
        return self.secret_id_set and self.secret_key_set

    @property
    def can_probe(self) -> bool:
        has_target = bool(_REGION_RE.fullmatch(self.region or "")) or (
            self.auth_mode == "api_key" and bool(self.custom_endpoint)
        )
        return bool(
            has_target
            and self.access_type in CLS_ACCESS_TYPES
            and self.auth_mode in CLS_AUTH_MODES
            and self.topic_id
            and self.has_credentials
        )

    @property
    def endpoint(self) -> str:
        if self.custom_endpoint:
            return self.custom_endpoint
        if not self.region or not _REGION_RE.fullmatch(self.region):
            return ""
        return build_cls_traces_endpoint(
            self.region,
            use_internal_endpoint=self.use_internal_endpoint,
        )

    def to_dict(self) -> dict[str, Any]:
        """Public settings shared by the CLI and HTTP API, with credentials masked."""
        return {
            "enabled": self.enabled,
            "auth_mode": self.auth_mode,
            "region": self.region,
            "topic_id": self.topic_id,
            "application_id": self.application_id,
            "application_name": self.application_name,
            "access_type": self.access_type,
            "use_internal_endpoint": self.use_internal_endpoint,
            "mask_content": self.mask_content,
            "metadata": self.metadata,
            "secret_id_masked": self.secret_id_masked,
            "secret_id_set": self.secret_id_set,
            "secret_key_set": self.secret_key_set,
            "api_key_masked": self.api_key_masked,
            "api_key_set": self.api_key_set,
            "configured": self.configured,
            "endpoint": self.endpoint,
        }


def _extract_log_topics(raw_topics: Any) -> tuple[tuple[dict[str, str], ...], str]:
    """Normalize LogTopics from SDK models or raw dicts and extract the trace TopicId."""
    items: list[dict[str, str]] = []
    if isinstance(raw_topics, list):
        for entry in raw_topics:
            if isinstance(entry, dict):
                tid = str(entry.get("TopicId") or "").strip()
                flag = str(entry.get("Flag") or "").strip()
            else:
                tid = str(getattr(entry, "TopicId", "") or "").strip()
                flag = str(getattr(entry, "Flag", "") or "").strip()
            if tid:
                items.append({"topic_id": tid, "flag": flag})

    trace_topic_id = ""
    for item in items:
        if item["flag"].lower() == "trace":
            trace_topic_id = item["topic_id"]
            break
    if not trace_topic_id and items:
        trace_topic_id = items[0]["topic_id"]
    return tuple(items), trace_topic_id


def _build_cls_client(
    region: str,
    secret_id: str,
    secret_key: str,
    *,
    token: str = "",
) -> Any:
    """Construct a Tencent Cloud CLS v20201016 API client."""
    from tencentcloud.cls.v20201016 import cls_client  # noqa: PLC0415
    from tencentcloud.common.credential import Credential  # noqa: PLC0415
    from tencentcloud.common.profile.client_profile import ClientProfile  # noqa: PLC0415
    from tencentcloud.common.profile.http_profile import HttpProfile  # noqa: PLC0415

    cred = Credential(secret_id.strip(), secret_key.strip(), token.strip() or None)
    http_profile = HttpProfile(endpoint="cls.tencentcloudapi.com", reqTimeout=15)
    client_profile = ClientProfile(httpProfile=http_profile)
    return cls_client.ClsClient(cred, region, client_profile)


def _call_cls_action(client: Any, action: str, params: dict[str, Any]) -> dict[str, Any]:
    """Invoke a CLS API action, supporting both typed SDK methods and raw fallback."""
    from tencentcloud.cls.v20201016 import models as cls_models  # noqa: PLC0415

    method = getattr(client, action, None)
    req_cls = getattr(cls_models, f"{action}Request", None)
    if callable(method) and req_cls is not None:
        req = req_cls()
        req.from_json_string(json.dumps(params))
        resp = method(req)
        return dict(json.loads(resp.to_json_string()))

    raw = client.call(action, params)
    parsed = json.loads(raw)
    return dict(parsed.get("Response") or {})


def list_agent_applications(
    region: str,
    secret_id: str,
    secret_key: str,
    *,
    access_type: str | None = None,
    application_name: str | None = None,
    token: str = "",
    limit: int = 100,
) -> list[ClsAgentApplication]:
    """List existing CLS AgentObs applications in the target region."""
    from tencentcloud.common.exception.tencent_cloud_sdk_exception import (  # noqa: PLC0415
        TencentCloudSDKException,
    )

    validated_region = validate_cls_region(region)
    filters: list[dict[str, Any]] = []
    if access_type:
        filters.append({"Key": "accessType", "Values": [validate_access_type(access_type)]})
    if application_name and application_name.strip():
        filters.append({"Key": "applicationName", "Values": [application_name.strip()]})

    params: dict[str, Any] = {"Offset": 0, "Limit": max(1, min(int(limit), 100))}
    if filters:
        params["Filters"] = filters

    client = _build_cls_client(validated_region, secret_id, secret_key, token=token)
    try:
        response = _call_cls_action(client, "DescribeAgentApplications", params)
    except TencentCloudSDKException as exc:
        raise OctopError(
            ErrorCode.INTERNAL_ERROR,
            f"CLS DescribeAgentApplications failed ({exc.code}): {exc.message}",
        ) from exc
    except Exception as exc:  # noqa: BLE001
        raise OctopError(
            ErrorCode.INTERNAL_ERROR,
            f"CLS DescribeAgentApplications failed: {exc}",
        ) from exc

    apps: list[ClsAgentApplication] = []
    for info in response.get("Infos") or []:
        if not isinstance(info, dict):
            continue
        topics, trace_topic_id = _extract_log_topics(info.get("LogTopics"))
        apps.append(
            ClsAgentApplication(
                application_id=str(info.get("ApplicationId") or "").strip(),
                application_name=str(info.get("ApplicationName") or "").strip(),
                access_type=str(info.get("AccessType") or "").strip(),
                region=str(info.get("Region") or validated_region).strip(),
                topic_id=trace_topic_id,
                logset_id=str(info.get("LogsetId") or "").strip(),
                log_topics=topics,
                created=False,
            )
        )
    return apps


def create_agent_application(
    region: str,
    secret_id: str,
    secret_key: str,
    *,
    application_name: str,
    access_type: str = "Langfuse",
    logset_id: str | None = None,
    token: str = "",
) -> ClsAgentApplication:
    """Create a CLS AgentObs application via ``CreateAgentApplication`` and return its TopicId."""
    from tencentcloud.common.exception.tencent_cloud_sdk_exception import (  # noqa: PLC0415
        TencentCloudSDKException,
    )

    validated_region = validate_cls_region(region)
    validated_name = validate_application_name(application_name)
    validated_access_type = validate_access_type(access_type)

    params: dict[str, Any] = {
        "ApplicationName": validated_name,
        "AccessType": validated_access_type,
    }
    if logset_id and logset_id.strip():
        params["LogsetId"] = logset_id.strip()

    client = _build_cls_client(validated_region, secret_id, secret_key, token=token)
    try:
        response = _call_cls_action(client, "CreateAgentApplication", params)
    except TencentCloudSDKException as exc:
        raise OctopError(
            ErrorCode.INTERNAL_ERROR,
            f"CLS CreateAgentApplication failed ({exc.code}): {exc.message}",
        ) from exc
    except Exception as exc:  # noqa: BLE001
        raise OctopError(
            ErrorCode.INTERNAL_ERROR,
            f"CLS CreateAgentApplication failed: {exc}",
        ) from exc

    app_id = str(response.get("ApplicationId") or "").strip()
    topics, trace_topic_id = _extract_log_topics(response.get("LogTopics"))
    if not trace_topic_id:
        raise OctopError(
            ErrorCode.INTERNAL_ERROR,
            "CLS CreateAgentApplication succeeded but did not return a trace TopicId",
        )
    return ClsAgentApplication(
        application_id=app_id,
        application_name=validated_name,
        access_type=validated_access_type,
        region=validated_region,
        topic_id=trace_topic_id,
        logset_id=(logset_id or "").strip(),
        log_topics=topics,
        created=True,
    )


def ensure_agent_application(
    region: str,
    secret_id: str,
    secret_key: str,
    *,
    application_name: str,
    access_type: str = "Langfuse",
    logset_id: str | None = None,
    token: str = "",
) -> ClsAgentApplication:
    """Reuse an existing CLS application with matching name/access_type, or create a new one."""
    validated_region = validate_cls_region(region)
    validated_name = validate_application_name(application_name)
    validated_access_type = validate_access_type(access_type)

    existing = list_agent_applications(
        validated_region,
        secret_id,
        secret_key,
        access_type=validated_access_type,
        application_name=validated_name,
        token=token,
    )
    for app in existing:
        if (
            app.application_name == validated_name
            and app.access_type == validated_access_type
            and app.topic_id
        ):
            return app

    return create_agent_application(
        validated_region,
        secret_id,
        secret_key,
        application_name=validated_name,
        access_type=validated_access_type,
        logset_id=logset_id,
        token=token,
    )


def create_agent_api_key(
    region: str,
    secret_id: str,
    secret_key: str,
    *,
    application_id: str,
    api_key_name: str = "",
    token: str = "",
) -> ClsAgentApiKey:
    """Create a CLS AgentObs API Key via ``CreateApiKey``."""
    from tencentcloud.common.exception.tencent_cloud_sdk_exception import (  # noqa: PLC0415
        TencentCloudSDKException,
    )

    validated_region = validate_cls_region(region)
    cleaned_app_id = application_id.strip()
    if not cleaned_app_id:
        raise OctopError(ErrorCode.SLASH_BAD_ARGS, "application_id must not be empty")
    cleaned_key_name = validate_api_key_name(api_key_name)

    params: dict[str, Any] = {"ApplicationId": cleaned_app_id}
    if cleaned_key_name:
        params["ApiKeyName"] = cleaned_key_name

    client = _build_cls_client(validated_region, secret_id, secret_key, token=token)
    try:
        response = _call_cls_action(client, "CreateApiKey", params)
    except TencentCloudSDKException as exc:
        raise OctopError(
            ErrorCode.INTERNAL_ERROR,
            f"CLS CreateApiKey failed ({exc.code}): {exc.message}",
        ) from exc
    except Exception as exc:  # noqa: BLE001
        raise OctopError(
            ErrorCode.INTERNAL_ERROR,
            f"CLS CreateApiKey failed: {exc}",
        ) from exc

    api_key = str(response.get("ApiKey") or "").strip()
    if not api_key:
        raise OctopError(
            ErrorCode.INTERNAL_ERROR,
            "CLS CreateApiKey succeeded but did not return an ApiKey",
        )
    return ClsAgentApiKey(
        api_key=api_key,
        application_id=cleaned_app_id,
        region=validated_region,
        api_key_name=cleaned_key_name,
    )


def verify_cls_connection(
    region: str = "",
    secret_id: str = "",
    secret_key: str = "",
    *,
    api_key: str = "",
    topic_id: str = "",
    use_internal_endpoint: bool = False,
    endpoint: str = "",
    token: str = "",
) -> dict[str, Any]:
    """Verify CLS credentials (control plane) and/or OTLP trace ingestion (data plane).

    Supports both authentication modes:
    - API Key (``api_key`` provided): probes the OTLP ``/v1/traces`` endpoint directly
      with ``x-cls-apikey`` and ``topic_id`` headers (``api_ok`` is ``None``).
    - Cloud API keys (``secret_id``/``secret_key``): checks ``DescribeAgentApplications``
      and probes ``/v1/traces`` when ``topic_id`` is provided, including push-only
      sub-accounts that lack ``DescribeAgentApplications`` permission.
    """
    from tencentcloud.common.exception.tencent_cloud_sdk_exception import (  # noqa: PLC0415
        TencentCloudSDKException,
    )

    cleaned_topic = topic_id.strip()
    cleaned_api_key = api_key.strip()
    cleaned_endpoint = endpoint.strip()

    validated_region = ""
    if cleaned_endpoint:
        try:
            parsed_ep = parse_cls_endpoint(cleaned_endpoint)
        except OctopError as exc:
            return {"ok": False, "error": str(exc)}
        resolved_endpoint = parsed_ep.endpoint
        if region.strip():
            try:
                validated_region = validate_cls_region(region)
            except OctopError as exc:
                return {"ok": False, "error": str(exc)}
        elif parsed_ep.region:
            validated_region = parsed_ep.region
    else:
        try:
            validated_region = validate_cls_region(region)
        except OctopError as exc:
            return {"ok": False, "error": str(exc)}
        resolved_endpoint = build_cls_traces_endpoint(
            validated_region,
            use_internal_endpoint=use_internal_endpoint,
        )

    api_ok: bool | None = None
    api_error: str | None = None
    if not cleaned_api_key:
        if not validated_region:
            return {
                "ok": False,
                "api_ok": False,
                "otlp_ok": None,
                "endpoint": resolved_endpoint,
                "error": "region is required for Cloud API key verification",
            }
        client = _build_cls_client(validated_region, secret_id, secret_key, token=token)
        try:
            _call_cls_action(client, "DescribeAgentApplications", {"Offset": 0, "Limit": 1})
            api_ok = True
        except TencentCloudSDKException as exc:
            code = str(getattr(exc, "code", "") or "")
            if "UnauthorizedOperation" in code:
                # Push-only sub-account (cls:pushLog only) — defer final verdict to OTLP probe.
                api_ok = None
                api_error = f"{code}: {exc.message}"
            else:
                api_ok = False
                api_error = f"{code}: {exc.message}" if code else str(exc)
                if "AuthFailure" in code:
                    return {
                        "ok": False,
                        "api_ok": False,
                        "otlp_ok": False,
                        "endpoint": resolved_endpoint,
                        "error": f"authentication failed ({api_error})",
                    }
        except Exception as exc:  # noqa: BLE001
            api_ok = False
            api_error = str(exc)

    if not cleaned_topic:
        if cleaned_api_key:
            return {
                "ok": False,
                "api_ok": None,
                "otlp_ok": False,
                "endpoint": resolved_endpoint,
                "error": "topic_id is required when verifying a CLS API Key",
            }
        if api_ok:
            return {
                "ok": True,
                "api_ok": True,
                "otlp_ok": None,
                "endpoint": resolved_endpoint,
            }
        return {
            "ok": False,
            "api_ok": api_ok,
            "otlp_ok": None,
            "endpoint": resolved_endpoint,
            "error": api_error or "CLS API check failed",
        }

    # Probe OTLP /v1/traces ingestion with an empty valid ExportTraceServiceRequest protobuf.
    from opentelemetry.proto.collector.trace.v1.trace_service_pb2 import (  # noqa: PLC0415
        ExportTraceServiceRequest,
    )

    payload = ExportTraceServiceRequest().SerializeToString()
    req = urllib.request.Request(  # noqa: S310
        resolved_endpoint,
        data=payload,
        headers={
            **build_cls_otlp_headers(
                cleaned_topic,
                api_key=cleaned_api_key,
                secret_id=secret_id,
                secret_key=secret_key,
                token=token,
            ),
            "Content-Type": "application/x-protobuf",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:  # noqa: S310
            status = int(resp.status)
    except urllib.error.HTTPError as exc:
        detail = ""
        try:
            detail = exc.read().decode("utf-8", errors="replace").strip()[:200]
        except Exception:  # noqa: BLE001
            detail = ""
        if exc.code in {401, 403}:
            err = f"OTLP authentication/permission failed (HTTP {exc.code})"
        else:
            err = f"OTLP endpoint returned HTTP {exc.code}"
        if detail:
            err = f"{err}: {detail}"
        return {
            "ok": False,
            "api_ok": api_ok,
            "otlp_ok": False,
            "endpoint": resolved_endpoint,
            "error": err,
        }
    except urllib.error.URLError as exc:
        return {
            "ok": False,
            "api_ok": api_ok,
            "otlp_ok": False,
            "endpoint": resolved_endpoint,
            "error": f"OTLP endpoint unreachable: {exc.reason}",
        }

    if 200 <= status < 300:
        return {
            "ok": True,
            "api_ok": api_ok,
            "otlp_ok": True,
            "endpoint": resolved_endpoint,
        }
    return {
        "ok": False,
        "api_ok": api_ok,
        "otlp_ok": False,
        "endpoint": resolved_endpoint,
        "error": f"OTLP endpoint returned HTTP {status}",
    }


def _langfuse_attributes(*, params: Any, mask_content: bool, metadata: ClsMetadata) -> Any:
    """Add instance defaults without overwriting request-specific attributes."""
    from langfuse.types import MaskOtelSpansResult, OtelSpanPatch  # noqa: PLC0415

    patches = {}
    for identifier, span in params.spans.items():
        to_delete = tuple(
            key for key in span.attributes if mask_content and key in _LANGFUSE_CONTENT_ATTRS
        )
        additions = {k: v for k, v in metadata.items() if k not in span.attributes}
        if to_delete or additions:
            patches[identifier] = OtelSpanPatch(
                delete_attributes=to_delete, set_attributes=additions
            )
    return MaskOtelSpansResult(span_patches=patches)


def _agent_genai_attributes(*, params: Any, metadata: ClsMetadata) -> Any:
    """Translate Langfuse spans to OpenTelemetry GenAI monitoring attributes without payloads."""
    from langfuse.types import MaskOtelSpansResult, OtelSpanPatch  # noqa: PLC0415

    patches = {}
    for identifier, span in params.spans.items():
        original = span.attributes
        attributes: dict[str, Any] = {
            target: original[source]
            for source, target in _AGENT_GENAI_ATTR_MAP.items()
            if source in original
        }
        attributes.update(metadata)
        attributes["gen_ai.agent.type"] = "octop"
        attributes["gen_ai.turn.id"] = span.trace_id

        observation_type = original.get("langfuse.observation.type")
        if observation_type == "generation":
            attributes["gen_ai.span.kind"] = "chat"
            attributes["gen_ai.operation.name"] = "chat"
            usage_details = original.get("langfuse.observation.usage_details")
            if isinstance(usage_details, str):
                try:
                    usage = json.loads(usage_details)
                except ValueError:
                    usage = None
                if isinstance(usage, dict):
                    for key in ("input", "output", "total"):
                        value = usage.get(key)
                        if type(value) is int:
                            attributes[f"gen_ai.usage.{key}_tokens"] = value
        elif observation_type == "tool":
            attributes["gen_ai.span.kind"] = "tool"
            attributes["gen_ai.operation.name"] = "execute_tool"
            attributes["gen_ai.tool.name"] = span.name
            attributes["gen_ai.tool.call.id"] = span.span_id
            attributes["gen_ai.tool.type"] = "function"
        elif span.parent_span_id is None:
            attributes["gen_ai.span.kind"] = "entry"
            attributes["gen_ai.operation.name"] = "enter_application"
            source = original.get("langfuse.trace.metadata.source")
            if source:
                attributes["gen_ai.entry.type"] = source

        patches[identifier] = OtelSpanPatch(
            set_attributes=attributes,
            delete_attributes=tuple(original),
        )
    return MaskOtelSpansResult(span_patches=patches)


def register_cls_langfuse_client(
    *,
    region: str = "",
    topic_id: str,
    secret_id: str = "",
    secret_key: str = "",
    api_key: str = "",
    service_name: str = CLS_DEFAULT_APPLICATION_NAME,
    access_type: str = "Langfuse",
    use_internal_endpoint: bool = False,
    endpoint: str = "",
    mask_content: bool = False,
    metadata: ClsMetadata | None = None,
    token: str = "",
) -> Any:
    """Register a Langfuse SDK client exporting OTLP traces to Tencent Cloud CLS.

    Returns an ``octop_harness.observability.langfuse.LangfuseConfig`` whose ``public_key``
    matches the registered client so ``LangfuseTracer`` reuses the CLS ``OTLPSpanExporter``.
    """
    from opentelemetry.exporter.otlp.proto.http.trace_exporter import (  # noqa: PLC0415
        OTLPSpanExporter,
    )

    validated_access = validate_access_type(access_type)
    cleaned_topic = topic_id.strip()
    cleaned_service = service_name.strip() or CLS_DEFAULT_APPLICATION_NAME
    if not api_key.strip() and not (secret_id.strip() and secret_key.strip()):
        raise OctopError(
            ErrorCode.SLASH_BAD_ARGS,
            "Either api_key or secret_id/secret_key is required for CLS tracing",
        )

    cleaned_endpoint = endpoint.strip()
    if cleaned_endpoint:
        parsed_ep = parse_cls_endpoint(cleaned_endpoint)
        resolved_endpoint = parsed_ep.endpoint
        parsed_url = urllib.parse.urlparse(resolved_endpoint)
        host = f"{parsed_url.scheme}://{parsed_url.netloc}"
    else:
        validated_region = validate_cls_region(region)
        host = build_cls_host(validated_region, use_internal_endpoint=use_internal_endpoint)
        resolved_endpoint = f"{host}/v1/traces"
    headers = build_cls_otlp_headers(
        cleaned_topic,
        api_key=api_key,
        secret_id=secret_id,
        secret_key=secret_key,
        token=token,
    )

    exporter = OTLPSpanExporter(
        endpoint=resolved_endpoint,
        headers=headers,
        timeout=5,
    )
    return _register_cls_exporter(
        exporter,
        host=host,
        service_name=cleaned_service,
        access_type=validated_access,
        mask_content=mask_content,
        metadata=metadata or {},
    )


def _register_cls_exporter(
    exporter: Any,
    *,
    host: str,
    service_name: str,
    access_type: str,
    mask_content: bool,
    metadata: ClsMetadata,
) -> Any:
    from langfuse import Langfuse  # noqa: PLC0415
    from octop_harness.observability.langfuse import LangfuseConfig  # noqa: PLC0415
    from opentelemetry.sdk.resources import Resource  # noqa: PLC0415
    from opentelemetry.sdk.trace import TracerProvider  # noqa: PLC0415

    config = LangfuseConfig(
        enabled=True,
        public_key=f"pk-octop-cls-{uuid4().hex}",
        secret_key="sk-octop-cls-placeholder",
        host=host,
    )
    mask_fn: Any = None
    if access_type == "Agent":
        mask_fn = partial(
            _agent_genai_attributes,
            metadata={f"agent.custom.{k}": v for k, v in metadata.items()},
        )
    elif mask_content or metadata:
        mask_fn = partial(
            _langfuse_attributes,
            mask_content=mask_content,
            metadata={f"langfuse.trace.metadata.{k}": v for k, v in metadata.items()},
        )

    os.environ.setdefault("LANGFUSE_MEDIA_UPLOAD_ENABLED", "false")
    Langfuse(
        public_key=config.public_key,
        secret_key=config.secret_key,
        base_url=config.host,
        tracer_provider=TracerProvider(resource=Resource.create({"service.name": service_name})),
        span_exporter=exporter,
        mask_otel_spans=mask_fn,
    )
    return config


def _test_trace_payload(
    cfg: ClsObservabilitySettings, metadata: ClsMetadata, locale: str
) -> tuple[str, bytes]:
    """Run the actual Langfuse export hooks, without sending chat content or calling an LLM."""
    from langfuse import get_client  # noqa: PLC0415
    from opentelemetry.exporter.otlp.proto.common.trace_encoder import encode_spans  # noqa: PLC0415
    from opentelemetry.sdk.trace.export.in_memory_span_exporter import (
        InMemorySpanExporter,  # noqa: PLC0415
    )

    exporter = InMemorySpanExporter()
    url = urllib.parse.urlparse(cfg.endpoint)
    config = _register_cls_exporter(
        exporter,
        host=f"{url.scheme}://{url.netloc}",
        service_name=cfg.application_name,
        access_type=cfg.access_type,
        mask_content=True,
        metadata=metadata,
    )
    client = get_client(public_key=config.public_key)
    try:
        with client.start_as_current_observation(name="octop-cls-metadata-test") as span:
            trace_id = span.trace_id
        client.flush()
        spans = exporter.get_finished_spans()
        if len(spans) != 1:
            raise OctopError(ErrorCode.INTERNAL_ERROR, tr("cls_cli.no_test_span", locale))
        return trace_id, encode_spans(spans).SerializeToString()
    finally:
        client.shutdown()


def env_cls_enabled() -> bool:
    """Return True when deployment-level env vars opt in to Tencent Cloud CLS/AgentObs."""
    return os.environ.get("OCTOP_AGENTOBS_ENABLED", "").strip().lower() in {"1", "true", "yes"}


def _env_cls_credentials() -> tuple[str, str, str, str]:
    return (
        os.environ.get("CLS_API_KEY", "").strip(),
        os.environ.get("TENCENTCLOUD_SECRET_ID", "").strip(),
        os.environ.get("TENCENTCLOUD_SECRET_KEY", "").strip(),
        os.environ.get("TENCENTCLOUD_TOKEN", "").strip(),
    )


def env_cls_settings() -> ClsObservabilitySettings:
    """Read the deployment settings without registering a tracer or exposing credentials."""
    api_key, secret_id, secret_key, _ = _env_cls_credentials()
    auth_mode = "api_key" if api_key else "aksk"
    access_type = os.environ.get("CLS_ACCESS_TYPE", "Langfuse").strip() or "Langfuse"
    service_name = (
        os.environ.get("CLS_SERVICE_NAME", "").strip()
        or os.environ.get("SERVICE_NAME", "").strip()
        or CLS_DEFAULT_APPLICATION_NAME
    )
    use_internal = os.environ.get("CLS_USE_INTERNAL_ENDPOINT", "").strip().lower() in {
        "1",
        "true",
        "yes",
    }
    mask_content = os.environ.get("CLS_MASK_CONTENT", "").strip().lower() in {
        "1",
        "true",
        "yes",
    }
    region = os.environ.get("CLS_DEFAULT_REGION", "").strip().lower()
    raw_endpoint = os.environ.get("CLS_ENDPOINT", "").strip()
    custom_endpoint = ""
    if raw_endpoint:
        try:
            parsed_ep = parse_cls_endpoint(raw_endpoint)
        except OctopError:
            parsed_ep = None
        if parsed_ep is not None:
            if parsed_ep.is_custom:
                custom_endpoint = parsed_ep.endpoint
                if not region and parsed_ep.region:
                    region = parsed_ep.region
            else:
                region = region or parsed_ep.region
                use_internal = parsed_ep.use_internal_endpoint

    return ClsObservabilitySettings(
        enabled=env_cls_enabled(),
        region=region,
        topic_id=os.environ.get("CLS_TOPIC_ID", "").strip(),
        application_id="",
        application_name=service_name,
        access_type=access_type,
        use_internal_endpoint=use_internal,
        mask_content=mask_content,
        secret_id_masked=mask_secret_id(secret_id),
        secret_id_set=bool(secret_id),
        secret_key_set=bool(secret_key),
        auth_mode=auth_mode,
        api_key_masked=mask_api_key(api_key),
        api_key_set=bool(api_key),
        custom_endpoint=custom_endpoint,
    )


async def probe_env_cls_connection(cfg: ClsObservabilitySettings) -> dict[str, Any]:
    api_key, sid, skey, token = _env_cls_credentials()
    if api_key:
        return await asyncio.to_thread(
            verify_cls_connection,
            cfg.region,
            api_key=api_key,
            topic_id=cfg.topic_id,
            use_internal_endpoint=cfg.use_internal_endpoint,
            endpoint=cfg.custom_endpoint,
        )
    return await asyncio.to_thread(
        verify_cls_connection,
        cfg.region,
        sid,
        skey,
        topic_id=cfg.topic_id,
        use_internal_endpoint=cfg.use_internal_endpoint,
        endpoint=cfg.custom_endpoint,
        token=token,
    )


def env_cls_harness_config() -> Any | None:
    """Build a CLS ``LangfuseConfig`` from deployment environment variables, or ``None``."""
    if not env_cls_enabled():
        return None

    from octop_harness.observability.langfuse import LangfuseConfig  # noqa: PLC0415

    cfg = env_cls_settings()
    if not cfg.configured:
        logger.error(
            "Tencent Cloud CLS tracing disabled: set CLS_DEFAULT_REGION (or CLS_ENDPOINT), "
            "CLS_TOPIC_ID, and either CLS_API_KEY or TENCENTCLOUD_SECRET_ID/TENCENTCLOUD_SECRET_KEY"
        )
        return LangfuseConfig(enabled=False)

    api_key, secret_id, secret_key, token = _env_cls_credentials()
    return register_cls_langfuse_client(
        region=cfg.region,
        topic_id=cfg.topic_id,
        api_key=api_key,
        secret_id=secret_id,
        secret_key=secret_key,
        service_name=cfg.application_name,
        access_type=cfg.access_type,
        use_internal_endpoint=cfg.use_internal_endpoint,
        endpoint=cfg.custom_endpoint,
        mask_content=cfg.mask_content,
        token=token,
    )


class ClsObservabilitySettingsStore:
    """Read/write Tencent Cloud CLS observability settings in settings + secrets tables."""

    def __init__(self, *, settings_repo: SettingsRepo, secret_repo: SecretRepo) -> None:
        self._settings = settings_repo
        self._secrets = secret_repo

    def load(self) -> ClsObservabilitySettings:
        try:
            metadata = CLS_METADATA.validate_json(self._settings.get(_KEY_METADATA) or "{}")
        except ValidationError:
            logger.warning("Ignoring invalid saved CLS trace metadata")
            metadata = {}
        enabled = (self._settings.get(_KEY_ENABLED) or "").lower() in {"1", "true", "yes"}
        region = (self._settings.get(_KEY_REGION) or "").strip().lower()
        custom_endpoint = (self._settings.get(_KEY_ENDPOINT) or "").strip()
        topic_id = (self._settings.get(_KEY_TOPIC_ID) or "").strip()
        application_id = (self._settings.get(_KEY_APP_ID) or "").strip()
        application_name = (
            self._settings.get(_KEY_APP_NAME) or CLS_DEFAULT_APPLICATION_NAME
        ).strip() or CLS_DEFAULT_APPLICATION_NAME
        raw_access = (self._settings.get(_KEY_ACCESS_TYPE) or "Langfuse").strip()
        access_type = raw_access if raw_access in CLS_ACCESS_TYPES else "Langfuse"
        use_internal = (self._settings.get(_KEY_INTERNAL) or "").lower() in {"1", "true", "yes"}
        mask_content = (self._settings.get(_KEY_MASK_CONTENT) or "").lower() in {"1", "true", "yes"}
        secret_id_set = self._secrets.get(_SECRET_ID_KEY) is not None
        secret_key_set = self._secrets.get(_SECRET_KEY_KEY) is not None
        api_key_set = self._secrets.get(_API_KEY_KEY) is not None
        secret_id_masked = (
            (self._settings.get(_KEY_SECRET_ID_MASKED) or "").strip() if secret_id_set else ""
        )
        api_key_masked = (
            (self._settings.get(_KEY_API_KEY_MASKED) or "").strip() if api_key_set else ""
        )
        raw_auth_mode = (self._settings.get(_KEY_AUTH_MODE) or "").strip().lower()
        if raw_auth_mode in CLS_AUTH_MODES:
            auth_mode = raw_auth_mode
        elif api_key_set and not (secret_id_set and secret_key_set):
            auth_mode = "api_key"
        else:
            auth_mode = "aksk"
        return ClsObservabilitySettings(
            enabled=enabled,
            region=region,
            topic_id=topic_id,
            application_id=application_id,
            application_name=application_name,
            access_type=access_type,
            use_internal_endpoint=use_internal,
            mask_content=mask_content,
            secret_id_masked=secret_id_masked,
            secret_id_set=secret_id_set,
            secret_key_set=secret_key_set,
            auth_mode=auth_mode,
            api_key_masked=api_key_masked,
            api_key_set=api_key_set,
            custom_endpoint=custom_endpoint,
            metadata=metadata,
        )

    def _read_secret(self, name: str) -> str | None:
        raw = self._secrets.get(name)
        if raw is None:
            return None
        return open_secret_bytes(self._secrets, PURPOSE_SETTINGS, raw).decode("utf-8")

    def resolve_credentials(
        self,
        *,
        secret_id: str | None = None,
        secret_key: str | None = None,
    ) -> tuple[str, str]:
        sid = (secret_id or "").strip() or (self._read_secret(_SECRET_ID_KEY) or "").strip()
        skey = (secret_key or "").strip() or (self._read_secret(_SECRET_KEY_KEY) or "").strip()
        if not sid or not skey:
            raise OctopError(
                ErrorCode.SLASH_BAD_ARGS,
                "Tencent Cloud SecretId and SecretKey are required",
            )
        return sid, skey

    def resolve_api_key(self, *, api_key: str | None = None) -> str:
        key = (api_key or "").strip() or (self._read_secret(_API_KEY_KEY) or "").strip()
        if not key:
            raise OctopError(
                ErrorCode.SLASH_BAD_ARGS,
                "Tencent Cloud CLS API Key is required",
            )
        return key

    def resolve_auth_mode(
        self,
        *,
        auth_mode: str | None = None,
        api_key: str | None = None,
        secret_id: str | None = None,
        secret_key: str | None = None,
    ) -> str:
        if auth_mode is not None and auth_mode.strip():
            return validate_auth_mode(auth_mode)
        has_api_key = bool((api_key or "").strip())
        has_aksk = bool((secret_id or "").strip() or (secret_key or "").strip())
        if has_api_key and not has_aksk:
            return "api_key"
        if has_aksk and not has_api_key:
            return "aksk"
        return self.load().auth_mode

    def save(
        self,
        *,
        enabled: bool,
        region: str = "",
        topic_id: str = "",
        application_id: str = "",
        application_name: str = CLS_DEFAULT_APPLICATION_NAME,
        access_type: str = "Langfuse",
        use_internal_endpoint: bool = False,
        endpoint: str | None = None,
        mask_content: bool = False,
        metadata: ClsMetadata | None = None,
        auth_mode: str | None = None,
        api_key: str | None = None,
        secret_id: str | None = None,
        secret_key: str | None = None,
    ) -> ClsObservabilitySettings:
        cleaned_region = region.strip().lower()
        cleaned_topic = topic_id.strip()
        cleaned_app_id = application_id.strip()
        cleaned_app_name = application_name.strip() or CLS_DEFAULT_APPLICATION_NAME
        cleaned_access = validate_access_type(access_type or "Langfuse")
        cleaned_api_key = api_key.strip() if api_key else None
        cleaned_sid = secret_id.strip() if secret_id else None
        cleaned_skey = secret_key.strip() if secret_key else None
        resolved_auth_mode = self.resolve_auth_mode(
            auth_mode=auth_mode,
            api_key=cleaned_api_key,
            secret_id=cleaned_sid,
            secret_key=cleaned_skey,
        )

        resolved_internal = bool(use_internal_endpoint)
        resolved_custom_endpoint = ""
        if endpoint is not None:
            raw_ep = endpoint.strip()
            if raw_ep:
                parsed_ep = parse_cls_endpoint(raw_ep)
                if parsed_ep.is_custom:
                    resolved_custom_endpoint = parsed_ep.endpoint
                    if not cleaned_region and parsed_ep.region:
                        cleaned_region = parsed_ep.region
                else:
                    cleaned_region = cleaned_region or parsed_ep.region
                    resolved_internal = parsed_ep.use_internal_endpoint
        elif not cleaned_region:
            resolved_custom_endpoint = (self._settings.get(_KEY_ENDPOINT) or "").strip()

        if enabled:
            if resolved_custom_endpoint and resolved_auth_mode == "api_key":
                if cleaned_region:
                    validate_cls_region(cleaned_region)
            else:
                validate_cls_region(cleaned_region)
            if not cleaned_topic:
                raise OctopError(
                    ErrorCode.SLASH_BAD_ARGS,
                    "topic_id is required when Tencent Cloud CLS is enabled",
                )
            if resolved_auth_mode == "api_key":
                if not (cleaned_api_key or self._secrets.get(_API_KEY_KEY) is not None):
                    raise OctopError(
                        ErrorCode.SLASH_BAD_ARGS,
                        "api_key is required when Tencent Cloud CLS is enabled with API Key auth",
                    )
            else:
                if not (cleaned_sid or self._secrets.get(_SECRET_ID_KEY) is not None):
                    raise OctopError(
                        ErrorCode.SLASH_BAD_ARGS,
                        "secret_id is required when Tencent Cloud CLS is enabled",
                    )
                if not (cleaned_skey or self._secrets.get(_SECRET_KEY_KEY) is not None):
                    raise OctopError(
                        ErrorCode.SLASH_BAD_ARGS,
                        "secret_key is required when Tencent Cloud CLS is enabled",
                    )
        elif cleaned_region:
            validate_cls_region(cleaned_region)

        values = {
            _KEY_ENABLED: "true" if enabled else "false",
            _KEY_AUTH_MODE: resolved_auth_mode,
            _KEY_REGION: cleaned_region,
            _KEY_ENDPOINT: resolved_custom_endpoint,
            _KEY_TOPIC_ID: cleaned_topic,
            _KEY_APP_ID: cleaned_app_id,
            _KEY_APP_NAME: cleaned_app_name,
            _KEY_ACCESS_TYPE: cleaned_access,
            _KEY_INTERNAL: "true" if resolved_internal else "false",
            _KEY_MASK_CONTENT: "true" if mask_content else "false",
        }
        if metadata is not None:
            values[_KEY_METADATA] = json.dumps(metadata, ensure_ascii=False)
        elif cleaned_topic != (self._settings.get(_KEY_TOPIC_ID) or ""):
            values[_KEY_METADATA] = "{}"
        if enabled:
            values["observability_langfuse_enabled"] = "false"
        if cleaned_api_key:
            values[_KEY_API_KEY_MASKED] = mask_api_key(cleaned_api_key)
        if cleaned_sid:
            values[_KEY_SECRET_ID_MASKED] = mask_secret_id(cleaned_sid)
        sealed_secrets = {
            name: seal_secret_bytes(self._secrets, PURPOSE_SETTINGS, value.encode("utf-8"))
            for name, value in (
                (_API_KEY_KEY, cleaned_api_key),
                (_SECRET_ID_KEY, cleaned_sid),
                (_SECRET_KEY_KEY, cleaned_skey),
            )
            if value
        }
        self._settings.set_many(values, sealed_secrets=sealed_secrets)
        return self.load()

    async def list_applications(
        self,
        *,
        region: str | None = None,
        access_type: str | None = None,
        application_name: str | None = None,
        secret_id: str | None = None,
        secret_key: str | None = None,
    ) -> list[ClsAgentApplication]:
        stored = self.load()
        target_region = validate_cls_region(region or stored.region)
        sid, skey = self.resolve_credentials(secret_id=secret_id, secret_key=secret_key)
        return await asyncio.to_thread(
            list_agent_applications,
            target_region,
            sid,
            skey,
            access_type=access_type,
            application_name=application_name,
        )

    async def create_application(
        self,
        *,
        region: str | None = None,
        application_name: str | None = None,
        access_type: str = "Langfuse",
        logset_id: str | None = None,
        reuse_existing: bool = True,
        secret_id: str | None = None,
        secret_key: str | None = None,
    ) -> ClsAgentApplication:
        stored = self.load()
        target_region = validate_cls_region(region or stored.region)
        target_name = validate_application_name(application_name or stored.application_name)
        target_access = validate_access_type(access_type or stored.access_type)
        sid, skey = self.resolve_credentials(secret_id=secret_id, secret_key=secret_key)
        fn = ensure_agent_application if reuse_existing else create_agent_application
        return await asyncio.to_thread(
            fn,
            target_region,
            sid,
            skey,
            application_name=target_name,
            access_type=target_access,
            logset_id=logset_id,
        )

    async def create_api_key(
        self,
        *,
        region: str | None = None,
        application_id: str | None = None,
        api_key_name: str = "",
        secret_id: str | None = None,
        secret_key: str | None = None,
    ) -> ClsAgentApiKey:
        stored = self.load()
        target_region = validate_cls_region(region or stored.region)
        target_app_id = (application_id or stored.application_id).strip()
        if not target_app_id:
            raise OctopError(
                ErrorCode.SLASH_BAD_ARGS,
                "application_id is required to create a CLS API Key",
            )
        sid, skey = self.resolve_credentials(secret_id=secret_id, secret_key=secret_key)
        return await asyncio.to_thread(
            create_agent_api_key,
            target_region,
            sid,
            skey,
            application_id=target_app_id,
            api_key_name=api_key_name,
        )

    async def test_connection(
        self,
        *,
        region: str | None = None,
        topic_id: str | None = None,
        use_internal_endpoint: bool | None = None,
        endpoint: str | None = None,
        auth_mode: str | None = None,
        api_key: str | None = None,
        secret_id: str | None = None,
        secret_key: str | None = None,
    ) -> dict[str, Any]:
        stored = self.load()
        target_endpoint = endpoint.strip() if endpoint is not None else stored.custom_endpoint
        target_region = (region if region is not None else stored.region).strip().lower()
        target_topic = (topic_id if topic_id is not None else stored.topic_id).strip()
        internal = (
            stored.use_internal_endpoint
            if use_internal_endpoint is None
            else bool(use_internal_endpoint)
        )
        target_auth_mode = self.resolve_auth_mode(
            auth_mode=auth_mode,
            api_key=api_key,
            secret_id=secret_id,
            secret_key=secret_key,
        )
        if target_auth_mode == "api_key":
            if not target_endpoint:
                target_region = validate_cls_region(target_region)
            resolved_api_key = self.resolve_api_key(api_key=api_key)
            return await asyncio.to_thread(
                verify_cls_connection,
                target_region,
                api_key=resolved_api_key,
                topic_id=target_topic,
                use_internal_endpoint=internal,
                endpoint=target_endpoint,
            )
        target_region = validate_cls_region(target_region)
        sid, skey = self.resolve_credentials(secret_id=secret_id, secret_key=secret_key)
        return await asyncio.to_thread(
            verify_cls_connection,
            target_region,
            sid,
            skey,
            topic_id=target_topic,
            use_internal_endpoint=internal,
            endpoint=target_endpoint,
        )

    def send_test_trace(
        self, *, metadata: ClsMetadata | None = None, locale: str
    ) -> dict[str, Any]:
        """Send one span using the saved topic. Keep one-off metadata out of the settings."""
        import httpx  # noqa: PLC0415
        from google.protobuf.message import DecodeError  # noqa: PLC0415
        from opentelemetry.proto.collector.trace.v1.trace_service_pb2 import (  # noqa: PLC0415
            ExportTraceServiceResponse,
        )

        cfg = self.load()
        if not cfg.configured:
            raise OctopError(ErrorCode.SLASH_BAD_ARGS, tr("cls_cli.saved_incomplete", locale))
        if cfg.auth_mode == "api_key":
            headers = build_cls_otlp_headers(cfg.topic_id, api_key=self.resolve_api_key())
        else:
            sid, key = self.resolve_credentials()
            headers = build_cls_otlp_headers(cfg.topic_id, secret_id=sid, secret_key=key)
        trace_id, payload = _test_trace_payload(
            cfg, cfg.metadata if metadata is None else metadata, locale
        )
        headers["Content-Type"] = "application/x-protobuf"
        # Langfuse flush() does not report HTTP errors or OTLP partial rejection.
        try:
            response = httpx.post(cfg.endpoint, headers=headers, content=payload, timeout=10)
            response.raise_for_status()
            result = ExportTraceServiceResponse.FromString(response.content)
        except httpx.HTTPStatusError as exc:
            raise OctopError(
                ErrorCode.INTERNAL_ERROR, f"CLS HTTP {exc.response.status_code}"
            ) from exc
        except (httpx.RequestError, DecodeError) as exc:
            raise OctopError(ErrorCode.INTERNAL_ERROR, f"CLS OTLP: {type(exc).__name__}") from exc
        if result.partial_success.rejected_spans:
            raise OctopError(ErrorCode.INTERNAL_ERROR, tr("cls_cli.test_span_rejected", locale))
        return {"otlp_ok": True, "trace_id": trace_id, "access_type": cfg.access_type}

    def harness_config(self) -> Any | None:
        """Build and register a CLS ``LangfuseConfig`` for ``HarnessAgentManager``."""
        view = self.load()
        if not view.configured:
            return None
        if view.auth_mode == "api_key":
            api_key = self._read_secret(_API_KEY_KEY)
            if not api_key:
                return None
            return register_cls_langfuse_client(
                region=view.region,
                topic_id=view.topic_id,
                api_key=api_key,
                service_name=view.application_name,
                access_type=view.access_type,
                use_internal_endpoint=view.use_internal_endpoint,
                endpoint=view.custom_endpoint,
                mask_content=view.mask_content,
                metadata=view.metadata,
            )
        sid = self._read_secret(_SECRET_ID_KEY)
        skey = self._read_secret(_SECRET_KEY_KEY)
        if not sid or not skey:
            return None
        return register_cls_langfuse_client(
            region=view.region,
            topic_id=view.topic_id,
            secret_id=sid,
            secret_key=skey,
            service_name=view.application_name,
            access_type=view.access_type,
            use_internal_endpoint=view.use_internal_endpoint,
            endpoint=view.custom_endpoint,
            mask_content=view.mask_content,
            metadata=view.metadata,
        )
