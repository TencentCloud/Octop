import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "../lib/utils";

const badgeVariants = cva(
  "inline-flex w-fit shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-[11.5px] font-medium tabular-nums transition-[color,background-color,box-shadow] duration-150",
  {
    variants: {
      variant: {
        default: "border-transparent bg-primary text-primary-foreground",
        secondary:
          "border-transparent bg-[var(--chip)] text-secondary-foreground",
        outline: "border-border bg-card text-foreground",
        subtle: "border-transparent bg-[var(--chip)] text-muted-foreground",
        info: "border-transparent bg-[var(--info-surface)] text-info-foreground",
        success:
          "border-transparent bg-[var(--success-surface)] text-success-foreground",
        warning:
          "border-transparent bg-[var(--warning-surface)] text-warning-foreground",
        error:
          "border-transparent bg-[var(--destructive-surface)] text-destructive-foreground",
        destructive:
          "border-transparent bg-destructive text-white",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

function Badge({ className, variant, ...props }: BadgeProps) {
  return (
    <span
      data-slot="badge"
      className={cn(badgeVariants({ variant }), className)}
      {...props}
    />
  );
}

export { Badge, badgeVariants };
