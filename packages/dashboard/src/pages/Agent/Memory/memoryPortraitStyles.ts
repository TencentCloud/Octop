const action =
  "cursor-pointer border-0 bg-transparent [font:inherit] text-[var(--mem-ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--portrait-accent)] pointer-coarse:min-h-11";

export const memoryPortraitStyles = {
  portrait:
    "[--portrait-accent:var(--fn-text-brand)] [--portrait-trace:color-mix(in_srgb,#3b6788_82%,var(--mem-accent))] mx-[var(--digest-pad)] border-b border-[var(--mem-line)] py-[18px]",
  composition:
    "grid grid-cols-[clamp(165px,24%,270px)_minmax(0,1fr)] items-center gap-[clamp(18px,3vw,42px)] max-[600px]:grid-cols-[minmax(0,1fr)] max-[600px]:gap-3",
  print:
    "group/print grid place-items-center self-stretch overflow-hidden rounded-xl bg-[radial-gradient(ellipse_at_64%_30%,var(--mem-sheet),color-mix(in_srgb,var(--mem-canvas)_90%,#9cacb6))] text-[var(--mem-ink)] [&_svg]:block [&_svg]:h-[clamp(170px,17vw,232px)] [&_svg]:w-full max-[600px]:[&_svg]:h-[156px] motion-safe:[&_.relief]:origin-[50%_58%] motion-safe:[&_.relief]:transition-transform motion-safe:[&_.relief]:duration-180 motion-safe:[&_svg:hover_.relief]:[transform:perspective(430px)_rotateY(var(--portrait-yaw,0deg))_rotateX(var(--portrait-pitch,0deg))_translateY(-2px)] motion-safe:data-[presented=true]:[&_.layers_path]:animate-[640ms_cubic-bezier(0.2,0.75,0.22,1)_var(--layer-delay)_backwards_both;0%{opacity:0;transform:translateY(6px)}100%{opacity:1;transform:translateY(0)}] motion-safe:data-[presented=true]:[&_.activeThread_.trace]:animate-[640ms_ease-out_both;0%{stroke-dashoffset:1}100%{stroke-dashoffset:0}] motion-safe:data-[presented=true]:[&_.ripple]:animate-[820ms_ease-out_both;0%{opacity:0;transform:scale(0.55)}35%{opacity:0.9}72%{opacity:0.27;transform:scale(1.6)}100%{opacity:0.55;transform:scale(1)}]",
  trace:
    "fill-none stroke-current [stroke-linecap:round] [stroke-width:1] motion-safe:group-data-[presented=true]/print:[stroke-dasharray:1]",
  thread: "text-[#566b7a] [&_.trace]:opacity-[0.33]",
  point: "fill-current stroke-[#eff3f4] [stroke-width:1.2]",
  activeThread:
    "activeThread text-[var(--portrait-trace)] [&_.trace]:[stroke-width:1.85]",
  ripple:
    "fill-none stroke-current opacity-55 [stroke-width:1] [transform-box:fill-box] [transform-origin:center]",
  relief: "relief",
  layers: "layers",
  content:
    "min-w-0 [&_h3]:m-0 [&_h3]:mb-2 [&_h3]:text-sm [&_h3]:font-semibold [&_h4]:mt-3 [&_h4]:mb-[3px] [&_h4]:text-sm [&_h4]:font-semibold [&_p]:m-0 [&_p]:text-[13px] [&_p]:text-[var(--mem-muted)]",
  entry: `${action} group flex w-full items-baseline gap-[9px] border-b border-[var(--mem-line)] px-1 py-1.5 text-start text-sm leading-[1.55] [overflow-wrap:anywhere] hover:bg-[var(--fn-bg-hover)] aria-pressed:font-semibold aria-pressed:text-[var(--portrait-accent)] aria-pressed:[&_.mark]:bg-current`,
  mark: "mark mt-[0.56em] size-[7px] flex-none self-start rounded-full border border-current",
  evidence:
    "mt-[15px] flex items-center justify-between gap-4 border-t border-[var(--mem-line)] px-0 pt-3 max-[600px]:flex-col max-[600px]:items-start max-[600px]:gap-1.5",
  detail:
    "min-w-0 [&_.caption]:text-xs [&_.caption]:text-[var(--mem-muted)] [&_time]:text-xs [&_time]:text-[var(--mem-muted)] [&_blockquote]:my-1 [&_blockquote]:border-s-2 [&_blockquote]:border-[var(--portrait-accent)] [&_blockquote]:ps-2.5 [&_blockquote]:text-sm [&_blockquote]:leading-[1.55] [&_blockquote]:whitespace-pre-line [&_blockquote]:text-[var(--mem-ink)] [&_blockquote]:[overflow-wrap:anywhere] [&_p]:my-1 [&_p]:text-sm [&_p]:leading-[1.55] [&_p]:whitespace-pre-line [&_p]:text-[var(--mem-muted)] [&_p]:[overflow-wrap:anywhere]",
  caption: "caption",
  link: `${action} inline-flex flex-none items-center gap-1 px-0 py-1 text-[13px] hover:underline`,
};
