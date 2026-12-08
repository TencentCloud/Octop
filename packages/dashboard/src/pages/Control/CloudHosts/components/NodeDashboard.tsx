import { useMemo, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { levelTone, TONE } from "../theme";

export const NODE_DASH_CLASSES = {
  dash: "mb-3.5 flex flex-col gap-2.5 [--nd-green:#10b981] [--nd-mono:var(--font-mono, ui-monospace, 'SFMono-Regular', Consolas, monospace)] [--nd-orange:#ea580c] [--nd-red:#df5665] [--nd-track:rgba(120,120,128,0.14)] [animation:cloudDashIn_0.24s_ease_both] motion-reduce:animate-none dark:[--nd-track:rgba(120,120,128,0.32)]",
  hero: "rounded-[10px] border border-border bg-card px-[18px] pt-4 pb-3.5 shadow-[0_2px_4px_rgba(25,34,56,0.02)]",
  heroTop: "flex items-start justify-between gap-3",
  heroFigure: "flex items-baseline gap-1",
  heroValue:
    "text-[34px] leading-[1.15] font-semibold tracking-[-0.04em] tabular-nums",
  heroUnit: "text-xs font-medium tracking-normal opacity-50",
  heroTag:
    "rounded-[3px] border border-border px-2 py-0.5 [font-family:var(--nd-mono)] text-[10px] tracking-[0.1em] whitespace-nowrap uppercase opacity-45",
  bars: "my-3.5 flex h-12 items-end gap-[3px]",
  bar: "min-w-[2px] flex-1 rounded-[2px] transition-[height] duration-300 ease-in-out",
  barsEmpty: "my-4 h-11 rounded-[4px] bg-muted",
  heroMeta:
    "grid grid-cols-4 gap-2.5 border-t border-border pt-3.5",
  grid: "grid grid-cols-2 gap-3 max-[900px]:grid-cols-1",
  card: "flex flex-col gap-3 rounded-[10px] border border-border bg-card px-4 py-3.5 shadow-[0_2px_4px_rgba(25,34,56,0.02)]",
  cardLabel:
    "[font-family:var(--nd-mono)] text-[10px] tracking-[0.1em] uppercase opacity-45",
  cardBody: "flex items-center gap-[22px]",
  netArrow: "text-[15px] opacity-70",
  readouts: "flex min-w-0 flex-col gap-2",
} as const;

export type Point = { t: number; v: number };
export type Series = Record<string, Point[]>;

function finite(points: Point[]): number[] {
  return points
    .map((point) => point.v)
    .filter((value) => Number.isFinite(value));
}

function latestOf(points: Point[]): number | null {
  for (let index = points.length - 1; index >= 0; index -= 1) {
    if (Number.isFinite(points[index].v)) return points[index].v;
  }
  return null;
}

function averageOf(values: number[]): number | null {
  if (!values.length) return null;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

/** 资源占用 0–100：<40 绿、40–59 蓝、60–79 橙、≥80 红。缺测为灰。 */
export function percentTone(value: number | null | undefined): string {
  return levelTone(value).stroke;
}

/** 每核负载：满 1 为红，0.7 起为蓝，缺测为灰。与节点详情一致。 */
export function loadTone(perCore: number | null | undefined): string {
  if (perCore == null || !Number.isFinite(perCore)) return TONE.offline.stroke;
  if (perCore >= 1) return TONE.alert.stroke;
  if (perCore >= 0.7) return TONE.normal.stroke;
  return TONE.good.stroke;
}

export function Gauge({
  ratio,
  color,
  size = 66,
  stroke = 7,
  children,
}: {
  ratio: number;
  color: string;
  size?: number;
  stroke?: number;
  children?: ReactNode;
}) {
  const clamped = Math.max(0, Math.min(1, ratio));
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  return (
    <div className="relative flex-none" style={{ width: size, height: size }}>
      <svg width={size} height={size} aria-hidden="true">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="var(--nd-track)"
          strokeWidth={stroke}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={color}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={`${circumference * clamped} ${circumference}`}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
          style={{ transition: "stroke-dasharray 0.4s ease" }}
        />
      </svg>
      <div className="absolute inset-0 flex items-center justify-center text-[13px] font-semibold tabular-nums">
        {children}
      </div>
    </div>
  );
}

/** Signature ServerCat detail: dense bars, one per sample, height + tone = load. */
function LoadBars({ points, max }: { points: Point[]; max: number }) {
  const recent = useMemo(() => points.slice(-90), [points]);
  if (!recent.length) return <div className={NODE_DASH_CLASSES.barsEmpty} />;
  return (
    <div className={NODE_DASH_CLASSES.bars}>
      {recent.map((point) => {
        const ratio = Math.max(0, Math.min(1, point.v / max));
        return (
          <span
            key={point.t}
            className={NODE_DASH_CLASSES.bar}
            style={{
              height: `${Math.max(8, ratio * 100)}%`,
              background: percentTone(point.v),
              opacity: 0.4 + ratio * 0.6,
            }}
          />
        );
      })}
    </div>
  );
}

export function Meta({
  label,
  value,
  tone,
}: {
  label: string;
  value: ReactNode;
  tone?: string;
}) {
  return (
    <div className="flex flex-col gap-[3px]">
      <span className="flex items-center gap-[5px] [font-family:var(--nd-mono)] text-[10px] tracking-[0.1em] uppercase opacity-45">
        {tone ? (
          <i
            className="inline-block h-[5px] w-[5px] flex-none rounded-[1px]"
            style={{ background: tone }}
          />
        ) : null}
        {label}
      </span>
      <span className="text-[15px] font-semibold tabular-nums">{value}</span>
    </div>
  );
}

export function Readout({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-px">
      <span className="[font-family:var(--nd-mono)] text-[9px] tracking-[0.08em] uppercase opacity-40">
        {label}
      </span>
      <span className="text-sm font-semibold whitespace-nowrap tabular-nums">
        {value}
      </span>
    </div>
  );
}

export default function NodeDashboard({
  series,
  cores,
}: {
  series: Series;
  cores: number;
}) {
  const { t } = useTranslation();

  const cpu = series.cpu ?? [];
  const mem = series.mem ?? [];
  const load = series.load ?? [];
  const disk = series.disk_usage ?? [];
  const netIn = series.net_in ?? [];
  const netOut = series.net_out ?? [];

  const cpuValues = finite(cpu);
  const memValues = finite(mem);
  const diskValues = finite(disk);
  const netValues = [...finite(netIn), ...finite(netOut)];

  const cpuLatest = latestOf(cpu);
  const memLatest = latestOf(mem);
  const loadLatest = latestOf(load);
  const diskLatest = latestOf(disk);
  const netInLatest = latestOf(netIn);
  const netOutLatest = latestOf(netOut);

  const cpuPeak = cpuValues.length ? Math.max(...cpuValues) : null;
  const memPeak = memValues.length ? Math.max(...memValues) : null;
  const diskPeak = diskValues.length ? Math.max(...diskValues) : null;
  const netPeak = netValues.length ? Math.max(...netValues) : null;

  const coreCount = cores > 0 ? cores : 1;
  const loadRatio = loadLatest === null ? 0 : loadLatest / coreCount;

  const formatNet = (value: number | null): string => {
    if (value === null) return "—";
    if (value >= 1000) return `${(value / 1000).toFixed(2)} G`;
    return `${value.toFixed(value >= 10 ? 0 : 1)} M`;
  };

  return (
    <div className={NODE_DASH_CLASSES.dash}>
      <section className={NODE_DASH_CLASSES.hero}>
        <div className={NODE_DASH_CLASSES.heroTop}>
          <div className={NODE_DASH_CLASSES.heroFigure}>
            <span className={NODE_DASH_CLASSES.heroValue}>
              {cpuLatest === null ? "—" : cpuLatest.toFixed(0)}
            </span>
            <span className={NODE_DASH_CLASSES.heroUnit}>%</span>
          </div>
          <span className={NODE_DASH_CLASSES.heroTag}>
            {t("cloud.metricCpu")}
          </span>
        </div>

        <LoadBars points={cpu} max={100} />

        <div className={NODE_DASH_CLASSES.heroMeta}>
          <Meta
            label={t("cloud.nodeCores")}
            value={coreCount}
            tone="var(--nd-green)"
          />
          <Meta
            label={t("cloud.kpiPeak")}
            value={cpuPeak === null ? "—" : `${cpuPeak.toFixed(0)}%`}
            tone="var(--nd-red)"
          />
          <Meta
            label={t("cloud.kpiAverage")}
            value={
              averageOf(cpuValues) === null
                ? "—"
                : `${averageOf(cpuValues)!.toFixed(0)}%`
            }
            tone="var(--nd-orange)"
          />
          <Meta
            label={t("cloud.kpiSamples")}
            value={cpuValues.length}
            tone="var(--nd-track)"
          />
        </div>
      </section>

      <div className={NODE_DASH_CLASSES.grid}>
        <section className={NODE_DASH_CLASSES.card}>
          <span className={NODE_DASH_CLASSES.cardLabel}>
            {t("cloud.metricMem")}
          </span>
          <div className={NODE_DASH_CLASSES.cardBody}>
            <Gauge
              ratio={memLatest == null ? 0 : memLatest / 100}
              color={percentTone(memLatest)}
            >
              {memLatest === null ? "—" : `${memLatest.toFixed(0)}%`}
            </Gauge>
            <div className={NODE_DASH_CLASSES.readouts}>
              <Readout
                label={t("cloud.kpiAverage")}
                value={
                  averageOf(memValues) === null
                    ? "—"
                    : `${averageOf(memValues)!.toFixed(1)}%`
                }
              />
              <Readout
                label={t("cloud.kpiPeak")}
                value={memPeak === null ? "—" : `${memPeak.toFixed(1)}%`}
              />
            </div>
          </div>
        </section>

        <section className={NODE_DASH_CLASSES.card}>
          <span className={NODE_DASH_CLASSES.cardLabel}>
            {t("cloud.metricLoad")}
          </span>
          <div className={NODE_DASH_CLASSES.cardBody}>
            <Gauge
              ratio={loadLatest == null ? 0 : Math.min(1, loadRatio)}
              color={loadTone(loadLatest == null ? null : loadRatio)}
            >
              {loadLatest === null ? "—" : loadLatest.toFixed(2)}
            </Gauge>
            <div className={NODE_DASH_CLASSES.readouts}>
              <Readout label={t("cloud.nodeCores")} value={`${coreCount}`} />
              <Readout
                label={t("cloud.nodePerCore")}
                value={loadLatest === null ? "—" : loadRatio.toFixed(2)}
              />
            </div>
          </div>
        </section>

        <section className={NODE_DASH_CLASSES.card}>
          <span className={NODE_DASH_CLASSES.cardLabel}>
            {t("cloud.metricDisk")}
          </span>
          <div className={NODE_DASH_CLASSES.cardBody}>
            <Gauge
              ratio={diskLatest == null ? 0 : diskLatest / 100}
              color={percentTone(diskLatest)}
            >
              {diskLatest === null ? "—" : `${diskLatest.toFixed(0)}%`}
            </Gauge>
            <div className={NODE_DASH_CLASSES.readouts}>
              <Readout
                label={t("cloud.kpiAverage")}
                value={
                  averageOf(diskValues) === null
                    ? "—"
                    : `${averageOf(diskValues)!.toFixed(1)}%`
                }
              />
              <Readout
                label={t("cloud.kpiPeak")}
                value={diskPeak === null ? "—" : `${diskPeak.toFixed(1)}%`}
              />
            </div>
          </div>
        </section>

        <section className={NODE_DASH_CLASSES.card}>
          <span className={NODE_DASH_CLASSES.cardLabel}>
            {t("cloud.nodeNetwork")}
          </span>
          <div className={NODE_DASH_CLASSES.cardBody}>
            <Gauge
              ratio={netPeak ? (netInLatest ?? 0) / netPeak : 0}
              color="var(--nd-orange)"
              size={52}
              stroke={6}
            >
              <span className={NODE_DASH_CLASSES.netArrow}>↓</span>
            </Gauge>
            <Gauge
              ratio={netPeak ? (netOutLatest ?? 0) / netPeak : 0}
              color="var(--nd-green)"
              size={52}
              stroke={6}
            >
              <span className={NODE_DASH_CLASSES.netArrow}>↑</span>
            </Gauge>
            <div className={NODE_DASH_CLASSES.readouts}>
              <Readout
                label={t("cloud.metricNetIn")}
                value={formatNet(netInLatest)}
              />
              <Readout
                label={t("cloud.metricNetOut")}
                value={formatNet(netOutLatest)}
              />
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
