"""Tencent Cloud CVM inventory, monitoring and lifecycle for the Workbench."""

from __future__ import annotations

import asyncio
import time
from typing import Any, Literal, cast

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field

from octop.api.deps import current_user, get_server, require_permission
from octop.infra.auth.tencent_cloud.service import TencentCloudAuthService
from octop.infra.cloud.sts_cam import DEFAULT_ROLE_DURATION_S
from octop.infra.cloud.tencent import (
    CloudCredentialStore,
    CloudError,
    instance_action,
    list_instances,
    list_regions,
    open_cloud_credential_store,
    query_cluster_trend,
    query_latest_metrics,
    query_metrics,
    require_credential,
)
from octop.infra.errors import ErrorCode, OctopError

# Same gate as the workbench cloud tab. Admin bypasses inside ``user_has_permission``.
router = APIRouter(dependencies=[Depends(require_permission("cloud"))])


class CallbackBody(BaseModel):
    code: str = Field(min_length=1)
    state: str | None = None


class CamBindBody(BaseModel):
    mode: Literal["cam_aksk", "cam_sts", "cam_role"] = "cam_aksk"
    secret_id: str = Field(min_length=1, max_length=256)
    secret_key: str = Field(min_length=1, max_length=256)
    token: str = Field(default="", max_length=8192)
    expires_at: float = 0.0
    role_arn: str = Field(default="", max_length=256)
    external_id: str = Field(default="", max_length=256)
    role_session_name: str = Field(default="", max_length=64)
    duration_seconds: int = Field(default=DEFAULT_ROLE_DURATION_S, ge=900, le=43200)
    mirror_tccli: bool = False


class ActionBody(BaseModel):
    region: str = Field(min_length=1)
    instance_id: str = Field(min_length=1)
    action: str = Field(pattern="^(start|stop|reboot)$")


class BatchMetricsBody(BaseModel):
    instances: list[dict[str, str]] = Field(default_factory=list)


class ClusterTrendBody(BaseModel):
    instances: list[dict[str, str]] = Field(default_factory=list)
    minutes: int = Field(default=60, ge=5, le=10080)
    period: int = Field(default=60, ge=60, le=86400)
    max_instances: int = Field(default=12, ge=1, le=40)


def _store(server: Any) -> CloudCredentialStore:
    return open_cloud_credential_store(
        server.paths.root,
        server.config,
        server.services.secret_repo,
    )


def _uid(user: Any) -> int:
    return int(user.id)


def _auth_service(server: Any) -> TencentCloudAuthService:
    return cast(TencentCloudAuthService, server.tencent_cloud_auth_service)


