import { clamp } from "es-toolkit";
import { useMemo } from "react";
import { monotoneAreaPath, monotoneCubicPath } from "../utils/chartMath";

interface ContextSparklineProps {
  points: number[];
  compactionIndices: number[];
  brandColor: string;
  isDark: boolean;
}

export function ContextSparkline({
  points,
  compactionIndices,
  brandColor,
  isDark,
}: ContextSparklineProps) {
  const W = 240;
  const H = 64;
  const padX = 6;
  const padY = 6;
  const plotW = W - padX * 2;
  const plotH = H - padY * 2;
  const baseY = padY + plotH;
  const warnY = padY + plotH * (1 - 0.8);

  const coords = useMemo(() => {
    if (points.length === 0) return [];
    if (points.length === 1) {
      const y = baseY - (clamp(points[0], 0, 100) / 100) * plotH;
      return [
        { x: padX, y },
        { x: padX + plotW, y },
      ];
    }
    return points.map((pct, i) => ({
      x: padX + (i / (points.length - 1)) * plotW,
      y: baseY - (clamp(pct, 0, 100) / 100) * plotH,
    }));
  }, [points, baseY, plotH, plotW]);

  const peak = points.length > 0 ? Math.max(...points) : 0;
  const strokeColor =
    peak >= 80
      ? isDark
        ? "#fbbf24"
        : "#d97706"
      : brandColor === "#000000" || brandColor === "#ffffff"
        ? isDark
          ? "#60a5fa"
          : "#2563eb"
        : brandColor;

  const gradId = useMemo(
    () => `ctxSpark-${Math.random().toString(36).slice(2, 8)}`,
    [],
  );

  if (coords.length === 0) {
    return (
      <div className="flex h-16 items-center justify-center text-muted-foreground">
        —
      </div>
    );
  }

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className="block h-16 w-full"
      role="img"
      aria-label="Context watermark"
    >
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop
            offset="0%"
            stopColor={strokeColor}
            stopOpacity={isDark ? 0.28 : 0.2}
          />
          <stop offset="100%" stopColor={strokeColor} stopOpacity={0.01} />
        </linearGradient>
      </defs>

      {/* 80% warning threshold dashed line */}
      <line
        x1={padX}
        x2={W - padX}
        y1={warnY}
        y2={warnY}
        stroke={isDark ? "rgba(251,191,36,0.45)" : "rgba(217,119,6,0.45)"}
        strokeDasharray="3 3"
        strokeWidth={1}
      />
      <text
        x={W - padX}
        y={warnY - 2}
        textAnchor="end"
        className="fill-warning font-mono text-[9px]"
      >
        80%
      </text>

      <path d={monotoneAreaPath(coords, baseY)} fill={`url(#${gradId})`} />
      <path
        d={monotoneCubicPath(coords)}
        fill="none"
        stroke={strokeColor}
        strokeWidth={1.35}
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
      />

      {/* Compaction sawtooth vertical markers */}
      {compactionIndices.map((idx) => {
        const pt = coords[idx];
        if (!pt) return null;
        return (
          <g key={idx}>
            <line
              x1={pt.x}
              x2={pt.x}
              y1={padY}
              y2={baseY}
              stroke="var(--success)"
              strokeDasharray="2 2"
              strokeWidth={1}
              vectorEffect="non-scaling-stroke"
            />
            <circle
              cx={pt.x}
              cy={pt.y}
              r={2.5}
              fill="var(--success)"
              stroke="var(--popover)"
              strokeWidth={1.2}
            />
          </g>
        );
      })}
    </svg>
  );
}
