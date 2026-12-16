import { MEMORY_COLOR_VARS, MEMORY_MORE_LINK_CLASS } from "./memoryStyles";

const surface =
  "min-w-0 rounded-[14px] border border-border bg-card shadow-[var(--shadow-surface)]";

export const memoryOverviewStyles = {
  overview: `${MEMORY_COLOR_VARS} grid min-h-0 auto-rows-min grid-cols-[minmax(0,1fr)] content-start items-start gap-4 text-[var(--mem-ink)] @max-[621px]/memory:gap-3 [&_:focus-visible]:outline-2 [&_:focus-visible]:outline-[var(--mem-accent)] [&_:focus-visible]:outline-offset-2`,
  srOnly: "sr-only",
  pipelineCard: `${surface} [&_[data-slot=card-content]]:p-5 @max-[621px]/memory:[&_[data-slot=card-content]]:p-4`,
  overviewHero:
    "mb-3 flex flex-row flex-wrap items-center justify-between gap-x-3 gap-y-2 border-0 bg-transparent p-0",
  overviewTitleRow:
    "flex items-center gap-2 [&_h2]:m-0 [&_h2]:flex [&_h2]:items-center [&_h2]:gap-2.5 [&_h2]:text-sm [&_h2]:leading-[1.4] [&_h2]:font-semibold",
  pipelineInfoText: "max-w-[min(255px,75vw)] text-[13px]",
  pipelineInfo:
    "-ms-1 inline-grid size-[25px] cursor-pointer place-content-center rounded-md border-0 bg-transparent text-muted-foreground transition-colors hover:bg-accent hover:text-foreground",
  memoryStatusOn:
    "inline-flex h-5 items-center gap-1.5 rounded-full bg-success/10 px-2 text-xs font-medium text-success [&_i]:size-1.5 [&_i]:rounded-full [&_i]:bg-current",
  memoryStatusOff:
    "inline-flex h-5 items-center gap-1.5 rounded-full bg-muted px-2 text-xs font-medium text-muted-foreground [&_i]:box-border [&_i]:size-1.5 [&_i]:rounded-full [&_i]:border [&_i]:border-current [&_i]:bg-transparent",
  overviewActions:
    "flex flex-wrap items-center gap-1 [&_[data-slot=button]]:h-8 [&_[data-slot=button]]:border-transparent [&_[data-slot=button]]:bg-transparent [&_[data-slot=button]]:px-2 [&_[data-slot=button]]:text-xs [&_[data-slot=button]]:font-normal [&_[data-slot=button]]:text-muted-foreground [&_[data-slot=button]]:shadow-none [&_[data-slot=button]:hover]:border-transparent [&_[data-slot=button]:hover]:bg-accent [&_[data-slot=button]:hover]:text-foreground",
  spinning: "animate-spin",
  pipelineRow:
    "grid grid-cols-[minmax(0,1fr)_1px_minmax(0,1fr)_1px_minmax(0,1fr)] items-center gap-[clamp(6px,1vw,14px)] border-y border-border/80 py-2",
  pipelineConnector: "m-0 h-6 w-px min-w-0 bg-border/80",
  pipelineStage:
    "flex w-full min-w-0 flex-row flex-wrap content-center items-baseline justify-start self-stretch gap-x-2 gap-y-0.5 rounded-lg border-0 bg-transparent px-2.5 py-1.5 text-start shadow-none transition-colors @max-[621px]/memory:grid @max-[621px]/memory:grid-cols-[minmax(0,1fr)] @max-[621px]/memory:content-start @max-[621px]/memory:justify-items-start @max-[621px]/memory:gap-0.5 @max-[621px]/memory:px-1.5 @max-[621px]/memory:py-1 [&_strong]:text-[20px] [&_strong]:leading-[1.2] [&_strong]:font-semibold [&_strong]:tracking-[-0.02em] [&_strong]:tabular-nums [&_strong]:text-foreground @max-[621px]/memory:[&_strong]:text-[18px] [&_span]:text-xs [&_span]:leading-[1.45] [&_span]:text-muted-foreground",
  pipelineStageClickable: "cursor-pointer hover:bg-muted/70",
  pipelineStageWarn: "[&_strong]:text-[var(--mem-warn)]",
  stageNote: "m-0 text-xs leading-[1.4] text-muted-foreground",
  pipelineHint: "mt-2.5 mb-0 text-xs leading-normal text-muted-foreground",
  reminders:
    "mt-3 flex flex-col gap-2 [&>div]:min-w-0 [&>div]:rounded-[10px] [&>div]:border [&>div]:border-border/75 [&>div]:bg-muted/40 [&>div]:px-3.5 [&>div]:py-2.5 [&>div[data-tone=warning]]:border-warning/30 [&>div[data-tone=warning]]:bg-[var(--warning-surface)]",
  judgment:
    "flex flex-wrap items-center gap-x-[13px] gap-y-1 pt-2.5 text-xs text-foreground [&_strong]:font-medium [&_button]:text-[length:inherit] [&_[data-status=conflict]]:text-[var(--mem-danger)]",
  moreLink: MEMORY_MORE_LINK_CLASS,
  memoryDigest: `${surface} [--digest-pad:20px] scroll-my-3 [overflow-wrap:anywhere] @max-[621px]/memory:[--digest-pad:16px]`,
  digestHeading:
    "flex flex-wrap items-center gap-x-3 gap-y-1.5 px-[var(--digest-pad)] pt-[var(--digest-pad)] [&_h2]:m-0 [&_h2]:flex [&_h2]:items-center [&_h2]:gap-2.5 [&_h2]:text-sm [&_h2]:leading-[1.4] [&_h2]:font-semibold [&>span]:text-xs [&>span]:tabular-nums [&>span]:text-muted-foreground",
  documentsButton: "ms-auto",
  digestFooter:
    "mx-[var(--digest-pad)] flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-border/80 px-0 py-2.5 [&>div]:flex [&>div]:flex-wrap [&>div]:gap-x-3 [&>div]:gap-y-1 [&_button]:inline-flex [&_button]:cursor-pointer [&_button]:items-center [&_button]:gap-1.5 [&_button]:rounded-md [&_button]:border-0 [&_button]:bg-transparent [&_button]:px-2 [&_button]:py-1 [&_button]:-ml-2 [&_button]:font-[inherit] [&_button]:text-xs [&_button]:text-muted-foreground [&_button]:transition-colors [&_button:hover]:bg-accent [&_button:hover]:text-foreground [&_button[aria-expanded=true]_svg]:rotate-180 pointer-coarse:[&_button]:min-h-10",
  digestToggle: "font-medium! text-foreground!",
  digestDetails:
    "px-[var(--digest-pad)] pb-3.5 [&_.dossier]:gap-0 [&_.dossier]:p-0 [&_.dossierHeader]:flex [&_.dossierHeader]:items-end [&_.dossierHeader]:border-0 [&_.dossierHeader]:bg-transparent [&_.dossierHeader]:p-0 [&_.dossierHeader]:pb-[9px] [&_.dossierBody]:block [&_.dossierBody]:rounded-none [&_.dossierBody]:border-0 [&_.dossierBody]:bg-transparent [&_.group]:border-t [&_.group]:border-[var(--mem-line)] [&_.group]:px-0 [&_.group]:py-2.5 [&_.groupHead]:m-0 [&_.groupHead]:mb-1 [&_.groupHead]:flex-wrap [&_.groupHead]:gap-[7px] [&_.groupIcon]:h-[22px] [&_.groupIcon]:w-[18px] [&_.groupIcon]:bg-transparent [&_.groupIcon]:text-[var(--mem-accent)] [&_.groupSubtitle]:text-xs [&_.groupSubtitle]:text-[var(--mem-muted)] [&_.groupEmpty]:px-0 [&_.groupEmpty]:pt-0.5 [&_.groupEmpty]:pb-0 [&_.groupEmpty]:pl-[25px] [&_.groupEmpty]:text-xs [&_.groupEmpty]:text-[var(--mem-muted)] [&_.groupRow]:m-0 [&_.groupRow]:flex-wrap [&_.groupRow]:items-baseline [&_.groupRow]:gap-x-4 [&_.groupRow]:gap-y-1 [&_.groupRow]:border-0 [&_.groupRow]:py-1.5 [&_.groupRow]:pr-0 [&_.groupRow]:pl-[25px] @max-[621px]/memory:[&_.groupRow]:pl-1 [&_.groupRowText]:flex-[1_1_240px] [&_.groupRowMeta]:flex-[0_1_auto] [&_.rowGoLibraryLabel]:hidden [&_.digestMeta]:text-[11px] [&_.digestMeta]:leading-normal [&_.digestMeta]:text-[var(--mem-muted)] [&_.chipWrap]:ml-[25px] [&_.chipWrap]:pl-0",
};
