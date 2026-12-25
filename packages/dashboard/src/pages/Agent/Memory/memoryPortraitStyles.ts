const action =
  "cursor-pointer border-0 bg-transparent font-[inherit] text-[var(--mem-ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--portrait-accent)] pointer-coarse:min-h-11";

export const memoryPortraitStyles = {
  portrait:
    "[--portrait-accent:var(--fn-text-brand)] [--portrait-trace:color-mix(in_srgb,#3b6788_82%,var(--mem-accent))] mx-[var(--digest-pad)] pt-3 pb-4",
  composition:
    "grid grid-cols-[clamp(150px,21%,216px)_minmax(0,1fr)] items-stretch gap-5 max-[600px]:grid-cols-[minmax(0,1fr)] max-[600px]:gap-3.5",
  print:
    "group/print grid place-items-center self-stretch overflow-hidden rounded-[12px] border border-border/70 bg-[radial-gradient(ellipse_at_64%_30%,var(--mem-sheet),color-mix(in_srgb,var(--mem-canvas)_90%,#9cacb6))] text-[var(--mem-ink)] [&_svg]:block [&_svg]:h-[clamp(152px,15vw,196px)] [&_svg]:w-full max-[600px]:[&_svg]:h-[144px] motion-safe:[&_.relief]:origin-[50%_58%] motion-safe:[&_.relief]:transition-transform motion-safe:[&_.relief]:duration-180 motion-safe:[&_svg:hover_.relief]:[transform:perspective(430px)_rotateY(var(--portrait-yaw,0deg))_rotateX(var(--portrait-pitch,0deg))_translateY(-2px)]",
  trace: "fill-none stroke-current [stroke-linecap:round] [stroke-width:1]",
  thread: "text-[#566b7a] [&_.trace]:opacity-[0.33]",
  point: "fill-current stroke-[#eff3f4] [stroke-width:1.2]",
  activeThread:
    "activeThread text-[var(--portrait-trace)] [&_.trace]:[stroke-width:1.85]",
  ripple:
    "fill-none stroke-current opacity-55 [stroke-width:1] [transform-box:fill-box] [transform-origin:center]",
  relief: "relief",
  layers: "layers",
  content:
    "flex min-w-0 flex-col justify-center [&_h3]:m-0 [&_h3]:mb-2.5 [&_h3]:text-[13px] [&_h3]:leading-[1.4] [&_h3]:font-semibold [&_h3]:text-foreground [&_h4]:mt-3 [&_h4]:mb-1.5 [&_h4]:text-xs [&_h4]:leading-[1.4] [&_h4]:font-medium [&_h4]:text-muted-foreground [&_h4:first-of-type]:mt-0 [&_p]:m-0 [&_p]:text-[13px] [&_p]:leading-[1.55] [&_p]:text-muted-foreground",
  entry: `${action} group mb-1 flex w-full items-start gap-2.5 rounded-[9px] border border-transparent px-2.5 py-1.5 text-start text-[13px] leading-[1.55] text-foreground/90 [overflow-wrap:anywhere] transition-[background-color,border-color,color] duration-150 last:mb-0 hover:bg-muted/65 hover:text-foreground aria-pressed:border-border/80 aria-pressed:bg-muted/70 aria-pressed:text-foreground aria-pressed:[&_.mark]:border-primary aria-pressed:[&_.mark]:bg-primary`,
  mark: "mark mt-[7px] size-[6px] flex-none rounded-full border border-muted-foreground/60 transition-colors",
  evidence:
    "mt-3.5 rounded-[10px] border border-border/75 bg-muted/40 px-3.5 py-2.5",
  evidenceHeader: "flex flex-wrap items-center justify-between gap-2",
  evidenceMeta:
    "flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground [&_time]:tabular-nums [&_time]:text-muted-foreground/85",
  detail:
    "min-w-0 [&_blockquote]:m-0 [&_blockquote]:mt-1.5 [&_blockquote]:border-s-2 [&_blockquote]:border-primary/45 [&_blockquote]:ps-2.5 [&_blockquote]:text-[13px] [&_blockquote]:leading-[1.6] [&_blockquote]:whitespace-pre-line [&_blockquote]:text-foreground/90 [&_blockquote]:[overflow-wrap:anywhere] [&_p]:m-0 [&_p]:mt-1.5 [&_p]:text-[13px] [&_p]:leading-[1.6] [&_p]:whitespace-pre-line [&_p]:text-muted-foreground [&_p]:[overflow-wrap:anywhere]",
  caption: "caption font-medium text-muted-foreground",
  link: `${action} -mr-1.5 inline-flex flex-none items-center gap-1 rounded-md px-2 py-0.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground`,
};
