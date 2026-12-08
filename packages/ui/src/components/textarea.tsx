import * as React from "react";
import { cn } from "@octop/ui/lib/utils";

const Textarea = React.forwardRef<
  HTMLTextAreaElement,
  React.ComponentProps<"textarea">
>(({ className, ...props }, ref) => {
  return (
    <textarea
      ref={ref}
      data-slot="textarea"
      className={cn(
        "flex field-sizing-content min-h-16 w-full rounded-[10px] border border-input bg-card px-3 py-2 text-base shadow-[var(--shadow-surface)] transition-[color,border-color,box-shadow,background-color] duration-150 outline-none placeholder:text-[var(--faint)] focus-visible:border-[var(--border-strong)] focus-visible:ring-[3px] focus-visible:ring-[color-mix(in_srgb,var(--focus-accent)_18%,transparent)] disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-[3px] aria-invalid:ring-destructive/20 md:text-sm dark:bg-card dark:aria-invalid:ring-destructive/40",
        className,
      )}
      {...props}
    />
  );
});

Textarea.displayName = "Textarea";

export { Textarea };
