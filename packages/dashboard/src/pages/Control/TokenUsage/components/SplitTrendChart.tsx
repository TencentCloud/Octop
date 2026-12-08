import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Empty } from "@/ui";
import { cn } from "@octop/ui";
import { BarChart3, TrendingUp } from "lucide-react";
import { useTranslation } from "react-i18next";
import type {
  UsageSplitBy,
  UsageTrendMetric,
  UsageTrendSeries,
} from "../../../../api/types/usage";
import { formatCompactCount, formatExactCount } from "../formatUsageCount";
import {
  CARD_HEADER_CLASS,
  CARD_SUB_CLASS,
  CARD_TITLE_CLASS,
  DELETED_TAG_CLASS,
  LEGEND_DOT_CLASS,
  MODEL_PREFIX_MUTED_CLASS,
  MONO_NUM_CLASS,
  PILL_BTN_ACTIVE_CLASS,
  PILL_BTN_BASE_CLASS,
  PILL_BTN_INACTIVE_CLASS,
  PILL_GROUP_CARD_CLASS,
  RANK_BAR_FILL_CLASS,
  RANK_BAR_TRACK_CLASS,
  RANK_EMPTY_CLASS,
  RANK_LABEL_WRAP_CLASS,
  RANK_NAME_TEXT_CLASS,
  RANK_PCT_CLASS,
  RANK_ROW_TOP_CLASS,
  RANK_VALUE_GROUP_CLASS,
  SURFACE_CARD_CLASS,
  SVG_AXIS_BASELINE_CLASS,
  SVG_AXIS_LABEL_CLASS,
  SVG_GRID_LINE_CLASS,
} from "../tokenUsageStyles";
import {
  buildSeriesPalette,
  formatAxisCount,
  monotoneAreaPath,
  monotoneCubicPath,
  niceMax,
  otherBucketColor,
  sampleAxisTickIndices,
  shortDayLabel,
} from "../utils/chartMath";

const PILL_ICON_BTN_BASE_CLASS =
  "inline-flex h-full w-[26px] cursor-pointer items-center justify-center rounded-[6px] border-0 transition-all duration-[120ms]";
const SPLIT_TAB_BTN_BASE_CLASS =
  "cursor-pointer rounded-[6px] border px-2 py-[3px] text-xs transition-all duration-[120ms]";
const SPLIT_TAB_BTN_ACTIVE_CLASS =
  "border-border bg-muted font-semibold text-foreground";
const SPLIT_TAB_BTN_INACTIVE_CLASS =
  "border-transparent bg-transparent font-medium text-muted-foreground hover:bg-accent hover:text-foreground";
const RANK_ROW_BASE_CLASS =
  "flex w-full cursor-pointer flex-col gap-[5px] rounded-lg border px-2 py-1.5 text-left transition-all duration-[120ms] hover:bg-muted";

interface SplitTrendChartProps {
  days: string[];
  series: UsageTrendSeries[];
  splitBy: UsageSplitBy;
  onSplitByChange: (next: UsageSplitBy) => void;
  isAdmin: boolean;
  brandColor: string;
  isDark: boolean;
  locale: string;
}

type ChartStyleMode = "bar" | "area";

function seriesValuesForMetric(
  s: UsageTrendSeries,
  metric: UsageTrendMetric,
): number[] {
  if (metric === "calls") return s.values_calls;
  if (metric === "cache_read") return s.values_cache_read;
  if (metric === "reasoning") return s.values_reasoning;
  return s.values_tokens;
}

function seriesTotalForMetric(
  s: UsageTrendSeries,
  metric: UsageTrendMetric,
): number {
  if (metric === "tokens") return s.total_tokens;
  if (metric === "calls") return s.calls;
  return seriesValuesForMetric(s, metric).reduce((acc, v) => acc + v, 0);
}

