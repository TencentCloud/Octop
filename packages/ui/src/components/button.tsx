import * as React from "react";
import { Button as ButtonPrimitive } from "@base-ui/react/button";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "../lib/utils";

const buttonVariants = cva(
  "inline-flex shrink-0 cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-[10px] text-sm font-medium transition-[background-color,border-color,color,box-shadow,transform,opacity,filter] duration-150 ease-[var(--octop-ease)] active:enabled:scale-[0.97] outline-none focus-visible:outline-2 focus-visible:outline-[var(--focus-accent)] focus-visible:outline-offset-2 disabled:pointer-events-none disabled:opacity-45 data-[loading=true]:opacity-100 data-[loading=true]:cursor-default [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "octop-btn-primary border border-transparent",
        destructive:
          "bg-[var(--destructive-surface)] text-destructive-foreground hover:bg-destructive/20 focus-visible:outline-destructive",
        outline:
          "border border-input bg-card text-foreground shadow-[var(--shadow-surface)] hover:bg-[var(--chip)] hover:border-[var(--border-strong)] dark:bg-card dark:hover:bg-[var(--chip)]",
        secondary:
          "bg-[var(--chip)] text-foreground hover:bg-[var(--chip-hover)]",
        ghost:
          "text-muted-foreground hover:bg-[var(--chip)] hover:text-foreground",
        link: "text-[var(--focus-accent)] underline-offset-4 hover:underline",
      },
      size: {
        default: "h-9 px-3.5 py-2",
        sm: "h-8 rounded-[9px] gap-1.5 px-3 text-[13px]",
        lg: "h-10 rounded-[10px] px-4 text-sm",
        icon: "size-9 rounded-[10px]",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

export type ButtonProps = ButtonPrimitive.Props &
  VariantProps<typeof buttonVariants> & {
    loading?: boolean;
  };

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, loading = false, children, onClick, ...props }, ref) => {
    const innerRef = React.useRef<HTMLElement | null>(null);
    const prevWidthRef = React.useRef<number>(0);
    const textContent = typeof children === "string" ? children : undefined;
    const contentKey = `${textContent ?? ""}|${loading ? "1" : "0"}`;
    const prevKeyRef = React.useRef(contentKey);

    React.useLayoutEffect(() => {
      const el = innerRef.current;
      if (!el) return;
      const width = el.getBoundingClientRect().width;
      const prevWidth = prevWidthRef.current;
      const changed = prevKeyRef.current !== contentKey;
      prevWidthRef.current = width;
      prevKeyRef.current = contentKey;

      if (
        changed &&
        prevWidth > 0 &&
        Math.abs(prevWidth - width) >= 0.5 &&
        typeof el.animate === "function" &&
        typeof window !== "undefined" &&
        !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
      ) {
        el.animate([{ width: `${prevWidth}px` }, { width: `${width}px` }], {
          duration: 380,
          easing: "cubic-bezier(0.25, 1, 0.5, 1)",
        });
      }
    });

    return (
      <ButtonPrimitive
        ref={(node) => {
          innerRef.current = node;
          const buttonNode = node as HTMLButtonElement | null;
          if (typeof ref === "function") ref(buttonNode);
          else if (ref) ref.current = buttonNode;
        }}
        data-slot="button"
        data-loading={loading ? "true" : undefined}
        aria-busy={loading || undefined}
        onClick={(event) => {
          if (loading) {
            event.preventDefault();
            return;
          }
          onClick?.(event);
        }}
        className={cn(buttonVariants({ variant, size, className }))}
        {...props}
      >
        {loading && textContent ? (
          <span className="octop-btn-shimmer" data-text={textContent}>
            {children}
          </span>
        ) : (
          children
        )}
      </ButtonPrimitive>
    );
  },
);
Button.displayName = "Button";

export { Button, buttonVariants };
