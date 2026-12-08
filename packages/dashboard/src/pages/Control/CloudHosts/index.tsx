import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  App,
  Alert,
  Button,
  Input,
  Modal,
  Popconfirm,
  Segmented,
  Space,
  Spin,
  Table,
  Tabs,
  Tag,
  Typography,
} from "@/ui";
import {
  ExternalLink,
  Info,
  KeyRound,
  LogIn,
  PauseCircle,
  PlayCircle,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
} from "lucide-react";
import { request } from "../../../api/request";
import { OctopEmptyMascot } from "../../../components/EmptyState";
import RailEdgeControl from "../../../components/RailEdgeControl";
import StreamSetupGuide from "../../../components/StreamSetupGuide/StreamSetupGuide";
import { useCvmOpsExpert } from "../../../hooks/useCvmOpsExpert";
import { ALERT_MIN, WARN_MIN, levelTone } from "./theme";
import CloudAiPanel from "./components/CloudAiPanel";
import ClusterDashboard from "./components/ClusterDashboard";
import NodeDetailView from "./components/NodeDetailView";
import NodeGrid, {
  NodeStatusSummary,
  type NodeHealth,
  type NodeLoad,
} from "./components/NodeOverview";
import CloudOverviewBoard, {
  type BoardInstance,
  type TrendPoint,
} from "./components/CloudOverviewBoard";
import { cn } from "@octop/ui";
import RegionPicker from "./components/RegionPicker";
import "./cloudHosts.css";

const PAGE_CLASS =
  "flex h-full min-h-0 flex-auto flex-col gap-3.5 overflow-hidden px-0.5 py-1.5 [--sc-accent:#e85d75] [--sc-accent-soft:rgba(232,93,117,0.08)] [--sc-cpu:#ea580c] [--sc-disk:#68b295] [--sc-green:#10b981] [--sc-mem:#5b8def] [--sc-mono:var(--font-mono, ui-monospace, 'SFMono-Regular', Consolas, monospace)] [--sc-radius:10px] [--sc-red:#df5665] [--sc-warn:#d77921] dark:[--sc-accent:#f0708a] dark:[--sc-accent-soft:rgba(240,112,138,0.12)] dark:[--sc-cpu:#fb923c] dark:[--sc-disk:#6ee7b7] dark:[--sc-green:#34d399] dark:[--sc-mem:#7aa2f7] dark:[--sc-red:#ff6b7a] dark:[--sc-warn:#f0a35e] [&_.octop-table]:text-[13px] [&_.octop-table-tbody>tr>td]:border-b-border [&_.octop-table-thead>tr>th]:!bg-transparent [&_.octop-table-thead>tr>th]:text-xs [&_.octop-table-thead>tr>th]:font-medium [&_.octop-table-thead>tr>th]:text-muted-foreground [&_.octop-tag]:m-0 [&_.octop-tag]:rounded-[3px] [&_.octop-tag]:text-xs";
const NODE_ITEM_BASE_CLASS =
  "flex w-full cursor-pointer items-center gap-2 rounded-[6px] border-0 bg-transparent px-2 py-[7px] text-left font-[inherit] text-inherit transition-[background] duration-120 ease-in-out";
const NODE_ITEM_CLASS = cn(
  NODE_ITEM_BASE_CLASS,
  "hover:bg-muted",
);
const NODE_ITEM_ACTIVE_CLASS = cn(
  NODE_ITEM_BASE_CLASS,
  "bg-[color-mix(in_srgb,var(--sc-accent)_11%,transparent)] shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--sc-accent)_45%,transparent)] hover:bg-[color-mix(in_srgb,var(--sc-accent)_16%,transparent)]",
);
const NODE_TEXT_CLASS = "flex min-w-0 flex-col gap-px";
const NODE_NAME_CLASS = "truncate text-[13px] font-medium";
const NODE_META_CLASS =
  "truncate [font-family:var(--sc-mono)] text-xs text-muted-foreground";
const MINI_VALUE_CLASS =
  "[font-family:var(--sc-mono)] text-xs tabular-nums opacity-70";
const MONO_CLASS =
  "[font-family:var(--sc-mono)] text-xs tracking-[-0.01em] tabular-nums";

