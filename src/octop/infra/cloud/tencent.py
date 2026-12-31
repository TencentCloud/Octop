"""Tencent Cloud CVM access for the Workbench cloud tab.

Uses the same browser OAuth flow as ``tccli`` (the one the Cluster Doctor
expert relies on) so operators never paste long-term AK/SK pairs. SQLite
keeps the login in encrypted files under ``~/.octop/secrets/cloud/``.
PostgreSQL stores it in the shared ``secrets`` table so any instance can
serve the user, and imports those files once on first use. Tokens refresh
automatically while the refresh token is still valid.
"""

from __future__ import annotations

import logging
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from tencentcloud.common.exception.tencent_cloud_sdk_exception import TencentCloudSDKException
from tencentcloud.common.profile.client_profile import ClientProfile
from tencentcloud.common.profile.http_profile import HttpProfile
from tencentcloud.cvm.v20170312 import cvm_client
from tencentcloud.cvm.v20170312 import models as cvm_models
from tencentcloud.monitor.v20180724 import models as monitor_models
from tencentcloud.monitor.v20180724 import monitor_client

from octop.infra.cloud.auth import (
    ACCESS_REFRESH_SAFE_S as ACCESS_REFRESH_SAFE_S,
)
from octop.infra.cloud.auth import (
    CRED_REFRESH_SAFE_S as CRED_REFRESH_SAFE_S,
)
from octop.infra.cloud.auth import (
    STATE_TTL_S as STATE_TTL_S,
)
from octop.infra.cloud.auth import (
    AuthMode as AuthMode,
)
from octop.infra.cloud.auth import (
    CloudCredential as CloudCredential,
)
from octop.infra.cloud.auth import (
    CloudCredentialStore as CloudCredentialStore,
)
from octop.infra.cloud.auth import (
    _write_private as _write_private,
)
from octop.infra.cloud.auth import (
    build_authorization as build_authorization,
)
from octop.infra.cloud.auth import (
    credential_from_cam as credential_from_cam,
)
from octop.infra.cloud.auth import (
    credential_from_tccli as credential_from_tccli,
)
from octop.infra.cloud.auth import (
    credential_from_ticket as credential_from_ticket,
)
from octop.infra.cloud.auth import (
    credential_of as _credential_of,
)
from octop.infra.cloud.auth import (
    decode_ticket as decode_ticket,
)
from octop.infra.cloud.auth import (
    fetch_sts as fetch_sts,
)
from octop.infra.cloud.auth import (
    mirror_to_tccli as mirror_to_tccli,
)
from octop.infra.cloud.auth import (
    open_cloud_credential_store as open_cloud_credential_store,
)
from octop.infra.cloud.auth import (
    refresh_access_token as refresh_access_token,
)
from octop.infra.cloud.auth import (
    refresh_credential as refresh_credential,
)
from octop.infra.cloud.auth import (
    remove_tccli_mirror as remove_tccli_mirror,
)
from octop.infra.cloud.auth import (
    require_credential as require_credential,
)
from octop.infra.cloud.auth import (
    status_payload_for as status_payload_for,
)
from octop.infra.cloud.auth import (
    tccli_credential_path_for_user as tccli_credential_path_for_user,
)
from octop.infra.cloud.auth import (
    tccli_profile_for_user as tccli_profile_for_user,
)
from octop.infra.cloud.auth import (
    tccli_profile_owner as tccli_profile_owner,
)
from octop.infra.cloud.sts_cam import (
    CallerIdentity as CallerIdentity,
)
from octop.infra.cloud.sts_cam import (
    CloudError as CloudError,
)
from octop.infra.cloud.sts_cam import (
    assume_role as assume_role,
)
from octop.infra.cloud.sts_cam import (
    build_presigned_caller_identity_proof as build_presigned_caller_identity_proof,
)
from octop.infra.cloud.sts_cam import (
    diagnose_cam_error as diagnose_cam_error,
)
from octop.infra.cloud.sts_cam import (
    mask_secret_id as mask_secret_id,
)
from octop.infra.cloud.sts_cam import (
    verify_caller_identity as verify_caller_identity,
)

