/* eslint-disable @typescript-eslint/no-explicit-any */
import {
  createContext,
  useContext,
  useEffect,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { Check, Copy, Inbox } from "lucide-react";

import { cn } from "../lib/utils";
import { uiText } from "../lib/locale";
import {
  Avatar as UiAvatar,
  AvatarFallback as UiAvatarFallback,
  AvatarImage as UiAvatarImage,
  Badge as UiBadge,
  Card as UiCard,
  CardContent as UiCardContent,
  CardFooter as UiCardFooter,
  CardHeader as UiCardHeader,
  CardTitle as UiCardTitle,
  Empty as UiEmpty,
  EmptyDescription as UiEmptyDescription,
  EmptyHeader as UiEmptyHeader,
  EmptyMedia as UiEmptyMedia,
  Separator as UiSeparator,
} from "@octop/ui";
import { Modal } from "./modal";
import { XIcon } from "./icons";

/* --------------------------------- Typography ------------------------------- */

function titleClass(level: number) {
  switch (level) {
    case 1:
      return "text-3xl font-semibold tracking-tight leading-9";
    case 2:
      return "text-2xl font-semibold tracking-tight leading-8";
    case 3:
      return "text-xl font-semibold tracking-tight leading-7";
    case 4:
      return "text-base font-semibold tracking-tight leading-6";
    default:
      return "text-sm font-semibold leading-5";
  }
}

export interface TypographyProps {
  children?: ReactNode;
  className?: string;
  style?: CSSProperties;
  id?: string;
  [key: string]: any;
}

function TypographyTitle({
  level = 1,
  children,
  className,
  style,
  ...rest
}: TypographyProps & { level?: 1 | 2 | 3 | 4 | 5 }) {
  const Tag = `h${level}` as const;
  return (
    <Tag
      className={cn("m-0 text-foreground", titleClass(level), className)}
      style={style}
      {...rest}
    >
      {children}
    </Tag>
  );
}

const textTypeClass: Record<string, string> = {
  secondary: "text-muted-foreground",
  success: "text-success",
  warning: "text-warning",
  danger: "text-destructive",
  disabled: "text-muted-foreground/60",
};

export interface TextProps extends TypographyProps {
  type?: "secondary" | "success" | "warning" | "danger" | "disabled";
  strong?: boolean;
  italic?: boolean;
  underline?: boolean;
  delete?: boolean;
  code?: boolean;
  mark?: boolean;
  keyboard?: boolean;
  disabled?: boolean;
  copyable?: boolean | { text?: string; tooltips?: [ReactNode, ReactNode] };
  ellipsis?:
    | boolean
    | { rows?: number; tooltip?: ReactNode; expandable?: boolean };
  title?: string;
}

function TypographyText({
  type,
  strong,
  italic,
  underline,
  delete: del,
  code,
  mark,
  keyboard,
  disabled,
  copyable,
  ellipsis,
  children,
  className,
  style,
  ...rest
}: TextProps) {
  const [copied, setCopied] = useState(false);
  const text =
    typeof copyable === "object" && copyable?.text
      ? copyable.text
      : String(children ?? "");

  const content = del ? (
    <del>{children}</del>
  ) : underline ? (
    <u>{children}</u>
  ) : code ? (
    <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs">
      {children}
    </code>
  ) : keyboard ? (
    <kbd className="rounded border border-border bg-muted px-1 py-0.5 font-mono text-xs">
      {children}
    </kbd>
  ) : mark ? (
    <mark className="rounded bg-warning/20 px-0.5 text-foreground">
      {children}
    </mark>
  ) : (
    children
  );

  return (
    <span
      className={cn(
        "text-sm text-foreground",
        type && textTypeClass[type],
        strong && "font-semibold text-foreground",
        italic && "italic",
        disabled && "cursor-not-allowed text-muted-foreground/60",
        ellipsis === true && "block max-w-full truncate",
        typeof ellipsis === "object" &&
          ellipsis?.rows &&
          "line-clamp-[var(--rows)]",
        className,
      )}
      style={
        {
          ...style,
          ...(typeof ellipsis === "object" && ellipsis?.rows
            ? ({ "--rows": ellipsis.rows } as CSSProperties)
            : undefined),
        } as CSSProperties
      }
      {...rest}
    >
      {content}
      {copyable ? (
        <button
          type="button"
          aria-label="Copy"
          onClick={() => {
            void navigator.clipboard?.writeText(text);
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1500);
          }}
          className="ml-1 inline-flex align-[-2px] text-muted-foreground transition-colors hover:text-foreground"
        >
          {copied ? (
            <Check className="size-3.5 text-success" />
          ) : (
            <Copy className="size-3.5" />
          )}
        </button>
      ) : null}
    </span>
  );
}

