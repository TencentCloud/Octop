/**
 * Shared Tailwind v4 utility class constants for Experts, AgentProfileDrawer,
 * and UsersListPanel.
 */

export const CARD_GRID_CLASS =
  "grid w-full min-w-0 grid-cols-[repeat(auto-fill,minmax(320px,1fr))] gap-x-3 gap-y-4 pt-5 pb-10 max-md:grid-cols-[minmax(0,1fr)] max-md:gap-3";

export const GRID_TOOLBAR_CLASS =
  "flex flex-wrap items-center justify-between gap-3 pt-1";

export const GRID_TOOLBAR_RIGHT_CLASS =
  "flex flex-wrap items-center gap-2.5";

export const VIEW_MODE_LABEL_CLASS = "inline-flex items-center gap-1";

export const TITLE_WITH_BETA_CLASS =
  "inline-flex min-w-0 items-center gap-1.5";

export const TOOLBAR_ICON_BTN_CLASS =
  "inline-flex size-8 cursor-pointer items-center justify-center rounded-[9px] border border-input bg-card p-0 text-muted-foreground shadow-[var(--shadow-surface)] transition-[color,background-color,border-color] duration-150 hover:enabled:border-[var(--border-strong)] hover:enabled:bg-[var(--chip)] hover:enabled:text-foreground disabled:cursor-not-allowed disabled:opacity-50";

export const TOOLBAR_BTN_PRIMARY_CLASS =
  "octop-btn-primary inline-flex h-8 shrink-0 cursor-pointer items-center justify-center gap-1.5 box-border rounded-[9px] border border-transparent px-3 text-[13px] leading-none font-medium transition-[background-color,border-color,box-shadow,transform,opacity,filter] duration-150 disabled:cursor-not-allowed disabled:opacity-50";

export const SPINNING_CLASS = "animate-[spin_0.9s_linear_infinite]";

export const RUNNER_FIELD_LABEL_CLASS =
  "flex w-full items-center gap-2";

export const RUNNER_MANAGE_LINK_CLASS =
  "ml-auto text-xs leading-[1.4] font-medium";

export const AGENT_CARD2_CLASS =
  "flex min-h-[196px] min-w-[320px] flex-col overflow-hidden rounded-[12px] border border-border bg-card shadow-[0_1px_2px_rgba(0,0,0,0.05)] transition-[border-color] duration-150 ease-[ease] hover:border-[color-mix(in_srgb,var(--foreground)_20%,var(--border))] max-md:min-w-0";

export const AGENT_CARD2_HEADER_CLASS =
  "flex min-w-0 items-start gap-3 px-5 pt-[19px] pb-0 max-md:gap-2.5 max-md:px-3.5 max-md:pt-4 max-md:pb-0";

export const AGENT_CARD2_HEADER_CENTERED_CLASS = "items-center";

export const AGENT_CARD2_ICON_CLASS =
  "flex size-11 shrink-0 items-center justify-center overflow-hidden rounded-[6px] bg-transparent";

export const AGENT_CARD2_ICON_FILL_CLASS =
  "block size-full rounded-[inherit] object-cover";

export const AGENT_CARD2_TITLE_BLOCK_CLASS =
  "min-w-0 flex-1 overflow-hidden";

export const AGENT_CARD2_NAME_ROW_CLASS =
  "flex min-w-0 flex-1 items-center gap-2";

export const AGENT_CARD2_NAME_CLASS =
  "min-w-0 truncate text-sm leading-6 font-medium text-foreground";

export const AGENT_CARD2_HEADER_ACTIONS_CLASS =
  "flex shrink-0 items-center gap-2 max-md:gap-1.5";

export const AGENT_CARD2_SWITCH_CLASS = "shrink-0";

export const AGENT_CARD2_MORE_CLASS =
  "inline-flex size-6 cursor-pointer items-center justify-center rounded-[5px] border-0 bg-transparent text-muted-foreground hover:bg-accent";

export const AGENT_CARD2_NAME_ACTION_BTN_CLASS =
  "inline-flex cursor-pointer items-center justify-center rounded-sm border-0 bg-transparent p-0.5 text-muted-foreground transition-[color,background] duration-150 hover:bg-accent hover:text-muted-foreground";

export const AGENT_CARD_ID_ROW_CLASS =
  "mt-1 flex min-w-0 items-center gap-2";

export const AGENT_CARD_ID_CLASS =
  "group/agent-id flex min-w-0 flex-[0_1_auto] cursor-pointer items-center gap-1 overflow-hidden border-0 bg-transparent p-0 text-left text-muted-foreground transition-colors duration-150 hover:text-muted-foreground";

export const AGENT_CARD_ID_LABEL_CLASS =
  "shrink-0 text-[10px] font-medium tracking-[0.04em] uppercase opacity-75";

