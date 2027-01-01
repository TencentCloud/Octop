import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { rows } from "./surface";

type Data = ReturnType<typeof rows>;
type Row = Data[number];
function group<K>(rows: Data, key: (row: Row) => K) {
  const groups = new Map<K, Data>();
  for (const row of rows) {
    const k = key(row);
    const list = groups.get(k) ?? [];
    list.push(row);
    groups.set(k, list);
  }
  return groups;
}
type Kind =
  | "Map"
  | "Calendar"
  | "Gantt"
  | "Kanban"
  | "Graph"
  | "Tree"
  | "Repeater";
const label = (row: Row) => String(row.label ?? row.title ?? row.id ?? "");
const details = (row: Row) => String(row.detail ?? "");
function date(value: unknown) {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\d$/.test(value)) return NaN;
  const n = Date.parse(value);
  return Number.isFinite(n) && new Date(n).toISOString().startsWith(value)
    ? n
    : NaN;
}
function Item({ row }: { row: Row }) {
  return (
    <div className="min-w-0 wrap-anywhere">
      <div className="font-medium">{label(row)}</div>
      {details(row) && (
        <div className="mt-0.5 text-xs text-muted-foreground">
          {details(row)}
        </div>
      )}
    </div>
  );
}
function Calendar({ data }: { data: Data }) {
  const { t, i18n } = useTranslation();
  const months = [
    ...new Set(data.map((r) => String(r.date).slice(0, 7))),
  ].sort();
  const [month, select] = useState(months[0]);
  const current = months.includes(month) ? month : months[0];
  const first = new Date(current + "-01T00:00:00Z");
  const start = (first.getUTCDay() + 6) % 7;
  const count = new Date(
    Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0),
  ).getUTCDate();
  const days = group(
    data.filter((r) => String(r.date).startsWith(current)),
    (r) => Number(String(r.date).slice(-2)),
  );
  const [day, inspect] = useState<number>();
  const week = new Intl.DateTimeFormat(i18n.language, {
    weekday: "short",
    timeZone: "UTC",
  });
  return (
    <div className="space-y-3">
      <select
        className="rounded-md border bg-background px-2 py-1 font-medium"
        aria-label={t("genui.month")}
        value={current}
        onChange={(e) => {
          select(e.target.value);
          inspect(undefined);
        }}
      >
        {months.map((m) => (
          <option key={m}>{m}</option>
        ))}
      </select>
      <div className="grid grid-cols-7 gap-1 text-center">
        {Array.from({ length: 7 }, (_, i) => (
          <span key={i} className="truncate text-xs text-muted-foreground">
            {week.format(Date.UTC(2024, 0, 1 + i))}
          </span>
        ))}
        {Array.from({ length: count }, (_, i) => {
          const n = i + 1,
            entries = days.get(n);
          return (
            <button
              key={n}
              type="button"
              aria-pressed={day === n}
              disabled={!entries}
              style={i === 0 ? { gridColumnStart: start + 1 } : undefined}
              className="flex min-h-10 flex-col items-center justify-center rounded-md bg-primary/10 text-sm aria-pressed:bg-primary aria-pressed:text-primary-foreground disabled:bg-muted/30 disabled:text-muted-foreground"
              onClick={() => inspect(day === n ? undefined : n)}
            >
              {n}
              {entries && <span className="size-1.5 rounded-full bg-current" />}
            </button>
          );
        })}
      </div>
      {[...days]
        .sort(([a], [b]) => a - b)
        .filter(([n]) => !day || n === day)
        .map(([n, items]) => (
          <div className="flex items-start gap-3 border-t pt-2" key={n}>
            <span className="w-7 font-medium tabular-nums">{n}</span>
            <div className="space-y-2">
              {items.map((row, i) => (
                <Item row={row} key={i} />
              ))}
            </div>
          </div>
        ))}
    </div>
  );
}