type CloudStatus = {
  authorized: boolean;
  state: "valid" | "expired" | "missing";
  expires_at?: number;
  remaining_seconds?: number;
  can_refresh?: boolean;
  error?: string;
  /** 本次授权/续期是否已写入本机 tccli（对话里的运维专家读的就是它） */
  tccli_mirror?: "ok" | "skipped" | "failed";
};

type Region = { id: string; name: string };

type Instance = {
  instance_id: string;
  name: string;
  region: string;
  zone: string;
  state: string;
  os_name: string;
  private_ips: string[];
  public_ips: string[];
  created_at: string;
  cpu: number;
  memory_gb: number;
};

/** 左侧节点圆点：健康绿、异常橙、告警红、不在线或采样中为灰。 */
type SidebarHealth = "healthy" | "abnormal" | "alert" | "offline" | "pending";

const SIDEBAR_HEALTH_LABEL: Record<SidebarHealth, string> = {
  healthy: "健康",
  abnormal: "异常",
  alert: "告警",
  offline: "不在线",
  pending: "采样中",
};

function metricNumber(
  metric: Record<string, number> | undefined,
  key: string,
): number | null {
  const raw = metric?.[key];
  return typeof raw === "number" && Number.isFinite(raw) ? raw : null;
}

function sidebarHealth(
  state: string,
  metric: Record<string, number> | undefined,
  metricsReady: boolean,
): SidebarHealth {
  if (state !== "RUNNING") return "offline";
  if (!metricsReady) return "pending";
  if (!metric) return "offline";
  const cpu = metricNumber(metric, "cpu");
  const mem = metricNumber(metric, "mem");
  const disk = metricNumber(metric, "disk_usage");
  if (cpu === null && mem === null) return "offline";
  const peak = Math.max(cpu ?? 0, mem ?? 0, disk ?? 0);
  if (peak >= ALERT_MIN) return "alert";
  if (peak >= WARN_MIN) return "abnormal";
  return "healthy";
}

type MetricPoint = { t: number; v: number };
type MetricsPayload = {
  instance_id: string;
  region: string;
  series: Record<string, MetricPoint[]>;
  /** 后端真正发起查询的时刻（秒） */
  fetched_at?: number;
  /** 该响应是否命中后端 15s 短缓存 */
  cached?: boolean;
};

// period 单位秒；腾讯云单次最多返回 1440 个点，长周期自动降采样
const METRIC_RANGES = {
  "1h": { minutes: 60, period: 60, gran: "cloud.gran1m" },
  "24h": { minutes: 1440, period: 300, gran: "cloud.gran5m" },
  "7d": { minutes: 10080, period: 3600, gran: "cloud.gran1h" },
} as const;

type MetricRange = keyof typeof METRIC_RANGES;

const STATE_COLOR: Record<string, string> = {
  RUNNING: "success",
  STOPPED: "default",
  STARTING: "processing",
  STOPPING: "processing",
  REBOOTING: "processing",
};

function formatRemaining(seconds?: number): string {
  if (!seconds || seconds <= 0) return "0 分钟";
  if (seconds < 60) return `${Math.floor(seconds)} 秒`;
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  return hours > 0 ? `${hours} 小时 ${minutes} 分钟` : `${minutes} 分钟`;
}

