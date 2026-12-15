import {
  forwardRef,
  type ButtonHTMLAttributes,
  type CSSProperties,
  type HTMLAttributes,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from "react";
import { Tooltip } from "antd";
import { CheckCircle, Copy } from "lucide-react";
import { useTranslation } from "react-i18next";
import cx from "classnames";
import { message } from "@/utils/antdMessage";
import { copyText } from "@/utils/copyText";
import styles from "./octopCard.module.less";

export { styles as octopCardStyles };

type DivProps = HTMLAttributes<HTMLDivElement>;

export type OctopCardStateTone =
  | "neutral"
  | "success"
  | "danger"
  | "info"
  | "warning";

const STATE_TONE_CLASS: Record<OctopCardStateTone, string | undefined> = {
  neutral: undefined,
  success: styles.stateSuccess,
  danger: styles.stateDanger,
  info: styles.stateInfo,
  warning: styles.stateWarning,
};

export function OctopCard({
  className,
  clickable,
  onClick,
  onKeyDown,
  role,
  tabIndex,
  ...rest
}: DivProps & { clickable?: boolean }) {
  const interactive = Boolean(clickable && onClick);
  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    onKeyDown?.(event);
    if (
      event.defaultPrevented ||
      !interactive ||
      !onClick ||
      event.target !== event.currentTarget
    ) {
      return;
    }
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onClick(event as unknown as MouseEvent<HTMLDivElement>);
    }
  };

  return (
    <div
      className={cx(styles.root, clickable && styles.clickable, className)}
      role={role ?? (interactive ? "button" : undefined)}
      tabIndex={tabIndex ?? (interactive ? 0 : undefined)}
      onClick={onClick}
      onKeyDown={onKeyDown || interactive ? handleKeyDown : undefined}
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
      className={cx(
        styles.header,
        centered && styles.headerCentered,
        className,
      )}
      {...rest}
    />
  );
}

export function OctopCardGrid({ className, ...rest }: DivProps) {
  return <div className={cx(styles.grid, className)} {...rest} />;
}

/** Status pill beside the name (Experts「运行中」). */
export function OctopCardState({
  className,
  style,
  tone = "neutral",
  ...rest
}: HTMLAttributes<HTMLSpanElement> & { tone?: OctopCardStateTone }) {
  return (
    <span
      className={cx(styles.state, STATE_TONE_CLASS[tone], className)}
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
  return <div className={cx(styles.icon, className)} style={style} {...rest} />;
}

export function OctopCardTitleBlock({ className, ...rest }: DivProps) {
  return <div className={cx(styles.titleBlock, className)} {...rest} />;
}

export function OctopCardNameRow({ className, ...rest }: DivProps) {
  return <div className={cx(styles.nameRow, className)} {...rest} />;
}

export function OctopCardName({ className, ...rest }: DivProps) {
  return <div className={cx(styles.name, className)} {...rest} />;
}

/** Compact pill for labels like「内置」/ skill-count. */
export function OctopCardFlag({
  className,
  ...rest
}: HTMLAttributes<HTMLSpanElement>) {
  return <span className={cx(styles.flag, className)} {...rest} />;
}

export function OctopCardDesc({
  className,
  compact,
  as: Tag = "div",
  ...rest
}: DivProps & { as?: "div" | "p"; compact?: boolean }) {
  return (
    <Tag
      className={cx(styles.desc, compact && styles.descCompact, className)}
      {...rest}
    />
  );
}

export function OctopCardFooter({ className, ...rest }: DivProps) {
  return <div className={cx(styles.footer, className)} {...rest} />;
}

export function OctopCardFooterStart({ className, ...rest }: DivProps) {
  return <div className={cx(styles.footerStart, className)} {...rest} />;
}

export function OctopCardFooterRight({ className, ...rest }: DivProps) {
  return <div className={cx(styles.footerRight, className)} {...rest} />;
}

export function OctopCardChips({ className, ...rest }: DivProps) {
  return <div className={cx(styles.chips, className)} {...rest} />;
}

export function OctopCardHeaderActions({ className, ...rest }: DivProps) {
  return <div className={cx(styles.headerActions, className)} {...rest} />;
}

export function OctopCardHint({ className, ...rest }: DivProps) {
  return <div className={cx(styles.hint, className)} {...rest} />;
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
    <div className={cx(styles.enabledLabel, className)}>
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
    <button type="button" className={cx(styles.chip, className)} {...rest} />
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
      className={cx(
        styles.outlineBtn,
        danger && styles.outlineBtnDanger,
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
      className={cx(styles.iconBtn, danger && styles.iconBtnDanger, className)}
      {...rest}
    />
  );
}

export function OctopCardMoreBtn({
  className,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" className={cx(styles.moreBtn, className)} {...rest} />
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
      <div className={cx(styles.idRow, className)}>
        <span className={styles.idLabel}>{resolvedLabel}</span>
        <span className={styles.idValue}>{shown}</span>
      </div>
    );
  }

  return (
    <div className={cx(styles.idRow, className)}>
      <Tooltip title={resolvedCopyTitle}>
        <button
          type="button"
          className={styles.idButton}
          onClick={(event) => void copy(event)}
        >
          <span className={styles.idLabel}>{resolvedLabel}</span>
          <span className={styles.idValue}>{shown}</span>
          <Copy size={11} className={styles.idIcon} />
        </button>
      </Tooltip>
    </div>
  );
}
