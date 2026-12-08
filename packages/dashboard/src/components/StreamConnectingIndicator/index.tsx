import type { ReactNode } from "react";
import { cn } from "@octop/ui";
import { brandMark, useBranding } from "../../context/branding";

const MASCOT_TYPE = `${import.meta.env.BASE_URL}octop-mascot-type.webp`;

interface StreamConnectingIndicatorProps {
  /** Status line under the animation (e.g. 「连接中」). */
  label: ReactNode;
  /** Optional secondary hint. */
  hint?: ReactNode;
  /** Light page chrome vs dark stream surfaces (phone / browser viewport). */
  tone?: "default" | "onDark";
  /** Compact for phone bezel / dock panels. */
  size?: "md" | "sm";
}

/**
 * Shared connecting / waiting-frame indicator for remote browser & desktop.
 * Uses the same Octop mascot loop as chat thinking bubbles.
 */
export default function StreamConnectingIndicator({
  label,
  hint,
  tone = "default",
  size = "md",
}: StreamConnectingIndicatorProps) {
  const customMark = brandMark(useBranding());
  const isOnDark = tone === "onDark";
  const isSm = size === "sm";

  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center text-center select-none",
        isSm ? "gap-2 px-3 py-4 text-xs" : "gap-2.5 px-4 py-6 text-[13px]",
        isOnDark ? "text-white/78" : "text-foreground/80",
      )}
    >
      <img
        className={cn(
          "pointer-events-none object-contain",
          isSm ? "size-32" : "size-[216px]",
        )}
        src={customMark ?? MASCOT_TYPE}
        alt=""
        aria-hidden
        draggable={false}
      />
      <div
        className={cn(
          "leading-[1.4] font-medium",
          isOnDark ? "text-white/88" : "text-foreground/80",
        )}
      >
        {label}
      </div>
      {hint ? (
        <div
          className={cn(
            "leading-[1.45]",
            isSm ? "max-w-[200px] text-[11px]" : "max-w-[320px] text-xs",
            isOnDark ? "text-white/48" : "text-muted-foreground",
          )}
        >
          {hint}
        </div>
      ) : null}
    </div>
  );
}
