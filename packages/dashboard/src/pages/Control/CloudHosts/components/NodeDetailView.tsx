import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import {
  Activity,
  ArrowLeft,
  Check,
  Clock,
  Copy,
  Cpu,
  HardDrive,
  Info,
  MemoryStick,
  Network,
  Server,
  Shield,
  Sparkles,
} from "lucide-react";

import { cn } from "@octop/ui";
import { useServerTimezone } from "@/hooks/useServerTimezone";
import {
  formatServerClock,
  formatServerMonthDay,
  formatServerMonthDayTime,
} from "@/utils/formatMessageTime";
import {
  ALERT_MIN,
  SERIES_COLOR,
  TONE,
  WARN_MIN,
  healthTone,
  levelTone,
} from "../theme";

const MONO_CLASS =
  "[font-family:ui-monospace,SFMono-Regular,Consolas,monospace] tabular-nums";
const DOT_CLASS = "inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-current";
const IP_COPY_CLASS = cn(
  "inline-flex cursor-pointer items-center gap-[5px] rounded-sm border-0 bg-transparent p-0 text-[11px] text-muted-foreground outline-none hover:text-primary focus-visible:ring-[3px] focus-visible:ring-ring/50",
  MONO_CLASS,
);
const SPEC_CHIP_CLASS =
  "rounded-[4px] bg-muted px-[5px] py-px text-[11px] text-muted-foreground";
const SEGMENTED_CLASS =
  "inline-flex gap-0.5 rounded-[7px] border border-border bg-muted p-[3px] whitespace-nowrap";
const SEG_BTN_CLASS =
  "cursor-pointer rounded-[5px] border-0 bg-transparent px-2.5 py-1 text-[11px] leading-[1.65] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50";
const SEG_ACTIVE_CLASS =
  "!bg-background font-semibold !text-foreground shadow-xs";
const KPI_CARD_CLASS =
  "relative flex min-w-0 flex-col overflow-hidden rounded-[9px] border border-border bg-card px-3.5 pt-3 pb-2.5 max-[1280px]:px-[13px] max-[1280px]:pt-3 max-[1280px]:pb-[11px] max-[520px]:rounded-[8px] max-[520px]:p-3";
const KPI_HEAD_CLASS =
  "mb-[5px] flex items-center justify-between text-[11px] text-muted-foreground [&_svg]:text-muted-foreground/75";
const RESOURCE_BODY_CLASS =
  "grid min-h-[78px] grid-cols-[78px_minmax(0,1fr)] items-center gap-3 max-[1280px]:min-h-[72px] max-[1280px]:grid-cols-[72px_minmax(0,1fr)] max-[1280px]:gap-[9px]";
const KPI_STAT_ROW_CLASS =
  "mt-[11px] flex justify-between gap-1.5 border-t border-border pt-2 text-[11px] text-muted-foreground max-[520px]:text-[11px] [&_strong]:ml-0.5 [&_strong]:font-medium [&_strong]:text-foreground/85";
const KPI_UPDATE_CLASS =
  "mt-[5px] flex items-center gap-1 text-[11px] leading-[1.3] text-muted-foreground max-[520px]:text-[11px]";
const KPI_UPDATE_DOT_CLASS = cn(
  DOT_CLASS,
  "h-[3px] w-[3px] text-muted-foreground/70",
);
const PANEL_CLASS =
  "min-w-0 overflow-hidden rounded-[9px] border border-border bg-card";
const MINI_PANEL_CLASS = cn(
  PANEL_CLASS,
  "px-[15px] py-[13px] max-[1280px]:px-[13px] max-[1280px]:py-3",
);
const MINI_HEAD_CLASS =
  "mb-[9px] flex items-center justify-between text-[11px] text-muted-foreground [&_svg]:text-muted-foreground/75";
const MINI_MAIN_CLASS =
  "flex items-baseline justify-between gap-2 text-xs text-muted-foreground max-[520px]:flex-col max-[520px]:items-start max-[520px]:gap-[3px] [&_strong]:[font-family:ui-monospace,SFMono-Regular,Consolas,monospace] [&_strong]:text-base [&_strong]:font-medium [&_strong]:text-foreground";
const MINI_CAPTION_CLASS =
  "mt-[7px] mb-0 text-[11px] leading-[1.65] text-muted-foreground";
const SUMMARY_DIVIDER_CLASS = "text-border";
const META_SEP_CLASS = "text-border max-[520px]:hidden";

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

type Point = { t: number; v: number };
type SeriesMap = Record<string, Point[] | undefined>;
type Row = { t: number } & Partial<Record<Key, number>>;

const RANGE_LABEL: Record<DetailRange, string> = {
  "1h": "最近 1 小时",
  "24h": "最近 24 小时",
  "7d": "最近 7 天",
};

const RANGE_STEP: Record<DetailRange, number> = {
  "1h": 60,
  "24h": 300,
  "7d": 3600,
};

const RANGE_SECONDS: Record<DetailRange, number> = {
  "1h": 3600,
  "24h": 86400,
  "7d": 604800,
};

/** 理论采样点数（含首尾端点），与原型 ranges.count 一致。 */
const RANGE_EXPECTED: Record<DetailRange, number> = {
  "1h": 61,
  "24h": 289,
  "7d": 169,
};

