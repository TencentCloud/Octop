/* eslint-disable @typescript-eslint/no-explicit-any */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
  Tabs as UiTabs,
  TabsContent as UiTabsContent,
  TabsList as UiTabsList,
  TabsTrigger as UiTabsTrigger,
} from "@octop/ui";

import { cn } from "../lib/utils";

/* ---------------------------------- Tabs ----------------------------------- */

export interface TabItem {
  key: string;
  label?: ReactNode;
  children?: ReactNode;
  icon?: ReactNode;
  disabled?: boolean;
  closable?: boolean;
  forceRender?: boolean;
  [key: string]: any;
}

export function Tabs({
  items = [],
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
  ...rest
}: {
  items?: TabItem[];
  activeKey?: string;
  defaultActiveKey?: string;
  onChange?: (activeKey: string) => void;
  onTabClick?: (key: string, event: React.MouseEvent) => void;
  type?: "line" | "card" | "editable-card";
  variant?: "pill" | "line";
  size?: "small" | "middle" | "large";
  tabBarExtraContent?: ReactNode;
  tabBarStyle?: CSSProperties;
  destroyInactiveTabPane?: boolean;
  destroyOnHidden?: boolean;
  centered?: boolean;
  tabPosition?: "top" | "bottom" | "left" | "right";
  className?: string;
  style?: CSSProperties;
  [key: string]: any;
}) {
  const isLine = variant === "line";
  const [innerKey, setInnerKey] = useState(defaultActiveKey ?? items[0]?.key);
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
    <UiTabs
      value={current}
      onValueChange={(val) => activate(String(val))}
      className={cn("w-full", className)}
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
        <UiTabsList
          variant={isLine ? "plain" : "pill"}
          className={cn(
            isLine
              ? "w-full max-w-full min-w-0 justify-start overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
              : "max-w-full min-w-0 justify-start overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
            centered && "mx-auto",
          )}
          style={tabBarStyle}
        >
          {items.map((item) => (
            <UiTabsTrigger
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
            </UiTabsTrigger>
          ))}
        </UiTabsList>
        {tabBarExtraContent ? (
          <div className="ml-auto flex shrink-0 items-center gap-2">
            {tabBarExtraContent}
          </div>
        ) : null}
      </div>
      {hasPanels ? (
        <div data-slot="tabs-content" className="pt-3">
          {items.map((item) => (
            <UiTabsContent
              key={item.key}
              value={item.key}
              keepMounted={Boolean(item.forceRender) && !destroy}
              data-slot="tabs-panel"
            >
              {item.children}
            </UiTabsContent>
          ))}
        </div>
      ) : null}
    </UiTabs>
  );
}

/* -------------------------------- Segmented -------------------------------- */

export interface SegmentedOption {
  label?: ReactNode;
  value?: string | number;
  icon?: ReactNode;
  disabled?: boolean;
  title?: string;
  className?: string;
  [key: string]: any;
}

