import { cn } from "@octop/ui";

/**
 * Shared Tailwind utility constants for Agent/Memory views, preserving the
 * memory palette custom properties (--mem-*) and library layout styles.
 */
export const MEMORY_COLOR_VARS =
  "[--mem-ink:var(--fn-text-primary)] [--mem-muted:var(--fn-text-secondary)] [--mem-sheet:var(--fn-bg-elevated)] [--mem-canvas:var(--fn-bg-secondary)] [--mem-line:var(--fn-card-border-subtle)] [--mem-brand:var(--fn-color-brand)] [--mem-accent:var(--fn-text-brand)] [--mem-wash:var(--fn-bg-selected)] [--mem-edge:var(--fn-color-brand-border)] [--mem-warn:color-mix(in_srgb,var(--fn-color-warning-text)_62%,var(--fn-text-primary))] [--mem-warn-bg:var(--fn-bg-warning-light)] [--mem-danger:color-mix(in_srgb,var(--fn-color-danger)_70%,var(--fn-text-primary))]";

export const MEMORY_FONT_FAMILY =
  'font-[Inter,-apple-system,"PingFang_SC","Microsoft_YaHei",sans-serif]';

export const MEMORY_FOCUS_VISIBLE =
  "[&_:focus-visible]:outline-2 [&_:focus-visible]:outline-[var(--mem-accent)] [&_:focus-visible]:outline-offset-2";

export const MEMORY_LIBRARY_WORKSPACE_CLASS = cn(
  MEMORY_COLOR_VARS,
  "min-w-0 text-[var(--mem-ink)] [&>section[aria-label]]:min-w-0 [&>section[data-compact]]:min-w-0 [&_details>summary]:cursor-pointer",
);

export const MEMORY_LIBRARY_PAGE_CLASS = "min-w-0";

export const MEMORY_LIBRARY_SURFACE_CLASS =
  "min-w-0 border-0 bg-transparent shadow-none";

export const MEMORY_LIBRARY_SURFACE_BODY_CLASS = "p-0";

export const MEMORY_LIBRARY_PAGE_TITLE_CLASS =
  "mt-px mb-[13px] flex items-baseline gap-2 text-[19px] leading-[1.4] font-[650] text-[var(--mem-ink)] @max-[551px]/memory:mb-[9px] @max-[551px]/memory:text-[17px] [&_small]:text-[13px] [&_small]:font-[450] [&_small]:tabular-nums [&_small]:text-[var(--mem-muted)]";

export const MEMORY_LIBRARY_TOOLBAR_CLASS =
  "mb-3 flex flex-wrap items-center gap-x-[15px] gap-y-[7px] pt-[3px] pb-2 @max-[551px]/memory:items-end @max-[551px]/memory:gap-2 [&_label]:inline-flex [&_label]:min-w-0 [&_label]:items-center [&_label]:gap-[7px] [&_label]:text-[13px] [&_label]:text-[var(--mem-muted)] @max-[551px]/memory:[&_label]:flex-col @max-[551px]/memory:[&_label]:items-start @max-[551px]/memory:[&_label]:gap-[3px] [&>button]:ms-auto @max-[551px]/memory:[&>button]:m-0";

export const MEMORY_TOOLBAR_SELECT_CLASS =
  "w-[125px] @max-[551px]/memory:w-[108px]";

export const MEMORY_TOOLBAR_SEARCH_CLASS =
  "max-w-[250px] @max-[551px]/memory:flex-[1_1_128px]";

export const MEMORY_LIBRARY_ROWS_CLASS = "m-0 list-none p-0";

export const MEMORY_LIBRARY_ROW_CLASS =
  "flex items-center gap-x-3 gap-y-1 border-b border-[var(--mem-line)] py-2";

export const MEMORY_LIBRARY_RECORD_CLASS =
  "group block min-w-0 flex-1 cursor-pointer border-0 bg-transparent py-1 text-start [font:inherit] text-inherit";

export const MEMORY_LIBRARY_STATEMENT_CLASS =
  "line-clamp-2 text-pretty [overflow-wrap:anywhere] text-sm leading-[1.6] font-[550] text-[var(--mem-ink)] group-hover:text-[var(--mem-accent)] group-focus-visible:text-[var(--mem-accent)]";

