import { cn } from "@octop/ui";
import {
  formatServerClock,
  formatServerMonthDay,
  formatServerMonthDayTime,
} from "@/utils/formatMessageTime";
import { SERIES_COLOR } from "../theme";

export const MONO_CLASS =
  "font-[ui-monospace,SFMono-Regular,Consolas,monospace] tabular-nums";
export const DOT_CLASS =
  "inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-current";
export const IP_COPY_CLASS = cn(
  "inline-flex cursor-pointer items-center gap-1.25 rounded-sm border-0 bg-transparent p-0 text-[11px] text-muted-foreground outline-none hover:text-primary focus-visible:ring-2 focus-visible:ring-black/8 dark:focus-visible:ring-white/12",
  MONO_CLASS,
);
export const SPEC_CHIP_CLASS =
  "rounded-[4px] bg-muted px-1.25 py-px text-[11px] text-muted-foreground";
export const SEGMENTED_CLASS =
  "inline-flex gap-0.5 rounded-[7px] border border-border bg-muted p-0.75 whitespace-nowrap";
export const SEG_BTN_CLASS =
  "cursor-pointer rounded-[5px] border-0 bg-transparent px-2.5 py-1 text-[11px] leading-[1.65] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-black/8 dark:focus-visible:ring-white/12";
export const SEG_ACTIVE_CLASS =
  "bg-background! font-semibold text-foreground! shadow-xs";
export const KPI_CARD_CLASS =
  "relative flex min-w-0 flex-col overflow-hidden rounded-[9px] border border-border bg-card px-3.5 pt-3 pb-2.5 max-xl:px-3.25 max-xl:pt-3 max-xl:pb-2.75 max-[520px]:rounded-[8px] max-[520px]:p-3";
export const KPI_HEAD_CLASS =
  "mb-1.25 flex items-center justify-between text-[11px] text-muted-foreground [&_svg]:text-muted-foreground/75";
export const RESOURCE_BODY_CLASS =
  "grid min-h-19.5 grid-cols-[78px_minmax(0,1fr)] items-center gap-3 max-xl:min-h-18 max-xl:grid-cols-[72px_minmax(0,1fr)] max-xl:gap-2.25";
export const KPI_STAT_ROW_CLASS =
  "mt-2.75 flex justify-between gap-1.5 border-t border-border pt-2 text-[11px] text-muted-foreground max-[520px]:text-[11px] [&_strong]:ml-0.5 [&_strong]:font-medium [&_strong]:text-foreground/85";
export const KPI_UPDATE_CLASS =
  "mt-1.25 flex items-center gap-1 text-[11px] leading-[1.3] text-muted-foreground max-[520px]:text-[11px]";
export const KPI_UPDATE_DOT_CLASS = cn(
  DOT_CLASS,
  "h-0.75 w-0.75 text-muted-foreground/70",
);
export const PANEL_CLASS =
  "min-w-0 overflow-hidden rounded-[9px] border border-border bg-card";
export const MINI_PANEL_CLASS = cn(
  PANEL_CLASS,
  "px-3.75 py-3.25 max-xl:px-3.25 max-xl:py-3",
);
export const MINI_HEAD_CLASS =
  "mb-2.25 flex items-center justify-between text-[11px] text-muted-foreground [&_svg]:text-muted-foreground/75";
export const MINI_MAIN_CLASS =
  "flex items-baseline justify-between gap-2 text-xs text-muted-foreground max-[520px]:flex-col max-[520px]:items-start max-[520px]:gap-0.75 [&_strong]:font-[ui-monospace,SFMono-Regular,Consolas,monospace] [&_strong]:text-base [&_strong]:font-medium [&_strong]:text-foreground";
export const MINI_CAPTION_CLASS =
  "mt-1.75 mb-0 text-[11px] leading-[1.65] text-muted-foreground";
export const SUMMARY_DIVIDER_CLASS = "text-border";
export const META_SEP_CLASS = "text-border max-[520px]:hidden";

export type DetailRange = "1h" | "24h" | "7d";

export type DetailInstance = {
  name: string;
  instance_id: string;
  region: string;
  zone: string;
  os_name: string;
  cpu: number;
  memory_gb: number;
  private_ips: string[];
  public_ips: string[];
  state: string;
};

export type Point = { t: number; v: number };
export type SeriesMap = Record<string, Point[] | undefined>;
export type Row = { t: number } & Partial<Record<Key, number>>;

export const RANGE_LABEL: Record<DetailRange, string> = {
  "1h": "最近 1 小时",
  "24h": "最近 24 小时",
  "7d": "最近 7 天",
};

export const RANGE_STEP: Record<DetailRange, number> = {
  "1h": 60,
  "24h": 300,
  "7d": 3600,
};

export const RANGE_SECONDS: Record<DetailRange, number> = {
  "1h": 3600,
  "24h": 86400,
  "7d": 604800,
};

/** 理论采样点数（含首尾端点），与原型 ranges.count 一致。 */
export const RANGE_EXPECTED: Record<DetailRange, number> = {
  "1h": 61,
  "24h": 289,
  "7d": 169,
};

export const CITY_NAME: Record<string, string> = {
  "ap-guangzhou": "广州",
  "ap-shanghai": "上海",
  "ap-beijing": "北京",
  "ap-chengdu": "成都",
  "ap-nanjing": "南京",
  "ap-chongqing": "重庆",
  "ap-shenzhen": "深圳",
  "ap-hongkong": "香港",
  "ap-taipei": "台北",
  "ap-singapore": "新加坡",
  "ap-tokyo": "东京",
  "ap-seoul": "首尔",
  "ap-mumbai": "孟买",
  "ap-bangkok": "曼谷",
  "ap-jakarta": "雅加达",
  "ap-siliconvalley": "硅谷",
  "ap-frankfurt": "法兰克福",
  "ap-moscow": "莫斯科",
  "ap-toronto": "多伦多",
  "na-ashburn": "弗吉尼亚",
  "na-siliconvalley": "硅谷",
  "eu-frankfurt": "法兰克福",
};

