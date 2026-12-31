import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { Component, rows } from "./surface";

export function Chart({
  node,
  data,
  partial,
}: {
  node: Extract<Component, { component: "Chart" }>;
  data: ReturnType<typeof rows>;
  partial: boolean;
}) {
  const { t, i18n } = useTranslation();
  const [selection, select] = useState<{ label: string; index: number }>();
  const points = data.flatMap((row, index) => {
    const raw = row[node.y];
    const value = typeof raw === "string" && raw.trim() ? Number(raw) : raw;
    return typeof value === "number" && Number.isFinite(value)
      ? [{ label: String(row[node.x] ?? ""), value, index }]
      : [];
  });
  if (!points.length)
    return (
      <div
        role="status"
        className="rounded-lg bg-muted p-4 text-center text-muted-foreground"
      >
        {t("genui.noData")}
      </div>
    );

  const last = points.length - 1;
  const selected =
    selection && points[selection.index]?.label === selection.label
      ? selection.index
      : points.findIndex((point) => point.label === selection?.label);
  const current = selected < 0 ? last : selected;
  const point = points[current];
  const values = points.map((p) => p.value);
  const line = node.kind === "line";
  const min = Math.min(...values),
    max = Math.max(...values);
  // Keep the baseline for bars. Lines show changes even within a narrow range.
  const lo = line && min !== max ? min : Math.min(0, min);
  const hi = line && min !== max ? max : Math.max(0, max);
  const step = 428 / points.length;
  const x = (i: number) => 70 + (i + 0.5) * step;
  const y = (v: number) => 146 - (124 * (v - lo)) / (hi - lo || 1);
  const width = Math.min(56, step * 0.65);
  const sameYear = points.every(
    (p) =>
      /^\d{4}-\d{2}-\d{2}$/.test(p.label) &&
      p.label.slice(0, 4) === points[0].label.slice(0, 4),
  );
  const ticks = hi === lo ? [lo] : [hi, (hi + lo) / 2, lo];
  const format = new Intl.NumberFormat(i18n.language, {
    maximumSignificantDigits: 5,
    notation:
      Math.max(Math.abs(lo), Math.abs(hi)) < 100000 ? "standard" : "compact",
  });
  const formatted = ticks.map(format.format);
  const labels =
    new Set(formatted).size === ticks.length ? formatted : ticks.map(String);
  const displayValue = Number.isSafeInteger(point.value)
    ? point.value.toLocaleString(i18n.language)
    : String(point.value);
  const every = Math.ceil(points.length / 5);
  const choose = (index: number) =>
    select({ label: points[index].label, index });
  return (
    <figure className="m-0 min-w-0 w-full rounded-xl border bg-background px-3 py-3">
      <figcaption className="mx-auto mb-2 flex max-w-2xl flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <span className="text-xs font-medium text-muted-foreground wrap-anywhere">
          {node.y} · {node.x}
        </span>
        <span className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-sm tabular-nums wrap-anywhere">
          <span>{point.label}</span>
          <strong className="text-lg font-semibold">{displayValue}</strong>
        </span>
      </figcaption>
      <div className="relative mx-auto max-w-2xl rounded-md has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring/60">
        <svg
          className="block w-full"
          style={{ color: "var(--chart-1, var(--primary))" }}
          viewBox="0 0 520 184"
          role="img"
          aria-label={node.y}
        >
          {ticks.map((v, i) => (
            <g key={i}>
              <path
                d={"M70 " + y(v) + "h428"}
                stroke="currentColor"
                opacity=".16"
                strokeDasharray="4 4"
              />
              <text
                x="61"
                y={y(v) + 5}
                className="fill-muted-foreground text-[14px]"
                textAnchor="end"
                textLength={labels[i].length > 7 ? 58 : undefined}
                lengthAdjust="spacingAndGlyphs"
              >
                {labels[i]}
              </text>
            </g>
          ))}
          {hi >= 0 && lo <= 0 && (
            <path
              d={"M70 " + y(0) + "h428"}
              stroke="currentColor"
              opacity=".35"
            />
          )}
          {line && (
            <>
              <path
                d={"M" + x(current) + " 14V146"}
                stroke="currentColor"
                opacity=".45"
                strokeDasharray="3 3"
              />
              <path
                d={points
                  .map(
                    (p, i) =>
                      (points[i - 1]?.index === p.index - 1 ? "L" : "M") +
                      x(i) +
                      "," +
                      y(p.value),
                  )
                  .join(" ")}
                stroke="currentColor"
                strokeWidth="2.5"
                fill="none"
              />
            </>
          )}
          {points.map(({ label, value }, i) => {
            const tick = sameYear
              ? label.slice(5)
              : label.length > 7
                ? label.slice(0, 6) + "…"
                : label;
            return (
              <g key={i} fill="currentColor">
                <title>{label + " · " + value}</title>
                {line ? (
                  <circle
                    cx={x(i)}
                    cy={y(value)}
                    r={i === current ? 6 : points.length < 40 ? 3 : 1}
                    stroke={i === current ? "var(--background)" : "none"}
                    strokeWidth="2"
                  />
                ) : (
                  <rect
                    x={x(i) - width / 2}
                    y={Math.min(y(0), y(value))}
                    width={width}
                    height={Math.abs(y(0) - y(value))}
                    rx="3"
                    opacity={i === current ? 1 : 0.55}
                  />
                )}
                {i % every === 0 && (
                  <text
                    x={x(i)}
                    y="173"
                    textAnchor={x(i) > 464 ? "end" : "middle"}
                    className="fill-muted-foreground text-[15px]"
                  >
                    {tick}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
        {last > 0 && !partial && (
          <input
            type="range"
            min={0}
            max={last}
            value={current}
            dir="ltr"
            aria-label={t("genui.inspectPoint", { field: node.y })}
            aria-valuetext={point.label + " · " + displayValue}
            className="absolute inset-y-0 left-[13.46%] m-0 h-full w-[82.3%] cursor-crosshair opacity-0"
            onChange={(e) => choose(e.target.valueAsNumber)}
            onPointerMove={(e) => {
              if (e.pointerType !== "mouse" || e.buttons) return;
              const bounds = e.currentTarget.getBoundingClientRect();
              const i = Math.floor(
                ((e.clientX - bounds.left) / bounds.width) * points.length,
              );
              if (i >= 0 && i <= last && i !== current) choose(i);
            }}
          />
        )}
      </div>
      {last > 0 && !partial && (
        <div className="mx-auto mt-2 flex max-w-2xl justify-between gap-2 text-xs text-muted-foreground">
          <span>{t("genui.inspectHint")}</span>
          <span className="shrink-0 tabular-nums">
            {current + 1} / {points.length}
          </span>
        </div>
      )}
    </figure>
  );
}
