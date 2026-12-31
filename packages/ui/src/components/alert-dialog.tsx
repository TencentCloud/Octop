import * as React from "react";
import { AlertDialog as AlertDialogPrimitive } from "@base-ui/react/alert-dialog";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";

import {
  modalBackdropReducedVariants,
  modalBackdropVariants,
  modalContentReducedVariants,
  modalContentVariants,
  supportsModalExitMotion,
} from "../lib/modal-motion";
import { cn } from "../lib/utils";
import { type VariantProps } from "class-variance-authority";
import { buttonVariants } from "./button";

const AlertDialogOpenContext = React.createContext<boolean>(false);

function AlertDialog({
  open: openProp,
  defaultOpen,
  onOpenChange,
  ...props
}: AlertDialogPrimitive.Root.Props) {
  const [uncontrolledOpen, setUncontrolledOpen] = React.useState(
    defaultOpen ?? false,
  );
  const open = openProp ?? uncontrolledOpen;
  const handleOpenChange = React.useCallback(
    (
      nextOpen: boolean,
      details: AlertDialogPrimitive.Root.ChangeEventDetails,
    ) => {
      if (openProp === undefined) setUncontrolledOpen(nextOpen);
      onOpenChange?.(nextOpen, details);
    },
    [onOpenChange, openProp],
  );
  return (
    <AlertDialogOpenContext.Provider value={open}>
      <AlertDialogPrimitive.Root
        open={openProp}
        defaultOpen={defaultOpen}
        onOpenChange={handleOpenChange}
        {...props}
      />
    </AlertDialogOpenContext.Provider>
  );
}

const AlertDialogTrigger = AlertDialogPrimitive.Trigger;

function AlertDialogBackdrop({
  className,
  reducedMotion,
  animatePresenceManaged,
  ...props
}: AlertDialogPrimitive.Backdrop.Props & {
  reducedMotion?: boolean;
  animatePresenceManaged?: boolean;
}) {
  const variants = reducedMotion
    ? modalBackdropReducedVariants
    : modalBackdropVariants;
  return (
    <AlertDialogPrimitive.Backdrop
      data-slot="alert-dialog-backdrop"
      render={
        <motion.div
          variants={variants}
          initial="initial"
          animate="visible"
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

function AlertDialogContent({
  className,
  ...props
}: AlertDialogPrimitive.Popup.Props) {
  const open = React.useContext(AlertDialogOpenContext);
  const reducedMotion = Boolean(useReducedMotion());
  const contentVariants = reducedMotion
    ? modalContentReducedVariants
    : modalContentVariants;
  const exitMotion = supportsModalExitMotion();

  const renderPortal = (animatePresenceManaged: boolean) => (
    <AlertDialogPrimitive.Portal
      key={animatePresenceManaged ? "alert-dialog-portal" : undefined}
      keepMounted={animatePresenceManaged}
    >
      <AlertDialogBackdrop
        reducedMotion={reducedMotion}
        animatePresenceManaged={animatePresenceManaged}
      />
      <AlertDialogPrimitive.Popup
        data-slot="alert-dialog-content"
        render={
          <motion.div
            variants={contentVariants}
            initial="initial"
            animate="visible"
            exit="exit"
          />
        }
        className={cn(
          "fixed left-1/2 top-1/2 z-50 grid w-[min(448px,calc(100vw-32px))] origin-center -translate-x-1/2 -translate-y-1/2 gap-4 rounded-[14px] border border-border bg-card p-6 text-foreground shadow-(--shadow-float) outline-none will-change-[transform,opacity] data-closed:pointer-events-none",
          className,
        )}
        {...(animatePresenceManaged ? { hidden: false } : undefined)}
        {...props}
      />
    </AlertDialogPrimitive.Portal>
  );

  if (!exitMotion) {
    return open ? renderPortal(false) : null;
  }
  return <AnimatePresence>{open ? renderPortal(true) : null}</AnimatePresence>;
}

function AlertDialogHeader({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      data-slot="alert-dialog-header"
      className={cn("flex flex-col gap-2 text-center sm:text-left", className)}
      {...props}
    />
  );
}

function AlertDialogFooter({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      data-slot="alert-dialog-footer"
      className={cn(
        "flex flex-col-reverse gap-2 sm:flex-row sm:justify-end",
        className,
      )}
      {...props}
    />
  );
}

function AlertDialogTitle({
  className,
  ...props
}: AlertDialogPrimitive.Title.Props) {
  return (
    <AlertDialogPrimitive.Title
      data-slot="alert-dialog-title"
      className={cn(
        "m-0 text-base font-semibold leading-6 text-foreground",
        className,
      )}
      {...props}
    />
  );
}

function AlertDialogDescription({
  className,
  ...props
}: AlertDialogPrimitive.Description.Props) {
  return (
    <AlertDialogPrimitive.Description
      data-slot="alert-dialog-description"
      className={cn("m-0 text-sm leading-5 text-muted-foreground", className)}
      {...props}
    />
  );
}

function AlertDialogAction({
  className,
  variant = "default",
  size = "default",
  ...props
}: AlertDialogPrimitive.Close.Props & VariantProps<typeof buttonVariants>) {
  return (
    <AlertDialogPrimitive.Close
      data-slot="alert-dialog-action"
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    />
  );
}

function AlertDialogCancel({
  className,
  variant = "outline",
  size = "default",
  ...props
}: AlertDialogPrimitive.Close.Props & VariantProps<typeof buttonVariants>) {
  return (
    <AlertDialogPrimitive.Close
      data-slot="alert-dialog-cancel"
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    />
  );
}

export {
  AlertDialog,
  AlertDialogTrigger,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogFooter,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogAction,
  AlertDialogCancel,
};
