import {
  forwardRef,
  type ButtonHTMLAttributes,
  type CSSProperties,
  type HTMLAttributes,
  type MouseEvent,
  type ReactNode,
} from "react";
import { cn, Tooltip } from "@octop/ui";
import { CheckCircle, Copy } from "lucide-react";
import { useTranslation } from "react-i18next";
import { message } from "@/utils/message";
import { copyText } from "@/utils/copyText";

export const octopCardStyles = {
  iconFill: "block size-full rounded-[inherit] object-cover",
  name: "min-w-0 truncate text-sm leading-6 font-medium text-foreground",
} as const;

type DivProps = HTMLAttributes<HTMLDivElement>;

export function OctopCard({
  className,
  clickable,
  onClick,
  onKeyDown,
  role,
  tabIndex,
  ...rest
}: DivProps & { clickable?: boolean }) {
  return (
    <div
      data-slot="octop-card"
      role={role ?? (clickable ? "button" : undefined)}
      tabIndex={tabIndex ?? (clickable ? 0 : undefined)}
      onClick={onClick}
      onKeyDown={(e) => {
        onKeyDown?.(e);
        if (
          clickable &&
          !e.defaultPrevented &&
          e.target === e.currentTarget &&
          (e.key === "Enter" || e.key === " ")
        ) {
          e.preventDefault();
          onClick?.(e as unknown as MouseEvent<HTMLDivElement>);
        }
      }}
      className={cn(
        "octop-rise flex min-h-[140px] min-w-0 flex-col overflow-hidden rounded-[14px] border border-border bg-card text-card-foreground shadow-(--shadow-surface) transition-[border-color,background-color,box-shadow,transform] duration-200 ease-(--octop-ease) hover:border-(--border-strong) hover:shadow-[0_6px_18px_-8px_rgba(0,0,0,0.09)]",
        clickable && "group/card cursor-pointer active:scale-[0.99]",
        className,
      )}
      {...rest}
    />
  );
}

export function OctopCardHeader({
  className,
  centered,
  ...rest
}: DivProps & { centered?: boolean }) {
  return (
    <div
      className={cn(
        "flex min-w-0 gap-3 px-4.5 pt-4 max-md:gap-2.5 max-md:px-3.5 max-md:pt-3.5",
        centered ? "items-center" : "items-start",
        className,
      )}
      {...rest}
    />
  );
}

export function OctopCardGrid({ className, ...rest }: DivProps) {
  return (
    <div
      className={cn(
        "grid w-full min-w-0 grid-cols-[repeat(auto-fill,minmax(320px,1fr))] gap-4 pt-1 pb-9 max-md:grid-cols-[minmax(0,1fr)] max-md:gap-3",
        className,
      )}
      {...rest}
    />
  );
}

/** Status pill beside the name (Experts「运行中」). */
export type OctopCardStateTone =
  | "neutral"
  | "success"
  | "warning"
  | "danger"
  | "info";

const STATE_TONE_CLASSES: Record<OctopCardStateTone, string> = {
  neutral: "bg-secondary text-secondary-foreground",
  success: "bg-success/15 text-success",
  warning: "bg-warning/15 text-warning-foreground",
  danger: "bg-destructive/15 text-destructive",
  info: "bg-info/15 text-info",
};

export function OctopCardState({
  className,
  style,
  tone = "neutral",
  ...rest
}: HTMLAttributes<HTMLSpanElement> & { tone?: OctopCardStateTone }) {
  return (
    <span
      className={cn(
        "inline-flex h-5 shrink-0 items-center gap-1 rounded-md px-2 py-0.5 text-xs leading-4 font-medium tracking-[-0.01em] whitespace-nowrap",
        STATE_TONE_CLASSES[tone],
        className,
      )}
      style={style}
      {...rest}
    />
  );
}

export function OctopCardIcon({
  className,
  style,
  ...rest
}: DivProps & { style?: CSSProperties }) {
  const normalizedStyle = style ? { ...style } : undefined;
  if (normalizedStyle?.background === "transparent") {
    delete normalizedStyle.background;
  }
  if (normalizedStyle?.backgroundColor === "transparent") {
    delete normalizedStyle.backgroundColor;
  }
  return (
    <div
      className={cn(
        "relative flex size-11 shrink-0 items-center justify-center overflow-hidden rounded-[10px] bg-muted/70 after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:border after:border-black/[0.08] after:content-[''] dark:bg-white/[0.10] dark:after:border-white/[0.16] has-[[data-avatar-frame]]:!bg-transparent has-[[data-avatar-frame]]:after:hidden",
        className,
      )}
      style={normalizedStyle}
      {...rest}
    />
  );
}