# Keep Path imported at module scope so tests monkeypatching
# ``octop.infra.cloud.tencent.Path.home`` continue to take effect.
_PATH_CLASS = Path

logger = logging.getLogger(__name__)
_LOGGER = logging.getLogger(__name__)

_CST = timezone(timedelta(hours=8))

_METRICS = {
    "cpu": "CpuUsage",
    "mem": "MemUsage",
    # Tencent names the load average "CpuLoadavg" (1 min); "CpuLoad" does not exist.
    "load": "CpuLoadavg",
    # Requires the cloud monitor agent; empty series when absent.
    "disk_usage": "CvmDiskUsage",
    "net_in": "LanIntraffic",
    "net_out": "LanOuttraffic",
}


def _profile(timeout_seconds: int = 20) -> ClientProfile:
    http = HttpProfile()
    http.reqTimeout = timeout_seconds
    return ClientProfile(httpProfile=http)


REGION_CACHE_TTL_S = 300.0
INSTANCE_CACHE_TTL_S = 30.0
_REGION_CACHE: dict[str, tuple[float, list[dict[str, str]]]] = {}
_INSTANCE_CACHE: dict[tuple[Any, ...], tuple[float, list[dict[str, Any]]]] = {}
_CATALOG_LOCK = threading.Lock()

# 默认"全部地域"时一次性打 20+ 个地域的 DescribeInstances，串行要 4~6s。
# 并发后 ~0.6s，再加 30s 短缓存，用户反复进出工作台基本是瞬开。
REGION_CONCURRENCY = 16


def list_regions(credential: CloudCredential, *, nocache: bool = False) -> list[dict[str, str]]:
    key = credential.secret_id
    if not nocache:
        with _CATALOG_LOCK:
            hit = _REGION_CACHE.get(key)
            if hit and time.time() - hit[0] <= REGION_CACHE_TTL_S:
                return hit[1]
    client = cvm_client.CvmClient(_credential_of(credential), "ap-guangzhou", _profile())
    response = client.DescribeRegions(cvm_models.DescribeRegionsRequest())
    regions = [
        {"id": str(item.Region), "name": str(item.RegionName or item.Region)}
        for item in (response.RegionSet or [])
        if item.Region and str(item.RegionState or "") != "UNAVAILABLE"
    ]
    with _CATALOG_LOCK:
        _REGION_CACHE[key] = (time.time(), regions)
    return regions


def _list_region_instances(
    credential: CloudCredential,
    region: str,
    *,
    attempts: int = 2,
) -> list[dict[str, Any]]:
    """One region's instances. 单地域失败只丢这一个地域，不拖垮整页。

    并发 16 个地域时偶发 RequestLimitExceeded / 单请求超时，重试一次基本都能过。
    """
    for attempt in range(attempts):
        try:
            return _list_region_instances_once(credential, region)
        except TencentCloudSDKException as exc:
            if attempt + 1 >= attempts:
                _LOGGER.warning("DescribeInstances failed in %s: %s", region, exc)
                return []
            time.sleep(0.25)
        except Exception as exc:  # noqa: BLE001 - 网络抖动同样降级
            _LOGGER.warning("DescribeInstances crashed in %s: %s", region, exc)
            return []
    return []


def _list_region_instances_once(credential: CloudCredential, region: str) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    client = cvm_client.CvmClient(_credential_of(credential), region, _profile())
    offset = 0
    while True:
        request = cvm_models.DescribeInstancesRequest()
        request.Offset = offset
        request.Limit = 100
        response = client.DescribeInstances(request)
        batch = list(response.InstanceSet or [])
        for item in batch:
            if not item.InstanceId:
                continue
            public_ips = [str(ip) for ip in (item.PublicIpAddresses or [])]
            private_ips = [str(ip) for ip in (item.PrivateIpAddresses or [])]
            out.append(
                {
                    "instance_id": str(item.InstanceId),
                    "name": str(item.InstanceName or item.InstanceId),
                    "region": region,
                    "zone": str(item.Placement.Zone if item.Placement else ""),
                    "state": str(item.InstanceState or ""),
                    "os_name": str(item.OsName or ""),
                    "private_ips": private_ips,
                    "public_ips": public_ips,
                    "created_at": str(item.CreatedTime or ""),
                    "cpu": int(item.CPU or 0),
                    "memory_gb": int(item.Memory or 0),
                }
            )
        offset += len(batch)
        if not batch or offset >= int(response.TotalCount or 0):
            break
    return out


