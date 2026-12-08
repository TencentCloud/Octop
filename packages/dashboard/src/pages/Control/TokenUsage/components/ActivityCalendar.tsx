import { useEffect, useMemo, useRef, useState } from "react";
import { cn } from "@octop/ui";
import { useTranslation } from "react-i18next";
import type {
  UsageCalendar,
  UsageCalendarDay,
} from "../../../../api/types/usage";
import { formatCompactCount, formatExactCount } from "../formatUsageCount";
import {
  CARD_HEADER_CLASS,
  CARD_SUB_CLASS,
  CARD_TITLE_CLASS,
  PILL_BTN_ACTIVE_CLASS,
  PILL_BTN_BASE_CLASS,
  PILL_BTN_INACTIVE_CLASS,
  PILL_GROUP_CARD_CLASS,
  SURFACE_CARD_CLASS,
  SVG_AXIS_BASELINE_CLASS,
  SVG_AXIS_LABEL_CLASS,
  SVG_GRID_LINE_CLASS,
} from "../tokenUsageStyles";
import {
  formatAxisCount,
  monotoneAreaPath,
  monotoneCubicPath,
  niceMax,
} from "../utils/chartMath";

const CALENDAR_STAT_ITEM_CLASS =
  "flex min-w-0 flex-col gap-[3px] text-[15px] leading-[1.3] text-foreground tabular-nums [&_strong]:truncate [&_strong]:font-semibold";
const CALENDAR_STAT_WIDE_CLASS = cn(
  CALENDAR_STAT_ITEM_CLASS,
  "col-span-full max-[1100px]:col-auto",
);
const CALENDAR_STAT_LABEL_CLASS = "text-xs text-muted-foreground";

interface ActivityCalendarProps {
  calendar: UsageCalendar;
  brandColor: string;
  isDark: boolean;
  locale: string;
  compact?: boolean;
}

