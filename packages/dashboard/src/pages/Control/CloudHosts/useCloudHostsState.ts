import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { App } from "@/ui";
import { request } from "../../../api/request";
import { useCvmOpsExpert } from "../../../hooks/useCvmOpsExpert";
import { ALERT_MIN, WARN_MIN } from "./theme";
import { type NodeHealth, type NodeLoad } from "./components/NodeOverview";
import { type TrendPoint } from "./components/CloudOverviewBoard";
import "./cloudHosts.css";
import {
  CloudStatus,
  Instance,
  METRIC_RANGES,
  MetricRange,
  MetricsPayload,
  OVERVIEW_KEY,
  OVERVIEW_MAX_AGE_MS,
  OverviewCache,
  Region,
  SNAPSHOT_KEY,
  SNAPSHOT_MAX_AGE_MS,
  Snapshot,
  readCache,
  writeCache,
} from "./cloudHostsShared";

export function useCloudHostsState({
  isVisible = true,
}: {
  /** 工作台切走时为 false。助手保持挂载，只是不画出来。 */
  isVisible?: boolean;
}) {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const [status, setStatus] = useState<CloudStatus | null>(null);
  const authorized = Boolean(status?.authorized);
  const snapshotRef = useRef<Snapshot | null>(
    readCache<Snapshot>(SNAPSHOT_KEY, SNAPSHOT_MAX_AGE_MS),
  );
  const overviewRef = useRef<OverviewCache | null>(
    readCache<OverviewCache>(OVERVIEW_KEY, OVERVIEW_MAX_AGE_MS),
  );
  const [regions, setRegions] = useState<Region[]>(
    () => snapshotRef.current?.regions ?? [],
  );
  const [selectedRegions, setSelectedRegions] = useState<string[]>([]);
  const [instances, setInstances] = useState<Instance[]>(
    () => snapshotRef.current?.instances ?? [],
  );
  // 有快照时首屏不算「加载中」，后台刷新用细粒度状态提示
  const [revalidating, setRevalidating] = useState(false);
  const [loading, setLoading] = useState(false);
  const instancesRef = useRef<Instance[]>(instances);
  useEffect(() => {
    instancesRef.current = instances;
  }, [instances]);
  const [selected, setSelected] = useState<Instance | null>(null);
  const [metrics, setMetrics] = useState<MetricsPayload | null>(null);
  const [metricsLoading, setMetricsLoading] = useState(false);
  // 已经有图在屏上、后台正在拉新数据（stale-while-revalidate）
  const [metricsRefreshing, setMetricsRefreshing] = useState(false);
  const metricCache = useRef(new Map<string, MetricsPayload>());
  const metricsKeyRef = useRef<string | null>(null);
  const metricReqSeq = useRef(0);
  const [range, setRange] = useState<MetricRange>("1h");
  const [aiOpen, setAiOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<"overview" | "nodes">("overview");
  const [keyword, setKeyword] = useState("");
  const [authOpen, setAuthOpen] = useState(false);
  const [authUrl, setAuthUrl] = useState("");
  const [code, setCode] = useState("");
  /** OAuth state issued by /cloud/authorize; must be echoed back on callback. */
  const [authState, setAuthState] = useState("");
  const [busy, setBusy] = useState(false);

  const loadStatus = useCallback(async () => {
    try {
      setStatus(await request<CloudStatus>("/cloud/status"));
    } catch {
      setStatus({ authorized: false, state: "missing" });
    }
  }, []);

  const loadRegions = useCallback(async () => {
    try {
      const result = await request<{ regions: Region[] }>("/cloud/regions");
      if (result.regions.length) setRegions(result.regions);
    } catch {
      // 已有快照时不要清空，保留可用的地域列表
      setRegions((current) => current);
    }
  }, []);

  const loadInstances = useCallback(
    async (targets?: string[], opts?: { force?: boolean }) => {
      const force = opts?.force === true;
      // 有快照时静默后台刷新，避免整页转圈盖住已有数据
      const silent = !force && instancesRef.current.length > 0;
      if (silent) setRevalidating(true);
      else setLoading(true);
      try {
        const query = (targets && targets.length ? targets : selectedRegions)
          .map((region) => `region=${encodeURIComponent(region)}`)
          .join("&");
        const result = await request<{ instances: Instance[] }>(
          `/cloud/instances${query ? `?${query}` : ""}${
            force ? `${query ? "&" : "?"}nocache=1` : ""
          }`,
        );
        setInstances(result.instances);
        setSelected((current) =>
          current
            ? (result.instances.find(
                (item) =>
                  item.instance_id === current.instance_id &&
                  item.region === current.region,
              ) ?? null)
            : null,
        );
      } catch (error) {
        message.error(
          error instanceof Error ? error.message : t("cloud.loadFailed"),
        );
        // 后台静默刷新失败时保留旧数据，只有手动刷新失败才清空
        if (!silent) setInstances([]);
      } finally {
        setLoading(false);
        setRevalidating(false);
      }
    },
    [message, selectedRegions, t],
  );

  const loadMetrics = useCallback(
    async (
      instance: Instance,
      window: MetricRange,
      opts?: { force?: boolean },
    ) => {
      const conf = METRIC_RANGES[window];
      const key = `${instance.region}:${instance.instance_id}:${window}`;
      const force = opts?.force === true;
      const seq = ++metricReqSeq.current;
      const cached = metricCache.current.get(key);
      const showingSame = metricsKeyRef.current === key;

      if (cached && !force) {
        // 缓存优先：先把图铺上去，再静默拉新数据覆盖
        metricsKeyRef.current = key;
        setMetrics(cached);
        setMetricsLoading(false);
        setMetricsRefreshing(true);
      } else if (!showingSame) {
        metricsKeyRef.current = key;
        setMetrics(null);
        setMetricsLoading(true);
        setMetricsRefreshing(false);
      } else {
        setMetricsRefreshing(true);
      }

      try {
        const payload = await request<MetricsPayload>(
          `/cloud/metrics?region=${encodeURIComponent(
            instance.region,
          )}&instance_id=${encodeURIComponent(instance.instance_id)}&minutes=${
            conf.minutes
          }&period=${conf.period}${force ? "&nocache=1" : ""}`,
        );
        if (seq !== metricReqSeq.current) return; // 已经切到别的节点，丢弃过期响应
        metricCache.current.set(key, payload);
        setMetrics(payload);
      } catch {
        if (seq !== metricReqSeq.current) return;
        if (!cached) setMetrics(null);
      } finally {
        if (seq === metricReqSeq.current) {
          setMetricsLoading(false);
          setMetricsRefreshing(false);
        }
      }
    },
    [],
  );

  useEffect(() => {
    void (async () => {
      await loadStatus();
      const current = await request<CloudStatus>("/cloud/status").catch(
        () => null,
      );
      if (current?.authorized) {
        // 地域与实例并发：默认"全部地域"时实例查询本身最慢，没必要等地域回来
        await Promise.all([loadRegions(), loadInstances()]);
      }
    })();
  }, [loadInstances, loadRegions, loadStatus]);

  // 实例/地域快照落盘，下次进页面直接铺屏
  useEffect(() => {
    if (!instances.length) return;
    writeCache(SNAPSHOT_KEY, {
      at: Date.now(),
      regions,
      instances,
    } satisfies Snapshot);
  }, [regions, instances]);

  useEffect(() => {
    if (selected) void loadMetrics(selected, range);
    else {
      metricsKeyRef.current = null;
      setMetrics(null);
    }
  }, [selected, range, loadMetrics]);

  // 选中节点后每 30s 静默刷新一次：页面放着不动数字也会自己走
  useEffect(() => {
    if (!selected || !authorized) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      void loadMetrics(selected, range, { force: true });
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [selected, range, authorized, loadMetrics]);

  const startAuth = async () => {
    setBusy(true);
    try {
      const result = await request<{ auth_url: string; state: string }>(
        "/cloud/authorize",
        {
          method: "POST",
        },
      );
      setAuthUrl(result.auth_url);
      setAuthState(result.state || "");
      window.open(result.auth_url, "_blank", "noopener,noreferrer");
    } catch (error) {
      message.error(
        error instanceof Error ? error.message : t("cloud.authFailed"),
      );
    } finally {
      setBusy(false);
    }
  };

  const submitCode = async (value: string) => {
    const trimmed = value.trim();
    if (!trimmed) {
      message.warning(t("cloud.pasteFirst"));
      return;
    }
    // state 只存在于本次页面生命周期：刷新后旧 state 必然校验失败，
    // 提前拦下并引导重新授权，避免用户看到无意义的 409。
    if (!authState) {
      message.warning(
        t("cloud.authExpired", "授权会话已失效，请重新点击「授权腾讯云」"),
      );
      return;
    }
    setBusy(true);
    try {
      await request("/cloud/callback", {
        method: "POST",
        body: JSON.stringify({
          code: trimmed,
          state: authState || undefined,
        }),
      });
      message.success(t("cloud.authSuccess"));
      setAuthOpen(false);
      setAuthUrl("");
      setAuthState("");
      setCode("");
      await loadStatus();
      await loadRegions();
      await loadInstances();
    } catch (error) {
      message.error(
        error instanceof Error ? error.message : t("cloud.authFailed"),
      );
    } finally {
      setBusy(false);
    }
  };

  const submitFromClipboard = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (!text.trim()) {
        message.warning(t("cloud.clipboardEmpty"));
        return;
      }
      setCode(text.trim());
      await submitCode(text);
    } catch {
      message.info(t("cloud.clipboardDenied"));
    }
  };

  const importFromTccli = async () => {
    setBusy(true);
    try {
      await request("/cloud/import-from-tccli", { method: "POST" });
      message.success(t("cloud.importSuccess"));
      setAuthOpen(false);
      await loadStatus();
      await loadRegions();
      await loadInstances();
    } catch (error) {
      message.error(
        error instanceof Error ? error.message : t("cloud.importFailed"),
      );
    } finally {
      setBusy(false);
    }
  };

  const refreshCredential = async () => {
    setBusy(true);
    try {
      const next = await request<CloudStatus>("/cloud/refresh", {
        method: "POST",
      });
      setStatus(next);
      if (next.authorized) {
        message.success(t("cloud.refreshSuccess"));
      } else {
        message.warning(t("cloud.refreshFailed"));
      }
    } finally {
      setBusy(false);
    }
  };

  const runAction = async (instance: Instance, action: string) => {
    try {
      await request("/cloud/action", {
        method: "POST",
        body: JSON.stringify({
          region: instance.region,
          instance_id: instance.instance_id,
          action,
        }),
      });
      message.success(t("cloud.actionAccepted"));
      await loadInstances();
    } catch (error) {
      message.error(
        error instanceof Error ? error.message : t("cloud.actionFailed"),
      );
    }
  };

  const [clusterMetrics, setClusterMetrics] = useState<
    Record<string, Record<string, number>>
  >(() => overviewRef.current?.items ?? {});
  const [clusterLoading, setClusterLoading] = useState(false);
  const [metricsSampledAt, setMetricsSampledAt] = useState(
    () => overviewRef.current?.sampled_at ?? 0,
  );

  const loadClusterMetrics = useCallback(async () => {
    if (!instances.length) {
      setClusterMetrics({});
      return {};
    }
    setClusterLoading(true);
    try {
      const payload = await request<{
        sampled_at: number;
        items: Record<string, Record<string, number>>;
      }>("/cloud/metrics/batch", {
        method: "POST",
        body: JSON.stringify({
          instances: instances.map((row) => ({
            region: row.region,
            instance_id: row.instance_id,
          })),
        }),
      });
      setClusterMetrics(payload.items ?? {});
      setMetricsSampledAt(payload.sampled_at ?? 0);
      return payload.items ?? {};
    } catch {
      setClusterMetrics({});
      return {};
    } finally {
      setClusterLoading(false);
    }
  }, [instances]);

  const [clusterTrend, setClusterTrend] = useState<{
    sampled_at: number;
    sampled: number;
    total: number;
    points: TrendPoint[];
  }>(
    () =>
      overviewRef.current?.trend ?? {
        sampled_at: 0,
        sampled: 0,
        total: 0,
        points: [],
      },
  );
  const [trendLoading, setTrendLoading] = useState(false);

  useEffect(() => {
    if (!Object.keys(clusterMetrics).length) return;
    writeCache(OVERVIEW_KEY, {
      at: Date.now(),
      items: clusterMetrics,
      sampled_at: metricsSampledAt,
      trend: clusterTrend,
    } satisfies OverviewCache);
  }, [clusterMetrics, metricsSampledAt, clusterTrend]);

  // 集群趋势 = 抽样实例的真实时间序列按时间点求均值，后端聚合，前端不插值
  const loadClusterTrend = useCallback(
    async (sampled?: Record<string, Record<string, number>>) => {
      if (!instances.length) {
        setClusterTrend({ sampled_at: 0, sampled: 0, total: 0, points: [] });
        return;
      }
      // 后端按传入顺序抽样，先把已有最新采样的实例排前面：
      // 列表头部往往是刚创建（只有两三个点）或已销毁（无数据）的实例。
      const known = sampled ?? {};
      const withData = instances.filter((row) =>
        Number.isFinite(known[row.instance_id]?.cpu),
      );
      const withoutData = instances.filter(
        (row) => !Number.isFinite(known[row.instance_id]?.cpu),
      );
      const pool = [...withData, ...withoutData];
      setTrendLoading(true);
      try {
        const payload = await request<{
          sampled_at: number;
          sampled: number;
          total: number;
          points: TrendPoint[];
        }>("/cloud/metrics/cluster-trend", {
          method: "POST",
          body: JSON.stringify({
            instances: pool.map((row) => ({
              region: row.region,
              instance_id: row.instance_id,
            })),
            minutes: 60,
            period: 60,
            max_instances: 12,
          }),
        });
        setClusterTrend({
          sampled_at: payload.sampled_at ?? 0,
          sampled: payload.sampled ?? 0,
          total: payload.total ?? 0,
          points: payload.points ?? [],
        });
      } catch {
        setClusterTrend({ sampled_at: 0, sampled: 0, total: 0, points: [] });
      } finally {
        setTrendLoading(false);
      }
    },
    [instances],
  );

  const handleExpire = useCallback(() => {
    void loadStatus();
  }, [loadStatus]);

  const filteredInstances = useMemo(() => {
    const query = keyword.trim().toLowerCase();
    if (!query) return instances;
    return instances.filter((row) =>
      [
        row.name,
        row.instance_id,
        row.region,
        row.zone,
        row.private_ips[0],
        row.public_ips[0],
      ]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(query)),
    );
  }, [instances, keyword]);

  // 每个地域的节点数：地域选择器要在名字后带上这个数字
  const regionCounts = useMemo(() => {
    const out: Record<string, number> = {};
    for (const row of instances) {
      out[row.region] = (out[row.region] ?? 0) + 1;
    }
    return out;
  }, [instances]);

  // KPI 跟随搜索范围，避免"顶部写 486、左侧只剩 2 台"的口径不一致
  const runningCount = filteredInstances.filter(
    (row) => row.state === "RUNNING",
  ).length;
  const stoppedCount = filteredInstances.filter(
    (row) => row.state === "STOPPED",
  ).length;
  const scopeFiltered = keyword.trim().length > 0;

  const [sidebarOpen, setSidebarOpen] = useState(() => {
    if (typeof window === "undefined") return true;
    return window.localStorage.getItem("octop:cloud:sidebar") !== "0";
  });

  const toggleSidebar = useCallback(() => {
    setSidebarOpen((prev) => {
      const next = !prev;
      window.localStorage.setItem("octop:cloud:sidebar", next ? "1" : "0");
      return next;
    });
  }, []);

  const [nodeView, setNodeView] = useState<"card" | "table">(() => {
    if (typeof window === "undefined") return "card";
    return window.localStorage.getItem("octop:cloud:node-view") === "table"
      ? "table"
      : "card";
  });

  const switchNodeView = useCallback((next: "card" | "table") => {
    setNodeView(next);
    window.localStorage.setItem("octop:cloud:node-view", next);
  }, []);

  const [boardMetric, setBoardMetric] = useState<"health" | "cpu" | "mem">(
    "health",
  );

  // 节点总览数据：只展示真实采样值，缺失一律留空而不是编造数字
  const nodeRows = useMemo<NodeLoad[]>(
    () =>
      filteredInstances.map((row) => {
        const metric = clusterMetrics[row.instance_id] ?? {};
        const stopped = row.state === "STOPPED";
        const read = (key: string): number | null => {
          if (stopped) return null;
          const raw = metric[key];
          return typeof raw === "number" && Number.isFinite(raw) ? raw : null;
        };

        const cpu = read("cpu");
        const mem = read("mem");
        const disk = read("disk_usage");
        const netIn = read("net_in");
        const netOut = read("net_out");
        const load = read("load");

        const peak = Math.max(cpu ?? 0, mem ?? 0, disk ?? 0);
        const health: NodeHealth = stopped
          ? "offline"
          : cpu === null && mem === null
            ? "unknown"
            : peak >= ALERT_MIN
              ? "alert"
              : peak >= WARN_MIN
                ? "warn"
                : "online";

        return {
          id: `${row.region}:${row.instance_id}`,
          name: row.name,
          ip: row.private_ips[0] || row.public_ips[0] || row.instance_id,
          health,
          rawState: row.state,
          cpu,
          mem,
          disk,
          netIn,
          netOut,
          cores: row.cpu || 1,
          load,
        };
      }),
    [filteredInstances, clusterMetrics],
  );

  // 多节点聚合指标：仅统计已采到数据的节点，供集群仪表盘使用
  const clusterNodes = useMemo(
    () =>
      filteredInstances
        .map((row) => {
          const metric = clusterMetrics[row.instance_id] ?? {};
          return {
            cpu: metric.cpu,
            mem: metric.mem,
            disk: metric.disk_usage,
            load: metric.load,
            netIn: metric.net_in,
            netOut: metric.net_out,
            cores: row.cpu || 1,
          };
        })
        .filter((node) => Number.isFinite(node.cpu)),
    [filteredInstances, clusterMetrics],
  );

  // 总览只看集群排行，不再依赖左侧选择
  const hotNodes = useMemo(
    () =>
      filteredInstances
        .map((row) => ({
          row,
          cpu: clusterMetrics[row.instance_id]?.cpu,
        }))
        .filter((item) => Number.isFinite(item.cpu))
        .sort((a, b) => (b.cpu ?? 0) - (a.cpu ?? 0))
        .slice(0, 5),
    [filteredInstances, clusterMetrics],
  );

  // 授权后自动就绪「腾讯云运维专家」，无需用户去专家市场手动添加
  const {
    agentId: opsAgentId,
    ensuring: opsEnsuring,
    ensureError: opsExpertError,
  } = useCvmOpsExpert(authorized);

  useEffect(() => {
    if (!authorized || activeTab !== "overview") return;
    void (async () => {
      // 先拿批量最新值（快），用它筛掉没有采样的实例，再算趋势
      const items = await loadClusterMetrics();
      await loadClusterTrend(items);
    })();
  }, [authorized, activeTab, loadClusterMetrics, loadClusterTrend]);

  return {
    isVisible,
    t,
    message,
    status,
    setStatus,
    authorized,
    snapshotRef,
    overviewRef,
    regions,
    setRegions,
    selectedRegions,
    setSelectedRegions,
    instances,
    setInstances,
    revalidating,
    setRevalidating,
    loading,
    setLoading,
    instancesRef,
    selected,
    setSelected,
    metrics,
    setMetrics,
    metricsLoading,
    setMetricsLoading,
    metricsRefreshing,
    setMetricsRefreshing,
    metricCache,
    metricsKeyRef,
    metricReqSeq,
    range,
    setRange,
    aiOpen,
    setAiOpen,
    activeTab,
    setActiveTab,
    keyword,
    setKeyword,
    authOpen,
    setAuthOpen,
    authUrl,
    setAuthUrl,
    code,
    setCode,
    authState,
    setAuthState,
    busy,
    setBusy,
    loadStatus,
    loadRegions,
    loadInstances,
    loadMetrics,
    startAuth,
    submitCode,
    submitFromClipboard,
    importFromTccli,
    refreshCredential,
    runAction,
    clusterMetrics,
    setClusterMetrics,
    clusterLoading,
    setClusterLoading,
    metricsSampledAt,
    setMetricsSampledAt,
    loadClusterMetrics,
    clusterTrend,
    setClusterTrend,
    trendLoading,
    setTrendLoading,
    loadClusterTrend,
    handleExpire,
    filteredInstances,
    regionCounts,
    runningCount,
    stoppedCount,
    scopeFiltered,
    sidebarOpen,
    setSidebarOpen,
    toggleSidebar,
    nodeView,
    setNodeView,
    switchNodeView,
    boardMetric,
    setBoardMetric,
    nodeRows,
    clusterNodes,
    hotNodes,
    opsAgentId,
    opsEnsuring,
    opsExpertError,
  };
}

export type CloudHostsState = ReturnType<typeof useCloudHostsState>;