function TypographyParagraph({
  children,
  className,
  style,
  ...rest
}: TextProps) {
  return (
    <p
      className={cn("m-0 text-sm leading-6 text-foreground", className)}
      style={style}
      {...rest}
    >
      {children}
    </p>
  );
}

function TypographyLink({
  children,
  href,
  className,
  style,
  onClick,
  ...rest
}: TypographyProps & { href?: string; onClick?: () => void }) {
  return (
    <a
      href={href}
      onClick={onClick}
      className={cn(
        "inline-flex cursor-pointer items-center gap-1 text-sm text-primary",
        className,
      )}
      style={style}
      {...rest}
    >
      {children}
    </a>
  );
}

export const Typography = {
  Title: TypographyTitle,
  Text: TypographyText,
  Paragraph: TypographyParagraph,
  Link: TypographyLink,
};

/* ----------------------------------- Tag ----------------------------------- */

const tagPresets: Record<string, string> = {
  default: "border-transparent bg-secondary text-secondary-foreground",
  success:
    "border-transparent bg-success/8 text-success-foreground dark:bg-success/16",
  processing:
    "border-transparent bg-info/8 text-info-foreground dark:bg-info/16",
  error:
    "border-transparent bg-destructive/8 text-destructive-foreground dark:bg-destructive/16",
  warning:
    "border-transparent bg-warning/8 text-warning-foreground dark:bg-warning/16",
  magenta:
    "border-pink-500/20 bg-pink-500/10 text-pink-700 dark:border-pink-500/30 dark:bg-pink-500/15 dark:text-pink-300",
  red: "border-transparent bg-destructive/8 text-destructive-foreground dark:bg-destructive/16",
  volcano:
    "border-orange-500/20 bg-orange-500/10 text-orange-700 dark:border-orange-500/30 dark:bg-orange-500/15 dark:text-orange-300",
  orange:
    "border-orange-500/20 bg-orange-500/10 text-orange-700 dark:border-orange-500/30 dark:bg-orange-500/15 dark:text-orange-300",
  gold: "border-amber-500/20 bg-amber-500/10 text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300",
  lime: "border-lime-500/20 bg-lime-500/10 text-lime-700 dark:border-lime-500/30 dark:bg-lime-500/15 dark:text-lime-300",
  green:
    "border-emerald-500/20 bg-emerald-500/10 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300",
  cyan: "border-cyan-500/20 bg-cyan-500/10 text-cyan-700 dark:border-cyan-500/30 dark:bg-cyan-500/15 dark:text-cyan-300",
  blue: "border-blue-500/20 bg-blue-500/10 text-blue-700 dark:border-blue-500/30 dark:bg-blue-500/15 dark:text-blue-300",
  geekblue:
    "border-indigo-500/20 bg-indigo-500/10 text-indigo-700 dark:border-indigo-500/30 dark:bg-indigo-500/15 dark:text-indigo-300",
  purple:
    "border-purple-500/20 bg-purple-500/10 text-purple-700 dark:border-purple-500/30 dark:bg-purple-500/15 dark:text-purple-300",
};

