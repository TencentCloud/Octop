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
        "flex field-sizing-content min-h-16 w-full rounded-[8px] border border-input bg-[var(--color-background-primary-default)] px-3 py-2 text-base text-foreground shadow-[var(--shadow-surface)] transition-[color,border-color,box-shadow,background-color] duration-150 outline-none placeholder:text-[var(--faint)] hover:border-[var(--color-border-button-hover)] focus-visible:border-[var(--color-border-focus-ring)] focus-visible:ring-[3px] focus-visible:ring-[color-mix(in_srgb,var(--color-border-focus-ring)_18%,transparent)] disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-[3px] aria-invalid:ring-destructive/20 md:text-sm dark:aria-invalid:ring-destructive/40",
        className,
      )}
      {...props}
    />
  );
});

Textarea.displayName = "Textarea";

export { Textarea };
