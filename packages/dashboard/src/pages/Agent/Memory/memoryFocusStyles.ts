import { MEMORY_COLOR_VARS } from "./memoryStyles";

const selectChevron =
  "appearance-none bg-[url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='%23737373' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E\")] bg-[length:12px_12px] bg-[position:right_7px_center] bg-no-repeat pr-6";

const switcher =
  "inline-flex h-8 items-center gap-0.5 rounded-lg border border-border/60 bg-muted p-[3px] [&_button]:inline-flex [&_button]:h-[26px] [&_button]:cursor-pointer [&_button]:items-center [&_button]:justify-center [&_button]:gap-1.5 [&_button]:rounded-[6px] [&_button]:border-0 [&_button]:bg-transparent [&_button]:px-2.5 [&_button]:text-xs [&_button]:leading-none [&_button]:font-normal [&_button]:whitespace-nowrap [&_button]:text-muted-foreground [&_button]:transition-[background-color,color,box-shadow] [&_button]:duration-150 [&_button:hover]:text-foreground [&_button[aria-pressed=true]]:bg-background [&_button[aria-pressed=true]]:font-medium [&_button[aria-pressed=true]]:text-foreground [&_button[aria-pressed=true]]:shadow-xs @max-[621px]/memory:h-9 @max-[621px]/memory:[&_button]:h-[30px] @max-[361px]/memory:[&_button]:px-2";

export const memoryFocusStyles = {
  panel: `${MEMORY_COLOR_VARS} min-w-0 text-foreground data-[view=atlas]:flex data-[view=atlas]:min-h-0 data-[view=atlas]:flex-col data-[view=list]:flex data-[view=list]:h-full data-[view=list]:min-h-0 data-[view=list]:flex-col [&_button]:font-[inherit] [&_select]:font-[inherit] [&_button:focus-visible]:outline-2 [&_button:focus-visible]:outline-[var(--mem-accent)] [&_button:focus-visible]:outline-offset-2 [&_select:focus-visible]:outline-2 [&_select:focus-visible]:outline-[var(--mem-accent)] [&_select:focus-visible]:outline-offset-2 [&_ul]:m-0 [&_ul]:list-none [&_ul]:p-0 [&_h4]:mt-3.5 [&_h4]:mb-1.5 [&_h4]:text-xs [&_h4]:font-semibold`,
  toolbar:
    "grid flex-none grid-cols-[minmax(9rem,22rem)_auto_1fr_auto_auto_auto] [grid-template-areas:'search_views_._new_manage_refresh'] items-center gap-2 pb-3 @max-[621px]/memory:grid-cols-[auto_minmax(0,1fr)_auto_auto] @max-[621px]/memory:[grid-template-areas:'search_search_new_refresh'_'views_manage_manage_manage'] @max-[621px]/memory:gap-1.5 [&>button]:h-8 [&>button]:shadow-none @max-[621px]/memory:[&>button]:h-9",
  search: "h-8 min-w-0 [grid-area:search] @max-[621px]/memory:h-9",
  typeFilter: `h-7 max-w-full cursor-pointer justify-self-start rounded-md border border-border bg-background pl-2.5 text-xs font-normal text-foreground transition-colors hover:bg-accent/60 ${selectChevron}`,
  views: "flex [grid-area:views]",
  createAction:
    "[grid-area:new] @max-[621px]/memory:w-9 @max-[621px]/memory:p-0",
  manageAction: "justify-self-end [grid-area:manage] @max-[361px]/memory:px-2",
  refreshAction: "[grid-area:refresh] w-8 px-0 @max-[621px]/memory:w-9",
  createLabel: "@max-[621px]/memory:hidden",
  switcher,
  pages:
    "mt-2.5 flex items-center justify-end gap-2 text-xs text-muted-foreground",
  note: "my-2.5 text-[13px] text-muted-foreground",
  browser:
    "grid min-h-0 flex-1 grid-cols-[clamp(200px,22%,264px)_minmax(0,1fr)] grid-rows-[minmax(0,1fr)] gap-4 @max-[651px]/memory:grid-cols-[minmax(0,1fr)] @max-[651px]/memory:grid-rows-[auto_minmax(0,1fr)] @max-[651px]/memory:gap-2.5",
  directory:
    "box-border flex min-w-0 max-h-full flex-col self-start rounded-[14px] border border-border bg-card p-2.5 shadow-[var(--shadow-surface)] @max-[651px]/memory:p-2",
  directoryHead:
    "flex flex-none items-center justify-between gap-2 px-1 pb-2.5 @max-[651px]/memory:p-0",
  directoryTitle:
    "flex items-baseline gap-1.5 text-[13px] font-semibold text-foreground @max-[651px]/memory:hidden [&_small]:text-xs [&_small]:font-normal [&_small]:tabular-nums [&_small]:text-muted-foreground",
  mobilePicker: `hidden @max-[651px]/memory:block @max-[651px]/memory:h-9 @max-[651px]/memory:min-w-0 @max-[651px]/memory:flex-1 @max-[651px]/memory:rounded-md @max-[651px]/memory:border @max-[651px]/memory:border-border @max-[651px]/memory:bg-background @max-[651px]/memory:pl-2.5 @max-[651px]/memory:text-[13px] @max-[651px]/memory:text-foreground ${selectChevron}`,
  topicScroll:
    "min-h-0 overflow-y-auto overscroll-contain border-t border-border/80 pt-1.5 [scrollbar-width:thin] @max-[651px]/memory:hidden [&_.note]:px-2.5",
  topicRow:
    "group flex min-h-8 w-full cursor-pointer items-center justify-between gap-2 rounded-lg border-0 bg-transparent px-2.5 py-1.5 text-start text-[13px] font-normal text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground focus-visible:-outline-offset-2 aria-pressed:bg-muted aria-pressed:font-medium aria-pressed:text-foreground [&_span]:overflow-hidden [&_span]:text-ellipsis [&_span]:whitespace-nowrap [&_span]:leading-[1.45] [&_small]:text-xs [&_small]:tabular-nums [&_small]:text-muted-foreground",
  more: "flex min-h-8 w-full cursor-pointer items-center gap-2 rounded-lg border-0 bg-transparent px-2.5 py-1.5 text-start text-xs font-medium text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground focus-visible:-outline-offset-2",
  detail:
    "min-h-0 min-w-0 overflow-auto overscroll-contain rounded-[14px] border border-border bg-card shadow-[var(--shadow-surface)] [scrollbar-gutter:stable] [scrollbar-width:thin] [&>section[aria-label]]:content-start [&>section[aria-label]]:rounded-none [&>section[aria-label]]:border-0 [&>section[aria-label]]:bg-transparent [&>section[aria-label]]:px-5 [&>section[aria-label]]:pt-4 [&>section[aria-label]]:pb-3 [&>section[aria-label]:has(>ul)]:pb-0 [&>section[aria-label]>div:first-child]:flex-wrap [&>.note]:px-5",
  detailTitle:
    "m-0 [overflow-wrap:anywhere] text-[15px] leading-[1.4] font-semibold text-foreground",
};