export const MEMORY_LIBRARY_EXCERPT_CLASS =
  "mt-[3px] line-clamp-2 text-pretty [overflow-wrap:anywhere] text-[13px] leading-[1.6] text-[var(--mem-muted)]";

export const MEMORY_LIBRARY_METADATA_CLASS =
  "mt-1 flex flex-wrap items-baseline gap-y-[3px] text-xs text-[var(--mem-muted)] [&>*+*]:before:mx-1.5 [&>*+*]:before:text-[var(--mem-muted)] [&>*+*]:before:content-['·'] [&_[data-status='needs_review']]:text-[var(--mem-warn)] [&_[data-status='pending']]:text-[var(--mem-warn)] [&_[data-status='conflict']]:text-[var(--mem-danger)]";

export const MEMORY_LIBRARY_QUICK_ACTIONS_CLASS =
  "inline-flex shrink-0 items-center @max-[551px]/memory:flex-col [&_button]:text-[var(--mem-muted)]";

export const MEMORY_LIBRARY_PAGINATION_CLASS =
  "mt-[14px] flex flex-wrap justify-end";

export const MEMORY_LIBRARY_BACK_CLASS =
  "mt-0 mb-2 cursor-pointer border-0 bg-transparent px-0 py-1 [font:inherit] text-[13px] text-[var(--mem-accent)]";

export const MEMORY_LIBRARY_ADOPT_CLASS =
  "border-transparent bg-[var(--mem-wash)] text-[var(--mem-accent)] shadow-none hover:not-disabled:border-[var(--mem-brand)] hover:not-disabled:bg-[var(--mem-wash)] hover:not-disabled:text-[var(--mem-accent)]";

export const MEMORY_LIBRARY_FILES_CLASS =
  "flex flex-wrap items-stretch gap-2 @max-[551px]/memory:flex-nowrap [&_button]:flex [&_button]:min-h-9 [&_button]:cursor-pointer [&_button]:flex-wrap [&_button]:items-center [&_button]:gap-x-2 [&_button]:gap-y-[3px] [&_button]:rounded-[7px] [&_button]:border [&_button]:border-[var(--mem-line)] [&_button]:bg-[var(--mem-sheet)] [&_button]:px-3 [&_button]:py-[7px] [&_button]:[font:inherit] [&_button]:text-[var(--mem-muted)] [&_button[aria-pressed='true']]:border-[var(--mem-edge)] [&_button[aria-pressed='true']]:bg-[var(--mem-wash)] [&_button[aria-pressed='true']]:text-[var(--mem-accent)] [&_button:disabled]:cursor-wait [&_button_code]:text-[11px] @max-[551px]/memory:[&_button]:flex-1 @max-[551px]/memory:[&_button]:flex-col @max-[551px]/memory:[&_button]:items-start";

export const MEMORY_LIBRARY_DRAFT_CLASS = "text-[11px]";

export const MEMORY_LIBRARY_HELP_CLASS =
  "text-[13px] leading-[1.6] text-[var(--mem-muted)] [&_summary]:cursor-pointer [&_p]:mt-1.5 [&_p]:mb-0 [&_p]:max-w-[70ch]";

export const MEMORY_LIBRARY_DAY_CLASS = "mt-2 mb-[18px]";

export const MEMORY_LIBRARY_THREAD_LINK_CLASS =
  "grid w-full cursor-pointer gap-0.5 border-0 bg-transparent p-0 text-start [font:inherit] text-[var(--mem-ink)] [&>*]:overflow-hidden [&>*]:text-ellipsis [&>*]:whitespace-nowrap [&_small]:text-[11px] [&_small]:text-[var(--mem-muted)] hover:[&_span]:text-[var(--mem-accent)]";

export const MEMORY_SETTINGS_PAGE_CLASS = cn(
  MEMORY_COLOR_VARS,
  "flex w-full min-w-0 flex-col gap-3 pb-6",
);

export const MEMORY_SETTINGS_HEADER_CLASS =
  "flex items-center gap-3.5 pt-0 pb-[7px] [&_h2]:mt-0 [&_h2]:mb-1 [&_h2]:text-[22px] [&_h2]:tracking-[-0.03em] [&_h2]:text-[var(--mem-ink)] [&_p]:m-0 [&_p]:text-[13px] [&_p]:leading-[1.6] [&_p]:text-[var(--mem-muted)]";

