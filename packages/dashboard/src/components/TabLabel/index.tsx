import { isValidElement, type ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

export const TAB_ICON_SIZE = 15;

export type TabIcon = LucideIcon | ReactNode;

interface TabLabelProps {
  /** Optional leading icon — page-level tabs omit icons to reduce chrome noise. */
  icon?: TabIcon | null;
  children: ReactNode;
}

function renderTabIcon(icon: TabIcon): ReactNode {
  if (
    isValidElement(icon) ||
    typeof icon === "string" ||
    typeof icon === "number"
  ) {
    return icon;
  }
  if (icon == null || typeof icon === "boolean") {
    return null;
  }
  // Lucide icons are components (function or forwardRef object).
  const Icon = icon as LucideIcon;
  return <Icon size={TAB_ICON_SIZE} />;
}

/** Tab title; icons are optional and omitted on page-level shells by default. */
export default function TabLabel({ icon, children }: TabLabelProps) {
  const rendered = icon != null ? renderTabIcon(icon) : null;
  return (
    <span className="inline-flex items-center gap-1.5">
      {rendered != null ? (
        <span
          className="flex shrink-0 items-center leading-none"
          aria-hidden="true"
        >
          {rendered}
        </span>
      ) : null}
      {children}
    </span>
  );
}
