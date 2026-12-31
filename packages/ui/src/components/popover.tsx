import { useState } from "react";
import { Popover as PopoverPrimitive } from "@base-ui/react/popover";

import { popupMotion } from "../lib/popup-motion";
import { PopupOpenContext } from "../lib/popup-open-context";
import { cn } from "../lib/utils";

function Popover({
  open: controlledOpen,
  defaultOpen = false,
  onOpenChange,
  children,
  ...props
}: PopoverPrimitive.Root.Props) {
  const [innerOpen, setInnerOpen] = useState(defaultOpen);
  const isControlled = controlledOpen !== undefined;
  const open = isControlled ? controlledOpen : innerOpen;

  const handleOpenChange: PopoverPrimitive.Root.Props["onOpenChange"] = (
    nextOpen,
    eventDetails,
  ) => {
    if (!isControlled) {
      setInnerOpen(nextOpen);
    }
    onOpenChange?.(nextOpen, eventDetails);
  };

  return (
    <PopupOpenContext.Provider value={open}>
      <PopoverPrimitive.Root
        open={open}
        onOpenChange={handleOpenChange}
        {...props}
      >
        {children}
      </PopoverPrimitive.Root>
    </PopupOpenContext.Provider>
  );
}

const PopoverTrigger = PopoverPrimitive.Trigger;
const PopoverClose = PopoverPrimitive.Close;

function PopoverContent({
  className,
  align = "center",
  side = "bottom",
  sideOffset = 6,
  collisionPadding = 8,
  anchor,
  children,
  ...props
}: PopoverPrimitive.Popup.Props &
  Pick<
    PopoverPrimitive.Positioner.Props,
    "align" | "side" | "sideOffset" | "collisionPadding" | "anchor"
  >) {
  return (
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Positioner
        align={align}
        side={side}
        sideOffset={sideOffset}
        collisionPadding={collisionPadding}
        anchor={anchor}
        className="z-(--octop-popup-z-index,60) outline-none"
      >
        <PopoverPrimitive.Popup
          data-slot="popover-content"
          className={cn(
            "z-50 w-72 max-h-(--available-height) max-w-(--available-width) overflow-x-hidden overflow-y-auto rounded-[12px] border-0 bg-popover p-4 text-popover-foreground shadow-(--shadow-float) outline-none",
            popupMotion,
            className,
          )}
          {...props}
        >
          <PopupOpenContext.Provider value={false}>
            {children}
          </PopupOpenContext.Provider>
        </PopoverPrimitive.Popup>
      </PopoverPrimitive.Positioner>
    </PopoverPrimitive.Portal>
  );
}

export { Popover, PopoverTrigger, PopoverClose, PopoverContent };
