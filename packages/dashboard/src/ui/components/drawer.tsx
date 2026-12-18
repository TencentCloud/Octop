/* eslint-disable @typescript-eslint/no-explicit-any */
import { type CSSProperties, type ReactNode } from "react";
import {
  Sheet,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@octop/ui";

import { cn } from "../lib/utils";
import { uiText } from "../lib/locale";

export interface DrawerProps {
  open?: boolean;
  visible?: boolean;
  onClose?: (event?: unknown) => void;
  title?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  extra?: ReactNode;
  width?: number | string;
  height?: number | string;
  placement?: "left" | "right" | "top" | "bottom";
  size?: "default" | "large";
  closable?: boolean;
  mask?: boolean;
  maskClosable?: boolean;
  keyboard?: boolean;
  destroyOnClose?: boolean;
  /** antd ≥5.25 rename of `destroyOnClose`. */
  destroyOnHidden?: boolean;
  forceRender?: boolean;
  zIndex?: number;
  className?: string;
  rootClassName?: string;
  style?: CSSProperties;
  bodyStyle?: CSSProperties;
  headerStyle?: CSSProperties;
  footerStyle?: CSSProperties;
  styles?: {
    body?: CSSProperties;
    header?: CSSProperties;
    footer?: CSSProperties;
    mask?: CSSProperties;
    content?: CSSProperties;
    wrapper?: CSSProperties;
  };
  classNames?: {
    body?: string;
    header?: string;
    footer?: string;
    mask?: string;
    content?: string;
    wrapper?: string;
  };
  loading?: boolean;
  afterOpenChange?: (open: boolean) => void;
  getContainer?: unknown;
  [key: string]: any;
}

export function Drawer({
  open,
  visible,
  onClose,
  title,
  children,
  footer,
  extra,
  width = 480,
  height = 360,
  placement = "right",
  size = "default",
  closable = true,
  mask = true,
  maskClosable = true,
  keyboard = true,
  destroyOnClose = false,
  destroyOnHidden,
  forceRender = false,
  zIndex,
  className,
  rootClassName,
  style,
  bodyStyle,
  headerStyle,
  footerStyle,
  styles,
  classNames,
  loading,
  afterOpenChange,
  getContainer: _getContainer,
  ...rest
}: DrawerProps) {
  const isOpen = open ?? visible ?? false;
  void destroyOnClose;
  void destroyOnHidden;

  const resolvedWidth =
    typeof width === "number"
      ? size === "large"
        ? Math.max(width, 736)
        : width
      : width;

  return (
    <Sheet
      open={isOpen}
      disablePointerDismissal={!maskClosable}
      onOpenChange={(nextOpen, details) => {
        if (!nextOpen) {
          if (details.reason === "escape-key" && !keyboard) return;
          onClose?.();
        }
      }}
      onOpenChangeComplete={afterOpenChange}
    >
      <SheetContent
        side={placement}
        showClose={closable}
        showMask={mask}
        keepMounted={forceRender}
        backdropClassName={cn(classNames?.mask)}
        backdropStyle={{
          ...(zIndex !== undefined ? { zIndex } : undefined),
          ...styles?.mask,
        }}
        className={cn(
          "octop-drawer gap-0 sm:max-w-none",
          `octop-drawer-${placement}`,
          rootClassName,
          className,
          classNames?.content,
        )}
        style={{
          width:
            placement === "left" || placement === "right"
              ? resolvedWidth
              : "100%",
          height:
            placement === "top" || placement === "bottom" ? height : "100%",
          maxWidth: "100vw",
          ...(zIndex !== undefined ? { zIndex } : undefined),
          ...style,
          ...styles?.content,
        }}
        {...rest}
      >
        <SheetHeader
          className={cn(
            "octop-drawer-header shrink-0 flex-row items-center justify-between gap-3 border-b border-border px-6 py-4",
            closable && "pr-12",
            classNames?.header,
          )}
          style={{ ...headerStyle, ...styles?.header }}
        >
          <SheetTitle className="min-w-0 truncate text-base leading-none">
            {title}
          </SheetTitle>
          {extra ? (
            <div className="flex shrink-0 items-center gap-2">{extra}</div>
          ) : null}
        </SheetHeader>
        <div
          className={cn(
            "octop-drawer-body min-h-0 flex-1 overflow-y-auto px-6 py-4 text-sm",
            classNames?.body,
          )}
          style={{ ...bodyStyle, ...styles?.body }}
        >
          {loading ? (
            <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
              {uiText("加载中…", "Loading…")}
            </div>
          ) : (
            children
          )}
        </div>
        {footer ? (
          <SheetFooter
            className={cn(
              "octop-drawer-footer shrink-0 flex-row items-center justify-end gap-2 border-t border-border px-6 py-4",
              classNames?.footer,
            )}
            style={{ ...footerStyle, ...styles?.footer }}
          >
            {footer}
          </SheetFooter>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}

export default Drawer;