export function SplitTrendChart({
  days,
  series,
  splitBy,
  onSplitByChange,
  isAdmin,
  brandColor,
  isDark,
  locale,
}: SplitTrendChartProps) {
  const { t } = useTranslation();
  const [chartMode, setChartMode] = useState<ChartStyleMode>("bar");
  const [metric, setMetric] = useState<UsageTrendMetric>("tokens");
  const [isolatedKey, setIsolatedKey] = useState<string | null>(null);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const chartPaneRef = useRef<HTMLDivElement | null>(null);
  const [paneWidth, setPaneWidth] = useState<number>(680);

  useEffect(() => {
    const el = chartPaneRef.current;
    if (!el) return;
    const measure = () => {
      const w = Math.floor(el.getBoundingClientRect().width);
      if (w > 0) setPaneWidth(w);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const palette = useMemo(
    () => buildSeriesPalette(brandColor, isDark),
    [brandColor, isDark],
  );
  const mutedOther = useMemo(() => otherBucketColor(isDark), [isDark]);

  const enrichedSeries = useMemo(() => {
    const activeTotal = series.reduce(
      (acc, s) => acc + seriesTotalForMetric(s, metric),
      0,
    );
    return series.map((s, idx) => {
      const color = s.is_other ? mutedOther : palette[idx % palette.length];
      const metricTotal = seriesTotalForMetric(s, metric);
      const metricShare =
        activeTotal > 0 ? (metricTotal / activeTotal) * 100 : 0;
      const values = seriesValuesForMetric(s, metric);
      return {
        ...s,
        color,
        metricTotal,
        metricShare,
        values,
      };
    });
  }, [series, metric, palette, mutedOther]);

  const effectiveIsolatedKey = useMemo(() => {
    if (!isolatedKey) return null;
    return enrichedSeries.some((s) => s.key === isolatedKey)
      ? isolatedKey
      : null;
  }, [isolatedKey, enrichedSeries]);

  const visibleSeries = useMemo(() => {
    if (!effectiveIsolatedKey) return enrichedSeries;
    return enrichedSeries.filter((s) => s.key === effectiveIsolatedKey);
  }, [enrichedSeries, effectiveIsolatedKey]);

  // Dynamic 1:1 pixel coordinate space so bars and axis text never scale up on ultrawide monitors
  const W = Math.max(460, paneWidth);
  const H = 276;
  const padL = 52;
  const padR = 16;
  const padT = 18;
  const padB = 28;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const baselineY = padT + plotH;

  const dayTotals = useMemo(() => {
    return days.map((_, dIdx) =>
      visibleSeries.reduce((acc, s) => acc + (s.values[dIdx] || 0), 0),
    );
  }, [days, visibleSeries]);

  const rawMax = useMemo(() => Math.max(...dayTotals, 0), [dayTotals]);
  const yMax = useMemo(() => niceMax(rawMax), [rawMax]);
  const yTicks = useMemo(
    () => [0, yMax * 0.25, yMax * 0.5, yMax * 0.75, yMax],
    [yMax],
  );

  const xForIndex = useCallback(
    (i: number): number => {
      if (days.length <= 1) return padL + plotW / 2;
      const slot = plotW / days.length;
      return padL + slot * i + slot / 2;
    },
    [days.length, padL, plotW],
  );

  const yForValue = useCallback(
    (val: number): number => {
      if (yMax <= 0) return baselineY;
      return baselineY - (Math.min(val, yMax) / yMax) * plotH;
    },
    [yMax, baselineY, plotH],
  );

  const xTickIndices = useMemo(
    () => sampleAxisTickIndices(days.length, 7),
    [days.length],
  );

  // Smooth monotone curve for Area mode (total stacked silhouette + top series lines)
  const areaGeometry = useMemo(() => {
    if (days.length === 0)
      return {
        totalStroke: "",
        totalFill: "",
        points: [] as { x: number; y: number }[],
      };
    const pts = days.map((_, idx) => ({
      x: xForIndex(idx),
      y: yForValue(dayTotals[idx] || 0),
    }));
    return {
      totalStroke: monotoneCubicPath(pts),
      totalFill: monotoneAreaPath(pts, baselineY),
      points: pts,
    };
  }, [days, dayTotals, baselineY, xForIndex, yForValue]);

  const slotW = days.length > 0 ? plotW / days.length : plotW;
  const barW = Math.max(4, Math.min(12, slotW * 0.42));

  const displaySeriesLabel = useCallback(
    (s: UsageTrendSeries): string => {
      if (s.is_other) {
        return t("tokenUsage.studio.otherItems", { count: s.other_count });
      }
      if (splitBy === "source") {
        return t(`tokenUsage.studio.sources.${s.key}`, {
          defaultValue: s.name || s.key,
        });
      }
      return s.name || s.key;
    },
    [splitBy, t],
  );

  const hoveredDay =
    hoverIdx !== null && days[hoverIdx] ? days[hoverIdx] : null;
  const hoveredTotal = hoverIdx !== null ? dayTotals[hoverIdx] || 0 : 0;
  const hoveredBreakdown = useMemo(() => {
    if (hoverIdx === null) return [];
    return visibleSeries
      .map((s) => ({
        key: s.key,
        color: s.color,
        prefix: s.prefix,
        label: displaySeriesLabel(s),
        value: s.values[hoverIdx] || 0,
      }))
      .filter((item) => item.value > 0)
      .sort((a, b) => b.value - a.value)
      .slice(0, 6);
  }, [hoverIdx, visibleSeries, displaySeriesLabel]);

  const splitOptions: { key: UsageSplitBy; label: string }[] = [
    { key: "model", label: t("tokenUsage.studio.split.model") },
    { key: "provider", label: t("tokenUsage.studio.split.provider") },
    { key: "agent", label: t("tokenUsage.studio.split.agent") },
    { key: "source", label: t("tokenUsage.studio.split.source") },
    ...(isAdmin
      ? [{ key: "user" as const, label: t("tokenUsage.studio.split.user") }]
      : []),
  ];

  const metricOptions: { key: UsageTrendMetric; label: string }[] = [
    { key: "tokens", label: t("tokenUsage.studio.metric.tokens") },
    { key: "calls", label: t("tokenUsage.studio.metric.calls") },
    { key: "cache_read", label: t("tokenUsage.studio.metric.cacheRead") },
    { key: "reasoning", label: t("tokenUsage.studio.metric.reasoning") },
  ];

  const primaryAreaColor =
    effectiveIsolatedKey && visibleSeries[0]
      ? visibleSeries[0].color
      : brandColor;

  return (
    <div className={SURFACE_CARD_CLASS}>
      <div className={CARD_HEADER_CLASS}>
        <div>
          <h3 className={CARD_TITLE_CLASS}>
            {t("tokenUsage.studio.trend.title")}
          </h3>
          <p className={CARD_SUB_CLASS}>
            {effectiveIsolatedKey
              ? t("tokenUsage.studio.trend.isolatedHint")
              : t("tokenUsage.studio.trend.subtitle")}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            className={PILL_GROUP_CARD_CLASS}
            role="group"
            aria-label="Metric"
          >
            {metricOptions.map((opt) => (
              <button
                key={opt.key}
                type="button"
                className={cn(
                  PILL_BTN_BASE_CLASS,
                  metric === opt.key
                    ? PILL_BTN_ACTIVE_CLASS
                    : PILL_BTN_INACTIVE_CLASS,
                )}
                onClick={() => setMetric(opt.key)}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div
            className={PILL_GROUP_CARD_CLASS}
            role="group"
            aria-label="Chart mode"
          >
            <button
              type="button"
              className={cn(
                PILL_ICON_BTN_BASE_CLASS,
                chartMode === "bar"
                  ? PILL_BTN_ACTIVE_CLASS
                  : PILL_BTN_INACTIVE_CLASS,
              )}
              onClick={() => setChartMode("bar")}
              title={t("tokenUsage.studio.trend.modeBar")}
            >
              <BarChart3 size={14} />
            </button>
            <button
              type="button"
              className={cn(
                PILL_ICON_BTN_BASE_CLASS,
                chartMode === "area"
                  ? PILL_BTN_ACTIVE_CLASS
                  : PILL_BTN_INACTIVE_CLASS,
              )}
              onClick={() => setChartMode("area")}
              title={t("tokenUsage.studio.trend.modeArea")}
            >
              <TrendingUp size={14} />
            </button>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-[minmax(0,1.7fr)_minmax(260px,1fr)] items-stretch gap-5 max-[1160px]:grid-cols-1">
        {/* Left: Precision SVG Chart */}
        <div
          ref={chartPaneRef}
          className="flex h-[276px] min-w-0 flex-col justify-center"
        >
          {days.length === 0 || rawMax === 0 ? (
            <div className="flex h-[276px] items-center justify-center">
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description={t("tokenUsage.noRecordsInRange")}
              />
            </div>
          ) : (
            <div
              className="relative h-[276px] w-full"
              onMouseLeave={() => setHoverIdx(null)}
            >
              <svg
                width={W}
                height={H}
                viewBox={`0 0 ${W} ${H}`}
                className="block overflow-visible"
                role="img"
                aria-label={t("tokenUsage.studio.trend.title")}
              >
                <defs>
                  <linearGradient
                    id="octopTrendAreaGrad"
                    x1="0"
                    y1="0"
                    x2="0"
                    y2="1"
                  >
                    <stop
                      offset="0%"
                      stopColor={primaryAreaColor}
                      stopOpacity={isDark ? 0.22 : 0.14}
                    />
                    <stop
                      offset="100%"
                      stopColor={primaryAreaColor}
                      stopOpacity={0.01}
                    />
                  </linearGradient>
                </defs>

                {/* Horizontal dashed gridlines & Y ticks */}
                {yTicks.map((tv, i) => {
                  const y = yForValue(tv);
                  return (
                    <g key={i}>
                      <line
                        x1={padL}
                        x2={W - padR}
                        y1={y}
                        y2={y}
                        className={
                          i === 0
                            ? SVG_AXIS_BASELINE_CLASS
                            : SVG_GRID_LINE_CLASS
                        }
                        vectorEffect="non-scaling-stroke"
                      />
                      <text
                        x={padL - 8}
                        y={y + 3.5}
                        textAnchor="end"
                        className={SVG_AXIS_LABEL_CLASS}
                      >
                        {formatAxisCount(Math.round(tv), locale)}
                      </text>
                    </g>
                  );
                })}

                {/* Bar mode: slim rounded-cap segmented stacked bars */}
                {chartMode === "bar" &&
                  days.map((day, dIdx) => {
                    const cx = xForIndex(dIdx);
                    const x = cx - barW / 2;
                    let acc = 0;
                    const activeStack = visibleSeries.filter(
                      (s) => (s.values[dIdx] || 0) > 0,
                    );
                    return (
                      <g
                        key={day}
                        opacity={
                          hoverIdx !== null && hoverIdx !== dIdx ? 0.42 : 1
                        }
                      >
                        {activeStack.map((s, sIdx) => {
                          const val = s.values[dIdx] || 0;
                          const yBottom = yForValue(acc);
                          acc += val;
                          const yTop = yForValue(acc);
                          const segGap = sIdx > 0 ? 1.2 : 0;
                          const segH = Math.max(1.5, yBottom - yTop - segGap);
                          const isTop = sIdx === activeStack.length - 1;
                          return (
                            <rect
                              key={s.key}
                              x={x}
                              y={yTop}
                              width={barW}
                              height={segH}
                              rx={isTop ? Math.min(2.5, barW / 3) : 0.8}
                              fill={s.color}
                            />
                          );
                        })}
                      </g>
                    );
                  })}

                {/* Area mode: crisp hairline Fritsch-Carlson monotone spline + soft gradient fill */}
                {chartMode === "area" && areaGeometry.totalStroke && (
                  <g>
                    <path
                      d={areaGeometry.totalFill}
                      fill="url(#octopTrendAreaGrad)"
                    />
                    <path
                      d={areaGeometry.totalStroke}
                      fill="none"
                      stroke={primaryAreaColor}
                      strokeWidth={1.5}
                      strokeLinecap="round"
                      vectorEffect="non-scaling-stroke"
                    />
                    {/* Secondary top-2 series thin overlay when not isolated */}
                    {!effectiveIsolatedKey &&
                      visibleSeries.slice(0, 2).map((s) => {
                        const pts = days.map((_, idx) => ({
                          x: xForIndex(idx),
                          y: yForValue(s.values[idx] || 0),
                        }));
                        return (
                          <path
                            key={s.key}
                            d={monotoneCubicPath(pts)}
                            fill="none"
                            stroke={s.color}
                            strokeWidth={1.05}
                            strokeOpacity={0.68}
                            vectorEffect="non-scaling-stroke"
                          />
                        );
                      })}
                    {hoverIdx !== null && areaGeometry.points[hoverIdx] && (
                      <circle
                        cx={areaGeometry.points[hoverIdx].x}
                        cy={areaGeometry.points[hoverIdx].y}
                        r={3.5}
                        fill={primaryAreaColor}
                        stroke="var(--popover)"
                        strokeWidth={1.5}
                      />
                    )}
                  </g>
                )}

                {/* Vertical hover crosshair */}
                {hoverIdx !== null && (
                  <line
                    x1={xForIndex(hoverIdx)}
                    x2={xForIndex(hoverIdx)}
                    y1={padT}
                    y2={baselineY}
                    className="pointer-events-none stroke-[var(--muted-foreground)] stroke-1 [stroke-dasharray:3_3]"
                  />
                )}

                {/* X-axis labels */}
                {xTickIndices.map((idx) => (
                  <text
                    key={idx}
                    x={xForIndex(idx)}
                    y={H - 6}
                    textAnchor={
                      idx === 0
                        ? "start"
                        : idx === days.length - 1
                        ? "end"
                        : "middle"
                    }
                    className={SVG_AXIS_LABEL_CLASS}
                  >
                    {shortDayLabel(days[idx])}
                  </text>
                ))}

                {/* Full-height invisible hover targets per day */}
                {days.map((day, dIdx) => (
                  <rect
                    key={`hit-${day}`}
                    x={padL + slotW * dIdx}
                    y={padT}
                    width={Math.max(slotW, 6)}
                    height={plotH}
                    fill="transparent"
                    onMouseEnter={() => setHoverIdx(dIdx)}
                  />
                ))}
              </svg>

              {/* Floating glassmorphic tooltip */}
              {hoveredDay && hoverIdx !== null && (
                <div
                  className="pointer-events-none absolute top-2 z-[5] max-w-[248px] min-w-[176px] -translate-x-1/2 rounded-[9px] border border-border bg-card px-[11px] py-[9px] shadow-md"
                  style={{
                    left: `${Math.min(
                      Math.max((xForIndex(hoverIdx) / W) * 100, 18),
                      76,
                    )}%`,
                  }}
                >
                  <div className="mb-1.5 flex items-center justify-between gap-3 border-b border-border pb-1.5 text-xs text-foreground tabular-nums">
                    <span>{hoveredDay}</span>
                    <strong>{formatExactCount(hoveredTotal, locale)}</strong>
                  </div>
                  <div className="flex flex-col gap-1">
                    {hoveredBreakdown.map((item) => (
                      <div
                        key={item.key}
                        className="flex items-center justify-between gap-2.5 text-[11.5px] text-muted-foreground"
                      >
                        <span className="inline-flex min-w-0 items-center gap-[5px] truncate">
                          <span
                            className={LEGEND_DOT_CLASS}
                            style={{ backgroundColor: item.color }}
                          />
                          {item.prefix && (
                            <span className={MODEL_PREFIX_MUTED_CLASS}>
                              {item.prefix}
                            </span>
                          )}
                          <span>{item.label}</span>
                        </span>
                        <span className={MONO_NUM_CLASS}>
                          {formatCompactCount(item.value, locale)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Right: Interactive Split Ranking */}
        <div className="flex h-[276px] min-w-0 flex-col overflow-hidden border-l border-border pl-[18px] max-[1160px]:h-auto max-[1160px]:overflow-visible max-[1160px]:border-t max-[1160px]:border-l-0 max-[1160px]:pt-3.5 max-[1160px]:pl-0">
          <div className="mb-2.5 flex flex-wrap gap-1">
            {splitOptions.map((opt) => (
              <button
                key={opt.key}
                type="button"
                className={cn(
                  SPLIT_TAB_BTN_BASE_CLASS,
                  splitBy === opt.key
                    ? SPLIT_TAB_BTN_ACTIVE_CLASS
                    : SPLIT_TAB_BTN_INACTIVE_CLASS,
                )}
                onClick={() => {
                  setIsolatedKey(null);
                  onSplitByChange(opt.key);
                }}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto">
            {enrichedSeries.length === 0 ? (
              <div className={RANK_EMPTY_CLASS}>{t("tokenUsage.noData")}</div>
            ) : (
              enrichedSeries.map((s) => {
                const isIsolated = effectiveIsolatedKey === s.key;
                const isDimmed = effectiveIsolatedKey !== null && !isIsolated;
                return (
                  <button
                    key={s.key}
                    type="button"
                    className={cn(
                      RANK_ROW_BASE_CLASS,
                      isIsolated
                        ? "border-border bg-muted"
                        : "border-transparent bg-transparent",
                    )}
                    style={{ opacity: isDimmed ? 0.38 : 1 }}
                    onClick={() =>
                      setIsolatedKey((prev) => (prev === s.key ? null : s.key))
                    }
                    title={t("tokenUsage.studio.trend.clickToIsolate")}
                  >
                    <div className={RANK_ROW_TOP_CLASS}>
                      <span className={RANK_LABEL_WRAP_CLASS}>
                        <span
                          className={LEGEND_DOT_CLASS}
                          style={{ backgroundColor: s.color }}
                        />
                        <span className={RANK_NAME_TEXT_CLASS}>
                          {s.prefix && !s.is_other && (
                            <span className={MODEL_PREFIX_MUTED_CLASS}>
                              {s.prefix}
                            </span>
                          )}
                          <span>{displaySeriesLabel(s)}</span>
                        </span>
                        {s.deleted && (
                          <span className={DELETED_TAG_CLASS}>
                            {t("tokenUsage.studio.deletedBadge")}
                          </span>
                        )}
                      </span>
                      <span className={RANK_VALUE_GROUP_CLASS}>
                        <span className={MONO_NUM_CLASS}>
                          {formatCompactCount(s.metricTotal, locale)}
                        </span>
                        <span className={RANK_PCT_CLASS}>
                          {s.metricShare.toFixed(1)}%
                        </span>
                      </span>
                    </div>
                    <div className={RANK_BAR_TRACK_CLASS}>
                      <div
                        className={RANK_BAR_FILL_CLASS}
                        style={{
                          width: `${Math.min(
                            100,
                            Math.max(
                              s.metricShare,
                              s.metricTotal > 0 ? 1.5 : 0,
                            ),
                          )}%`,
                          backgroundColor: s.color,
                        }}
                      />
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