/** Live credential countdown: ticks every second and asks for a silent renew on expiry. */
function CredentialBadge({
  status,
  busy,
  onExpire,
  onRenew,
}: {
  status: CloudStatus | null;
  busy: boolean;
  onExpire: () => void;
  onRenew: () => void;
}) {
  const { t } = useTranslation();
  const [now, setNow] = useState(() => Date.now() / 1000);
  const fired = useRef(false);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now() / 1000), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const expiresAt = status?.expires_at;
  const remaining =
    expiresAt != null
      ? Math.max(0, Math.floor(expiresAt - now))
      : Math.max(0, Math.floor(status?.remaining_seconds ?? 0));

  useEffect(() => {
    if (!status?.authorized || expiresAt == null) return;
    if (remaining > 0) {
      fired.current = false;
      return;
    }
    if (fired.current) return;
    fired.current = true;
    onExpire();
  }, [remaining, expiresAt, status?.authorized, onExpire]);

  // 未授权时不再渲染「未授权」标签：空状态引导里已有完整说明，
  // 工具栏再挂一个灰 Tag 只会干扰视线。
  if (!status?.authorized) {
    return null;
  }

  const critical = remaining <= 60;
  const urgent = remaining <= 300;
  return (
    <button
      type="button"
      className="group inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-border bg-transparent px-2.5 py-[3px] [font-family:var(--sc-mono)] text-xs text-inherit tabular-nums transition-[border-color,background] duration-150 ease-in-out hover:not-disabled:border-[var(--sc-accent)] hover:not-disabled:bg-[var(--sc-accent-soft)] disabled:cursor-progress disabled:opacity-60"
      data-tone={critical ? "danger" : urgent ? "warning" : "ok"}
      title={t("cloud.renewHint")}
      disabled={busy}
      onClick={onRenew}
    >
      <span className="h-1.5 w-1.5 rounded-full bg-[#10b981] shadow-[0_0_0_3px_rgba(52,199,89,0.16)] group-data-[tone=danger]:bg-[#df5665] group-data-[tone=danger]:shadow-[0_0_0_3px_rgba(255,59,48,0.2)] group-data-[tone=warning]:bg-[#ea580c] group-data-[tone=warning]:shadow-[0_0_0_3px_rgba(255,149,0,0.18)]" />
      <span>
        {t("cloud.authorized")} · {formatRemaining(remaining)}
      </span>
      <RefreshCw
        size={11}
        className={
          busy
            ? "animate-[spin_0.9s_linear_infinite] opacity-70"
            : "opacity-40"
        }
      />
    </button>
  );
}

/** Compact usage bar for the all-nodes table. */
function MiniBar({ value }: { value: number | null | undefined }) {
  if (value == null) {
    return <span className={MINI_VALUE_CLASS}>—</span>;
  }
  const clamped = Math.max(0, Math.min(100, value));
  const color = levelTone(clamped).stroke;
  return (
    <div className="flex items-center gap-2">
      <div className="h-1 max-w-[90px] min-w-[40px] flex-1 overflow-hidden rounded-[2px] bg-[var(--border)]">
        <div
          className="h-full rounded-[2px] transition-[width] duration-300 ease-in-out"
          style={{ width: `${clamped}%`, background: color }}
        />
      </div>
      <span className={MINI_VALUE_CLASS}>{clamped.toFixed(0)}%</span>
    </div>
  );
}

// 进工作台时先用上次的快照把界面铺满，再去后台刷新（切页面回来不再白屏等 4~6s）。
// 实例快照 30 分钟、概览指标 5 分钟；超过上限就丢弃，避免展示过时机器。
const SNAPSHOT_KEY = "octop.cloud.snapshot.v1";
const OVERVIEW_KEY = "octop.cloud.overview.v1";
const SNAPSHOT_MAX_AGE_MS = 30 * 60 * 1000;
const OVERVIEW_MAX_AGE_MS = 5 * 60 * 1000;

type Snapshot = { at: number; regions: Region[]; instances: Instance[] };
type OverviewCache = {
  at: number;
  items: Record<string, Record<string, number>>;
  sampled_at: number;
  trend: {
    sampled_at: number;
    sampled: number;
    total: number;
    points: TrendPoint[];
  };
};

function readCache<T>(key: string, maxAge: number): T | null {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as T & { at?: number };
    if (!parsed || typeof parsed.at !== "number") return null;
    if (Date.now() - parsed.at > maxAge) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeCache(key: string, value: unknown) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // 隐私模式 / 配额满：缓存只是加速，失败不影响功能
  }
}

function clearCache() {
  try {
    window.localStorage.removeItem(SNAPSHOT_KEY);
    window.localStorage.removeItem(OVERVIEW_KEY);
  } catch {
    /* ignore */
  }
}

