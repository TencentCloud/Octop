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
    <div className="mt-1">
      <button
        type="button"
        className="m-0 flex w-full cursor-pointer justify-center border-0 bg-transparent pt-2 pb-1 text-[13px] leading-[1.4] text-muted-foreground hover:text-muted-foreground"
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
