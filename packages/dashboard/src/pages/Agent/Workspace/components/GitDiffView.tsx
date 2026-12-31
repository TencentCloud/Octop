/**
 * GitDiffView — unified-diff renderer with line numbers and row tinting.
 * Pure presentational; parsing lives in parseUnifiedDiff for tests.
 */

import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Alert, cn } from "@octop/ui";

const DIFF_ROW_KIND_CLASS: Record<DiffRow["kind"], string> = {
  add: "[--git-diff-tint-color:rgb(46,160,67)] [--git-diff-tint-pct:14%] bg-[color-mix(in_srgb,rgb(46,160,67)_14%,transparent)]",
  del: "[--git-diff-tint-color:rgb(248,81,73)] [--git-diff-tint-pct:14%] bg-[color-mix(in_srgb,rgb(248,81,73)_14%,transparent)]",
  hunk: "[--git-diff-tint-color:rgb(9,105,218)] [--git-diff-tint-pct:8%] border-y border-border/40 bg-[color-mix(in_srgb,rgb(9,105,218)_8%,transparent)] py-0.5 text-[11px] text-muted-foreground",
  meta: "py-0.5 text-[11px] italic text-muted-foreground",
  ctx: "",
};

const DIFF_TEXT_KIND_CLASS: Record<DiffRow["kind"], string> = {
  add: "text-[#1a7f37] dark:text-[#3fb950]",
  del: "text-[#cf222e] dark:text-[#f85149]",
  ctx: "text-foreground/80",
  hunk: "",
  meta: "",
};

const DIFF_GUTTER_BASE_CLASS =
  "sticky z-1 w-9 shrink-0 overflow-hidden pr-1.5 text-right text-[11px] tabular-nums select-none text-muted-foreground/75 bg-[color-mix(in_srgb,var(--git-diff-tint-color,transparent)_var(--git-diff-tint-pct,0%),var(--git-diff-surface,var(--background)))]";

function isBoilerplateDiffHeader(row: DiffRow): boolean {
  if (row.kind !== "meta") return false;
  return (
    row.text.startsWith("diff --git ") ||
    row.text.startsWith("index ") ||
    row.text.startsWith("--- ") ||
    row.text.startsWith("+++ ")
  );
}

export interface DiffRow {
  kind: "meta" | "hunk" | "add" | "del" | "ctx";
  oldNo: number | null;
  newNo: number | null;
  text: string;
}

const HUNK_RE = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

export function parseUnifiedDiff(text: string): DiffRow[] {
  const rows: DiffRow[] = [];
  let oldNo = 0;
  let newNo = 0;
  for (const line of text.split("\n")) {
    if (!line) continue;
    if (line.startsWith("@@")) {
      const m = HUNK_RE.exec(line);
      if (m) {
        oldNo = Number(m[1]);
        newNo = Number(m[2]);
      }
      rows.push({ kind: "hunk", oldNo: null, newNo: null, text: line });
    } else if (
      line.startsWith("diff --git") ||
      line.startsWith("index ") ||
      line.startsWith("--- ") ||
      line.startsWith("+++ ") ||
      line.startsWith("old mode") ||
      line.startsWith("new mode") ||
      line.startsWith("similarity index") ||
      line.startsWith("rename from") ||
      line.startsWith("rename to") ||
      line.startsWith("copy from") ||
      line.startsWith("copy to") ||
      line.startsWith("Binary files") ||
      line.startsWith("new file mode") ||
      line.startsWith("deleted file mode") ||
      line.startsWith("\\")
    ) {
      rows.push({ kind: "meta", oldNo: null, newNo: null, text: line });
    } else if (line.startsWith("+")) {
      rows.push({ kind: "add", oldNo: null, newNo: newNo++, text: line });
    } else if (line.startsWith("-")) {
      rows.push({ kind: "del", oldNo: oldNo++, newNo: null, text: line });
    } else {
      rows.push({
        kind: "ctx",
        oldNo: oldNo++,
        newNo: newNo++,
        text: line,
      });
    }
  }
  return rows;
}

interface GitDiffViewProps {
  diff: string;
  truncated?: boolean;
}

export default function GitDiffView({ diff, truncated }: GitDiffViewProps) {
  const { t } = useTranslation();
  const visibleRows = useMemo(
    () => parseUnifiedDiff(diff).filter((r) => !isBoilerplateDiffHeader(r)),
    [diff],
  );

  if (!diff.trim()) {
    return (
      <div className="p-6 text-center text-xs text-muted-foreground">
        {t("git.emptyDiff", "没有差异")}
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {truncated && (
        <Alert
          type="warning"
          showIcon
          message={t("git.diffTruncated", "差异过大，已截断显示")}
          className="mx-2.5 mt-2 mb-0 shrink-0"
        />
      )}
      <div className="flex min-h-0 flex-1 flex-col overflow-auto bg-(--git-diff-surface,var(--background)) font-mono text-[12px] leading-[1.55]">
        <div className="flex w-max min-w-full flex-col">
          {visibleRows.map((row, i) => (
            <div
              key={i}
              className={cn(
                "flex items-stretch whitespace-pre",
                DIFF_ROW_KIND_CLASS[row.kind],
              )}
            >
              <span className={cn(DIFF_GUTTER_BASE_CLASS, "left-0")}>
                {row.oldNo ?? ""}
              </span>
              <span
                className={cn(
                  DIFF_GUTTER_BASE_CLASS,
                  "left-9 border-r border-border/50",
                )}
              >
                {row.newNo ?? ""}
              </span>
              <span
                className={cn(
                  "flex-1 pr-3 pl-2 whitespace-pre",
                  DIFF_TEXT_KIND_CLASS[row.kind],
                )}
              >
                {row.text}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