const CITY_NAME: Record<string, string> = {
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

const META = {
  cpu: { label: "CPU", color: SERIES_COLOR.cpu, unit: "%" },
  mem: { label: "内存", color: SERIES_COLOR.mem, unit: "%" },
  load: { label: "系统负载", color: SERIES_COLOR.load, unit: "" },
  disk_usage: { label: "磁盘", color: SERIES_COLOR.cpu, unit: "%" },
  net_in: { label: "下行", color: SERIES_COLOR.net_in, unit: "Mbps" },
  net_out: { label: "上行", color: SERIES_COLOR.net_out, unit: "Mbps" },
} as const;

type Key = keyof typeof META;

const GROUPS: Record<string, Key[]> = {
  overview: ["cpu", "mem"],
  load: ["load"],
  network: ["net_in", "net_out"],
};

const GROUP_UNIT: Record<string, string> = {
  overview: "资源使用率 / %",
  load: "1 分钟平均负载",
  network: "网络吞吐 / Mbps",
};

const clock = (t: number, withSeconds = false, timeZone?: string) =>
  formatServerClock(t * 1000, timeZone, withSeconds);

const dateTime = (t: number, timeZone?: string) =>
  formatServerMonthDayTime(t * 1000, timeZone);

const MAJOR_STEPS: Record<DetailRange, number[]> = {
  "1h": [300, 600, 900, 1800],
  "24h": [3600, 7200, 10800, 14400, 21600],
  "7d": [21600, 43200, 86400, 172800],
};

const MINOR_STEPS: Record<DetailRange, number[]> = {
  "1h": [60, 120, 300],
  "24h": [900, 1800, 3600],
  "7d": [7200, 21600, 43200],
};

function pickStep(span: number, maxCount: number, steps: number[]) {
  for (const step of steps) {
    if (span / step <= maxCount) return step;
  }
  return steps[steps.length - 1];
}

type AxisTick = {
  t: number;
  major: boolean;
  label: string;
  anchor: "start" | "middle" | "end";
};

/** 按整点对齐的时间刻度。1 小时视图每分钟一格、每 5 分钟标时间。 */
function buildAxisTicks(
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

const fmt = (value: number | null, digits = 1) =>
  value === null || !Number.isFinite(value) ? "—" : value.toFixed(digits);

const pct = (value: number | null) =>
  value === null ? "—" : `${value.toFixed(1)}%`;

function statsOf(points: Point[] | undefined) {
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

const ringStroke = 7;
const ringRadius = 33;
const ringCircumference = 2 * Math.PI * ringRadius;

export default function NodeDetailView({
  instance,
  series,
  loading,
  refreshing,
  range,
  onRangeChange,
  onBack,
}: {
  instance: DetailInstance;
  series: SeriesMap;
  loading: boolean;
  /** 屏上已有数据、后台正在拉新点（stale-while-revalidate） */
  refreshing?: boolean;
  range: DetailRange;
  onRangeChange: (value: DetailRange) => void;
  onBack: () => void;
}) {
  const timeZone = useServerTimezone();
  const [group, setGroup] = useState<keyof typeof GROUPS>("overview");
  const [hidden, setHidden] = useState<Key[]>([]);
  const [hover, setHover] = useState<number | null>(null);
  const [copied, setCopied] = useState<"ip" | "id" | null>(null);
  const [width, setWidth] = useState(800);
  const [plotHeight, setPlotHeight] = useState(260);
  const plotRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const element = plotRef.current;
    if (!element) return undefined;
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (!rect) return;
      setWidth(Math.max(300, Math.round(rect.width)));
      setPlotHeight(Math.max(220, Math.round(rect.height)));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const rows = useMemo<Row[]>(() => {
    const map = new Map<number, Row>();
    (Object.keys(META) as Key[]).forEach((key) => {
      for (const point of series[key] ?? []) {
        if (!Number.isFinite(point.v)) continue;
        const row = map.get(point.t) ?? { t: point.t };
        row[key] = point.v;
        map.set(point.t, row);
      }
    });
    return [...map.values()].sort((a, b) => a.t - b.t);
  }, [series]);

  const stats = useMemo(
    () =>
      Object.fromEntries(
        (Object.keys(META) as Key[]).map((key) => [key, statsOf(series[key])]),
      ) as Record<Key, ReturnType<typeof statsOf>>,
    [series],
  );

  const cores = instance.cpu || 1;
  const perCore = stats.load.latest === null ? null : stats.load.latest / cores;
  const cityOf = CITY_NAME[instance.region] ?? instance.region;
  const zoneNo = instance.zone ? instance.zone.split("-").pop() ?? "" : "";
  const privateIp = instance.private_ips[0] || "";

  const copyText = async (value: string, which: "ip" | "id") => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopied(which);
      window.setTimeout(() => setCopied(null), 1600);
    } catch {
      /* 剪贴板不可用时忽略 */
    }
  };

  const status = useMemo(() => {
    if (instance.state === "STOPPED") return "offline" as const;
    if (stats.cpu.latest === null && stats.mem.latest === null)
      return "offline" as const;
    const peak = Math.max(
      stats.cpu.latest ?? 0,
      stats.mem.latest ?? 0,
      stats.disk_usage.latest ?? 0,
    );
    if (peak >= ALERT_MIN) return "critical" as const;
    if (peak >= WARN_MIN) return "warning" as const;
    return "healthy" as const;
  }, [instance.state, stats]);

  const statusText =
    status === "offline"
      ? "离线"
      : status === "critical"
      ? "异常"
      : status === "warning"
      ? "关注"
      : "健康";
  const peakMeanLabel = range === "1h" ? "区间均值" : "峰值均值";
  const peakMeanTitle =
    range === "1h"
      ? "1 分钟粒度。CPU 每个点是该分钟的平均值，再对有效点求平均"
      : "24 小时每个点是 5 分钟内的最大值，7 天每个点是 1 小时内的最大值。这里是这些最大值的平均";
  const statusTone = healthTone(status);

  const loadTone =
    perCore === null
      ? TONE.offline
      : perCore >= 1
      ? TONE.alert
      : perCore >= 0.7
      ? TONE.normal
      : TONE.good;

  const sampleEnd = rows.length ? rows[rows.length - 1].t : null;

  const windowRows = rows;
  const activeKeys = GROUPS[group].filter((key) => !hidden.includes(key));

  const expected = RANGE_EXPECTED[range];

  const geometry = useMemo(() => {
    const height = plotHeight;
    const left = 43;
    const right = width - 15;
    const top = 18;
    const bottom = height - 14;
    let ceiling = 100;
    if (group !== "overview") {
      const values = windowRows.flatMap((row) =>
        activeKeys.map((key) => row[key] ?? 0),
      );
      const max = Math.max(group === "load" ? cores : 1, ...values) * 1.15;
      const scale = 10 ** Math.floor(Math.log10(max || 1));
      ceiling = (Math.ceil((max / scale) * 2) / 2) * scale;
    }
    return { width, height, left, right, top, bottom, ceiling };
  }, [width, plotHeight, group, windowRows, activeKeys, cores]);

  // 横轴始终是所选窗口。新机器只有几个点时，点会落在右侧真实时间上，而不是被拉成一条假的全段曲线。
  const axisTo = sampleEnd ?? Math.floor(Date.now() / 1000);
  const axisFrom = axisTo - RANGE_SECONDS[range];
  const dataSpan = rows.length > 1 ? rows[rows.length - 1].t - rows[0].t : 0;

  const axisTicks = useMemo(
    () =>
      buildAxisTicks(
        range,
        axisFrom,
        axisTo,
        Math.max(1, geometry.right - geometry.left),
        timeZone,
      ),
    [range, axisFrom, axisTo, geometry.right, geometry.left, timeZone],
  );

  const plotSpan = Math.max(axisTo - axisFrom, 1);
  const xOf = (t: number) =>
    axisTo <= axisFrom
      ? geometry.right
      : geometry.left +
        ((t - axisFrom) / plotSpan) * (geometry.right - geometry.left);

  const refLine =
    group === "overview" || group === "load"
      ? {
          value: group === "overview" ? 80 : cores,
          label: group === "overview" ? "80% 参考线" : `${cores} 核参考线`,
          width: group === "overview" ? 76 : 87,
        }
      : null;

  const toggleSeries = (key: Key) => {
    if (!GROUPS[group].includes(key)) return;
    const shown = GROUPS[group].filter((item) => !hidden.includes(item));
    if (shown.length <= 1 && !hidden.includes(key)) return;
    setHidden((prev) =>
      prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key],
    );
  };

  const pointed = hover !== null ? windowRows[hover] : null;

  const hoverX = pointed ? xOf(pointed.t) : null;

  const tooltipLeft = useMemo(() => {
    if (hoverX === null) return 0;
    return Math.min(Math.max(hoverX + 12, 5), Math.max(5, width - 190));
  }, [hoverX, width]);

  const sparkPoints = (key: Key, ceiling: number) => {
    const points = series[key] ?? [];
    if (!points.length) return "";
    return points
      .map((point, index) => {
        const x = (index / Math.max(points.length - 1, 1)) * 220;
        const y = 28 - (point.v / ceiling) * 25;
        return `${index ? "L" : "M"}${x.toFixed(2)} ${y.toFixed(2)}`;
      })
      .join(" ");
  };

  const networkCeiling =
    Math.max(
      1,
      ...(series.net_in ?? []).map((point) => point.v),
      ...(series.net_out ?? []).map((point) => point.v),
    ) * 1.1;

  const ringState = (key: Key) => {
    const value = stats[key].latest;
    const numeric = value ?? 0;
    const valid = value !== null && Number.isFinite(value);
    const tone = levelTone(valid ? numeric : null);
    return { value, numeric, valid, tone };
  };

  const ringBlock = (key: Key, caption: string) => {
    const { value, numeric, valid, tone } = ringState(key);
    const ratio = valid ? Math.max(0, Math.min(100, numeric)) / 100 : 0;
    const occupied = ringCircumference * ratio;
    const rounded = valid && occupied > ringStroke && ratio < 1;
    const dash = rounded ? occupied - ringStroke : occupied;
    const capAngle = rounded ? (ringStroke / 2 / ringCircumference) * 360 : 0;

    return (
      <>
        <div
          className="group relative h-[78px] w-[78px] shrink-0 max-[1280px]:h-[72px] max-[1280px]:w-[72px] [&_svg]:h-full [&_svg]:w-full [&_svg]:overflow-visible"
          data-missing={valid ? undefined : "1"}
          style={
            {
              "--ring-color": tone.stroke,
              "--ring-track": tone.track,
            } as CSSProperties
          }
        >
          <svg viewBox="0 0 80 80" aria-hidden="true">
            <circle
              className="[stroke:var(--ring-track)] group-data-[missing=1]:!stroke-[#dfe5ed] group-data-[missing=1]:[stroke-dasharray:3_3]"
              cx="40"
              cy="40"
              r={ringRadius}
              fill="none"
              strokeWidth={ringStroke}
            />
            <circle
              className="[stroke:var(--ring-color)] transition-[stroke-dasharray,opacity] duration-400 ease-in-out"
              cx="40"
              cy="40"
              r={ringRadius}
              fill="none"
              strokeWidth={ringStroke}
              strokeLinecap={rounded ? "round" : "butt"}
              strokeDasharray={`${dash.toFixed(3)} ${(
                ringCircumference - dash
              ).toFixed(3)}`}
              transform={`rotate(${(-90 + capAngle).toFixed(3)} 40 40)`}
              style={{ opacity: valid && ratio > 0 ? 1 : 0 }}
            />
          </svg>
          <div className="absolute inset-0 flex items-center justify-center gap-px">
            <span className="[font-family:ui-monospace,SFMono-Regular,Consolas,monospace] text-[17px] leading-[1.15] font-[550] tracking-[-0.6px] text-[#273244] group-data-[missing=1]:text-[#8993a3] max-[1280px]:text-base max-[1100px]:text-[15px]">
              {fmt(value)}
            </span>
            <span className="ml-px text-[10px] tracking-normal text-[#7e899a] group-data-[missing=1]:hidden">
              %
            </span>
          </div>
        </div>
        <div className="flex min-w-0 flex-col items-start gap-[7px] max-[1280px]:gap-[5px]">
          <span
            className="rounded-[5px] bg-[#e9f1fb] px-1.5 py-0.5 text-[11px] leading-[1.5] whitespace-nowrap text-[#2f6fb5] data-[tone=alert]:bg-[#fdefef] data-[tone=alert]:text-[#c64756] data-[tone=good]:bg-[#eaf8f1] data-[tone=good]:text-[#138c6b] data-[tone=offline]:bg-[#f0f2f5] data-[tone=offline]:text-[#727b8b] data-[tone=warn]:bg-[#fdf3e8] data-[tone=warn]:text-[#c56a12]"
            data-tone={tone.key}
          >
            {tone.label}
          </span>
          <p className="m-0 text-[11px] leading-[1.6] [overflow-wrap:anywhere] text-[#727b8b] max-[520px]:text-[11px]">
            {caption}
          </p>
        </div>
      </>
    );
  };

  const observations = useMemo(() => {
    if (status === "offline") {
      return [
        ["当前状态", "节点离线或暂无采样，未生成有效序列。", "#a0aabb"],
        ["缺测处理", "CPU / 内存 / 负载不计为 0，也不参与均值。", "#a0aabb"],
        [
          "配置可见",
          `${cores} vCPU · ${instance.memory_gb} GiB 内存为实例配置。`,
          "#a0aabb",
        ],
      ] as const;
    }
    return [
      [
        "区间 CPU 峰值",
        `${pct(stats.cpu.peak)} · ${
          (stats.cpu.peak ?? 0) >= 80
            ? "历史触及 80% 参考线"
            : "历史未触及 80% 参考线"
        }`,
        (stats.cpu.peak ?? 0) >= 80 ? TONE.alert.stroke : TONE.good.stroke,
      ],
      [
        "内存波动",
        `${fmt(
          (stats.mem.peak ?? 0) - (stats.mem.min ?? 0),
        )} 个百分点 · 均值 ${pct(stats.mem.avg)}`,
        TONE.normal.stroke,
      ],
      [
        "当前健康判断",
        `${statusText} · 当前资源最高 ${pct(
          Math.max(
            stats.cpu.latest ?? 0,
            stats.mem.latest ?? 0,
            stats.disk_usage.latest ?? 0,
          ),
        )}`,
        levelTone(
          Math.max(
            stats.cpu.latest ?? 0,
            stats.mem.latest ?? 0,
            stats.disk_usage.latest ?? 0,
          ),
        ).stroke,
      ],
    ] as const;
  }, [status, statusText, stats, cores, instance.memory_gb]);

  const detailRows: Array<[string, string]> = [
    ["地域", instance.region],
    ["可用区", zoneNo ? `${cityOf} ${zoneNo}` : "—"],
    ["私网 IP", privateIp || "—"],
    ["公网 IP", instance.public_ips[0] || "未配置"],
    ["系统", instance.os_name || "—"],
    ["规格", `${cores}c / ${instance.memory_gb} GiB`],
  ];

  const diskUsage = stats.disk_usage.latest;

  return (
    <div className="flex min-w-0 flex-col gap-3.5 pt-1 pb-0.5 text-[#202735] max-[520px]:gap-[11px]">
      <section>
        <div className="mb-[9px] flex items-center justify-between gap-[15px]">
          <div className="flex items-center gap-2 text-[11px] text-[#727b8b]">
            <span>云服务器</span>
            <span className="text-[#bac1cc]">/</span>
            <span>节点监控</span>
          </div>
          <button
            type="button"
            className="flex cursor-pointer items-center gap-[5px] border-0 bg-transparent p-0 text-[11px] whitespace-nowrap text-[#727b8b] hover:text-[#e85d75]"
            onClick={onBack}
          >
            <ArrowLeft size={13} />
            返回节点总览
          </button>
        </div>

        <div className="flex items-center justify-between gap-4 max-[520px]:flex-col max-[520px]:items-start max-[520px]:gap-[11px]">
          <div>
            <div className="flex min-w-0 flex-wrap items-center gap-2.5">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[9px] border border-[#e9ecf1] bg-white text-[#9ba5b6] max-[520px]:h-[29px] max-[520px]:w-[29px] max-[520px]:rounded-[7px]">
                <Server size={20} />
              </span>
              <h1 className="m-0 text-[20px] leading-[1.5] font-[670] tracking-[-0.55px] [overflow-wrap:anywhere] max-[520px]:text-[17px] max-[520px]:tracking-[-0.4px]">
                {instance.name}
              </h1>
              <span
                className="inline-flex items-center gap-[5px] rounded-[5px] px-[7px] py-[3px] text-[11px] leading-[1.55] whitespace-nowrap data-[tone=alert]:bg-[#fdefef] data-[tone=alert]:text-[#c64756] data-[tone=good]:bg-[#eaf8f1] data-[tone=good]:text-[#138c6b] data-[tone=normal]:bg-[#e9f1fb] data-[tone=normal]:text-[#2f6fb5] data-[tone=offline]:bg-[#f0f2f5] data-[tone=offline]:text-[#727b8b] data-[tone=warn]:bg-[#fdf3e8] data-[tone=warn]:text-[#c56a12]"
                data-tone={statusTone.key}
              >
                <i className={DOT_CLASS} />
                {statusText}
              </span>
            </div>
            <div className="mt-1.5 flex flex-col items-start gap-1 text-[11px] text-[#727b8b] max-[520px]:gap-x-[7px] max-[520px]:gap-y-[5px] max-[520px]:leading-[1.9]">
              <div className="flex max-w-full flex-wrap items-center gap-x-2 gap-y-1.5 leading-[1.6]">
                <button
                  type="button"
                  className={IP_COPY_CLASS}
                  onClick={() => void copyText(privateIp, "ip")}
                  title={`复制私网 IP ${privateIp || "—"}`}
                >
                  <span>{privateIp || "—"}</span>
                  {copied === "ip" ? <Check size={12} /> : <Copy size={12} />}
                </button>
                <span className={META_SEP_CLASS}>·</span>
                <button
                  type="button"
                  className={IP_COPY_CLASS}
                  onClick={() => void copyText(instance.instance_id, "id")}
                  title={`复制实例 ID ${instance.instance_id}`}
                >
                  <span>{instance.instance_id}</span>
                  {copied === "id" ? <Check size={12} /> : <Copy size={12} />}
                </button>
              </div>
              <div className="flex max-w-full flex-wrap items-center gap-x-2 gap-y-1.5 leading-[1.6]">
                <span>
                  {cityOf}
                  {zoneNo ? ` · 可用区 ${zoneNo}` : ""}
                </span>
                {instance.os_name ? (
                  <>
                    <span className={META_SEP_CLASS}>·</span>
                    <span className="min-w-0 leading-[1.5] [overflow-wrap:anywhere]">
                      {instance.os_name}
                    </span>
                  </>
                ) : null}
                <span className={SPEC_CHIP_CLASS}>{cores} vCPU</span>
                <span className={SPEC_CHIP_CLASS}>
                  {instance.memory_gb} GiB
                </span>
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-[9px] max-[520px]:w-full max-[520px]:justify-between">
            <span
              className="flex items-center gap-[5px] text-[11px] whitespace-nowrap text-[#149b76] data-[paused=true]:text-[#727b8b]"
              data-paused={status === "offline" ? "true" : "false"}
            >
              <i className={DOT_CLASS} />
              {status === "offline"
                ? "离线 · 无采样"
                : loading
                ? "采集中"
                : refreshing
                ? "刷新中"
                : "实时采样"}
            </span>
            <div className={SEGMENTED_CLASS}>
              {(["1h", "24h", "7d"] as DetailRange[]).map((key) => (
                <button
                  key={key}
                  type="button"
                  className={cn(
                    SEG_BTN_CLASS,
                    key === range && SEG_ACTIVE_CLASS,
                  )}
                  onClick={() => onRangeChange(key)}
                >
                  {key === "1h" ? "近 1h" : key === "24h" ? "近 24h" : "近 7d"}
                </button>
              ))}
            </div>
          </div>
        </div>
      </section>

      <div
        className="flex min-h-[37px] items-center gap-[9px] rounded-[7px] border border-[#dfe9f7] bg-[#f2f7fd] px-[11px] py-2 text-[11px] text-[#55708f] data-[tone=alert]:border-[#f5dfe2] data-[tone=alert]:bg-[#fff1f2] data-[tone=alert]:text-[#b4636e] data-[tone=good]:border-[#d9efe5] data-[tone=good]:bg-[#f0faf6] data-[tone=good]:text-[#3f7f6b] data-[tone=offline]:border-[#e3e7ef] data-[tone=offline]:bg-[#eef1f5] data-[tone=offline]:text-[#727b8b] data-[tone=warn]:border-[#f3e0c8] data-[tone=warn]:bg-[#fff8f0] data-[tone=warn]:text-[#a56a28] max-[780px]:flex-wrap [&_strong]:text-[11px] [&_strong]:font-semibold [&_strong]:whitespace-nowrap [&_strong]:text-[#2f6fb5] data-[tone=alert]:[&_strong]:text-[#c64756] data-[tone=good]:[&_strong]:text-[#138c6b] data-[tone=offline]:[&_strong]:text-[#727b8b] data-[tone=warn]:[&_strong]:text-[#c56a12] [&_svg]:text-[#6f9ad0] data-[tone=alert]:[&_svg]:text-[#d97b86] data-[tone=good]:[&_svg]:text-[#5cae93] data-[tone=offline]:[&_svg]:text-[#a0aabb] data-[tone=warn]:[&_svg]:text-[#e6862a]"
        data-tone={statusTone.key}
      >
        <Shield size={15} />
        <strong>
          {status === "offline"
            ? "节点离线"
            : status === "critical"
            ? "有指标处于高位"
            : status === "warning"
            ? "有指标需关注"
            : "运行稳定"}
        </strong>
        <span className={SUMMARY_DIVIDER_CLASS}>/</span>
        <span>
          {status === "offline"
            ? "缺测不计为 0 · 配置仍可查看"
            : status === "critical"
            ? "当前资源 ≥80% · 查看监控观察"
            : status === "warning"
            ? "当前资源处于 60%–80% · 建议持续观察"
            : "当前资源处于正常区间"}
        </span>
        <span className={SUMMARY_DIVIDER_CLASS}>·</span>
        <span>每 {RANGE_STEP[range]} 秒采样</span>
        <span className="ml-auto whitespace-nowrap">
          采样{" "}
          <span className={MONO_CLASS}>
            {sampleEnd ? clock(sampleEnd, true, timeZone) : "—"}
          </span>
        </span>
        <span className={SUMMARY_DIVIDER_CLASS}>·</span>
        <span
          className="text-[11px] whitespace-nowrap text-[#8ba6c2]"
          title="腾讯云监控数据通常延迟 1~2 分钟；页面每 30 秒自动刷新"
        >
          {refreshing
            ? "正在拉取最新点…"
            : "云监控延迟 1~2 分钟 · 30s 自动刷新"}
        </span>
      </div>

      <section className="grid grid-cols-4 gap-3 max-[1280px]:gap-2.5 max-[780px]:grid-cols-2">
        <article className={KPI_CARD_CLASS}>
          <div className={cn(KPI_HEAD_CLASS, "mb-2.5")}>
            <span>CPU 使用率</span>
            <Cpu size={15} />
          </div>
          <div className={RESOURCE_BODY_CLASS}>
            {ringBlock(
              "cpu",
              status === "offline"
                ? `配置 ${cores} vCPU · 无采样`
                : `${cores} vCPU · 当前占用`,
            )}
          </div>
          <div className={KPI_STAT_ROW_CLASS}>
            <span title={peakMeanTitle}>
              {peakMeanLabel}{" "}
              <strong className={MONO_CLASS}>{pct(stats.cpu.avg)}</strong>
            </span>
            <span>
              峰值 <strong className={MONO_CLASS}>{pct(stats.cpu.peak)}</strong>
            </span>
          </div>
          <div className={KPI_UPDATE_CLASS}>
            <i className={KPI_UPDATE_DOT_CLASS} />
            {sampleEnd
              ? `最新采样 ${clock(sampleEnd, true, timeZone)}`
              : "暂无采样"}
          </div>
        </article>

        <article className={KPI_CARD_CLASS}>
          <div className={cn(KPI_HEAD_CLASS, "mb-2.5")}>
            <span>内存使用率</span>
            <MemoryStick size={15} />
          </div>
          <div className={RESOURCE_BODY_CLASS}>
            {ringBlock(
              "mem",
              stats.mem.latest === null
                ? `— / ${instance.memory_gb} GiB 配置`
                : `${fmt((instance.memory_gb * stats.mem.latest) / 100)} / ${
                    instance.memory_gb
                  } GiB`,
            )}
          </div>
          <div className={KPI_STAT_ROW_CLASS}>
            <span>
              区间均值{" "}
              <strong className={MONO_CLASS}>{pct(stats.mem.avg)}</strong>
            </span>
            <span>
              峰值 <strong className={MONO_CLASS}>{pct(stats.mem.peak)}</strong>
            </span>
          </div>
          <div className={KPI_UPDATE_CLASS}>
            <i className={KPI_UPDATE_DOT_CLASS} />
            {sampleEnd
              ? `最新采样 ${clock(sampleEnd, true, timeZone)}`
              : "暂无采样"}
          </div>
        </article>

        <article className={KPI_CARD_CLASS}>
          <div className={cn(KPI_HEAD_CLASS, "mb-2.5")}>
            <span>磁盘使用率</span>
            <HardDrive size={15} />
          </div>
          <div className={RESOURCE_BODY_CLASS}>
            {ringBlock(
              "disk_usage",
              diskUsage === null ? "暂无磁盘采样" : `已用 ${pct(diskUsage)}`,
            )}
          </div>
          <div className={KPI_STAT_ROW_CLASS}>
            <span
              title={
                range === "1h"
                  ? "每个点是所有磁盘中的最大使用率，再对有效点求平均"
                  : peakMeanTitle
              }
            >
              {peakMeanLabel}{" "}
              <strong className={MONO_CLASS}>
                {pct(stats.disk_usage.avg)}
              </strong>
            </span>
            <span>
              峰值{" "}
              <strong className={MONO_CLASS}>
                {pct(stats.disk_usage.peak)}
              </strong>
            </span>
          </div>
          <div className={KPI_UPDATE_CLASS}>
            <i className={KPI_UPDATE_DOT_CLASS} />
            {sampleEnd
              ? `最新采样 ${clock(sampleEnd, true, timeZone)}`
              : "暂无采样"}
          </div>
        </article>

        <article className={KPI_CARD_CLASS}>
          <div className={KPI_HEAD_CLASS}>
            <span>网络吞吐</span>
            <Network size={15} />
          </div>
          <div className="mt-[5px] grid grid-cols-2 items-baseline gap-[7px] [&>div+div_.net-num]:text-[#4f9580]">
            <div>
              <span
                className={cn(
                  "net-num text-[26px] leading-[1.15] font-[550] tracking-[-1px] text-[#3c7696] max-[1280px]:text-2xl max-[1100px]:text-[22px] max-[520px]:text-[23px]",
                  MONO_CLASS,
                )}
              >
                {fmt(stats.net_in.latest)}
              </span>
              <div className="mt-[3px] text-[11px] text-[#727b8b]">
                ↓ 下行{" "}
                <span className="ml-0 text-[11px] tracking-normal text-[#7e899a]">
                  Mbps
                </span>
              </div>
            </div>
            <div>
              <span
                className={cn(
                  "net-num text-[26px] leading-[1.15] font-[550] tracking-[-1px] text-[#3c7696] max-[1280px]:text-2xl max-[1100px]:text-[22px] max-[520px]:text-[23px]",
                  MONO_CLASS,
                )}
              >
                {fmt(stats.net_out.latest)}
              </span>
              <div className="mt-[3px] text-[11px] text-[#727b8b]">
                ↑ 上行{" "}
                <span className="ml-0 text-[11px] tracking-normal text-[#7e899a]">
                  Mbps
                </span>
              </div>
            </div>
          </div>
          <svg
            className="mt-2.5 h-7 w-full"
            viewBox="0 0 220 30"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            {series.net_in && series.net_in.length > 1 ? (
              <path
                d={`${sparkPoints("net_in", networkCeiling)} L220 30 L0 30Z`}
                fill={META.net_in.color}
                opacity="0.055"
              />
            ) : null}
            {series.net_in?.length ? (
              <path
                d={sparkPoints("net_in", networkCeiling)}
                fill="none"
                stroke={META.net_in.color}
                strokeWidth="1.65"
              />
            ) : null}
            {series.net_out && series.net_out.length > 1 ? (
              <path
                d={`${sparkPoints("net_out", networkCeiling)} L220 30 L0 30Z`}
                fill={META.net_out.color}
                opacity="0.055"
              />
            ) : null}
            {series.net_out?.length ? (
              <path
                d={sparkPoints("net_out", networkCeiling)}
                fill="none"
                stroke={META.net_out.color}
                strokeWidth="1.65"
              />
            ) : null}
          </svg>
          <div className="mt-auto flex justify-between gap-1.5 pt-[7px] text-[11px] text-[#727b8b] max-[520px]:text-[11px] [&_strong]:ml-0.5 [&_strong]:font-medium [&_strong]:text-[#5e6a7d]">
            <span>
              下行峰值{" "}
              <strong className={MONO_CLASS}>{fmt(stats.net_in.peak)}</strong>
            </span>
            <span>
              上行峰值{" "}
              <strong className={MONO_CLASS}>{fmt(stats.net_out.peak)}</strong>
            </span>
          </div>
          <div className="mt-[3px] flex items-center gap-1 text-[11px] leading-[1.3] text-[#727b8b] max-[520px]:text-[11px]">
            <i className={KPI_UPDATE_DOT_CLASS} />
            {sampleEnd
              ? `最新采样 ${clock(sampleEnd, true, timeZone)}`
              : "暂无采样"}
          </div>
        </article>
      </section>

      <div className="grid grid-cols-[minmax(0,1fr)_280px] items-stretch gap-3.5 max-[1280px]:grid-cols-[minmax(0,1fr)_250px] max-[1280px]:gap-3 max-[1100px]:grid-cols-[minmax(0,1fr)_235px] max-[780px]:grid-cols-[minmax(0,1fr)]">
        <section className={cn(PANEL_CLASS, "flex flex-col")}>
          <div className="flex items-start justify-between gap-3 px-[17px] pt-3.5 pb-[9px]">
            <div>
              <h2 className="m-0 flex items-center gap-[7px] text-[13px] font-[650]">
                性能趋势
              </h2>
              <p className="mt-1 mb-0 text-[11px] text-[#727b8b]">
                {RANGE_LABEL[range]} · 每 {RANGE_STEP[range]} 秒采样
              </p>
            </div>
            <div className="flex items-center gap-2">
              <div className={SEGMENTED_CLASS}>
                {(
                  [
                    ["overview", "概览"],
                    ["load", "负载"],
                    ["network", "网络"],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    className={cn(
                      SEG_BTN_CLASS,
                      group === key && SEG_ACTIVE_CLASS,
                    )}
                    onClick={() => setGroup(key)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="flex min-h-7 flex-wrap items-center gap-3.5 px-[17px] pt-0 pb-1.5">
            {GROUPS[group].map((key) => {
              const isHidden = hidden.includes(key);
              return (
                <button
                  key={key}
                  type="button"
                  className={cn(
                    "flex cursor-pointer items-center gap-[5px] border-0 bg-transparent px-0 py-px text-[11px] text-[#667387] [&_strong]:ml-0.5 [&_strong]:[font-family:ui-monospace,SFMono-Regular,Consolas,monospace] [&_strong]:text-[11px] [&_strong]:font-medium [&_strong]:text-[#566375]",
                    isHidden && "opacity-43 [&_strong]:line-through",
                  )}
                  onClick={() => toggleSeries(key)}
                  style={{ "--series-color": META[key].color } as CSSProperties}
                >
                  <i
                    className={cn(
                      "block h-0.5 w-3.5 rounded-[2px] [background:var(--series-color)]",
                      isHidden && "!bg-[#a5adbb]",
                    )}
                  />
                  {META[key].label}
                  <strong>
                    {META[key].unit
                      ? `${fmt(stats[key].latest, key === "load" ? 2 : 1)} ${
                          META[key].unit
                        }`
                      : fmt(stats[key].latest, 2)}
                  </strong>
                </button>
              );
            })}
          </div>

          <div className="flex justify-between gap-2 px-[18px] text-[11px] text-[#727b8b]">
            <span>{GROUP_UNIT[group]}</span>
          </div>

          <div className="mx-3 my-0 flex min-w-0 min-h-[300px] flex-1 touch-pan-y flex-col">
            <div className="relative min-h-[220px] flex-1" ref={plotRef}>
              <svg
                className="block h-full w-full overflow-visible"
                viewBox={`0 0 ${geometry.width} ${geometry.height}`}
                preserveAspectRatio="none"
                role="img"
                aria-label="性能趋势"
                onPointerMove={(event) => {
                  if (!windowRows.length) return;
                  const rect = event.currentTarget.getBoundingClientRect();
                  const x =
                    ((event.clientX - rect.left) /
                      (rect.width || geometry.width)) *
                    geometry.width;
                  if (x < geometry.left || x > geometry.right) {
                    setHover(null);
                    return;
                  }
                  const ratio =
                    (x - geometry.left) / (geometry.right - geometry.left);
                  const stamp = axisFrom + ratio * plotSpan;
                  let nearest = 0;
                  let best = Number.POSITIVE_INFINITY;
                  windowRows.forEach((row, index) => {
                    const distance = Math.abs(row.t - stamp);
                    if (distance < best) {
                      best = distance;
                      nearest = index;
                    }
                  });
                  setHover(nearest);
                }}
                onPointerLeave={() => setHover(null)}
              >
                <defs>
                  {activeKeys.map((key) => (
                    <linearGradient
                      key={key}
                      id={`detail-fill-${key}`}
                      x1="0"
                      y1="0"
                      x2="0"
                      y2="1"
                    >
                      <stop stopColor={META[key].color} stopOpacity="0.12" />
                      <stop
                        offset="1"
                        stopColor={META[key].color}
                        stopOpacity="0"
                      />
                    </linearGradient>
                  ))}
                </defs>

                {[0, 25, 50, 75, 100].map((step) => {
                  const value = (geometry.ceiling * step) / 100;
                  const y =
                    geometry.bottom -
                    (value / geometry.ceiling) *
                      (geometry.bottom - geometry.top);
                  return (
                    <g key={step}>
                      <line
                        x1={geometry.left}
                        y1={y}
                        x2={geometry.right}
                        y2={y}
                        stroke="#edf0f4"
                        strokeDasharray="3 4"
                      />
                      <text
                        x={geometry.left - 10}
                        y={y + 4}
                        textAnchor="end"
                        fill="#727b8b"
                        fontSize="11"
                      >
                        {group === "overview"
                          ? Math.round(value)
                          : value < 1
                          ? value.toFixed(2)
                          : value.toFixed(1)}
                      </text>
                    </g>
                  );
                })}

                {refLine ? (
                  <g>
                    <line
                      x1={geometry.left}
                      y1={
                        geometry.bottom -
                        (refLine.value / geometry.ceiling) *
                          (geometry.bottom - geometry.top)
                      }
                      x2={geometry.right}
                      y2={
                        geometry.bottom -
                        (refLine.value / geometry.ceiling) *
                          (geometry.bottom - geometry.top)
                      }
                      stroke="#d99179"
                      strokeOpacity="0.65"
                      strokeDasharray="5 4"
                    />
                    <rect
                      x={geometry.right - refLine.width}
                      y={
                        geometry.bottom -
                        (refLine.value / geometry.ceiling) *
                          (geometry.bottom - geometry.top) -
                        16
                      }
                      width={refLine.width}
                      height="15"
                      fill="#fff"
                      opacity="0.9"
                    />
                    <text
                      x={geometry.right}
                      y={
                        geometry.bottom -
                        (refLine.value / geometry.ceiling) *
                          (geometry.bottom - geometry.top) -
                        5
                      }
                      textAnchor="end"
                      fill="#b77b66"
                      fontSize="11"
                    >
                      {refLine.label}
                    </text>
                  </g>
                ) : null}

                {axisTicks.map((tick) => {
                  if (!tick.major || tick.anchor !== "middle") return null;
                  const x = xOf(tick.t);
                  return (
                    <line
                      key={`grid-${tick.t}`}
                      x1={x}
                      y1={geometry.top}
                      x2={x}
                      y2={geometry.bottom}
                      stroke="#f3f5f8"
                    />
                  );
                })}

                {[...activeKeys].reverse().map((key) => {
                  const valid = windowRows.filter(
                    (row) => typeof row[key] === "number",
                  );
                  if (!valid.length) return null;
                  const path = valid
                    .map((row, index) => {
                      const x = xOf(row.t);
                      const y =
                        geometry.bottom -
                        ((row[key] as number) / geometry.ceiling) *
                          (geometry.bottom - geometry.top);
                      return `${index ? "L" : "M"}${x.toFixed(2)} ${y.toFixed(
                        2,
                      )}`;
                    })
                    .join(" ");
                  const lastRow = valid[valid.length - 1];
                  const last = lastRow[key] as number;
                  const lastX = xOf(lastRow.t);
                  const lastY =
                    geometry.bottom -
                    (last / geometry.ceiling) *
                      (geometry.bottom - geometry.top);
                  return (
                    <g key={key}>
                      {valid.length > 1 ? (
                        <path
                          d={`${path} L${lastX.toFixed(2)} ${
                            geometry.bottom
                          } L${xOf(valid[0].t).toFixed(2)} ${geometry.bottom}Z`}
                          fill={`url(#detail-fill-${key})`}
                        />
                      ) : null}
                      <path
                        d={path}
                        fill="none"
                        stroke={META[key].color}
                        strokeWidth="1.8"
                        strokeLinejoin="round"
                        strokeLinecap="round"
                      />
                      <circle
                        cx={lastX}
                        cy={lastY}
                        r="3"
                        fill={META[key].color}
                        stroke="#fff"
                        strokeWidth="1.5"
                      />
                    </g>
                  );
                })}

                {hoverX !== null && pointed ? (
                  <g>
                    <line
                      x1={hoverX}
                      y1={geometry.top}
                      x2={hoverX}
                      y2={geometry.bottom}
                      stroke="#b7c1ce"
                      strokeDasharray="3 3"
                    />
                    {activeKeys.map((key) => {
                      const value = pointed[key];
                      if (typeof value !== "number") return null;
                      return (
                        <circle
                          key={key}
                          cx={hoverX}
                          cy={
                            geometry.bottom -
                            (value / geometry.ceiling) *
                              (geometry.bottom - geometry.top)
                          }
                          r="3.5"
                          fill={META[key].color}
                          stroke="#fff"
                          strokeWidth="1.7"
                        />
                      );
                    })}
                  </g>
                ) : null}
              </svg>

              {!windowRows.length && !loading ? (
                <div className="pointer-events-none absolute inset-[8px_16px_8px_48px] flex flex-col items-center justify-center gap-[7px] bg-[#ffffff80] text-xs text-[#727b8b] [&_small]:text-[11px] [&_svg]:text-[#a7b0be]">
                  <Activity size={24} />
                  <span>
                    {status === "offline"
                      ? "节点离线 · 暂无历史采样"
                      : `${RANGE_LABEL[range]}还没有采样点`}
                  </span>
                  <small>
                    {status === "offline"
                      ? "缺测不记为 0，配置仍可查看"
                      : "云监控还没积累到这个粒度，缺测不会画成 0"}
                  </small>
                </div>
              ) : null}

              {windowRows.length &&
              (rows.length < 2 || dataSpan < RANGE_SECONDS[range] * 0.75) ? (
                <div className="pointer-events-none absolute right-4 bottom-2.5 left-[52px] z-[2] rounded-[6px] border border-[#e6ebf2] bg-[#f8fafce6] px-2.5 py-2 text-xs leading-[1.5] text-[#5c6b80]">
                  {rows.length < 2
                    ? `云监控在${RANGE_LABEL[range]}里只返回了 1 个采样点（${
                        range === "1h"
                          ? clock(rows[0].t, false, timeZone)
                          : dateTime(rows[0].t, timeZone)
                      }）。至少要有两个时间点才能连成线。`
                    : `已有 ${rows.length} 个采样点，只覆盖 ${
                        dataSpan < 3600
                          ? `${Math.max(1, Math.round(dataSpan / 60))} 分钟`
                          : dataSpan < 86400
                          ? `${Math.max(1, Math.round(dataSpan / 3600))} 小时`
                          : `${Math.max(1, Math.round(dataSpan / 86400))} 天`
                      }（${
                        range === "1h"
                          ? clock(rows[0].t, false, timeZone)
                          : dateTime(rows[0].t, timeZone)
                      }–${
                        range === "1h"
                          ? clock(rows[rows.length - 1].t, false, timeZone)
                          : dateTime(rows[rows.length - 1].t, timeZone)
                      }）。更早的时段没有数据，所以还不是完整曲线。`}
                </div>
              ) : null}

              {hover !== null && pointed ? (
                <div
                  className="pointer-events-none absolute top-[29px] z-[5] min-w-[158px] rounded-[7px] border border-[#e6eaf0] bg-white px-3 py-2.5 text-[11px] leading-[1.7] text-[#667387] shadow-[0_8px_24px_#15223c12]"
                  style={{ left: tooltipLeft }}
                >
                  <div className="mb-[5px] border-b border-[#f0f2f5] pb-1.5 text-[11px] text-[#727b8b]">
                    {dateTime(pointed.t, timeZone)} · 实时采样
                  </div>
                  {activeKeys.map((key) => (
                    <div
                      key={key}
                      className="flex items-center gap-[7px] [&_strong]:ml-auto [&_strong]:pl-[17px] [&_strong]:[font-family:ui-monospace,SFMono-Regular,Consolas,monospace] [&_strong]:text-[11px] [&_strong]:font-semibold [&_strong]:text-[#354050]"
                    >
                      <i
                        className={cn(DOT_CLASS, "h-[5px] w-[5px]")}
                        style={{ color: META[key].color }}
                      />
                      {META[key].label}
                      <strong>
                        {typeof pointed[key] === "number"
                          ? `${fmt(
                              pointed[key] as number,
                              key === "load" ? 2 : 1,
                            )} ${META[key].unit}`
                          : "—"}
                      </strong>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
            {axisTicks.length ? (
              <div className="pointer-events-none relative mx-0 mt-0 mb-2 h-[38px] flex-none border-t border-[#e6ebf2]">
                {axisTicks.map((tick) => (
                  <span
                    key={tick.t}
                    className={cn(
                      "absolute top-0 h-[5px] w-px bg-[#d7dee8]",
                      tick.major && "!h-[9px] !bg-[#b7c0cc]",
                    )}
                    style={{ left: xOf(tick.t) }}
                  >
                    {tick.label ? (
                      <span
                        className="absolute top-3 text-[11px] leading-none whitespace-nowrap text-[#727b8b] data-[anchor=end]:right-0 data-[anchor=middle]:left-0 data-[anchor=middle]:-translate-x-1/2 data-[anchor=start]:left-0"
                        data-anchor={tick.anchor}
                      >
                        {tick.label}
                      </span>
                    ) : null}
                  </span>
                ))}
              </div>
            ) : null}
          </div>
        </section>

        <aside className={PANEL_CLASS}>
          <div className="flex items-start justify-between gap-3 px-[17px] pt-3.5 pb-[9px]">
            <h2 className="m-0 flex items-center gap-[7px] text-[13px] font-[650]">
              节点信息与负载
            </h2>
            <Info size={15} />
          </div>

          <div
            className="mx-[17px] mt-0 mb-3 rounded-[7px] border border-[#edf0f5] bg-[#f8fafc] px-3 py-2.5"
            title="腾讯云监控的 1 分钟平均负载（CpuLoadavg），与 Linux load average 相同，不是 CPU 使用率。每核负载 = 该值 ÷ vCPU 数，接近 1 表示单核已经排满。"
          >
            <div className="flex justify-between text-[11px] text-[#727b8b]">
              <span>系统负载</span>
            </div>
            <div className="mt-1.5 flex items-center justify-between gap-2">
              <strong className="[font-family:ui-monospace,SFMono-Regular,Consolas,monospace] text-[27px] leading-[1.1] font-medium tracking-[-1px] text-[#344355]">
                {fmt(stats.load.latest, 2)}
              </strong>
              <div className="text-right text-[11px] text-[#727b8b] [&_strong]:mb-0.5 [&_strong]:block [&_strong]:[font-family:ui-monospace,SFMono-Regular,Consolas,monospace] [&_strong]:text-[13px] [&_strong]:text-[#4e647b]">
                <strong>{fmt(perCore, 2)}</strong>
                <span>每核负载 / {cores} 核</span>
              </div>
            </div>
            <div className="mt-2 h-[3px] overflow-hidden rounded-[4px] bg-[#e7edf3] [&>span]:block [&>span]:h-full [&>span]:rounded-[4px] [&>span]:bg-[#4a86d8]">
              <span
                style={{
                  width: `${
                    perCore === null
                      ? 0
                      : Math.min(100, Math.max(0, perCore * 100))
                  }%`,
                  background: loadTone.stroke,
                }}
              />
            </div>
            <div className="mt-1.5 text-[11px] leading-[1.45] text-[#727b8b]">
              {perCore === null
                ? "离线 · 无有效负载采样"
                : `腾讯云 1 分钟平均负载 · 每核 ${fmt(perCore, 2)} = ${fmt(
                    stats.load.latest,
                    2,
                  )} ÷ ${cores} 核`}
            </div>
          </div>

          <dl className="m-0 flex flex-col gap-[7px] px-[17px] pt-0 pb-3">
            {detailRows.map(([label, value]) => (
              <div
                key={label}
                className="grid grid-cols-[54px_minmax(0,1fr)] items-baseline gap-[7px] text-[11px] max-[520px]:grid-cols-[67px_minmax(0,1fr)] [&_dd]:m-0 [&_dd]:text-right [&_dd]:[overflow-wrap:anywhere] [&_dd]:text-[#576578] [&_dt]:text-[#727b8b]"
              >
                <dt>{label}</dt>
                <dd
                  className={
                    label === "地域" || label === "私网 IP" ? MONO_CLASS : ""
                  }
                >
                  {value}
                </dd>
              </div>
            ))}
          </dl>

          <div className="mx-[17px] my-0 h-px bg-[#e9ecf1]" />

          <div className="flex-1 px-[17px] py-3 [&_h3]:mt-0 [&_h3]:mb-2 [&_h3]:flex [&_h3]:items-center [&_h3]:gap-1.5 [&_h3]:text-[11px] [&_h3]:font-[650] [&_h3_svg]:text-[#9ba6b6]">
            <h3>
              <Sparkles size={14} />
              监控观察
              <span className="font-normal text-[#727b8b]">· 规则计算</span>
            </h3>
            {observations.map(([title, text, color]) => (
              <div
                key={title}
                className="mt-[7px] flex items-start gap-[7px] text-[11px] leading-[1.6] text-[#727b8b] [&_strong]:font-[550] [&_strong]:text-[#566578]"
              >
                <i
                  className={cn(DOT_CLASS, "mt-[7px] h-1 w-1")}
                  style={{ color }}
                />
                <div>
                  <strong>{title}</strong>
                  <br />
                  {text}
                </div>
              </div>
            ))}
          </div>
        </aside>
      </div>

      <div className="grid grid-cols-[1.15fr_1fr_1fr] gap-3 max-[1280px]:gap-2.5 max-[1100px]:grid-cols-2 max-[1100px]:[&>section:last-child]:col-span-full max-[1000px]:grid-cols-[1.1fr_1fr_1fr] max-[1000px]:[&>section:last-child]:col-auto max-[780px]:grid-cols-2 max-[780px]:[&>section:last-child]:col-span-full">
        <section className={MINI_PANEL_CLASS}>
          <div className={MINI_HEAD_CLASS}>
            <span>磁盘使用情况</span>
            <HardDrive size={14} />
          </div>
          <div className={MINI_MAIN_CLASS}>
            <strong>{diskUsage === null ? "—" : `${fmt(diskUsage)}%`}</strong>
            <span>
              {diskUsage === null
                ? "离线 · 无采样"
                : `剩余 ${pct(100 - diskUsage)}`}
            </span>
          </div>
          <div className="mt-[11px] h-[3px] overflow-hidden rounded-[4px] bg-[#eff1f5] [&>span]:block [&>span]:h-full [&>span]:rounded-[4px] [&>span]:bg-[#4a86d8]">
            <span
              style={{
                width: `${diskUsage === null ? 0 : Math.min(100, diskUsage)}%`,
                background: levelTone(diskUsage).stroke,
              }}
            />
          </div>
          <p className={MINI_CAPTION_CLASS}>
            {diskUsage === null ? "缺测不记为 0" : "磁盘使用率取自监控采样"}
          </p>
        </section>

        <section className={MINI_PANEL_CLASS}>
          <div className={MINI_HEAD_CLASS}>
            <span>采样与统计口径</span>
            <Clock size={14} />
          </div>
          <div className={MINI_MAIN_CLASS}>
            <strong>
              {rows.length} / {expected}
            </strong>
            <span>每 {RANGE_STEP[range]} 秒 / 点</span>
          </div>
          <p className={MINI_CAPTION_CLASS}>
            {status === "offline"
              ? "0 个有效点 · 缺测不记为 0"
              : "含首尾端点 · 聚焦不改变 KPI"}
          </p>
        </section>

        <section className={MINI_PANEL_CLASS}>
          <div className={MINI_HEAD_CLASS}>
            <span>最近采样事件</span>
            <span className="rounded-[5px] bg-[#f4f5f7] px-[7px] py-[3px] text-[11px] font-normal whitespace-nowrap text-[#727b8b]">
              实时
            </span>
          </div>
          <div className="flex items-start gap-[7px] text-[11px] leading-[1.65] text-[#727b8b] [&_p]:mt-0.5 [&_p]:mb-0 [&_p]:text-[11px] [&_strong]:text-xs [&_strong]:font-[550] [&_strong]:text-[#526077] [&_time]:mt-[3px] [&_time]:block [&_time]:text-[11px]">
            <i
              className={cn(DOT_CLASS, "mt-1.5 h-1 w-1")}
              style={{ color: statusTone.stroke }}
            />
            <div>
              <strong>
                {status === "offline"
                  ? "节点离线 · 缺少采样"
                  : status === "critical"
                  ? "当前资源高位"
                  : status === "warning"
                  ? "当前资源需关注"
                  : "节点指标正常"}
              </strong>
              <p>
                {status === "offline"
                  ? "该节点暂无监控采样。"
                  : status === "critical"
                  ? "当前 CPU / 内存 / 磁盘至少一项 ≥80%"
                  : status === "warning"
                  ? "当前有指标处于 60%–80%"
                  : "当前采样未达到 60%"}
              </p>
              <time className={MONO_CLASS}>
                {sampleEnd
                  ? `${dateTime(sampleEnd, timeZone)} · 实时采样`
                  : "—"}
              </time>
            </div>
          </div>
        </section>
      </div>

      <footer className="flex flex-wrap items-center gap-1.5 px-0 pt-px pb-0.5 text-[11px] leading-[1.8] text-[#727b8b]">
        <i className={cn(DOT_CLASS, "h-1 w-1 text-[#98a6b9]")} />
        <span>
          {range} / {rows.length} 个端点
        </span>
        <span className="ml-auto inline-flex items-center gap-1 max-[520px]:ml-0 max-[520px]:w-full">
          <Copy size={11} /> 数据来自腾讯云监控
        </span>
      </footer>
    </div>
  );
}
