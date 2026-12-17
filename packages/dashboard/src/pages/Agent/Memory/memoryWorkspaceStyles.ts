import { MEMORY_COLOR_VARS } from "./memoryStyles";

export const memoryWorkspaceStyles = {
  memoryWorkspace: `${MEMORY_COLOR_VARS} @container/memory flex h-full min-h-0 min-w-0 flex-col [&_:focus-visible]:outline-2 [&_:focus-visible]:outline-[var(--mem-accent)] [&_:focus-visible]:outline-offset-2 [&_h5.octop-typography]:text-sm [&_h5.octop-typography]:font-semibold [&_.octop-card-bordered]:rounded-xl [&_.octop-card-bordered]:border [&_.octop-card-bordered]:border-[var(--fn-card-border-normal)] [&_.octop-card-bordered]:bg-[var(--fn-bg-elevated)] [&_.octop-card-bordered]:shadow-none [&_.octop-collapse]:rounded-xl [&_.octop-collapse]:border [&_.octop-collapse]:border-[var(--fn-card-border-normal)] [&_.octop-collapse]:bg-[var(--fn-bg-elevated)]`,
  memoryBar:
    "mb-3 flex items-center gap-3 shadow-[inset_0_-1px_var(--fn-border-secondary)] @max-[541px]/memory:flex-wrap @max-[541px]/memory:justify-end @max-[541px]/memory:gap-2 @max-[541px]/memory:shadow-none [&>button]:shrink-0",
  memoryNav:
    "flex min-w-0 flex-1 overflow-x-auto border-b-0 [scrollbar-width:none] @max-[541px]/memory:basis-full @max-[541px]/memory:shadow-[inset_0_-1px_var(--fn-border-secondary)] [&_a]:mb-0 [&_a]:pb-2.5 [&_a]:text-[15px] [&_a]:leading-[22px] [&_a]:no-underline [&_a:focus-visible]:-outline-offset-2 [&_a:last-child]:mr-0 [&_a[aria-current=page]]:font-normal [&_a[aria-current=page]]:[text-shadow:0_0_0.25px_currentColor]",
  memoryScroll:
    "min-h-0 flex-1 overflow-auto px-[3px] pt-px pb-2.5 pl-px [scrollbar-gutter:stable]",
  settingsContent:
    "grid content-start gap-4 [&>*]:min-w-0 [&>section:focus:not(:focus-visible)]:outline-none",
  defaultsRow:
    "flex min-h-12 w-full cursor-pointer items-center gap-2.5 rounded-xl border border-[var(--fn-card-border-normal)] bg-[var(--fn-bg-elevated)] px-3.5 py-2.5 text-start [font:inherit] font-medium text-[var(--fn-text-primary)] active:bg-[var(--fn-bg-selected)] [&_svg]:flex-none [&_svg]:text-[var(--fn-text-secondary)] [&_small]:ms-auto [&_small]:text-end [&_small]:text-xs [&_small]:font-normal [&_small]:text-[var(--fn-text-secondary)]",
  defaultsHint: "text-[var(--fn-text-secondary)]",
};