export interface TagProps {
  children?: ReactNode;
  color?: string;
  bordered?: boolean;
  closable?: boolean;
  onClose?: (event?: React.MouseEvent) => void;
  onClick?: (event: React.MouseEvent<HTMLElement>) => void;
  onMouseDown?: (event: React.MouseEvent<HTMLElement>) => void;
  onMouseEnter?: (event: React.MouseEvent<HTMLElement>) => void;
  onMouseLeave?: (event: React.MouseEvent<HTMLElement>) => void;
  closeIcon?: ReactNode;
  icon?: ReactNode;
  style?: CSSProperties;
  className?: string;
  visible?: boolean;
  [key: string]: any;
}

export function Tag({
  children,
  color,
  bordered = true,
  closable,
  onClose,
  icon,
  style,
  className,
  visible = true,
  ...rest
}: TagProps) {
  if (!visible) return null;
  const preset = color ? tagPresets[color] : undefined;
  const custom = color && !preset;
  return (
    <UiBadge
      variant="secondary"
      style={{
        ...(custom
          ? {
              borderColor: `${color}33`,
              background: `${color}14`,
              color,
            }
          : undefined),
        ...style,
      }}
      className={cn(
        "max-w-full leading-4",
        preset ?? "border-transparent bg-secondary text-secondary-foreground",
        !bordered && "border-transparent",
        className,
      )}
      {...rest}
    >
      {icon ? (
        <span className="flex shrink-0 items-center [&_svg]:size-3">
          {icon}
        </span>
      ) : null}
      <span className="truncate">{children}</span>
      {closable ? (
        <button
          type="button"
          aria-label="remove"
          onClick={(event) => {
            event.stopPropagation();
            onClose?.(event);
          }}
          className="flex size-3.5 shrink-0 items-center justify-center rounded-full text-current/60 hover:bg-black/10"
        >
          <XIcon className="size-2.5" />
        </button>
      ) : null}
    </UiBadge>
  );
}

/* ---------------------------------- Space ---------------------------------- */

export interface SpaceProps {
  children?: ReactNode;
  onClick?: (event: React.MouseEvent<HTMLElement>) => void;
  onMouseEnter?: (event: React.MouseEvent<HTMLElement>) => void;
  onMouseLeave?: (event: React.MouseEvent<HTMLElement>) => void;
  direction?: "horizontal" | "vertical";
  size?: number | "small" | "middle" | "large" | [number, number];
  wrap?: boolean;
  align?: "start" | "end" | "center" | "baseline";
  justify?: "start" | "end" | "center" | "space-between" | "space-around";
  split?: ReactNode;
  style?: CSSProperties;
  className?: string;
  [key: string]: any;
}

const spaceSizes: Record<string, number> = { small: 8, middle: 12, large: 20 };

export function Space({
  children,
  direction = "horizontal",
  size = "small",
  wrap,
  align,
  justify,
  split,
  style,
  className,
  ...rest
}: SpaceProps) {
  const gap =
    typeof size === "number"
      ? size
      : Array.isArray(size)
      ? size[0]
      : spaceSizes[size] ?? 8;
  const items = Array.isArray(children) ? children.flat(Infinity) : [children];
  const visible = items.filter(
    (child) => child !== null && child !== undefined && child !== false,
  );
  return (
    <div
      className={cn(
        "inline-flex max-w-full",
        direction === "vertical" ? "flex-col" : "flex-row",
        wrap && "flex-wrap",
        align === "center" && "items-center",
        align === "start" && "items-start",
        align === "end" && "items-end",
        align === "baseline" && "items-baseline",
        justify === "center" && "justify-center",
        justify === "end" && "justify-end",
        justify === "space-between" && "justify-between",
        justify === "space-around" && "justify-around",
        className,
      )}
      style={{
        gap: direction === "vertical" && Array.isArray(size) ? size[1] : gap,
        ...style,
      }}
      {...rest}
    >
      {visible.map((child, index) => (
        <span
          key={index}
          className={cn(
            "min-w-0",
            direction === "vertical" && !align && !split
              ? "block w-full"
              : "inline-flex items-center",
          )}
        >
          {child}
          {split && index < visible.length - 1 ? (
            <span className="mx-2 text-muted-foreground/60">{split}</span>
          ) : null}
        </span>
      ))}
    </div>
  );
}

