import * as React from "react";
import { Input as InputPrimitive } from "@base-ui/react/input";

import { cn } from "../lib/utils";

export type InputProps = React.ComponentPropsWithoutRef<typeof InputPrimitive>;

const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, type = "text", ...props }, ref) => (
    <InputPrimitive
      ref={ref}
      type={type}
      data-slot="input"
      className={cn(
        "flex h-9 w-full min-w-0 rounded-[8px] border border-[var(--color-border-button-default)] bg-[var(--color-background-primary-default)] px-3 py-1 text-sm text-foreground shadow-[var(--shadow-surface)] transition-[color,border-color,box-shadow,background-color] duration-150 outline-none placeholder:text-[var(--faint)] hover:border-[var(--color-border-button-hover)] focus-visible:border-[var(--color-border-focus-ring)] focus-visible:ring-[3px] focus-visible:ring-[color-mix(in_srgb,var(--color-border-focus-ring)_18%,transparent)] disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50",
        className,
      )}
      {...props}
    />
  ),
);
Input.displayName = "Input";

export { Input };
