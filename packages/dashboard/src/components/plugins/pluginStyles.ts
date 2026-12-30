/**
 * Shared Tailwind v4 utility class constants for Admin/Plugins and cross-importing agent panels.
 */

export const PLUGIN_PANEL_CLASS =
  "flex h-full min-h-0 w-full min-w-0 flex-col overflow-hidden";

export const PLUGIN_LIST_SCROLL_CLASS =
  "flex min-h-0 flex-1 flex-col overflow-auto";

export const PLUGIN_TOOLBAR_CLASS =
  "mb-2 flex shrink-0 flex-wrap items-center justify-between gap-3";

export const PLUGIN_TOOLBAR_LEFT_CLASS =
  "flex min-w-0 flex-1 items-center gap-2.5";

export const PLUGIN_TOOLBAR_COUNT_CLASS =
  "whitespace-nowrap text-[13px] text-muted-foreground";

export const PLUGIN_TOOLBAR_RIGHT_CLASS = "flex flex-wrap items-center gap-2";

export const PLUGIN_GROUP_TABS_WRAP_CLASS =
  "mt-0 mb-2.5 flex shrink-0 flex-wrap items-center gap-2";

export const PLUGIN_CARD_GRID_CLASS =
  "grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-4 pt-1 pb-9 *:min-w-0 max-sm:grid-cols-[minmax(0,1fr)] max-sm:gap-3";

export const PLUGIN_CARD_DISABLED_CLASS = "opacity-70";

export const PLUGIN_DRAWER_CONTENT_CLASS = "flex flex-col gap-4";

export const PLUGIN_DRAWER_SECTION_CLASS =
  "flex flex-col gap-3 rounded-[12px] border border-border bg-card p-3.5";

export const PLUGIN_DRAWER_SECTION_TITLE_CLASS =
  "m-0 text-xs font-semibold tracking-[0.4px] text-muted-foreground uppercase";

export const PLUGIN_REQUIRES_TAGS_CLASS = "inline-flex flex-wrap gap-1";

export const PLUGIN_DETAIL_TOOLS_CLASS = "flex flex-col gap-2";

export const PLUGIN_DETAIL_TOOL_ITEM_CLASS =
  "flex items-center gap-2.5 rounded-[12px] border border-border bg-background p-3 transition-[background,border-color,box-shadow,opacity] duration-200 hover:border-[color-mix(in_srgb,var(--primary)_28%,var(--border))] hover:shadow-[0_2px_10px_rgba(16,24,40,0.06)]";

export const PLUGIN_DETAIL_TOOL_ITEM_OFF_CLASS = "opacity-[0.72]";

export const PLUGIN_DETAIL_TOOL_ICON_CLASS =
  "inline-flex size-7 shrink-0 items-center justify-center rounded-[8px] bg-muted text-muted-foreground";

export const PLUGIN_DETAIL_TOOL_META_CLASS = "min-w-0 flex-1";

export const PLUGIN_DETAIL_TOOL_NAME_ROW_CLASS =
  "flex flex-wrap items-center gap-1.5";

export const PLUGIN_DETAIL_TOOL_NAME_CLASS =
  "font-[ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace] text-[13px] font-semibold text-foreground";

export const PLUGIN_DETAIL_TOOL_DESC_CLASS =
  "mt-0.75 line-clamp-2 text-xs leading-[1.45] text-muted-foreground";

export const PLUGIN_DETAIL_TOOL_ACTIONS_CLASS =
  "flex shrink-0 items-center gap-1 pt-0.5";
