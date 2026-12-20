import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "../lib/utils";

const badgeVariants = cva(
  "inline-flex w-fit shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-[11.5px] font-medium tabular-nums transition-[color,background-color,box-shadow] duration-150",
  {
    variants: {
      variant: {
        default: "border-transparent bg-primary text-primary-foreground",
        secondary: "border-transparent bg-(--chip) text-secondary-foreground",
        outline: "border-border bg-card text-foreground",
        subtle: "border-transparent bg-(--chip) text-muted-foreground",
        info: "border-transparent bg-(--info-surface) text-info-foreground",
        success:
          "border-transparent bg-(--success-surface) text-success-foreground",
        warning:
          "border-transparent bg-(--warning-surface) text-warning-foreground",
        error:
          "border-transparent bg-(--destructive-surface) text-destructive-foreground",
        destructive: "border-transparent bg-destructive text-white",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

const statusDotClass: Record<string, string> = {
  success: "bg-emerald-500",
  processing: "bg-sky-500",
  error: "bg-destructive",
  warning: "bg-amber-500",
  default: "bg-muted-foreground",
};

export interface BadgeProps
  extends
    Omit<React.HTMLAttributes<HTMLSpanElement>, "color">,
    VariantProps<typeof badgeVariants> {
  count?: React.ReactNode;
  dot?: boolean;
  status?: "success" | "processing" | "default" | "error" | "warning";
  text?: React.ReactNode;
  color?: string;
  offset?: [number, number];
  size?: "default" | "small";
  overflowCount?: number;
  showZero?: boolean;
  styles?: { indicator?: React.CSSProperties };
}

function Badge({
  className,
  variant,
  count,
  dot,
  status,
  text,
  color,
  offset,
  size,
  overflowCount = 99,
  showZero,
  title,
  style,
  styles,
  children,
  ...props
}: BadgeProps) {
  if (status) {
    return (
      <span
        className={cn(
          "inline-flex items-center gap-1.5 text-sm text-muted-foreground",
          className,
        )}
        style={style}
        title={title}
        {...props}
      >
        <span
          className={cn(
            "inline-block size-1.5 rounded-full",
            !color && statusDotClass[status],
          )}
          style={color ? { background: color } : undefined}
        />
        {text}
        {children}
      </span>
    );
  }

  const isIndicatorMode =
    count !== undefined ||
    dot !== undefined ||
    text !== undefined ||
    showZero !== undefined ||
    offset !== undefined ||
    color !== undefined ||
    styles !== undefined;

  if (isIndicatorMode) {
    const numeric = typeof count === "number" ? count : undefined;
    const display =
      numeric !== undefined && numeric > overflowCount
        ? `${overflowCount}+`
        : count;
    const hidden =
      !dot &&
      (display === undefined ||
        display === null ||
        display === "" ||
        (numeric === 0 && !showZero));

    return (
      <span
        className={cn("relative inline-flex max-w-full", className)}
        style={style}
        {...props}
      >
        {children}
        {!hidden ? (
          <span
            className={cn(
              "absolute z-10 flex items-center justify-center rounded-full bg-destructive font-medium text-white",
              dot
                ? "size-2"
                : size === "small"
                  ? "h-3.5 min-w-3.5 px-1 text-[10px]"
                  : "h-4 min-w-4 px-1 text-[10px]",
              children ? "-right-1.5 -top-1.5" : "static",
            )}
            style={{
              background: color,
              transform:
                offset && children
                  ? `translate(${offset[0]}px, ${offset[1]}px)`
                  : undefined,
              ...styles?.indicator,
            }}
            title={title}
          >
            {dot ? null : display}
          </span>
        ) : null}
      </span>
    );
  }

  return (
    <span
      data-slot="badge"
      title={title}
      style={style}
      className={cn(badgeVariants({ variant }), className)}
      {...props}
    >
      {children}
    </span>
  );
}

export { Badge, badgeVariants };
