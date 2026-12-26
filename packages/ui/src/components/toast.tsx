/* eslint-disable @typescript-eslint/no-explicit-any */
import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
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
            "group pointer-events-auto absolute top-0 left-0 right-0 mx-auto w-max max-w-full origin-top select-none rounded-[min(32px,var(--radius-3xl,24px))] bg-popover text-popover-foreground shadow-(--shadow-float) ring-1 ring-border/60",
            "transition-[transform,opacity,height] duration-350 ease-(--octop-ease) motion-reduce:transition-none",
            "z-[calc(1000-var(--toast-index))]",
            "h-(--toast-frontmost-height,var(--toast-height)) data-expanded:h-(--toast-height)",
            "data-limited:pointer-events-none data-limited:opacity-0",
            "data-ending-style:opacity-0",
            "data-swiping:transition-none",
            "[--gap:0.75rem]",
            "[--peek:0.75rem]",
            "[--scale:calc(max(0,1-(var(--toast-index)*0.05)))]",
            "[--offset-y:calc(var(--toast-offset-y)+(var(--toast-index)*var(--gap))+var(--toast-swipe-movement-y))]",
            "[transform:translateX(var(--toast-swipe-movement-x))_translateY(calc(var(--toast-swipe-movement-y)+(var(--toast-index)*var(--peek))))_scale(var(--scale))]",
            "data-[expanded]:[transform:translateX(var(--toast-swipe-movement-x))_translateY(var(--offset-y))_scale(1)]",
            "data-[starting-style]:[transform:translateY(-100%)] data-starting-style:opacity-0",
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
              "data-behind:pointer-events-none data-behind:opacity-0",
              "data-expanded:pointer-events-auto data-expanded:opacity-100",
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
                  className="m-0 text-sm font-medium leading-5 text-popover-foreground"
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
                "group-data-ending-style:pointer-events-none group-data-ending-style:opacity-0",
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
          "group pointer-events-auto absolute right-0 bottom-0 w-full origin-bottom select-none border-0 bg-popover text-popover-foreground shadow-(--shadow-float)",
          isRich ? "rounded-[14px]" : "rounded-full",
          "transition-[transform,opacity,height] duration-340 ease-(--octop-ease) motion-reduce:transition-none",
          "z-[calc(1000-var(--toast-index))]",
          "h-(--toast-height)",
          "data-limited:pointer-events-none data-limited:opacity-0",
          "data-ending-style:opacity-0",
          "data-swiping:transition-none",
          "[--gap:0.625rem]",
          "[--peek:0.625rem]",
          "[--scale:calc(max(0,1-(var(--toast-index)*0.06)))]",
          "[--offset-y:calc(var(--toast-offset-y)*-1+(var(--toast-index)*var(--gap)*-1)+var(--toast-swipe-movement-y))]",
          "[transform:translateX(var(--toast-swipe-movement-x))_translateY(calc(var(--toast-swipe-movement-y)-(var(--toast-index)*var(--peek))))_scale(var(--scale))]",
          "data-[expanded]:[transform:translateX(var(--toast-swipe-movement-x))_translateY(var(--offset-y))_scale(1)]",
          "data-[starting-style]:[transform:translateY(150%)] data-starting-style:opacity-0",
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
            "data-behind:pointer-events-none data-behind:opacity-0",
            "data-expanded:pointer-events-auto data-expanded:opacity-100",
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
            "pointer-events-none fixed z-2000 outline-none",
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

export type MessageType = "success" | "info" | "warning" | "error" | "loading";

export interface MessageConfig {
  key?: string | number;
  content?: ReactNode;
  duration?: number | null;
  type?: MessageType;
  icon?: ReactNode;
  onClose?: () => void;
  className?: string;
  style?: CSSProperties;
  onClick?: () => void;
}

const activeMessageIds = new Set<string>();

function durationToTimeout(
  duration: number | null | undefined,
  fallbackSeconds: number,
): number {
  if (duration === null || duration === 0) return 0;
  const seconds = duration === undefined ? fallbackSeconds : duration;
  return seconds > 0 ? seconds * 1000 : 0;
}

function pushMessage(config: MessageConfig | ReactNode): () => void {
  const normalized: MessageConfig =
    typeof config === "object" &&
    config !== null &&
    "content" in (config as MessageConfig)
      ? (config as MessageConfig)
      : { content: config as ReactNode };

  const id = normalized.key !== undefined ? String(normalized.key) : undefined;
  const timeout = durationToTimeout(normalized.duration, 3);
  const type = normalized.type ?? "info";
  const data: ToastData = {
    icon: normalized.icon,
    className: normalized.className,
    style: normalized.style,
    onClick: normalized.onClick,
  };

  if (id && activeMessageIds.has(id)) {
    toastManager.update(id, {
      title: normalized.content,
      type,
      timeout,
      data,
      onClose: () => {
        activeMessageIds.delete(id);
        normalized.onClose?.();
      },
    });
    return () => {
      activeMessageIds.delete(id);
      toastManager.close(id);
    };
  }

  const createdId = toastManager.add({
    id,
    title: normalized.content,
    type,
    timeout,
    data,
    onClose: () => {
      activeMessageIds.delete(createdId);
      normalized.onClose?.();
    },
  });
  activeMessageIds.add(createdId);

  return () => {
    activeMessageIds.delete(createdId);
    toastManager.close(createdId);
  };
}

function createMessageType(type: MessageType) {
  return (content: ReactNode | MessageConfig, duration?: number) =>
    pushMessage(
      typeof content === "object" &&
        content !== null &&
        "content" in (content as MessageConfig)
        ? ({ ...(content as MessageConfig), type } as MessageConfig)
        : ({ content, type, duration } as MessageConfig),
    );
}

