import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useServerTimezone } from "@/hooks/useServerTimezone";
import {
  formatServerClock,
  formatServerMonthDayTime,
} from "@/utils/formatMessageTime";
import { Segmented } from "@/ui";
import { X } from "lucide-react";
import {
  Area,
  AreaChart,
  Brush,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { cn } from "@octop/ui";

const WRAP_CLASS =
  "flex w-full flex-col gap-2 [--sc-accent:#ea580c] [--sc-accent-soft:rgba(234,88,12,0.06)] [--sc-muted:#71717a] [--sc-danger:#ef4444] [--sc-mono:var(--font-mono, ui-monospace, 'SFMono-Regular', Consolas, monospace)] dark:[--sc-accent:#ff9f0a] dark:[--sc-accent-soft:rgba(255,159,10,0.1)] dark:[--sc-muted:#a1a1aa] dark:[--sc-danger:#f87171]";
const CHIP_CLASS =
  "inline-flex cursor-pointer items-center gap-1.5 rounded-[3px] border border-border bg-transparent px-2 py-0.5 [font-family:var(--sc-mono)] text-[11px] text-inherit transition-[border-color,opacity] duration-150 ease-in-out hover:border-border";

export type TrendRow = Record<string, number>;

type MetricKey = "cpu" | "mem" | "load" | "net_in" | "net_out";
type MetricKind = "percent" | "number" | "bandwidth";

const SERIES: Record<
  MetricKey,
  { color: string; gradient: string; labelKey: string }
> = {
  cpu: {
    color: "var(--sc-accent)",
    gradient: "trendCpuFill",
    labelKey: "cloud.metricCpu",
  },
  mem: {
    color: "var(--sc-muted)",
    gradient: "trendMemFill",
    labelKey: "cloud.metricMem",
  },
  load: {
    color: "var(--sc-accent)",
    gradient: "trendLoadFill",
    labelKey: "cloud.metricLoad",
  },
  net_in: {
    color: "var(--sc-accent)",
    gradient: "trendNetInFill",
    labelKey: "cloud.metricNetIn",
  },
  net_out: {
    color: "var(--sc-muted)",
    gradient: "trendNetOutFill",
    labelKey: "cloud.metricNetOut",
  },
};

type Group = {
  key: string;
  labelKey: string;
  metrics: MetricKey[];
  kind: MetricKind;
  domain: [number, number | "auto"];
  ticks?: number[];
  threshold?: number;
};

const GROUPS: Group[] = [
  {
    key: "overview",
    labelKey: "cloud.trendGroupOverview",
    metrics: ["cpu", "mem"],
    kind: "percent",
    domain: [0, 100],
    ticks: [0, 25, 50, 75, 100],
    threshold: 80,
  },
  {
    key: "load",
    labelKey: "cloud.trendGroupLoad",
    metrics: ["load"],
    kind: "number",
    domain: [0, "auto"],
  },
  {
    key: "network",
    labelKey: "cloud.trendGroupNetwork",
    metrics: ["net_in", "net_out"],
    kind: "bandwidth",
    domain: [0, "auto"],
  },
];

function formatValue(value: number, kind: MetricKind): string {
  if (!Number.isFinite(value)) return "-";
  if (kind === "percent") return `${value.toFixed(1)}%`;
  if (kind === "bandwidth") {
    if (value >= 1000) return `${(value / 1000).toFixed(2)} Gbps`;
    return `${value.toFixed(1)} Mbps`;
  }
  return value.toFixed(2);
}

function compactTick(value: number, kind: MetricKind): string {
  if (kind === "percent") return `${value}%`;
  if (kind === "bandwidth") {
    return value >= 1000
      ? `${(value / 1000).toFixed(1)}G`
      : `${Math.round(value)}`;
  }
  return `${Math.round(value * 10) / 10}`;
}

function formatTick(
  timestamp: number,
  range: string,
  timeZone?: string,
): string {
  const ms = timestamp * 1000;
  if (range === "1h") return formatServerClock(ms, timeZone);
  return formatServerMonthDayTime(ms, timeZone);
}

function TrendTooltip({
  active,
  payload,
  label,
  range,
  kind,
  timeZone,
}: {
  active?: boolean;
  payload?: Array<{
    dataKey?: string | number;
    name?: string;
    value?: number;
    color?: string;
  }>;
  label?: number;
  range: string;
  kind: MetricKind;
  timeZone?: string;
}) {
  if (!active || !payload?.length) return null;
  return (
    <div className="min-w-[130px] rounded-[4px] border border-border bg-card px-2.5 py-2 [font-family:var(--sc-mono)] text-[11px] shadow-sm">
      <div className="mb-[5px] text-[10px] tracking-[0.04em] opacity-50">
        {formatTick(Number(label), range, timeZone)}
      </div>
      {payload.map((item) => (
        <div
          key={String(item.dataKey)}
          className="flex items-center gap-1.5 leading-[1.9]"
        >
          <span
            className="h-[7px] w-[7px] flex-none rounded-full"
            style={{ background: item.color }}
          />
          <span className="flex-1 opacity-70">{item.name}</span>
          <span className="font-semibold tabular-nums">
            {formatValue(Number(item.value ?? 0), kind)}
          </span>
        </div>
      ))}
    </div>
  );
}

export default function MetricTrendChart({
  data,
  range,
  focusTs = null,
  onClearFocus,
  height = 210,
}: {
  data: TrendRow[];
  range: string;
  focusTs?: number | null;
  onClearFocus?: () => void;
  height?: number;
}) {
  const { t } = useTranslation();
  const timeZone = useServerTimezone();
  const [groupKey, setGroupKey] = useState<string>(GROUPS[0].key);
  const [zoom, setZoom] = useState<{ start: number; end: number } | null>(null);
  const [hidden, setHidden] = useState<MetricKey[]>([]);

  const group = GROUPS.find((item) => item.key === groupKey) ?? GROUPS[0];
  const dataRef = useRef(data);
  dataRef.current = data;

  const maxIndex = Math.max(0, data.length - 1);
  const startIndex = Math.min(Math.max(zoom?.start ?? 0, 0), maxIndex);
  const endIndex = Math.min(Math.max(zoom?.end ?? maxIndex, 0), maxIndex);
  const isZoomed = startIndex > 0 || endIndex < maxIndex;

  useEffect(() => {
    if (focusTs == null) {
      setZoom(null);
      return;
    }
    const rows = dataRef.current;
    if (!rows.length) return;
    let index = rows.findIndex((row) => row.t >= focusTs);
    if (index < 0) index = rows.length - 1;
    const half = 3;
    setZoom({
      start: Math.max(0, index - half),
      end: Math.min(rows.length - 1, index + half),
    });
  }, [focusTs]);

  useEffect(() => {
    setZoom(null);
  }, [groupKey]);

  const hasData = useMemo(
    () =>
      data.some((row) =>
        group.metrics.some((key) => Number.isFinite(row[key])),
      ),
    [data, group.metrics],
  );

  const latestOf = (key: MetricKey): number | null => {
    for (let index = data.length - 1; index >= 0; index -= 1) {
      const value = data[index][key];
      if (Number.isFinite(value)) return value;
    }
    return null;
  };

  const focusLabel = useMemo(() => {
    if (!isZoomed) return "";
    const from = data[startIndex]?.t;
    const to = data[endIndex]?.t;
    if (from == null || to == null) return "";
    return `${formatTick(from, range, timeZone)} – ${formatTick(
      to,
      range,
      timeZone,
    )}`;
  }, [data, startIndex, endIndex, isZoomed, range, timeZone]);

  const toggle = (key: MetricKey) => {
    setHidden((prev) =>
      prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key],
    );
  };

  return (
    <div className={WRAP_CLASS}>
      <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
        <div className="flex items-center gap-2.5 [&_.octop-segmented]:[font-family:var(--sc-mono)] [&_.octop-segmented]:text-[11px]">
          <span className="[font-family:var(--sc-mono)] text-[10px] tracking-[0.14em] whitespace-nowrap uppercase opacity-50">
            {t("cloud.trendTitle")}
          </span>
          <Segmented
            size="small"
            value={groupKey}
            onChange={(value) => setGroupKey(String(value))}
            options={GROUPS.map((item) => ({
              label: t(item.labelKey),
              value: item.key,
            }))}
          />
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {isZoomed ? (
            <button
              type="button"
              className="inline-flex max-w-[190px] cursor-pointer items-center gap-1.5 rounded-[3px] border border-[color-mix(in_srgb,var(--sc-accent)_45%,transparent)] bg-transparent px-2 py-0.5 [font-family:var(--sc-mono)] text-[11px] text-[var(--sc-accent)] hover:bg-[var(--sc-accent-soft)]"
              title={focusLabel}
              onClick={() => {
                setZoom(null);
                onClearFocus?.();
              }}
            >
              <span className="truncate">{focusLabel}</span>
              <X className="flex-none text-[9px]" />
            </button>
          ) : null}
          {group.metrics.map((key) => {
            const meta = SERIES[key];
            const value = latestOf(key);
            const muted = hidden.includes(key);
            return (
              <button
                key={key}
                type="button"
                className={cn(CHIP_CLASS, muted && "opacity-40")}
                onClick={() => toggle(key)}
              >
                <span
                  className="h-[7px] w-[7px] flex-none rounded-full"
                  style={{ background: meta.color }}
                />
                <span className="opacity-65">{t(meta.labelKey)}</span>
                <span className="font-semibold tabular-nums">
                  {value === null ? "-" : formatValue(value, group.kind)}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {hasData ? (
        <ResponsiveContainer width="100%" height={height}>
          <AreaChart
            data={data}
            margin={{ top: 8, right: 8, bottom: 0, left: -14 }}
          >
            <defs>
              {(Object.keys(SERIES) as MetricKey[]).map((key) => (
                <linearGradient
                  key={SERIES[key].gradient}
                  id={SERIES[key].gradient}
                  x1="0"
                  y1="0"
                  x2="0"
                  y2="1"
                >
                  <stop
                    offset="0%"
                    stopColor={SERIES[key].color}
                    stopOpacity={0.32}
                  />
                  <stop
                    offset="70%"
                    stopColor={SERIES[key].color}
                    stopOpacity={0.06}
                  />
                  <stop
                    offset="100%"
                    stopColor={SERIES[key].color}
                    stopOpacity={0}
                  />
                </linearGradient>
              ))}
            </defs>
            <CartesianGrid
              vertical={false}
              stroke="currentColor"
              strokeOpacity={0.07}
              strokeDasharray="4 4"
            />
            <XAxis
              dataKey="t"
              tickFormatter={(value: number) =>
                formatTick(value, range, timeZone)
              }
              tickLine={false}
              axisLine={false}
              fontSize={11}
              tickMargin={8}
              minTickGap={28}
              tickCount={Math.min(6, Math.max(2, data.length))}
            />
            <YAxis
              domain={group.domain}
              ticks={group.ticks}
              tickFormatter={(value: number) => compactTick(value, group.kind)}
              tickLine={false}
              axisLine={false}
              fontSize={11}
              width={46}
            />
            <Tooltip
              content={(props) => (
                <TrendTooltip
                  active={props.active}
                  payload={props.payload as never}
                  label={props.label as number}
                  range={range}
                  kind={group.kind}
                  timeZone={timeZone}
                />
              )}
              cursor={{ stroke: "currentColor", strokeOpacity: 0.15 }}
            />
            {group.threshold != null ? (
              <ReferenceLine
                y={group.threshold}
                stroke="var(--sc-danger)"
                strokeDasharray="5 4"
                strokeOpacity={0.55}
                label={{
                  value: `${group.threshold}%`,
                  position: "insideTopRight",
                  fill: "var(--sc-danger)",
                  fontSize: 10,
                  opacity: 0.8,
                }}
              />
            ) : null}
            {group.metrics.map((key) => (
              <Area
                key={key}
                type="monotone"
                dataKey={key}
                name={t(SERIES[key].labelKey)}
                stroke={SERIES[key].color}
                strokeWidth={2}
                fill={`url(#${SERIES[key].gradient})`}
                dot={false}
                activeDot={{
                  r: 4,
                  strokeWidth: 2,
                  stroke: "var(--background)",
                }}
                hide={hidden.includes(key)}
                connectNulls
              />
            ))}
            {data.length > 4 ? (
              <Brush
                dataKey="t"
                height={22}
                travellerWidth={6}
                stroke="var(--sc-accent)"
                fill="var(--sc-accent-soft)"
                startIndex={startIndex}
                endIndex={endIndex}
                tickFormatter={() => ""}
                onChange={(next: {
                  startIndex?: number;
                  endIndex?: number;
                }) => {
                  const start = Number(next?.startIndex ?? 0);
                  const end = Number(next?.endIndex ?? maxIndex);
                  if (start <= 0 && end >= maxIndex) setZoom(null);
                  else setZoom({ start, end });
                }}
              />
            ) : null}
          </AreaChart>
        </ResponsiveContainer>
      ) : (
        <div className="flex min-h-[120px] items-center justify-center [font-family:var(--sc-mono)] text-[11px] tracking-[0.04em] opacity-50">
          {t("cloud.trendNoData")}
        </div>
      )}
    </div>
  );
}