Space.Compact = function SpaceCompact({
  children,
  block,
  className,
  style,
  direction = "horizontal",
}: {
  children?: ReactNode;
  block?: boolean;
  className?: string;
  style?: CSSProperties;
  direction?: "horizontal" | "vertical";
  [key: string]: any;
}) {
  return (
    <div
      className={cn(
        "inline-flex",
        direction === "vertical" ? "flex-col" : "flex-row",
        block && "flex w-full",
        "[&>*]:rounded-none [&>*_button]:rounded-none [&>*_input]:rounded-none [&>*:first-child]:rounded-l-md [&>*:first-child_button]:rounded-l-md [&>*:first-child_input]:rounded-l-md [&>*:last-child]:rounded-r-md [&>*:last-child_button]:rounded-r-md [&>*:last-child_input]:rounded-r-md [&>*:not(:first-child)]:-ml-px",
        className,
      )}
      style={style}
    >
      {children}
    </div>
  );
};

/* --------------------------------- Divider --------------------------------- */

export function Divider({
  type = "horizontal",
  orientation = "center",
  children,
  dashed,
  plain,
  style,
  className,
  ...rest
}: {
  type?: "horizontal" | "vertical";
  orientation?: "left" | "right" | "center";
  children?: ReactNode;
  dashed?: boolean;
  plain?: boolean;
  style?: CSSProperties;
  className?: string;
  [key: string]: any;
}) {
  if (type === "vertical") {
    return (
      <UiSeparator
        orientation="vertical"
        className={cn(
          "mx-1 inline-block h-[1em] self-center align-middle",
          className,
        )}
        style={style}
        {...rest}
      />
    );
  }
  if (!children) {
    return (
      <UiSeparator
        orientation="horizontal"
        className={cn(
          "my-3",
          dashed && "border-t border-dashed border-border bg-transparent",
          className,
        )}
        style={style}
        {...rest}
      />
    );
  }
  return (
    <div
      className={cn(
        "my-3 flex w-full items-center gap-3 text-xs text-muted-foreground",
        className,
      )}
      style={style}
      {...rest}
    >
      {orientation !== "left" ? (
        <span
          className={cn(
            "h-px flex-1 bg-border",
            dashed && "border-t border-dashed bg-transparent",
          )}
        />
      ) : null}
      <span className={cn(plain ? "font-normal" : "font-medium")}>
        {children}
      </span>
      {orientation !== "right" ? (
        <span
          className={cn(
            "h-px flex-1 bg-border",
            dashed && "border-t border-dashed bg-transparent",
          )}
        />
      ) : null}
    </div>
  );
}

/* ---------------------------------- Card ----------------------------------- */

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

interface ListProps<T = any> {
  dataSource?: T[];
  children?: ReactNode;
  renderItem?: (item: T, index: number) => ReactNode;
  itemLayout?: "horizontal" | "vertical";
  grid?: {
    gutter?: number;
    column?: number;
    xs?: number;
    sm?: number;
    md?: number;
    lg?: number;
    xl?: number;
  };
  split?: boolean;
  header?: ReactNode;
  footer?: ReactNode;
  bordered?: boolean;
  size?: "default" | "small" | "large";
  loading?: boolean;
  locale?: { emptyText?: ReactNode };
  className?: string;
  style?: CSSProperties;
  pagination?: false | Record<string, unknown>;
}

