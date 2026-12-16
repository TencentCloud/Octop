import type { ReactNode } from "react";
import { cn } from "@octop/ui";
import { Search } from "lucide-react";
import { useFilteredList } from "../../hooks/useFilteredList";

export const pickerStyles = {
  itemText: "flex min-w-0 flex-1 flex-col gap-0.5",
  itemName: "truncate text-sm leading-[1.25] font-medium text-foreground",
  itemDesc: "truncate text-[11px] leading-[1.3] text-muted-foreground",
} as const;

export type PickerPanelWidth = "wide" | "narrow" | "compact";

interface SearchablePickerPanelProps<T> {
  items: T[];
  filterFn: (item: T, query: string) => boolean;
  searchPlaceholder: string;
  emptyMessage: string;
  width?: PickerPanelWidth;
  renderItem: (item: T) => ReactNode;
  /** Optional grouping: consecutive items with the same key get a header. */
  getGroupKey?: (item: T) => string;
  renderGroupHeader?: (key: string, firstItem: T) => ReactNode;
  footerIcon: ReactNode;
  footerLabel: string;
  onFooterClick: () => void;
  /** Soften the footer (e.g. remote-bridge “edit on peer” hint). */
  footerMuted?: boolean;
  /** Optional row(s) rendered between the list and the primary footer. */
  beforeFooter?: ReactNode;
}

export default function SearchablePickerPanel<T>({
  items,
  filterFn,
  searchPlaceholder,
  emptyMessage,
  width = "wide",
  renderItem,
  getGroupKey,
  renderGroupHeader,
  footerIcon,
  footerLabel,
  onFooterClick,
  footerMuted = false,
  beforeFooter,
}: SearchablePickerPanelProps<T>) {
  const { query, setQuery, filtered } = useFilteredList(items, filterFn);
  const panelClass = cn(
    "flex flex-col p-1 group-[]/flyout:p-0",
    width === "compact"
      ? "w-[240px] max-w-[min(240px,calc(100vw-32px))]"
      : width === "narrow"
      ? "w-[280px] max-w-[min(280px,calc(100vw-32px))]"
      : "w-[360px] max-w-[min(360px,calc(100vw-32px))]",
  );

  return (
    <div className={panelClass} data-picker-panel="">
      <div
        className="group/search relative mx-1.5 mt-1.5 mb-0.5"
        data-picker-search=""
      >
        <input
          type="search"
          className="box-border h-8 w-full rounded-lg border border-input bg-popover pr-2.5 pl-[30px] text-[13px] leading-[1.4] text-foreground transition-[border-color,box-shadow] duration-150 outline-none placeholder:text-muted-foreground hover:not-focus:border-[var(--border-strong)] focus:border-primary/40 focus:ring-2 focus:ring-primary/12"
          placeholder={searchPlaceholder}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <Search
          size={14}
          className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-muted-foreground transition-colors duration-150 group-focus-within/search:text-foreground/80"
          aria-hidden
        />
      </div>

      <div
        className="flex max-h-[320px] flex-col gap-0.5 overflow-y-auto px-1.5 pt-1 pb-1.5"
        data-picker-list=""
      >
        {filtered.length === 0 ? (
          <div className="px-2 py-6 text-center text-sm text-muted-foreground">
            {emptyMessage}
          </div>
        ) : (
          filtered.map((item, index) => {
            const groupKey = getGroupKey?.(item) ?? "";
            const prevKey =
              index > 0 ? getGroupKey?.(filtered[index - 1]) ?? "" : null;
            const showHeader =
              Boolean(getGroupKey && renderGroupHeader) && groupKey !== prevKey;
            return (
              <div key={index}>
                {showHeader ? renderGroupHeader?.(groupKey, item) : null}
                {renderItem(item)}
              </div>
            );
          })
        )}
      </div>

      {beforeFooter}

      <div className="my-1 h-px w-full bg-border" />
      <button
        type="button"
        className={cn(
          "flex w-full select-none items-center justify-center gap-1.5 rounded-sm border-0 bg-transparent px-2 py-1.5 text-sm outline-none transition-colors focus-visible:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
          footerMuted
            ? "cursor-default text-muted-foreground"
            : "cursor-pointer text-muted-foreground hover:bg-accent hover:text-foreground",
        )}
        data-picker-footer=""
        onClick={onFooterClick}
      >
        {footerIcon}
        <span>{footerLabel}</span>
      </button>
    </div>
  );
}
