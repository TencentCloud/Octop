/**
 * Shared Tailwind v4 utility class constants for Admin/Users panels and drawers.
 */

export {
  PANEL_BODY_CLASS,
  PANEL_SHELL_CLASS,
} from "../../../layouts/tabPanelLayout";

export const PAGE_TOP_CLASS = "mb-3 flex shrink-0 flex-col gap-2.5";

export const ROLE_LEGEND_CLASS =
  "box-border grid grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-3 gap-y-1 rounded-md border border-border bg-muted px-3 py-2.25 max-[560px]:grid-cols-1";

export const ROLE_LEGEND_LABEL_CLASS =
  "text-xs leading-[1.6] font-semibold whitespace-nowrap text-muted-foreground";

export const ROLE_LEGEND_TEXT_CLASS =
  "m-0 text-xs leading-[1.6] font-normal text-muted-foreground";

export const ROLE_TOOLBAR_CLASS =
  "flex flex-wrap items-center justify-end gap-2";

export const ROLE_VIEW_MODE_LABEL_CLASS = "inline-flex items-center gap-1.25";

export const ROLE_CARD_LOADING_CLASS = "grid min-h-45 place-items-center";

export const ROLE_CARD_AVATAR_CLASS =
  "inline-flex size-full shrink-0 items-center justify-center overflow-hidden rounded-[10px] text-muted-foreground [&_img]:size-full [&_img]:object-cover [&_svg]:size-6.5";

export const CARD_BODY_SECTION_CLASS =
  "mx-5 mt-2 mb-3 flex min-w-0 flex-col gap-1";

export const CARD_BODY_ROW_CLASS =
  "flex min-w-0 flex-wrap items-center gap-1.5 leading-5";

export const GROUP_MEMBER_STACK_CLASS = "inline-flex min-w-0 items-center";

export const GROUP_MEMBER_AVATAR_CLASS =
  "-ml-1.5 inline-flex size-5.5 shrink-0 items-center justify-center overflow-hidden rounded-full bg-muted shadow-[0_0_0_2px_var(--background)] first:ml-0 [&_img]:size-full [&_svg]:size-3";

export const GROUP_MEMBER_MORE_CLASS = "ml-1.5 text-xs text-muted-foreground";

export const USER_SEARCH_ROW_CLASS = "flex min-w-0 flex-1 items-center gap-3";

export const USER_SEARCH_CLASS = "w-[min(320px,100%)]";

export const USER_CELL_CLASS = "flex min-w-0 items-center gap-2.5";

export const USER_CELL_AVATAR_CLASS =
  "inline-flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-[9px] [&_img]:size-full [&_img]:object-cover [&_svg]:size-4";

export const USER_CELL_TEXT_CLASS = "flex min-w-0 flex-col gap-px";

export const USER_CELL_NAME_CLASS =
  "inline-flex items-center gap-1.5 text-[13px] leading-[1.3] font-semibold text-foreground";

export const USER_CELL_MUTED_CLASS = "text-xs text-muted-foreground";

export const USER_CARD_ICON_BTN_CLASS =
  "inline-flex size-7 cursor-pointer items-center justify-center rounded-[8px] border-0 bg-transparent text-muted-foreground transition-[background,color] duration-150 hover:enabled:bg-accent hover:enabled:text-foreground disabled:cursor-not-allowed disabled:opacity-35";

export const USER_CARD_ICON_BTN_DANGER_CLASS =
  "hover:enabled:border-[rgba(255,77,79,0.45)] hover:enabled:bg-[rgba(255,77,79,0.06)] hover:enabled:text-[#ff4d4f]";

export const ROLE_ID_META_CLASS =
  "truncate font-mono text-xs leading-[1.3] text-muted-foreground";

export const ROLE_ID_FIELD_CLASS = "text-[13px]";

export const ROLE_SELECT_OPTION_CLASS =
  "inline-flex max-w-full min-w-0 items-center gap-2";

export const ROLE_SELECT_ICON_CLASS =
  "inline-flex size-4 shrink-0 items-center justify-center bg-transparent text-muted-foreground [&_img]:size-4 [&_img]:rounded-[4px] [&_img]:object-cover [&_svg]:size-4";

