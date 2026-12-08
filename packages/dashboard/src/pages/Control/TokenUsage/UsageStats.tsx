import { useEffect, useRef, useState } from "react";
import { Popover } from "@/ui";
import { MoreVertical } from "lucide-react";
import { useTranslation } from "react-i18next";

export interface UsageStatItem {
  key: string;
  label: string;
  value: string | number;
  /** Exact figure shown under `value` when the card text is abbreviated. */
  exact?: string;
}

const STAT_CARD_MIN_PX = 160;
const STAT_GAP_PX = 12;
const STAT_MORE_PX = 36;

/** How many metric cards fit in a single row, reserving the ⋮ when needed. */
export function visibleStatCount(width: number, total: number): number {
  if (total <= 0) return 0;
  const maxFit = Math.floor(
    (width + STAT_GAP_PX) / (STAT_CARD_MIN_PX + STAT_GAP_PX),
  );
  if (maxFit >= total) return total;
  const withMore = Math.floor(
    (width - STAT_MORE_PX) / (STAT_CARD_MIN_PX + STAT_GAP_PX),
  );
  return Math.max(1, Math.min(total - 1, withMore));
}

function StatBlock({ label, value, exact }: Omit<UsageStatItem, "key">) {
  return (
    <div className="min-w-0 rounded-[6px] border border-border bg-muted px-4 py-3">
      <div className="truncate text-xs tracking-[0.04em] text-muted-foreground uppercase">
        {label}
      </div>
      <div className="mt-1 text-[22px] font-semibold whitespace-nowrap text-foreground tabular-nums">
        {value}
      </div>
      {exact ? (
        <div className="mt-0.5 text-[11px] whitespace-nowrap text-muted-foreground tabular-nums">
          {exact}
        </div>
      ) : null}
    </div>
  );
}

function StatRow({ label, value, exact }: Omit<UsageStatItem, "key">) {
  return (
    <div className="flex items-baseline justify-between gap-3 rounded-[6px] border border-border bg-muted px-3.5 py-3">
      <span className="text-[13px] text-muted-foreground">
        {label}
      </span>
      <span className="inline-flex flex-col items-end">
        <span className="text-right text-base font-semibold text-foreground tabular-nums">
          {value}
        </span>
        {exact ? (
          <span className="text-right text-[11px] text-muted-foreground tabular-nums">
            {exact}
          </span>
        ) : null}
      </span>
    </div>
  );
}

export function UsageStats({
  items,
  width: widthProp,
  overflowEnabled = true,
}: {
  items: UsageStatItem[];
  width?: number;
  /** Desktop-only: hide overflowing cards behind ⋮. Off on phones. */
  overflowEnabled?: boolean;
}) {
  const { t } = useTranslation();
  const hostRef = useRef<HTMLDivElement>(null);
  const [measuredWidth, setMeasuredWidth] = useState<number | null>(null);

  useEffect(() => {
    if (widthProp !== undefined || !overflowEnabled) return;
    const el = hostRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const apply = (width: number) => {
      if (width > 0) setMeasuredWidth(width);
    };
    apply(el.clientWidth);
    const ro = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width;
      if (width === undefined) return;
      apply(width);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [widthProp, overflowEnabled]);

  const width = widthProp ?? measuredWidth ?? Number.POSITIVE_INFINITY;
  const visible = overflowEnabled
    ? visibleStatCount(width, items.length)
    : items.length;
  const shown = items.slice(0, visible);
  const overflow = overflowEnabled ? items.slice(visible) : [];

  return (
    <div ref={hostRef} className="w-full shrink-0">
      <div className="flex flex-nowrap items-stretch gap-3">
        <div
          className={
            overflowEnabled
              ? "grid min-w-0 flex-1 grid-flow-col grid-rows-[auto] gap-3"
              : "grid min-w-0 flex-1 grid-cols-2 gap-3"
          }
          style={
            overflowEnabled
              ? {
                  gridTemplateColumns: `repeat(${Math.max(
                    shown.length,
                    1,
                  )}, minmax(160px, 1fr))`,
                }
              : undefined
          }
        >
          {shown.map(({ key, ...item }) => (
            <StatBlock key={key} {...item} />
          ))}
        </div>
        {overflow.length > 0 ? (
          <Popover
            trigger="click"
            placement="bottomRight"
            content={
              <div className="flex flex-col gap-2">
                {overflow.map(({ key, ...item }) => (
                  <StatRow key={key} {...item} />
                ))}
              </div>
            }
          >
            <button
              type="button"
              className="inline-flex w-9 shrink-0 cursor-pointer items-center justify-center rounded-[6px] border border-border bg-muted p-0 text-muted-foreground hover:border-border hover:text-foreground"
              aria-label={t("common.viewMore")}
            >
              <MoreVertical size={18} strokeWidth={2} aria-hidden />
            </button>
          </Popover>
        ) : null}
      </div>
    </div>
  );
}
