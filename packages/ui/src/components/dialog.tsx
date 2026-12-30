import * as React from "react";
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { X } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";

import {
  modalBackdropReducedVariants,
  modalBackdropVariants,
  modalContentReducedVariants,
  modalContentVariants,
  supportsModalExitMotion,
} from "../lib/modal-motion";
import { cn } from "../lib/utils";

const DialogOpenContext = React.createContext<boolean>(false);

function Dialog({
  open: openProp,
  defaultOpen,
  onOpenChange,
  ...props
}: DialogPrimitive.Root.Props) {
  const [uncontrolledOpen, setUncontrolledOpen] = React.useState(
    defaultOpen ?? false,
  );
  const open = openProp ?? uncontrolledOpen;
  const handleOpenChange = React.useCallback(
    (nextOpen: boolean, details: DialogPrimitive.Root.ChangeEventDetails) => {
      if (openProp === undefined) setUncontrolledOpen(nextOpen);
      onOpenChange?.(nextOpen, details);
    },
    [onOpenChange, openProp],
  );
  return (
    <DialogOpenContext.Provider value={open}>
      <DialogPrimitive.Root
        open={openProp}
        defaultOpen={defaultOpen}
        onOpenChange={handleOpenChange}
        {...props}
      />
    </DialogOpenContext.Provider>
  );
}

const DialogTrigger = DialogPrimitive.Trigger;
const DialogClose = DialogPrimitive.Close;

function DialogBackdrop({
  className,
  open,
  keepMounted,
  reducedMotion,
  animatePresenceManaged,
  ...props
}: DialogPrimitive.Backdrop.Props & {
  open?: boolean;
  keepMounted?: boolean;
  reducedMotion?: boolean;
  animatePresenceManaged?: boolean;
}) {
  const variants = reducedMotion
    ? modalBackdropReducedVariants
    : modalBackdropVariants;
  return (
    <DialogPrimitive.Backdrop
      data-slot="dialog-backdrop"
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

function DialogContent({
  className,
  children,
  showClose = true,
  showMask = true,
  keepMounted,
  backdropClassName,
  backdropStyle,
  centered = true,
  ...props
}: DialogPrimitive.Popup.Props & {
  showClose?: boolean;
  showMask?: boolean;
  keepMounted?: boolean;
  backdropClassName?: string;
  backdropStyle?: React.CSSProperties;
  centered?: boolean;
}) {
  const open = React.useContext(DialogOpenContext);
  const reducedMotion = Boolean(useReducedMotion());
  const contentVariants = reducedMotion
    ? modalContentReducedVariants
    : modalContentVariants;
  const exitMotion = supportsModalExitMotion();

  const renderPortal = (animatePresenceManaged: boolean) => (
    <DialogPrimitive.Portal
      key={animatePresenceManaged ? "dialog-portal" : undefined}
      keepMounted={Boolean(keepMounted || animatePresenceManaged)}
    >
      {showMask ? (
        <DialogBackdrop
          forceRender
          className={backdropClassName}
          style={backdropStyle}
          open={open}
          keepMounted={Boolean(keepMounted)}
          reducedMotion={reducedMotion}
          animatePresenceManaged={animatePresenceManaged}
        />
      ) : null}
      <DialogPrimitive.Popup
        data-slot="dialog-content"
        render={
          <motion.div
            variants={contentVariants}
            initial={keepMounted ? false : "initial"}
            animate={keepMounted ? (open ? "visible" : "exit") : "visible"}
            exit="exit"
          />
        }
        className={cn(
          "fixed left-1/2 z-50 w-[min(480px,calc(100vw-32px))] origin-center -translate-x-1/2 rounded-[14px] border border-border bg-card p-5 text-foreground shadow-(--shadow-float) outline-none will-change-[transform,opacity] data-closed:pointer-events-none",
          centered ? "top-1/2 -translate-y-1/2" : "top-[8vh] translate-y-0",
          className,
        )}
        {...(animatePresenceManaged ? { hidden: false } : undefined)}
        {...props}
      >
        {children}
        {showClose ? (
          <DialogPrimitive.Close
            aria-label="Close"
            className="absolute right-4 top-4.5 inline-flex size-7 cursor-pointer items-center justify-center rounded-xs text-muted-foreground opacity-70 transition-opacity hover:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-black/8 dark:focus-visible:ring-white/12"
          >
            <X className="size-4" />
          </DialogPrimitive.Close>
        ) : null}
      </DialogPrimitive.Popup>
    </DialogPrimitive.Portal>
  );

  if (keepMounted) {
    return renderPortal(false);
  }
  if (!exitMotion) {
    return open ? renderPortal(false) : null;
  }
  return <AnimatePresence>{open ? renderPortal(true) : null}</AnimatePresence>;
}

function DialogHeader({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      data-slot="dialog-header"
      className={cn("flex flex-col gap-1.5 pr-8", className)}
      {...props}
    />
  );
}

function DialogTitle({ className, ...props }: DialogPrimitive.Title.Props) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn(
        "m-0 text-base font-semibold leading-6 text-foreground",
        className,
      )}
      {...props}
    />
  );
}

function DialogDescription({
  className,
  ...props
}: DialogPrimitive.Description.Props) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn("m-0 text-sm leading-5 text-muted-foreground", className)}
      {...props}
    />
  );
}

function DialogFooter({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn(
        "mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end",
        className,
      )}
      {...props}
    />
  );
}

export {
  Dialog,
  DialogTrigger,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
};
