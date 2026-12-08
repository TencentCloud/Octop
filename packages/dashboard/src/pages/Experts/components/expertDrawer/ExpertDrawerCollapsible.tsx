import { useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@octop/ui";

/**
 * Collapsible block for the expert drawers. Children stay mounted while
 * hidden (display: none) so a save without expanding still submits field
 * values and defaults (conversation mode, model, trajectory, runtime
 * params, custom id…). Replaces MoreConfigCollapse.
 */
export default function ExpertDrawerCollapsible({
  title,
  defaultOpen = false,
  prominent: _prominent = false,
  children,
}: {
  title: ReactNode;
  defaultOpen?: boolean;
  prominent?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);

  return (
    <div className="mt-0 [&+&]:mt-[5px]">
      <button
        type="button"
        className="m-0 flex w-full cursor-pointer items-center border-0 bg-transparent px-0 py-1 text-[length:var(--ed-fs-body,14px)] leading-[1.4] font-semibold text-foreground hover:text-primary aria-expanded:mb-2 aria-expanded:text-primary"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        <span className="inline-flex min-w-0 items-center">{title}</span>
        <span
          className={cn(
            "ml-auto inline-flex shrink-0 text-muted-foreground transition-transform duration-200 ease-[ease]",
            open && "rotate-180",
          )}
        >
          <ChevronDown size={14} aria-hidden />
        </span>
      </button>
      <div className="pb-1" style={open ? undefined : { display: "none" }}>
        {children}
      </div>
    </div>
  );
}