export default function CloudHostsPage({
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
            ? result.instances.find(
                (item) =>
                  item.instance_id === current.instance_id &&
                  item.region === current.region,
              ) ?? null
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
        { method: "POST" },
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

  return (
    <div className={PAGE_CLASS}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Space wrap>
          <CredentialBadge
            status={status}
            busy={busy}
            onExpire={handleExpire}
            onRenew={() => void refreshCredential()}
          />
          <RegionPicker
            regions={regions}
            counts={regionCounts}
            value={selectedRegions}
            onChange={setSelectedRegions}
            disabled={!authorized}
          />
          {revalidating ? (
            <span className="inline-flex flex-none items-center gap-1 text-xs text-muted-foreground">
              <Spin size="small" /> {t("cloud.syncing", "同步中")}
            </span>
          ) : null}
          <Button
            icon={<RefreshCw size={14} />}
            loading={loading}
            disabled={!authorized}
            onClick={() => {
              void loadInstances(undefined, { force: true });
              if (selected) void loadMetrics(selected, range, { force: true });
            }}
          >
            {t("cloud.refresh")}
          </Button>
        </Space>
        <Space>
          <Button
            icon={<Sparkles size={14} />}
            type={aiOpen ? "primary" : "default"}
            onClick={() => setAiOpen((value) => !value)}
          >
            {t("cloud.aiAssistant")}
          </Button>
          {authorized ? (
            <Button
              icon={<KeyRound size={14} />}
              onClick={() => setAuthOpen(true)}
            >
              {t("cloud.manageAuth")}
            </Button>
          ) : (
            <Button
              type="primary"
              icon={<LogIn size={14} />}
              onClick={() => setAuthOpen(true)}
            >
              {t("cloud.authorize")}
            </Button>
          )}
        </Space>
      </div>

      {!authorized ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-auto">
          <StreamSetupGuide
            className="flex-1"
            wide
            plain
            icon={<OctopEmptyMascot />}
            title={t("cloud.emptyGuideTitle")}
            description={t("cloud.emptyGuideDesc")}
            steps={[
              {
                label: t("cloud.emptyGuideStepLogin"),
                detail: t("cloud.emptyGuideStepLoginDetail"),
              },
              {
                label: t("cloud.emptyGuideStepCode"),
                detail: t("cloud.emptyGuideStepCodeDetail"),
              },
              {
                label: t("cloud.emptyGuideStepImport"),
                detail: t("cloud.emptyGuideStepImportDetail"),
              },
            ]}
            notice={
              <p className="m-0 inline-flex items-center gap-1.5 rounded-full border border-[color-mix(in_srgb,var(--info)_28%,transparent)] bg-[color-mix(in_srgb,var(--info)_10%,transparent)] px-3 py-1.5 text-xs leading-[1.5] text-info">
                <Info size={14} strokeWidth={2} />
                <span>{t("cloud.tencentOnlyHint")}</span>
              </p>
            }
            primaryAction={{
              label: t("cloud.authorize"),
              onClick: () => setAuthOpen(true),
              icon: <LogIn size={14} />,
            }}
          />
        </div>
      ) : (
        <>
          <div className="flex min-h-0 flex-1 flex-row gap-3.5">
            {sidebarOpen ? (
              <aside className="relative flex min-h-0 flex-[0_0_196px] flex-col gap-2.5 border-r border-border pr-3">
                <div className="flex items-center gap-2">
                  <span className="flex-1 text-xs text-muted-foreground">
                    {t("cloud.nodeRange")}
                  </span>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {filteredInstances.length}
                  </span>
                </div>
                <Input
                  size="small"
                  allowClear
                  value={keyword}
                  prefix={<Search size={13} />}
                  placeholder={t("cloud.searchNode")}
                  onChange={(event) => setKeyword(event.target.value)}
                />
                <div className="cloud-hosts-scroll-sm flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto">
                  <button
                    type="button"
                    className={
                      selected ? NODE_ITEM_CLASS : NODE_ITEM_ACTIVE_CLASS
                    }
                    aria-current={selected ? undefined : "true"}
                    onClick={() => {
                      setSelected(null);
                      setActiveTab("nodes");
                    }}
                  >
                    <span className="inline-flex h-4 w-4 flex-none items-center justify-center text-xs opacity-50">
                      ▦
                    </span>
                    <span className={NODE_TEXT_CLASS}>
                      <span className={NODE_NAME_CLASS}>
                        {t("cloud.allNodes")}
                      </span>
                      <span className={NODE_META_CLASS}>
                        {t("cloud.kpiRunning")} {runningCount} ·{" "}
                        {t("cloud.kpiStopped")} {stoppedCount}
                      </span>
                    </span>
                  </button>
                  {filteredInstances.length ? (
                    filteredInstances.map((row) => {
                      const active =
                        selected?.instance_id === row.instance_id &&
                        selected?.region === row.region;
                      const health = sidebarHealth(
                        row.state,
                        clusterMetrics[row.instance_id],
                        metricsSampledAt > 0,
                      );
                      return (
                        <button
                          key={`${row.region}:${row.instance_id}`}
                          type="button"
                          className={
                            active ? NODE_ITEM_ACTIVE_CLASS : NODE_ITEM_CLASS
                          }
                          onClick={() => {
                            setSelected(row);
                            setActiveTab("nodes");
                          }}
                        >
                          <span
                            className="h-1.5 w-1.5 flex-none rounded-full bg-[var(--muted-foreground)] data-[health=abnormal]:bg-[#e6862a] data-[health=abnormal]:shadow-[0_0_0_3px_rgba(230,134,42,0.18)] data-[health=alert]:bg-[#df5665] data-[health=alert]:shadow-[0_0_0_3px_rgba(223,86,101,0.16)] data-[health=healthy]:bg-[#10b981] data-[health=healthy]:shadow-[0_0_0_3px_rgba(16,185,129,0.15)]"
                            data-health={health}
                            title={SIDEBAR_HEALTH_LABEL[health]}
                          />
                          <span className={NODE_TEXT_CLASS}>
                            <span className={NODE_NAME_CLASS}>{row.name}</span>
                            <span className={NODE_META_CLASS}>
                              {row.private_ips[0] ||
                                row.public_ips[0] ||
                                row.instance_id}
                            </span>
                          </span>
                        </button>
                      );
                    })
                  ) : (
                    <span className="px-1 py-4 text-center text-xs text-muted-foreground">
                      {instances.length
                        ? t("cloud.searchEmpty")
                        : t("cloud.emptyNoInstance")}
                    </span>
                  )}
                </div>
                <RailEdgeControl
                  expanded
                  side="end"
                  onToggle={toggleSidebar}
                  label={t("cloud.collapseSidebar")}
                />
              </aside>
            ) : null}
            <div className="relative flex min-h-0 min-w-0 flex-1 flex-row items-stretch">
              {sidebarOpen ? null : (
                <RailEdgeControl
                  expanded={false}
                  side="start"
                  showLine={false}
                  className="!right-auto !left-1 [&>button]:pointer-events-auto [&>button]:opacity-100"
                  onToggle={toggleSidebar}
                  label={t("cloud.expandSidebar")}
                />
              )}
              <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2.5 [&_[data-slot=tabs-header]]:mb-0">
                <div className="flex flex-none items-center gap-1.5 [&_[data-slot=tabs]]:min-w-0 [&_[data-slot=tabs]]:flex-1">
                  <Tabs
                    size="small"
                    activeKey={activeTab}
                    onChange={(key) =>
                      setActiveTab(key as "overview" | "nodes")
                    }
                    items={[
                      { key: "overview", label: t("cloud.tabOverview") },
                      { key: "nodes", label: t("cloud.tabNodes") },
                    ]}
                  />
                </div>
                <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3.5 overflow-hidden">
                  {scopeFiltered ? (
                    <div className="flex flex-none items-center gap-1.5 rounded-[var(--sc-radius)] bg-muted px-2.5 py-1.5 text-xs text-muted-foreground">
                      <Search size={13} />
                      <span>
                        {t("cloud.scopeFiltered", {
                          keyword: keyword.trim(),
                          shown: filteredInstances.length,
                          total: instances.length,
                        })}
                      </span>
                    </div>
                  ) : null}
                  <div
                    className={
                      activeTab === "nodes" && !selected
                        ? "flex min-h-0 flex-1 flex-col gap-3 overflow-hidden"
                        : "!hidden"
                    }
                  >
                    <NodeStatusSummary
                      rows={nodeRows}
                      right={
                        <Segmented
                          size="small"
                          value={nodeView}
                          onChange={(value) =>
                            switchNodeView(value as "card" | "table")
                          }
                          options={[
                            { label: t("cloud.viewCard"), value: "card" },
                            { label: t("cloud.viewTable"), value: "table" },
                          ]}
                        />
                      }
                    />
                    {nodeView === "card" ? (
                      <NodeGrid
                        rows={nodeRows}
                        onSelect={(node) => {
                          const target = filteredInstances.find(
                            (row) =>
                              `${row.region}:${row.instance_id}` === node.id,
                          );
                          if (target) setSelected(target);
                        }}
                      />
                    ) : (
                      <div className="cloud-hosts-scroll min-h-0 flex-1 overflow-auto rounded-[var(--sc-radius)] border border-border [scrollbar-gutter:stable] [&_.octop-table-cell]:whitespace-nowrap">
                        <Table<Instance>
                          size="small"
                          rowKey={(row) => `${row.region}:${row.instance_id}`}
                          dataSource={filteredInstances}
                          loading={loading}
                          pagination={{
                            defaultPageSize: 20,
                            showSizeChanger: true,
                          }}
                          scroll={{ x: "max-content" }}
                          rowClassName={(row) =>
                            selected?.instance_id === row.instance_id &&
                            selected?.region === row.region
                              ? "[&_td]:!bg-[color-mix(in_srgb,var(--sc-accent)_9%,transparent)]"
                              : ""
                          }
                          onRow={(row) => ({
                            onClick: () => setSelected(row),
                            style: { cursor: "pointer" },
                          })}
                          columns={[
                            {
                              title: t("cloud.colName"),
                              dataIndex: "name",
                              width: 220,
                              render: (value: string, row) => (
                                <div className="flex max-w-[260px] min-w-[168px] flex-col gap-px leading-[1.4] [&_span]:truncate [&_span]:text-xs [&_span]:text-muted-foreground [&_strong]:truncate">
                                  <strong>{value || "未命名"}</strong>
                                  <span className={MONO_CLASS}>
                                    {row.instance_id}
                                  </span>
                                </div>
                              ),
                            },
                            {
                              title: t("cloud.colRegion"),
                              width: 170,
                              render: (_, row) => (
                                <span className={MONO_CLASS}>
                                  {`${row.region} / ${row.zone || "-"}`}
                                </span>
                              ),
                            },
                            {
                              title: t("cloud.colState"),
                              width: 110,
                              render: (_, row) => (
                                <Tag
                                  color={STATE_COLOR[row.state] || "default"}
                                >
                                  {row.state || "UNKNOWN"}
                                </Tag>
                              ),
                            },
                            {
                              title: t("cloud.colSpec"),
                              width: 130,
                              render: (_, row) => (
                                <span className={MONO_CLASS}>
                                  {`${row.cpu} 核 / ${row.memory_gb} GB`}
                                </span>
                              ),
                            },
                            {
                              title: t("cloud.colAddress"),
                              width: 170,
                              render: (_, row) => (
                                <span className={MONO_CLASS}>
                                  {row.public_ips[0] ||
                                    row.private_ips[0] ||
                                    "—"}
                                </span>
                              ),
                            },
                            {
                              title: t("cloud.colOS"),
                              width: 180,
                              ellipsis: true,
                              dataIndex: "os_name",
                            },
                            {
                              title: t("cloud.colActions"),
                              width: 150,
                              render: (_, row) => (
                                <Space
                                  size={4}
                                  onClick={(event) => event.stopPropagation()}
                                >
                                  <Popconfirm
                                    title={t("cloud.confirmStart")}
                                    onConfirm={() =>
                                      void runAction(row, "start")
                                    }
                                    disabled={row.state === "RUNNING"}
                                  >
                                    <Button
                                      size="small"
                                      type="text"
                                      icon={<PlayCircle size={15} />}
                                      disabled={row.state === "RUNNING"}
                                    />
                                  </Popconfirm>
                                  <Popconfirm
                                    title={t("cloud.confirmStop")}
                                    onConfirm={() =>
                                      void runAction(row, "stop")
                                    }
                                    disabled={row.state === "STOPPED"}
                                  >
                                    <Button
                                      size="small"
                                      type="text"
                                      danger
                                      icon={<PauseCircle size={15} />}
                                      disabled={row.state === "STOPPED"}
                                    />
                                  </Popconfirm>
                                  <Popconfirm
                                    title={t("cloud.confirmReboot")}
                                    onConfirm={() =>
                                      void runAction(row, "reboot")
                                    }
                                  >
                                    <Button
                                      size="small"
                                      type="text"
                                      icon={<RotateCcw size={15} />}
                                    />
                                  </Popconfirm>
                                </Space>
                              ),
                            },
                          ]}
                        />
                      </div>
                    )}
                  </div>

                  <div
                    className={
                      activeTab === "nodes"
                        ? "!hidden"
                        : "flex min-h-0 flex-1 flex-col overflow-hidden"
                    }
                  >
                    <CloudOverviewBoard
                      instances={filteredInstances as BoardInstance[]}
                      clusterMetrics={clusterMetrics}
                      regions={regions}
                      metric={boardMetric}
                      onMetricChange={setBoardMetric}
                      onSelectNode={(row) => {
                        setSelected(row as Instance);
                        setActiveTab("nodes");
                      }}
                      trend={clusterTrend.points}
                      trendSampled={clusterTrend.sampled}
                      trendTotal={clusterTrend.total}
                      trendLoading={trendLoading}
                      sampledAt={clusterTrend.sampled_at || metricsSampledAt}
                    />
                  </div>
                  <div
                    className={
                      activeTab === "nodes" && selected
                        ? "cloud-hosts-scroll min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain border-t border-border pt-3.5 pr-2.5 [scrollbar-gutter:stable]"
                        : "!hidden"
                    }
                  >
                    {activeTab === "nodes" && selected ? (
                      <NodeDetailView
                        instance={selected}
                        series={metrics?.series ?? {}}
                        loading={metricsLoading}
                        refreshing={metricsRefreshing}
                        range={range}
                        onRangeChange={(value) =>
                          setRange(value as MetricRange)
                        }
                        onBack={() => setSelected(null)}
                      />
                    ) : (
                      <>
                        <Spin spinning={clusterLoading}>
                          <ClusterDashboard nodes={clusterNodes} />
                        </Spin>
                        <div className="text-[13px] font-semibold text-foreground">
                          {t("cloud.hotNodes")}
                        </div>
                        <Table<Instance>
                          size="small"
                          rowKey={(row) => `${row.region}:${row.instance_id}`}
                          dataSource={hotNodes.map((item) => item.row)}
                          loading={clusterLoading}
                          pagination={false}
                          scroll={{ x: 780 }}
                          onRow={(row) => ({
                            onClick: () => {
                              setSelected(row);
                              setActiveTab("nodes");
                            },
                            style: { cursor: "pointer" },
                          })}
                          columns={[
                            {
                              title: t("cloud.colName"),
                              render: (_, row) => (
                                <Space direction="vertical" size={0}>
                                  <Typography.Text strong>
                                    {row.name}
                                  </Typography.Text>
                                  <Typography.Text
                                    type="secondary"
                                    className={MONO_CLASS}
                                  >
                                    {row.private_ips[0] ||
                                      row.public_ips[0] ||
                                      row.instance_id}
                                  </Typography.Text>
                                </Space>
                              ),
                            },
                            {
                              title: "CPU",
                              width: 150,
                              render: (_, row) => (
                                <MiniBar
                                  value={clusterMetrics[row.instance_id]?.cpu}
                                />
                              ),
                            },
                            {
                              title: t("cloud.metricMem"),
                              width: 150,
                              render: (_, row) => (
                                <MiniBar
                                  value={clusterMetrics[row.instance_id]?.mem}
                                />
                              ),
                            },
                            {
                              title: t("cloud.metricDisk"),
                              width: 150,
                              render: (_, row) => (
                                <MiniBar
                                  value={
                                    clusterMetrics[row.instance_id]?.disk_usage
                                  }
                                />
                              ),
                            },
                            {
                              title: t("cloud.metricLoad"),
                              width: 120,
                              render: (_, row) => {
                                const load =
                                  clusterMetrics[row.instance_id]?.load;
                                return (
                                  <span className={MONO_CLASS}>
                                    {load == null
                                      ? "—"
                                      : `${load.toFixed(2)} / ${row.cpu}`}
                                  </span>
                                );
                              },
                            },
                            {
                              title: t("cloud.colState"),
                              width: 110,
                              render: (_, row) => (
                                <Tag
                                  color={STATE_COLOR[row.state] || "default"}
                                >
                                  {row.state || "UNKNOWN"}
                                </Tag>
                              ),
                            },
                          ]}
                        />
                      </>
                    )}
                  </div>
                </div>
              </div>
              {aiOpen ? (
                <CloudAiPanel
                  instance={selected}
                  preferredAgentId={opsAgentId}
                  expertEnsuring={opsEnsuring}
                  expertError={opsExpertError}
                  hidden={!isVisible}
                  onClose={() => setAiOpen(false)}
                />
              ) : null}
            </div>
          </div>
        </>
      )}

      <Modal
        open={authOpen}
        onCancel={() => setAuthOpen(false)}
        footer={null}
        width={520}
        title={t("cloud.authTitle")}
        destroyOnClose
      >
        {authorized ? (
          <Space direction="vertical" size="middle" style={{ width: "100%" }}>
            <Alert
              type="success"
              showIcon
              message={t("cloud.authorized")}
              description={`${t("cloud.remaining")} ${formatRemaining(
                status?.remaining_seconds,
              )}`}
            />
            {status?.tccli_mirror === "failed" ? (
              <Alert
                type="warning"
                showIcon
                message={t(
                  "cloud.tccliMirrorFailed",
                  "已授权，但同步到本机 tccli 失败",
                )}
                description={t(
                  "cloud.tccliMirrorFailedHint",
                  "对话里的运维专家读的是 ~/.tccli/*.credential，本次没写成功，它可能仍然提示凭据失效。请检查该目录权限与磁盘空间。",
                )}
              />
            ) : null}
            <Space>
              <Button
                icon={<RefreshCw size={14} />}
                loading={busy}
                onClick={() => void refreshCredential()}
              >
                {t("cloud.renew")}
              </Button>
              <Button
                danger
                onClick={() => {
                  void request("/cloud", { method: "DELETE" }).then(() => {
                    setAuthOpen(false);
                    clearCache();
                    void loadStatus();
                    setInstances([]);
                  });
                }}
              >
                {t("cloud.logout")}
              </Button>
            </Space>
          </Space>
        ) : (
          <Space direction="vertical" size="middle" style={{ width: "100%" }}>
            <Alert
              type="info"
              showIcon
              message={t("cloud.authIntro")}
              description={t("cloud.authIntroDetail")}
            />
            <Space wrap>
              <Button
                type="primary"
                icon={<LogIn size={14} />}
                loading={busy}
                onClick={() => void startAuth()}
              >
                {t("cloud.authorize")}
              </Button>
              <Button loading={busy} onClick={() => void importFromTccli()}>
                {t("cloud.importTccli")}
              </Button>
            </Space>
            {authUrl ? (
              <>
                <Typography.Text type="secondary">
                  {t("cloud.authSteps")}
                </Typography.Text>
                <Space wrap>
                  <Button
                    icon={<ExternalLink size={14} />}
                    onClick={() =>
                      window.open(authUrl, "_blank", "noopener,noreferrer")
                    }
                  >
                    {t("cloud.reopen")}
                  </Button>
                  <Button
                    type="primary"
                    loading={busy}
                    onClick={() => void submitFromClipboard()}
                  >
                    {t("cloud.doneCopied")}
                  </Button>
                </Space>
                <Input.TextArea
                  rows={3}
                  value={code}
                  placeholder={t("cloud.pastePlaceholder")}
                  onChange={(event) => setCode(event.target.value)}
                />
                <Button loading={busy} onClick={() => void submitCode(code)}>
                  {t("cloud.submit")}
                </Button>
              </>
            ) : null}
          </Space>
        )}
      </Modal>
    </div>
  );
}
