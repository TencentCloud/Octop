import type { ReactNode } from "react";
import { Button, Tooltip } from "@/ui";

import { CircleHelp } from "lucide-react";

/**
 * Field-group label row for list sections inside the expert drawers:
 * primary text on the left (matches the antd field-label rule), quiet
 * 12px action link on the right (tertiary, brand on hover). Replaces the
 * previous pattern of reusing the runner-field label style, whose large
 * brand-colored link fought the form-label hierarchy.
 */
export default function ExpertFieldLabel({
  label,
  action,
  tooltip,
  onAction,
}: {
  /** Label text, e.g. "Subagents (1)". */
  label: ReactNode;
  /** Right-side action text, e.g. "Manage subagents". */
  action?: string;
  tooltip?: string;
  onAction?: () => void;
}) {
  return (
    <span className="flex w-full min-w-0 items-baseline gap-2">
      <span className="inline-flex min-w-0 items-center gap-1">
        {label}
        {tooltip && (
          <Tooltip title={tooltip} trigger={["hover", "focus"]}>
            <button
              type="button"
              className="inline-grid size-[18px] shrink-0 cursor-help place-items-center border-0 bg-transparent p-0 text-muted-foreground"
              aria-label={tooltip}
            >
              <CircleHelp className="size-3.5" />
            </button>
          </Tooltip>
        )}
      </span>
      {action && onAction ? (
        <Button
          type="link"
          size="small"
          className="ml-auto h-auto shrink-0 p-0 text-[length:var(--ed-fs-aux,12px)] leading-[inherit] font-normal text-muted-foreground transition-colors duration-150 hover:text-primary"
          onClick={onAction}
        >
          {action}
        </Button>
      ) : null}
    </span>
  );
}