export const META = {
  cpu: { label: "CPU", color: SERIES_COLOR.cpu, unit: "%" },
  mem: { label: "内存", color: SERIES_COLOR.mem, unit: "%" },
  load: { label: "系统负载", color: SERIES_COLOR.load, unit: "" },
  disk_usage: { label: "磁盘", color: SERIES_COLOR.cpu, unit: "%" },
  net_in: { label: "下行", color: SERIES_COLOR.net_in, unit: "Mbps" },
  net_out: { label: "上行", color: SERIES_COLOR.net_out, unit: "Mbps" },
} as const;

export type Key = keyof typeof META;

export const GROUPS: Record<string, Key[]> = {
  overview: ["cpu", "mem"],
  load: ["load"],
  network: ["net_in", "net_out"],
};

export const GROUP_UNIT: Record<string, string> = {
  overview: "资源使用率 / %",
  load: "1 分钟平均负载",
  network: "网络吞吐 / Mbps",
};

export const clock = (t: number, withSeconds = false, timeZone?: string) =>
  formatServerClock(t * 1000, timeZone, withSeconds);

export const dateTime = (t: number, timeZone?: string) =>
  formatServerMonthDayTime(t * 1000, timeZone);

export const MAJOR_STEPS: Record<DetailRange, number[]> = {
  "1h": [300, 600, 900, 1800],
  "24h": [3600, 7200, 10800, 14400, 21600],
  "7d": [21600, 43200, 86400, 172800],
};

export const MINOR_STEPS: Record<DetailRange, number[]> = {
  "1h": [60, 120, 300],
  "24h": [900, 1800, 3600],
  "7d": [7200, 21600, 43200],
};

export function pickStep(span: number, maxCount: number, steps: number[]) {
  for (const step of steps) {
    if (span / step <= maxCount) return step;
  }
  return steps[steps.length - 1];
}

export type AxisTick = {
  t: number;
  major: boolean;
  label: string;
  anchor: "start" | "middle" | "end";
};

/** 按整点对齐的时间刻度。1 小时视图每分钟一格、每 5 分钟标时间。 */
export function buildAxisTicks(
  range: DetailRange,
  from: number,
  to: number,
  plotWidth: number,
  timeZone?: string,
): AxisTick[] {
  const span = Math.max(to - from, 1);
  const labelWidth = range === "1h" ? 46 : range === "7d" ? 44 : 54;
  const budget = Math.max(4, Math.floor(Math.max(plotWidth, 160) / labelWidth));
  const majorStep = pickStep(span, budget, MAJOR_STEPS[range]);
  const minorStep = Math.min(pickStep(span, 80, MINOR_STEPS[range]), majorStep);
  const startStamp = Math.round(from);
  const endStamp = Math.round(to);

  const ticks: AxisTick[] = [];
  const seen = new Set<number>();
  const push = (t: number, major: boolean) => {
    const stamp = Math.round(t);
    if (stamp < startStamp || stamp > endStamp || seen.has(stamp)) return;
    seen.add(stamp);
    ticks.push({ t: stamp, major, label: "", anchor: "middle" });
  };

  const firstMinor = Math.ceil(from / minorStep) * minorStep;
  for (let t = firstMinor; t <= to + 0.5; t += minorStep) {
    const stamp = Math.round(t);
    push(stamp, stamp % majorStep === 0);
  }
  push(from, true);
  push(to, true);
  ticks.sort((a, b) => a.t - b.t);

  const xOf = (t: number) => ((t - from) / span) * plotWidth;
  const gap = range === "7d" ? 36 : labelWidth * 0.86;
  const kept = new Set<number>([startStamp, endStamp]);
  for (const tick of ticks) {
    if (!tick.major || kept.has(tick.t)) continue;
    const x = xOf(tick.t);
    const crowded = [...kept].some((other) => Math.abs(xOf(other) - x) < gap);
    if (!crowded) kept.add(tick.t);
  }

  let lastDate = "";
  return ticks.map((tick) => {
    const md = formatServerMonthDay(tick.t * 1000, timeZone);
    const show = kept.has(tick.t);
    const withDate = show && range !== "1h" && md !== lastDate;
    if (show) lastDate = md;
    const hm = clock(tick.t, false, timeZone);
    let label = "";
    if (show) {
      if (range === "1h") label = hm;
      else if (range === "7d" && majorStep >= 86400) label = md;
      else label = withDate ? `${md} ${hm}` : hm;
    }
    return {
      ...tick,
      major: show,
      label,
      anchor:
        tick.t === startStamp
          ? "start"
          : tick.t === endStamp
            ? "end"
            : "middle",
    };
  });
}

export const fmt = (value: number | null, digits = 1) =>
  value === null || !Number.isFinite(value) ? "—" : value.toFixed(digits);

export const pct = (value: number | null) =>
  value === null ? "—" : `${value.toFixed(1)}%`;

export function statsOf(points: Point[] | undefined) {
  const values = (points ?? []).map((point) => point.v).filter(Number.isFinite);
  if (!values.length) {
    return { latest: null, avg: null, peak: null, min: null, count: 0 };
  }
  return {
    latest: values[values.length - 1],
    avg: values.reduce((sum, value) => sum + value, 0) / values.length,
    peak: Math.max(...values),
    min: Math.min(...values),
    count: values.length,
  };
}

export const ringStroke = 7;
export const ringRadius = 33;
export const ringCircumference = 2 * Math.PI * ringRadius;
