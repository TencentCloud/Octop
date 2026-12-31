/**
 * Shared Tailwind v4 utility class constants for Agent/Skills and callers
 * in SkillPackages and KnowledgeBases.
 */

export const GRID_TOOLBAR_CLASS =
  "octop-responsive-actions mb-2 flex min-h-8 flex-wrap items-center justify-between gap-3 p-0";

export const GRID_TOOLBAR_RIGHT_CLASS =
  "octop-responsive-actions flex flex-wrap items-center gap-2.5";

export const GRID_COUNT_CLASS = "text-[13px] text-muted-foreground";

export const VIEW_MODE_LABEL_CLASS = "inline-flex items-center gap-1";

export const TOOLBAR_BTN_CLASS =
  "inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border border-input bg-transparent px-3 text-[13px] font-normal text-foreground transition-colors duration-150 hover:bg-accent disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:bg-transparent";

export const TOOLBAR_BTN_PRIMARY_CLASS =
  "inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border-0 bg-primary px-3 text-[13px] font-medium text-primary-foreground transition-opacity duration-150 hover:opacity-92";

export const TOOLBAR_ICON_BTN_CLASS =
  "inline-flex size-8 cursor-pointer items-center justify-center rounded-[9px] border border-input bg-card p-0 text-muted-foreground shadow-(--shadow-surface) transition-[color,background-color,border-color] duration-150 hover:not-disabled:border-(--border-strong) hover:not-disabled:bg-(--chip) hover:not-disabled:text-foreground disabled:cursor-not-allowed disabled:opacity-50";

export const SPINNING_CLASS = "animate-[spin_0.9s_linear_infinite]";

export const SKILLS_LIST_AREA_CLASS = "px-0 pt-1 pb-9";

export const CHANNEL_WIDTH_GRID_CLASS =
  "grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-x-3 gap-y-4 *:min-w-0 max-sm:grid-cols-[minmax(0,1fr)] max-sm:gap-3";

export const SHRINK_CARD_CLASS = "min-w-0";

export const SKILLS_TABLE_CLASS =
  "w-full [&_.octop-ant-table-wrapper]:overflow-x-clip [&_.octop-ant-table]:w-full! [&_.octop-ant-table]:min-w-0! [&_.octop-ant-table-container]:overflow-x-hidden! [&_.octop-ant-table-content]:overflow-x-hidden! [&_.octop-ant-table-body]:overflow-x-hidden! [&_table]:w-full! [&_table]:table-fixed";

export const TABLE_ACTIONS_CLASS =
  "inline-flex items-center justify-center gap-1";

export const TABLE_ACTION_BTN_CLASS =
  "inline-flex cursor-pointer items-center justify-center rounded-sm border border-border bg-transparent px-1.5 py-1 text-xs text-muted-foreground transition-[color,border-color,background-color] duration-150 hover:bg-accent hover:text-muted-foreground";

export const TABLE_ACTION_DANGER_CLASS =
  "hover:border-destructive hover:text-destructive";

export const SKILL_PACKAGES_LOADING_CLASS = "mx-auto my-12 block";

export const SKILL_TRANSFER_ALERT_CLASS = "mb-4";