def list_instances(
    credential: CloudCredential,
    regions: list[str],
    *,
    nocache: bool = False,
) -> dict[str, Any]:
    """All instances across regions, fetched concurrently and cached for 30s."""
    if not regions:
        return {"instances": [], "fetched_at": int(time.time()), "cached": False}

    key = (credential.secret_id, tuple(sorted(regions)))
    if not nocache:
        with _CATALOG_LOCK:
            hit = _INSTANCE_CACHE.get(key)
            if hit and time.time() - hit[0] <= INSTANCE_CACHE_TTL_S:
                return {"instances": hit[1], "fetched_at": int(hit[0]), "cached": True}

    workers = max(1, min(REGION_CONCURRENCY, len(regions)))
    with ThreadPoolExecutor(max_workers=workers) as pool:
        chunks = list(pool.map(lambda region: _list_region_instances(credential, region), regions))
    instances = [item for chunk in chunks for item in chunk]

    with _CATALOG_LOCK:
        _INSTANCE_CACHE[key] = (time.time(), instances)
        if len(_INSTANCE_CACHE) > 64:
            oldest = min(_INSTANCE_CACHE, key=lambda item: _INSTANCE_CACHE[item][0])
            _INSTANCE_CACHE.pop(oldest, None)
    return {"instances": instances, "fetched_at": int(time.time()), "cached": False}


# CloudMonitor 在 1 分钟粒度下通常延迟 1~2 分钟才可查到点。窗口末端不补偿的话，
# "最新值"永远是两分钟前的，且末点常常查不到（看起来像数据卡住）。
METRIC_LAG_S = 120
# 快速来回切节点时命中短缓存，秒开；超过该 TTL 视为过期，下一次点击/刷新会重新拉。
METRIC_CACHE_TTL_S = 15.0
METRIC_CACHE_MAX = 256
_METRIC_CACHE: dict[tuple[Any, ...], tuple[float, dict[str, Any]]] = {}
_METRIC_CACHE_LOCK = threading.Lock()


def _cache_get(key: tuple[Any, ...]) -> dict[str, Any] | None:
    now = time.time()
    with _METRIC_CACHE_LOCK:
        hit = _METRIC_CACHE.get(key)
        if hit is None:
            return None
        stamp, payload = hit
        if now - stamp > METRIC_CACHE_TTL_S:
            _METRIC_CACHE.pop(key, None)
            return None
    return {**payload, "cached": True}


def _cache_put(key: tuple[Any, ...], payload: dict[str, Any]) -> None:
    with _METRIC_CACHE_LOCK:
        if len(_METRIC_CACHE) >= METRIC_CACHE_MAX:
            oldest = min(_METRIC_CACHE, key=lambda item: _METRIC_CACHE[item][0])
            _METRIC_CACHE.pop(oldest, None)
        _METRIC_CACHE[key] = (time.time(), payload)


def _monitor_pairs(timestamps: list[Any], values: list[Any]) -> list[tuple[int, float]]:
    """Pair Cloud Monitor stamps with values, dropping nulls.

    The last minutes of a series are often null while the point is still
    settling. One null used to raise and blank the whole chart.
    """
    pairs: list[tuple[int, float]] = []
    for stamp, value in zip(timestamps or [], values or [], strict=False):
        if stamp is None or value is None:
            continue
        try:
            pairs.append((int(float(stamp)), float(value)))
        except (TypeError, ValueError):
            continue
    return pairs


def _time_window(minutes: int, lag_seconds: int = 0) -> tuple[str, str]:
    end = datetime.now(_CST) - timedelta(seconds=lag_seconds)
    start = end - timedelta(minutes=minutes)
    return (
        start.strftime("%Y-%m-%dT%H:%M:%S+08:00"),
        end.strftime("%Y-%m-%dT%H:%M:%S+08:00"),
    )