export const AGENT_CARD_ID_VALUE_CLASS =
  "min-w-0 truncate font-mono text-[11px] text-muted-foreground transition-colors duration-150 group-hover/agent-id:text-foreground";

export const AGENT_CARD_ID_ICON_CLASS = "shrink-0 opacity-50";

export const AGENT_CARD2_DESC_CLASS =
  "mx-5 mt-4 mb-0 line-clamp-2 h-11 overflow-hidden text-[13px] leading-[22px] text-muted-foreground max-md:mx-3.5 max-md:mt-3 max-md:mb-0";

export const AGENT_CARD2_FOOTER_CLASS =
  "mt-auto flex h-12 min-w-0 items-center justify-between gap-1.5 border-t border-border bg-muted px-5 max-md:h-auto max-md:min-h-12 max-md:flex-wrap max-md:gap-2 max-md:px-3.5 max-md:py-2";

export const AGENT_CARD2_CHIPS_CLASS =
  "flex min-w-0 items-center gap-1 overflow-hidden";

export const AGENT_CARD2_FOOTER_RIGHT_CLASS =
  "flex min-w-0 shrink-0 items-center gap-2 max-md:ml-0 max-md:flex-auto max-md:flex-wrap max-md:justify-end";

export const AGENT_CARD2_CHIP_CLASS =
  "inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-[6px] border border-border bg-transparent px-1.5 py-0.5 text-xs leading-5 whitespace-nowrap text-muted-foreground transition-[background] duration-[160ms] ease-[ease] hover:enabled:bg-accent disabled:cursor-not-allowed disabled:opacity-50 [&_svg]:shrink-0";

export const AGENT_CARD2_CHAT_BTN_CLASS =
  "inline-flex h-8 shrink-0 cursor-pointer items-center justify-center rounded-[6px] border-[0.923px] border-solid border-border bg-background px-4 text-[13px] leading-[21px] font-medium whitespace-nowrap text-muted-foreground transition-shadow duration-[160ms] ease-[ease] hover:enabled:shadow-sm disabled:cursor-not-allowed disabled:opacity-50";

export const AGENT_CARD_ERROR_WRAP_CLASS = "mx-5 mt-0 mb-2 min-w-0";

export const AGENT_CARD_ERROR_CLASS =
  "flex min-w-0 cursor-help items-start gap-1.5 rounded-sm border border-[#ffa39e] bg-[#fff1f0] px-2 py-1.5 text-xs text-[#ff4d4f]";

export const AGENT_CARD_ERROR_ICON_CLASS = "mt-px shrink-0";

export const AGENT_CARD_ERROR_TEXT_CLASS =
  "min-w-0 flex-1 truncate leading-[1.45]";

export const AGENT_CARD_ERROR_ACTION_CLASS =
  "mt-1.5 block w-full cursor-pointer border-0 bg-transparent p-0 text-left text-xs font-medium text-primary hover:underline";

export const EXPERT_TEMPLATE_CARD_CLASS =
  "group/template relative flex min-h-[196px] min-w-[320px] cursor-pointer flex-col overflow-hidden rounded-[12px] border border-border bg-card shadow-[0_1px_2px_rgba(0,0,0,0.05)] transition-[border-color] duration-150 ease-[ease] hover:border-[color-mix(in_srgb,var(--foreground)_20%,var(--border))] max-md:min-w-0";

export const EXPERT_INSTALLED_LABEL_CLASS =
  "ml-auto inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-[#52c41a]";

export const MARKET_META_CLASS =
  "inline-flex min-w-0 items-center gap-[5px] text-xs whitespace-nowrap text-muted-foreground";

export const MARKET_CREATE_BTN_CLASS = "shrink-0";

export const FILE_LIST_CLASS = "flex flex-col gap-2";

export const FILE_ITEM_CLASS =
  "flex w-full items-stretch gap-0 overflow-hidden rounded-md border border-border bg-background p-0 transition-[border-color,box-shadow] duration-150 hover:border-primary hover:shadow-sm";

export const FILE_ITEM_MAIN_CLASS =
  "flex min-w-0 flex-1 cursor-pointer items-center gap-3 border-0 bg-transparent px-3 py-2.5 text-left";

export const FILE_ICON_CLASS =
  "flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-sm text-[16px] leading-none";

export const FILE_ICON_IMG_CLASS = "block size-full object-cover";

export const FILE_META_CLASS = "flex min-w-0 flex-1 flex-col gap-0.5";

export const FILE_LABEL_CLASS =
  "text-[13px] font-semibold text-foreground max-md:truncate";

export const FILE_PATH_CLASS =
  "font-['SF_Mono',Menlo,Consolas,monospace] text-[11px] text-muted-foreground max-md:truncate";

export const FILE_HINT_CLASS =
  "shrink-0 text-xs whitespace-nowrap text-primary max-md:max-w-[3.5em] max-md:truncate";