type CalendarMode = "dots" | "tiles" | "cumulative";

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace("#", "").trim();
  const full =
    clean.length === 3
      ? clean
          .split("")
          .map((c) => c + c)
          .join("")
      : clean;
  const num = Number.parseInt(full, 16);
  if (Number.isNaN(num)) return [16, 185, 129];
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function intensityColor(
  ratio: number,
  rgb: [number, number, number],
  isDark: boolean,
): string {
  if (ratio <= 0) {
    return isDark ? "rgba(255,255,255,0.075)" : "rgba(0,0,0,0.065)";
  }
  const level =
    ratio < 0.2 ? 0.26 : ratio < 0.45 ? 0.5 : ratio < 0.75 ? 0.75 : 0.96;
  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${level})`;
}

export function ActivityCalendar({
  calendar,
  brandColor,
  isDark,
  locale,
  compact = false,
}: ActivityCalendarProps) {
  const { t } = useTranslation();
  const [mode, setMode] = useState<CalendarMode>("dots");
  const [hovered, setHovered] = useState<UsageCalendarDay | null>(null);
  const canvasWrapRef = useRef<HTMLDivElement | null>(null);
  const [containerWidth, setContainerWidth] = useState<number>(840);

  useEffect(() => {
    const el = canvasWrapRef.current;
    if (!el) return;
    const measure = () => {
      const w = Math.floor(el.getBoundingClientRect().width);
      if (w > 0) setContainerWidth(w);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const accentRgb = useMemo(() => {
    const normalized = brandColor.toLowerCase();
    if (
      normalized === "#000000" ||
      normalized === "#000" ||
      normalized === "#ffffff" ||
      normalized === "#fff"
    ) {
      return hexToRgb(isDark ? "#34d399" : "#10b981");
    }
    return hexToRgb(brandColor);
  }, [brandColor, isDark]);

  const accentStroke = useMemo(
    () => `rgb(${accentRgb[0]}, ${accentRgb[1]}, ${accentRgb[2]})`,
    [accentRgb],
  );

  const weeks = useMemo(() => {
    const days = calendar.days;
    if (days.length === 0) return [] as (UsageCalendarDay | null)[][];
    const firstDate = new Date(`${days[0].date}T00:00:00Z`);
    const startPad = Number.isNaN(firstDate.getTime())
      ? 0
      : firstDate.getUTCDay();
    const padded: (UsageCalendarDay | null)[] = [
      ...Array<null>(startPad).fill(null),
      ...days,
    ];
    const cols: (UsageCalendarDay | null)[][] = [];
    for (let i = 0; i < padded.length; i += 7) {
      const col = padded.slice(i, i + 7);
      while (col.length < 7) col.push(null);
      cols.push(col);
    }
    return cols;
  }, [calendar.days]);

  const maxDayTokens = useMemo(
    () => Math.max(...calendar.days.map((d) => d.tokens), 1),
    [calendar.days],
  );

  const monthMarkers = useMemo(() => {
    const markers: { col: number; label: string }[] = [];
    let lastMonth = "";
    const isZh = locale.toLowerCase().startsWith("zh");
    const enMonths = [
      "Jan",
      "Feb",
      "Mar",
      "Apr",
      "May",
      "Jun",
      "Jul",
      "Aug",
      "Sep",
      "Oct",
      "Nov",
      "Dec",
    ];
    weeks.forEach((col, colIdx) => {
      const firstOfMonth = col.find(
        (c) => c !== null && c.date.endsWith("-01"),
      );
      const anchor = firstOfMonth ?? col.find((c) => c !== null);
      if (anchor) {
        const ym = anchor.date.slice(0, 7);
        if (ym !== lastMonth) {
          lastMonth = ym;
          const m = Number(anchor.date.slice(5, 7));
          if (!Number.isNaN(m) && m >= 1 && m <= 12) {
            const prev = markers[markers.length - 1];
            if (!prev || colIdx - prev.col >= 3) {
              markers.push({
                col: colIdx,
                label: isZh ? `${m}月` : enMonths[m - 1],
              });
            }
          }
        }
      }
    });
    return markers;
  }, [weeks, locale]);

  const cumulativePoints = useMemo(() => {
    let running = 0;
    const pts = calendar.days.map((d, i) => {
      running += d.tokens;
      return { idx: i, date: d.date, total: running };
    });
    return { pts, max: niceMax(running || 10) };
  }, [calendar.days]);

  const modes: { key: CalendarMode; label: string }[] = [
    { key: "dots", label: t("tokenUsage.studio.calendar.modeDots") },
    { key: "tiles", label: t("tokenUsage.studio.calendar.modeTiles") },
    {
      key: "cumulative",
      label: t("tokenUsage.studio.calendar.modeCumulative"),
    },
  ];

  // Dynamic 1:1 pixel coordinate space measured from the actual container width.
  // Uniform column spacing across all 52/53 weeks.
  const colCount = Math.max(weeks.length, 1);
  const svgW = Math.max(660, containerWidth);
  const padX = 4;
  const colStep = (svgW - padX * 2) / colCount;
  const colX = (cIdx: number) => padX + cIdx * colStep;
  const rowStep = compact ? 18 : 19;
  const gridH = 7 * rowStep + 22;

  // Tiles slightly larger & well-spaced with clear breathing room at every width
  const tileSize = Math.min(
    12.5,
    Math.max(9.5, Math.min(colStep, rowStep) * 0.66),
  );
  const tileOffX = (colStep - tileSize) / 2;
  const tileOffY = (rowStep - tileSize) / 2;

  // Crisp, clearly visible dots proportional to cell size
  const dotMaxR = Math.min(
    5.8,
    Math.max(4.8, Math.min(colStep, rowStep) * 0.31),
  );

  const cumH = gridH;

  return (
    <div className={SURFACE_CARD_CLASS}>
      <div className={CARD_HEADER_CLASS}>
        <div>
          <h3 className={CARD_TITLE_CLASS}>
            {t("tokenUsage.studio.calendar.title")}
          </h3>
          <p className={CARD_SUB_CLASS}>
            {hovered
              ? `${hovered.date} · ${formatExactCount(
                  hovered.tokens,
                  locale,
                )} tokens · ${t("tokenUsage.turnsCount", {
                  count: hovered.turns,
                })}`
              : t("tokenUsage.studio.calendar.subtitle", {
                  active: calendar.active_days,
                  total: calendar.total_days,
                })}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {mode !== "cumulative" && (
            <div
              className="inline-flex items-center gap-[5px] text-[11px] text-muted-foreground"
              aria-hidden="true"
            >
              <span>{t("tokenUsage.studio.calendar.less")}</span>
              {[0, 0.15, 0.4, 0.7, 1].map((lvl) => (
                <span
                  key={lvl}
                  className={
                    mode === "dots"
                      ? "inline-block size-[9px] rounded-full"
                      : "inline-block size-2.5 rounded-[2px]"
                  }
                  style={{
                    backgroundColor: intensityColor(lvl, accentRgb, isDark),
                  }}
                />
              ))}
              <span>{t("tokenUsage.studio.calendar.more")}</span>
            </div>
          )}
          <div
            className={PILL_GROUP_CARD_CLASS}
            role="group"
            aria-label="Calendar mode"
          >
            {modes.map((m) => (
              <button
                key={m.key}
                type="button"
                className={cn(
                  PILL_BTN_BASE_CLASS,
                  mode === m.key
                    ? PILL_BTN_ACTIVE_CLASS
                    : PILL_BTN_INACTIVE_CLASS,
                )}
                onClick={() => setMode(m.key)}
              >
                {m.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Responsive body: calendar fills left + summary stats docked on right on desktop, stacked on smaller screens */}
      <div className="grid grid-cols-[minmax(0,1fr)_284px] items-center gap-5 max-[1100px]:grid-cols-1 max-[1100px]:gap-3">
        <div
          ref={canvasWrapRef}
          className="w-full min-w-0 overflow-x-auto pb-0.5"
          onMouseLeave={() => setHovered(null)}
        >
          {(mode === "dots" || mode === "tiles") && (
            <svg
              width={svgW}
              height={gridH}
              viewBox={`0 0 ${svgW} ${gridH}`}
              className="block"
              role="img"
              aria-label={t("tokenUsage.studio.calendar.title")}
            >
              {monthMarkers.map((mk) => {
                const labelX = colX(mk.col) + tileOffX;
                // Omit trailing month label when insufficient room remains at the right edge
                if (svgW - labelX < 28) return null;
                return (
                  <text
                    key={`${mk.col}-${mk.label}`}
                    x={labelX}
                    y={12}
                    className="fill-[var(--muted-foreground)] font-mono text-[10.5px] font-medium"
                  >
                    {mk.label}
                  </text>
                );
              })}
              {weeks.map((col, cIdx) =>
                col.map((d, rIdx) => {
                  if (!d) return null;
                  const cellX = colX(cIdx);
                  const cellY = 20 + rIdx * rowStep;
                  const ratio = d.tokens > 0 ? d.tokens / maxDayTokens : 0;
                  const fill = intensityColor(ratio, accentRgb, isDark);
                  if (mode === "dots") {
                    const r =
                      d.tokens > 0
                        ? Math.max(
                            3.8,
                            Math.min(
                              dotMaxR,
                              3.8 + Math.sqrt(ratio) * (dotMaxR - 3.8),
                            ),
                          )
                        : 3.1;
                    return (
                      <circle
                        key={d.date}
                        cx={cellX + colStep / 2}
                        cy={cellY + rowStep / 2}
                        r={r}
                        fill={fill}
                        onMouseEnter={() => setHovered(d)}
                      />
                    );
                  }
                  return (
                    <rect
                      key={d.date}
                      x={cellX + tileOffX}
                      y={cellY + tileOffY}
                      width={tileSize}
                      height={tileSize}
                      rx={2.2}
                      fill={fill}
                      onMouseEnter={() => setHovered(d)}
                    />
                  );
                }),
              )}
            </svg>
          )}

          {mode === "cumulative" && (
            <svg
              width={svgW}
              height={cumH}
              viewBox={`0 0 ${svgW} ${cumH}`}
              className="block"
              role="img"
              aria-label={t("tokenUsage.studio.calendar.modeCumulative")}
            >
              <defs>
                <linearGradient
                  id="octopCalCumGrad"
                  x1="0"
                  y1="0"
                  x2="0"
                  y2="1"
                >
                  <stop
                    offset="0%"
                    stopColor={accentStroke}
                    stopOpacity={0.2}
                  />
                  <stop
                    offset="100%"
                    stopColor={accentStroke}
                    stopOpacity={0.01}
                  />
                </linearGradient>
              </defs>
              {(() => {
                const padL = 50;
                const padR = 12;
                const padT = 14;
                const plotW = svgW - padL - padR;
                const plotH = cumH - padT - 20;
                const baseY = padT + plotH;
                const totalPts = cumulativePoints.pts;
                const stride = Math.max(1, Math.floor(totalPts.length / 72));
                const sampled = totalPts.filter(
                  (_, i) => i % stride === 0 || i === totalPts.length - 1,
                );
                const coords = sampled.map((p) => ({
                  x:
                    padL +
                    (totalPts.length > 1
                      ? (p.idx / (totalPts.length - 1)) * plotW
                      : plotW / 2),
                  y: baseY - (p.total / cumulativePoints.max) * plotH,
                }));
                return (
                  <>
                    <line
                      x1={padL}
                      x2={svgW - padR}
                      y1={padT}
                      y2={padT}
                      className={SVG_GRID_LINE_CLASS}
                    />
                    <line
                      x1={padL}
                      x2={svgW - padR}
                      y1={padT + plotH / 2}
                      y2={padT + plotH / 2}
                      className={SVG_GRID_LINE_CLASS}
                    />
                    <line
                      x1={padL}
                      x2={svgW - padR}
                      y1={baseY}
                      y2={baseY}
                      className={SVG_AXIS_BASELINE_CLASS}
                    />
                    <text
                      x={padL - 8}
                      y={padT + 3.5}
                      textAnchor="end"
                      className={SVG_AXIS_LABEL_CLASS}
                    >
                      {formatAxisCount(cumulativePoints.max, locale)}
                    </text>
                    <text
                      x={padL - 8}
                      y={padT + plotH / 2 + 3.5}
                      textAnchor="end"
                      className={SVG_AXIS_LABEL_CLASS}
                    >
                      {formatAxisCount(cumulativePoints.max / 2, locale)}
                    </text>
                    <text
                      x={padL - 8}
                      y={baseY + 3.5}
                      textAnchor="end"
                      className={SVG_AXIS_LABEL_CLASS}
                    >
                      0
                    </text>
                    <path
                      d={monotoneAreaPath(coords, baseY)}
                      fill="url(#octopCalCumGrad)"
                    />
                    <path
                      d={monotoneCubicPath(coords)}
                      fill="none"
                      stroke={accentStroke}
                      strokeWidth={1.4}
                      strokeLinecap="round"
                      vectorEffect="non-scaling-stroke"
                    />
                  </>
                );
              })()}
            </svg>
          )}
        </div>

        <div className="grid grid-cols-2 content-center gap-x-4 gap-y-3 border-l border-border pl-[22px] max-[1100px]:grid-cols-[repeat(auto-fit,minmax(min(100%,160px),1fr))] max-[1100px]:border-t max-[1100px]:border-l-0 max-[1100px]:pt-3 max-[1100px]:pl-0">
          <div className={CALENDAR_STAT_ITEM_CLASS}>
            <span className={CALENDAR_STAT_LABEL_CLASS}>
              {t("tokenUsage.studio.calendar.currentStreak")}
            </span>
            <strong>
              {t("tokenUsage.studio.calendar.daysUnit", {
                count: calendar.current_streak,
              })}
            </strong>
          </div>
          <div className={CALENDAR_STAT_ITEM_CLASS}>
            <span className={CALENDAR_STAT_LABEL_CLASS}>
              {t("tokenUsage.studio.calendar.longestStreak")}
            </span>
            <strong>
              {t("tokenUsage.studio.calendar.daysUnit", {
                count: calendar.longest_streak,
              })}
            </strong>
          </div>
          <div className={CALENDAR_STAT_WIDE_CLASS}>
            <span className={CALENDAR_STAT_LABEL_CLASS}>
              {t("tokenUsage.studio.calendar.peakDay")}
            </span>
            <strong>
              {calendar.peak_day
                ? `${calendar.peak_day} · ${formatCompactCount(
                    calendar.peak_tokens,
                    locale,
                  )}`
                : "—"}
            </strong>
          </div>
          <div className={CALENDAR_STAT_WIDE_CLASS}>
            <span className={CALENDAR_STAT_LABEL_CLASS}>
              {t("tokenUsage.studio.calendar.lifetimeTotal")}
            </span>
            <strong>
              {formatCompactCount(calendar.lifetime_tokens, locale)}
            </strong>
          </div>
        </div>
      </div>
    </div>
  );
}