def _fetch_metric_series(
    credential: CloudCredential,
    *,
    region: str,
    instance_id: str,
    start: str,
    end: str,
    period: int,
    key: str,
    metric: str,
) -> tuple[str, list[dict[str, float]]]:
    client = monitor_client.MonitorClient(_credential_of(credential), region, _profile())
    request = monitor_models.GetMonitorDataRequest()
    request.Namespace = "QCE/CVM"
    request.MetricName = metric
    request.Period = period
    request.StartTime = start
    request.EndTime = end
    request.Instances = [{"Dimensions": [{"Name": "InstanceId", "Value": instance_id}]}]
    try:
        response = client.GetMonitorData(request)
    except TencentCloudSDKException as exc:
        # A wrong metric name used to fail silently and render as "no data".
        _LOGGER.warning("cloud metric %s (%s) failed: %s", key, metric, exc)
        return key, []
    except Exception as exc:  # noqa: BLE001 - 网络异常不该拖垮整页
        _LOGGER.warning("cloud metric %s (%s) crashed: %s", key, metric, exc)
        return key, []
    points = list(response.DataPoints or [])
    if not points:
        return key, []
    first = points[0]
    return key, [
        {"t": stamp, "v": value}
        for stamp, value in _monitor_pairs(first.Timestamps or [], first.Values or [])
    ]


def query_metrics(
    credential: CloudCredential,
    *,
    region: str,
    instance_id: str,
    minutes: int = 60,
    period: int = 60,
    nocache: bool = False,
) -> dict[str, Any]:
    """Return CloudMonitor series for one instance (CPU / memory / disk / net).

    6 个指标走线程池并发请求（原来串行 6 个 RTT），并带 15s 短缓存：
    前端先用缓存出图再后台刷新，来回切节点不会反复打云监控。
    """
    cache_key = (credential.secret_id, region, instance_id, minutes, period)
    if not nocache:
        hit = _cache_get(cache_key)
        if hit is not None:
            return hit

    start, end = _time_window(minutes, METRIC_LAG_S)
    series: dict[str, Any] = {}
    with ThreadPoolExecutor(max_workers=len(_METRICS)) as pool:
        for key, points in pool.map(
            lambda item: _fetch_metric_series(
                credential,
                region=region,
                instance_id=instance_id,
                start=start,
                end=end,
                period=period,
                key=item[0],
                metric=item[1],
            ),
            list(_METRICS.items()),
        ):
            series[key] = points

    payload = {
        "instance_id": instance_id,
        "region": region,
        "series": series,
        "fetched_at": int(time.time()),
        "cached": False,
    }
    _cache_put(cache_key, payload)
    return payload


# GetMonitorData 一次最多 50 个实例（文档 product/248/31014）。超出会整批失败。
BATCH_INSTANCE_LIMIT = 50
# 指标 × 地域 的组合并发上限（云监控按地域限频，单个地域内仍是一条请求一批）
BATCH_CONCURRENCY = 8


def _get_monitor_series(
    credential: CloudCredential,
    *,
    region: str,
    instance_ids: list[str],
    metric: str,
    start: str,
    end: str,
    period: int,
    client: Any | None = None,
    depth: int = 0,
) -> dict[str, list[tuple[int, float]]]:
    """批量取一个指标的序列。

    ``GetMonitorData`` 只要批里有一台实例非法（已销毁 / 无权限），整批都会
    报 ``InvalidParameterValue``，导致另外几百台一起变成"无采样"。这里按二分
    递归降级，最终只丢掉真正出问题的那几台。
    """
    if not instance_ids:
        return {}
    if client is None:
        client = monitor_client.MonitorClient(_credential_of(credential), region, _profile())
    request = monitor_models.GetMonitorDataRequest()
    request.Namespace = "QCE/CVM"
    request.MetricName = metric
    request.Period = period
    request.StartTime = start
    request.EndTime = end
    request.Instances = [
        {"Dimensions": [{"Name": "InstanceId", "Value": instance_id}]}
        for instance_id in instance_ids
    ]
    try:
        response = client.GetMonitorData(request)
    except TencentCloudSDKException as exc:
        if len(instance_ids) == 1 or depth >= 6:
            _LOGGER.debug("monitor %s %s skipped: %s", metric, instance_ids[0], exc)
            return {}
        _LOGGER.info(
            "monitor %s batch of %d failed (%s), downgrading to per-instance",
            metric,
            len(instance_ids),
            exc,
        )
        middle = len(instance_ids) // 2
        merged = _get_monitor_series(
            credential,
            region=region,
            instance_ids=instance_ids[:middle],
            metric=metric,
            start=start,
            end=end,
            period=period,
            client=client,
            depth=depth + 1,
        )
        merged.update(
            _get_monitor_series(
                credential,
                region=region,
                instance_ids=instance_ids[middle:],
                metric=metric,
                start=start,
                end=end,
                period=period,
                client=client,
                depth=depth + 1,
            )
        )
        return merged

    out: dict[str, list[tuple[int, float]]] = {}
    for points in response.DataPoints or []:
        instance_id = ""
        for dimension in points.Dimensions or []:
            if dimension.Name == "InstanceId":
                instance_id = dimension.Value or ""
                break
        if not instance_id:
            continue
        pairs = _monitor_pairs(points.Timestamps or [], points.Values or [])
        if pairs:
            out[instance_id] = pairs
    return out