function ListRoot<T>({
  dataSource = [],
  renderItem,
  itemLayout = "horizontal",
  grid,
  split = true,
  header,
  footer,
  bordered,
  size = "default",
  loading,
  locale,
  className,
  style,
  pagination,
  children,
}: ListProps<T>) {
  const cols = grid?.column ?? 1;
  return (
    <div
      className={cn(
        "w-full",
        bordered && "overflow-hidden rounded-lg border border-border",
        className,
      )}
      style={style}
    >
      {header ? (
        <div className="border-b border-border px-3 py-2">{header}</div>
      ) : null}
      {children ? (
        <div>{children}</div>
      ) : loading ? (
        <div className="px-3 py-6 text-center text-sm text-muted-foreground">
          {uiText("加载中…", "Loading…")}
        </div>
      ) : dataSource.length === 0 ? (
        <div className="px-3 py-8 text-center text-sm text-muted-foreground">
          {locale?.emptyText ?? uiText("暂无数据", "No data")}
        </div>
      ) : (
        <div
          className={cn(grid && cols > 1 && "grid gap-3 p-3")}
          style={
            grid
              ? { gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }
              : undefined
          }
        >
          {dataSource.map((item, index) => (
            <div
              key={index}
              className={cn(
                !grid && "px-3",
                !grid && size === "small" ? "py-2" : !grid ? "py-3" : "",
                !grid &&
                  split &&
                  index < dataSource.length - 1 &&
                  "border-b border-border",
                itemLayout === "vertical" && !grid && "flex flex-col gap-1",
              )}
            >
              {renderItem?.(item, index)}
            </div>
          ))}
        </div>
      )}
      {footer ? (
        <div className="border-t border-border px-3 py-2">{footer}</div>
      ) : null}
      {pagination ? null : null}
    </div>
  );
}

function ListMeta({
  avatar,
  title,
  description,
  className,
  style,
}: {
  avatar?: ReactNode;
  title?: ReactNode;
  description?: ReactNode;
  className?: string;
  style?: CSSProperties;
  [key: string]: any;
}) {
  return (
    <div className={cn("flex items-start gap-3", className)} style={style}>
      {avatar ? <div className="shrink-0">{avatar}</div> : null}
      <div className="min-w-0 flex-1">
        {title ? (
          <div className="truncate text-sm font-medium text-foreground">
            {title}
          </div>
        ) : null}
        {description ? (
          <div className="mt-0.5 text-sm leading-relaxed text-muted-foreground">
            {description}
          </div>
        ) : null}
      </div>
    </div>
  );
}

function ListItem({
  children,
  actions,
  extra,
  className,
  style,
}: {
  children?: ReactNode;
  actions?: ReactNode[];
  extra?: ReactNode;
  className?: string;
  style?: CSSProperties;
  [key: string]: any;
}) {
  return (
    <div
      className={cn(
        "flex items-start justify-between gap-3 border-b border-border px-3 py-3 last:border-b-0",
        className,
      )}
      style={style}
    >
      <div className="min-w-0 flex-1">{children}</div>
      {extra ? <div className="shrink-0">{extra}</div> : null}
      {actions && actions.length > 0 ? (
        <div className="flex shrink-0 items-center gap-2">{actions}</div>
      ) : null}
    </div>
  );
}

const ListItemWithMeta = Object.assign(ListItem, { Meta: ListMeta });

export const List = Object.assign(ListRoot, {
  Item: ListItemWithMeta,
  Meta: ListMeta,
});

/* ---------------------------------- Steps ---------------------------------- */

export interface StepItem {
  title?: ReactNode;
  description?: ReactNode;
  icon?: ReactNode;
  status?: "wait" | "process" | "finish" | "error";
  disabled?: boolean;
}

