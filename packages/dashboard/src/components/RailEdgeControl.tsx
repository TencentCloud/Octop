import { cn } from "@octop/ui";
import type { PointerEvent } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useTranslation } from "react-i18next";

interface RailEdgeControlProps {
  /** Whether the panel this edge belongs to is currently expanded. */
  expanded: boolean;
  onToggle: () => void;
  /**
   * ``end`` — edge sits on the right of an expanded panel (collapse btn to the left).
   * ``start`` — edge sits where a collapsed panel was (expand btn to the right).
   */
  side?: "end" | "start";
  /** Optional aria / tooltip label override. */
  label?: string;
  /** Tooltip when it carries more than the name (e.g. its accelerator). */
  hint?: string;
  /** Keyboard accelerator, published to AT only. */
  shortcut?: string;
  className?: string;
  /**
   * When false, keep the hover hit-target / button but do not paint a divider
   * (used when this edge shares a line with a neighboring rail).
   */
  showLine?: boolean;
  /**
   * ``center`` straddles the divider (folder-tree toggle).
   * ``before`` / ``after`` sit on either side when two rails share one line.
   */
  placement?: "center" | "before" | "after";
  /**
   * Drag the seam to resize the panel. With the toggle hidden, the whole
   * line is the hit target. The line itself stays 1px.
   */
  onResizeStart?: (event: PointerEvent<HTMLDivElement>) => void;
  resizeLabel?: string;
  /** Keep the divider line without the hover toggle (nav fold lives elsewhere). */
  showToggle?: boolean;
  /** Replaces the full-height inset on the hairline. */
  lineClassName?: string;
}

/**
 * Collapse/expand control anchored to a vertical rail line.
 * Matches the knowledge-base folder tree edge button.
 */
export default function RailEdgeControl({
  expanded,
  onToggle,
  side = "end",
  label,
  hint,
  shortcut,
  className,
  showLine = true,
  placement = "center",
  onResizeStart,
  resizeLabel,
  showToggle = true,
  lineClassName,
}: RailEdgeControlProps) {
  const { t } = useTranslation();
  const ariaLabel =
    label ??
    (expanded
      ? t("layout.collapsePanel", "收起面板")
      : t("layout.expandPanel", "展开面板"));

  return (
    <div
      data-slot="rail-edge"
      data-side={side}
      className={cn(
        // 16px hit target, shifted 8px past the seam, so the left and right
        // hot zones are the same width in both the collapsed and expanded rail.
        "group pointer-events-auto absolute inset-y-0 z-30 flex w-4 items-center justify-center",
        side === "start" ? "-left-2" : "-right-2",
        className,
      )}
    >
      {showLine ? (
        <div
          data-slot="rail-edge-line"
          className={cn(
            "pointer-events-none absolute left-1/2 -translate-x-1/2",
            lineClassName ?? "inset-y-0",
            onResizeStart
              ? "octop-resize-bar w-0.5 opacity-0 transition-opacity duration-150 group-hover:opacity-100"
              : "w-px bg-transparent opacity-100 transition-[background,opacity] duration-[180ms] group-hover:bg-[var(--rail-edge-line-hover,linear-gradient(to_bottom,transparent,var(--border-strong)_22%,var(--border-strong)_78%,transparent))] group-hover:opacity-[var(--rail-edge-line-hover-opacity,1)]",
          )}
          aria-hidden
        />
      ) : null}
      {onResizeStart ? (
        <div
          data-slot="rail-edge-resize-grip"
          className="absolute inset-x-0 inset-y-0 z-[1] cursor-col-resize touch-none select-none"
          onPointerDown={onResizeStart}
          role="separator"
          aria-orientation="vertical"
          aria-label={resizeLabel ?? t("chat.resizeSidebar", "调整侧栏宽度")}
        />
      ) : null}
      {showToggle ? (
        <button
          type="button"
          className={cn(
            "pointer-events-none absolute top-1/2 left-1/2 z-[2] inline-flex h-[44px] w-[18px] cursor-pointer items-center justify-center rounded-[8px] border border-border bg-background p-0 text-muted-foreground opacity-0 shadow-[0_1px_4px_color-mix(in_srgb,var(--foreground)_8%,transparent)] transition-[opacity,color,border-color,background-color,box-shadow] duration-150",
            "hover:border-[var(--border-strong)] hover:bg-muted hover:text-foreground hover:shadow-[0_2px_8px_color-mix(in_srgb,var(--foreground)_12%,transparent)]",
            "focus-visible:pointer-events-auto focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-[1px]",
            "group-hover:pointer-events-auto group-hover:opacity-100",
            placement === "before"
              ? "-translate-x-[calc(100%+3px)] -translate-y-1/2"
              : placement === "after"
              ? "translate-x-[3px] -translate-y-1/2"
              : "-translate-x-1/2 -translate-y-1/2",
          )}
          onClick={onToggle}
          aria-label={ariaLabel}
          aria-expanded={expanded}
          aria-keyshortcuts={shortcut}
          title={hint ?? ariaLabel}
        >
          {expanded ? (
            <ChevronLeft size={14} strokeWidth={1.6} aria-hidden />
          ) : (
            <ChevronRight size={14} strokeWidth={1.6} aria-hidden />
          )}
        </button>
      ) : null}
    </div>
  );
}
