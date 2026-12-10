import { MEMORY_COLOR_VARS } from "./memoryStyles";

const readingFont =
  "[--memory-reading-font:Georgia,'Songti_SC','Noto_Serif_CJK_SC','Source_Han_Serif_SC',SimSun,serif]";
const switcher =
  "inline-flex items-center gap-0.5 rounded-lg border border-[var(--mem-line)] bg-[var(--mem-canvas)] p-0.5 [&_button]:inline-flex [&_button]:min-h-7 [&_button]:cursor-pointer [&_button]:items-center [&_button]:justify-center [&_button]:gap-[5px] [&_button]:rounded-[5px] [&_button]:border [&_button]:border-transparent [&_button]:bg-transparent [&_button]:px-2.5 [&_button]:py-1 [&_button]:text-[13px] [&_button]:leading-[17px] [&_button]:whitespace-nowrap [&_button]:text-[var(--mem-muted)] [&_button[aria-pressed=true]]:border-[var(--mem-line)] [&_button[aria-pressed=true]]:bg-[var(--mem-sheet)] [&_button[aria-pressed=true]]:text-[var(--mem-ink)] [&_button[aria-pressed=true]]:shadow-[var(--fn-shadow-sm)] @max-[621px]/memory:[&_button]:min-h-10 @max-[361px]/memory:[&_button]:px-[7px]";