export function OctopCardTitleBlock({ className, ...rest }: DivProps) {
  return (
    <div
      className={cn("min-w-0 flex-1 overflow-hidden", className)}
      {...rest}
    />
  );
}

export function OctopCardNameRow({ className, ...rest }: DivProps) {
  return (
    <div
      className={cn("flex min-w-0 items-center gap-2", className)}
      {...rest}
    />
  );
}

export function OctopCardName({ className, ...rest }: DivProps) {
  return <div className={cn(octopCardStyles.name, className)} {...rest} />;
}

/** Compact pill for labels like「内置」/ skill-count. */
export function OctopCardFlag({
  className,
  ...rest
}: HTMLAttributes<HTMLSpanElement>) {
  return (
    <span
      className={cn(
        "inline-flex h-5 shrink-0 items-center rounded-md border border-border bg-secondary px-2 text-xs leading-5 font-medium whitespace-nowrap text-secondary-foreground",
        className,
      )}
      {...rest}
    />
  );
}

export function OctopCardDesc({
  className,
  compact,
  as: Tag = "div",
  ...rest
}: DivProps & { as?: "div" | "p"; compact?: boolean }) {
  return (
    <Tag
      className={cn(
        "line-clamp-2 overflow-hidden text-[13px] leading-5.5 wrap-break-word text-muted-foreground",
        compact
          ? "mx-4.5 mt-1.5 mb-2.5 h-auto min-h-0 max-md:mx-3.5"
          : "mx-4.5 mt-2 mb-2.5 min-h-11 max-md:mx-3.5",
        className,
      )}
      {...rest}
    />
  );
}

export function OctopCardFooter({ className, ...rest }: DivProps) {
  return (
    <div
      className={cn(
        "mt-auto flex h-auto min-h-[46px] min-w-0 items-center justify-between gap-2 border-t border-border bg-card px-4.5 py-2 max-md:min-h-11 max-md:flex-wrap max-md:gap-2 max-md:px-3.5",
        className,
      )}
      {...rest}
    />
  );
}

export function OctopCardFooterStart({ className, ...rest }: DivProps) {
  return (
    <div
      className={cn(
        "flex min-w-0 items-center gap-2 overflow-hidden",
        className,
      )}
      {...rest}
    />
  );
}

export function OctopCardFooterRight({ className, ...rest }: DivProps) {
  return (
    <div
      className={cn(
        "ml-auto flex min-w-0 shrink-0 items-center gap-2 max-md:ml-0 max-md:flex-1 max-md:flex-wrap max-md:justify-end max-md:gap-1.5",
        className,
      )}
      {...rest}
    />
  );
}

export function OctopCardChips({ className, ...rest }: DivProps) {
  return (
    <div
      className={cn(
        "flex min-w-0 items-center gap-1 overflow-hidden",
        className,
      )}
      {...rest}
    />
  );
}

export function OctopCardHeaderActions({ className, ...rest }: DivProps) {
  return (
    <div
      className={cn("flex shrink-0 items-center gap-2", className)}
      {...rest}
    />
  );
}

export function OctopCardHint({ className, ...rest }: DivProps) {
  return (
    <div
      className={cn(
        "min-w-0 truncate text-[12.5px] leading-5 text-muted-foreground transition-colors duration-150 group-hover/card:text-foreground/80",
        className,
      )}
      {...rest}
    />
  );
}

/** Green check + label, same as Experts market「已安装」. */
export function OctopCardEnabled({
  children,
  className,
}: {
  children?: ReactNode;
  className?: string;
}) {
  const { t } = useTranslation();
  return (
    <div
      className={cn(
        "inline-flex shrink-0 items-center gap-1 text-xs leading-5 font-medium whitespace-nowrap text-success",
        className,
      )}
    >
      <CheckCircle size={12} />
      {children ?? t("common.enabled")}
    </div>
  );
}

export function OctopCardChip({
  className,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      className={cn(
        "inline-flex h-[26px] shrink-0 cursor-pointer items-center gap-1 rounded-md border border-transparent bg-secondary px-2 text-xs leading-none font-medium whitespace-nowrap text-muted-foreground transition-[background-color,color,box-shadow] duration-150 outline-none hover:enabled:bg-[var(--color-background-secondary-hover)] hover:enabled:text-foreground focus-visible:border-(--border-strong) focus-visible:ring-2 focus-visible:ring-black/8 dark:focus-visible:ring-white/12 disabled:cursor-not-allowed disabled:opacity-50 [&_svg]:shrink-0",
        className,
      )}
      {...rest}
    />
  );
}

export const OctopCardOutlineBtn = forwardRef<
  HTMLButtonElement,
  ButtonHTMLAttributes<HTMLButtonElement> & { danger?: boolean }
