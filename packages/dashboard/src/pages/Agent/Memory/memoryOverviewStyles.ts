import { MEMORY_COLOR_VARS, MEMORY_MORE_LINK_CLASS } from "./memoryStyles";

const surface =
  "min-w-0 rounded-xl border border-[var(--fn-card-border-normal)] bg-[var(--fn-bg-elevated)] shadow-none";

export const memoryOverviewStyles = {
  overview: `${MEMORY_COLOR_VARS} grid min-h-0 auto-rows-min grid-cols-[minmax(0,1fr)] content-start items-start gap-5 text-[var(--mem-ink)] @max-[621px]/memory:gap-3 [&_:focus-visible]:outline-2 [&_:focus-visible]:outline-[var(--mem-accent)] [&_:focus-visible]:outline-offset-2`,
  srOnly: "sr-only",
  pipelineCard: `${surface} [&>.octop-card-body]:p-[clamp(14px,2vw,20px)] @max-[621px]/memory:[&>.octop-card-body]:py-3`,
  overviewHero:
    "mb-[7px] flex flex-row flex-wrap items-center justify-between gap-x-3 gap-y-[5px] border-0 bg-transparent p-0",
  overviewTitleRow:
    "flex items-center gap-2 [&_h2]:m-0 [&_h2]:flex [&_h2]:items-center [&_h2]:gap-2.5 [&_h2]:text-base [&_h2]:leading-[1.4] [&_h2]:font-semibold",
  pipelineInfoText: "max-w-[min(255px,75vw)] text-[13px]",
  pipelineInfo:
    "-ms-[5px] inline-grid size-[25px] cursor-pointer place-content-center rounded-[5px] border-0 bg-transparent text-[var(--mem-muted)] hover:bg-[var(--fn-bg-hover)] hover:text-[var(--mem-ink)]",
  memoryStatusOn:
    "inline-flex items-center gap-1.5 border-0 bg-transparent p-0 text-[11px] text-[var(--mem-muted)] [&_i]:size-1.5 [&_i]:rounded-full [&_i]:bg-[var(--mem-brand)]",
  memoryStatusOff:
    "inline-flex items-center gap-1.5 border-0 bg-transparent p-0 text-[11px] text-[var(--mem-muted)] [&_i]:box-border [&_i]:size-1.5 [&_i]:rounded-full [&_i]:border [&_i]:border-current [&_i]:bg-transparent",
  overviewActions:
    "flex flex-wrap gap-0.5 [&_.octop-btn]:h-auto [&_.octop-btn]:min-h-[30px] [&_.octop-btn]:border-transparent [&_.octop-btn]:bg-transparent [&_.octop-btn]:px-[7px] [&_.octop-btn]:py-0.5 [&_.octop-btn]:text-xs [&_.octop-btn]:text-[var(--mem-muted)] [&_.octop-btn]:shadow-none [&_.octop-btn:hover]:bg-[var(--fn-bg-hover)]! [&_.octop-btn:hover]:text-[var(--mem-accent)]! [&_.octop-btn:focus-visible]:bg-[var(--fn-bg-hover)]! [&_.octop-btn:focus-visible]:text-[var(--mem-accent)]!",
  spinning: "animate-spin",
  pipelineRow:
    "grid grid-cols-[minmax(0,1fr)_1px_minmax(0,1fr)_1px_minmax(0,1fr)] items-center gap-[clamp(5px,1vw,18px)] border-y border-[var(--mem-line)] py-1.5",
  pipelineConnector: "m-0 h-[19px] w-px min-w-0 bg-[var(--mem-line)]",
  pipelineStage:
    "flex w-full min-w-0 flex-row flex-wrap content-center items-baseline justify-start self-stretch gap-x-2 gap-y-0.5 border-transparent bg-transparent px-1 py-[5px] text-start shadow-none @max-[621px]/memory:grid @max-[621px]/memory:grid-cols-[minmax(0,1fr)] @max-[621px]/memory:content-start @max-[621px]/memory:justify-items-start @max-[621px]/memory:gap-0.5 @max-[621px]/memory:px-0.5 @max-[621px]/memory:py-[3px] [&_strong]:text-[22px] [&_strong]:leading-[1.2] [&_strong]:font-[620] [&_strong]:text-[var(--mem-ink)] @max-[621px]/memory:[&_strong]:text-[19px] [&_span]:text-[13px] [&_span]:leading-[1.45] [&_span]:text-[var(--mem-muted)] @max-[621px]/memory:[&_span]:text-xs",
  pipelineStageClickable:
    "cursor-pointer hover:border-transparent hover:bg-[var(--fn-bg-hover)]",
  pipelineStageWarn: "[&_strong]:text-[var(--mem-warn)]",
  stageNote: "m-0 text-[11px] leading-[1.4] text-[var(--mem-muted)]",
  pipelineHint: "mt-[7px] mb-0 text-xs leading-normal text-[var(--mem-muted)]",
  reminders:
    "mt-2.5 grid grid-cols-[repeat(auto-fit,minmax(min(100%,255px),1fr))] gap-x-3 gap-y-2 [&>div]:min-w-0 [&>div]:rounded-lg [&>div]:bg-[var(--mem-canvas)] [&>div]:px-3 [&>div]:py-[9px] [&>div:has(.octop-alert-warning)]:bg-[var(--mem-warn-bg)] [data-source-label]:mt-0 [data-source-label]:mr-0 [data-source-label]:mb-1 [data-source-label]:ml-[22px] [data-source-label]:text-[11px] [data-source-label]:leading-[1.4] [data-source-label]:text-[var(--mem-muted)] [&_.octop-alert]:m-0! [&_.octop-alert]:items-start [&_.octop-alert]:border-0 [&_.octop-alert]:bg-transparent [&_.octop-alert]:p-0 [&_.octop-alert-icon]:mt-[3px] [&_.octop-alert-icon]:mr-2 [&_.octop-alert-icon]:text-sm [&_.octop-alert-icon]:text-[var(--mem-muted)] [&_.octop-alert-warning_.octop-alert-icon]:text-[var(--mem-warn)] [&_.octop-alert-message]:mb-0.5 [&_.octop-alert-message]:text-[13px] [&_.octop-alert-message]:leading-normal [&_.octop-alert-message]:font-[560] [&_.octop-alert-message]:text-[var(--mem-ink)] [&_.octop-alert-description]:text-xs [&_.octop-alert-description]:leading-normal [&_.octop-alert-description]:text-[var(--mem-muted)] [&_.octop-alert-description]:[overflow-wrap:anywhere] [&_.octop-typography-secondary]:text-[11px] [&_.octop-typography-secondary]:text-[var(--mem-muted)] [&_p]:my-1 [&_summary]:cursor-pointer",
  judgment:
    "flex flex-wrap items-center gap-x-[13px] gap-y-1 pt-2 text-xs text-[var(--mem-ink)] [&_strong]:font-[550] [&_button]:text-[length:inherit] [&_[data-status=conflict]]:text-[var(--mem-danger)]",
  moreLink: MEMORY_MORE_LINK_CLASS,
  memoryDigest: `${surface} [--digest-pad:clamp(14px,2vw,20px)] scroll-my-3 [overflow-wrap:anywhere]`,
  digestHeading:
    "flex flex-wrap items-center gap-x-3 gap-y-[5px] px-[var(--digest-pad)] pt-[var(--digest-pad)] [&_h2]:m-0 [&_h2]:flex [&_h2]:items-center [&_h2]:gap-2.5 [&_h2]:text-base [&_h2]:leading-[1.4] [&_h2]:font-semibold [&>span]:text-xs [&>span]:tabular-nums [&>span]:text-[var(--mem-muted)]",
  documentsButton: "ms-auto",
  digestFooter:
    "mx-[var(--digest-pad)] flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-[var(--mem-line)] px-0 pt-2 pb-3 @max-[621px]/memory:pt-[5px] @max-[621px]/memory:pb-2 [&>div]:flex [&>div]:flex-wrap [&>div]:gap-x-3 [&>div]:gap-y-1 [&_button]:inline-flex [&_button]:cursor-pointer [&_button]:items-center [&_button]:gap-[5px] [&_button]:border-0 [&_button]:bg-transparent [&_button]:px-1 [&_button]:py-[5px] [&_button]:[font:inherit] [&_button]:text-xs [&_button]:text-[var(--mem-muted)] [&_button:hover]:text-[var(--mem-accent)] [&_button:hover]:underline [&_button[aria-expanded=true]_svg]:rotate-180 pointer-coarse:[&_button]:min-h-10",
  digestToggle: "font-semibold! text-[var(--mem-accent)]!",
  digestDetails:
    "px-[var(--digest-pad)] pb-3.5 [&_.dossier]:gap-0 [&_.dossier]:p-0 [&_.dossierHeader]:flex [&_.dossierHeader]:items-end [&_.dossierHeader]:border-0 [&_.dossierHeader]:bg-transparent [&_.dossierHeader]:p-0 [&_.dossierHeader]:pb-[9px] [&_.dossierBody]:block [&_.dossierBody]:rounded-none [&_.dossierBody]:border-0 [&_.dossierBody]:bg-transparent [&_.group]:border-t [&_.group]:border-[var(--mem-line)] [&_.group]:px-0 [&_.group]:py-2.5 [&_.groupHead]:m-0 [&_.groupHead]:mb-1 [&_.groupHead]:flex-wrap [&_.groupHead]:gap-[7px] [&_.groupIcon]:h-[22px] [&_.groupIcon]:w-[18px] [&_.groupIcon]:bg-transparent [&_.groupIcon]:text-[var(--mem-accent)] [&_.groupSubtitle]:text-xs [&_.groupSubtitle]:text-[var(--mem-muted)] [&_.groupEmpty]:px-0 [&_.groupEmpty]:pt-0.5 [&_.groupEmpty]:pb-0 [&_.groupEmpty]:pl-[25px] [&_.groupEmpty]:text-xs [&_.groupEmpty]:text-[var(--mem-muted)] [&_.groupRow]:m-0 [&_.groupRow]:flex-wrap [&_.groupRow]:items-baseline [&_.groupRow]:gap-x-4 [&_.groupRow]:gap-y-1 [&_.groupRow]:border-0 [&_.groupRow]:py-1.5 [&_.groupRow]:pr-0 [&_.groupRow]:pl-[25px] @max-[621px]/memory:[&_.groupRow]:pl-1 [&_.groupRowText]:flex-[1_1_240px] [&_.groupRowMeta]:flex-[0_1_auto] [&_.rowGoLibraryLabel]:hidden [&_.digestMeta]:text-[11px] [&_.digestMeta]:leading-normal [&_.digestMeta]:text-[var(--mem-muted)] [&_.chipWrap]:ml-[25px] [&_.chipWrap]:pl-0",
};
