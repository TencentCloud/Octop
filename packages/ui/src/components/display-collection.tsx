/* eslint-disable @typescript-eslint/no-explicit-any */
import {
  createContext,
  useContext,
  useEffect,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";

import { cn } from "../lib/utils";
import { uiText } from "../lib/locale";
import { Modal } from "./modal";

interface ListProps<T = any> {
  dataSource?: T[];
  children?: ReactNode;
  renderItem?: (item: T, index: number) => ReactNode;
  itemLayout?: "horizontal" | "vertical";
  grid?: {
    gutter?: number;
    column?: number;
    xs?: number;
    sm?: number;
    md?: number;
    lg?: number;
    xl?: number;
  };
  split?: boolean;
  header?: ReactNode;
  footer?: ReactNode;
  bordered?: boolean;
  size?: "default" | "small" | "large";
  loading?: boolean;
  locale?: { emptyText?: ReactNode };
  className?: string;
  style?: CSSProperties;
  pagination?: false | Record<string, unknown>;
}

function ListRoot<T>({
  dataSource = [],
  renderItem,
  itemLayout = "horizontal",
  grid,
  split = true,
  header,
  footer,
  bordered,
  size = "default",
  loading,
  locale,
  className,
  style,
  pagination,
  children,
}: ListProps<T>) {
  const cols = grid?.column ?? 1;
  return (
    <div
      className={cn(
        "w-full",
        bordered && "overflow-hidden rounded-lg border border-border",
        className,
      )}
      style={style}
    >
      {header ? (
        <div className="border-b border-border px-3 py-2">{header}</div>
      ) : null}
      {children ? (
        <div>{children}</div>
      ) : loading ? (
        <div className="px-3 py-6 text-center text-sm text-muted-foreground">
          {uiText("加载中…", "Loading…")}
        </div>
      ) : dataSource.length === 0 ? (
        <div className="px-3 py-8 text-center text-sm text-muted-foreground">
          {locale?.emptyText ?? uiText("暂无数据", "No data")}
        </div>
      ) : (
        <div
          className={cn(grid && cols > 1 && "grid gap-3 p-3")}
          style={
            grid
              ? { gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }
              : undefined
          }
        >
          {dataSource.map((item, index) => (
            <div
              key={index}
              className={cn(
                !grid && "px-3",
                !grid && size === "small" ? "py-2" : !grid ? "py-3" : "",
                !grid &&
                  split &&
                  index < dataSource.length - 1 &&
                  "border-b border-border",
                itemLayout === "vertical" && !grid && "flex flex-col gap-1",
              )}
            >
              {renderItem?.(item, index)}
            </div>
          ))}
        </div>
      )}
      {footer ? (
        <div className="border-t border-border px-3 py-2">{footer}</div>
      ) : null}
      {pagination ? null : null}
    </div>
  );
}

function ListMeta({
  avatar,
  title,
  description,
  className,
  style,
}: {
  avatar?: ReactNode;
  title?: ReactNode;
  description?: ReactNode;
  className?: string;
  style?: CSSProperties;
  [key: string]: any;
}) {
  return (
    <div className={cn("flex items-start gap-3", className)} style={style}>
      {avatar ? <div className="shrink-0">{avatar}</div> : null}
      <div className="min-w-0 flex-1">
        {title ? (
          <div className="truncate text-sm font-medium text-foreground">
            {title}
          </div>
        ) : null}
        {description ? (
          <div className="mt-0.5 text-sm leading-relaxed text-muted-foreground">
            {description}
          </div>
        ) : null}
      </div>
    </div>
  );
}

function ListItem({
  children,
  actions,
  extra,
  className,
  style,
  ...rest
}: {
  children?: ReactNode;
  actions?: ReactNode[];
  extra?: ReactNode;
  className?: string;
  style?: CSSProperties;
  [key: string]: any;
}) {
  return (
    <div
      {...rest}
      className={cn(
        "flex items-start justify-between gap-3 border-b border-border px-3 py-3 last:border-b-0",
        className,
      )}
      style={style}
    >
      <div className="min-w-0 flex-1">{children}</div>
      {extra ? <div className="shrink-0">{extra}</div> : null}
      {actions && actions.length > 0 ? (
        <div className="flex shrink-0 items-center gap-2">{actions}</div>
      ) : null}
    </div>
  );
}

const ListItemWithMeta = Object.assign(ListItem, { Meta: ListMeta });

export const List = Object.assign(ListRoot, {
  Item: ListItemWithMeta,
  Meta: ListMeta,
});

/* ---------------------------------- Steps ---------------------------------- */

export interface StepItem {
  title?: ReactNode;
  description?: ReactNode;
  icon?: ReactNode;
  status?: "wait" | "process" | "finish" | "error";
  disabled?: boolean;
}

export function Steps({
  items = [],
  current = 0,
  status = "process",
  direction = "horizontal",
  size = "default",
  onChange,
  className,
  style,
  progressDot,
}: {
  items?: StepItem[];
  current?: number;
  status?: "wait" | "process" | "finish" | "error";
  direction?: "horizontal" | "vertical";
  size?: "default" | "small";
  onChange?: (current: number) => void;
  className?: string;
  style?: CSSProperties;
  progressDot?: boolean;
  [key: string]: any;
}) {
  return (
    <div
      className={cn(
        "flex w-full",
        direction === "vertical" ? "flex-col" : "flex-row items-start",
        className,
      )}
      style={style}
    >
      {items.map((item, index) => {
        const state =
          item.status ??
          (index < current ? "finish" : index === current ? status : "wait");
        const isLast = index === items.length - 1;
        return (
          <div
            key={index}
            className={cn(
              "flex min-w-0 flex-1 gap-2",
              direction === "vertical" ? "flex-row" : "flex-col",
            )}
          >
            <div
              className={cn(
                "flex items-center",
                direction === "vertical" && "flex-col",
              )}
            >
              {onChange ? (
                <button
                  type="button"
                  disabled={item.disabled}
                  onClick={() => !item.disabled && onChange(index)}
                  className={cn(
                    "flex shrink-0 items-center justify-center rounded-full border text-xs transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50",
                    size === "small" ? "size-5" : "size-6",
                    state === "finish" &&
                      "border-primary bg-primary text-primary-foreground",
                    state === "process" &&
                      "border-primary bg-background text-primary",
                    state === "error" &&
                      "border-destructive bg-destructive/10 text-destructive",
                    state === "wait" &&
                      "border-border bg-background text-muted-foreground",
                    !item.disabled && "cursor-pointer",
                  )}
                >
                  {item.icon ??
                    (progressDot ? (
                      <span className="size-1.5 rounded-full bg-current" />
                    ) : (
                      index + 1
                    ))}
                </button>
              ) : (
                <div
                  className={cn(
                    "flex shrink-0 items-center justify-center rounded-full border text-xs transition-colors",
                    size === "small" ? "size-5" : "size-6",
                    state === "finish" &&
                      "border-primary bg-primary text-primary-foreground",
                    state === "process" &&
                      "border-primary bg-background text-primary",
                    state === "error" &&
                      "border-destructive bg-destructive/10 text-destructive",
                    state === "wait" &&
                      "border-border bg-background text-muted-foreground",
                  )}
                >
                  {item.icon ??
                    (progressDot ? (
                      <span className="size-1.5 rounded-full bg-current" />
                    ) : (
                      index + 1
                    ))}
                </div>
              )}
              {!isLast ? (
                <span
                  className={cn(
                    "bg-border",
                    direction === "vertical"
                      ? "my-1 h-8 w-px"
                      : "mx-2 h-px flex-1",
                    state === "finish" && "bg-primary/60",
                  )}
                />
              ) : null}
            </div>
            <div
              className={cn(
                "min-w-0",
                direction === "horizontal" && "mt-1.5 pr-4",
              )}
            >
              <div
                className={cn(
                  size === "small"
                    ? "text-[13px] font-normal"
                    : "text-sm font-medium",
                  state === "wait"
                    ? "text-muted-foreground"
                    : "text-foreground",
                  state === "error" && "text-destructive",
                )}
              >
                {item.title}
              </div>
              {item.description ? (
                <div className="mt-0.5 text-xs leading-4 text-muted-foreground">
                  {item.description}
                </div>
              ) : null}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/* ---------------------------------- Image ---------------------------------- */

export function Image({
  src,
  alt,
  width = 120,
  height,
  preview = true,
  fallback,
  style,
  className,
  wrapperClassName,
  onError,
  ...rest
}: {
  src?: string;
  alt?: string;
  width?: number | string;
  height?: number | string;
  preview?:
    | boolean
    | {
        visible?: boolean;
        onVisibleChange?: (visible: boolean) => void;
        src?: string;
        mask?: ReactNode;
      };
  fallback?: string;
  style?: CSSProperties;
  className?: string;
  wrapperClassName?: string;
  onError?: () => void;
  [key: string]: any;
}) {
  const [failed, setFailed] = useState(false);
  const [visible, setVisible] = useState(false);
  const previewEnabled = preview !== false;
  const current = typeof preview === "object" ? preview : {};
  const open = current.visible ?? visible;
  const setOpen = (next: boolean) => {
    setVisible(next);
    current.onVisibleChange?.(next);
  };
  const imgElement = (
    <img
      src={failed && fallback ? fallback : src}
      alt={alt ?? ""}
      width={width}
      height={height}
      onError={() => {
        setFailed(true);
        onError?.();
      }}
      style={style}
      className={cn(
        "block h-auto max-w-full rounded-md object-cover",
        previewEnabled && "cursor-zoom-in",
        className,
      )}
      {...rest}
    />
  );

  return (
    <span className={cn("inline-block overflow-hidden", wrapperClassName)}>
      {previewEnabled ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label={alt || uiText("预览图片", "Preview image")}
          className="block border-0 bg-transparent p-0 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 rounded-md"
        >
          {imgElement}
        </button>
      ) : (
        imgElement
      )}
      {previewEnabled ? (
        <Modal
          open={open}
          footer={null}
          onCancel={() => setOpen(false)}
          width={760}
          title={alt}
        >
          <img
            src={current.src ?? src}
            alt={alt ?? ""}
            className="mx-auto max-h-[70vh] w-auto rounded-md object-contain"
          />
        </Modal>
      ) : null}
    </span>
  );
}

Image.PreviewGroup = function ImagePreviewGroup({
  children,
  preview,
}: {
  children?: ReactNode;
  preview?: boolean | Record<string, unknown>;
  [key: string]: any;
}) {
  void preview;
  return <>{children}</>;
};

/* --------------------------------- Layout ---------------------------------- */

const SiderContext = createContext<{ width: number }>({ width: 220 });

export function Layout({
  children,
  className,
  style,
  ...rest
}: {
  children?: ReactNode;
  className?: string;
  style?: CSSProperties;
  [key: string]: any;
}) {
  return (
    <div
      className={cn("flex min-h-0 w-full", className)}
      style={style}
      {...rest}
    >
      {children}
    </div>
  );
}

Layout.Header = function LayoutHeader({
  children,
  className,
  style,
  ...rest
}: {
  children?: ReactNode;
  className?: string;
  style?: CSSProperties;
  [key: string]: any;
}) {
  return (
    <header
      className={cn(
        "flex h-14 shrink-0 items-center border-b border-border px-4",
        className,
      )}
      style={style}
      {...rest}
    >
      {children}
    </header>
  );
};

Layout.Content = function LayoutContent({
  children,
  className,
  style,
  ...rest
}: {
  children?: ReactNode;
  className?: string;
  style?: CSSProperties;
  [key: string]: any;
}) {
  return (
    <main
      className={cn("min-h-0 min-w-0 flex-1", className)}
      style={style}
      {...rest}
    >
      {children}
    </main>
  );
};

Layout.Footer = function LayoutFooter({
  children,
  className,
  style,
  ...rest
}: {
  children?: ReactNode;
  className?: string;
  style?: CSSProperties;
  [key: string]: any;
}) {
  return (
    <footer
      className={cn("shrink-0 border-t border-border px-4 py-3", className)}
      style={style}
      {...rest}
    >
      {children}
    </footer>
  );
};

Layout.Sider = function LayoutSider({
  children,
  width = 220,
  collapsedWidth = 0,
  collapsed,
  className,
  style,
  theme,
  ...rest
}: {
  children?: ReactNode;
  width?: number;
  collapsedWidth?: number;
  collapsed?: boolean;
  className?: string;
  style?: CSSProperties;
  theme?: "light" | "dark";
  [key: string]: any;
}) {
  void theme;
  return (
    <SiderContext.Provider value={{ width }}>
      <aside
        className={cn(
          "shrink-0 overflow-hidden border-r border-border transition-[width] duration-200",
          className,
        )}
        style={{ width: collapsed ? collapsedWidth : width, ...style }}
        {...rest}
      >
        {children}
      </aside>
    </SiderContext.Provider>
  );
};

export function useSider() {
  return useContext(SiderContext);
}

/* ------------------------------ Copy helper -------------------------------- */

export function useCopy(text: string) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);
  return {
    copied,
    copy: () => {
      void navigator.clipboard?.writeText(text);
      setCopied(true);
    },
  };
}
