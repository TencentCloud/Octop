/* eslint-disable @typescript-eslint/no-explicit-any */
import {
  Children,
  isValidElement,
  useRef,
  useState,
  type CSSProperties,
  type ReactElement,
  type ReactNode,
} from "react";

import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import type { Popover as PopoverPrimitive } from "@base-ui/react/popover";
import {
  Popover as ShadcnPopover,
  PopoverContent as ShadcnPopoverContent,
  PopoverTrigger as ShadcnPopoverTrigger,
} from "./popover";
import {
  Tooltip as ShadcnTooltip,
  TooltipContent as ShadcnTooltipContent,
  TooltipProvider as ShadcnTooltipProvider,
  TooltipTrigger as ShadcnTooltipTrigger,
} from "./tooltip";

import { cn } from "../lib/utils";
import { uiText } from "../lib/locale";
import { popupMotion } from "../lib/popup-motion";
import { PopupOpenContext } from "../lib/popup-open-context";
import {
  Portal,
  useDismiss,
  useFloating,
  type Placement,
} from "../lib/floating";
import { Button, type ButtonProps } from "./button";
import { LoadingIcon, TriangleAlertIcon } from "./icons";

type AntPlacement =
  | "top"
  | "topLeft"
  | "topRight"
  | "bottom"
  | "bottomLeft"
  | "bottomRight"
  | "left"
  | "leftTop"
  | "leftBottom"
  | "right"
  | "rightTop"
  | "rightBottom";

function normalizePlacement(placement: AntPlacement = "top"): {
  side: "top" | "bottom" | "left" | "right";
  align: "start" | "center" | "end";
} {
  switch (placement) {
    case "topLeft":
      return { side: "top", align: "start" };
    case "topRight":
      return { side: "top", align: "end" };
    case "bottom":
      return { side: "bottom", align: "center" };
    case "bottomLeft":
      return { side: "bottom", align: "start" };
    case "bottomRight":
      return { side: "bottom", align: "end" };
    case "left":
      return { side: "left", align: "center" };
    case "leftTop":
      return { side: "left", align: "start" };
    case "leftBottom":
      return { side: "left", align: "end" };
    case "right":
      return { side: "right", align: "center" };
    case "rightTop":
      return { side: "right", align: "start" };
    case "rightBottom":
      return { side: "right", align: "end" };
    case "top":
    default:
      return { side: "top", align: "center" };
  }
}

function normalize(placement: AntPlacement = "top"): {
  side: Placement;
  alignEnd: boolean;
} {
  switch (placement) {
    case "topLeft":
      return { side: "top", alignEnd: false };
    case "topRight":
      return { side: "top", alignEnd: true };
    case "bottomLeft":
      return { side: "bottom", alignEnd: false };
    case "bottomRight":
      return { side: "bottom", alignEnd: true };
    case "left":
    case "leftTop":
    case "leftBottom":
      return { side: "left", alignEnd: false };
    case "right":
    case "rightTop":
    case "rightBottom":
      return { side: "right", alignEnd: false };
    case "bottom":
      return { side: "bottom", alignEnd: false };
    case "top":
    default:
      return { side: "top", alignEnd: false };
  }
}

/* --------------------------------- Tooltip --------------------------------- */

export interface TooltipProps {
  title?: ReactNode;
  placement?: AntPlacement;
  mouseEnterDelay?: number;
  mouseLeaveDelay?: number;
  overlayClassName?: string;
  overlayStyle?: CSSProperties;
  overlayInnerStyle?: CSSProperties;
  color?: string;
  arrow?: boolean;
  destroyOnHidden?: boolean;
  children?: ReactNode;
  trigger?: "hover" | "click" | "focus" | Array<"hover" | "click" | "focus">;
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  disabled?: boolean;
  className?: string;
}

