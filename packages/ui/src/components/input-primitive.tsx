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
        "flex h-9 w-full min-w-0 rounded-[8px] border border-input bg-background-primary-default px-3 py-1 text-sm text-foreground shadow-(--shadow-surface) transition-[color,border-color,box-shadow,background-color] duration-150 outline-none placeholder:text-(--faint) hover:border-border-button-hover focus-visible:border-(--border-strong) focus-visible:ring-2 focus-visible:ring-black/8 dark:focus-visible:ring-white/12 disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50",
        className,
      )}
      {...props}
    />
  ),
);
Input.displayName = "Input";

export { Input };