export const MEMORY_SETTINGS_HEADER_ICON_CLASS =
  "inline-flex size-11 shrink-0 items-center justify-center rounded-[13px] bg-[var(--mem-canvas)] text-[var(--mem-muted)]";

export const MEMORY_SETTINGS_CARD_CLASS = "rounded-xl";

export const MEMORY_SETTINGS_HEADING_CLASS = "flex items-center gap-3";

export const MEMORY_SETTINGS_ICON_CLASS =
  "inline-flex size-[34px] shrink-0 items-center justify-center rounded-[10px] bg-[var(--mem-canvas)] text-[var(--mem-muted)]";

export const MEMORY_SETTINGS_TITLE_CLASS =
  "text-base font-semibold text-[var(--mem-ink)]";

export const MEMORY_SETTINGS_DESC_CLASS =
  "mt-[3px] text-xs leading-[1.6] text-[var(--mem-muted)]";

export const MEMORY_MORE_LINK_CLASS =
  "inline-flex cursor-pointer items-center gap-[5px] border-0 bg-transparent px-0 py-1 [font:inherit] text-[13px] text-[var(--mem-accent)] hover:underline";

export const MEMORY_DIGEST_ROW_CLASS =
  "mx-[var(--digest-pad)] grid grid-cols-[minmax(94px,15%)_minmax(0,1fr)] items-start gap-x-4 gap-y-2.5 border-t border-[var(--mem-line)] py-[11px] data-[section='profile']:border-t-0 @max-[621px]/memory:grid-cols-[minmax(0,1fr)] @max-[621px]/memory:gap-0 @max-[621px]/memory:py-2 [&>h3]:m-0 [&>h3]:inline-flex [&>h3]:items-center [&>h3]:gap-2 [&>h3]:py-1.5 [&>h3]:text-[13px] [&>h3]:leading-[1.6] [&>h3]:font-[570] [&>h3]:text-[var(--mem-muted)] @max-[621px]/memory:[&>h3]:gap-1.5 @max-[621px]/memory:[&>h3]:pt-1 @max-[621px]/memory:[&>h3]:pb-px [&>h3_svg]:box-content [&>h3_svg]:flex-none [&>h3_svg]:rounded-lg [&>h3_svg]:bg-[var(--mem-canvas)] [&>h3_svg]:p-[5px] [&>h3_svg]:[stroke-width:1.65] [&>h3_svg]:text-[var(--mem-muted)] @max-[621px]/memory:[&>h3_svg]:w-[15px] data-[section='profile']:[&>h3_svg]:bg-[var(--mem-wash)] data-[section='profile']:[&>h3_svg]:text-[var(--mem-accent)] [&_p]:my-[5px] [&_p]:text-[13px] [&_p]:text-[var(--mem-muted)] [&_ul]:m-0 [&_ul]:list-none [&_ul]:p-0 [&_ol]:m-0 [&_ol]:list-none [&_ol]:p-0";

