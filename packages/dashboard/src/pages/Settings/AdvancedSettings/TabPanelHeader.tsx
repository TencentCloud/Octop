import type { ReactNode } from "react";

interface TabPanelHeaderProps {
  icon: ReactNode;
  title: string;
  description?: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
}

export function TabPanelHeader({
  icon,
  title,
  description,
  meta,
  actions,
}: TabPanelHeaderProps) {
  return (
    <div className="mt-1 mb-5 flex flex-col">
      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <span
              className="inline-flex shrink-0 items-center text-muted-foreground"
              aria-hidden="true"
            >
              {icon}
            </span>
            <h3 className="m-0 shrink-0 text-base leading-[1.4] font-semibold">
              {title}
            </h3>
            {meta ? <div className="min-w-0 flex-1">{meta}</div> : null}
          </div>
          {actions ? (
            <div className="flex shrink-0 items-center gap-2.5">{actions}</div>
          ) : null}
        </div>
        {description ? (
          <div className="mt-2 mb-0 text-sm leading-[1.6] text-muted-foreground">
            {description}
          </div>
        ) : null}
      </div>
    </div>
  );
}
