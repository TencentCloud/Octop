/* eslint-disable @typescript-eslint/no-explicit-any */
import { useState, type CSSProperties, type ReactNode } from "react";
import { Inbox } from "lucide-react";

import { cn } from "../lib/utils";
import { uiText } from "../lib/locale";
import {
  Avatar as UiAvatar,
  AvatarFallback as UiAvatarFallback,
  AvatarImage as UiAvatarImage,
  Card as UiCard,
  CardContent as UiCardContent,
  CardFooter as UiCardFooter,
  CardHeader as UiCardHeader,
  CardTitle as UiCardTitle,
  Empty as UiEmpty,
  EmptyDescription as UiEmptyDescription,
  EmptyHeader as UiEmptyHeader,
  EmptyMedia as UiEmptyMedia,
} from "@octop/ui";

export interface CardProps {
  title?: ReactNode;
  extra?: ReactNode;
  children?: ReactNode;
  size?: "default" | "small";
  bordered?: boolean;
  hoverable?: boolean;
  loading?: boolean;
  cover?: ReactNode;
  actions?: ReactNode[];
  bodyStyle?: CSSProperties;
  headStyle?: CSSProperties;
  style?: CSSProperties;
  className?: string;
  styles?: { body?: CSSProperties; header?: CSSProperties };
  classNames?: { body?: string; header?: string };
  onClick?: (event: React.MouseEvent) => void;
  variant?: string;
  [key: string]: any;
}

export function Card({
  title,
  extra,
  children,
  size = "default",
  bordered = true,
  hoverable,
  loading,
  cover,
  actions,
  bodyStyle,
  headStyle,
  style,
  className,
  styles,
  classNames,
  onClick,
  ...rest
}: CardProps) {
  return (
    <UiCard
      onClick={onClick}
      className={cn(
        "gap-0 overflow-hidden py-0",
        !bordered && "border-transparent",
        hoverable &&
          "cursor-pointer transition-colors hover:border-foreground/20",
        className,
      )}
      style={style}
      {...rest}
    >
      {title || extra ? (
        <UiCardHeader
          className={cn(
            "flex-row items-center justify-between gap-3 border-b border-border",
            size === "small" ? "px-4 py-3" : "px-6 py-4",
            classNames?.header,
          )}
          style={{ ...headStyle, ...styles?.header }}
        >
          <UiCardTitle className="min-w-0 truncate text-sm">
            {title}
          </UiCardTitle>
          {extra ? (
            <div className="flex shrink-0 items-center gap-2">{extra}</div>
          ) : null}
        </UiCardHeader>
      ) : null}
      {cover}
      <UiCardContent
        className={cn(
          "min-w-0 flex-1",
          size === "small" ? "p-4" : "p-6",
          classNames?.body,
        )}
        style={{ ...bodyStyle, ...styles?.body }}
      >
        {loading ? (
          <div className="h-16 animate-pulse rounded-md bg-muted" />
        ) : (
          children
        )}
      </UiCardContent>
      {actions && actions.length > 0 ? (
        <UiCardFooter className="p-0">
          {actions.map((action, index) => (
            <div
              key={index}
              className={cn(
                "flex flex-1 items-center justify-center py-2 text-sm text-muted-foreground",
                index > 0 && "border-l border-border",
              )}
            >
              {action}
            </div>
          ))}
        </UiCardFooter>
      ) : null}
    </UiCard>
  );
}

/* ---------------------------------- Empty ---------------------------------- */

export function Empty({
  image,
  description,
  children,
  style,
  className,
  ...rest
}: {
  image?: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  style?: CSSProperties;
  className?: string;
  styles?: { image?: CSSProperties; description?: CSSProperties };
  [key: string]: any;
}) {
  return (
    <UiEmpty
      className={cn("gap-2 px-4 py-8 md:p-8", className)}
      style={style}
      {...rest}
    >
      <UiEmptyHeader>
        <UiEmptyMedia
          variant="icon"
          data-slot="empty-image"
          className="mb-1 border border-border bg-muted/50 text-muted-foreground"
        >
          {image ?? <Inbox className="size-5 stroke-[1.5]" aria-hidden />}
        </UiEmptyMedia>
        <UiEmptyDescription>
          {description ?? uiText("暂无数据", "No data")}
        </UiEmptyDescription>
      </UiEmptyHeader>
      {children}
    </UiEmpty>
  );
}

