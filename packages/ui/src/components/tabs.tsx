/* eslint-disable @typescript-eslint/no-explicit-any */
import * as React from "react";
import { Tabs as TabsPrimitive } from "@base-ui/react/tabs";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "../lib/utils";

const tabsListVariants = cva(
  "group/tabs-list relative inline-flex items-center",
  {
    variants: {
      variant: {
        plain: "gap-5 border-b border-separator-border",
        pill: "h-9 w-fit items-stretch justify-center gap-0.5 rounded-[8px] bg-background-secondary-default p-0.75 text-text-secondary",
      },
    },
    defaultVariants: {
      variant: "pill",
    },
  },
);

const tabsTriggerVariants = cva(
  "relative z-1 inline-flex cursor-pointer select-none items-center justify-center gap-1.5 whitespace-nowrap text-[13px] font-medium outline-none transition-[color,box-shadow] duration-150 focus-visible:outline-2 focus-visible:outline-border-focus-ring focus-visible:outline-offset-2 disabled:pointer-events-none disabled:opacity-50",
  {
    variants: {
      variant: {
        plain:
          "relative pb-2.5 pt-2 font-normal text-text-secondary hover:text-text-primary data-active:font-medium data-active:text-text-primary after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:bg-transparent data-active:after:bg-text-primary group-data-[has-indicator=true]/tabs-list:data-active:after:bg-transparent",
        pill: "h-full rounded-[6px] border border-transparent px-2.5 py-0 text-text-secondary hover:text-text-primary data-active:bg-background-primary-default data-active:text-text-primary data-active:shadow-(--shadow-surface) group-data-[has-indicator=true]/tabs-list:data-active:bg-transparent group-data-[has-indicator=true]/tabs-list:data-active:border-transparent group-data-[has-indicator=true]/tabs-list:data-active:shadow-none",
      },
    },
    defaultVariants: {
      variant: "pill",
    },
  },
);

export type TabsListProps = TabsPrimitive.List.Props &
  VariantProps<typeof tabsListVariants>;

function TabsList({
  className,
  variant = "pill",
  children,
  ...props
}: TabsListProps) {
  const listRef = React.useRef<HTMLDivElement | null>(null);
  const indicatorRef = React.useRef<HTMLSpanElement | null>(null);
  const resolvedVariant = variant ?? "pill";

  const measure = React.useCallback(() => {
    const listEl = listRef.current;
    const indicatorEl = indicatorRef.current;
    if (!listEl || !indicatorEl) return;
    const activeEl = listEl.querySelector<HTMLElement>(
      '[role="tab"][aria-selected="true"]',
    );
    if (!activeEl || activeEl.offsetWidth === 0) {
      indicatorEl.style.opacity = "0";
      delete listEl.dataset.hasIndicator;
      return;
    }
    indicatorEl.style.opacity = "1";
    indicatorEl.style.transform = `translateX(${activeEl.offsetLeft}px)`;
    indicatorEl.style.width = `${activeEl.offsetWidth}px`;
    listEl.dataset.hasIndicator = "true";
  }, []);

  React.useLayoutEffect(() => {
    measure();
  });

  React.useEffect(() => {
    const listEl = listRef.current;
    if (!listEl) return;
    let ro: ResizeObserver | undefined;
    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(() => measure());
      ro.observe(listEl);
    }
    let mo: MutationObserver | undefined;
    if (typeof MutationObserver !== "undefined") {
      mo = new MutationObserver(() => measure());
      mo.observe(listEl, {
        subtree: true,
        attributes: true,
        attributeFilter: ["aria-selected"],
      });
    }
    return () => {
      ro?.disconnect();
      mo?.disconnect();
    };
  }, [measure]);

  return (
    <TabsPrimitive.List
      ref={listRef}
      data-slot="tabs-list"
      data-variant={resolvedVariant}
      className={cn(tabsListVariants({ variant }), className)}
      {...props}
    >
      <span
        ref={indicatorRef}
        aria-hidden="true"
        data-slot="tabs-indicator"
        className={cn(
          "pointer-events-none absolute left-0 opacity-0 transition-[transform,width] duration-300 ease-(--octop-ease) motion-reduce:transition-none",
          resolvedVariant === "pill"
            ? "top-0.75 bottom-0.75 rounded-[8px] bg-card shadow-[0_0_0_1px_var(--border),var(--shadow-surface)]"
            : "bottom-0 h-0.5 rounded-full bg-foreground",
        )}
      />
      {children}
    </TabsPrimitive.List>
  );
}

export type TabsTriggerProps = TabsPrimitive.Tab.Props &
  VariantProps<typeof tabsTriggerVariants>;

function TabsTrigger({ className, variant, ...props }: TabsTriggerProps) {
  return (
    <TabsPrimitive.Tab
      data-slot="tabs-trigger"
      className={cn(tabsTriggerVariants({ variant }), className)}
      {...props}
    />
  );
}

