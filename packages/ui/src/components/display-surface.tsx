/* eslint-disable @typescript-eslint/no-explicit-any */
import { type CSSProperties, type ReactNode } from "react";

import { cn } from "../lib/utils";

/* ------------------------------- Descriptions ------------------------------ */

export interface DescriptionsItem {
  key?: string | number;
  label?: ReactNode;
  children?: ReactNode;
  span?: number;
  labelStyle?: CSSProperties;
  contentStyle?: CSSProperties;
}

export function Descriptions({
  items,
  column = 3,
  bordered,
  size = "default",
  layout = "horizontal",
  colon = true,
  title,
  extra,
  labelStyle,
  contentStyle,
  children,
  className,
  style,
}: {
  items?: DescriptionsItem[];
  column?: number | Record<string, number>;
  bordered?: boolean;
  size?: "default" | "middle" | "small";
  layout?: "horizontal" | "vertical";
  colon?: boolean;
  title?: ReactNode;
  extra?: ReactNode;
  labelStyle?: CSSProperties;
  contentStyle?: CSSProperties;
  children?: ReactNode;
  className?: string;
  style?: CSSProperties;
}) {
  const cols = typeof column === "number" ? column : 3;
  const cells = items ?? [];
  const pad = size === "small" ? "px-2 py-1.5" : "px-3 py-2";
  return (
    <div className={cn("w-full", className)} style={style}>
      {title || extra ? (
        <div className="mb-2 flex items-center justify-between gap-3">
          <div className="text-sm font-semibold text-foreground">{title}</div>
          {extra}
        </div>
      ) : null}
      <div
        className={cn(
          "grid gap-x-6 gap-y-2",
          bordered && "gap-0 overflow-hidden rounded-lg border border-border",
        )}
        style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
      >
        {cells.map((item, index) => (
          <div
            key={item.key ?? index}
            className={cn(
              "min-w-0",
              layout === "vertical"
                ? "flex flex-col gap-1"
                : "flex items-baseline gap-2",
              bordered && "border-b border-r border-border p-0 last:border-b-0",
            )}
            style={{ gridColumn: item.span ? `span ${item.span}` : undefined }}
          >
            <div
              className={cn(
                "shrink-0 text-xs text-muted-foreground",
                bordered && pad,
                bordered && "bg-muted/50",
              )}
              style={{ ...labelStyle, ...item.labelStyle }}
            >
              {/* Label and colon are separate nodes: a single text run turns
                  the label into "label:" and no element matches the raw text. */}
              <span className="min-w-0 truncate">{item.label}</span>
              {colon ? <span aria-hidden="true">:</span> : null}
            </div>
            <div
              className={cn("min-w-0 text-sm text-foreground", bordered && pad)}
              style={{ ...contentStyle, ...item.contentStyle }}
            >
              {item.children}
            </div>
          </div>
        ))}
        {children}
      </div>
    </div>
  );
}

Descriptions.Item = function DescriptionsItemCell({
  label,
  children,
  span = 1,
  labelStyle,
  contentStyle,
}: DescriptionsItem) {
  return (
    <div
      className="flex min-w-0 items-baseline gap-2"
      style={{ gridColumn: span ? `span ${span}` : undefined }}
    >
      <div
        className="shrink-0 text-xs text-muted-foreground"
        style={labelStyle}
      >
        {label}
      </div>
      <div className="min-w-0 text-sm text-foreground" style={contentStyle}>
        {children}
      </div>
    </div>
  );
};

/* ----------------------------------- List ---------------------------------- */