export function Tooltip({
  title,
  placement = "top",
  mouseEnterDelay = 0.1,
  children,
  overlayClassName,
  overlayStyle,
  overlayInnerStyle,
  color,
  open: controlledOpen,
  defaultOpen,
  onOpenChange,
  disabled,
  className,
}: TooltipProps) {
  const nodes = Children.toArray(children);
  const isCompound =
    title === undefined &&
    nodes.some(
      (node) =>
        isValidElement(node) &&
        (node.type === ShadcnTooltipTrigger ||
          node.type === ShadcnTooltipContent),
    );
  if (isCompound) {
    return (
      <ShadcnTooltip
        open={controlledOpen}
        defaultOpen={defaultOpen}
        onOpenChange={onOpenChange}
      >
        {children}
      </ShadcnTooltip>
    );
  }

  const hasTitle = title !== undefined && title !== null && title !== "";
  if (!hasTitle || disabled) {
    return <>{children}</>;
  }

  const { side, align } = normalizePlacement(placement);
  const singleChild =
    nodes.length === 1 &&
    isValidElement(nodes[0]) &&
    typeof nodes[0].type === "string"
      ? (nodes[0] as ReactElement<any>)
      : null;

  return (
    <ShadcnTooltipProvider
      delay={Math.max(0, Math.round(mouseEnterDelay * 1000))}
    >
      <ShadcnTooltip
        open={controlledOpen}
        defaultOpen={defaultOpen}
        onOpenChange={onOpenChange}
      >
        {singleChild ? (
          <ShadcnTooltipTrigger
            render={singleChild}
            className={cn("max-w-full", singleChild.props.className, className)}
          />
        ) : (
          <ShadcnTooltipTrigger
            render={
              <span className={cn("inline-flex max-w-full", className)} />
            }
          >
            {children}
          </ShadcnTooltipTrigger>
        )}
        <ShadcnTooltipContent
          side={side}
          align={align}
          sideOffset={6}
          style={{
            ...(color ? { background: color } : undefined),
            ...overlayStyle,
          }}
          className={cn("w-fit", overlayClassName)}
        >
          {overlayInnerStyle ? (
            <div style={overlayInnerStyle}>{title}</div>
          ) : (
            title
          )}
        </ShadcnTooltipContent>
      </ShadcnTooltip>
    </ShadcnTooltipProvider>
  );
}

/* --------------------------------- Popover --------------------------------- */

export interface PopoverProps {
  title?: ReactNode;
  content?: ReactNode;
  placement?: AntPlacement;
  overlayPadding?: "default" | "none";
  overlayClassName?: string;
  overlayStyle?: CSSProperties;
  overlayInnerStyle?: CSSProperties;
  arrow?: boolean;
  destroyOnHidden?: boolean;
  trigger?: "hover" | "click" | "focus" | Array<"hover" | "click" | "focus">;
  open?: boolean;
  defaultOpen?: boolean;
  modal?: boolean;
  onOpenChange?: (
    open: boolean,
    eventDetails?: PopoverPrimitive.Root.ChangeEventDetails,
  ) => void;
  disabled?: boolean;
  mouseEnterDelay?: number;
  mouseLeaveDelay?: number;
  children?: ReactNode;
  className?: string;
}

export function Popover({
  title,
  content,
  placement = "top",
  overlayPadding = "default",
  overlayClassName,
  overlayStyle,
  overlayInnerStyle,
  trigger = "hover",
  open: controlledOpen,
  defaultOpen,
  modal,
  onOpenChange,
  disabled,
  mouseEnterDelay,
  mouseLeaveDelay,
  children,
  className,
}: PopoverProps) {
  const nodes = Children.toArray(children);
  const isCompound =
    title === undefined &&
    content === undefined &&
    nodes.some(
      (node) =>
        isValidElement(node) &&
        (node.type === ShadcnPopoverTrigger ||
          node.type === ShadcnPopoverContent),
    );
  if (isCompound) {
    return (
      <ShadcnPopover
        open={disabled ? false : controlledOpen}
        defaultOpen={defaultOpen}
        modal={modal}
        onOpenChange={(next, eventDetails) => {
          if (disabled) return;
          onOpenChange?.(next, eventDetails);
        }}
      >
        {children}
      </ShadcnPopover>
    );
  }

  const triggers = Array.isArray(trigger) ? trigger : [trigger];
  const openOnHover = triggers.includes("hover");
  const { side, align } = normalizePlacement(placement);
  const singleButton =
    nodes.length === 1 && isValidElement(nodes[0]) && nodes[0].type === "button"
      ? (nodes[0] as ReactElement<any>)
      : null;

  const hoverDelay =
    mouseEnterDelay !== undefined
      ? Math.round(mouseEnterDelay * 1000)
      : undefined;
  const hoverCloseDelay =
    mouseLeaveDelay !== undefined
      ? Math.round(mouseLeaveDelay * 1000)
      : undefined;

  return (
    <ShadcnPopover
      open={disabled ? false : controlledOpen}
      defaultOpen={defaultOpen}
      modal={modal}
      onOpenChange={(next, eventDetails) => {
        if (disabled) return;
        onOpenChange?.(next, eventDetails);
      }}
    >
      {singleButton ? (
        <ShadcnPopoverTrigger
          openOnHover={openOnHover}
          delay={hoverDelay}
          closeDelay={hoverCloseDelay}
          disabled={disabled}
          render={singleButton}
          className={cn(singleButton.props.className, className)}
        />
      ) : (
        <ShadcnPopoverTrigger
          openOnHover={openOnHover}
          delay={hoverDelay}
          closeDelay={hoverCloseDelay}
          disabled={disabled}
          // Children are often already a <button> (or a tooltip around one).
          // The trigger itself is only a layout span, so it must not claim
          // native button semantics.
          nativeButton={false}
          render={
            <span
              data-slot="popover-trigger"
              className={cn("inline-flex max-w-full", className)}
            />
          }
        >
          {children}
        </ShadcnPopoverTrigger>
      )}
      <ShadcnPopoverContent
        side={side}
        align={align}
        sideOffset={8}
        style={overlayStyle}
        className={cn(
          "w-auto text-sm",
          overlayPadding === "none" ? "p-0" : "p-4",
          overlayClassName,
        )}
      >
        {title ? (
          <div className="mb-1.5 text-sm font-semibold text-foreground">
            {title}
          </div>
        ) : null}
        <div style={overlayInnerStyle}>{content}</div>
      </ShadcnPopoverContent>
    </ShadcnPopover>
  );
}

