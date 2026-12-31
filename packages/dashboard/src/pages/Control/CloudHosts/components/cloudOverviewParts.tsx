import { clamp } from "es-toolkit";
import { ALERT_MIN, WARN_MIN } from "../theme";

export const KPI_CLASS =
  "relative min-h-25.75 min-w-0 overflow-hidden rounded-[10px] border border-border bg-card px-3.75 pt-3.25 pb-2.75 shadow-xs max-xl:px-3 max-xl:pt-3 max-xl:pb-2.5";
export const KPI_HEAD_CLASS =
  "mb-2 flex items-center justify-between text-xs text-muted-foreground [&_svg]:text-muted-foreground/75";
export const KPI_ICON_CLASS =
  "inline-flex h-5.5 w-5.5 flex-none items-center justify-center rounded-[6px] bg-muted text-foreground/80";
export const KPI_VALUE_CLASS =
  "[font-family:var(--sc-mono)] text-[30px] leading-[1.15] font-semibold tracking-[-1px] text-foreground tabular-nums max-xl:text-[27px] max-[760px]:text-[26px]";
export const KPI_UNIT_CLASS =
  "ml-1.25 text-xs font-normal tracking-normal text-muted-foreground";
export const KPI_FOOT_CLASS =
  "mt-2.25 flex items-center gap-1.5 text-xs whitespace-nowrap text-muted-foreground";
export const MINI_TAG_CLASS =
  "rounded-[4px] bg-success/12 px-1.25 py-px text-xs text-success-foreground";
export const PANEL_CLASS =
  "flex min-w-0 flex-col overflow-hidden rounded-[10px] border border-border bg-card p-0 shadow-xs";
export const PANEL_HEAD_CLASS =
  "flex items-center justify-between gap-2.5 px-4 pt-3.5 pb-2.5";
export const PANEL_TITLE_CLASS =
  "m-0 text-[13px] font-[650] tracking-[-0.1px] text-foreground";
export const PANEL_SUB_CLASS = "mt-0.75 mb-0 text-xs text-muted-foreground";
export const SEG_BTN_CLASS =
  "cursor-pointer rounded-[4px] border-0 bg-transparent px-2.5 py-1 text-xs leading-[1.3] whitespace-nowrap text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-black/8 dark:focus-visible:ring-white/12";
export const SEG_ACTIVE_CLASS =
  "bg-background font-semibold text-foreground shadow-xs";
export const METRIC_NUMBER_CLASS =
  "[font-family:var(--sc-mono)] text-[13px] text-muted-foreground";
export const EMPTY_CLASS =
  "col-span-full grid min-h-20 place-items-center gap-1.75 p-5 text-xs text-muted-foreground";

export type Health = "healthy" | "warning" | "critical" | "offline";

export type BoardInstance = {
  instance_id: string;
  name: string;
  region: string;
  zone: string;
  state: string;
  os_name: string;
  cpu: number;
  memory_gb: number;
  private_ips: string[];
  public_ips: string[];
};

export type BoardRegion = { id: string; name: string };

export type BoardNode = {
  id: string;
  name: string;
  ip: string;
  region: string;
  regionName: string;
  index: number;
  health: Health;
  cpu: number | null;
  mem: number | null;
  disk: number | null;
  netIn: number | null;
  netOut: number | null;
  cores: number;
  memoryGib: number;
  osName: string;
  reason: string;
};

export const HEALTH_LABEL: Record<Health, string> = {
  healthy: "健康",
  warning: "关注",
  critical: "异常",
  offline: "离线",
};

// 健康绿、关注（60%–80%）橙、异常（≥80%）红、离线灰
export const HEALTH_COLOR: Record<Health, [string, string, string]> = {
  healthy: ["#dff3e9", "#398b6e", "#c4e8d7"],
  warning: ["#fdf3e8", "#c56a12", "#f3d7b4"],
  critical: ["#fdefef", "#c64756", "#f4d0d4"],
  offline: ["#f1f3f6", "#a3abb8", "#dce0e6"],
};

export function toHealth(
  state: string,
  cpu: number | null,
  mem: number | null,
  disk: number | null,
): Health {
  if (state === "STOPPED") return "offline";
  // 没采到数据时不能当成健康的 0 值，统一走"离线 / 无采样"这一档
  if (cpu === null && mem === null) return "offline";
  const peak = Math.max(cpu ?? 0, mem ?? 0, disk ?? 0);
  if (peak >= ALERT_MIN) return "critical";
  if (peak >= WARN_MIN) return "warning";
  return "healthy";
}

export function reasonOf(
  health: Health,
  state: string,
  cpu: number | null,
  mem: number | null,
  disk: number | null,
): string {
  if (health === "offline") {
    return state === "STOPPED" ? "已停止 · 无采样" : "暂无监控数据";
  }
  if ((disk ?? 0) >= ALERT_MIN) return "磁盘占用过高";
  if ((disk ?? 0) >= WARN_MIN) return "磁盘空间偏高";
  if ((cpu ?? 0) >= ALERT_MIN) return "CPU 高负载";
  if ((mem ?? 0) >= ALERT_MIN) return "内存使用偏高";
  if ((cpu ?? 0) >= WARN_MIN || (mem ?? 0) >= WARN_MIN) return "资源持续偏高";
  return "指标在正常范围";
}

/** 迷你折线：不依赖图表库，直接画路径。 */
export function Spark({ values, color }: { values: number[]; color: string }) {
  if (!values.length) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = Math.max(max - min, 4);
  const points = values.map((value, index) => {
    const x = (index / Math.max(values.length - 1, 1)) * 88 + 1;
    const y = 30 - ((value - min) / span) * 22;
    return [x, y] as const;
  });
  const d = points
    .map(
      ([x, y], index) => `${index ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`,
    )
    .join(" ");

  return (
    <svg
      className="absolute right-3.25 bottom-6 h-8 w-19.25 opacity-90 max-xl:right-2.5 max-xl:w-14.25"
      viewBox="0 0 90 34"
      aria-hidden="true"
    >
      <path d={`${d} L89 34 L1 34 Z`} fill={color} opacity="0.08" />
      <path
        d={d}
        fill="none"
        stroke={color}
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function Ring({ percent, color }: { percent: number; color: string }) {
  const radius = 16;
  const circumference = 2 * Math.PI * radius;
  const value = clamp(percent, 0, 100) / 100;
  return (
    <svg
      className="absolute right-3.5 bottom-6.25 h-9.5 w-9.5"
      viewBox="0 0 40 40"
      aria-hidden="true"
    >
      <circle
        cx="20"
        cy="20"
        r={radius}
        fill="none"
        stroke="#edf3f0"
        strokeWidth="3.4"
      />
      <circle
        cx="20"
        cy="20"
        r={radius}
        fill="none"
        stroke={color}
        strokeWidth="3.4"
        strokeLinecap="round"
        strokeDasharray={`${(circumference * value).toFixed(1)} ${circumference.toFixed(1)}`}
        transform="rotate(-90 20 20)"
      />
    </svg>
  );
}

export type TrendPoint = {
  t: number;
  cpu?: number;
  mem?: number;
  net_in?: number;
  net_out?: number;
};
