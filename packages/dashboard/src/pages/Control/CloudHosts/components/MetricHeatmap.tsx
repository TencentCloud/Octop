import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useServerTimezone } from "@/hooks/useServerTimezone";
import { formatServerClock, formatServerDate } from "@/utils/formatMessageTime";
import { Tooltip } from "@/ui";

import { cn } from "@octop/ui";

const WRAP_CLASS =
  "flex w-full flex-col gap-2 [--sc-heat-0:#eef2f6] [--sc-heat-1:#d9f0e4] [--sc-heat-2:#fee6ce] [--sc-heat-3:#f3a06a] [--sc-heat-4:#df5665] [--sc-mono:var(--font-mono, ui-monospace, 'SFMono-Regular', Consolas, monospace)] dark:[--sc-heat-0:#1f1f23] dark:[--sc-heat-1:#43230f] dark:[--sc-heat-2:#7c3a12] dark:[--sc-heat-3:#c2410c] dark:[--sc-heat-4:#ff9f0a]";
const CELL_CLASS =
  "block h-[19px] flex-none cursor-pointer rounded-[3px] transition-[transform,box-shadow] duration-120 ease-in-out hover:z-[1] hover:scale-y-[1.12]";
const LEGEND_LABEL_CLASS = "text-[11px] opacity-60";

export type MetricPoint = { t: number; v: number };

/** Terminal-style amber ramp (0 = idle, 4 = hot), themed via CSS vars. */
const LEVEL_COLORS = [
  "var(--sc-heat-0)",
  "var(--sc-heat-1)",
  "var(--sc-heat-2)",
  "var(--sc-heat-3)",
  "var(--sc-heat-4)",
];

const GAP = 3;
const MIN_CELL = 10;
const MAX_CELL = 18;

function levelOf(value: number): number {
  if (!Number.isFinite(value)) return 0;
  if (value < 20) return 0;
  if (value < 40) return 1;
  if (value < 60) return 2;
  if (value < 80) return 3;
  return 4;
}

/**
 * 热力条：格子等宽、每行刚好铺满，装不下就换行。
 *
 * 格子宽度由容器实测宽度反推（而不是交给 flex 拉伸），这样最后一行只有
 * 几个格子时也不会被拉宽，行与行之间始终对齐。
 */
export default function MetricHeatmap({
  points,
  unit = "%",
  selectedT = null,
  onSelect,
}: {
  points: MetricPoint[];
  unit?: string;
  selectedT?: number | null;
  onSelect?: (t: number) => void;
}) {
  const { t, i18n } = useTranslation();
  const timeZone = useServerTimezone();
  const stripRef = useRef<HTMLDivElement>(null);
  const [cellWidth, setCellWidth] = useState(12);

  const cells = useMemo(
    () =>
      points
        .filter((point) => Number.isFinite(point.v))
        .map((point) => {
          const ms = point.t * 1000;
          const time = formatServerClock(ms, timeZone);
          return {
            ...point,
            level: levelOf(point.v),
            time,
            label: `${formatServerDate(ms, timeZone, i18n.language)} ${time}`,
          };
        }),
    [points, timeZone, i18n.language],
  );

  useEffect(() => {
    const element = stripRef.current;
    if (!element) return;

    const measure = () => {
      const width = element.clientWidth;
      if (!width) return;
      // 每行最多能放几个格子（按最小宽度算），不能超过实际采样点数
      const perRow = Math.max(
        1,
        Math.min(
          Math.floor((width + GAP) / (MIN_CELL + GAP)),
          cells.length || 1,
        ),
      );
      const next = (width - GAP * (perRow - 1)) / perRow;
      setCellWidth(Math.min(MAX_CELL, Math.max(MIN_CELL, next)));
    };

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [cells.length]);

  if (!cells.length) {
    return (
      <div className="p-5 text-center text-xs opacity-60">
        {t("cloud.heatmapEmpty", "暂无足够的监控数据生成热力图")}
      </div>
    );
  }

  const first = cells[0];
  const middle = cells[Math.floor(cells.length / 2)];
  const last = cells[cells.length - 1];

  return (
    <div className={WRAP_CLASS}>
      <div className="flex w-full flex-wrap gap-[3px]" ref={stripRef}>
        {cells.map((cell) => (
          <Tooltip
            key={cell.t}
            title={`${cell.label} · ${cell.v.toFixed(1)}${unit}`}
          >
            <span
              role="button"
              tabIndex={-1}
              aria-label={`${cell.label} ${cell.v.toFixed(1)}${unit}`}
              className={cn(
                CELL_CLASS,
                cell.t === selectedT && "shadow-[0_0_0_2px_#1677ff]",
              )}
              style={{
                width: `${cellWidth}px`,
                background: LEVEL_COLORS[cell.level],
              }}
              onClick={() => onSelect?.(cell.t)}
            />
          </Tooltip>
        ))}
      </div>
      <div className="-mt-1 flex justify-between [font-family:var(--sc-mono)] text-[10.5px] tabular-nums opacity-45">
        <span>{first.time}</span>
        <span>{middle.time}</span>
        <span>{last.time}</span>
      </div>
      <div className="flex items-center justify-end gap-1">
        <span className={LEGEND_LABEL_CLASS}>
          {t("cloud.heatmapLow", "低")}
        </span>
        {LEVEL_COLORS.map((color) => (
          <span
            key={color}
            className="h-[11px] w-[11px] rounded-[2px]"
            style={{ background: color }}
          />
        ))}
        <span className={LEGEND_LABEL_CLASS}>
          {t("cloud.heatmapHigh", "高")}
        </span>
      </div>
    </div>
  );
}
