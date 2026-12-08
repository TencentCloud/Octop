export const VIEW_STACK_CLASS = "flex flex-col gap-4";

export const SURFACE_CARD_CLASS =
  "rounded-xl border border-border bg-card px-[18px] py-4";

export const CARD_HEADER_CLASS =
  "mb-3.5 flex flex-wrap items-start justify-between gap-x-3.5 gap-y-2.5";

export const CARD_TITLE_CLASS =
  "m-0 flex items-center gap-1.5 text-sm leading-[1.35] font-semibold text-foreground";

export const CARD_SUB_CLASS =
  "mx-0 mt-0.5 mb-0 text-xs leading-[1.4] text-muted-foreground";

export const INLINE_ICON_CLASS = "shrink-0 text-muted-foreground";

export const TWO_COL_GRID_CLASS =
  "grid grid-cols-[repeat(auto-fit,minmax(min(100%,420px),1fr))] gap-4";

export const PILL_GROUP_CARD_CLASS =
  "inline-flex h-7 shrink-0 items-center gap-0.5 rounded-lg border border-border bg-muted p-0.5";

export const PILL_BTN_BASE_CLASS =
  "h-full cursor-pointer rounded-[6px] border-0 px-2.5 text-xs whitespace-nowrap transition-all duration-[120ms]";

export const PILL_BTN_ACTIVE_CLASS =
  "bg-card font-semibold text-foreground shadow-xs";

export const PILL_BTN_INACTIVE_CLASS =
  "bg-transparent font-medium text-muted-foreground hover:text-foreground";

export const HERO_KPI_GRID_CLASS =
  "grid grid-cols-[repeat(auto-fit,minmax(min(100%,220px),1fr))] gap-3 max-[480px]:grid-cols-2 max-[480px]:gap-2.5";

export const HERO_CARD_CLASS =
  "flex min-w-0 flex-col gap-1 rounded-xl border border-border bg-card px-4 py-3.5 max-[480px]:px-3 max-[480px]:py-[11px]";

export const KPI_LABEL_CLASS =
  "truncate text-xs font-medium text-muted-foreground";

export const KPI_VALUE_HERO_CLASS =
  "text-[26px] leading-[1.2] font-bold tracking-[-0.02em] text-foreground tabular-nums max-[480px]:text-[21px]";

export const KPI_SUB_CLASS =
  "truncate text-xs text-muted-foreground";

export const LEGEND_DOT_CLASS = "inline-block size-2 shrink-0 rounded-full";

export const MODEL_PREFIX_MUTED_CLASS = "text-muted-foreground";

export const DELETED_TAG_CLASS =
  "shrink-0 rounded bg-muted px-[5px] py-0 text-[10px] font-medium whitespace-nowrap text-muted-foreground";

export const CELL_FLEX_CLASS = "inline-flex items-center gap-[5px]";

export const TRUNCATE_NAME_CLASS = "max-w-[140px] truncate";

export const SESSION_FALLBACK_TITLE_CLASS = "text-muted-foreground";

export const THREAD_SHORT_TAG_CLASS =
  "shrink-0 rounded bg-muted px-[5px] py-0 font-mono text-[10.5px] whitespace-nowrap text-muted-foreground";

export const MONO_NUM_CLASS = "font-mono tabular-nums";

export const MONO_NUM_STRONG_CLASS =
  "font-mono font-semibold tabular-nums";

export const MONO_MUTED_CLASS =
  "font-mono text-[11.5px] text-muted-foreground tabular-nums";

export const MUTED_TINY_CLASS = "text-[11px] text-muted-foreground";

export const CHANNEL_CHIP_CLASS =
  "rounded-[6px] border border-border bg-muted px-[7px] py-px text-[11px] font-medium whitespace-nowrap text-muted-foreground";

export const EMPTY_TABLE_BOX_CLASS = "px-0 py-5";

export const TABLE_SCROLL_WRAP_CLASS = "w-full overflow-x-auto";

export const STUDIO_TABLE_CLASS =
  "w-full border-collapse text-[12.5px] [&_th]:border-b [&_th]:border-border [&_th]:px-2.5 [&_th]:py-2 [&_th]:text-left [&_th]:text-[11.5px] [&_th]:font-semibold [&_th]:whitespace-nowrap [&_th]:text-muted-foreground [&_td]:border-b [&_td]:border-border [&_td]:px-2.5 [&_td]:py-[9px] [&_td]:whitespace-nowrap [&_td]:text-foreground [&_tbody_tr:hover_td]:bg-accent [&_tbody_tr:last-child_td]:border-b-0";

export const NUM_COL_CLASS = "!text-right";

export const LEDGER_FOOTER_CLASS = "mt-3 flex justify-end";

export const LEDGER_SEARCH_WRAP_CLASS =
  "w-[280px] max-w-full max-[640px]:w-full max-[640px]:max-w-full";

export const SEARCH_ICON_CLASS = "text-muted-foreground";

export const MODEL_DIST_LIST_CLASS = "flex flex-col gap-2";

export const MODEL_DIST_ROW_CLASS = "flex flex-col gap-[5px] px-0 py-1";

export const RANK_ROW_TOP_CLASS =
  "flex min-h-[18px] items-center justify-between gap-2.5 leading-[18px]";

export const RANK_LABEL_WRAP_CLASS = "inline-flex min-w-0 items-center gap-1.5";

export const RANK_NAME_TEXT_CLASS =
  "truncate text-[12.5px] font-medium text-foreground";

export const RANK_VALUE_GROUP_CLASS =
  "inline-flex shrink-0 items-baseline gap-2";

export const RANK_PCT_CLASS =
  "min-w-[36px] text-right text-[11px] text-muted-foreground tabular-nums";

export const RANK_BAR_TRACK_CLASS =
  "h-1 overflow-hidden rounded-full bg-muted";

export const RANK_BAR_FILL_CLASS =
  "h-full rounded-full transition-[width] duration-[180ms]";

export const RANK_EMPTY_CLASS =
  "px-0 py-7 text-center text-[12.5px] text-muted-foreground";

export const SVG_GRID_LINE_CLASS =
  "stroke-[var(--border)] stroke-1 [stroke-dasharray:2_3]";

export const SVG_AXIS_BASELINE_CLASS = "stroke-[var(--border)] stroke-1";

export const SVG_AXIS_LABEL_CLASS =
  "fill-[var(--muted-foreground)] font-mono text-[10.5px]";
