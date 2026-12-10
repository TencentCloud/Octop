import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import { ChevronRight } from "lucide-react";

import { cn } from "../lib/utils";

const Menu = MenuPrimitive.Root;
const MenuTrigger = MenuPrimitive.Trigger;
const MenuSub = MenuPrimitive.SubmenuRoot;

// Tailwind 4 keeps scale/translate off `transform`. Transitioning only
// `transform` makes those utilities snap. Scale from the positioner's
// anchor origin so open and close use the same motion.
const menuPopupMotion =
  "origin-[var(--transform-origin)] scale-100 transition-[opacity,scale] duration-150 ease-[var(--octop-ease)] data-[starting-style]:scale-[0.96] data-[starting-style]:opacity-0 data-[ending-style]:scale-[0.96] data-[ending-style]:opacity-0 data-[instant]:transition-none motion-reduce:transition-none";

function MenuContent({
  className,
  side = "bottom",
  sideOffset = 6,
  align = "end",
  ...props
}: MenuPrimitive.Popup.Props & {
  side?: "top" | "bottom" | "left" | "right";
  sideOffset?: number;
  align?: "start" | "center" | "end";
}) {
  return (
    <MenuPrimitive.Portal>
      <MenuPrimitive.Positioner
        side={side}
        sideOffset={sideOffset}
        align={align}
        className="z-[var(--octop-popup-z-index,60)] outline-none"
      >
        <MenuPrimitive.Popup
          data-slot="menu-content"
          className={cn(
            "min-w-[8rem] rounded-[12px] border-0 bg-popover p-1 text-popover-foreground shadow-[var(--shadow-float)] outline-none",
            menuPopupMotion,
            className,
          )}
          {...props}
        />
      </MenuPrimitive.Positioner>
    </MenuPrimitive.Portal>
  );
}

function MenuItem({ className, ...props }: MenuPrimitive.Item.Props) {
  return (
    <MenuPrimitive.Item
      data-slot="menu-item"
      className={cn(
        "flex w-full cursor-pointer select-none items-center gap-2 rounded-[8px] px-2.5 py-1.5 text-[13px] text-foreground outline-none transition-colors duration-[120ms] data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground data-[disabled]:pointer-events-none data-[disabled]:opacity-50",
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
        "flex w-full cursor-pointer select-none items-center gap-2 rounded-[8px] px-2.5 py-1.5 text-[13px] text-foreground outline-none transition-colors duration-[120ms] data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground data-[popup-open]:bg-accent data-[popup-open]:text-accent-foreground data-[disabled]:pointer-events-none data-[disabled]:opacity-50",
        className,
      )}
      {...props}
    >
      {children}
      {showChevron ? (
        <ChevronRight className="ml-auto size-4 shrink-0 text-muted-foreground" />
      ) : null}
    </MenuPrimitive.SubmenuTrigger>
  );
}

function MenuSubContent({
  className,
  side = "right",
  sideOffset = 8,
  align = "start",
  ...props
}: MenuPrimitive.Popup.Props & {
  side?: "top" | "bottom" | "left" | "right";
  sideOffset?: number;
  align?: "start" | "center" | "end";
}) {
  return (
    <MenuPrimitive.Portal>
      <MenuPrimitive.Positioner
        side={side}
        sideOffset={sideOffset}
        align={align}
        className="z-[var(--octop-popup-z-index,60)] outline-none"
      >
        <MenuPrimitive.Popup
          data-slot="menu-sub-content"
          className={cn(
            "min-w-[8rem] rounded-[12px] border-0 bg-popover p-1 text-popover-foreground shadow-[var(--shadow-float)] outline-none",
            menuPopupMotion,
            className,
          )}
          {...props}
        />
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