export const conversationStyles = {
  conversationRecords: "flex flex-col gap-3",
  conversationHeader: "flex items-center justify-between gap-3 [&_h3]:m-0",
  conversationTableCard:
    "[&_.ant-card-body]:p-0 [&_.octop-card-body]:p-0 [&_.ant-table-thead_th]:whitespace-nowrap [&_.octop-ant-table-thead_th]:whitespace-nowrap",
  conversationTable:
    "w-full has-[th.conversationIdColumn]:[&_.conversationInlineId]:hidden",
  conversationRefreshBtn:
    "shrink-0 text-[var(--fn-text-secondary)] hover:text-[var(--fn-color-brand)]!",
  conversationThreadId:
    "block max-w-full overflow-hidden text-ellipsis whitespace-nowrap text-xs text-[var(--fn-text-secondary)]",
  conversationTimeCell:
    "whitespace-nowrap text-xs text-[var(--fn-text-secondary)]",
  conversationRowSelected:
    "[&_td]:bg-[color-mix(in_srgb,var(--fn-color-brand)_6%,transparent)]!",
  conversationCardGrid: "flex w-full flex-col gap-3 pb-0",
  conversationCardLoading: "flex items-center justify-center py-12",
  conversationCard:
    "rounded-[var(--fn-radius-lg)] border border-[var(--fn-card-border-normal)] bg-[var(--fn-bg-primary)] px-4 py-3.5 shadow-[var(--fn-card-shadow-normal)] transition-[border-color,box-shadow] max-[767px]:rounded-[var(--fn-radius-md)] max-[767px]:p-3",
  conversationCardSelected:
    "border-[color-mix(in_srgb,var(--fn-color-brand)_35%,transparent)] shadow-[0_0_0_1px_color-mix(in_srgb,var(--fn-color-brand)_12%,transparent)]",
  conversationCardHeader: "mb-2 flex items-center gap-2",
  conversationCardTitle:
    "line-clamp-2 min-w-0 text-sm leading-[1.4] font-semibold text-[var(--fn-text-primary)] [overflow-wrap:anywhere]",
  conversationChannelColumn: "px-1 text-center",
  conversationTitleColumn: "ps-1",
  conversationIdColumn: "conversationIdColumn",
  conversationInlineId: "conversationInlineId",
  conversationCardThreadId:
    "mb-2.5 block max-w-full overflow-hidden text-ellipsis whitespace-nowrap text-[11px]",
  conversationCardMeta: "mb-3 flex flex-col gap-1.5",
  conversationCardMetaRow: "flex items-center justify-between gap-2",
  conversationCardMetaLabel: "shrink-0 text-xs text-[var(--fn-text-tertiary)]",
  conversationCardActions:
    "flex gap-2 [&_.ant-btn]:flex-1 [&_.octop-btn]:flex-1",
  conversationCardPagination:
    "flex justify-end px-0 pt-1 pb-3 max-[767px]:pt-0.5 max-[767px]:pb-1",
  conversationChannel:
    "inline-grid size-7 flex-none cursor-help place-items-center rounded-[var(--fn-radius-sm)] border-0 bg-transparent p-0 align-middle text-[var(--fn-text-secondary)] hover:bg-[var(--fn-bg-secondary)] focus-visible:bg-[var(--fn-bg-secondary)] [&_img]:object-contain",
  conversationDrawer:
    "[&_.ant-drawer-header]:px-4 [&_.ant-drawer-header]:py-3.5 [&_.ant-drawer-header-title]:text-[15px] [&_.ant-drawer-body]:px-4 [&_.ant-drawer-body]:pt-3 [&_.ant-drawer-body]:pb-4",
  conversationDrawerMeta:
    "mb-3 border-b border-[var(--fn-border-primary)] pb-2.5",
  conversationDrawerMetaLabel:
    "mb-1 block text-[10px] font-semibold tracking-[0.04em] uppercase text-[var(--fn-text-tertiary)]",
  conversationDrawerThreadId: "block break-all font-mono text-[11px]",
  conversationDrawerLoading: "flex justify-center py-12",
  conversationMessages: "flex flex-col gap-2",
  conversationLoadMore: "flex justify-center px-0 pt-1 pb-2",
  conversationMessage:
    "rounded-md border border-[var(--fn-border-primary)] bg-[var(--fn-bg-secondary)] px-2.5 py-2",
  conversationRole_user:
    "bg-[color-mix(in_srgb,var(--fn-color-brand)_6%,var(--fn-bg-secondary))]",
  conversationRole_assistant: "bg-[var(--fn-bg-tertiary)]",
  conversationRole_unknown: "",
  conversationMessageHeader: "mb-1 flex items-center justify-between gap-2",
  conversationMessageRole:
    "text-[10px] font-semibold tracking-[0.04em] uppercase text-[var(--fn-text-tertiary)]",
  conversationMessageTime:
    "shrink-0 text-[11px] tabular-nums text-[var(--fn-text-tertiary)]",
  conversationMessageBody:
    "text-[13px] leading-normal text-[var(--fn-text-primary)]",
  conversationMarkdown:
    "text-[13px] leading-normal text-[var(--fn-text-primary)] [&_p]:mb-[0.45em] [&_p]:text-[13px] [&_p]:leading-normal [&_p:last-child]:mb-0 [&_h1]:my-[0.5em_0.35em] [&_h1]:text-sm [&_h2]:my-[0.5em_0.35em] [&_h2]:text-sm [&_h3]:my-[0.5em_0.35em] [&_h3]:text-sm [&_h4]:my-[0.5em_0.35em] [&_h4]:text-sm [&_ul]:my-[0.25em_0.45em] [&_ul]:ps-[1.25em] [&_ul]:text-[13px] [&_ol]:my-[0.25em_0.45em] [&_ol]:ps-[1.25em] [&_ol]:text-[13px] [&_code]:text-xs [&_pre]:my-[0.35em] [&_pre]:px-2.5 [&_pre]:py-2 [&_pre]:text-xs",
  conversationMessagePre:
    "m-0 break-words whitespace-pre-wrap font-[inherit] text-xs leading-normal",
};