export const libraryStyles = {
  workspace: cn(
    MEMORY_LIBRARY_WORKSPACE_CLASS,
    "has-[>section[data-view=atlas]]:grid has-[>section[data-view=atlas]]:grid-rows-[minmax(0,1fr)] has-[>section[data-view=atlas]]:h-full has-[>section[data-view=list]]:h-full",
  ),
  page: cn(
    MEMORY_LIBRARY_PAGE_CLASS,
    "p-[clamp(14px,2vw,20px)] border border-[var(--mem-line)] bg-[var(--mem-sheet)] has-[>.toolbar_.atomTools]:grid has-[>.toolbar_.atomTools]:grid-cols-[minmax(0,1fr)_auto] has-[>.toolbar_.atomTools]:items-center",
  ),
  surface: cn(
    MEMORY_LIBRARY_SURFACE_CLASS,
    "p-[clamp(14px,2vw,20px)] [&>.octop-card-body]:p-0",
  ),
  pageTitle: MEMORY_LIBRARY_PAGE_TITLE_CLASS,
  toolbar: MEMORY_LIBRARY_TOOLBAR_CLASS,
  rows: MEMORY_LIBRARY_ROWS_CLASS,
  row: MEMORY_LIBRARY_ROW_CLASS,
  record: MEMORY_LIBRARY_RECORD_CLASS,
  statement: MEMORY_LIBRARY_STATEMENT_CLASS,
  excerpt: MEMORY_LIBRARY_EXCERPT_CLASS,
  metadata: MEMORY_LIBRARY_METADATA_CLASS,
  quickActions: MEMORY_LIBRARY_QUICK_ACTIONS_CLASS,
  pagination: MEMORY_LIBRARY_PAGINATION_CLASS,
  back: MEMORY_LIBRARY_BACK_CLASS,
  adopt: MEMORY_LIBRARY_ADOPT_CLASS,
  files: MEMORY_LIBRARY_FILES_CLASS,
  draft: MEMORY_LIBRARY_DRAFT_CLASS,
  docHelp: MEMORY_LIBRARY_HELP_CLASS,
  auditHelp: "text-[13px] leading-[1.6] text-[var(--mem-muted)]",
  day: MEMORY_LIBRARY_DAY_CLASS,
  threadLink: MEMORY_LIBRARY_THREAD_LINK_CLASS,
  reviewTotal: "ms-auto self-center text-xs text-[var(--mem-muted)]",
  detailDrawer: cn(
    MEMORY_COLOR_VARS,
    "[&_.octop-drawer-body]:[container:memory/inline-size] [&_h5.octop-typography]:text-sm [&_h5.octop-typography]:leading-[1.4] [&_h5.octop-typography]:font-semibold [&_h5.octop-typography]:text-[var(--fn-text-primary)]",
  ),
  relatedRecords:
    "my-3 min-w-0 [&>summary]:flex [&>summary]:w-fit [&>summary]:min-h-9 [&>summary]:cursor-pointer [&>summary]:list-none [&>summary]:items-center [&>summary]:gap-1.5 [&>summary]:rounded-[5px] [&>summary]:text-[13px] [&>summary]:text-[var(--mem-muted)] [&>summary::-webkit-details-marker]:hidden [&>summary:hover]:text-[var(--mem-ink)] open:[&>summary_svg]:rotate-90",
  recordTotal: "mb-2 flex items-center gap-2 text-xs text-[var(--mem-muted)]",
  atomTools: "flex w-full flex-wrap items-center justify-between gap-2",
  atomFilters:
    "my-2 flex flex-wrap items-center gap-2 text-[13px] text-[var(--mem-muted)] [&_label]:inline-flex [&_label]:flex-wrap [&_label]:items-center [&_label]:gap-1.5 [&_.octop-select]:min-w-[110px]",
  topicMatches:
    "my-2 flex flex-wrap items-center gap-2 text-[13px] text-[var(--mem-muted)] [&_.octop-select]:min-w-[110px]",
  atomEntry:
    "grid grid-cols-[fit-content(12rem)_minmax(0,1fr)_auto] [grid-template-areas:'body_body_date'_'context_quote_.'] items-baseline gap-x-2 gap-y-1 @max-[841px]/memory:grid-cols-[minmax(0,1fr)_auto] @max-[841px]/memory:[grid-template-areas:'body_body'_'quote_quote'_'context_date']",
  atomText:
    "line-clamp-4 min-w-0 [overflow-wrap:anywhere] font-[Georgia,'Songti_SC',serif] text-base leading-[1.55] text-[var(--mem-ink)] [grid-area:body]",
  atomContext:
    "flex flex-wrap gap-x-1.5 gap-y-0.5 text-xs leading-normal font-normal text-[var(--mem-muted)] [overflow-wrap:anywhere] [grid-area:context]",
  atomDate:
    "text-xs leading-normal font-normal whitespace-nowrap tabular-nums text-[var(--mem-muted)] [grid-area:date]",
  atomQuote:
    "line-clamp-2 min-w-0 border-s-2 border-[var(--mem-line)] ps-1.5 text-[13px] leading-normal text-[var(--mem-muted)] [overflow-wrap:anywhere] [grid-area:quote]",
  quoteLabel: "me-[3px]",
};
