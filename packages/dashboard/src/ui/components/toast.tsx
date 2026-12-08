/* eslint-disable @typescript-eslint/no-explicit-any */
import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import {
  Toaster,
  cornerToastManager,
  toastManager,
  type ToastData,
} from "@octop/ui";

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
    closable: false,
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