@router.get("/status")
async def status(
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    return await _auth_service(server).get_user_status(_uid(user), auto_refresh=True)


@router.post("/authorize")
async def authorize(
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    return _auth_service(server).start_oauth_bind(_uid(user))


@router.post("/callback")
async def callback(
    body: CallbackBody,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    try:
        return await _auth_service(server).complete_oauth_bind(
            _uid(user),
            code=body.code,
            state=body.state,
            verify_identity=True,
            link_login=True,
        )
    except OctopError as exc:
        if exc.code is ErrorCode.TENCENT_CLOUD_BAD_REQUEST:
            status_code = 409 if "失效" in exc.message else 422
            raise HTTPException(status_code=status_code, detail=exc.message) from exc
        if exc.code is ErrorCode.TENCENT_CLOUD_AUTH_FAILED:
            raise HTTPException(status_code=502, detail=exc.message) from exc
        raise


@router.post("/cam")
async def bind_cam(
    body: CamBindBody,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Bind Tencent Cloud CAM credentials (AK/SK, STS, or AssumeRole) from the Workbench."""
    return await _auth_service(server).bind_cam(
        _uid(user),
        mode=body.mode,
        secret_id=body.secret_id,
        secret_key=body.secret_key,
        token=body.token,
        expires_at=body.expires_at,
        role_arn=body.role_arn,
        external_id=body.external_id,
        role_session_name=body.role_session_name,
        duration_seconds=body.duration_seconds,
        mirror_tccli=body.mirror_tccli,
        link_login=True,
    )


@router.post("/refresh")
async def refresh(
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    return await _auth_service(server).refresh_user_credential(_uid(user))


@router.delete("")
async def logout(
    unlink_login: bool = Query(default=False),
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    return await _auth_service(server).unbind_user_cloud(_uid(user), unlink_login=unlink_login)


@router.get("/regions")
async def regions(
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    store = _store(server)
    try:
        credential = await asyncio.to_thread(require_credential, store, _uid(user))
        items = await asyncio.to_thread(list_regions, credential)
    except CloudError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001 - SDK errors vary
        raise HTTPException(status_code=502, detail=f"地域查询失败: {exc}") from exc
    return {"regions": items}


@router.get("/instances")
async def instances(
    region: list[str] | None = Query(default=None),
    # nocache=1 供手动「刷新」按钮跳过 30s 短缓存
    nocache: bool = Query(default=False),
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    store = _store(server)
    try:
        credential = await asyncio.to_thread(require_credential, store, _uid(user))
        if region:
            targets = list(region)
        else:
            found = await asyncio.to_thread(list_regions, credential, nocache=nocache)
            targets = [item["id"] for item in found]
        payload = await asyncio.to_thread(list_instances, credential, targets, nocache=nocache)
    except CloudError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001 - SDK errors vary
        raise HTTPException(status_code=502, detail=f"实例查询失败: {exc}") from exc
    return {
        "instances": payload["instances"],
        "regions": targets,
        "fetched_at": payload["fetched_at"],
        "cached": payload["cached"],
    }


@router.get("/metrics")
async def metrics(
    region: str = Query(min_length=1),
    instance_id: str = Query(min_length=1),
    minutes: int = Query(default=60, ge=5, le=10080),
    period: int = Query(default=60, ge=60, le=86400),
    # nocache=1 供「刷新 / 自动轮询」跳过 15s 短缓存
    nocache: bool = Query(default=False),
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    store = _store(server)
    try:
        credential = await asyncio.to_thread(require_credential, store, _uid(user))
        return await asyncio.to_thread(
            query_metrics,
            credential,
            region=region,
            instance_id=instance_id,
            minutes=minutes,
            period=period,
            nocache=nocache,
        )
    except CloudError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001 - SDK errors vary
        raise HTTPException(status_code=502, detail=f"监控查询失败: {exc}") from exc


@router.post("/metrics/batch")
async def metrics_batch(
    body: BatchMetricsBody,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    targets: list[dict[str, str]] = []
    for item in body.instances[:1000]:
        region = (item.get("region") or "").strip()
        instance_id = (item.get("instance_id") or "").strip()
        if region and instance_id:
            targets.append({"region": region, "instance_id": instance_id})
    if not targets:
        return {"sampled_at": int(time.time()), "items": {}}
    store = _store(server)
    try:
        credential = await asyncio.to_thread(require_credential, store, _uid(user))
        return await asyncio.to_thread(query_latest_metrics, credential, targets=targets)
    except CloudError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001 - SDK errors vary
        raise HTTPException(status_code=502, detail=f"批量监控查询失败: {exc}") from exc


@router.post("/metrics/cluster-trend")
async def metrics_cluster_trend(
    body: ClusterTrendBody,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    targets: list[dict[str, str]] = []
    for item in body.instances[:1000]:
        region = (item.get("region") or "").strip()
        instance_id = (item.get("instance_id") or "").strip()
        if region and instance_id:
            targets.append({"region": region, "instance_id": instance_id})
    if not targets:
        return {"sampled_at": int(time.time()), "sampled": 0, "total": 0, "points": []}
    store = _store(server)
    try:
        credential = await asyncio.to_thread(require_credential, store, _uid(user))
        return await asyncio.to_thread(
            query_cluster_trend,
            credential,
            targets=targets,
            minutes=body.minutes,
            period=body.period,
            max_instances=body.max_instances,
        )
    except CloudError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001 - SDK errors vary
        raise HTTPException(status_code=502, detail=f"集群趋势查询失败: {exc}") from exc


@router.post("/action")
async def action(
    body: ActionBody,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    store = _store(server)
    try:
        credential = await asyncio.to_thread(require_credential, store, _uid(user))
        return await asyncio.to_thread(
            instance_action,
            credential,
            region=body.region,
            instance_id=body.instance_id,
            action=body.action,
        )
    except CloudError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001 - SDK errors vary
        raise HTTPException(status_code=502, detail=f"操作失败: {exc}") from exc


@router.post("/import-from-tccli")
async def import_from_tccli(
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Import this user's tccli OAuth or SecretId profile (``octop-<uid>``)."""
    try:
        return await _auth_service(server).import_from_tccli(_uid(user), verify_identity=False)
    except OctopError as exc:
        if exc.code is ErrorCode.NOT_FOUND:
            raise HTTPException(status_code=404, detail=exc.message) from exc
        if exc.code is ErrorCode.TENCENT_CLOUD_BAD_REQUEST:
            raise HTTPException(status_code=422, detail=exc.message) from exc
        if exc.code is ErrorCode.TENCENT_CLOUD_AUTH_FAILED:
            raise HTTPException(status_code=409, detail=exc.message) from exc
        raise
