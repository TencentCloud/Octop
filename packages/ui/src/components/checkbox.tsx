import { Checkbox as CheckboxPrimitive } from "@base-ui/react/checkbox";
import { Check, Minus } from "lucide-react";

import { cn } from "../lib/utils";

export type CheckboxProps = CheckboxPrimitive.Root.Props;

function Checkbox({ className, indeterminate, ...props }: CheckboxProps) {
  return (
    <CheckboxPrimitive.Root
      data-slot="checkbox"
      indeterminate={indeterminate}
      className={cn(
        "peer inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-[4px] border border-[var(--color-border-checkbox-default)] bg-[var(--color-background-primary-default)] shadow-[var(--shadow-surface)] transition-[border-color,background-color,box-shadow] duration-150 outline-none hover:border-[var(--color-border-button-hover)] focus-visible:border-[var(--color-border-focus-ring)] focus-visible:ring-[3px] focus-visible:ring-[color-mix(in_srgb,var(--color-border-focus-ring)_22%,transparent)] disabled:cursor-not-allowed disabled:opacity-50 data-[checked]:border-primary data-[checked]:bg-primary data-[checked]:text-primary-foreground data-[checked]:shadow-[inset_0_1px_0_0_rgba(255,255,255,0.25)] data-[indeterminate]:border-primary data-[indeterminate]:bg-primary data-[indeterminate]:text-primary-foreground data-[indeterminate]:shadow-[inset_0_1px_0_0_rgba(255,255,255,0.25)]",
        className,
      )}
      {...props}
    >
      <CheckboxPrimitive.Indicator
        data-slot="checkbox-indicator"
        className="flex items-center justify-center text-current transition-none"
      >
        {indeterminate ? (
          <Minus className="size-3" strokeWidth={2.5} />
        ) : (
          <Check className="size-3" strokeWidth={2.5} />
        )}
      </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  );
}

export { Checkbox };