export function Steps({
  items = [],
  current = 0,
  status = "process",
  direction = "horizontal",
  size = "default",
  onChange,
  className,
  style,
  progressDot,
}: {
  items?: StepItem[];
  current?: number;
  status?: "wait" | "process" | "finish" | "error";
  direction?: "horizontal" | "vertical";
  size?: "default" | "small";
  onChange?: (current: number) => void;
  className?: string;
  style?: CSSProperties;
  progressDot?: boolean;
  [key: string]: any;
}) {
  return (
    <div
      className={cn(
        "flex w-full",
        direction === "vertical" ? "flex-col" : "flex-row items-start",
        className,
      )}
      style={style}
    >
      {items.map((item, index) => {
        const state =
          item.status ??
          (index < current ? "finish" : index === current ? status : "wait");
        const isLast = index === items.length - 1;
        return (
          <div
            key={index}
            className={cn(
              "flex min-w-0 flex-1 gap-2",
              direction === "vertical" ? "flex-row" : "flex-col",
            )}
          >
            <div
              className={cn(
                "flex items-center",
                direction === "vertical" && "flex-col",
              )}
            >
              {onChange ? (
                <button
                  type="button"
                  disabled={item.disabled}
                  onClick={() => !item.disabled && onChange(index)}
                  className={cn(
                    "flex shrink-0 items-center justify-center rounded-full border text-xs transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50",
                    size === "small" ? "size-5" : "size-6",
                    state === "finish" &&
                      "border-primary bg-primary text-primary-foreground",
                    state === "process" &&
                      "border-primary bg-background text-primary",
                    state === "error" &&
                      "border-destructive bg-destructive/10 text-destructive",
                    state === "wait" &&
                      "border-border bg-background text-muted-foreground",
                    !item.disabled && "cursor-pointer",
                  )}
                >
                  {item.icon ??
                    (progressDot ? (
                      <span className="size-1.5 rounded-full bg-current" />
                    ) : (
                      index + 1
                    ))}
                </button>
              ) : (
                <div
                  className={cn(
                    "flex shrink-0 items-center justify-center rounded-full border text-xs transition-colors",
                    size === "small" ? "size-5" : "size-6",
                    state === "finish" &&
                      "border-primary bg-primary text-primary-foreground",
                    state === "process" &&
                      "border-primary bg-background text-primary",
                    state === "error" &&
                      "border-destructive bg-destructive/10 text-destructive",
                    state === "wait" &&
                      "border-border bg-background text-muted-foreground",
                  )}
                >
                  {item.icon ??
                    (progressDot ? (
                      <span className="size-1.5 rounded-full bg-current" />
                    ) : (
                      index + 1
                    ))}
                </div>
              )}
              {!isLast ? (
                <span
                  className={cn(
                    "bg-border",
                    direction === "vertical"
                      ? "my-1 h-8 w-px"
                      : "mx-2 h-px flex-1",
                    state === "finish" && "bg-primary/60",
                  )}
                />
              ) : null}
            </div>
            <div
              className={cn(
                "min-w-0",
                direction === "horizontal" && "mt-1.5 pr-4",
              )}
            >
              <div
                className={cn(
                  "text-sm font-medium",
                  state === "wait"
                    ? "text-muted-foreground"
                    : "text-foreground",
                  state === "error" && "text-destructive",
                )}
              >
                {item.title}
              </div>
              {item.description ? (
                <div className="mt-0.5 text-xs leading-4 text-muted-foreground">
                  {item.description}
                </div>
              ) : null}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/* ---------------------------------- Image ---------------------------------- */

export function Image({
  src,
  alt,
  width = 120,
  height,
  preview = true,
  fallback,
  style,
  className,
  wrapperClassName,
  onError,
  ...rest
}: {
  src?: string;
  alt?: string;
  width?: number | string;
  height?: number | string;
  preview?:
    | boolean
    | {
        visible?: boolean;
        onVisibleChange?: (visible: boolean) => void;
        src?: string;
        mask?: ReactNode;
      };
  fallback?: string;
  style?: CSSProperties;
  className?: string;
  wrapperClassName?: string;
  onError?: () => void;
  [key: string]: any;
}) {
  const [failed, setFailed] = useState(false);
  const [visible, setVisible] = useState(false);
  const previewEnabled = preview !== false;
  const current = typeof preview === "object" ? preview : {};
  const open = current.visible ?? visible;
  const setOpen = (next: boolean) => {
    setVisible(next);
    current.onVisibleChange?.(next);
  };
  const imgElement = (
    <img
      src={failed && fallback ? fallback : src}
      alt={alt ?? ""}
      width={width}
      height={height}
      onError={() => {
        setFailed(true);
        onError?.();
      }}
      style={style}
      className={cn(
        "block h-auto max-w-full rounded-md object-cover",
        previewEnabled && "cursor-zoom-in",
        className,
      )}
      {...rest}
    />
  );

  return (
    <span className={cn("inline-block overflow-hidden", wrapperClassName)}>
      {previewEnabled ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label={alt || uiText("预览图片", "Preview image")}
          className="block border-0 bg-transparent p-0 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 rounded-md"
        >
          {imgElement}
        </button>
      ) : (
        imgElement
      )}
      {previewEnabled ? (
        <Modal
          open={open}
          footer={null}
          onCancel={() => setOpen(false)}
          width={760}
          title={alt}
        >
          <img
            src={current.src ?? src}
            alt={alt ?? ""}
            className="mx-auto max-h-[70vh] w-auto rounded-md object-contain"
          />
        </Modal>
      ) : null}
    </span>
  );
}

Image.PreviewGroup = function ImagePreviewGroup({
  children,
  preview,
}: {
  children?: ReactNode;
  preview?: boolean | Record<string, unknown>;
  [key: string]: any;
}) {
  void preview;
  return <>{children}</>;
};

/* --------------------------------- Layout ---------------------------------- */

const SiderContext = createContext<{ width: number }>({ width: 220 });

export function Layout({
  children,
  className,
  style,
  ...rest
}: {
  children?: ReactNode;
  className?: string;
  style?: CSSProperties;
  [key: string]: any;
}) {
  return (
    <div
      className={cn("flex min-h-0 w-full", className)}
      style={style}
      {...rest}
    >
      {children}
    </div>
  );
}

Layout.Header = function LayoutHeader({
  children,
  className,
  style,
  ...rest
}: {
  children?: ReactNode;
  className?: string;
  style?: CSSProperties;
  [key: string]: any;
}) {
  return (
    <header
      className={cn(
        "flex h-14 shrink-0 items-center border-b border-border px-4",
        className,
      )}
      style={style}
      {...rest}
    >
      {children}
    </header>
  );
};

Layout.Content = function LayoutContent({
  children,
  className,
  style,
  ...rest
}: {
  children?: ReactNode;
  className?: string;
  style?: CSSProperties;
  [key: string]: any;
}) {
  return (
    <main
      className={cn("min-h-0 min-w-0 flex-1", className)}
      style={style}
      {...rest}
    >
      {children}
    </main>
  );
};

Layout.Footer = function LayoutFooter({
  children,
  className,
  style,
  ...rest
}: {
  children?: ReactNode;
  className?: string;
  style?: CSSProperties;
  [key: string]: any;
}) {
  return (
    <footer
      className={cn("shrink-0 border-t border-border px-4 py-3", className)}
      style={style}
      {...rest}
    >
      {children}
    </footer>
  );
};

Layout.Sider = function LayoutSider({
  children,
  width = 220,
  collapsedWidth = 0,
  collapsed,
  className,
  style,
  theme,
  ...rest
}: {
  children?: ReactNode;
  width?: number;
  collapsedWidth?: number;
  collapsed?: boolean;
  className?: string;
  style?: CSSProperties;
  theme?: "light" | "dark";
  [key: string]: any;
}) {
  void theme;
  return (
    <SiderContext.Provider value={{ width }}>
      <aside
        className={cn(
          "shrink-0 overflow-hidden border-r border-border transition-[width] duration-200",
          className,
        )}
        style={{ width: collapsed ? collapsedWidth : width, ...style }}
        {...rest}
      >
        {children}
      </aside>
    </SiderContext.Provider>
  );
};

export function useSider() {
  return useContext(SiderContext);
}

/* ------------------------------ Copy helper -------------------------------- */

export function useCopy(text: string) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);
  return {
    copied,
    copy: () => {
      void navigator.clipboard?.writeText(text);
      setCopied(true);
    },
  };
}
