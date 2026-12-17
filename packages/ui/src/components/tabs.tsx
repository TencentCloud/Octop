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

function Tabs({ className, ...props }: TabsPrimitive.Root.Props) {
  return (
    <TabsPrimitive.Root
      data-slot="tabs"
      className={cn("flex flex-col", className)}
      {...props}
    />
  );
}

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

  // Position is written onto the indicator node. Storing it in state and
  // measuring from a layout effect re-entered the same commit when the active
  // tab changed (the previous box was applied again), and React aborted with
  // "Maximum update depth exceeded".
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

export { Tabs, TabsList, TabsTrigger, TabsContent };
