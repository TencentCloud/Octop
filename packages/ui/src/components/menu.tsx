import { useState } from "react";
import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import { ChevronRight } from "lucide-react";

import { popupMotion } from "../lib/popup-motion";
import { PopupOpenContext } from "../lib/popup-open-context";
import { cn } from "../lib/utils";

function Menu({
  open: controlledOpen,
  defaultOpen = false,
  onOpenChange,
  children,
  ...props
}: MenuPrimitive.Root.Props) {
  const [innerOpen, setInnerOpen] = useState(defaultOpen);
  const isControlled = controlledOpen !== undefined;
  const open = isControlled ? controlledOpen : innerOpen;

  const handleOpenChange: MenuPrimitive.Root.Props["onOpenChange"] = (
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
      <MenuPrimitive.Root
        open={open}
        onOpenChange={handleOpenChange}
        {...props}
      >
        {children}
      </MenuPrimitive.Root>
    </PopupOpenContext.Provider>
  );
}

const MenuTrigger = MenuPrimitive.Trigger;
const MenuSub = MenuPrimitive.SubmenuRoot;

function MenuContent({
  className,
  side = "bottom",
  sideOffset = 6,
  align = "end",
  anchor,
  collisionPadding = 8,
  ...props
}: MenuPrimitive.Popup.Props & {
  side?: "top" | "bottom" | "left" | "right";
  sideOffset?: number;
  align?: "start" | "center" | "end";
  anchor?: MenuPrimitive.Positioner.Props["anchor"];
  collisionPadding?: MenuPrimitive.Positioner.Props["collisionPadding"];
}) {
  return (
    <MenuPrimitive.Portal>
      <MenuPrimitive.Positioner
        side={side}
        sideOffset={sideOffset}
        align={align}
        anchor={anchor}
        collisionPadding={collisionPadding}
        className="z-(--octop-popup-z-index,60) outline-none"
      >
        <MenuPrimitive.Popup
          data-slot="menu-content"
          className={cn(
            "min-w-32 max-h-(--available-height) max-w-(--available-width) overflow-x-hidden overflow-y-auto rounded-[12px] border-0 bg-popover p-1 text-popover-foreground shadow-(--shadow-float) outline-none",
            popupMotion,
            className,
          )}
          {...props}
        >
          <PopupOpenContext.Provider value={false}>
            {props.children}
          </PopupOpenContext.Provider>
        </MenuPrimitive.Popup>
      </MenuPrimitive.Positioner>
    </MenuPrimitive.Portal>
  );
}

function MenuItem({ className, ...props }: MenuPrimitive.Item.Props) {
  return (
    <MenuPrimitive.Item
      data-slot="menu-item"
      className={cn(
        "flex w-full cursor-pointer select-none items-center gap-2 rounded-[8px] px-2.5 py-1.5 text-[13px] leading-4 text-foreground outline-none transition-colors duration-120 data-highlighted:bg-accent data-highlighted:text-accent-foreground data-disabled:pointer-events-none data-disabled:opacity-50",
        className,
      )}
      {...props}
    />
  );
}

function MenuSubTrigger({
  className,
  showChevron = true,
  children,
  ...props
}: MenuPrimitive.SubmenuTrigger.Props & {
  showChevron?: boolean;
}) {
  return (
    <MenuPrimitive.SubmenuTrigger
      data-slot="menu-sub-trigger"
      className={cn(
        "flex w-full cursor-pointer select-none items-center gap-2 rounded-[8px] px-2.5 py-1.5 text-[13px] leading-4 text-foreground outline-none transition-colors duration-120 data-highlighted:bg-accent data-highlighted:text-accent-foreground data-popup-open:bg-accent data-popup-open:text-accent-foreground data-disabled:pointer-events-none data-disabled:opacity-50 [&>:first-child]:mr-auto",
        className,
      )}
      {...props}
    >
      {children}
      {showChevron ? (
        <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
      ) : null}
    </MenuPrimitive.SubmenuTrigger>
  );
}

function MenuSubContent({
  className,
  side = "right",
  sideOffset = 8,
  align = "start",
  collisionPadding = 8,
  ...props
}: MenuPrimitive.Popup.Props & {
  side?: "top" | "bottom" | "left" | "right";
  sideOffset?: number;
  align?: "start" | "center" | "end";
  collisionPadding?: MenuPrimitive.Positioner.Props["collisionPadding"];
}) {
  return (
    <MenuPrimitive.Portal>
      <MenuPrimitive.Positioner
        side={side}
        sideOffset={sideOffset}
        align={align}
        collisionPadding={collisionPadding}
        className="z-(--octop-popup-z-index,60) outline-none"
      >
        <MenuPrimitive.Popup
          data-slot="menu-sub-content"
          className={cn(
            "min-w-32 max-h-(--available-height) max-w-(--available-width) overflow-x-hidden overflow-y-auto rounded-[12px] border-0 bg-popover p-1 text-popover-foreground shadow-(--shadow-float) outline-none",
            popupMotion,
            className,
          )}
          {...props}
        >
          <PopupOpenContext.Provider value={false}>
            {props.children}
          </PopupOpenContext.Provider>
        </MenuPrimitive.Popup>
      </MenuPrimitive.Positioner>
    </MenuPrimitive.Portal>
  );
}

function MenuSeparator({ className, ...props }: MenuPrimitive.Separator.Props) {
  return (
    <MenuPrimitive.Separator
      data-slot="menu-separator"
      className={cn("-mx-1 my-1 h-px bg-border", className)}
      {...props}
    />
  );
}

export {
  Menu,
  MenuTrigger,
  MenuContent,
  MenuItem,
  MenuSub,
  MenuSubTrigger,
  MenuSubContent,
  MenuSeparator,
};
