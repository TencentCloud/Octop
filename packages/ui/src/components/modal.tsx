/* eslint-disable @typescript-eslint/no-explicit-any */
import {
  createContext,
  useContext,
  useEffect,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./dialog";

import { cn } from "../lib/utils";
import { uiText } from "../lib/locale";
import { Button, type ButtonProps } from "./button";

/* -------------------------------------------------------------------------- */
/*                                  component                                 */
/* -------------------------------------------------------------------------- */

export interface ModalProps {
  open?: boolean;
  visible?: boolean;
  title?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode | null;
  okText?: ReactNode;
  cancelText?: ReactNode;
  onOk?: (event?: unknown) => void | Promise<unknown>;
  onCancel?: (event?: unknown) => void;
  afterClose?: () => void;
  afterOpenChange?: (open: boolean) => void;
  confirmLoading?: boolean;
  okButtonProps?: ButtonProps;
  cancelButtonProps?: ButtonProps;
  width?: number | string;
  centered?: boolean;
  closable?: boolean;
  maskClosable?: boolean;
  keyboard?: boolean;
  destroyOnClose?: boolean;
  destroyOnHidden?: boolean;
  forceRender?: boolean;
  mask?: boolean;
  zIndex?: number;
  className?: string;
  rootClassName?: string;
  style?: CSSProperties;
  styles?: {
    body?: CSSProperties;
    header?: CSSProperties;
    footer?: CSSProperties;
    content?: CSSProperties;
    mask?: CSSProperties;
  };
  classNames?: {
    body?: string;
    header?: string;
    footer?: string;
    content?: string;
    mask?: string;
  };
  loading?: boolean;
}

function ModalComponent({
  open,
  visible,
  title,
  children,
  footer,
  okText = uiText("确定", "OK"),
  cancelText = uiText("取消", "Cancel"),
  onOk,
  onCancel,
  afterClose,
  afterOpenChange,
  confirmLoading,
  okButtonProps,
  cancelButtonProps,
  width = 520,
  centered = true,
  closable = true,
  maskClosable = true,
  keyboard = true,
  destroyOnClose,
  destroyOnHidden,
  forceRender,
  mask = true,
  zIndex,
  className,
  rootClassName,
  style,
  styles,
  classNames,
  loading,
  ...rest
}: ModalProps) {
  const isOpen = open ?? visible ?? false;
  const [busy, setBusy] = useState(false);
  const shouldDestroy = destroyOnHidden ?? destroyOnClose;
  const keepMounted = Boolean(forceRender || shouldDestroy === false);

  const handleOk = async () => {
    const result = onOk?.();
    if (result && typeof (result as Promise<unknown>).then === "function") {
      setBusy(true);
      try {
        await result;
      } finally {
        setBusy(false);
      }
    }
  };

  const defaultFooter =
    footer === undefined ? (
      <>
        <Button onClick={() => onCancel?.()} {...cancelButtonProps}>
          {cancelText}
        </Button>
        <Button
          type="primary"
          loading={confirmLoading || busy || loading}
          onClick={() => void handleOk()}
          {...okButtonProps}
        >
          {okText}
        </Button>
      </>
    ) : (
      footer
    );

  return (
    <Dialog
      open={isOpen}
      disablePointerDismissal={!maskClosable}
      onOpenChange={(nextOpen, details) => {
        if (!nextOpen) {
          if (details.reason === "escape-key" && !keyboard) return;
          onCancel?.();
        }
      }}
      onOpenChangeComplete={(nextOpen) => {
        afterOpenChange?.(nextOpen);
        if (!nextOpen) afterClose?.();
      }}
    >
      <DialogContent
        showClose={closable}
        showMask={mask}
        keepMounted={keepMounted}
        centered={centered}
        backdropClassName={cn(classNames?.mask)}
        backdropStyle={{
          ...(zIndex !== undefined ? { zIndex } : undefined),
          ...styles?.mask,
        }}
        className={cn(
          "flex max-h-[calc(100vh-4rem)] w-full flex-col gap-3",
          rootClassName,
          className,
          classNames?.content,
        )}
        style={{
          maxWidth: width,
          ...(zIndex !== undefined ? { zIndex } : undefined),
          ...style,
          ...styles?.content,
        }}
        {...rest}
      >
        {title !== undefined ? (
          <DialogHeader className={classNames?.header} style={styles?.header}>
            <DialogTitle>{title}</DialogTitle>
          </DialogHeader>
        ) : null}
        <div
          className={cn(
            "min-h-0 flex-1 overflow-y-auto text-sm text-foreground",
            classNames?.body,
          )}
          style={styles?.body}
        >
          {children}
        </div>
        {defaultFooter ? (
          <DialogFooter
            className={cn("mt-0", classNames?.footer)}
            style={styles?.footer}
          >
            {defaultFooter}
          </DialogFooter>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

/* -------------------------------------------------------------------------- */
/*                              imperative host                               */
/* -------------------------------------------------------------------------- */

export interface ModalFuncProps extends Omit<
  ModalProps,
  "open" | "onOk" | "onCancel"
> {
  content?: ReactNode;
  icon?: ReactNode;
  type?: "info" | "success" | "error" | "warning" | "confirm";
  onOk?: (...args: unknown[]) => void | Promise<unknown>;
  onCancel?: (...args: unknown[]) => void;
  okType?: "primary" | "default" | "dashed" | "link" | "text" | "danger";
  okButtonProps?: ButtonProps;
  cancelButtonProps?: ButtonProps;
  autoFocusButton?: "ok" | "cancel" | null;
  afterClose?: () => void;
}

interface ConfirmEntry extends ModalFuncProps {
  id: string;
  open: boolean;
}

type Listener = () => void;
let entries: ConfirmEntry[] = [];
const listeners = new Set<Listener>();
let seed = 0;

function publish() {
  listeners.forEach((listener) => listener());
}

let standaloneRoot: Root | null = null;

function ensureConfirmHost() {
  if (typeof document === "undefined") return;
  if (listeners.size > 0 || standaloneRoot) return;
  const host = document.createElement("div");
  host.setAttribute("data-octop-confirm-host", "");
  document.body.appendChild(host);
  standaloneRoot = createRoot(host);
  flushSync(() => standaloneRoot!.render(<ConfirmHost />));
}

function closeEntry(id: string) {
  const target = entries.find((item) => item.id === id);
  entries = entries.map((item) =>
    item.id === id ? { ...item, open: false } : item,
  );
  publish();
  setTimeout(() => {
    entries = entries.filter((item) => item.id !== id);
    publish();
    target?.afterClose?.();
  }, 220);
}

function openConfirm(config: ModalFuncProps): {
  destroy: () => void;
  update: (next: Partial<ModalFuncProps>) => void;
} {
  const id = `confirm-${++seed}`;
  const entry: ConfirmEntry = { ...config, id, open: true };
  entries = [...entries, entry];
  ensureConfirmHost();
  publish();
  return {
    destroy: () => closeEntry(id),
    update: (next) => {
      entries = entries.map((item) =>
        item.id === id ? { ...item, ...next } : item,
      );
      publish();
    },
  };
}

const icons = {
  info: "text-info",
  success: "text-success",
  error: "text-destructive",
  warning: "text-warning",
  confirm: "text-warning",
};

function ConfirmHost() {
  const [, forceRender] = useState(0);
  useEffect(() => {
    const listener = () => forceRender((count) => count + 1);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, []);

  return (
    <>
      {entries.map((entry) => (
        <Modal
          key={entry.id}
          open={entry.open}
          title={entry.title}
          width={entry.width ?? 416}
          centered={entry.centered ?? true}
          closable={entry.closable ?? false}
          maskClosable={entry.maskClosable ?? false}
          className={entry.className}
          footer={entry.footer}
          okText={entry.okText ?? uiText("确定", "OK")}
          cancelText={entry.cancelText ?? uiText("取消", "Cancel")}
          okButtonProps={{
            type:
              entry.okType === "danger"
                ? "primary"
                : (entry.okType ?? "primary"),
            danger: entry.okType === "danger",
            ...entry.okButtonProps,
          }}
          cancelButtonProps={entry.cancelButtonProps}
          onOk={async () => {
            try {
              await entry.onOk?.();
              closeEntry(entry.id);
            } catch {
              /* keep the dialog open when the action fails */
            }
          }}
          onCancel={() => {
            entry.onCancel?.();
            closeEntry(entry.id);
          }}
        >
          <div className="flex gap-3 py-1">
            {entry.icon ? (
              <span
                className={cn(
                  "mt-0.5 shrink-0 [&_svg]:size-5",
                  icons[entry.type ?? "confirm"],
                )}
              >
                {entry.icon}
              </span>
            ) : null}
            <div className="min-w-0 flex-1 text-sm text-muted-foreground">
              {entry.content ?? entry.children}
            </div>
          </div>
        </Modal>
      ))}
    </>
  );
}

export const modal = {
  confirm: (config: ModalFuncProps) =>
    openConfirm({ ...config, type: config.type ?? "confirm" }),
  info: (config: ModalFuncProps) =>
    openConfirm({ ...config, type: "info", footer: config.footer ?? null }),
  success: (config: ModalFuncProps) =>
    openConfirm({ ...config, type: "success", footer: config.footer ?? null }),
  error: (config: ModalFuncProps) =>
    openConfirm({ ...config, type: "error", footer: config.footer ?? null }),
  warning: (config: ModalFuncProps) =>
    openConfirm({ ...config, type: "warning" }),
  destroyAll: () => {
    entries = [];
    publish();
  },
  useModal: () => [modal, null] as const,
  useModalContext: () => modal,
};

export function ModalProvider({ children }: { children: ReactNode }) {
  return (
    <>
      {children}
      <ConfirmHost />
    </>
  );
}

export function useModalApi() {
  return modal;
}

const ModalContext = createContext(modal);
export const useModal = () => useContext(ModalContext);

export const Modal = Object.assign(ModalComponent, {
  confirm: modal.confirm,
  info: modal.info,
  success: modal.success,
  error: modal.error,
  warning: modal.warning,
  destroyAll: modal.destroyAll,
  useModal: modal.useModal,
});

export default Modal;
