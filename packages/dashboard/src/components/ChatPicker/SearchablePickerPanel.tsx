import type { ReactNode } from "react";
import { cn } from "@octop/ui";
import { Search } from "lucide-react";
import { useFilteredList } from "@/hooks/useFilteredList";

export const pickerStyles = {
  itemText: "flex min-w-0 flex-1 flex-col gap-0.5",
  itemName: "truncate text-[13px] leading-[1.25] font-medium text-foreground",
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
    "flex flex-col p-1 group-[]/flyout:min-h-0 group-[]/flyout:p-0",
    width === "compact"
      ? "w-60 max-w-[min(240px,calc(100vw-32px))]"
      : width === "narrow"
        ? "w-70 max-w-[min(280px,calc(100vw-32px))]"
        : "w-90 max-w-[min(360px,calc(100vw-32px))]",
  );

  return (
    <div className={panelClass} data-picker-panel="">
      <div className="relative shrink-0 px-2.5 pt-2 pb-1" data-picker-search="">
        <Search
          size={14}
          className="pointer-events-none absolute top-1/2 left-5 -translate-y-1/2 text-muted-foreground/70"
          aria-hidden
        />
        <input
          type="search"
          className="box-border h-8 w-full rounded-[8px] border border-border bg-card pr-2.5 pl-7.5 text-[13px] leading-[1.4] text-foreground outline-none transition-[border-color,box-shadow] duration-150 placeholder:text-muted-foreground/70 hover:not-focus:border-(--border-strong) focus:border-(--border-strong) focus:ring-1 focus:ring-black/18 dark:focus:ring-white/22"
          placeholder={searchPlaceholder}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>

      <div
        className="flex max-h-80 flex-col gap-0.5 overflow-y-auto px-1.5 py-1 group-[]/flyout:max-h-none group-[]/flyout:min-h-0 group-[]/flyout:flex-1"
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
              index > 0 ? (getGroupKey?.(filtered[index - 1]) ?? "") : null;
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

      <button
        type="button"
        className={cn(
          "flex w-full shrink-0 select-none items-center justify-center gap-1.5 border-0 border-t border-border/60 bg-transparent px-3 py-2.5 text-[13px] outline-none transition-colors focus-visible:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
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