def query_latest_metrics(
    credential: CloudCredential,
    *,
    targets: list[dict[str, str]],
    period: int = 60,
) -> dict[str, Any]:
    """Latest value per instance for every metric, batched across instances.

    ``GetMonitorData`` accepts many instance dimensions per call, so a 500 node
    fleet costs a handful of requests instead of one per instance.
    """
    sampled_at = int(time.time())
    if not targets:
        return {"sampled_at": sampled_at, "items": {}}

    # 只需要最新值：60s 粒度下取 6 分钟窗口即可覆盖 CloudMonitor 的 1~2 分钟延迟，
    # 窗口再大只会让每次批量响应多传几倍数据点。
    start, end = _time_window(6)
    items: dict[str, dict[str, float]] = {}

    by_region: dict[str, list[str]] = {}
    for target in targets:
        region = target.get("region") or ""
        instance_id = target.get("instance_id") or ""
        if not region or not instance_id:
            continue
        by_region.setdefault(region, []).append(instance_id)

    tasks: list[tuple[str, str, list[str]]] = []
    for key, _metric in _METRICS.items():
        for region, instance_ids in by_region.items():
            for offset in range(0, len(instance_ids), BATCH_INSTANCE_LIMIT):
                tasks.append((key, region, instance_ids[offset : offset + BATCH_INSTANCE_LIMIT]))

    def fetch(task: tuple[str, str, list[str]]) -> tuple[str, dict[str, list[tuple[int, float]]]]:
        key, region, chunk = task
        series = _get_monitor_series(
            credential,
            region=region,
            instance_ids=chunk,
            metric=_METRICS[key],
            start=start,
            end=end,
            period=period,
        )
        return key, series

    # 指标 × 地域 本来是一串串行请求（跨 40 个地域能跑到十几秒），并发后压到 1~2s
    with ThreadPoolExecutor(max_workers=min(BATCH_CONCURRENCY, len(tasks) or 1)) as pool:
        for key, series in pool.map(fetch, tasks):
            for instance_id, pairs in series.items():
                items.setdefault(instance_id, {})[key] = pairs[-1][1]
    return {"sampled_at": sampled_at, "items": items}


CLUSTER_TREND_LIMIT = 12
TREND_KEYS = ("cpu", "mem", "net_in", "net_out")
# 首轮抽样全都没数据时（列表头部常常是刚创建/已销毁的实例），换下一批继续试。
TREND_ROUNDS = 5
TREND_CANDIDATE_LIMIT = 60


def _ordered_targets(targets: list[dict[str, str]]) -> list[dict[str, str]]:
    """Round-robin across regions so one big region cannot dominate the sample."""
    by_region: dict[str, list[dict[str, str]]] = {}
    for target in targets:
        region = (target.get("region") or "").strip()
        instance_id = (target.get("instance_id") or "").strip()
        if region and instance_id:
            by_region.setdefault(region, []).append({"region": region, "instance_id": instance_id})

    ordered: list[dict[str, str]] = []
    depth = 0
    while True:
        added = False
        for bucket in by_region.values():
            if depth < len(bucket):
                ordered.append(bucket[depth])
                added = True
        if not added:
            break
        depth += 1
    return ordered