/* -------------------------------- Popconfirm -------------------------------- */

export interface PopconfirmProps {
  title?: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  onConfirm?: (event?: unknown) => void | Promise<unknown>;
  onCancel?: (event?: unknown) => void;
  okText?: ReactNode;
  cancelText?: ReactNode;
  okButtonProps?: ButtonProps;
  cancelButtonProps?: ButtonProps;
  okType?: "primary" | "default" | "dashed" | "link" | "text" | "danger";
  icon?: ReactNode;
  placement?: AntPlacement;
  disabled?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  overlayClassName?: string;
  overlayStyle?: CSSProperties;
  showCancel?: boolean;
  className?: string;
}

export function Popconfirm({
  title,
  description,
  children,
  onConfirm,
  onCancel,
  okText = uiText("确定", "OK"),
  cancelText = uiText("取消", "Cancel"),
  okButtonProps,
  cancelButtonProps,
  okType = "primary",
  icon,
  placement = "top",
  disabled,
  open: controlledOpen,
  onOpenChange,
  overlayClassName,
  overlayStyle,
  showCancel = true,
  className,
}: PopconfirmProps) {
  const [innerOpen, setInnerOpen] = useState(false);
  const open = controlledOpen ?? innerOpen;
  const anchorRef = useRef<HTMLSpanElement>(null);
  const [busy, setBusy] = useState(false);
  const setOpen = (next: boolean) => {
    if (controlledOpen === undefined) setInnerOpen(next);
    onOpenChange?.(next);
  };
  const { side, alignEnd } = normalize(placement);
  const { surfaceRef, style } = useFloating(anchorRef, open, {
    placement: side,
    offset: 10,
    alignEnd,
  });
  useDismiss([anchorRef, surfaceRef], () => setOpen(false), open);

  const handleConfirm = async () => {
    const result = onConfirm?.();
    if (result && typeof (result as Promise<unknown>).then === "function") {
      setBusy(true);
      try {
        await result;
        setOpen(false);
      } finally {
        setBusy(false);
      }
    } else {
      setOpen(false);
    }
  };

  return (
    <PopupOpenContext.Provider value={open}>
      <span
        ref={anchorRef}
        className={cn("inline-flex max-w-full", className)}
        onClick={() => {
          if (disabled) return;
          setOpen(true);
        }}
      >
        {children}
      </span>
      {open ? (
        <Portal>
          <PopupOpenContext.Provider value={false}>
            <div
              ref={surfaceRef}
              role="alertdialog"
              style={{ ...style, ...overlayStyle }}
              className={cn(
                "w-[min(300px,calc(100vw-24px))] rounded-md border border-border bg-popover p-4 text-popover-foreground shadow-md outline-none animate-in",
                overlayClassName,
              )}
            >
              <div className="flex gap-2">
                {icon ?? (
                  <TriangleAlertIcon className="mt-0.5 size-4 shrink-0 text-warning" />
                )}
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium leading-5 text-foreground">
                    {title}
                  </div>
                  {description ? (
                    <div className="mt-1 text-xs leading-4.5 text-muted-foreground">
                      {description}
                    </div>
                  ) : null}
                </div>
              </div>
              <div className="mt-3 flex justify-end gap-2">
                {showCancel ? (
                  <Button
                    size="small"
                    onClick={() => {
                      onCancel?.();
                      setOpen(false);
                    }}
                    {...cancelButtonProps}
                  >
                    {cancelText}
                  </Button>
                ) : null}
                <Button
                  size="small"
                  type={okType === "danger" ? "primary" : okType}
                  danger={okType === "danger"}
                  loading={busy}
                  onClick={() => void handleConfirm()}
                  {...okButtonProps}
                >
                  {okText}
                </Button>
              </div>
            </div>
          </PopupOpenContext.Provider>
        </Portal>
      ) : null}
    </PopupOpenContext.Provider>
  );
}

