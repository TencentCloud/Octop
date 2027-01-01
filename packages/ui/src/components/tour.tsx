/* eslint-disable @typescript-eslint/no-explicit-any */
import {
  useEffect,
  useMemo,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { clamp } from "es-toolkit";
import { X } from "lucide-react";

import { cn } from "../lib/utils";
import { uiText } from "../lib/locale";
import { Portal } from "../lib/floating";
import { Button } from "./button";

export interface TourStepProps {
  title?: ReactNode;
  description?: ReactNode;
  target?: (() => HTMLElement | null) | HTMLElement | string | null;
  placement?: string;
  cover?: ReactNode;
  nextButtonProps?: Record<string, unknown>;
  prevButtonProps?: Record<string, unknown>;
}

export interface TourProps {
  open?: boolean;
  current?: number;
  steps?: TourStepProps[];
  onChange?: (current: number) => void;
  onClose?: () => void;
  onFinish?: () => void;
  rootClassName?: string;
  className?: string;
  style?: CSSProperties;
  mask?: boolean | { color?: string; style?: CSSProperties };
  disabledInteraction?: boolean;
  arrow?: boolean;
  zIndex?: number;
  gap?: { offset?: number; radius?: number };
  indicatorsRender?: (current: number, total: number) => ReactNode;
  /** Full custom footer; replaces the built-in back/next pair. */
  actionsRender?: (props: {
    current: number;
    total: number;
    isLast: boolean;
    onNext: () => void;
    onBack: () => void;
    onClose: () => void;
  }) => ReactNode;
}

function resolveTarget(target: TourStepProps["target"]): HTMLElement | null {
  if (!target) return null;
  if (typeof target === "string") return document.querySelector(target);
  if (typeof target === "function") return target();
  return target;
}

export function Tour({
  open,
  current = 0,
  steps = [],
  onChange,
  onClose,
  onFinish,
  rootClassName,
  className,
  style,
  gap,
  mask = true,
  zIndex = 1300,
  indicatorsRender,
  actionsRender,
}: TourProps) {
  void gap;
  const step = steps[current];
  const [rect, setRect] = useState<DOMRect | null>(null);

  useEffect(() => {
    if (!open || !step) return;
    const update = () => {
      const element = resolveTarget(step.target);
      setRect(element ? element.getBoundingClientRect() : null);
    };
    update();
    const timer = window.setTimeout(update, 120);
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [open, step]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) {
        event.preventDefault();
        event.stopImmediatePropagation();
        onClose?.();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open || !step) return null;

  const isLast = current >= steps.length - 1;
  const goNext = () => {
    if (isLast) {
      onFinish?.();
      onClose?.();
      return;
    }
    onChange?.(current + 1);
  };
  const goBack = () => onChange?.(Math.max(0, current - 1));
  const maskColor = typeof mask === "object" ? mask.color : undefined;

  const panelStyle: CSSProperties = rect
    ? {
        position: "fixed",
        top: Math.min(
          window.innerHeight - 240,
          rect.bottom + (gap?.offset ?? 12),
        ),
        left: clamp(rect.left, 12, Math.max(12, window.innerWidth - 332)),
      }
    : {
        position: "fixed",
        top: "50%",
        left: "50%",
        transform: "translate(-50%, -50%)",
      };

  return (
    <Portal>
      <div
        className={cn("fixed inset-0", rootClassName)}
        style={{ zIndex }}
        role="dialog"
        aria-modal="true"
      >
        {mask ? (
          <div
            className="absolute inset-0 bg-black/50"
            style={{
              background: maskColor,
              ...(typeof mask === "object" ? mask.style : undefined),
            }}
            onClick={() => onClose?.()}
          />
        ) : null}
        {rect ? (
          <div
            className="pointer-events-none absolute rounded-lg ring-2 ring-ring transition-all duration-200"
            style={{
              top: rect.top - 4,
              left: rect.left - 4,
              width: rect.width + 8,
              height: rect.height + 8,
            }}
          />
        ) : null}
        <div
          className={cn(
            "w-[min(320px,calc(100vw-24px))] rounded-lg border border-border bg-popover p-4 text-popover-foreground shadow-md animate-in",
            className,
          )}
          style={{ ...panelStyle, ...style }}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="text-sm font-semibold text-foreground">
              {step.title}
            </div>
            <button
              type="button"
              aria-label={uiText("关闭引导", "Close tour")}
              onClick={() => onClose?.()}
              className="flex size-5 items-center justify-center rounded text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-black/8 dark:focus-visible:ring-white/12"
            >
              <X className="size-3.5" />
            </button>
          </div>
          {step.cover ? <div className="mt-2">{step.cover}</div> : null}
          {step.description ? (
            <div className="mt-1 text-sm leading-5 text-muted-foreground">
              {step.description}
            </div>
          ) : null}
          <div className="mt-3 flex items-center justify-between gap-2">
            {indicatorsRender ? (
              indicatorsRender(current, steps.length)
            ) : (
              <span className="text-xs text-muted-foreground">
                {current + 1} / {steps.length}
              </span>
            )}
            {actionsRender ? (
              actionsRender({
                current,
                total: steps.length,
                isLast,
                onNext: goNext,
                onBack: goBack,
                onClose: () => onClose?.(),
              })
            ) : (
              <div className="flex items-center gap-2">
                {current > 0 ? (
                  <Button
                    size="small"
                    onClick={goBack}
                    {...(step.prevButtonProps as Record<string, unknown>)}
                  >
                    {(step.prevButtonProps?.children as ReactNode) ??
                      uiText("上一步", "Back")}
                  </Button>
                ) : null}
                <Button
                  size="small"
                  type="primary"
                  onClick={goNext}
                  {...(step.nextButtonProps as Record<string, unknown>)}
                >
                  {(step.nextButtonProps?.children as ReactNode) ??
                    (isLast
                      ? uiText("完成", "Finish")
                      : uiText("下一步", "Next"))}
                </Button>
              </div>
            )}
          </div>
        </div>
      </div>
    </Portal>
  );
}

export function useTourSteps(steps: TourStepProps[]) {
  return useMemo(() => steps, [steps]);
}