Empty.PRESENTED_IMAGE_SIMPLE = (
  <Inbox className="size-5 stroke-[1.5] text-muted-foreground" aria-hidden />
);
Empty.PRESENTED_IMAGE_DEFAULT = null;

/* --------------------------------- Avatar ---------------------------------- */

export function Avatar({
  src,
  srcSet,
  alt,
  icon,
  size = 32,
  shape = "circle",
  children,
  style,
  className,
  onError,
  ...rest
}: {
  src?: ReactNode;
  srcSet?: string;
  alt?: string;
  icon?: ReactNode;
  size?: number | "small" | "default" | "large";
  shape?: "circle" | "square";
  children?: ReactNode;
  style?: CSSProperties;
  className?: string;
  onError?: () => void;
  [key: string]: any;
}) {
  const px =
    typeof size === "number"
      ? size
      : size === "small"
        ? 24
        : size === "large"
          ? 40
          : 32;
  const [failed, setFailed] = useState(false);
  return (
    <UiAvatar
      className={cn(
        "bg-muted text-[clamp(10px,40%,14px)] font-medium text-muted-foreground",
        shape === "circle" ? "rounded-full" : "rounded-md",
        className,
      )}
      style={{ width: px, height: px, ...style }}
      {...rest}
    >
      {src && !failed ? (
        <UiAvatarImage
          src={String(src)}
          srcSet={srcSet}
          alt={alt ?? ""}
          onError={() => {
            setFailed(true);
            onError?.();
          }}
        />
      ) : (
        <UiAvatarFallback
          className={cn(shape === "circle" ? "rounded-full" : "rounded-md")}
        >
          {icon ? (
            <span className="flex items-center justify-center [&_svg]:size-[60%]">
              {icon}
            </span>
          ) : (
            children
          )}
        </UiAvatarFallback>
      )}
    </UiAvatar>
  );
}

Avatar.Group = function AvatarGroup({
  children,
  maxCount,
  size,
  className,
}: {
  children?: ReactNode;
  maxCount?: number;
  size?: number;
  className?: string;
}) {
  const items = (
    Array.isArray(children) ? children.flat(Infinity) : [children]
  ).filter(Boolean);
  const shown = maxCount ? items.slice(0, maxCount) : items;
  const rest = items.length - shown.length;
  return (
    <div className={cn("flex items-center -space-x-2", className)}>
      {shown.map((child, index) => (
        <span key={index} className="ring-2 ring-background rounded-full">
          {child}
        </span>
      ))}
      {rest > 0 ? (
        <Avatar size={size} className="ring-2 ring-background">
          +{rest}
        </Avatar>
      ) : null}
    </div>
  );
};

/* ---------------------------------- Badge ---------------------------------- */

export function Badge({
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
  children,
  style,
  className,
  styles,
  ...rest
}: {
  count?: ReactNode;
  dot?: boolean;
  status?: "success" | "processing" | "default" | "error" | "warning";
  text?: ReactNode;
  color?: string;
  offset?: [number, number];
  size?: "default" | "small";
  overflowCount?: number;
  showZero?: boolean;
  title?: string;
  children?: ReactNode;
  style?: CSSProperties;
  className?: string;
  styles?: { indicator?: CSSProperties };
  [key: string]: any;
}) {
  const statusDotClass: Record<string, string> = {
    success: "bg-emerald-500",
    processing: "bg-sky-500",
    error: "bg-destructive",
    warning: "bg-amber-500",
    default: "bg-muted-foreground",
  };

  if (status) {
    return (
      <span
        className={cn(
          "inline-flex items-center gap-1.5 text-sm text-muted-foreground",
          className,
        )}
        style={style}
        {...rest}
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
      {...rest}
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
