import { useEffect, useState } from "react";
import { Tooltip as TooltipPrimitive } from "@base-ui/react/tooltip";
import { usePopupOpen } from "../lib/popup-open-context";
import { cn } from "../lib/utils";

function TooltipProvider({
  delay = 0,
  ...props
}: TooltipPrimitive.Provider.Props) {
  return (
    <TooltipPrimitive.Provider
      data-slot="tooltip-provider"
      delay={delay}
      {...props}
    />
  );
}

function Tooltip({
  open: controlledOpen,
  defaultOpen = false,
  onOpenChange,
  ...props
}: TooltipPrimitive.Root.Props) {
  const popupOpen = usePopupOpen();
  const [innerOpen, setInnerOpen] = useState(defaultOpen);
  const isControlled = controlledOpen !== undefined;
  const tipOpen = isControlled ? controlledOpen : innerOpen;

  useEffect(() => {
    if (popupOpen && innerOpen) {
      setInnerOpen(false);
    }
  }, [popupOpen, innerOpen]);

  const handleOpenChange: TooltipPrimitive.Root.Props["onOpenChange"] = (
    nextOpen,
    eventDetails,
  ) => {
    if (popupOpen && nextOpen) {
      return;
    }
    if (!isControlled) {
      setInnerOpen(nextOpen);
    }
    onOpenChange?.(nextOpen, eventDetails);
  };

  return (
    <TooltipPrimitive.Root
      data-slot="tooltip"
      open={tipOpen && !popupOpen}
      onOpenChange={handleOpenChange}
      {...props}
    />
  );
}

function TooltipTrigger({ ...props }: TooltipPrimitive.Trigger.Props) {
  return <TooltipPrimitive.Trigger data-slot="tooltip-trigger" {...props} />;
}

function TooltipContent({
  className,
  side = "top",
  sideOffset = 6,
  align = "center",
  alignOffset = 0,
  children,
  ...props
}: TooltipPrimitive.Popup.Props &
  Pick<
    TooltipPrimitive.Positioner.Props,
    "align" | "alignOffset" | "side" | "sideOffset"
  >) {
  return (
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Positioner
        align={align}
        alignOffset={alignOffset}
        side={side}
        sideOffset={sideOffset}
        className="isolate z-[calc(var(--octop-popup-z-index,60)+10)]"
      >
        <TooltipPrimitive.Popup
          role="tooltip"
          data-slot="tooltip-content"
          className={cn(
            "z-50 inline-flex w-fit max-w-65 items-center gap-1.5 rounded-[4px] bg-(--color-tooltip-background) px-2.5 py-1.5 text-[13px] leading-4.5 font-medium text-(--color-tooltip-foreground) shadow-[0_6px_18px_-4px_rgba(0,0,0,0.28),0_0_0_1px_var(--color-tooltip-border)] animate-in",
            className,
          )}
          {...props}
        >
          {children}
        </TooltipPrimitive.Popup>
      </TooltipPrimitive.Positioner>
    </TooltipPrimitive.Portal>
  );
}

export { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider };
