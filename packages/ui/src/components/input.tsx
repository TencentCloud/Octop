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
        "flex h-9 w-full min-w-0 rounded-[10px] border border-input bg-card px-3 py-1 text-sm text-foreground shadow-[var(--shadow-surface)] transition-[color,border-color,box-shadow,background-color] duration-150 outline-none placeholder:text-[var(--faint)] focus-visible:border-[var(--border-strong)] focus-visible:ring-[3px] focus-visible:ring-[color-mix(in_srgb,var(--focus-accent)_18%,transparent)] disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 dark:bg-card",
        className,
      )}
      {...props}
    />
  ),
);
Input.displayName = "Input";

export { Input };
