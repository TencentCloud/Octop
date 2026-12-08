import { Button } from "@/ui";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  cn,
} from "@octop/ui";
import { Inbox, AlertCircle } from "lucide-react";
import type { ReactNode } from "react";
import { OctopEmptyMascot } from "./OctopEmptyMascot";

interface EmptyStateProps {
  /** Icon element. Overrides the default for the current variant. */
  icon?: ReactNode;
  /** Main title */
  title?: string;
  /** Descriptive subtitle */
  description?: string;
  /** Optional action button text */
  actionLabel?: string;
  /** Optional action button callback */
  onAction?: () => void;
  /**
   * Visual variant:
   * - empty: inbox icon
   * - error: alert icon
   * - mascot: shared Octop empty mascot (prefer for list/detail empty shells)
   */
  variant?: "empty" | "error" | "mascot";
  className?: string;
}

/**
 * Generic empty/error state placeholder for list and table pages.
 * Provides a consistent visual treatment across the app.
 */
export function EmptyState({
  icon,
  title,
  description,
  actionLabel,
  onAction,
  variant = "empty",
  className,
}: EmptyStateProps) {
  const defaultIcon =
    variant === "error" ? (
      <AlertCircle size={20} strokeWidth={1.7} className="text-destructive" />
    ) : variant === "mascot" ? (
      <OctopEmptyMascot />
    ) : (
      <Inbox size={20} strokeWidth={1.7} className="text-muted-foreground" />
    );

  const mediaVariant = !icon && variant === "mascot" ? "default" : "icon";

  return (
    <Empty className={cn("octop-blur-in px-6 py-10 md:px-6 md:py-10", className)}>
      <EmptyHeader>
        <EmptyMedia variant={mediaVariant}>{icon ?? defaultIcon}</EmptyMedia>
        {title ? <EmptyTitle>{title}</EmptyTitle> : null}
        {description ? (
          <EmptyDescription>{description}</EmptyDescription>
        ) : null}
      </EmptyHeader>
      {actionLabel && onAction ? (
        <EmptyContent>
          <Button type="primary" onClick={onAction}>
            {actionLabel}
          </Button>
        </EmptyContent>
      ) : null}
    </Empty>
  );
}

export { OctopEmptyMascot } from "./OctopEmptyMascot";
export { OCTOP_EMPTY_MASCOT_SRC } from "../../assets/mascot";
