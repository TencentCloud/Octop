import * as React from "react";
import { Toast as ToastPrimitive } from "@base-ui/react/toast";
import {
  CircleAlert,
  CircleCheck,
  Info,
  Loader2,
  TriangleAlert,
  X,
} from "lucide-react";

import { cn } from "../lib/utils";

export type ToastType =
  | "default"
  | "success"
  | "info"
  | "warning"
  | "error"
  | "loading";

export type ToastPosition = "top-center" | "bottom-right";

export interface ToastData {
  icon?: React.ReactNode;
  action?: React.ReactNode;
  closable?: boolean;
  className?: string;
  style?: React.CSSProperties;
  onClick?: () => void;
}

export const toastManager = ToastPrimitive.createToastManager();

export const cornerToastManager = ToastPrimitive.createToastManager();

const toastTypeIcon: Record<Exclude<ToastType, "default">, React.ReactNode> = {
  success: <CircleCheck className="size-4 text-success" />,
  info: <Info className="size-4 text-info" />,
  warning: <TriangleAlert className="size-4 text-warning" />,
  error: <CircleAlert className="size-4 text-destructive" />,
  loading: <Loader2 className="size-4 animate-spin text-muted-foreground" />,
};

function ToastList({ position }: { position: ToastPosition }) {
  const { toasts } = ToastPrimitive.useToastManager();
  const isTop = position === "top-center";

  return toasts.map((toast) => {
    const data = (toast.data ?? {}) as ToastData;
    const type = (toast.type as ToastType | undefined) ?? "default";
    const icon =
      data.icon !== undefined
        ? data.icon
        : type !== "default"
          ? toastTypeIcon[type]
          : null;
    const closable = data.closable ?? !isTop;
    const isRich = Boolean(toast.description || data.action);

    return (
      <ToastPrimitive.Root
        key={toast.id}
        toast={toast}
        swipeDirection={isTop ? ["up", "right"] : ["down", "right"]}
        onClick={data.onClick}
        style={data.style}
        data-slot="toast"
        className={cn(
          "group pointer-events-auto absolute select-none border-0 bg-popover text-popover-foreground shadow-[var(--shadow-float)]",
          isRich ? "rounded-[14px]" : "rounded-full",
          "transition-[transform,opacity,height] duration-[340ms] ease-[var(--octop-ease)] motion-reduce:transition-none",
          "z-[calc(1000-var(--toast-index))]",
          "h-[var(--toast-height)]",
          "data-[limited]:pointer-events-none data-[limited]:opacity-0",
          "data-[ending-style]:opacity-0",
          "data-[swiping]:transition-none",
          isTop
            ? [
                "top-0 left-1/2 origin-top",
                isRich
                  ? "w-[min(360px,calc(100vw-32px))]"
                  : "w-max max-w-[min(420px,calc(100vw-32px))]",
                "[--gap:0.5rem]",
                "[--peek:0.5rem]",
                "[--scale:calc(max(0,1-(var(--toast-index)*0.06)))]",
                "[--offset-y:calc(var(--toast-offset-y)+(var(--toast-index)*var(--gap))+var(--toast-swipe-movement-y))]",
                "[transform:translateX(calc(-50%+var(--toast-swipe-movement-x)))_translateY(calc(var(--toast-swipe-movement-y)+(var(--toast-index)*var(--peek))))_scale(var(--scale))]",
                "data-[expanded]:[transform:translateX(calc(-50%+var(--toast-swipe-movement-x)))_translateY(var(--offset-y))_scale(1)]",
                "data-[starting-style]:[transform:translateX(-50%)_translateY(-150%)] data-[starting-style]:opacity-0",
                "data-[ending-style]:[transform:translateX(-50%)_translateY(-150%)]",
                "data-[ending-style]:data-[swipe-direction=right]:[transform:translateX(calc(-50%+var(--toast-swipe-movement-x)+150%))_translateY(var(--offset-y))]",
              ]
            : [
                "right-0 bottom-0 w-full origin-bottom",
                "[--gap:0.625rem]",
                "[--peek:0.625rem]",
                "[--scale:calc(max(0,1-(var(--toast-index)*0.06)))]",
                "[--offset-y:calc(var(--toast-offset-y)*-1+(var(--toast-index)*var(--gap)*-1)+var(--toast-swipe-movement-y))]",
                "[transform:translateX(var(--toast-swipe-movement-x))_translateY(calc(var(--toast-swipe-movement-y)-(var(--toast-index)*var(--peek))))_scale(var(--scale))]",
                "data-[expanded]:[transform:translateX(var(--toast-swipe-movement-x))_translateY(var(--offset-y))_scale(1)]",
                "data-[starting-style]:[transform:translateY(150%)] data-[starting-style]:opacity-0",
                "data-[ending-style]:[transform:translateY(150%)]",
                "data-[ending-style]:data-[swipe-direction=right]:[transform:translateX(calc(var(--toast-swipe-movement-x)+150%))_translateY(var(--offset-y))]",
              ],
          "after:absolute after:left-0 after:w-full after:content-['']",
          isTop
            ? "after:top-full after:h-[calc(var(--gap)+1px)]"
            : "after:bottom-full after:h-[calc(var(--gap)+1px)]",
          data.className,
        )}
      >
        <ToastPrimitive.Content
          data-slot="toast-content"
          className={cn(
            "flex gap-2 text-sm leading-5 transition-opacity duration-200",
            isRich ? "items-start px-4 py-3" : "items-center px-3.5 py-2",
            "data-[behind]:pointer-events-none data-[behind]:opacity-0",
            "data-[expanded]:pointer-events-auto data-[expanded]:opacity-100",
          )}
        >
          {icon ? (
            <span
              key={type}
              className={cn(
                "octop-pop-in flex shrink-0 items-center justify-center [&_svg]:block",
                isRich && "mt-0.5",
              )}
            >
              {icon}
            </span>
          ) : null}
          <div className="min-w-0 flex-1">
            {toast.title ? (
              <ToastPrimitive.Title
                data-slot="toast-title"
                className="m-0 text-sm font-medium leading-5 text-popover-foreground"
              />
            ) : null}
            {toast.description ? (
              <ToastPrimitive.Description
                data-slot="toast-description"
                className="m-0 mt-0.5 text-xs leading-4 text-muted-foreground"
              />
            ) : null}
            {data.action ? <div className="mt-2">{data.action}</div> : null}
          </div>
          {closable ? (
            <ToastPrimitive.Close
              aria-label="Close"
              data-slot="toast-close"
              onClick={(event) => event.stopPropagation()}
              className="flex size-5 shrink-0 items-center justify-center rounded-sm text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground"
            >
              <X className="size-3.5" />
            </ToastPrimitive.Close>
          ) : null}
        </ToastPrimitive.Content>
      </ToastPrimitive.Root>
    );
  });
}

export interface ToasterProps {
  position?: ToastPosition;
  manager?: ReturnType<typeof ToastPrimitive.createToastManager>;
  limit?: number;
  timeout?: number;
  className?: string;
  style?: React.CSSProperties;
}

function Toaster({
  position = "bottom-right",
  manager = toastManager,
  limit = 4,
  timeout = 3000,
  className,
  style,
}: ToasterProps) {
  const isTop = position === "top-center";

  return (
    <ToastPrimitive.Provider
      toastManager={manager}
      limit={limit}
      timeout={timeout}
    >
      <ToastPrimitive.Portal>
        <ToastPrimitive.Viewport
          data-slot="toast-viewport"
          style={style}
          className={cn(
            "pointer-events-none fixed z-[2000] outline-none",
            isTop
              ? "inset-x-0 top-3 mx-auto flex w-[min(420px,calc(100vw-32px))] justify-center"
              : "right-4 bottom-4 w-[min(360px,calc(100vw-32px))]",
            className,
          )}
        >
          <ToastList position={position} />
        </ToastPrimitive.Viewport>
      </ToastPrimitive.Portal>
    </ToastPrimitive.Provider>
  );
}

export { Toaster };
