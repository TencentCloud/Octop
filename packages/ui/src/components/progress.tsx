/* eslint-disable @typescript-eslint/no-explicit-any */
import * as React from "react";
import { Progress as ProgressPrimitive } from "@base-ui/react/progress";
import { clamp } from "es-toolkit";

import { cn } from "../lib/utils";

export interface ProgressProps extends Omit<
  ProgressPrimitive.Root.Props,
  "value" | "format" | "style"
> {
  value?: number | null;
  indicatorClassName?: string;
  percent?: number;
  type?: "line" | "circle" | "dashboard";
  status?: "success" | "exception" | "normal" | "active";
  strokeColor?: string;
  trailColor?: string;
  showInfo?: boolean;
  format?: (percent?: number) => React.ReactNode;
  size?: "default" | "small" | number | [number, number];
  strokeWidth?: number;
  steps?: number;
  style?: React.CSSProperties;
}

function ProgressBar({
  className,
  indicatorClassName,
  value,
  ...props
}: ProgressPrimitive.Root.Props & { indicatorClassName?: string }) {
  return (
    <ProgressPrimitive.Root
      data-slot="progress"
      value={value}
      className={cn("relative w-full", className)}
      {...props}
    >
      <ProgressPrimitive.Track className="relative h-1.5 w-full overflow-hidden rounded-full bg-(--tray)">
        <ProgressPrimitive.Indicator
          data-slot="progress-indicator"
          className={cn(
            "h-full rounded-full bg-(--focus-accent) transition-[width] duration-600 ease-(--octop-ease) motion-reduce:transition-none",
            indicatorClassName,
          )}
        />
      </ProgressPrimitive.Track>
    </ProgressPrimitive.Root>
  );
}

function Progress({
  className,
  indicatorClassName,
  value: valueProp,
  percent,
  type,
  status,
  strokeColor,
  trailColor,
  showInfo = true,
  format,
  size,
  strokeWidth,
  steps,
  style,
  ...rest
}: ProgressProps) {
  const isKitMode =
    percent !== undefined ||
    type !== undefined ||
    status !== undefined ||
    strokeColor !== undefined ||
    trailColor !== undefined ||
    format !== undefined ||
    size !== undefined ||
    strokeWidth !== undefined ||
    steps !== undefined;

  if (!isKitMode) {
    return (
      <ProgressBar
        value={valueProp ?? null}
        className={className}
        indicatorClassName={indicatorClassName}
        style={style}
        {...rest}
      />
    );
  }

  const pct = percent ?? 0;
  const value = clamp(pct, 0, 100);
  const fillClass =
    status === "exception"
      ? "bg-destructive"
      : status === "success" || value >= 100
        ? "bg-emerald-500"
        : "bg-primary";
  const strokeToken =
    strokeColor ??
    (status === "exception"
      ? "var(--destructive)"
      : status === "success" || value >= 100
        ? "var(--color-success)"
        : "var(--primary)");
  const label = format ? format(pct) : `${Math.floor(value)}%`;

  if (type === "circle" || type === "dashboard") {
    const dim = typeof size === "number" ? size : size === "small" ? 56 : 96;
    const stroke = strokeWidth ?? 8;
    const radius = (dim - stroke) / 2;
    const circumference = 2 * Math.PI * radius;
    return (
      <span
        className={cn("inline-flex items-center justify-center", className)}
        style={{ width: dim, height: dim, ...style }}
        {...rest}
      >
        <svg width={dim} height={dim} className="-rotate-90">
          <circle
            cx={dim / 2}
            cy={dim / 2}
            r={radius}
            fill="none"
            stroke={trailColor ?? "var(--muted)"}
            strokeWidth={stroke}
          />
          <circle
            cx={dim / 2}
            cy={dim / 2}
            r={radius}
            fill="none"
            stroke={strokeToken}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={circumference * (1 - value / 100)}
            style={{ transition: "stroke-dashoffset 0.3s ease" }}
          />
        </svg>
        {showInfo ? (
          <span className="absolute text-xs tabular-nums text-muted-foreground">
            {label}
          </span>
        ) : null}
      </span>
    );
  }

  if (steps) {
    const filled = Math.round((value / 100) * steps);
    return (
      <div
        className={cn("flex w-full items-center gap-1", className)}
        style={style}
        {...rest}
      >
        {Array.from({ length: steps }).map((_, index) => (
          <span
            key={index}
            className={cn(
              "h-1.5 flex-1 rounded-full",
              index < filled
                ? !strokeColor && fillClass
                : !trailColor && "bg-primary/20",
            )}
            style={
              index < filled
                ? strokeColor
                  ? { background: strokeColor }
                  : undefined
                : trailColor
                  ? { background: trailColor }
                  : undefined
            }
          />
        ))}
        {showInfo ? (
          <span className="ml-2 text-xs tabular-nums text-muted-foreground">
            {label}
          </span>
        ) : null}
      </div>
    );
  }

  if (
    !strokeColor &&
    !trailColor &&
    (size === undefined || size === "default" || size === "small")
  ) {
    return (
      <div
        className={cn("flex w-full items-center gap-2", className)}
        style={style}
        {...rest}
      >
        <ProgressBar
          value={value}
          className={cn("flex-1", size === "small" && "**:[[class*=h-2]]:h-1")}
          indicatorClassName={fillClass}
        />
        {showInfo ? (
          <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
            {label}
          </span>
        ) : null}
      </div>
    );
  }

  const height = size === "small" ? 4 : typeof size === "number" ? size : 8;
  return (
    <div
      className={cn("flex w-full items-center gap-2", className)}
      style={style}
      {...rest}
    >
      <div
        className={cn(
          "relative w-full overflow-hidden rounded-full",
          !trailColor && "bg-primary/20",
        )}
        style={{
          height,
          ...(trailColor ? { background: trailColor } : undefined),
        }}
      >
        <div
          className={cn(
            "h-full rounded-full transition-[width] duration-300",
            !strokeColor && fillClass,
          )}
          style={{
            width: `${value}%`,
            ...(strokeColor ? { background: strokeColor } : undefined),
          }}
        />
      </div>
      {showInfo ? (
        <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
          {label}
        </span>
      ) : null}
    </div>
  );
}

export { Progress };
