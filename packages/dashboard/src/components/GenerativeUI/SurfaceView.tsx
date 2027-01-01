import { Fragment, useContext, useState, type ReactNode } from "react";
import { Button } from "@octop/ui";
import { useTranslation } from "react-i18next";
import { PanelRightOpen, Send } from "lucide-react";
import { GenerativeContext } from "./Context";
import { lookup, put, rows, type Surface } from "./surface";

import { FormSummary, type Action } from "./FormSummary";
import { DataGrid } from "./DataGrid";
import { filterRecords } from "./spreadsheet";
import { snapshot, surfaceHeading, timelineItems, maxSource } from "./surface";
import { OpenWorkspace } from "./Context";
import { Chart } from "./Chart";
import { Visuals } from "./Visuals";

const field = "flex min-w-0 flex-col gap-1 text-sm font-medium";
const input =
  "min-w-0 rounded-md border bg-background px-3 py-2 text-sm font-normal";
export function SurfaceView({
  surface,
  partial,
  onDraft,
}: {
  surface: Surface;
  onDraft?: (source: string) => void;
  partial: boolean;
}) {
  const { t } = useTranslation();
  const host = useContext(GenerativeContext);
  // Apply local edits over the latest server snapshot. A patch can replace
  // unrelated data without resetting a partially completed form.
  const [edits, change] = useState<Map<string, unknown>>(() => new Map());
  let model = surface.model;
  for (const [path, value] of edits) {
    try {
      model = put(model, path, value);
    } catch {
      /* A removed row can no longer be edited. */
    }
  }
  const open = useContext(OpenWorkspace);
  const [error, fail] = useState(false);
  const [checking, validate] = useState(false);
  const [filters, filter] = useState<
    Record<string, { query: string; columns: string[] }>
  >({});
  const [tabs, selectTab] = useState<Record<string, number>>({});
  const [confirmation, review] = useState<{
    action: Action;
    wire: string;
    basis: string;
  } | null>(null);
  const pending =
    confirmation && confirmation.basis === snapshot(surface, model)
      ? confirmation
      : null;
  const hasAction = Array.from(surface.nodes.values()).some(
    (n) => n.component === "Button",
  );
  const compactForm =
    hasAction &&
    !Array.from(surface.nodes.values()).some(
      (n) =>
        n.component === "Chart" ||
        n.component === "Table" ||
        n.component === "Tabs",
    );
  const read = (v: unknown) => lookup(partial ? surface.model : model, v);
  const label = (v: unknown) => {
    const data = read(v);
    return typeof data === "string" || typeof data === "number"
      ? String(data)
      : "";
  };
  const bind = (path: string, value: unknown) => {
    review(null);
    let source: string;
    try {
      const next = put(model, path, value);
      source = snapshot(surface, next);
      if (source.length > maxSource) {
        fail(true);
        return;
      }
      change(new Map(edits).set(path, value));
      fail(false);
    } catch {
      fail(true);
      return;
    }
    onDraft?.(source);
  };
  function issue(node: NonNullable<ReturnType<typeof surface.nodes.get>>) {
    if (!("value" in node)) return false;
    const v = read(node.value);
    const empty = Array.isArray(v)
      ? !v.length
      : typeof v === "string"
        ? !v.trim()
        : v == null || v === false;
    if (empty) return "required" in node && node.required === true;
    if (node.component !== "TextField") return false;
    return node.format === "email"
      ? !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(v))
      : node.format === "number" && !Number.isFinite(Number(v));
  }
  function shown(node: NonNullable<ReturnType<typeof surface.nodes.get>>) {
    return (
      !node.visibleWhen ||
      read(node.visibleWhen.value) === node.visibleWhen.equals
    );
  }
  function invalidFields() {
    const found: string[] = [];
    function visit(key: string) {
      const n = surface.nodes.get(key);
      if (!n || !shown(n)) return;
      if (issue(n) && "label" in n) found.push(label(n.label));
      if ("children" in n) n.children.forEach(visit);
      if ("child" in n) visit(n.child);
      if ("tabs" in n) n.tabs.forEach((tab) => visit(tab.child));
    }
    visit("root");
    return found;
  }
  const invalid = checking ? invalidFields() : [];
  function render(id: string): ReactNode {
    const node = surface.nodes.get(id);
    if (!node)
      return <div className="h-5 motion-safe:animate-pulse rounded bg-muted" />;
    if (!shown(node)) return null;
    switch (node.component) {
      case "Calendar":
      case "Kanban":
      case "Gantt":
      case "Map":
      case "Graph":
      case "Tree":
      case "Repeater":
        return <Visuals kind={node.component} data={rows(read(node.rows))} />;
      case "Column":
      case "List":
      case "Row":
        return (
          <div
            className={
              node.component === "Row"
                ? "flex flex-wrap items-end gap-3 *:min-w-0 *:flex-1 *:basis-36"
                : "flex min-w-0 flex-col gap-3"
            }
          >
            {node.children.map((k, i) => (
              <Fragment key={i}>{render(k)}</Fragment>
            ))}
          </div>
        );
      case "Metric":
        return (
          <div className="rounded-xl border bg-muted/30 p-3">
            <div className="text-xs text-muted-foreground">
              {label(node.label)}
            </div>
            <div className="my-1 text-2xl font-semibold tracking-tight tabular-nums">
              {label(node.value)}
            </div>
            {node.detail && (
              <div className="text-xs text-muted-foreground">
                {label(node.detail)}
              </div>
            )}
          </div>
        );
      case "Callout":
        return (
          <aside className="rounded-lg border-l-4 border-primary bg-primary/5 p-3">
            <strong>{label(node.title)}</strong>
            <div>{label(node.text)}</div>
          </aside>
        );
      case "Accordion":
        return (
          <details className="rounded-lg border p-3">
            <summary className="cursor-pointer font-medium">
              {label(node.title)}
            </summary>
            <div className="pt-3">{render(node.child)}</div>
          </details>
        );
      case "MultiSelect": {
        const v = read(node.value);
        const values = Array.isArray(v)
          ? v.filter((x) => typeof x === "string")
          : [];
        return (
          <fieldset className="m-0 flex flex-wrap gap-3 border-0 p-0">
            <legend className="mb-2 font-medium">{label(node.label)}</legend>
            {node.options.map((o) => (
              <label key={o.value} className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={values.includes(o.value)}
                  onChange={(e) =>
                    bind(
                      node.value.path,
                      e.target.checked
                        ? [...values, o.value]
                        : values.filter((x) => x !== o.value),
                    )
                  }
                />
                {label(o.label)}
              </label>
            ))}
          </fieldset>
        );
      }
      case "Text":
        return (
          <div
            className={
              node.variant === "caption"
                ? "text-xs text-muted-foreground"
                : node.variant?.startsWith("h")
                  ? "text-base font-semibold tracking-tight"
                  : "whitespace-pre-wrap"
            }
          >
            {label(node.text)}
          </div>
        );
      case "Card":
        return (
          <div className="rounded-xl border bg-card p-4 text-card-foreground">
            {render(node.child)}
          </div>
        );
      case "Divider":
        return <hr className="border-border" />;
      case "Tabs": {
        const active = Number.isInteger(tabs[id]) ? tabs[id] : 0;
        return (
          <div className="space-y-3">
            <div className="flex gap-4 overflow-auto border-b">
              {node.tabs.map((tab, i) => (
                <button
                  type="button"
                  key={i}
                  aria-pressed={active === i}
                  className={
                    active === i
                      ? "border-b-2 border-primary py-2 font-medium"
                      : "py-2 text-muted-foreground"
                  }
                  onClick={() => selectTab({ ...tabs, [id]: i })}
                >
                  {label(tab.title)}
                </button>
              ))}
            </div>
            {render((node.tabs[active] ?? node.tabs[0]).child)}
            {node.steps && (
              <div className="flex items-center justify-between gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={active === 0}
                  onClick={() => selectTab({ ...tabs, [id]: active - 1 })}
                >
                  {t("genui.backStep")}
                </Button>
                <span className="text-xs text-muted-foreground">
                  {active + 1} / {node.tabs.length}
                </span>
                <Button
                  size="sm"
                  disabled={active + 1 >= node.tabs.length}
                  onClick={() => selectTab({ ...tabs, [id]: active + 1 })}
                >
                  {t("genui.nextStep")}
                </Button>
              </div>
            )}
          </div>
        );
      }
      case "TextField":
      case "DateTimeInput": {
        const value = label(node.value);
        const type =
          node.component === "TextField"
            ? "text"
            : node.enableDate === false
              ? "time"
              : node.enableTime
                ? "datetime-local"
                : "date";
        const normalized =
          type === "datetime-local" ? value.replace(" ", "T") : value;
        const valid =
          type === "text" ||
          !value ||
          (type === "time"
            ? /^\d{2}:\d{2}(:\d{2})?$/
            : type === "date"
              ? /^\d{4}-\d{2}-\d{2}$/
              : /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/
          ).test(normalized);
        return (
          <label className={field}>
            {label(node.label)}
            <input
              className={input}
              type={valid ? type : "text"}
              aria-required={node.required}
              aria-invalid={checking && issue(node)}
              inputMode={
                node.component === "TextField" && node.format === "number"
                  ? "decimal"
                  : undefined
              }
              maxLength={4096}
              value={valid ? normalized : value}
              onChange={(e) => bind(node.value.path, e.target.value)}
            />
          </label>
        );
      }
      case "ChoicePicker":
        return (
          <label className={field}>
            {label(node.label)}
            <select
              className={input}
              value={label(node.value)}
              onChange={(e) => bind(node.value.path, e.target.value)}
            >
              <option value="">—</option>
              {label(node.value) &&
                !node.options.some((o) => o.value === label(node.value)) && (
                  <option disabled value={label(node.value)}>
                    {label(node.value)}
                  </option>
                )}
              {node.options.map((o) => (
                <option key={o.value} value={o.value}>
                  {label(o.label)}
                </option>
              ))}
            </select>
          </label>
        );
      case "CheckBox":
        return (
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              className="accent-primary"
              checked={read(node.value) === true}
              onChange={(e) => bind(node.value.path, e.target.checked)}
            />
            {label(node.label)}
          </label>
        );
      case "Slider":
        return (
          <label className={field}>
            {label(node.label)} · {label(node.value) || node.min || 0}
            <input
              type="range"
              className="w-full accent-primary"
              min={node.min ?? 0}
              max={node.max ?? 100}
              value={label(node.value) || node.min || 0}
              onChange={(e) => bind(node.value.path, e.target.valueAsNumber)}
            />
          </label>
        );
      case "Progress":
        return (
          <label className={field}>
            {label(node.label)}
            <progress
              className="w-full accent-primary"
              max={100}
              value={Number(label(node.value)) || 0}
            />
          </label>
        );
      case "Chart": {
        const data = rows(read(node.rows));
        const f = !Array.isArray(node.rows) && filters[node.rows.path];
        return (
          <Chart
            partial={partial}
            node={node}
            data={
              f
                ? filterRecords(data, f.columns, f.query).map((x) => x.row)
                : data
            }
          />
        );
      }
      case "Table": {
        const path = Array.isArray(node.rows) ? null : node.rows.path;
        const key = path ?? "table:" + id;
        return (
          <DataGrid
            columns={node.columns}
            data={rows(read(node.rows))}
            query={filters[key]?.query ?? ""}
            search={(query) =>
              filter({ ...filters, [key]: { query, columns: node.columns } })
            }
            edit={path ? (data) => bind(path, data) : undefined}
          />
        );
      }
      case "Timeline":
        return (
          <ol className="ml-2 space-y-4 border-l pl-5">
            {timelineItems(read(node.items)).map((entry, i) => (
              <li key={i} className="relative list-none">
                <span className="absolute top-1.5 -left-6 size-2 rounded-full bg-primary" />
                <strong>{label(entry.title)}</strong>
                <div className="text-muted-foreground">
                  {label(entry.detail)}
                </div>
              </li>
            ))}
          </ol>
        );
      case "Button": {
        const { event } = node.action;
        return (
          <Button
            type="button"
            disabled={!host?.review || partial || surface.degraded}
            onClick={() => {
              validate(true);
              if (invalidFields().length) return;
              const context = Object.fromEntries(
                Object.entries(event.context ?? {}).map(([k, v]) => [
                  k,
                  read(v),
                ]),
              );
              const action = {
                name: event.name,
                surfaceId: surface.id,
                sourceComponentId: id,
                timestamp: new Date().toISOString(),
                context,
              };
              review({
                action,
                wire: JSON.stringify({ version: "1.0", action }),
                basis: snapshot(surface, model),
              });
            }}
          >
            {render(node.child)}
          </Button>
        );
      }
    }
  }
  return (
    <section
      className={`my-3 flex min-w-0 flex-col gap-3 whitespace-normal rounded-xl border bg-background p-4 text-sm text-foreground shadow-xs ${pending || compactForm ? "max-w-lg" : ""}`}
    >
      {surface.degraded && (
        <div role="status" className="rounded-md bg-muted p-2 text-xs">
          {t("genui.degraded")}
        </div>
      )}
      {error && <div role="alert">{t("genui.tooLarge")}</div>}
      {!!invalid.length && (
        <p
          role="alert"
          className="rounded-md bg-destructive/10 p-2 text-destructive"
        >
          {t("genui.checkFields", {
            fields: invalid.join(t("genui.separator")),
          })}
        </p>
      )}
      <fieldset
        hidden={!!pending}
        className="m-0 min-w-0 border-0 p-0"
        disabled={partial}
      >
        {render("root")}
      </fieldset>
      {!partial && !pending && (
        <div className="flex flex-wrap items-start justify-between gap-2 border-t pt-2">
          <details className="min-w-0 flex-1 text-xs text-muted-foreground">
            <summary className="cursor-pointer py-2">
              {t("genui.inspect")}
            </summary>
            <pre className="max-h-48 overflow-auto">
              {JSON.stringify(model, null, 2)}
            </pre>
          </details>
          {open && !surface.degraded && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() =>
                open({
                  kind: "a2ui",
                  source: snapshot(surface, model),
                  title: (surfaceHeading(surface, model) || surface.id).slice(
                    0,
                    120,
                  ),
                })
              }
            >
              <PanelRightOpen size={14} />
              {t("genui.expand")}
            </Button>
          )}
        </div>
      )}
      {!host?.review && !partial && hasAction && (
        <p className="m-0 text-xs text-muted-foreground">
          {t("genui.readOnly")}
        </p>
      )}
      {pending && (
        <FormSummary surface={{ ...surface, model }} {...pending}>
          {pending.wire.length > 16000 && (
            <div role="alert">{t("genui.tooLarge")}</div>
          )}
          <div className="ml-auto flex flex-wrap justify-end gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => review(null)}
            >
              {t("genui.backToForm")}
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={!host?.review || pending.wire.length > 16000}
              onClick={() => {
                host?.review?.(pending.wire);
                review(null);
              }}
            >
              <Send className="size-3" />
              {t("genui.send")}
            </Button>
          </div>
        </FormSummary>
      )}
    </section>
  );
}
