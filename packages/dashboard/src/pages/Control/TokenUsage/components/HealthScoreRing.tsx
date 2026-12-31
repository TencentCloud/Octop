import { clamp } from "es-toolkit";

interface HealthScoreRingProps {
  score: number;
  grade: "excellent" | "good" | "attention";
  size?: number;
}

export function HealthScoreRing({
  score,
  grade,
  size = 50,
}: HealthScoreRingProps) {
  const clamped = clamp(Math.round(score), 0, 100);
  const stroke = 3.8;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const offset = c * (1 - clamped / 100);
  const color =
    grade === "excellent"
      ? "var(--success)"
      : grade === "good"
        ? "var(--info)"
        : "var(--warning)";

  return (
    <div
      className="relative inline-flex shrink-0 items-center justify-center"
      style={{ width: size, height: size }}
      aria-label={`Health score ${clamped}`}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke="var(--border)"
          strokeWidth={stroke}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={color}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={offset}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </svg>
      <span
        className="absolute text-[13px] font-bold tabular-nums"
        style={{ color }}
      >
        {clamped}
      </span>
    </div>
  );
}
