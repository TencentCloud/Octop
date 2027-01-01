import * as React from "react";
import { Dialog as SheetPrimitive } from "@base-ui/react/dialog";
import { cva, type VariantProps } from "class-variance-authority";
import { X } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";

import {
  getSheetContentVariants,
  sheetBackdropReducedVariants,
  sheetBackdropVariants,
  supportsSheetExitMotion,
} from "../lib/sheet-motion";
import { cn } from "../lib/utils";
import { useSheetStack, type StackSide } from "./sheet-stack";

const SheetOpenContext = React.createContext<boolean | null>(null);

/**
 * Tracks whether the sheet is open so `SheetContent` can join the global
 * sheet stack even when Base UI's internal dialog context is unavailable.
 */
function Sheet({
  open: openProp,
  defaultOpen,
  onOpenChange,
  ...props
}: SheetPrimitive.Root.Props) {
  const [uncontrolledOpen, setUncontrolledOpen] = React.useState(
    defaultOpen ?? false,
  );
  const open = openProp ?? uncontrolledOpen;
  const handleOpenChange = React.useCallback(
    (nextOpen: boolean, details: SheetPrimitive.Root.ChangeEventDetails) => {
      if (openProp === undefined) setUncontrolledOpen(nextOpen);
      onOpenChange?.(nextOpen, details);
    },
    [onOpenChange, openProp],
  );
  return (
    <SheetOpenContext.Provider value={open}>
      <SheetPrimitive.Root
        open={openProp}
        defaultOpen={defaultOpen}
        onOpenChange={handleOpenChange}
        {...props}
      />
    </SheetOpenContext.Provider>
  );
}

const SheetTrigger = SheetPrimitive.Trigger;
const SheetClose = SheetPrimitive.Close;

function stackSide(
  side: "top" | "bottom" | "left" | "right" | null | undefined,
): StackSide | null {
  return side === "left" || side === "right" ? side : null;
}

function SheetBackdrop({
  className,
  open,
  keepMounted,
  reducedMotion,
  animatePresenceManaged,
  ...props
}: SheetPrimitive.Backdrop.Props & {
  open?: boolean;
  keepMounted?: boolean;
  reducedMotion?: boolean;
  animatePresenceManaged?: boolean;
}) {
  const variants = reducedMotion
    ? sheetBackdropReducedVariants
    : sheetBackdropVariants;
  return (
    <SheetPrimitive.Backdrop
      data-slot="sheet-backdrop"
      render={
        <motion.div
          variants={variants}
          initial={keepMounted ? false : "initial"}
          animate={keepMounted ? (open ? "visible" : "exit") : "visible"}
          exit="exit"
        />
      }
      className={cn(
        "fixed inset-0 z-50 bg-black/40 data-closed:pointer-events-none",
        className,
      )}
      {...(animatePresenceManaged ? { hidden: false } : undefined)}
      {...props}
    />
  );
}

const sheetVariants = cva(
  "fixed z-50 flex flex-col gap-0 bg-card text-foreground outline-none",
  {
    variants: {
      side: {
        top: "inset-x-0 top-0 border-b border-border",
        bottom: "inset-x-0 bottom-0 border-t border-border",
        left: "inset-y-0 left-0 h-full w-3/4 border-r border-border sm:max-w-sm",
        right:
          "inset-y-0 right-0 h-full w-3/4 border-l border-border sm:max-w-sm",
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
  style,
  ...props
}: SheetContentProps) {
  const open = React.useContext(SheetOpenContext) ?? false;
  const { ref } = useSheetStack(stackSide(side), open);
  const reducedMotion = Boolean(useReducedMotion());
  const exitMotion = supportsSheetExitMotion();
  const contentVariants = getSheetContentVariants(
    side ?? "right",
    reducedMotion,
  );

  // Track keepMounted exit transitions so Base UI's `hidden={!mounted}` stays
  // overridden until motion finishes exiting.
  const [prevOpen, setPrevOpen] = React.useState(open);
  const [keepMountedExiting, setKeepMountedExiting] = React.useState(false);
  if (prevOpen !== open) {
    setPrevOpen(open);
    if (keepMounted && exitMotion) {
      setKeepMountedExiting(!open);
    } else if (keepMountedExiting) {
      setKeepMountedExiting(false);
    }
  }
  const keepVisibleForExit = Boolean(keepMounted && keepMountedExiting);

  const renderPortal = (animatePresenceManaged: boolean) => {
    const forceVisible = animatePresenceManaged || keepVisibleForExit;
    return (
      <SheetPrimitive.Portal
        key={animatePresenceManaged ? "sheet-portal" : undefined}
        keepMounted={Boolean(keepMounted || animatePresenceManaged)}
      >
        {showMask ? (
          <SheetBackdrop
            forceRender
            className={backdropClassName}
            style={backdropStyle}
            open={open}
            keepMounted={Boolean(keepMounted)}
            reducedMotion={reducedMotion}
            animatePresenceManaged={forceVisible}
          />
        ) : null}
        <SheetPrimitive.Popup
          ref={ref}
          data-slot="sheet-content"
          data-side={side}
          render={
            <motion.div
              variants={contentVariants}
              initial={keepMounted ? false : "initial"}
              animate={keepMounted ? (open ? "visible" : "exit") : "visible"}
              exit="exit"
              onAnimationComplete={(definition) => {
                if (definition === "exit" && keepMounted && !open) {
                  setKeepMountedExiting(false);
                }
              }}
            />
          }
          className={cn(
            sheetVariants({ side }),
            "will-change-transform data-closed:pointer-events-none",
            className,
          )}
          style={style}
          {...(forceVisible ? { hidden: false } : undefined)}
          {...props}
        >
          {children}
          {showClose ? (
            <SheetPrimitive.Close
              aria-label="Close"
              className="absolute right-4 top-3.5 inline-flex size-7 cursor-pointer items-center justify-center rounded-xs text-muted-foreground opacity-70 transition-opacity hover:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-black/8 dark:focus-visible:ring-white/12"
            >
              <X className="size-4" />
            </SheetPrimitive.Close>
          ) : null}
        </SheetPrimitive.Popup>
      </SheetPrimitive.Portal>
    );
  };

  if (keepMounted) {
    return renderPortal(false);
  }
  if (!exitMotion) {
    return open ? renderPortal(false) : null;
  }
  return <AnimatePresence>{open ? renderPortal(true) : null}</AnimatePresence>;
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
      className={cn(
        "m-0 text-base font-semibold leading-6 text-foreground",
        className,
      )}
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
      className={cn("m-0 text-sm text-muted-foreground", className)}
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
