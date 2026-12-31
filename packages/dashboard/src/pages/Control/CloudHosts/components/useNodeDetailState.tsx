import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";

import { useServerTimezone } from "@/hooks/useServerTimezone";
import { ALERT_MIN, TONE, WARN_MIN, healthTone, levelTone } from "../theme";
import {
  CITY_NAME,
  DetailInstance,
  DetailRange,
  GROUPS,
  Key,
  META,
  RANGE_EXPECTED,
  RANGE_SECONDS,
  Row,
  SeriesMap,
  buildAxisTicks,
  fmt,
  pct,
  ringCircumference,
  ringRadius,
  ringStroke,
  statsOf,
} from "./nodeDetailModel";

export function useNodeDetailState({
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
  const zoneNo = instance.zone ? (instance.zone.split("-").pop() ?? "") : "";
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
          className="group relative h-19.5 w-19.5 shrink-0 max-xl:h-18 max-xl:w-18 [&_svg]:h-full [&_svg]:w-full [&_svg]:overflow-visible"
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
              className="stroke-(--ring-track) group-data-[missing=1]:stroke-[#dfe5ed]! group-data-[missing=1]:[stroke-dasharray:3_3]"
              cx="40"
              cy="40"
              r={ringRadius}
              fill="none"
              strokeWidth={ringStroke}
            />
            <circle
              className="stroke-(--ring-color) transition-[stroke-dasharray,opacity] duration-400 ease-in-out"
              cx="40"
              cy="40"
              r={ringRadius}
              fill="none"
              strokeWidth={ringStroke}
              strokeLinecap={rounded ? "round" : "butt"}
              strokeDasharray={`${dash.toFixed(3)} ${(ringCircumference - dash).toFixed(3)}`}
              transform={`rotate(${(-90 + capAngle).toFixed(3)} 40 40)`}
              style={{ opacity: valid && ratio > 0 ? 1 : 0 }}
            />
          </svg>
          <div className="absolute inset-0 flex items-center justify-center gap-px">
            <span className="font-[ui-monospace,SFMono-Regular,Consolas,monospace] text-[17px] leading-[1.15] font-[550] tracking-[-0.6px] text-[#273244] group-data-[missing=1]:text-[#8993a3] max-xl:text-base max-[1100px]:text-[15px]">
              {fmt(value)}
            </span>
            <span className="ml-px text-[10px] tracking-normal text-[#7e899a] group-data-[missing=1]:hidden">
              %
            </span>
          </div>
        </div>
        <div className="flex min-w-0 flex-col items-start gap-1.75 max-xl:gap-1.25">
          <span
            className="rounded-[5px] bg-[#e9f1fb] px-1.5 py-0.5 text-[11px] leading-normal whitespace-nowrap text-[#2f6fb5] data-[tone=alert]:bg-[#fdefef] data-[tone=alert]:text-[#c64756] data-[tone=good]:bg-[#eaf8f1] data-[tone=good]:text-[#138c6b] data-[tone=offline]:bg-[#f0f2f5] data-[tone=offline]:text-[#727b8b] data-[tone=warn]:bg-[#fdf3e8] data-[tone=warn]:text-[#c56a12]"
            data-tone={tone.key}
          >
            {tone.label}
          </span>
          <p className="m-0 text-[11px] leading-[1.6] wrap-anywhere text-[#727b8b] max-[520px]:text-[11px]">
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

  return {
    instance,
    series,
    loading,
    refreshing,
    range,
    onRangeChange,
    onBack,
    timeZone,
    group,
    setGroup,
    hidden,
    setHidden,
    hover,
    setHover,
    copied,
    setCopied,
    width,
    setWidth,
    plotHeight,
    setPlotHeight,
    plotRef,
    rows,
    stats,
    cores,
    perCore,
    cityOf,
    zoneNo,
    privateIp,
    copyText,
    status,
    statusText,
    peakMeanLabel,
    peakMeanTitle,
    statusTone,
    loadTone,
    sampleEnd,
    windowRows,
    activeKeys,
    expected,
    geometry,
    axisTo,
    axisFrom,
    dataSpan,
    axisTicks,
    plotSpan,
    xOf,
    refLine,
    toggleSeries,
    pointed,
    hoverX,
    tooltipLeft,
    sparkPoints,
    networkCeiling,
    ringState,
    ringBlock,
    observations,
    detailRows,
    diskUsage,
  };
}

export type NodeDetailState = ReturnType<typeof useNodeDetailState>;
