/* eslint-disable @typescript-eslint/no-explicit-any */
import { useMemo, type CSSProperties, type ReactNode } from "react";

import { cn } from "../lib/utils";
import { uiText } from "../lib/locale";
import { ChevronLeftIcon, ChevronRightIcon } from "./icons";
import { Select } from "./select";

export interface PaginationProps {
  current?: number;
  defaultCurrent?: number;
  pageSize?: number;
  defaultPageSize?: number;
  total?: number;
  onChange?: (page: number, pageSize: number) => void;
  onShowSizeChange?: (current: number, size: number) => void;
  showSizeChanger?: boolean;
  pageSizeOptions?: Array<number | string>;
  showQuickJumper?: boolean;
  showTotal?: (total: number, range: [number, number]) => ReactNode;
  hideOnSinglePage?: boolean;
  simple?: boolean;
  size?: "small" | "default";
  align?: "left" | "center" | "right";
  disabled?: boolean;
  className?: string;
  style?: CSSProperties;
  itemRender?: (
    page: number,
    type: "page" | "prev" | "next" | "jump-prev" | "jump-next",
    original: ReactNode,
  ) => ReactNode;
}

function pageList(
  current: number,
  totalPages: number,
): Array<number | "ellipsis-start" | "ellipsis-end"> {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, index) => index + 1);
  }
  if (current <= 4) {
    return [1, 2, 3, 4, 5, "ellipsis-end", totalPages];
  }
  if (current >= totalPages - 3) {
    return [
      1,
      "ellipsis-start",
      totalPages - 4,
      totalPages - 3,
      totalPages - 2,
      totalPages - 1,
      totalPages,
    ];
  }
  return [
    1,
    "ellipsis-start",
    current - 1,
    current,
    current + 1,
    "ellipsis-end",
    totalPages,
  ];
}

export function Pagination({
  current = 1,
  pageSize = 10,
  total = 0,
  onChange,
  onShowSizeChange,
  showSizeChanger = false,
  pageSizeOptions = [10, 20, 50, 100],
  showQuickJumper = false,
  showTotal,
  hideOnSinglePage = false,
  simple = false,
  size = "default",
  align = "right",
  disabled = false,
  className,
  style,
}: PaginationProps) {
  const totalPages = Math.max(1, Math.ceil(total / Math.max(1, pageSize)));
  const pages = useMemo(
    () => pageList(current, totalPages),
    [current, totalPages],
  );

  if (hideOnSinglePage && totalPages <= 1) return null;

  const goto = (page: number) => {
    if (disabled) return;
    const next = Math.min(Math.max(1, page), totalPages);
    if (next !== current) onChange?.(next, pageSize);
  };

  const buttonClass = cn(
    "inline-flex cursor-pointer items-center justify-center rounded-md border border-transparent text-sm font-medium tabular-nums transition-colors outline-none focus-visible:border-(--border-strong) focus-visible:ring-2 focus-visible:ring-black/8 dark:focus-visible:ring-white/12",
    "hover:bg-accent hover:text-accent-foreground disabled:pointer-events-none disabled:opacity-50",
    size === "small" ? "size-8" : "size-9",
  );

  if (simple) {
    return (
      <div className={cn("flex items-center gap-1", className)} style={style}>
        <button
          type="button"
          className={buttonClass}
          disabled={current <= 1}
          onClick={() => goto(current - 1)}
          aria-label={uiText("上一页", "Previous page")}
        >
          <ChevronLeftIcon className="size-4" />
        </button>
        <span className="px-1 text-sm tabular-nums text-muted-foreground">
          {current} / {totalPages}
        </span>
        <button
          type="button"
          className={buttonClass}
          disabled={current >= totalPages}
          onClick={() => goto(current + 1)}
          aria-label={uiText("下一页", "Next page")}
        >
          <ChevronRightIcon className="size-4" />
        </button>
      </div>
    );
  }

  return (
    <div
      data-slot="pagination"
      className={cn(
        "flex flex-wrap items-center gap-1",
        align === "center" && "justify-center",
        align === "right" && "justify-end",
        align === "left" && "justify-start",
        className,
      )}
      style={style}
    >
      {showTotal ? (
        <span className="mr-2 text-sm text-muted-foreground">
          {showTotal(total, [
            Math.min((current - 1) * pageSize + 1, total),
            Math.min(current * pageSize, total),
          ])}
        </span>
      ) : null}
      <button
        type="button"
        className={buttonClass}
        disabled={current <= 1}
        onClick={() => goto(current - 1)}
        aria-label={uiText("上一页", "Previous page")}
      >
        <ChevronLeftIcon className="size-4" />
      </button>
      {pages.map((page, index) =>
        typeof page === "number" ? (
          <button
            key={page}
            type="button"
            onClick={() => goto(page)}
            aria-current={page === current ? "page" : undefined}
            className={cn(
              buttonClass,
              "border",
              page === current
                ? "border-input bg-background text-foreground shadow-xs hover:bg-accent hover:text-accent-foreground dark:border-input dark:bg-input/30"
                : "border-transparent",
            )}
          >
            {page}
          </button>
        ) : (
          <span
            key={`${page}-${index}`}
            className="px-1 text-sm text-muted-foreground"
          >
            ···
          </span>
        ),
      )}
      <button
        type="button"
        className={buttonClass}
        disabled={current >= totalPages}
        onClick={() => goto(current + 1)}
        aria-label={uiText("下一页", "Next page")}
      >
        <ChevronRightIcon className="size-4" />
      </button>
      {showSizeChanger ? (
        <div className="min-w-27 w-fit">
          <Select
            size="small"
            value={pageSize}
            options={pageSizeOptions.map((option) => ({
              value: Number(option),
              label: uiText(`${option} 条/页`, `${option} / page`),
            }))}
            onChange={(next: unknown) => {
              onShowSizeChange?.(1, Number(next));
              onChange?.(1, Number(next));
            }}
          />
        </div>
      ) : null}
      {showQuickJumper ? (
        <label className="flex items-center gap-1 text-sm text-muted-foreground">
          {uiText("跳至", "Go to")}
          <input
            type="number"
            min={1}
            max={totalPages}
            onKeyDown={(event) => {
              if (event.key !== "Enter") return;
              const value = Number((event.target as HTMLInputElement).value);
              if (!Number.isNaN(value)) goto(value);
            }}
            className="h-8 w-12 rounded-md border border-input bg-transparent px-2 text-center text-sm shadow-xs outline-none focus-visible:border-(--border-strong) focus-visible:ring-2 focus-visible:ring-black/8 dark:focus-visible:ring-white/12"
          />
        </label>
      ) : null}
    </div>
  );
}

export default Pagination;