export const memoryFocusStyles = {
  panel: `${MEMORY_COLOR_VARS} min-w-0 text-[var(--mem-ink)] data-[view=atlas]:flex data-[view=atlas]:min-h-0 data-[view=atlas]:flex-col data-[view=list]:flex data-[view=list]:h-full data-[view=list]:min-h-0 data-[view=list]:flex-col [&_button]:[font:inherit] [&_select]:[font:inherit] [&_button:focus-visible]:outline-2 [&_button:focus-visible]:outline-[var(--mem-accent)] [&_button:focus-visible]:outline-offset-2 [&_select:focus-visible]:outline-2 [&_select:focus-visible]:outline-[var(--mem-accent)] [&_select:focus-visible]:outline-offset-2 [&_ul]:m-0 [&_ul]:list-none [&_ul]:p-0 [&_h4]:mt-[15px] [&_h4]:mb-1.5 [&_h4]:text-sm [&_h4]:font-semibold`,
  toolbar:
    "grid flex-none grid-cols-[minmax(9rem,24rem)_auto_1fr_auto_auto_auto] [grid-template-areas:'search_views_._new_manage_refresh'] items-center gap-2 pb-2.5 @max-[621px]/memory:grid-cols-[auto_minmax(0,1fr)_auto_auto] @max-[621px]/memory:[grid-template-areas:'search_search_new_refresh'_'views_manage_manage_manage'] @max-[621px]/memory:gap-1.5 [&>button]:h-[34px] [&>button]:shadow-none @max-[621px]/memory:[&>button]:min-h-10",
  search:
    "min-h-[34px] min-w-0 [grid-area:search] @max-[621px]/memory:min-h-10",
  typeFilter:
    "h-8 max-w-full justify-self-start rounded-md border border-[var(--mem-line)] bg-[var(--mem-sheet)] px-2 text-[var(--mem-muted)]",
  views: "flex [grid-area:views]",
  createAction:
    "[grid-area:new] @max-[621px]/memory:w-10 @max-[621px]/memory:p-0",
  manageAction: "justify-self-end [grid-area:manage] @max-[361px]/memory:px-2",
  refreshAction:
    "[grid-area:refresh] @max-[621px]/memory:w-10 @max-[621px]/memory:p-0",
  createLabel: "@max-[621px]/memory:hidden",
  switcher,
  pages:
    "mt-2.5 flex items-center justify-end gap-2 text-xs text-[var(--mem-muted)]",
  note: "my-2.5 text-[13px] text-[var(--mem-muted)]",
  browser: `${readingFont} grid min-h-0 flex-1 grid-cols-[clamp(192px,21%,264px)_minmax(0,1fr)] grid-rows-[minmax(0,1fr)] gap-[clamp(10px,1.2vw,20px)] @max-[651px]/memory:grid-cols-[minmax(0,1fr)] @max-[651px]/memory:grid-rows-[auto_minmax(0,1fr)] @max-[651px]/memory:gap-2`,
  directory:
    "box-border flex min-w-0 max-h-full flex-col self-start rounded-[10px] border border-[var(--mem-line)] bg-[var(--mem-canvas)] px-2 pt-2.5 pb-2 @max-[651px]/memory:py-1.5",
  directoryHead:
    "flex flex-none items-center justify-between gap-2 px-1.5 pb-2 @max-[651px]/memory:p-0 [&_.typeFilter]:h-7",
  directoryTitle:
    "flex items-baseline gap-1.5 text-sm font-normal @max-[651px]/memory:hidden [&_span]:font-[var(--memory-reading-font)] [&_span]:text-base [&_span]:leading-[1.4] [&_small]:text-xs [&_small]:font-normal [&_small]:text-[var(--mem-muted)]",
  mobilePicker:
    "hidden @max-[651px]/memory:block @max-[651px]/memory:h-11 @max-[651px]/memory:min-w-0 @max-[651px]/memory:flex-1 @max-[651px]/memory:rounded-md @max-[651px]/memory:border @max-[651px]/memory:border-[var(--mem-line)] @max-[651px]/memory:bg-[var(--mem-sheet)] @max-[651px]/memory:px-2 @max-[651px]/memory:font-[var(--memory-reading-font)] @max-[651px]/memory:text-base @max-[651px]/memory:text-[var(--mem-ink)]",
  topicScroll:
    "min-h-0 overflow-y-auto overscroll-contain border-t border-[var(--mem-line)] pt-1.5 [scrollbar-width:thin] @max-[651px]/memory:hidden [&_.note]:px-2.5",
  topicRow:
    "group flex min-h-9 w-full cursor-pointer items-center justify-between gap-2 rounded-md border-0 bg-transparent px-2.5 py-2 text-start text-[var(--mem-muted)] hover:bg-[var(--fn-bg-hover)] hover:text-[var(--mem-ink)] focus-visible:-outline-offset-2 aria-pressed:bg-[var(--mem-sheet)] aria-pressed:font-normal aria-pressed:text-[var(--mem-ink)] aria-pressed:shadow-[inset_2px_0_var(--mem-accent)] [&_span]:overflow-hidden [&_span]:text-ellipsis [&_span]:whitespace-nowrap [&_span]:font-[var(--memory-reading-font)] [&_span]:text-[15px] [&_span]:leading-[1.35] [&_small]:text-xs [&_small]:tabular-nums [&_small]:text-[var(--mem-muted)]",
  more: "flex min-h-9 w-full cursor-pointer items-center gap-2 rounded-md border-0 bg-transparent px-2.5 py-2 text-start text-[var(--mem-muted)] hover:bg-[var(--fn-bg-hover)] hover:text-[var(--mem-ink)] focus-visible:-outline-offset-2",
  detail:
    "min-h-0 min-w-0 overflow-auto overscroll-contain [scrollbar-gutter:stable] [scrollbar-width:thin] [&>section[aria-label]]:content-start [&>section[aria-label]]:rounded-none [&>section[aria-label]]:border-0 [&>section[aria-label]]:bg-transparent [&>section[aria-label]]:px-[clamp(12px,1.2vw,18px)] [&>section[aria-label]]:pt-3 [&>section[aria-label]]:pb-2 [&>section[aria-label]:has(>ul)]:pb-0 [&>section[aria-label]>div:first-child]:flex-wrap [&>.note]:px-[clamp(14px,2vw,20px)]",
  detailTitle:
    "m-0 overflow-wrap-anywhere font-[var(--memory-reading-font)] text-lg font-normal leading-[1.4] text-[var(--fn-text-primary)]",
};
