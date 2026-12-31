/* eslint-disable @typescript-eslint/no-explicit-any */
import { useState, type CSSProperties, type ReactNode } from "react";
import { Check, Copy } from "lucide-react";

import { cn } from "../lib/utils";
import { Badge as UiBadge } from "./badge";
import { Separator as UiSeparator } from "./separator";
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

export interface TypographyProps extends React.HTMLAttributes<HTMLElement> {
  children?: ReactNode;
  className?: string;
  style?: CSSProperties;
  id?: string;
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
        typeof ellipsis === "object" && ellipsis?.rows && "line-clamp-(--rows)",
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
  type,
  className,
  style,
  onClick,
  ...rest
}: Omit<React.AnchorHTMLAttributes<HTMLAnchorElement>, "type"> & {
  type?: "secondary" | "danger" | "warning" | "success";
}) {
  return (
    <a
      href={href}
      onClick={onClick}
      className={cn(
        "inline-flex cursor-pointer items-center gap-1 text-sm",
        type === "secondary"
          ? "text-muted-foreground hover:text-foreground"
          : type === "danger"
            ? "text-destructive"
            : type === "warning"
              ? "text-warning-foreground"
              : type === "success"
                ? "text-success-foreground"
                : "text-primary",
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
  title?: string;
  role?: string;
  tabIndex?: number;
  "aria-label"?: string;
  "data-testid"?: string;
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

export interface SpaceProps extends React.HTMLAttributes<HTMLDivElement> {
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
        : (spaceSizes[size] ?? 8);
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
}) {
  return (
    <div
      className={cn(
        "inline-flex",
        direction === "vertical" ? "flex-col" : "flex-row",
        block && "flex w-full",
        "*:rounded-none [&>*_button]:rounded-none [&>*_input]:rounded-none [&>*:first-child]:rounded-l-md [&>*:first-child_button]:rounded-l-md [&>*:first-child_input]:rounded-l-md [&>*:last-child]:rounded-r-md [&>*:last-child_button]:rounded-r-md [&>*:last-child_input]:rounded-r-md [&>*:not(:first-child)]:-ml-px",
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
}: Omit<React.HTMLAttributes<HTMLDivElement>, "children"> & {
  type?: "horizontal" | "vertical";
  orientation?: "left" | "right" | "center";
  children?: ReactNode;
  dashed?: boolean;
  plain?: boolean;
  style?: CSSProperties;
  className?: string;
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