export function Segmented<T extends string | number = string | number>({
  options = [],
  value,
  defaultValue,
  onChange,
  block,
  size = "middle",
  disabled,
  className,
  style,
  ...rest
}: {
  options?: Array<SegmentedOption | string | number>;
  value?: T;
  defaultValue?: T;
  onChange?: (value: any) => void;
  block?: boolean;
  size?: "small" | "middle" | "large";
  disabled?: boolean;
  className?: string;
  style?: CSSProperties;
  [key: string]: any;
}) {
  const normalized: SegmentedOption[] = options.map((option) =>
    typeof option === "object" && option !== null
      ? option
      : { label: String(option), value: option as string | number },
  );
  const [inner, setInner] = useState<T>(
    (defaultValue ?? normalized[0]?.value) as T,
  );
  const current = value ?? inner;
  const groupRef = useRef<HTMLDivElement | null>(null);
  const [pill, setPill] = useState<{ x: number; w: number } | null>(null);

  const measurePill = useCallback(() => {
    const groupEl = groupRef.current;
    if (!groupEl) return;
    const activeBtn = groupEl.querySelector<HTMLElement>(
      'button[aria-checked="true"]',
    );
    if (!activeBtn) {
      setPill(null);
      return;
    }
    const x = activeBtn.offsetLeft;
    const w = activeBtn.offsetWidth;
    setPill((prev) => (prev && prev.x === x && prev.w === w ? prev : { x, w }));
  }, []);

  useLayoutEffect(() => {
    measurePill();
  }, [measurePill, current, normalized.length]);

  useEffect(() => {
    const groupEl = groupRef.current;
    if (!groupEl) return;
    const ro =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => measurePill())
        : undefined;
    ro?.observe(groupEl);
    const mo =
      typeof MutationObserver !== "undefined"
        ? new MutationObserver(() => measurePill())
        : undefined;
    mo?.observe(groupEl, {
      attributes: true,
      subtree: true,
      childList: true,
      attributeFilter: ["aria-checked"],
    });
    return () => {
      ro?.disconnect();
      mo?.disconnect();
    };
  }, [measurePill]);

  const hasPill = Boolean(pill && pill.w > 0);
  const segmentedHeightClass =
    size === "small"
      ? "h-8 rounded-[9px]"
      : size === "large"
      ? "h-10 rounded-[10px]"
      : "h-9 rounded-[10px]";
  const segmentedItemRadiusClass =
    size === "small" ? "rounded-[7px]" : "rounded-[8px]";

  return (
    <div
      ref={groupRef}
      role="radiogroup"
      data-slot="segmented"
      data-has-pill={hasPill ? "true" : undefined}
      className={cn(
        "group/segmented relative inline-flex items-stretch gap-0.5 bg-[var(--chip)] p-[3px] text-muted-foreground",
        segmentedHeightClass,
        block && "flex w-full",
        disabled && "pointer-events-none opacity-50",
        className,
      )}
      style={style}
      {...rest}
    >
      {hasPill && pill ? (
        <span
          aria-hidden="true"
          data-slot="segmented-pill"
          className={cn(
            "pointer-events-none absolute top-[3px] bottom-[3px] left-0 bg-card shadow-[0_0_0_1px_var(--border),var(--shadow-surface)] transition-[transform,width] duration-300 ease-[var(--octop-ease)] motion-reduce:transition-none",
            segmentedItemRadiusClass,
          )}
          style={{
            transform: `translateX(${pill.x}px)`,
            width: pill.w,
          }}
        />
      ) : null}
      {normalized.map((option) => {
        const active = option.value === current;
        return (
          <button
            key={String(option.value)}
            type="button"
            role="radio"
            aria-checked={active}
            aria-disabled={option.disabled || undefined}
            tabIndex={active ? 0 : -1}
            disabled={option.disabled}
            title={option.title}
            onClick={() => {
              if (value === undefined) setInner(option.value as T);
              onChange?.(option.value as T);
            }}
            onKeyDown={(event) => {
              if (
                event.key !== "ArrowRight" &&
                event.key !== "ArrowLeft" &&
                event.key !== "Home" &&
                event.key !== "End"
              ) {
                return;
              }
              event.preventDefault();
              const enabled = normalized.filter((o) => !o.disabled);
              if (enabled.length === 0) return;
              const idx = enabled.findIndex((o) => o.value === option.value);
              const target =
                event.key === "Home"
                  ? enabled[0]
                  : event.key === "End"
                  ? enabled[enabled.length - 1]
                  : enabled[
                      (idx +
                        (event.key === "ArrowRight" ? 1 : -1) +
                        enabled.length) %
                        enabled.length
                    ];
              if (!target) return;
              if (value === undefined) setInner(target.value as T);
              onChange?.(target.value as T);
              const group = event.currentTarget.parentElement;
              const buttons = group?.querySelectorAll<HTMLButtonElement>(
                'button[role="radio"]:not(:disabled)',
              );
              const targetIndex = enabled.indexOf(target);
              buttons?.[targetIndex]?.focus();
            }}
            className={cn(
              "relative z-[1] inline-flex h-full flex-1 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap border border-transparent py-0 font-medium transition-[color,box-shadow] duration-150 outline-none focus-visible:outline-2 focus-visible:outline-[var(--focus-accent)] focus-visible:outline-offset-2",
              segmentedItemRadiusClass,
              size === "small" && "px-2 text-xs",
              size === "large" && "px-4 text-sm",
              size !== "small" && size !== "large" && "px-3 text-[13px]",
              active
                ? "border-border/50 bg-card text-foreground shadow-[var(--shadow-surface)] group-data-[has-pill=true]/segmented:border-transparent group-data-[has-pill=true]/segmented:bg-transparent group-data-[has-pill=true]/segmented:shadow-none"
                : "text-muted-foreground hover:text-foreground",
              option.disabled && "pointer-events-none opacity-50",
              option.className,
            )}
          >
            {option.icon ? (
              <span className="flex items-center [&_svg]:size-3.5">
                {option.icon}
              </span>
            ) : null}
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

/* -------------------------------- Collapse --------------------------------- */

export interface CollapseItem {
  key: string;
  label?: ReactNode;
  children?: ReactNode;
  extra?: ReactNode;
  showArrow?: boolean;
  forceRender?: boolean;
  disabled?: boolean;
  [key: string]: any;
}

export function Collapse({
  items = [],
  activeKey,
  defaultActiveKey,
  onChange,
  accordion,
  bordered = true,
  ghost,
  destroyOnHidden = false,
  size = "middle",
  expandIconPosition = "start",
  expandIcon,
  className,
  style,
  ...rest
}: {
  items?: CollapseItem[];
  activeKey?: string | string[];
  defaultActiveKey?: string | string[];
  onChange?: (key: string | string[]) => void;
  accordion?: boolean;
  bordered?: boolean;
  ghost?: boolean;
  destroyOnHidden?: boolean;
  size?: "small" | "middle" | "large";
  expandIconPosition?: "start" | "end";
  expandIcon?: (panelProps: { isActive: boolean }) => ReactNode;
  className?: string;
  style?: CSSProperties;
  [key: string]: any;
}) {
  const normalize = (key?: string | string[]) =>
    key === undefined ? [] : Array.isArray(key) ? key : [key];
  const [inner, setInner] = useState<string[]>(normalize(defaultActiveKey));
  const openKeys = activeKey !== undefined ? normalize(activeKey) : inner;

  const handleValueChange = (nextKeys: unknown[]) => {
    const keys = nextKeys.map(String);
    if (activeKey === undefined) setInner(keys);
    onChange?.(accordion ? keys[0] ?? "" : keys);
  };

  return (
    <Accordion
      multiple={!accordion}
      value={openKeys}
      onValueChange={handleValueChange}
      className={cn(
        "w-full",
        !ghost && bordered && "overflow-hidden rounded-lg border border-border",
        ghost && "flex flex-col gap-1",
        className,
      )}
      style={style}
      {...rest}
    >
      {items.map((item) => {
        const active = openKeys.includes(item.key);
        return (
          <AccordionItem
            key={item.key}
            value={item.key}
            disabled={item.disabled}
            className={cn(ghost && "rounded-lg border border-border")}
          >
            <AccordionTrigger
              data-slot="collapse-header"
              className={cn(
                "items-center hover:no-underline [&>svg:last-child]:translate-y-0",
                size === "small" ? "px-3 py-2 text-xs" : "px-4 py-3 text-sm",
                item.showArrow === false && "[&>svg:last-child]:hidden",
                expandIcon && "[&>svg:last-child]:hidden",
                expandIconPosition === "start" &&
                  !expandIcon &&
                  "[&>svg:last-child]:order-first",
              )}
            >
              {item.showArrow !== false && expandIcon ? (
                <span className="flex shrink-0 items-center text-muted-foreground">
                  {expandIcon({ isActive: active })}
                </span>
              ) : null}
              <span className="min-w-0 flex-1 font-medium text-foreground">
                {item.label}
              </span>
              {item.extra ? (
                <span className="shrink-0" onClick={(e) => e.stopPropagation()}>
                  {item.extra}
                </span>
              ) : null}
            </AccordionTrigger>
            <AccordionContent className="px-4 pt-0 pb-4 text-sm text-muted-foreground">
              {destroyOnHidden && !active ? null : item.children}
            </AccordionContent>
          </AccordionItem>
        );
      })}
    </Accordion>
  );
}