/* --------------------------------- Dropdown -------------------------------- */

export interface MenuItemType {
  key?: string | number;
  label?: ReactNode;
  icon?: ReactNode;
  danger?: boolean;
  disabled?: boolean;
  type?: "item" | "divider" | "group";
  children?: MenuItemType[];
  onClick?: (info: {
    key: string | number;
    keyPath?: Array<string | number>;
    domEvent: React.MouseEvent;
    item?: MenuItemType;
  }) => void;
  [key: string]: any;
}

export interface MenuProps {
  items?: MenuItemType[];
  onClick?: (info: {
    key: string;
    keyPath: string[];
    domEvent: React.MouseEvent;
    item: MenuItemType;
  }) => void;
  selectedKeys?: string[];
  className?: string;
  style?: CSSProperties;
  mode?: string;
  selectable?: boolean;
}

export interface DropdownProps {
  menu?: MenuProps;
  overlay?: ReactNode;
  dropdownRender?: (menu: ReactNode) => ReactNode;
  children?: ReactNode;
  trigger?: Array<"click" | "hover" | "contextMenu"> | "click" | "hover";
  placement?: AntPlacement;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  overlayClassName?: string;
  overlayStyle?: CSSProperties;
  disabled?: boolean;
  arrow?: boolean;
  destroyOnHidden?: boolean;
  className?: string;
}

