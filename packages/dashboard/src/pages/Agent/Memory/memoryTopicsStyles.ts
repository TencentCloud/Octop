import { MEMORY_COLOR_VARS } from "./memoryStyles";

const plainButton =
  "cursor-pointer border-0 bg-transparent text-start text-inherit";
const row = "flex items-center gap-2.5";

export const memoryTopicsStyles = {
  panel: `${MEMORY_COLOR_VARS} @container/topics box-border w-full min-w-0 self-start border border-[var(--mem-line)] bg-[var(--mem-sheet)] p-[clamp(14px,2vw,20px)] text-sm text-[var(--mem-ink)] data-[embedded=true]:border-0 data-[embedded=true]:bg-transparent data-[embedded=true]:p-0 [&_button]:font-[inherit] [&_button:focus-visible]:outline-2 [&_button:focus-visible]:outline-[var(--mem-accent)] [&_button:focus-visible]:outline-offset-2 [&_ul]:m-0 [&_ul]:list-none [&_ul]:p-0`,
  header: `${row} flex-wrap pb-[15px] @max-[411px]/topics:gap-[7px]`,
  topicRow: `${row} gap-1.5 @max-[411px]/topics:flex-wrap @max-[411px]/topics:gap-0`,
  atom: `${row} relative gap-[5px] before:absolute before:top-[18px] before:-start-[18px] before:h-px before:w-3 before:bg-[var(--mem-edge)] before:content-[''] @max-[411px]/topics:before:-start-[14px] @max-[411px]/topics:before:w-[9px] @max-[286px]/topics:flex-wrap`,
  topicIcon:
    "grid size-8 flex-none place-items-center rounded-[9px] border border-[var(--mem-line)] bg-[var(--mem-canvas)] text-[var(--mem-muted)] group-data-[open=true]/topic:border-[var(--mem-edge)] group-data-[open=true]/topic:bg-[var(--mem-wash)] group-data-[open=true]/topic:text-[var(--mem-accent)]",
  titleBlock:
    "min-w-0 flex-1 [&_h3]:m-0 [&_h3]:text-base [&_h3]:leading-[1.4] [&_h3]:font-semibold [&_p]:mt-[3px] [&_p]:mb-0 [&_p]:text-xs [&_p]:text-[var(--mem-muted)] [&_p]:[overflow-wrap:anywhere]",
  headerActions:
    "inline-flex flex-wrap items-center gap-1 @max-[286px]/topics:basis-full @max-[286px]/topics:ps-[42px] pointer-coarse:[&_button]:min-h-10",
  actions:
    "inline-flex shrink-0 flex-wrap items-center gap-1 @max-[411px]/topics:pt-0 @max-[411px]/topics:pr-0 @max-[411px]/topics:pb-2 @max-[411px]/topics:pl-[43px] pointer-coarse:[&_button]:min-h-10",
  atomActions:
    "inline-flex shrink-0 flex-wrap items-center gap-1 pointer-coarse:[&_button]:min-h-10 pointer-coarse:[&_button]:min-w-[34px]",
  link: `${plainButton} inline-flex items-center gap-1 px-0.5 py-1.5 text-xs font-semibold text-[var(--mem-accent)] transition-opacity duration-150 hover:opacity-75`,
  disclosure: `${plainButton} flex min-w-0 flex-1 items-center gap-3 rounded-lg px-1.5 py-2.5 hover:bg-[var(--fn-bg-hover)] @max-[411px]/topics:basis-full`,
  atomButton: `${plainButton} grid min-w-0 flex-1 gap-[3px] rounded-md p-[7px] hover:bg-[var(--fn-bg-hover)] @max-[286px]/topics:basis-full`,
  note: "m-0 py-2 text-xs text-[var(--mem-muted)] [&_button]:cursor-pointer [&_button]:border-0 [&_button]:bg-transparent [&_button]:text-xs [&_button]:font-semibold [&_button]:text-[var(--mem-accent)]",
  topic: "group/topic border-t border-[var(--mem-line)]",
  identity:
    "grid min-w-0 gap-0.5 [overflow-wrap:anywhere] [&_strong]:text-[15px] [&_strong]:leading-[1.4] [&_strong]:font-semibold [&_strong]:text-[var(--mem-ink)] [&_small]:text-xs [&_small]:text-[var(--mem-muted)]",
  chevron:
    "ms-auto flex-none -rotate-90 text-[var(--mem-muted)] group-data-[open=true]/topic:rotate-0 group-data-[open=true]/topic:text-[var(--mem-accent)]",
  dirty: "text-[11px] text-[var(--mem-warn)]",
  branch:
    "mt-0 mr-0.5 mb-2.5 ml-[21px] border-s border-[var(--mem-edge)] ps-[17px] @max-[411px]/topics:ms-4 @max-[411px]/topics:ps-[13px] pointer-coarse:[&>.link]:min-h-10",
  assertion:
    "text-sm text-[var(--mem-ink)] [overflow-wrap:anywhere] data-[deprecated=true]:text-[var(--mem-muted)] data-[deprecated=true]:line-through",
  metadata: "text-xs text-[var(--mem-muted)]",
  topics: "",
  atoms: "",
};
