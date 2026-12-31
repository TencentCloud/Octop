import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  Undo2,
  Redo2,
} from "lucide-react";
import { rows, maxSource } from "./surface";
import {
  filterRecords,
  readSheet,
  downloadSheet,
  type Records,
} from "./spreadsheet";

const control =
  "inline-flex items-center justify-center rounded-md border border-border bg-background px-2 py-1.5 hover:bg-muted disabled:opacity-40";
export function DataGrid({
  columns,
  data,
  query,
  search,
  edit,
}: {
  columns: string[];
  data: Records;
  query: string;
  search: (s: string) => void;
  edit?: (rows: Records) => void;
}) {
  const { t } = useTranslation();
  const [page, setPage] = useState(0);
  const [sort, setSort] = useState<{ key: string; descending: boolean } | null>(
    null,
  );
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState(false);
  const [past, back] = useState<Records[]>([]);
  const [future, forward] = useState<Records[]>([]);
  function change(next: Records) {
    if (JSON.stringify(next).length > maxSource) {
      setError(true);
      return;
    }
    back([...past.slice(-9), data]);
    forward([]);
    edit?.(next);
    setError(false);
  }
  const list = filterRecords(data, columns, query);
  if (sort)
    list.sort((a, b) => {
      const x = a.row[sort.key],
        y = b.row[sort.key];
      return (
        (typeof x === "number" && typeof y === "number"
          ? x - y
          : String(x ?? "").localeCompare(String(y ?? ""), undefined, {
              numeric: true,
            })) * (sort.descending ? -1 : 1)
      );
    });
  const current = Math.min(page, Math.max(0, Math.ceil(list.length / 10) - 1));
  return (
    <div className="min-w-0 space-y-2">
      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        <input
          type="search"
          aria-label={t("genui.filter")}
          placeholder={t("genui.filter")}
          value={query}
          onChange={(e) => {
            search(e.target.value);
            setPage(0);
          }}
          className="min-w-24 flex-1 rounded-md border bg-background px-2 py-1.5"
        />
        {edit && (
          <>
            <button
              type="button"
              aria-pressed={editing}
              className={control}
              onClick={() => setEditing(!editing)}
            >
              {t(editing ? "genui.done" : "genui.edit")}
            </button>
            {(editing || past.length > 0 || future.length > 0) && (
              <>
                <button
                  type="button"
                  aria-label={t("genui.undo")}
                  disabled={!past.length}
                  className={control}
                  onClick={() => {
                    forward([...future, data]);
                    edit(past[past.length - 1]);
                    back(past.slice(0, -1));
                  }}
                >
                  <Undo2 size={14} />
                </button>
                <button
                  type="button"
                  aria-label={t("genui.redo")}
                  disabled={!future.length}
                  className={control}
                  onClick={() => {
                    back([...past, data]);
                    edit(future[future.length - 1]);
                    forward(future.slice(0, -1));
                  }}
                >
                  <Redo2 size={14} />
                </button>
              </>
            )}
            {editing && (
              <label
                className={control + " cursor-pointer focus-within:ring-2"}
              >
                {t("genui.import")}
                <input
                  type="file"
                  className="sr-only"
                  accept=".xlsx,.csv"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    if (!file) return;
                    try {
                      const result = rows(await readSheet(file, columns));
                      if (!result.length) {
                        setError(true);
                        return;
                      }
                      change(result);
                      search("");
                      setPage(0);
                    } catch {
                      setError(true);
                    }
                  }}
                />
              </label>
            )}
          </>
        )}
        {(["csv", "xlsx"] as const).map((format) => (
          <button
            type="button"
            key={format}
            className={control}
            onClick={() =>
              downloadSheet(
                columns,
                list.map((i) => i.row),
                format,
              ).catch(() => setError(true))
            }
          >
            {format.toUpperCase()}
          </button>
        ))}
      </div>
      {editing && (
        <p className="text-xs text-muted-foreground">{t("genui.importHint")}</p>
      )}
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {t("genui.sheetError")}
        </p>
      )}
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-left text-sm">
          <thead className="sticky top-0 bg-muted">
            <tr>
              {columns.map((key) => {
                const direction =
                  sort?.key === key
                    ? sort.descending
                      ? "descending"
                      : "ascending"
                    : "none";
                const Icon =
                  direction === "none"
                    ? ArrowUpDown
                    : direction === "ascending"
                      ? ArrowUp
                      : ArrowDown;
                return (
                  <th key={key} className="px-3 py-2" aria-sort={direction}>
                    <button
                      type="button"
                      className="inline-flex items-center gap-1 whitespace-nowrap"
                      onClick={() => {
                        setPage(0);
                        setSort({ key, descending: direction === "ascending" });
                      }}
                    >
                      {key}
                      <Icon className="size-3 text-muted-foreground" />
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {list
              .slice(current * 10, current * 10 + 10)
              .map(({ row, index }) => (
                <tr key={index} className="border-t hover:bg-muted/40">
                  {columns.map((key) => {
                    const v = row[key];
                    const value = String(v ?? "");
                    return (
                      <td key={key} className="px-3 py-2 tabular-nums">
                        {editing ? (
                          <input
                            key={value}
                            aria-label={key + " " + (index + 1)}
                            className="w-28 rounded border bg-background p-1"
                            maxLength={4096}
                            defaultValue={value}
                            onKeyDown={(e) => {
                              if (e.key === "Escape") {
                                e.stopPropagation();
                                e.currentTarget.value = value;
                                e.currentTarget.blur();
                              } else if (e.key === "Enter") {
                                e.preventDefault();
                                e.currentTarget.blur();
                              }
                            }}
                            onBlur={(e) => {
                              const next = e.target.value;
                              if (next === value) return;
                              const parsed =
                                typeof v === "number" &&
                                next.trim() &&
                                Number.isFinite(Number(next))
                                  ? Number(next)
                                  : typeof v === "boolean" &&
                                      /^(true|false)$/.test(next)
                                    ? next === "true"
                                    : next;
                              change(
                                data.map((r, i) =>
                                  i === index ? { ...r, [key]: parsed } : r,
                                ),
                              );
                            }}
                          />
                        ) : (
                          value
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
          </tbody>
        </table>
      </div>
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <span role="status">
          {list.length ? current * 10 + 1 : 0}–
          {Math.min(list.length, current * 10 + 10)} / {list.length}
        </span>
        {list.length > 10 && (
          <>
            <button
              type="button"
              className={control}
              disabled={!current}
              aria-label={t("genui.previous")}
              onClick={() => setPage(current - 1)}
            >
              <ChevronLeft size={14} />
            </button>
            <button
              type="button"
              className={control}
              disabled={(current + 1) * 10 >= list.length}
              aria-label={t("genui.next")}
              onClick={() => setPage(current + 1)}
            >
              <ChevronRight size={14} />
            </button>
          </>
        )}
      </div>
    </div>
  );
}