export function Dropdown({
  menu,
  overlay,
  dropdownRender,
  children,
  trigger = ["hover"],
  placement = "bottomLeft",
  open: controlledOpen,
  onOpenChange,
  overlayClassName,
  overlayStyle,
  disabled,
  className,
}: DropdownProps) {
  const [innerOpen, setInnerOpen] = useState(false);
  const isControlled = controlledOpen !== undefined;
  const open = disabled ? false : isControlled ? controlledOpen : innerOpen;
  const nodes = Children.toArray(children);
  const singleButton =
    nodes.length === 1 && isValidElement(nodes[0]) && nodes[0].type === "button"
      ? (nodes[0] as ReactElement<any>)
      : null;

  const triggers = Array.isArray(trigger) ? trigger : [trigger];
  const openOnHover = triggers.includes("hover");
  const { side, align } = normalizePlacement(placement);

  const { zIndex: overlayZIndex, ...restOverlayStyle } = overlayStyle ?? {};
  const { zIndex: menuZIndex, ...restMenuStyle } = menu?.style ?? {};
  const positionerZIndex = overlayZIndex ?? menuZIndex;
  const hasPopupStyle =
    Object.keys(restMenuStyle).length > 0 ||
    Object.keys(restOverlayStyle).length > 0;
  const popupStyle = hasPopupStyle
    ? { ...restMenuStyle, ...restOverlayStyle }
    : undefined;

  const handleItem = (
    item: MenuItemType,
    keyPath: string[],
    event: React.MouseEvent,
  ) => {
    if (item.disabled) return;
    menu?.onClick?.({
      key: String(item.key ?? ""),
      keyPath,
      domEvent: event,
      item,
    });
    item.onClick?.({
      key: item.key ?? "",
      keyPath,
      domEvent: event,
      item,
    });
  };

  const renderItems = (
    items: MenuItemType[],
    keyPath: string[] = [],
  ): ReactNode =>
    items.map((item, index) => {
      const key = String(item.key ?? index);
      const nextPath = [...keyPath, key];
      if (item.type === "divider") {
        return (
          <MenuPrimitive.Separator
            key={`divider-${key}`}
            data-slot="menu-separator"
            className="-mx-1 my-1 h-px bg-border"
          />
        );
      }
      if (item.type === "group") {
        return (
          <MenuPrimitive.Group key={`group-${key}`} className="pb-1">
            <MenuPrimitive.GroupLabel className="px-2 py-1.5 text-xs font-medium text-muted-foreground">
              {item.label}
            </MenuPrimitive.GroupLabel>
            {renderItems(item.children ?? [], nextPath)}
          </MenuPrimitive.Group>
        );
      }
      if (item.children && item.children.length > 0) {
        return (
          <div key={key} className="py-0.5">
            <div className="flex items-center gap-2 px-2 py-1 text-xs text-muted-foreground">
              {item.icon}
              {item.label}
            </div>
            <div className="pl-3">{renderItems(item.children, nextPath)}</div>
          </div>
        );
      }
      const selected = menu?.selectedKeys?.includes(key);
      return (
        <MenuPrimitive.Item
          key={key}
          data-slot="menu-item"
          disabled={Boolean(item.disabled)}
          title={typeof item.title === "string" ? item.title : undefined}
          onClick={(event) => handleItem(item, nextPath, event)}
          className={cn(
            "flex w-full cursor-pointer select-none items-center gap-2 rounded-[8px] px-2.5 py-1.5 text-left text-[13px] leading-4 text-foreground outline-none transition-colors duration-120 data-highlighted:bg-accent data-highlighted:text-accent-foreground data-disabled:pointer-events-none data-disabled:opacity-50",
            item.danger &&
              "text-destructive data-highlighted:bg-destructive/10 data-highlighted:text-destructive",
            selected && "bg-accent/60 font-medium text-foreground",
          )}
        >
          {item.icon ? (
            <span className="flex shrink-0 items-center [&_svg]:size-4">
              {item.icon}
            </span>
          ) : null}
          <span className="min-w-0 flex-1 truncate">{item.label}</span>
        </MenuPrimitive.Item>
      );
    });

  const menuNode = overlay ?? (menu?.items ? renderItems(menu.items) : null);

  return (
    <PopupOpenContext.Provider value={open}>
      <MenuPrimitive.Root
        open={open}
        onOpenChange={(next) => {
          if (disabled) return;
          if (!isControlled) setInnerOpen(next);
          onOpenChange?.(next);
        }}
        modal={false}
      >
        {singleButton ? (
          <MenuPrimitive.Trigger
            openOnHover={openOnHover}
            disabled={disabled}
            render={singleButton}
            className={cn(singleButton.props.className, className)}
          />
        ) : (
          <MenuPrimitive.Trigger
            openOnHover={openOnHover}
            disabled={disabled}
            nativeButton={false}
            render={
              <span
                data-slot="dropdown-trigger"
                className={cn("inline-flex max-w-full", className)}
              />
            }
          >
            {children}
          </MenuPrimitive.Trigger>
        )}
        <MenuPrimitive.Portal>
          <MenuPrimitive.Positioner
            side={side}
            sideOffset={6}
            align={align}
            collisionPadding={8}
            style={
              positionerZIndex !== undefined
                ? { zIndex: positionerZIndex }
                : undefined
            }
            className="z-(--octop-popup-z-index,1200) outline-none"
          >
            <MenuPrimitive.Popup
              data-slot="menu-content"
              style={popupStyle}
              className={cn(
                "min-w-44 max-h-(--available-height) max-w-(--available-width) overflow-x-hidden overflow-y-auto rounded-[12px] border-0 bg-popover p-1 text-popover-foreground shadow-(--shadow-float) outline-none",
                popupMotion,
                menu?.className,
                overlayClassName,
              )}
            >
              <PopupOpenContext.Provider value={false}>
                {dropdownRender ? dropdownRender(menuNode) : menuNode}
              </PopupOpenContext.Provider>
            </MenuPrimitive.Popup>
          </MenuPrimitive.Positioner>
        </MenuPrimitive.Portal>
      </MenuPrimitive.Root>
    </PopupOpenContext.Provider>
  );
}

/* ------------------------------- misc helpers ------------------------------ */

export function SpinWrapper({ children }: { children: ReactNode }) {
  return <>{children}</>;
}

export function DropdownLoading() {
  return <LoadingIcon className="size-4 animate-spin" />;
}
