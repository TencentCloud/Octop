import { cva, type VariantProps } from "class-variance-authority";
import type { ButtonHTMLAttributes } from "react";
import { cn } from "../../lib/utils";

const buttonVariants = cva(
  "inline-flex cursor-pointer items-center justify-center font-[inherit] whitespace-nowrap transition-[background-color,border-color,color] duration-120 ease-out focus-visible:outline-2 focus-visible:outline-(--brand) disabled:pointer-events-none disabled:opacity-50",
  {
    variants: {
      variant: {
        default:
          "h-9 rounded-[8px] border border-(--brand) bg-(--brand) px-[18px] text-sm font-medium text-white shadow-[0_1px_2px_rgba(217,75,100,0.24)] hover:border-(--brand-strong) hover:bg-(--brand-strong) focus-visible:outline-offset-2",
        outline:
          "h-9 rounded-[8px] border border-(--border) bg-(--surface) px-[18px] text-sm font-medium text-(--text) hover:border-(--border-strong) hover:bg-(--surface-sunken) focus-visible:outline-offset-2",
        ghost:
          "h-auto rounded-[6px] border-0 bg-transparent px-2 py-1 text-xs font-medium text-(--text-tertiary) hover:bg-(--surface-sunken) hover:text-(--text-secondary) focus-visible:outline-offset-1",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> &
  VariantProps<typeof buttonVariants>;

export function Button({
  className,
  variant,
  type = "button",
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      data-slot="button"
      className={cn(buttonVariants({ variant, className }))}
      {...props}
    />
  );
}

export { buttonVariants };