>(function OctopCardOutlineBtn(
  { className, danger, type = "button", ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      className={cn(
        "inline-flex h-[30px] shrink-0 cursor-pointer items-center justify-center gap-[5px] rounded-md border border-input bg-card px-3 text-[13px] leading-none font-medium whitespace-nowrap transition-[background-color,color,border-color,box-shadow] duration-150 outline-none focus-visible:border-(--border-strong) focus-visible:ring-2 focus-visible:ring-black/8 dark:focus-visible:ring-white/12 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-input/30 dark:hover:enabled:bg-input/50 max-md:px-2.5 max-md:text-[12.5px]",
        danger
          ? "text-muted-foreground hover:enabled:border-destructive/35 hover:enabled:bg-destructive/10 hover:enabled:text-destructive hover:enabled:shadow-none dark:hover:enabled:bg-destructive/15"
          : "text-foreground hover:enabled:border-[var(--border-strong)] hover:enabled:bg-muted hover:enabled:text-foreground hover:enabled:shadow-xs",
        className,
      )}
      {...rest}
    />
  );
});

export function OctopCardIconBtn({
  className,
  danger,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { danger?: boolean }) {
  return (
    <button
      type="button"
      className={cn(
        "inline-flex size-[30px] cursor-pointer items-center justify-center rounded-md border border-input bg-card p-0 text-muted-foreground transition-[background-color,color,border-color,box-shadow] duration-150 outline-none hover:enabled:border-[var(--border-strong)] hover:enabled:bg-muted hover:enabled:text-foreground hover:enabled:shadow-xs focus-visible:border-(--border-strong) focus-visible:ring-2 focus-visible:ring-black/8 dark:focus-visible:ring-white/12 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-input/30 dark:hover:enabled:bg-input/50",
        danger &&
          "hover:enabled:border-destructive/35 hover:enabled:bg-destructive/10 hover:enabled:text-destructive hover:enabled:shadow-none dark:hover:enabled:bg-destructive/15",
        className,
      )}
      {...rest}
    />
  );
}

export function OctopCardMoreBtn({
  className,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      className={cn(
        "inline-flex size-7 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent text-muted-foreground transition-colors duration-150 outline-none hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-black/8 dark:focus-visible:ring-white/12",
        className,
      )}
      {...rest}
    />
  );
}

interface OctopCardIdProps {
  value: string;
  /** Visible text when it should be shorter than the copied value. */
  display?: string;
  label?: string;
  copyTitle?: string;
  className?: string;
  /** When false, render as static text (no copy). Default true. */
  copyable?: boolean;
}

/** Expert-style ID row under the card title. */
export function OctopCardId({
  value,
  display,
  label,
  copyTitle,
  className,
  copyable = true,
}: OctopCardIdProps) {
  const { t } = useTranslation();
  const shown = display ?? value;
  const resolvedLabel = label ?? t("skills.idLabel", { defaultValue: "ID" });
  const resolvedCopyTitle =
    copyTitle ?? t("skills.copyId", { defaultValue: "Click to copy ID" });

  const copy = async (event?: MouseEvent) => {
    event?.stopPropagation();
    const ok = await copyText(value);
    if (ok) message.success(t("common.copied"));
    else message.error(t("common.copyFailed"));
  };

  if (!copyable) {
    return (
      <div className={cn("mt-1 flex min-w-0 items-center gap-1", className)}>
        <span className="shrink-0 text-[11px] font-medium tracking-[0.03em] uppercase opacity-80">
          {resolvedLabel}
        </span>
        <span className="min-w-0 truncate font-mono text-xs text-foreground/80">
          {shown}
        </span>
      </div>
    );
  }

  return (
    <div className={cn("mt-1 flex min-w-0 items-center gap-1", className)}>
      <Tooltip title={resolvedCopyTitle}>
        <button
          type="button"
          className="group flex min-w-0 flex-[0_1_auto] cursor-pointer items-center gap-1 overflow-hidden rounded-sm border-0 bg-transparent p-0 text-left text-muted-foreground transition-colors duration-150 outline-none hover:text-foreground/80 focus-visible:ring-2 focus-visible:ring-black/8 dark:focus-visible:ring-white/12"
          onClick={(event) => void copy(event)}
        >
          <span className="shrink-0 text-[11px] font-medium tracking-[0.03em] uppercase opacity-80">
            {resolvedLabel}
          </span>
          <span className="min-w-0 truncate font-mono text-xs text-foreground/80 transition-colors duration-150 group-hover:text-foreground">
            {shown}
          </span>
          <Copy size={11} className="shrink-0 opacity-50" />
        </button>
      </Tooltip>
    </div>
  );
}
