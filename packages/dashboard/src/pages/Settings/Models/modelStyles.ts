/**
 * Shared Tailwind v4 utility class constants for Settings/Models components.
 */

export const PROVIDER_CARD_CLASS =
  "relative flex flex-col overflow-visible rounded-xl cursor-pointer transition-[border-color,background-color] duration-150 ease-in-out";

export const PROVIDER_CARD_NORMAL_CLASS =
  "border border-border bg-card shadow-[0_1px_2px_rgba(0,0,0,0.05)]";

export const PROVIDER_CARD_HOVER_CLASS =
  "border-[color-mix(in_srgb,var(--foreground)_22%,var(--border))]";

export const PROVIDER_CARD_ENABLED_CLASS =
  "border border-[color-mix(in_srgb,var(--primary)_12%,var(--border))] bg-card shadow-[0_1px_2px_rgba(0,0,0,0.05)]";

export const PROVIDER_CARD_ENABLED_HOVER_CLASS =
  "border-[color-mix(in_srgb,var(--primary)_22%,var(--border))]";

export const PROVIDER_CARD_PRESET_CLASS =
  "border border-dashed border-input bg-background shadow-none";

export const PROVIDER_CARD_PRESET_HOVER_CLASS = "border-solid border-primary";

export const CARD_CONTENT_CLASS = "flex flex-1 flex-col";

export const CARD_HEADER_CLASS =
  "mb-4 flex items-center justify-between max-md:mb-3 max-md:flex-wrap max-md:gap-2";

export const CARD_NAME_CLASS =
  "flex min-w-0 items-center gap-2 overflow-hidden text-[15px] font-semibold tracking-[-0.01em] text-foreground max-md:gap-1.5";

export const PROVIDER_LOGO_CLASS =
  "size-7 shrink-0 rounded-[6px] object-contain max-md:size-6 max-md:rounded-[5px]";

export const CATALOG_FACTS_CLASS = "mx-5 mt-2 mb-3 flex min-w-0 flex-col gap-1";

export const CATALOG_LOGO_CLASS = "block size-full object-contain";

export const CARD_INFO_CLASS =
  "flex min-h-18 flex-1 flex-col gap-2 max-md:min-h-0 max-md:gap-1.5";

export const INFO_ROW_CLASS =
  "flex items-center gap-2 text-[13px] text-muted-foreground max-md:flex-wrap max-md:gap-1.5";

export const INFO_ROW_MODELS_CLASS =
  "flex items-center gap-2 text-[13px] text-muted-foreground max-md:flex-wrap max-md:gap-1.5";

export const INFO_LABEL_CLASS =
  "min-w-17.5 shrink-0 text-xs font-medium text-muted-foreground max-md:min-w-14";

export const INFO_LABEL_MODELS_CLASS =
  "min-w-0 shrink-0 text-xs font-medium text-muted-foreground";

export const INFO_VALUE_CLASS =
  "min-w-0 max-w-[calc(100%-80px)] flex-1 overflow-hidden text-left font-mono text-xs break-all text-ellipsis whitespace-nowrap text-foreground max-md:max-w-full max-md:wrap-break-word max-md:whitespace-normal";

export const INFO_EMPTY_CLASS = "text-xs text-muted-foreground italic";

export const STATUS_CONTAINER_CLASS =
  "flex shrink-0 items-center gap-1.5 max-md:whitespace-nowrap";

export const STATUS_DOT_CLASS =
  "size-1.75 shrink-0 rounded-full transition-all duration-200";

export const STATUS_DOT_ACTIVE_CLASS =
  "bg-success shadow-[0_0_0_2px_color-mix(in srgb, var(--success) 20%, transparent)]";

export const STATUS_DOT_CONFIGURED_CLASS =
  "bg-info shadow-[0_0_0_2px_rgba(22,119,255,0.15)]";

export const STATUS_DOT_INACTIVE_CLASS = "bg-(--input)";

