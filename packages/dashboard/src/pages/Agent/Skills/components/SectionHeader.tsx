// dashboard/src/pages/Agent/Skills/components/SectionHeader.tsx
import type { ReactNode } from "react";

interface SectionHeaderProps {
  icon?: ReactNode;
  title: string;
  description?: string;
  count?: number;
}

/** Unified section header (optional icon + title + description + count). */
export function SectionHeader({
  icon,
  title,
  description,
  count,
}: SectionHeaderProps) {
  return (
    <div className="mb-4 flex items-center gap-3">
      {icon && (
        <span className="inline-flex size-[38px] shrink-0 items-center justify-center rounded-[10px] bg-primary/10 text-[19px] text-primary">
          {icon}
        </span>
      )}
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="text-base font-semibold text-foreground">
            {title}
          </span>
          {typeof count === "number" && (
            <span className="inline-flex h-[22px] min-w-[22px] items-center justify-center rounded-[11px] bg-muted px-1.5 text-xs font-semibold text-muted-foreground">
              {count}
            </span>
          )}
        </div>
        {description ? (
          <div className="mt-0.5 text-xs leading-[1.5] text-muted-foreground">
            {description}
          </div>
        ) : null}
      </div>
    </div>
  );
}
