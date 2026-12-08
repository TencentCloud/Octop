import * as React from "react";
import { Tabs as TabsPrimitive } from "@base-ui/react/tabs";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "../lib/utils";

const tabsListVariants = cva("group/tabs-list relative inline-flex items-center", {
  variants: {
    variant: {
      plain: "gap-5 border-b border-border",
      pill: "h-9 w-fit items-stretch justify-center gap-0.5 rounded-[10px] bg-[var(--chip)] p-[3px] text-muted-foreground",
    },
  },
  defaultVariants: {
    variant: "pill",
  },
});

const tabsTriggerVariants = cva(
  "relative z-[1] inline-flex cursor-pointer select-none items-center justify-center gap-1.5 whitespace-nowrap text-[13.5px] font-medium outline-none transition-[color,box-shadow] duration-150 focus-visible:outline-2 focus-visible:outline-[var(--focus-accent)] focus-visible:outline-offset-2 disabled:pointer-events-none disabled:opacity-50",
  {
    variants: {
      variant: {
        plain:
          "relative pb-2.5 pt-2 font-normal text-muted-foreground hover:text-foreground data-[active]:font-medium data-[active]:text-foreground after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:bg-transparent data-[active]:after:bg-foreground group-data-[has-indicator=true]/tabs-list:data-[active]:after:bg-transparent",
        pill: "h-full rounded-[8px] border border-transparent px-2.5 py-0 text-muted-foreground hover:text-foreground data-[active]:bg-card data-[active]:text-foreground data-[active]:shadow-[var(--shadow-surface)] dark:data-[active]:border-border group-data-[has-indicator=true]/tabs-list:data-[active]:bg-transparent group-data-[has-indicator=true]/tabs-list:data-[active]:border-transparent group-data-[has-indicator=true]/tabs-list:data-[active]:shadow-none",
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
  const [indicator, setIndicator] = React.useState<{
    x: number;
    w: number;
  } | null>(null);

  const measure = React.useCallback(() => {
    const listEl = listRef.current;
    if (!listEl) return;
    const activeEl = listEl.querySelector<HTMLElement>(
      '[data-active], [aria-selected="true"]',
    );
    if (!activeEl) {
      setIndicator(null);
      return;
    }
    const x = activeEl.offsetLeft;
    const w = activeEl.offsetWidth;
    setIndicator((prev) =>
      prev && prev.x === x && prev.w === w ? prev : { x, w },
    );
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
      const activeEl = listEl.querySelector<HTMLElement>(
        '[data-active], [aria-selected="true"]',
      );
      if (activeEl) ro.observe(activeEl);
    }
    let mo: MutationObserver | undefined;
    if (typeof MutationObserver !== "undefined") {
      mo = new MutationObserver(() => {
        measure();
      });
      mo.observe(listEl, {
        attributes: true,
        subtree: true,
        childList: true,
        attributeFilter: ["data-active", "aria-selected"],
      });
    }
    return () => {
      ro?.disconnect();
      mo?.disconnect();
    };
  }, [measure]);

  const hasIndicator = Boolean(indicator && indicator.w > 0);
  const resolvedVariant = variant ?? "pill";

  return (
    <TabsPrimitive.List
      ref={listRef}
      data-slot="tabs-list"
      data-variant={resolvedVariant}
      data-has-indicator={hasIndicator ? "true" : undefined}
      className={cn(tabsListVariants({ variant }), className)}
      {...props}
    >
      {hasIndicator && indicator ? (
        <span
          aria-hidden="true"
          data-slot="tabs-indicator"
          className={cn(
            "pointer-events-none absolute left-0 transition-[transform,width] duration-300 ease-[var(--octop-ease)] motion-reduce:transition-none",
            resolvedVariant === "pill"
              ? "top-[3px] bottom-[3px] rounded-[8px] bg-card shadow-[0_0_0_1px_var(--border),var(--shadow-surface)]"
              : "bottom-0 h-[2px] rounded-full bg-foreground",
          )}
          style={{
            transform: `translateX(${indicator.x}px)`,
            width: indicator.w,
          }}
        />
      ) : null}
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
