import { MEMORY_COLOR_VARS } from "./memoryStyles";

export const memoryWeeklyStyles = {
  activity: `${MEMORY_COLOR_VARS} [--axis:38px] [--turns-fill:color-mix(in_srgb,var(--mem-brand)_52%,var(--mem-sheet))] [--turns-selected:color-mix(in_srgb,var(--mem-brand)_85%,var(--mem-sheet))] min-w-0 rounded-[14px] border border-border bg-card p-5 shadow-[var(--shadow-surface)] tabular-nums text-foreground @max-[621px]/memory:p-4 @max-[481px]/memory:[--axis:28px]`,
  charts:
    "grid grid-cols-[repeat(auto-fit,minmax(min(100%,20rem),1fr))] gap-x-7 gap-y-5",
  lane: "m-0 min-w-0 [&_figcaption]:mb-3 [&_figcaption]:flex [&_figcaption]:items-center [&_figcaption]:justify-between [&_figcaption]:gap-2 [&_h3]:m-0 [&_h3]:flex [&_h3]:items-center [&_h3]:gap-2.5 [&_h3]:text-sm [&_h3]:font-semibold [&_figcaption>span]:whitespace-nowrap [&_figcaption>span]:text-xs [&_figcaption>span]:text-muted-foreground [&_figcaption_b]:text-[15px] [&_figcaption_b]:font-semibold [&_figcaption_b]:text-foreground",
  scale: "grid grid-cols-[var(--axis)_minmax(0,1fr)]",
  axis: "flex flex-col justify-between text-[11px] leading-none text-[var(--mem-muted)]",
  plot: "relative my-1 h-[68px] touch-pan-y border-y border-[var(--mem-line)] before:absolute before:inset-x-0 before:top-1/2 before:border-t before:border-dashed before:border-[var(--mem-line)] before:content-['']",
  guide: "absolute inset-y-0 border-s border-dashed border-[var(--turns-fill)]",
  bar: "absolute bottom-0 w-[7%] max-w-7 -translate-x-1/2 rounded-t bg-[var(--turns-fill)] shadow-[inset_0_2px_var(--mem-brand)] data-[selected=true]:bg-[var(--turns-selected)]",
  line: "pointer-events-none absolute inset-0 h-full w-full overflow-visible [&_path]:fill-none [&_path]:stroke-[var(--mem-brand)] [&_path]:stroke-2 [&_path]:stroke-linejoin-round",
  dot: "absolute size-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-[1.5px] border-[var(--mem-brand)] bg-[var(--mem-sheet)] data-[selected=true]:size-[9px] data-[selected=true]:bg-[var(--mem-brand)]",
  dates:
    "mt-1 grid grid-cols-[repeat(var(--days),minmax(0,1fr))] ps-[var(--axis)] [&_button]:min-h-8 [&_button]:min-w-0 [&_button]:cursor-pointer [&_button]:rounded-[5px] [&_button]:border-0 [&_button]:bg-transparent [&_button]:p-0 [&_button]:font-[inherit] [&_button]:text-xs [&_button]:text-[var(--mem-muted)] [&_button:focus-visible]:outline-2 [&_button:focus-visible]:outline-[var(--mem-accent)] [&_button:focus-visible]:outline-offset-2 [&_button[aria-pressed=true]_span]:inline-block [&_button[aria-pressed=true]_span]:rounded-md [&_button[aria-pressed=true]_span]:bg-[var(--mem-wash)] [&_button[aria-pressed=true]_span]:px-[clamp(2px,0.7cqi,9px)] [&_button[aria-pressed=true]_span]:py-[3px] [&_button[aria-pressed=true]_span]:font-semibold [&_button[aria-pressed=true]_span]:text-[var(--mem-accent)] @max-[481px]/memory:[&_button]:text-[11px] pointer-coarse:[&_button]:min-h-11",
  readout:
    "mt-2.5 mb-0 flex flex-wrap items-center gap-x-3 gap-y-[5px] border-t border-[var(--mem-line)] pt-2.5 text-xs text-[var(--mem-muted)] [&_b]:text-[var(--mem-ink)] [&_time]:text-[var(--mem-ink)] [&_small]:ms-auto",
};
