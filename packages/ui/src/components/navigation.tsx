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

import { cn } from "../lib/utils";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "./accordion";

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
}: Omit<React.HTMLAttributes<HTMLDivElement>, "onChange" | "defaultValue"> & {
  options?: Array<SegmentedOption | string | number>;
  value?: T;
  defaultValue?: T;
  onChange?: (value: any) => void;
  block?: boolean;
  size?: "small" | "middle" | "large";
  disabled?: boolean;
  className?: string;
  style?: CSSProperties;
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
      ? "h-8 rounded-[8px]"
      : size === "large"
        ? "h-10 rounded-[8px]"
        : "h-9 rounded-[8px]";
  const segmentedItemRadiusClass = "rounded-[6px]";

  return (
    <div
      ref={groupRef}
      role="radiogroup"
      data-slot="segmented"
      data-has-pill={hasPill ? "true" : undefined}
      className={cn(
        "group/segmented relative inline-flex items-stretch gap-0.5 bg-(--chip) p-0.75 text-muted-foreground",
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
            "pointer-events-none absolute top-0.75 bottom-0.75 left-0 bg-card shadow-[0_0_0_1px_var(--border),var(--shadow-surface)] transition-[transform,width] duration-300 ease-(--octop-ease) motion-reduce:transition-none",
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
              "relative z-1 inline-flex h-full flex-1 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap border border-transparent py-0 font-medium transition-[color,box-shadow] duration-150 outline-none focus-visible:outline-2 focus-visible:outline-(--focus-accent) focus-visible:outline-offset-2",
              segmentedItemRadiusClass,
              size === "small" && "px-2 text-xs",
              size === "large" && "px-4 text-sm",
              size !== "small" && size !== "large" && "px-3 text-[13px]",
              active
                ? "border-border/50 bg-card text-foreground shadow-(--shadow-surface) group-data-[has-pill=true]/segmented:border-transparent group-data-[has-pill=true]/segmented:bg-transparent group-data-[has-pill=true]/segmented:shadow-none"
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
  size = "middle",
  expandIconPosition = "start",
  expandIcon,
  className,
  style,
  ...rest
}: Omit<React.HTMLAttributes<HTMLDivElement>, "onChange" | "defaultValue"> & {
  items?: CollapseItem[];
  activeKey?: string | string[];
  defaultActiveKey?: string | string[];
  onChange?: (key: string | string[]) => void;
  accordion?: boolean;
  bordered?: boolean;
  ghost?: boolean;
  size?: "small" | "middle" | "large";
  expandIconPosition?: "start" | "end";
  expandIcon?: (panelProps: { isActive: boolean }) => ReactNode;
  className?: string;
  style?: CSSProperties;
}) {
  const normalize = (key?: string | string[]) =>
    key === undefined ? [] : Array.isArray(key) ? key : [key];
  const [inner, setInner] = useState<string[]>(normalize(defaultActiveKey));
  const openKeys = activeKey !== undefined ? normalize(activeKey) : inner;

  const handleValueChange = (nextKeys: unknown[]) => {
    const keys = nextKeys.map(String);
    if (activeKey === undefined) setInner(keys);
    onChange?.(accordion ? (keys[0] ?? "") : keys);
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
            className={cn(
              ghost && "rounded-lg border border-border last:border-b",
            )}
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
              {item.children}
            </AccordionContent>
          </AccordionItem>
        );
      })}
    </Accordion>
  );
}
