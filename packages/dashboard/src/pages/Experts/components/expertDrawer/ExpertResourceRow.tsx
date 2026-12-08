import type { CSSProperties, ReactNode } from "react";
import { Button, Dropdown, Tooltip } from "@/ui";
import { MoreHorizontal } from "lucide-react";

import { cn } from "@octop/ui";
import { useTextOverflow } from "./useTextOverflow";
import {
  ED_ROW_CLASS,
  ED_ROW_DESCRIPTION_CLASS,
  ED_ROW_LABEL_CLASS,
  ED_ROW_MAIN_CLASS,
  ED_ROW_META_CLASS,
  ED_ROW_PATH_CLASS,
} from "./expertDrawerStyles";

type RowMenuItem = {
  key: string;
  label: string;
  danger?: boolean;
  onClick?: () => void;
};

/**
 * One row of a resource list (config file / skill / subagent) in the
 * expert drawers: icon + label + secondary line + inline actions.
 *
 * Show up to two actions directly, including the row's own action
 * (e.g. Edit). For three or more, show the first action and More.
 */
export default function ExpertResourceRow({
  icon,
  iconStyle,
  label,
  secondary,
  secondaryIsPath = true,
  hint,
  onOpen,
  menuItems,
  menuLabel,
}: {
  /** Icon node (emoji, meta.icon or img). */
  icon: ReactNode;
  /** Inline color/background for the icon tile. */
  iconStyle?: CSSProperties;
  /** Primary label. */
  label: string;
  /** Secondary line: path (monospace) or description. */
  secondary?: string;
  /** Render secondary with the monospace path style. */
  secondaryIsPath?: boolean;
  /** Inline action hint shown at the right (e.g. "Edit"). */
  hint?: string;
  /** Click on the row body. */
  onOpen?: () => void;
  /** Additional row actions, in display order. */
  menuItems?: RowMenuItem[];
  /** aria-label for the overflow button. */
  menuLabel?: string;
}) {
  const secondaryClass = secondaryIsPath
    ? ED_ROW_PATH_CLASS
    : ED_ROW_DESCRIPTION_CLASS;
  const { ref: secondaryRef, tooltip } = useTextOverflow<HTMLDivElement>(
    secondary,
    secondaryClass,
  );

  const actions = menuItems ?? [];
  // Unified rule (per review): at most ONE visible action per row — the
  // inline hint (Edit) when present, else the first action. Everything
  // beyond that collapses into the overflow "more" menu.
  const hintCount = hint ? 1 : 0;
  const inlineActions = hint ? [] : actions.slice(0, 1);
  const overflowActions = actions.slice(Math.max(0, 1 - hintCount));
  const hasTrailing = inlineActions.length > 0 || overflowActions.length > 0;

  return (
    <div className={ED_ROW_CLASS}>
      <Tooltip title={tooltip} trigger={["hover", "focus"]}>
        <button
          type="button"
          className={cn(ED_ROW_MAIN_CLASS, hasTrailing && "pe-2")}
          onClick={onOpen}
          disabled={!onOpen}
          style={onOpen ? undefined : { cursor: "default" }}
        >
          <div
            className="flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-sm text-[16px] leading-none"
            style={iconStyle}
          >
            {icon}
          </div>
          <div className={ED_ROW_META_CLASS}>
            <div className={ED_ROW_LABEL_CLASS}>{label}</div>
            {secondary ? (
              <div ref={secondaryRef} className={secondaryClass}>
                {secondary}
              </div>
            ) : null}
          </div>
          {hint ? (
            <span className="shrink-0 whitespace-nowrap text-[length:var(--ed-fs-aux,12px)] text-primary">
              {hint}
            </span>
          ) : null}
        </button>
      </Tooltip>
      {inlineActions.length > 0 ? (
        <div
          className={
            inlineActions.length === 1
              ? "inline-flex w-[var(--ed-row-action-width)] shrink-0 items-stretch justify-center self-center"
              : "inline-flex shrink-0 items-stretch self-center"
          }
        >
          {inlineActions.map((item) => (
            <Button
              key={item.key}
              type="link"
              size="small"
              danger={item.danger}
              className="inline-flex h-auto items-center px-[3px] py-0 text-[length:var(--ed-fs-aux,12px)]"
              onClick={(e) => {
                e.stopPropagation();
                item.onClick?.();
              }}
            >
              {item.label}
            </Button>
          ))}
        </div>
      ) : null}
      {overflowActions.length > 0 ? (
        <Dropdown menu={{ items: overflowActions }} trigger={["click"]}>
          <button
            type="button"
            className="inline-flex w-[var(--ed-row-action-width)] shrink-0 cursor-pointer items-center justify-center border-0 border-l border-border bg-transparent text-muted-foreground hover:bg-muted hover:text-muted-foreground"
            aria-label={menuLabel}
            onClick={(e) => e.stopPropagation()}
          >
            <MoreHorizontal size={16} />
          </button>
        </Dropdown>
      ) : null}
    </div>
  );
}