export const message = {
  open: (config: MessageConfig) => pushMessage(config),
  success: createMessageType("success"),
  info: createMessageType("info"),
  warning: createMessageType("warning"),
  error: createMessageType("error"),
  loading: (content: ReactNode | MessageConfig, duration = 0) =>
    pushMessage(
      typeof content === "object" &&
        content !== null &&
        "content" in (content as MessageConfig)
        ? ({ ...(content as MessageConfig), type: "loading" } as MessageConfig)
        : ({ content, type: "loading", duration } as MessageConfig),
    ),
  destroy: (key?: string | number) => {
    if (key === undefined) {
      for (const id of Array.from(activeMessageIds)) {
        toastManager.close(id);
      }
      activeMessageIds.clear();
      return;
    }
    const id = String(key);
    activeMessageIds.delete(id);
    toastManager.close(id);
  },
  useMessage: () => [message, null] as const,
};

/* ------------------------------- notification ------------------------------ */

export interface NotificationConfig extends MessageConfig {
  message?: ReactNode;
  description?: ReactNode;
  placement?: "top" | "topLeft" | "topRight" | "bottomLeft" | "bottomRight";
  btn?: ReactNode;
  closable?: boolean;
  actions?: ReactNode;
  showProgress?: boolean;
  pauseOnHover?: boolean;
  closeIcon?: ReactNode;
  role?: string;
  [key: string]: any;
}

const activeNoticeLocations = new Map<string, "top" | "corner">();

function pushNotice(config: NotificationConfig): () => void {
  const isCorner = config.placement === "bottomRight";
  const manager = isCorner ? cornerToastManager : toastManager;
  const id = config.key !== undefined ? String(config.key) : undefined;
  const timeout = durationToTimeout(config.duration, 4.5);
  const type = config.type ?? "info";
  const data: ToastData = {
    icon: config.icon,
    action: config.btn ?? config.actions,
    closable: config.closable !== false,
    className: config.className,
    style: config.style,
    onClick: config.onClick,
  };

  if (id && activeNoticeLocations.has(id)) {
    const prev = activeNoticeLocations.get(id);
    if (prev === (isCorner ? "corner" : "top")) {
      manager.update(id, {
        title: config.message ?? config.content,
        description: config.description,
        type,
        timeout,
        data,
        onClose: () => {
          activeNoticeLocations.delete(id);
          config.onClose?.();
        },
      });
      return () => {
        activeNoticeLocations.delete(id);
        manager.close(id);
      };
    }
    (prev === "corner" ? cornerToastManager : toastManager).close(id);
    activeNoticeLocations.delete(id);
  }

  const createdId = manager.add({
    id,
    title: config.message ?? config.content,
    description: config.description,
    type,
    timeout,
    data,
    onClose: () => {
      activeNoticeLocations.delete(createdId);
      config.onClose?.();
    },
  });
  activeNoticeLocations.set(createdId, isCorner ? "corner" : "top");

  return () => {
    activeNoticeLocations.delete(createdId);
    manager.close(createdId);
  };
}

export const notification = {
  open: (config: NotificationConfig) => pushNotice(config),
  success: (config: NotificationConfig) =>
    pushNotice({ ...config, type: "success" }),
  info: (config: NotificationConfig) => pushNotice({ ...config, type: "info" }),
  warning: (config: NotificationConfig) =>
    pushNotice({ ...config, type: "warning" }),
  error: (config: NotificationConfig) =>
    pushNotice({ ...config, type: "error" }),
  destroy: (key?: string | number) => {
    if (key === undefined) {
      for (const [id, loc] of Array.from(activeNoticeLocations.entries())) {
        (loc === "corner" ? cornerToastManager : toastManager).close(id);
      }
      activeNoticeLocations.clear();
      return;
    }
    const id = String(key);
    const loc = activeNoticeLocations.get(id);
    if (loc) {
      (loc === "corner" ? cornerToastManager : toastManager).close(id);
      activeNoticeLocations.delete(id);
    } else {
      toastManager.close(id);
      cornerToastManager.close(id);
    }
  },
  useNotification: () => [notification, null] as const,
};

/** Lift corner cards above the chat composer; elsewhere they sit on `bottom-4`. */
function useCornerBottom(): number | null {
  const [bottom, setBottom] = useState<number | null>(null);
  useEffect(() => {
    const measure = () => {
      if (!document.documentElement.classList.contains("octop-chat-open")) {
        setBottom(null);
        return;
      }
      const composer = document.querySelector(".chat-input");
      if (!(composer instanceof HTMLElement)) {
        setBottom(112);
        return;
      }
      setBottom(Math.ceil(composer.getBoundingClientRect().height) + 12);
    };
    measure();
    const composer = document.querySelector(".chat-input");
    const resize = new ResizeObserver(measure);
    if (composer) resize.observe(composer);
    const classes = new MutationObserver(measure);
    classes.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class"],
    });
    window.addEventListener("resize", measure);
    return () => {
      resize.disconnect();
      classes.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, []);
  return bottom;
}

/** Stacked shadcn/Base UI toasts: top-center for short messages, bottom-right for corner notices. */
export function ToastViewport() {
  const cornerBottom = useCornerBottom();
  return (
    <>
      <Toaster position="top-center" manager={toastManager} limit={4} />
      <Toaster
        position="bottom-right"
        manager={cornerToastManager}
        limit={4}
        className="octop-notification-bottomRight"
        style={cornerBottom != null ? { bottom: cornerBottom } : undefined}
      />
    </>
  );
}
