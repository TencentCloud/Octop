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

const toastTitleTone: Record<ToastType, string> = {
  default: "text-popover-foreground",
  loading: "text-popover-foreground",
  info: "text-info-foreground",
  success: "text-success-foreground",
  warning: "text-warning-foreground",
  error: "text-destructive-foreground",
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
    const closable = data.closable ?? true;
    const isRich = Boolean(toast.description || data.action);

    if (isTop) {
      return (
        <ToastPrimitive.Root
          key={toast.id}
          toast={toast}
          swipeDirection={["up", "right"]}
          onClick={data.onClick}
          style={data.style}
          data-slot="toast"
          className={cn(
            "group pointer-events-auto absolute inset-x-0 top-0 origin-top select-none rounded-[min(32px,var(--radius-3xl,24px))] bg-popover text-popover-foreground shadow-[var(--shadow-float)] ring-1 ring-border/60",
            "transition-[transform,opacity,height] duration-[350ms] ease-[var(--octop-ease)] motion-reduce:transition-none",
            "z-[calc(1000-var(--toast-index))]",
            "h-[var(--toast-frontmost-height,var(--toast-height))] data-[expanded]:h-[var(--toast-height)]",
            "data-[limited]:pointer-events-none data-[limited]:opacity-0",
            "data-[ending-style]:opacity-0",
            "data-[swiping]:transition-none",
            "[--gap:0.75rem]",
            "[--peek:0.75rem]",
            "[--scale:calc(max(0,1-(var(--toast-index)*0.05)))]",
            "[--offset-y:calc(var(--toast-offset-y)+(var(--toast-index)*var(--gap))+var(--toast-swipe-movement-y))]",
            "[transform:translateX(var(--toast-swipe-movement-x))_translateY(calc(var(--toast-swipe-movement-y)+(var(--toast-index)*var(--peek))))_scale(var(--scale))]",
            "data-[expanded]:[transform:translateX(var(--toast-swipe-movement-x))_translateY(var(--offset-y))_scale(1)]",
            "data-[starting-style]:[transform:translateY(-100%)] data-[starting-style]:opacity-0",
            "data-[ending-style]:[transform:translateY(-100%)]",
            "data-[ending-style]:data-[swipe-direction=right]:[transform:translateX(calc(var(--toast-swipe-movement-x)+150%))_translateY(var(--offset-y))]",
            "after:absolute after:top-full after:left-0 after:h-[calc(var(--gap)+1px)] after:w-full after:content-['']",
            data.className,
          )}
        >
          <ToastPrimitive.Content
            data-slot="toast-content"
            className={cn(
              "grid items-start justify-start gap-y-2 px-4 py-3 text-sm leading-5 transition-opacity duration-200 sm:gap-y-0",
              icon
                ? "grid-cols-[auto_minmax(0,1fr)] gap-x-1.5 sm:grid-cols-[auto_minmax(0,1fr)_auto]"
                : "grid-cols-1 sm:grid-cols-[minmax(0,1fr)_auto]",
              "data-[behind]:pointer-events-none data-[behind]:opacity-0",
              "data-[expanded]:pointer-events-auto data-[expanded]:opacity-100",
            )}
          >
            {icon ? (
              <span
                key={type}
                data-slot="toast-indicator"
                className="octop-pop-in col-start-1 row-start-1 flex shrink-0 items-center justify-center p-1 select-none [&_svg]:block"
              >
                {icon}
              </span>
            ) : null}
            <div
              className={cn(
                "row-start-1 flex min-w-0 flex-col items-start self-center",
                icon ? "col-start-2" : "col-start-1",
              )}
            >
              {toast.title ? (
                <ToastPrimitive.Title
                  data-slot="toast-title"
                  className={cn(
                    "m-0 text-sm font-medium leading-5",
                    toastTitleTone[type],
                  )}
                />
              ) : null}
              {toast.description ? (
                <ToastPrimitive.Description
                  data-slot="toast-description"
                  className="m-0 text-sm leading-5 text-muted-foreground"
                />
              ) : null}
            </div>
            {data.action ? (
              <div
                data-slot="toast-action"
                className={cn(
                  "row-start-2 justify-self-start sm:row-start-1 sm:self-center",
                  icon
                    ? "col-start-2 sm:col-start-3"
                    : "col-start-1 sm:col-start-2",
                )}
              >
                {data.action}
              </div>
            ) : null}
          </ToastPrimitive.Content>
          {closable ? (
            <ToastPrimitive.Close
              aria-label="Close"
              data-slot="toast-close"
              onClick={(event) => event.stopPropagation()}
              className={cn(
                "pointer-events-none absolute -top-1 -right-1 z-10 flex size-5 items-center justify-center rounded-full border border-border bg-popover text-muted-foreground opacity-0 shadow-xs transition-[opacity,background-color,color] duration-150",
                "hover:bg-accent hover:text-accent-foreground",
                "group-hover:pointer-events-auto group-hover:opacity-100",
                "group-data-[ending-style]:pointer-events-none group-data-[ending-style]:opacity-0",
              )}
            >
              <X className="size-3" />
            </ToastPrimitive.Close>
          ) : null}
        </ToastPrimitive.Root>
      );
    }

    return (
      <ToastPrimitive.Root
        key={toast.id}
        toast={toast}
        swipeDirection={["down", "right"]}
        onClick={data.onClick}
        style={data.style}
        data-slot="toast"
        className={cn(
          "group pointer-events-auto absolute right-0 bottom-0 w-full origin-bottom select-none border-0 bg-popover text-popover-foreground shadow-[var(--shadow-float)]",
          isRich ? "rounded-[14px]" : "rounded-full",
          "transition-[transform,opacity,height] duration-[340ms] ease-[var(--octop-ease)] motion-reduce:transition-none",
          "z-[calc(1000-var(--toast-index))]",
          "h-[var(--toast-height)]",
          "data-[limited]:pointer-events-none data-[limited]:opacity-0",
          "data-[ending-style]:opacity-0",
          "data-[swiping]:transition-none",
          "[--gap:0.625rem]",
          "[--peek:0.625rem]",
          "[--scale:calc(max(0,1-(var(--toast-index)*0.06)))]",
          "[--offset-y:calc(var(--toast-offset-y)*-1+(var(--toast-index)*var(--gap)*-1)+var(--toast-swipe-movement-y))]",
          "[transform:translateX(var(--toast-swipe-movement-x))_translateY(calc(var(--toast-swipe-movement-y)-(var(--toast-index)*var(--peek))))_scale(var(--scale))]",
          "data-[expanded]:[transform:translateX(var(--toast-swipe-movement-x))_translateY(var(--offset-y))_scale(1)]",
          "data-[starting-style]:[transform:translateY(150%)] data-[starting-style]:opacity-0",
          "data-[ending-style]:[transform:translateY(150%)]",
          "data-[ending-style]:data-[swipe-direction=right]:[transform:translateX(calc(var(--toast-swipe-movement-x)+150%))_translateY(var(--offset-y))]",
          "after:absolute after:bottom-full after:left-0 after:h-[calc(var(--gap)+1px)] after:w-full after:content-['']",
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
              ? "top-4 left-1/2 w-[min(460px,calc(100vw-2rem))] -translate-x-1/2"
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
