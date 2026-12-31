import type { ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@octop/ui";

/** Centered label with the chevron on its right, same pattern as expert「更多配置」. */
export function AcpSectionToggle({
  label,
  open,
  onToggle,
  children,
}: {
  label: string;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <div className="mt-0.5 border-t border-border pt-2">
      <button
        type="button"
        className="m-0 flex w-full cursor-pointer items-center justify-center rounded-md border-0 bg-transparent py-1 text-xs leading-5 font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        aria-expanded={open}
        onClick={onToggle}
      >
        <span className="inline-flex items-center gap-1">
          {label}
          <ChevronDown
            size={14}
            aria-hidden
            className={cn(
              "shrink-0 transition-transform duration-200 ease-in-out",
              open && "rotate-180",
            )}
          />
        </span>
      </button>
      <div style={open ? undefined : { display: "none" }}>{children}</div>
    </div>
  );
}
