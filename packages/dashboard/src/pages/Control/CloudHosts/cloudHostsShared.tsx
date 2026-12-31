import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { RefreshCw } from "lucide-react";
import type { TencentCloudAccountStatus } from "@/api/modules/tencentCloudAuth";
import { authModeLabel } from "@/components/TencentCloudAuthModal";
import { ALERT_MIN, WARN_MIN, levelTone } from "./theme";
import { type TrendPoint } from "./components/CloudOverviewBoard";
import { cn } from "@octop/ui";

export const PAGE_CLASS =
  "flex h-full min-h-0 flex-auto flex-col gap-3 overflow-hidden px-0 pt-0 pb-1.5 [--sc-accent:#e85d75] [--sc-accent-soft:rgba(232,93,117,0.08)] [--sc-cpu:#ea580c] [--sc-disk:#68b295] [--sc-green:#10b981] [--sc-mem:#5b8def] [--sc-mono:var(--font-mono, ui-monospace, 'SFMono-Regular', Consolas, monospace)] [--sc-radius:10px] [--sc-red:#df5665] [--sc-warn:#d77921] dark:[--sc-accent:#f0708a] dark:[--sc-accent-soft:rgba(240,112,138,0.12)] dark:[--sc-cpu:#fb923c] dark:[--sc-disk:#6ee7b7] dark:[--sc-green:#34d399] dark:[--sc-mem:#7aa2f7] dark:[--sc-red:#ff6b7a] dark:[--sc-warn:#f0a35e] [&_.octop-table]:text-[13px] [&_.octop-table-tbody>tr>td]:border-b-border [&_.octop-table-thead>tr>th]:bg-transparent! [&_.octop-table-thead>tr>th]:text-xs [&_.octop-table-thead>tr>th]:font-medium [&_.octop-table-thead>tr>th]:text-muted-foreground [&_.octop-tag]:m-0 [&_.octop-tag]:rounded-[3px] [&_.octop-tag]:text-xs";
export const NODE_ITEM_BASE_CLASS =
  "flex w-full cursor-pointer items-center gap-2 rounded-[6px] border-0 bg-transparent px-2 py-1.75 text-left font-[inherit] text-inherit transition-[background] duration-120 ease-in-out";
export const NODE_ITEM_CLASS = cn(NODE_ITEM_BASE_CLASS, "hover:bg-muted");
export const NODE_ITEM_ACTIVE_CLASS = cn(
  NODE_ITEM_BASE_CLASS,
  "bg-[color-mix(in_srgb,var(--sc-accent)_11%,transparent)] shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--sc-accent)_45%,transparent)] hover:bg-[color-mix(in_srgb,var(--sc-accent)_16%,transparent)]",
);
export const NODE_TEXT_CLASS = "flex min-w-0 flex-col gap-px";
export const NODE_NAME_CLASS = "truncate text-[13px] font-medium";
export const NODE_META_CLASS =
  "truncate [font-family:var(--sc-mono)] text-xs text-muted-foreground";
export const MINI_VALUE_CLASS =
  "[font-family:var(--sc-mono)] text-xs tabular-nums opacity-70";
export const MONO_CLASS =
  "[font-family:var(--sc-mono)] text-xs tracking-[-0.01em] tabular-nums";

export type CloudStatus = TencentCloudAccountStatus;

export type Region = { id: string; name: string };