def _sample_targets(targets: list[dict[str, str]], limit: int) -> list[dict[str, str]]:
    return _ordered_targets(targets)[:limit]


def query_cluster_trend(
    credential: CloudCredential,
    *,
    targets: list[dict[str, str]],
    minutes: int = 60,
    period: int = 60,
    max_instances: int = CLUSTER_TREND_LIMIT,
) -> dict[str, Any]:
    """Average CPU / memory / network over time across a sampled subset.

    ``GetMonitorData`` caps a response at roughly 1440 points and the fleet is
    large, so the trend samples a round-robin subset of instances and averages
    them per timestamp. The payload reports how many instances actually
    contributed points so the UI can label the curve honestly.
    """
    sampled_at = int(time.time())
    candidates = _ordered_targets(targets)[:TREND_CANDIDATE_LIMIT]
    if not candidates:
        return {
            "sampled_at": sampled_at,
            "sampled": 0,
            "total": 0,
            "period": period,
            "points": [],
        }

    start, end = _time_window(minutes, METRIC_LAG_S)
    step = max(1, max_instances)
    buckets: dict[int, dict[str, list[float]]] = {}
    contributing: set[str] = set()
    tried = 0
    # 只拿到两三个点画不出趋势（常见于刚创建的实例），按时间窗覆盖度判定够不够
    expected = max(1, minutes * 60 // max(1, period))
    min_buckets = max(4, expected // 6)

    for round_index in range(TREND_ROUNDS):
        chunk = candidates[round_index * step : (round_index + 1) * step]
        if not chunk:
            break
        tried += len(chunk)

        by_region: dict[str, list[str]] = {}
        for target in chunk:
            by_region.setdefault(target["region"], []).append(target["instance_id"])

        tasks = [
            (key, region, instance_ids)
            for key in TREND_KEYS
            for region, instance_ids in by_region.items()
        ]

        def fetch(
            task: tuple[str, str, list[str]],
        ) -> tuple[str, dict[str, list[tuple[int, float]]]]:
            key, region, instance_ids = task
            series = _get_monitor_series(
                credential,
                region=region,
                instance_ids=instance_ids,
                metric=_METRICS[key],
                start=start,
                end=end,
                period=period,
            )
            return key, series

        with ThreadPoolExecutor(max_workers=min(BATCH_CONCURRENCY, len(tasks) or 1)) as pool:
            for key, series in pool.map(fetch, tasks):
                for instance_id, pairs in series.items():
                    contributing.add(instance_id)
                    for stamp, value in pairs:
                        bucket = stamp - stamp % max(1, period)
                        buckets.setdefault(bucket, {}).setdefault(key, []).append(value)

        # 覆盖度够了才停；只捞到零星几个点就继续换下一批，把点合并起来
        if len(buckets) >= min_buckets:
            break

    points: list[dict[str, Any]] = []
    for stamp in sorted(buckets):
        row: dict[str, Any] = {"t": stamp}
        for key in TREND_KEYS:
            values = buckets[stamp].get(key) or []
            if values:
                row[key] = round(sum(values) / len(values), 2)
        points.append(row)

    return {
        "sampled_at": sampled_at,
        "sampled": len(contributing) or tried,
        "total": len(targets),
        "period": period,
        "points": points,
    }


_ACTIONS = {
    "start": (cvm_models.StartInstancesRequest, "StartInstances"),
    "stop": (cvm_models.StopInstancesRequest, "StopInstances"),
    "reboot": (cvm_models.RebootInstancesRequest, "RebootInstances"),
}


def instance_action(
    credential: CloudCredential,
    *,
    region: str,
    instance_id: str,
    action: str,
) -> dict[str, Any]:
    spec = _ACTIONS.get(action)
    if spec is None:
        raise CloudError(f"不支持的操作: {action}")
    request_cls, _name = spec
    client = cvm_client.CvmClient(_credential_of(credential), region, _profile())
    request = request_cls()
    request.InstanceIds = [instance_id]
    if action == "stop":
        request.StoppedMode = "STOP_CHARGING"
    client.call(_name, request.to_json_string())
    return {"instance_id": instance_id, "action": action, "accepted": True}
