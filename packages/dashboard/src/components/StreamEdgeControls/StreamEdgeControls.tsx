import { Maximize2, SlidersHorizontal } from "lucide-react";
import { Tooltip } from "@/ui";
import { cn } from "@octop/ui";

const ICON_BTN_CLASS =
  "flex size-7 cursor-pointer items-center justify-center rounded-md border-0 bg-[rgba(15,18,22,0.42)] text-white/88 transition-[background-color,color] duration-150 hover:bg-[rgba(15,18,22,0.72)] hover:text-white focus-visible:bg-[rgba(15,18,22,0.72)] focus-visible:text-white";

interface StreamEdgeControlsProps {
  visible?: boolean;
  isMobile: boolean;
  fullscreenLabel: string;
  controlsLabel: string;
  streamingLabel?: string;
  onFullscreen: () => void;
  onOpenControls: () => void;
}

/**
 * Minimal top HUD: hidden until the pointer enters the top edge.
 * No pill chrome — just quiet icons and a status word.
 */
export default function StreamEdgeControls({
  visible = true,
  isMobile,
  fullscreenLabel,
  controlsLabel,
  streamingLabel,
  onFullscreen,
  onOpenControls,
}: StreamEdgeControlsProps) {
  if (!visible) return null;

  return (
    <div
      className={cn(
        "group absolute top-0 left-1/2 z-[5] flex w-[min(320px,calc(100%-24px))] -translate-x-1/2 justify-center",
        isMobile
          ? "pointer-events-none h-11"
          : "pointer-events-auto h-3 focus-within:h-11 hover:h-11",
      )}
    >
      <div
        className={cn(
          "mt-1.5 grid w-[min(320px,calc(100%-24px))] grid-cols-[1fr_auto_1fr] items-center transition-[opacity,transform] duration-[160ms] ease-in-out",
          isMobile
            ? "pointer-events-auto translate-y-0 opacity-100"
            : "-translate-y-2 opacity-0 group-focus-within:translate-y-0 group-focus-within:opacity-100 group-hover:translate-y-0 group-hover:opacity-100",
        )}
      >
        <div className="flex items-center">
          {!isMobile && (
            <Tooltip title={fullscreenLabel} placement="bottom">
              <button
                type="button"
                className={ICON_BTN_CLASS}
                aria-label={fullscreenLabel}
                onClick={onFullscreen}
              >
                <Maximize2 size={15} strokeWidth={1.75} />
              </button>
            </Tooltip>
          )}
        </div>

        <div className="flex justify-center">
          {streamingLabel ? (
            <span className="inline-flex items-center gap-1.5 px-0.5 text-[11px] font-medium tracking-[0.04em] whitespace-nowrap text-white/78 [text-shadow:0_1px_2px_rgba(0,0,0,0.45)] select-none">
              <span className="size-1.5 rounded-full bg-[#3ecf8e] shadow-[0_0_0_0_rgba(62,207,142,0.55)] animate-[octop-pulse-dot_1.8s_ease-out_infinite]" />
              {streamingLabel}
            </span>
          ) : null}
        </div>

        <div className="flex items-center justify-end">
          <Tooltip title={controlsLabel} placement="bottom">
            <button
              type="button"
              className={ICON_BTN_CLASS}
              aria-label={controlsLabel}
              onClick={onOpenControls}
            >
              <SlidersHorizontal size={15} strokeWidth={1.75} />
            </button>
          </Tooltip>
        </div>
      </div>
    </div>
  );
}