export type Instance = {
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
export type SidebarHealth =
  | "healthy"
  | "abnormal"
  | "alert"
  | "offline"
  | "pending";

export const SIDEBAR_HEALTH_LABEL: Record<SidebarHealth, string> = {
  healthy: "健康",
  abnormal: "异常",
  alert: "告警",
  offline: "不在线",
  pending: "采样中",
};

export function metricNumber(
  metric: Record<string, number> | undefined,
  key: string,
): number | null {
  const raw = metric?.[key];
  return typeof raw === "number" && Number.isFinite(raw) ? raw : null;
}

export function sidebarHealth(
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

export type MetricPoint = { t: number; v: number };
export type MetricsPayload = {
  instance_id: string;
  region: string;
  series: Record<string, MetricPoint[]>;
  /** 后端真正发起查询的时刻（秒） */
  fetched_at?: number;
  /** 该响应是否命中后端 15s 短缓存 */
  cached?: boolean;
};

// period 单位秒；腾讯云单次最多返回 1440 个点，长周期自动降采样
export const METRIC_RANGES = {
  "1h": { minutes: 60, period: 60, gran: "cloud.gran1m" },
  "24h": { minutes: 1440, period: 300, gran: "cloud.gran5m" },
  "7d": { minutes: 10080, period: 3600, gran: "cloud.gran1h" },
} as const;

export type MetricRange = keyof typeof METRIC_RANGES;

export const STATE_COLOR: Record<string, string> = {
  RUNNING: "success",
  STOPPED: "default",
  STARTING: "processing",
  STOPPING: "processing",
  REBOOTING: "processing",
};

export function formatRemaining(seconds?: number): string {
  if (!seconds || seconds <= 0) return "0 分钟";
  if (seconds < 60) return `${Math.floor(seconds)} 秒`;
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  return hours > 0 ? `${hours} 小时 ${minutes} 分钟` : `${minutes} 分钟`;
}

/** Live credential countdown: ticks every second and asks for a silent renew on expiry. */
export function CredentialBadge({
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

  const critical = expiresAt != null && remaining <= 60;
  const urgent = expiresAt != null && remaining <= 300;
  return (
    <button
      type="button"
      className="group inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-border bg-transparent px-2.5 py-0.75 [font-family:var(--sc-mono)] text-xs text-inherit tabular-nums transition-[border-color,background] duration-150 ease-in-out hover:not-disabled:border-(--sc-accent) hover:not-disabled:bg-(--sc-accent-soft) disabled:cursor-progress disabled:opacity-60"
      data-tone={critical ? "danger" : urgent ? "warning" : "ok"}
      title={t("cloud.renewHint")}
      disabled={busy}
      onClick={onRenew}
    >
      <span className="h-1.5 w-1.5 rounded-full bg-[#10b981] shadow-[0_0_0_3px_rgba(52,199,89,0.16)] group-data-[tone=danger]:bg-[#df5665] group-data-[tone=danger]:shadow-[0_0_0_3px_rgba(255,59,48,0.2)] group-data-[tone=warning]:bg-[#ea580c] group-data-[tone=warning]:shadow-[0_0_0_3px_rgba(255,149,0,0.18)]" />
      <span>
        {expiresAt != null
          ? `${t("cloud.authorized")} · ${formatRemaining(remaining)}`
          : `${authModeLabel(status.auth_mode, t)} · ${t("tencentAuth.permanent")}`}
      </span>
      <RefreshCw
        size={11}
        className={
          busy ? "animate-[spin_0.9s_linear_infinite] opacity-70" : "opacity-40"
        }
      />
    </button>
  );
}

/** Compact usage bar for the all-nodes table. */
export function MiniBar({ value }: { value: number | null | undefined }) {
  if (value == null) {
    return <span className={MINI_VALUE_CLASS}>—</span>;
  }
  const clamped = Math.max(0, Math.min(100, value));
  const color = levelTone(clamped).stroke;
  return (
    <div className="flex items-center gap-2">
      <div className="h-1 max-w-22.5 min-w-10 flex-1 overflow-hidden rounded-[2px] bg-(--border)">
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
export const SNAPSHOT_KEY = "octop.cloud.snapshot.v1";
export const OVERVIEW_KEY = "octop.cloud.overview.v1";
export const SNAPSHOT_MAX_AGE_MS = 30 * 60 * 1000;
export const OVERVIEW_MAX_AGE_MS = 5 * 60 * 1000;

export type Snapshot = { at: number; regions: Region[]; instances: Instance[] };
export type OverviewCache = {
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

export function readCache<T>(key: string, maxAge: number): T | null {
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

export function writeCache(key: string, value: unknown) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // 隐私模式 / 配额满：缓存只是加速，失败不影响功能
  }
}

export function clearCache() {
  try {
    window.localStorage.removeItem(SNAPSHOT_KEY);
    window.localStorage.removeItem(OVERVIEW_KEY);
  } catch {
    /* ignore */
  }
}