export const ROLE_SELECT_NAME_CLASS = "min-w-0 truncate";

export const CREATE_USER_FOOTER_CLASS = "flex items-center justify-end gap-2";

export const TEXT_ASSIST_FIELD_CLASS = "mb-1!";

export const CREATE_USER_PERM_ITEM_CLASS = "mb-0!";

export const PERM_ADMIN_HINT_CLASS =
  "mt-1 flex items-start gap-2 rounded-md border border-primary/25 bg-primary/10 px-3 py-2.5 text-[13px] leading-[1.45] text-muted-foreground [&_svg]:mt-px [&_svg]:shrink-0 [&_svg]:text-primary";

export const PERM_SECTION_HINT_CLASS = "mt-0 mb-3";

/* ── SSO / LDAP / OAuth shared styles ────────────────────────────── */

export const SSO_PROVIDERS_CLASS = "flex flex-col gap-3";

export const SSO_STANDALONE_CLASS =
  "flex flex-col gap-4 rounded-[12px] border border-border bg-card p-4";

export const SSO_SCROLL_PROVIDERS_CLASS =
  "flex min-h-0 flex-1 flex-col gap-3 max-md:flex-none";

export const SSO_SCROLL_STANDALONE_CLASS =
  "flex min-h-0 flex-1 flex-col gap-4 rounded-[12px] border border-border bg-card p-4 max-md:flex-none";

export const SSO_STANDALONE_TOOLBAR_CLASS =
  "flex shrink-0 flex-wrap items-center justify-between gap-3";

export const SSO_STANDALONE_META_CLASS =
  "flex min-w-0 flex-wrap items-center gap-2.5";

export const SSO_KIND_BADGE_CLASS =
  "inline-flex h-[22px] items-center rounded-full bg-muted px-2 text-xs font-semibold tracking-[0.04em] uppercase text-muted-foreground";

export const SSO_LAYOUT_CLASS =
  "grid grid-cols-1 items-start gap-4 min-[1100px]:grid-cols-[minmax(0,1fr)_minmax(300px,360px)] min-[1100px]:gap-6";

export const SSO_ASIDE_CLASS =
  "order-[-1] flex min-w-0 flex-col gap-3 min-[1100px]:sticky min-[1100px]:top-0 min-[1100px]:order-0 min-[1100px]:col-start-2 min-[1100px]:row-start-1";

export const SSO_FORM_CLASS =
  "min-w-0 min-[1100px]:col-start-1 min-[1100px]:row-start-1";

export const SSO_SCROLL_FORM_CLASS =
  "flex min-h-0 min-w-0 flex-1 flex-col max-md:flex-none";

export const SSO_ASIDE_TITLE_CLASS =
  "m-0 mb-2.5 text-[13px] font-semibold text-foreground";

export const SSO_ASIDE_CARD_CLASS =
  "rounded-lg border border-border bg-background px-4 py-3.5";

export const SSO_FIELD_GRID_CLASS =
  "grid grid-cols-1 gap-x-4 gap-y-3 min-[720px]:grid-cols-2";

export const SSO_STATUS_TAG_ON_CLASS =
  "m-0! inline-flex! items-center gap-1.5 rounded-full! border! border-primary/30! bg-primary/10! px-2.5! py-0.5! text-xs! leading-normal! font-medium! text-(--primary)!";

export const SSO_STATUS_TAG_OFF_CLASS =
  "m-0! inline-flex! items-center gap-1.5 rounded-full! border! border-(--border)! bg-(--muted)! px-2.5! py-0.5! text-xs! leading-normal! font-medium! text-(--muted-foreground)!";

export const SSO_STATUS_DOT_ON_CLASS =
  "size-1.5 shrink-0 rounded-full bg-primary";

export const SSO_STATUS_DOT_OFF_CLASS =
  "size-1.5 shrink-0 rounded-full bg-(--muted-foreground)";

export const SSO_GUIDE_CLASS =
  "m-0 rounded-lg border border-border bg-muted px-4 py-3.5";

