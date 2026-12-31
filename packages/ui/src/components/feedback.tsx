/* eslint-disable @typescript-eslint/no-explicit-any */
import {
  useEffect,
  useState,
  type CSSProperties,
  type HTMLAttributes,
  type ReactNode,
} from "react";

import { cn } from "../lib/utils";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "./empty";
import {
  CircleAlertIcon,
  CircleCheckIcon,
  InfoIcon,
  TriangleAlertIcon,
} from "./icons";
import { Spinner } from "./spinner";

/* ---------------------------------- Spin ----------------------------------- */

export function Spin({
  spinning = true,
  size = "default",
  tip,
  delay,
  indicator,
  children,
  fullscreen,
  className,
  style,
  ...rest
}: HTMLAttributes<HTMLDivElement> & {
  spinning?: boolean;
  size?: "small" | "default" | "large";
  tip?: ReactNode;
  delay?: number;
  indicator?: ReactNode;
  children?: ReactNode;
  fullscreen?: boolean;
  className?: string;
  style?: CSSProperties;
}) {
  const [show, setShow] = useState(spinning && !delay);

  useEffect(() => {
    if (!spinning) {
      setShow(false);
      return;
    }
    if (!delay) {
      setShow(true);
      return;
    }
    const timer = setTimeout(() => setShow(true), delay);
    return () => clearTimeout(timer);
  }, [spinning, delay]);

  const px = size === "small" ? 16 : size === "large" ? 30 : 20;

  if (!children) {
    if (!spinning) return null;
    return (
      <span
        data-slot="spin"
        className={cn(
          "inline-flex items-center justify-center",
          fullscreen && "fixed inset-0 z-1500 bg-background/60",
          className,
        )}
        style={style}
        {...rest}
      >
        <span style={{ width: px, height: px, display: "inline-flex" }}>
          {indicator ?? <Spinner className="size-full text-muted-foreground" />}
        </span>
        {tip ? (
          <span className="ml-2 text-xs text-muted-foreground">{tip}</span>
        ) : null}
      </span>
    );
  }

  return (
    <div
      data-slot="spin"
      className={cn("relative", className)}
      style={style}
      {...rest}
    >
      <div
        className={cn(
          "transition-opacity",
          show && "pointer-events-none opacity-50",
        )}
      >
        {children}
      </div>
      {show ? (
        <div className="absolute inset-0 z-10 flex items-center justify-center">
          <span style={{ width: px, height: px, display: "inline-flex" }}>
            {indicator ?? (
              <Spinner className="size-full text-muted-foreground" />
            )}
          </span>
          {tip ? (
            <span className="ml-2 text-xs text-muted-foreground">{tip}</span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/* ---------------------------------- Result --------------------------------- */

const resultIcons: Record<string, ReactNode> = {
  success: <CircleCheckIcon className="size-10 text-success" />,
  error: <CircleAlertIcon className="size-10 text-destructive" />,
  info: <InfoIcon className="size-10 text-info" />,
  warning: <TriangleAlertIcon className="size-10 text-warning" />,
  "404": (
    <span className="text-[40px] font-semibold text-muted-foreground/60">
      404
    </span>
  ),
  "403": (
    <span className="text-[40px] font-semibold text-muted-foreground/60">
      403
    </span>
  ),
  "500": (
    <span className="text-[40px] font-semibold text-muted-foreground/60">
      500
    </span>
  ),
};

export function Result({
  status = "info",
  title,
  subTitle,
  extra,
  icon,
  children,
  className,
  style,
  ...rest
}: Omit<HTMLAttributes<HTMLDivElement>, "title"> & {
  status?: "success" | "error" | "info" | "warning" | "404" | "403" | "500";
  title?: ReactNode;
  subTitle?: ReactNode;
  extra?: ReactNode;
  icon?: ReactNode;
  children?: ReactNode;
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <Empty className={cn("py-10", className)} style={style} {...rest}>
      <EmptyHeader>
        <EmptyMedia>{icon ?? resultIcons[status]}</EmptyMedia>
        {title ? <EmptyTitle>{title}</EmptyTitle> : null}
        {subTitle ? <EmptyDescription>{subTitle}</EmptyDescription> : null}
      </EmptyHeader>
      {children}
      {extra ? (
        <EmptyContent className="flex-row justify-center gap-2">
          {extra}
        </EmptyContent>
      ) : null}
    </Empty>
  );
}