function Plot({ data, kind }: { data: Data; kind: "Map" | "Graph" }) {
  const [selected, set] = useState(0);
  const active = selected < data.length ? selected : 0;
  const map = kind === "Map";
  const points = data.map((row, i) => {
    const theta = (2 * Math.PI * i) / data.length - Math.PI / 2;
    return map
      ? [24 + (Number(row.lon) + 180) * 1.2, 20 + (90 - Number(row.lat)) * 1.2]
      : [240 + Math.cos(theta) * 181, 128 + Math.sin(theta) * 103];
  });
  const indexes = new Map(data.map((r, i) => [String(r.id), i]));
  const row = data[active];
  return (
    <div className="space-y-2">
      <svg
        viewBox="0 0 480 256"
        className="max-h-96 w-full rounded-lg bg-muted/40"
        aria-hidden
      >
        {map ? (
          <g stroke="currentColor" opacity=".18">
            {Array.from({ length: 13 }, (_, i) => (
              <path
                key={i}
                d={`M${24 + i * 36} 20v216`}
                strokeWidth={i === 6 ? 2 : 1}
              />
            ))}
            {Array.from({ length: 7 }, (_, i) => (
              <path
                key={i}
                d={`M24 ${20 + i * 36}h432`}
                strokeWidth={i === 3 ? 2 : 1}
              />
            ))}
          </g>
        ) : (
          data.map((r, i) => {
            const p = indexes.get(String(r.parent));
            return p === undefined ? null : (
              <line
                key={i}
                x1={points[p][0]}
                y1={points[p][1]}
                x2={points[i][0]}
                y2={points[i][1]}
                stroke="currentColor"
                opacity={p === active || active === i ? 0.85 : 0.18}
                strokeWidth="2"
              />
            );
          })
        )}
        {points.map(([x, y], i) => (
          <g key={i} onClick={() => set(i)} className="cursor-pointer">
            <circle
              cx={x}
              cy={y}
              r={active === i ? 10 : 6}
              className="fill-primary stroke-background"
              strokeWidth="2"
            />
            {data.length <= 10 && (
              <text
                x={x}
                y={y > 45 ? y - 14 : y + 22}
                fontSize={12}
                textAnchor={x < 80 ? "start" : x > 400 ? "end" : "middle"}
                className="fill-foreground"
              >
                {label(data[i]).slice(0, 12)}
              </text>
            )}
          </g>
        ))}
      </svg>
      <div className="flex flex-wrap gap-1">
        {data.map((r, i) => (
          <button
            type="button"
            key={i}
            aria-pressed={active === i}
            className="max-w-full truncate rounded-full border px-2 py-1 text-xs aria-pressed:bg-primary aria-pressed:text-primary-foreground"
            onClick={() => set(i)}
          >
            {label(r)}
          </button>
        ))}
      </div>
      <div aria-live="polite" className="rounded-md bg-muted/40 p-3">
        <Item row={row} />
        <div className="text-xs text-muted-foreground">
          {map
            ? `${row.lat}°, ${row.lon}°`
            : row.parent != null
              ? label(data[indexes.get(String(row.parent)) ?? active]) +
                " → " +
                label(row)
              : ""}
        </div>
      </div>
    </div>
  );
}
function Tree({ data }: { data: Data }) {
  const children = group(data, (r) => String(r.parent ?? ""));
  const ids = new Set(data.map((r) => String(r.id)));
  const roots = data.filter(
    (r) => r.parent == null || !ids.has(String(r.parent)),
  );
  function branch(row: Row, depth: number): React.ReactNode {
    const items = children.get(String(row.id));
    return (
      <li key={String(row.id)}>
        {items && depth < 15 ? (
          <details open={depth === 0}>
            <summary className="cursor-pointer font-medium">
              {label(row)}
            </summary>
            <ul className="my-2 ml-2 space-y-2 border-l pl-4">
              {items.map((r) => branch(r, depth + 1))}
            </ul>
          </details>
        ) : (
          <Item row={row} />
        )}
      </li>
    );
  }
  return <ul className="space-y-2">{roots.map((r) => branch(r, 0))}</ul>;
}
export function Visuals({ kind, data }: { kind: Kind; data: Data }) {
  const { t } = useTranslation();
  const invalid = (
    <p role="status" className="rounded-lg bg-muted p-4 text-sm">
      {t("genui.unsupported")}
    </p>
  );
  if (!data.length || data.length > 100 || data.some((r) => !label(r)))
    return invalid;
  if (kind === "Calendar")
    return data.every((r) => Number.isFinite(date(r.date))) ? (
      <Calendar data={data} />
    ) : (
      invalid
    );
  if (kind === "Gantt") {
    const periods = data.map((row) => ({
      row,
      start: date(row.start),
      end: date(row.end) + 86400000,
    }));
    if (periods.some((p) => !(p.start < p.end))) return invalid;
    const min = Math.min(...periods.map((p) => p.start)),
      max = Math.max(...periods.map((p) => p.end));
    return (
      <div className="space-y-3">
        {periods.map(({ row, start, end }, i) => (
          <div key={i}>
            <div className="mb-1 flex flex-wrap items-baseline justify-between gap-1">
              <Item row={row} />
              <span className="text-xs text-muted-foreground tabular-nums">
                {String(row.start)} – {String(row.end)}
              </span>
            </div>
            <div className="h-3 rounded-full bg-muted">
              <div
                className="h-full min-w-1 rounded-full bg-primary"
                style={{
                  marginLeft: ((start - min) / (max - min)) * 100 + "%",
                  width: ((end - start) / (max - min)) * 100 + "%",
                }}
              />
            </div>
          </div>
        ))}
      </div>
    );
  }
  if (kind === "Map") {
    if (
      data.some(
        (r) =>
          typeof r.lat !== "number" ||
          typeof r.lon !== "number" ||
          Math.abs(r.lat) > 90 ||
          Math.abs(r.lon) > 180,
      )
    )
      return invalid;
    return <Plot data={data} kind={kind} />;
  }
  if (kind === "Graph" || kind === "Tree") {
    const parents = new Map(
      data.map((r) => [String(r.id), String(r.parent ?? "")]),
    );
    if (parents.size !== data.length || data.some((r) => !r.id)) return invalid;
    if (kind === "Graph") return <Plot data={data} kind={kind} />;
    for (const key of parents.keys()) {
      let cursor: string | undefined = key;
      for (let i = 0; cursor; i++) {
        if (i >= 16) return invalid;
        cursor = parents.get(cursor);
      }
    }
    return <Tree data={data} />;
  }
  if (kind === "Kanban") {
    if (data.some((r) => !r.status)) return invalid;
    return (
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,12rem),1fr))] items-start gap-2">
        {[...group(data, (r) => String(r.status))].map(([name, items]) => (
          <section
            key={name}
            className="min-w-0 space-y-2 rounded-xl bg-muted/60 p-2"
          >
            <h4 className="flex items-center justify-between gap-2 px-1 text-sm font-medium wrap-anywhere">
              {name}
              <span className="rounded-md bg-background px-1.5 text-xs text-muted-foreground">
                {items.length}
              </span>
            </h4>
            {items.map((row, i) => (
              <div
                className="rounded-lg border bg-background p-3 shadow-xs"
                key={i}
              >
                <Item row={row} />
              </div>
            ))}
          </section>
        ))}
      </div>
    );
  }
  return (
    <ul className="divide-y">
      {data.map((row, i) => (
        <li key={i} className="py-2">
          <Item row={row} />
        </li>
      ))}
    </ul>
  );
}