export const SSO_GUIDE_LIST_CLASS = "m-0 flex list-none flex-col gap-2 p-0";

export const SSO_GUIDE_ITEM_CLASS =
  "group/guide flex items-start gap-2 text-xs leading-[1.45] text-muted-foreground";

export const SSO_GUIDE_CURRENT_CLASS = "font-medium text-foreground";

export const SSO_GUIDE_DONE_CLASS = "text-muted-foreground";

export const SSO_GUIDE_INDEX_CLASS =
  "inline-flex size-4.5 shrink-0 items-center justify-center rounded-full bg-muted text-[11px] font-semibold text-inherit tabular-nums group-data-[guide-state=done]/guide:bg-primary/10 group-data-[guide-state=done]/guide:text-primary group-data-[guide-state=current]/guide:bg-primary group-data-[guide-state=current]/guide:text-primary-foreground";

export const SSO_ALERT_CLASS = "m-0";

export const SSO_SECTION_CLASS =
  "mb-4 flex flex-col gap-3.5 rounded-lg border border-border bg-background px-4.5 py-4 last:mb-0 in-data-sso-collapse:mb-4 in-data-sso-collapse:rounded-none in-data-sso-collapse:border-0 in-data-sso-collapse:bg-transparent in-data-sso-collapse:px-0 in-data-sso-collapse:pt-0 in-data-sso-collapse:pb-4 in-data-sso-collapse:shadow-none";

export const SSO_SECTION_HEADER_CLASS = "mb-0";

export const SSO_SECTION_TITLE_CLASS =
  "m-0 text-sm leading-[1.4] font-semibold text-foreground";

export const SSO_SECTION_HINT_CLASS =
  "mt-1 mb-0 text-xs leading-normal text-muted-foreground";

export const SSO_ENABLE_SWITCH_CLASS = "m-0! shrink-0";

export const SSO_PREVIEW_BTN_CLASS =
  "pointer-events-none flex h-10 w-full select-none items-center justify-center rounded-[10px] border border-border bg-card px-3 text-center text-[13px] font-medium text-foreground";

export const SSO_PREVIEW_BTN_MUTED_CLASS = "opacity-55";

export const SSO_PREVIEW_HINT_CLASS =
  "mt-1.5 mb-0 text-xs text-muted-foreground";

export const SSO_SECRET_LABEL_CLASS = "inline-flex items-center gap-2";

export const SSO_SECRET_TAG_CLASS =
  "m-0! inline-flex! items-center gap-1 !rounded-[4px] border-0! bg-primary/10! px-1.5! py-0! text-[11px]! leading-4.5! text-(--primary)!";

export const SSO_ADVANCED_CLASS = "mb-4";

export const SSO_REDIRECT_CARD_CLASS =
  "m-0 flex flex-col gap-2.5 rounded-[12px] border border-border bg-muted/50 p-4 in-data-sso-collapse:mb-1";

export const SSO_REDIRECT_HEADER_CLASS = "mb-0";

export const SSO_REDIRECT_ROW_CLASS = "w-full";

export const SSO_REDIRECT_INPUT_CLASS =
  "font-['ui-monospace','SFMono-Regular','Menlo','Monaco','Consolas',monospace] text-xs";

export const SSO_REDIRECT_DOCS_CLASS = "m-0! text-xs! leading-[1.5]";

export const SSO_FOOTER_CLASS =
  "mt-0 flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-2.5 border-t border-border bg-card pt-3.5 pb-0.5 max-sm:flex-col max-sm:items-stretch in-data-sso-collapse:mt-1 in-data-sso-collapse:bg-transparent in-data-sso-collapse:px-0 in-data-sso-collapse:pt-4 in-data-sso-collapse:pb-0";

export const SSO_FOOTER_ACTIONS_CLASS = "flex flex-wrap items-center gap-2";

export const SSO_FOOTER_META_CLASS = "min-w-0 flex-1 text-xs leading-normal";

export const SSO_DIRTY_HINT_CLASS = "text-[#d48806]";

export const SSO_TEST_HINT_CLASS = "text-muted-foreground";