export const STATUS_TEXT_CLASS = "text-xs font-medium";
export const STATUS_TEXT_ENABLED_CLASS = "text-success";
export const STATUS_TEXT_CONFIGURED_CLASS = "text-info";
export const STATUS_TEXT_DISABLED_CLASS = "text-muted-foreground";

export const CARD_ACTIONS_CLASS =
  "mt-auto flex min-w-0 flex-nowrap items-center gap-2 border-t border-border pt-3.5 max-md:gap-1.5 max-md:pt-2.5";

export const CARD_ACTIONS_LEFT_CLASS =
  "flex min-w-0 flex-none items-center gap-2 whitespace-nowrap";

export const CARD_ACTIONS_STATUS_CLASS =
  "text-xs leading-none text-muted-foreground";

export const CARD_ACTIONS_RIGHT_CLASS =
  "ml-auto flex min-w-0 flex-auto flex-nowrap items-center justify-end gap-1.5";

export const CARD_ACTION_BTN_CLASS =
  "inline-flex size-7.5! shrink-0 items-center justify-center rounded-md! p-0!";

export const POOL_SECTION_CLASS =
  "mb-8 rounded-lg border border-border bg-background p-6 shadow-sm transition-[border-color,box-shadow] duration-350 ease-in-out max-md:mb-5 max-md:p-4";

export const POOL_SECTION_FLASH_CLASS =
  "border-primary shadow-[0 1px 2px rgba(0,0,0,0.06),0_0_0_3px_color-mix(in srgb, var(--primary) 12%, transparent)]";

export const POOL_HEADER_CLASS = "mb-1 flex items-center justify-between gap-3";

export const POOL_HEADER_LEFT_CLASS = "flex min-w-0 items-center gap-2";

export const SLOT_TITLE_CLASS =
  "m-0 text-base font-semibold tracking-[-0.01em] text-foreground";

export const POOL_INFO_ICON_CLASS = "cursor-help text-sm text-muted-foreground";

export const POOL_COUNT_TAG_CLASS = "text-xs font-medium";

export const POOL_DESC_CLASS =
  "mt-0 mb-4 text-[13px] leading-normal text-muted-foreground max-md:mb-3";

export const POOL_LIST_CLASS = "flex flex-col gap-4";

export const POOL_GROUP_CLASS =
  "overflow-hidden rounded-md border border-border";

export const POOL_GROUP_HEADER_CLASS =
  "flex items-center justify-between border-b border-border bg-muted px-4 py-2.5 max-md:px-3 max-md:py-2";

export const POOL_GROUP_HEADER_LEFT_CLASS = "flex min-w-0 items-center gap-2";

export const POOL_GROUP_NAME_CLASS =
  "text-[13px] font-semibold text-foreground";

export const POOL_GROUP_KIND_CLASS = "m-0! shrink-0 text-xs! leading-4.5!";

export const POOL_GROUP_COUNT_CLASS = "text-xs text-muted-foreground";

export const POOL_GROUP_MODELS_CLASS = "flex flex-col";

export const POOL_MODEL_ROW_CLASS =
  "flex items-center gap-2.5 border-b border-border px-4 py-2.5 transition-[background] duration-150 last:border-b-0 hover:bg-accent max-md:flex-wrap max-md:gap-2 max-md:px-3 max-md:py-2";

export const POOL_MODEL_INFO_CLASS = "flex min-w-0 flex-1 flex-col gap-px";

export const POOL_MODEL_NAME_CLASS =
  "min-w-0 text-sm leading-[1.4] font-medium wrap-break-word wrap-anywhere text-foreground";

export const POOL_MODEL_ACTIONS_CLASS =
  "ml-1 flex size-8 shrink-0 items-center justify-center";

export const MODAL_FOOTER_CLASS =
  "flex w-full items-center justify-between gap-2 max-md:flex-col-reverse max-md:items-stretch max-md:gap-3";

export const MODAL_FOOTER_LEFT_CLASS =
  "flex items-center max-md:justify-center";

export const MODAL_FOOTER_RIGHT_CLASS =
  "flex items-center gap-2 max-md:justify-stretch max-md:[&>button]:flex-1";