function TabsContent({ className, ...props }: TabsPrimitive.Panel.Props) {
  return (
    <TabsPrimitive.Panel
      data-slot="tabs-content"
      className={cn("octop-tab-in outline-none", className)}
      {...props}
    />
  );
}

export interface TabItem {
  key: string;
  label?: React.ReactNode;
  children?: React.ReactNode;
  icon?: React.ReactNode;
  disabled?: boolean;
  closable?: boolean;
  forceRender?: boolean;
  [key: string]: any;
}

export type TabsProps = Omit<TabsPrimitive.Root.Props, "onChange"> & {
  items?: TabItem[];
  activeKey?: string;
  defaultActiveKey?: string;
  onChange?: (activeKey: string) => void;
  onTabClick?: (key: string, event: React.MouseEvent) => void;
  type?: "line" | "card" | "editable-card";
  variant?: "pill" | "line";
  size?: "small" | "middle" | "large";
  tabBarExtraContent?: React.ReactNode;
  tabBarStyle?: React.CSSProperties;
  destroyInactiveTabPane?: boolean;
  destroyOnHidden?: boolean;
  centered?: boolean;
  tabPosition?: "top" | "bottom" | "left" | "right";
  hideAdd?: boolean;
  onEdit?: (...args: any[]) => void;
  [key: string]: any;
};

function Tabs({
  items,
  activeKey,
  defaultActiveKey,
  onChange,
  onTabClick,
  type: _type = "line",
  variant = "line",
  size = "middle",
  tabBarExtraContent,
  tabBarStyle,
  destroyInactiveTabPane,
  destroyOnHidden,
  centered,
  tabPosition = "top",
  className,
  style,
  hideAdd,
  onEdit,
  children,
  ...rest
}: TabsProps) {
  const [innerKey, setInnerKey] = React.useState(
    defaultActiveKey ?? items?.[0]?.key,
  );

  if (items === undefined) {
    return (
      <TabsPrimitive.Root
        data-slot="tabs"
        className={cn("flex flex-col", className)}
        style={style}
        {...rest}
      >
        {children}
      </TabsPrimitive.Root>
    );
  }

  const isLine = variant === "line";
  const current = activeKey ?? innerKey;
  const destroy = destroyInactiveTabPane ?? destroyOnHidden ?? false;
  const hasPanels = items.some((item) => item.children !== undefined);
  void hideAdd;
  void onEdit;

  const activate = (key: string, event?: React.MouseEvent) => {
    if (activeKey === undefined) setInnerKey(key);
    onChange?.(key);
    if (event) onTabClick?.(key, event);
  };

  return (
    <TabsPrimitive.Root
      data-slot="tabs"
      value={current}
      onValueChange={(val) => activate(String(val))}
      className={cn("flex w-full flex-col", className)}
      style={style}
      {...rest}
    >
      <div
        data-slot="tabs-header"
        className={cn(
          "flex items-center gap-2",
          tabPosition === "bottom" && "order-2",
          centered && "justify-center",
        )}
      >
        <TabsList
          variant={isLine ? "plain" : "pill"}
          className={cn(
            isLine
              ? "w-full max-w-full min-w-0 justify-start overflow-x-auto scrollbar-none [&::-webkit-scrollbar]:hidden"
              : "max-w-full min-w-0 justify-start overflow-x-auto scrollbar-none [&::-webkit-scrollbar]:hidden",
            centered && "mx-auto",
          )}
          style={tabBarStyle}
        >
          {items.map((item) => (
            <TabsTrigger
              key={item.key}
              value={item.key}
              variant={isLine ? "plain" : "pill"}
              disabled={item.disabled}
              onClick={(event) => onTabClick?.(item.key, event)}
              className={cn(
                size === "small" && (isLine ? "h-8 text-xs" : "px-2 text-xs"),
                size === "large" && !isLine && "px-4",
              )}
            >
              {item.icon ? (
                <span className="flex items-center [&_svg]:size-3.5">
                  {item.icon}
                </span>
              ) : null}
              {item.label}
            </TabsTrigger>
          ))}
        </TabsList>
        {tabBarExtraContent ? (
          <div className="ml-auto flex shrink-0 items-center gap-2">
            {tabBarExtraContent}
          </div>
        ) : null}
      </div>
      {hasPanels ? (
        <div data-slot="tabs-content" className="pt-3">
          {items.map((item) => (
            <TabsContent
              key={item.key}
              value={item.key}
              keepMounted={Boolean(item.forceRender) && !destroy}
              data-slot="tabs-panel"
            >
              {item.children}
            </TabsContent>
          ))}
        </div>
      ) : null}
    </TabsPrimitive.Root>
  );
}

export { Tabs, TabsList, TabsTrigger, TabsContent };
