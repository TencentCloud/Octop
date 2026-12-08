import * as React from "react";
import { Dialog as SheetPrimitive } from "@base-ui/react/dialog";
import { cva, type VariantProps } from "class-variance-authority";
import { X } from "lucide-react";

import { cn } from "../lib/utils";

const Sheet = SheetPrimitive.Root;
const SheetTrigger = SheetPrimitive.Trigger;
const SheetClose = SheetPrimitive.Close;

function SheetBackdrop({
  className,
  ...props
}: SheetPrimitive.Backdrop.Props) {
  return (
    <SheetPrimitive.Backdrop
      data-slot="sheet-backdrop"
      className={cn(
        "fixed inset-0 z-50 bg-black/35 backdrop-blur-[2px] transition-opacity duration-[250ms] ease-[var(--octop-ease)] data-[starting-style]:opacity-0 data-[ending-style]:opacity-0 motion-reduce:transition-none",
        className,
      )}
      {...props}
    />
  );
}

const sheetVariants = cva(
  "fixed z-50 flex flex-col gap-4 bg-card text-foreground shadow-[var(--shadow-float)] outline-none transition-[opacity,transform] duration-[320ms] ease-[var(--octop-ease)] data-[starting-style]:opacity-0 data-[ending-style]:opacity-0 motion-reduce:transition-none",
  {
    variants: {
      side: {
        top: "inset-x-0 top-0 border-b border-border data-[starting-style]:-translate-y-10 data-[ending-style]:-translate-y-10",
        bottom:
          "inset-x-0 bottom-0 border-t border-border data-[starting-style]:translate-y-10 data-[ending-style]:translate-y-10",
        left: "inset-y-0 left-0 h-full w-3/4 border-r border-border sm:max-w-sm data-[starting-style]:-translate-x-10 data-[ending-style]:-translate-x-10",
        right:
          "inset-y-0 right-0 h-full w-3/4 border-l border-border sm:max-w-sm data-[starting-style]:translate-x-10 data-[ending-style]:translate-x-10",
      },
    },
    defaultVariants: {
      side: "right",
    },
  },
);

export type SheetContentProps = SheetPrimitive.Popup.Props &
  VariantProps<typeof sheetVariants> & {
    showClose?: boolean;
    showMask?: boolean;
    keepMounted?: boolean;
    backdropClassName?: string;
    backdropStyle?: React.CSSProperties;
  };

function SheetContent({
  side = "right",
  className,
  children,
  showClose = true,
  showMask = true,
  keepMounted,
  backdropClassName,
  backdropStyle,
  ...props
}: SheetContentProps) {
  return (
    <SheetPrimitive.Portal keepMounted={keepMounted}>
      {showMask ? (
        <SheetBackdrop
          forceRender
          className={backdropClassName}
          style={backdropStyle}
        />
      ) : null}
      <SheetPrimitive.Popup
        data-slot="sheet-content"
        className={cn(sheetVariants({ side }), className)}
        {...props}
      >
        {children}
        {showClose ? (
          <SheetPrimitive.Close
            aria-label="Close"
            className="absolute right-4 top-4 inline-flex size-7 cursor-pointer items-center justify-center rounded-xs text-muted-foreground opacity-70 transition-opacity hover:opacity-100 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            <X className="size-4" />
          </SheetPrimitive.Close>
        ) : null}
      </SheetPrimitive.Popup>
    </SheetPrimitive.Portal>
  );
}

function SheetHeader({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      data-slot="sheet-header"
      className={cn("flex flex-col gap-1.5 p-4", className)}
      {...props}
    />
  );
}

function SheetFooter({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      data-slot="sheet-footer"
      className={cn("mt-auto flex flex-col gap-2 p-4", className)}
      {...props}
    />
  );
}

function SheetTitle({ className, ...props }: SheetPrimitive.Title.Props) {
  return (
    <SheetPrimitive.Title
      data-slot="sheet-title"
      className={cn("font-semibold text-foreground", className)}
      {...props}
    />
  );
}

function SheetDescription({
  className,
  ...props
}: SheetPrimitive.Description.Props) {
  return (
    <SheetPrimitive.Description
      data-slot="sheet-description"
      className={cn("text-sm text-muted-foreground", className)}
      {...props}
    />
  );
}

export {
  Sheet,
  SheetTrigger,
  SheetClose,
  SheetContent,
  SheetHeader,
  SheetFooter,
  SheetTitle,
  SheetDescription,
};
