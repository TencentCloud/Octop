import {
  forwardRef,
  type ButtonHTMLAttributes,
  type CSSProperties,
  type HTMLAttributes,
  type MouseEvent,
  type ReactNode,
} from "react";
import { cn } from "@octop/ui";
import { Tooltip } from "@/ui";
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
        "octop-rise flex min-h-[196px] min-w-[320px] flex-col overflow-hidden rounded-[14px] border border-border bg-card text-card-foreground shadow-[var(--shadow-surface)] transition-[border-color,background-color,box-shadow,transform] duration-200 ease-[var(--octop-ease)] hover:border-[var(--border-strong)] hover:shadow-[0_6px_18px_-8px_rgba(0,0,0,0.09)] max-md:min-w-0",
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
        "flex min-w-0 gap-3 px-[18px] pt-4 max-md:gap-2.5 max-md:px-3.5 max-md:pt-3.5",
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
        "grid w-full min-w-0 grid-cols-[repeat(auto-fill,minmax(320px,1fr))] gap-3.5 pt-3.5 pb-8 max-md:grid-cols-[minmax(0,1fr)] max-md:gap-3",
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
        "inline-flex h-5 shrink-0 items-center rounded-md px-2 text-xs leading-5 font-medium whitespace-nowrap",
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
  return (
    <div
      className={cn(
        "flex size-11 shrink-0 items-center justify-center overflow-hidden rounded-md bg-transparent",
        className,
      )}
      style={style}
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
        "line-clamp-2 overflow-hidden text-[13px] leading-[22px] break-words text-muted-foreground",
        compact
          ? "mx-[18px] mt-1.5 mb-3 h-auto min-h-0"
          : "mx-[18px] mt-3 h-11",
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
        "mt-auto flex h-11 min-w-0 items-center justify-between gap-1.5 border-t border-border bg-[var(--tray)]/55 px-[18px] max-md:h-auto max-md:min-h-12 max-md:flex-wrap max-md:gap-2 max-md:px-3.5 max-md:py-2",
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
        "min-w-0 truncate text-xs leading-5 text-muted-foreground transition-colors duration-150 group-hover/card:text-foreground",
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
        "inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md border border-border bg-transparent px-1.5 py-0.5 text-xs leading-5 font-medium whitespace-nowrap text-muted-foreground transition-[background-color,color,box-shadow] duration-150 outline-none hover:enabled:bg-accent hover:enabled:text-accent-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 [&_svg]:shrink-0",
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
        "inline-flex h-8 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-md border border-input bg-background px-3 text-xs leading-none font-medium whitespace-nowrap shadow-xs transition-[background-color,color,border-color,box-shadow] duration-150 outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-input/30 dark:hover:enabled:bg-input/50 max-md:h-[30px] max-md:px-2.5",
        danger
          ? "text-muted-foreground hover:enabled:border-destructive/35 hover:enabled:bg-destructive/10 hover:enabled:text-destructive dark:hover:enabled:bg-destructive/15"
          : "text-foreground hover:enabled:bg-accent hover:enabled:text-accent-foreground",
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
        "inline-flex size-8 cursor-pointer items-center justify-center rounded-md border border-input bg-background p-0 text-muted-foreground shadow-xs transition-[background-color,color,box-shadow] duration-150 outline-none hover:enabled:bg-accent hover:enabled:text-accent-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-input/30 dark:hover:enabled:bg-input/50",
        danger &&
          "hover:enabled:border-destructive/35 hover:enabled:bg-destructive/10 hover:enabled:text-destructive dark:hover:enabled:bg-destructive/15",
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
        "inline-flex size-6 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent text-muted-foreground outline-none hover:bg-accent hover:text-accent-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50",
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
        <span className="shrink-0 text-[10px] font-medium tracking-[0.04em] uppercase opacity-75">
          {resolvedLabel}
        </span>
        <span className="min-w-0 truncate font-mono text-[11px] text-foreground/80">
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
          className="group flex min-w-0 flex-[0_1_auto] cursor-pointer items-center gap-1 overflow-hidden rounded-sm border-0 bg-transparent p-0 text-left text-muted-foreground transition-colors duration-150 outline-none hover:text-foreground/80 focus-visible:ring-[3px] focus-visible:ring-ring/50"
          onClick={(event) => void copy(event)}
        >
          <span className="shrink-0 text-[10px] font-medium tracking-[0.04em] uppercase opacity-75">
            {resolvedLabel}
          </span>
          <span className="min-w-0 truncate font-mono text-[11px] text-foreground/80 transition-colors duration-150 group-hover:text-foreground">
            {shown}
          </span>
          <Copy size={11} className="shrink-0 opacity-50" />
        </button>
      </Tooltip>
    </div>
  );
}
