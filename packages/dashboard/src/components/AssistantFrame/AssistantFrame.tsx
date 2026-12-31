import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  useLayoutEffect,
} from "react";
import { clamp as clampNumber } from "es-toolkit";
import { createPortal } from "react-dom";
import { Button, Tooltip, cn } from "@octop/ui";
import {
  AppWindow,
  GripHorizontal,
  PanelBottom,
  PanelRight,
  X,
} from "lucide-react";
import { useTranslation } from "react-i18next";

export type AssistantPlacement = "right" | "bottom" | "float";

function placementLabel(placement: AssistantPlacement): [string, string] {
  if (placement === "bottom") return ["assistant.dockBottom", "停靠在底部"];
  if (placement === "right") return ["assistant.dockRight", "停靠在右侧"];
  return ["assistant.undock", "取消停靠"];
}

function placementIcon(placement: AssistantPlacement) {
  if (placement === "bottom") return <PanelBottom size={14} />;
  if (placement === "right") return <PanelRight size={14} />;
  return <AppWindow size={14} />;
}

type ResizeDir = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";

const FLOAT_DIRS: ResizeDir[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
const MARGIN = 8;
const MIN_FLOAT_W = 320;
const MIN_FLOAT_H = 360;
const MIN_DOCK_W = 280;
const MIN_DOCK_H = 200;

type Geo = {
  x: number;
  y: number;
  w: number;
  h: number;
  dockW: number;
  dockH: number;
};

export function readAssistantPlacement(
  key: string,
  fallback: AssistantPlacement,
): AssistantPlacement {
  try {
    const raw = localStorage.getItem(key);
    if (raw === "right" || raw === "bottom" || raw === "float") return raw;
  } catch {
    /* 隐私模式等读不到本地存储时用默认值 */
  }
  return fallback;
}

function defaultGeo(dockW = 400): Geo {
  return {
    x: Math.max(MARGIN, window.innerWidth - 424),
    y: 88,
    w: 400,
    h: Math.min(680, window.innerHeight - 140),
    dockW,
    dockH: 300,
  };
}

function loadGeo(
  storageKey: string,
  legacy?: { widthKey?: string; heightKey?: string },
  dockW?: number,
): Geo {
  const fallback = defaultGeo(dockW);
  try {
    const raw = localStorage.getItem(`${storageKey}:geo`);
    if (raw) return { ...fallback, ...(JSON.parse(raw) as Partial<Geo>) };
    if (legacy?.widthKey) {
      const width = parseInt(localStorage.getItem(legacy.widthKey) || "", 10);
      if (Number.isFinite(width)) fallback.dockW = width;
    }
    if (legacy?.heightKey) {
      const height = parseInt(localStorage.getItem(legacy.heightKey) || "", 10);
      if (Number.isFinite(height)) fallback.dockH = height;
    }
  } catch {
    /* 坏数据直接用默认尺寸 */
  }
  return fallback;
}

function limits() {
  return {
    w: Math.max(MIN_FLOAT_W, window.innerWidth - MARGIN * 2),
    h: Math.max(MIN_FLOAT_H, window.innerHeight - MARGIN * 2),
  };
}

function clamp(x: number, y: number, w: number, h: number) {
  return {
    x: Math.min(
      Math.max(MARGIN, x),
      Math.max(MARGIN, window.innerWidth - w - MARGIN),
    ),
    y: Math.min(
      Math.max(MARGIN, y),
      Math.max(MARGIN, window.innerHeight - h - MARGIN),
    ),
  };
}

export default function AssistantFrame({
  placement,
  onPlacementChange,
  placementKey,
  storageKey,
  legacySize,
  dock = "inline",
  defaultDockWidth = 400,
  placementLocked = false,
  placements,
  hidden = false,
  title,
  headerExtra,
  onClose,
  children,
  bodyClassName,
}: {
  placement: AssistantPlacement;
  onPlacementChange: (next: AssistantPlacement) => void;
  /** 停靠方式的本地存储键，和页面布局共用。 */
  placementKey: string;
  /** 尺寸的本地存储键。 */
  storageKey: string;
  legacySize?: { widthKey?: string; heightKey?: string };
  /** inline 参与页面分栏；overlay 固定在视口边缘。 */
  dock?: "inline" | "overlay";
  /** 第一次打开右侧栏时的宽度。已记住的尺寸优先。 */
  defaultDockWidth?: number;
  placementLocked?: boolean;
  /**
   * 列出可选摆放。不传时只保留「右侧停靠 / 取消停靠」一个开关。
   * 终端需要底部、右侧和取消停靠三个按钮。
   */
  placements?: readonly AssistantPlacement[];
  /** 页签收起时不渲染。父组件保持挂载，回来仍是原来的会话。 */
  hidden?: boolean;
  title: ReactNode;
  headerExtra?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  bodyClassName?: string;
}) {
  const { t } = useTranslation();
  const frameRef = useRef<HTMLDivElement>(null);
  const [geo, setGeo] = useState<Geo>(() =>
    loadGeo(storageKey, legacySize, defaultDockWidth),
  );
  const geoRef = useRef(geo);
  useLayoutEffect(() => {
    geoRef.current = geo;
  });
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    moved: boolean;
  } | null>(null);
  const sizeRef = useRef<{
    dir: ResizeDir;
    pointerId: number;
    startX: number;
    startY: number;
    orig: Geo;
  } | null>(null);

  const floating = placement === "float";
  const overlay = dock === "overlay" || floating;

  const persist = useCallback(
    (next: Geo) => {
      geoRef.current = next;
      setGeo(next);
      try {
        localStorage.setItem(`${storageKey}:geo`, JSON.stringify(next));
      } catch {
        /* 忽略写入失败 */
      }
    },
    [storageKey],
  );

  const choose = (next: AssistantPlacement) => {
    if (placementLocked || next === placement) return;
    try {
      localStorage.setItem(placementKey, next);
    } catch {
      /* 忽略写入失败 */
    }
    onPlacementChange(next);
  };

  const onHeaderPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!floating || event.button !== 0) return;
    if (
      (event.target as HTMLElement).closest(
        "button, input, textarea, a, select, [role='combobox'], [role='menu'], [role='menuitem']",
      )
    ) {
      return;
    }
    const rect = frameRef.current?.getBoundingClientRect();
    if (!rect) return;
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      origX: rect.left,
      origY: rect.top,
      moved: false,
    };
  };

  const onResizePointerDown =
    (dir: ResizeDir) => (event: ReactPointerEvent<HTMLDivElement>) => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      sizeRef.current = {
        dir,
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        orig: geoRef.current,
      };
    };

  useEffect(() => {
    const onMove = (event: PointerEvent) => {
      const drag = dragRef.current;
      if (drag && event.pointerId === drag.pointerId) {
        const dx = event.clientX - drag.startX;
        const dy = event.clientY - drag.startY;
        if (!drag.moved && Math.abs(dx) < 3 && Math.abs(dy) < 3) return;
        drag.moved = true;
        const next = clamp(
          drag.origX + dx,
          drag.origY + dy,
          geoRef.current.w,
          geoRef.current.h,
        );
        persist({ ...geoRef.current, ...next });
        return;
      }
      const resize = sizeRef.current;
      if (!resize || event.pointerId !== resize.pointerId) return;
      const dx = event.clientX - resize.startX;
      const dy = event.clientY - resize.startY;
      const cap = limits();
      if (floating) {
        let { x, y, w, h } = resize.orig;
        if (resize.dir.includes("e")) w += dx;
        if (resize.dir.includes("s")) h += dy;
        if (resize.dir.includes("w")) {
          w -= dx;
          x += dx;
        }
        if (resize.dir.includes("n")) {
          h -= dy;
          y += dy;
        }
        w = clampNumber(w, MIN_FLOAT_W, Math.max(MIN_FLOAT_W, cap.w));
        h = clampNumber(h, MIN_FLOAT_H, Math.max(MIN_FLOAT_H, cap.h));
        if (resize.dir.includes("w")) x = resize.orig.x + (resize.orig.w - w);
        if (resize.dir.includes("n")) y = resize.orig.y + (resize.orig.h - h);
        persist({ ...geoRef.current, w, h, ...clamp(x, y, w, h) });
        return;
      }
      if (placement === "right") {
        const dockW = Math.min(
          Math.max(MIN_DOCK_W, resize.orig.dockW - dx),
          Math.min(720, window.innerWidth - 160),
        );
        persist({ ...geoRef.current, dockW });
        return;
      }
      const dockH = Math.min(
        Math.max(MIN_DOCK_H, resize.orig.dockH - dy),
        Math.min(640, window.innerHeight - 120),
      );
      persist({ ...geoRef.current, dockH });
    };
    const onUp = (event: PointerEvent) => {
      if (dragRef.current?.pointerId === event.pointerId)
        dragRef.current = null;
      if (sizeRef.current?.pointerId === event.pointerId)
        sizeRef.current = null;
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  }, [floating, persist, placement]);

  useEffect(() => {
    if (!floating) return undefined;
    const onResize = () => {
      const cap = limits();
      const w = Math.min(geoRef.current.w, cap.w);
      const h = Math.min(geoRef.current.h, cap.h);
      persist({
        ...geoRef.current,
        w,
        h,
        ...clamp(geoRef.current.x, geoRef.current.y, w, h),
      });
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [floating, persist]);

  // 下拉和选择器默认叠在 1200，浮动窗显示时通过 CSS 变量抬高浮层层级。
  useEffect(() => {
    if (hidden) return;
    const root = document.documentElement;
    root.style.setProperty("--octop-popup-z-index", "2000");
    return () => {
      root.style.removeProperty("--octop-popup-z-index");
    };
  }, [hidden]);

  if (hidden) return null;

  const dirs = floating
    ? FLOAT_DIRS
    : placement === "right"
      ? (["w"] as ResizeDir[])
      : (["n"] as ResizeDir[]);
  const shell = (
    <>
      {dirs.map((dir) => (
        <div
          key={dir}
          className={
            floating
              ? cn(
                  "absolute z-3 touch-none",
                  dir === "n" && "top-0 right-4 left-4 h-2 cursor-ns-resize",
                  dir === "s" && "right-4 bottom-0 left-4 h-2 cursor-ns-resize",
                  dir === "w" && "top-4 bottom-4 left-0 w-2 cursor-ew-resize",
                  dir === "e" && "top-4 right-0 bottom-4 w-2 cursor-ew-resize",
                  dir === "nw" && "top-0 left-0 size-4 cursor-nwse-resize",
                  dir === "ne" && "top-0 right-0 size-4 cursor-nesw-resize",
                  dir === "sw" && "bottom-0 left-0 size-4 cursor-nesw-resize",
                  dir === "se" && "right-0 bottom-0 size-4 cursor-nwse-resize",
                )
              : cn(
                  "z-3 touch-none after:absolute after:top-1/2 after:left-1/2 after:-translate-x-1/2 after:-translate-y-1/2 after:rounded-[2px] after:bg-border after:content-[''] hover:after:bg-primary",
                  dir === "w" &&
                    "relative w-1.5 flex-none cursor-ew-resize after:h-7 after:w-0.75",
                  dir === "n" &&
                    "relative h-1.5 flex-none cursor-ns-resize after:h-0.75 after:w-7",
                )
          }
          data-dir={dir}
          onPointerDown={onResizePointerDown(dir)}
        />
      ))}
      <div
        className={cn(
          "flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden",
          overlay
            ? "size-full rounded-[18px] border border-border/60 bg-card/93 shadow-[0_32px_80px_-20px_rgba(0,0,0,0.4),0_12px_32px_-12px_rgba(0,0,0,0.22)] backdrop-blur-[20px] backdrop-saturate-140"
            : placement === "right"
              ? "border-l border-border bg-background"
              : "border-t border-border bg-background",
        )}
      >
        <div
          className="flex flex-none flex-wrap items-center justify-between gap-2 border-b border-border/60 px-2.5 py-2 data-[float='1']:cursor-grab data-[float='1']:touch-none data-[float='1']:select-none data-[float='1']:active:cursor-grabbing"
          data-float={floating ? "1" : "0"}
          onPointerDown={onHeaderPointerDown}
        >
          <span className="flex min-w-0 flex-1 items-center gap-1.5 text-[13px] font-semibold">
            {floating ? (
              <GripHorizontal
                size={14}
                className="flex-none text-muted-foreground/70"
              />
            ) : null}
            <span className="truncate">{title}</span>
          </span>
          <span className="flex max-w-full flex-[1_0_auto] flex-wrap items-center justify-end gap-0.5">
            {headerExtra}
            {placementLocked ? null : placements ? (
              placements.map((item) => (
                <Tooltip key={item} title={t(...placementLabel(item))}>
                  <Button
                    size="small"
                    type="text"
                    className={
                      placement === item ? "bg-accent text-primary" : undefined
                    }
                    aria-pressed={placement === item}
                    icon={placementIcon(item)}
                    onClick={() => choose(item)}
                  />
                </Tooltip>
              ))
            ) : (
              <Tooltip
                title={
                  placement === "right"
                    ? t("assistant.undock", "取消停靠")
                    : t("assistant.dockRight", "停靠在右侧")
                }
              >
                <Button
                  size="small"
                  type="text"
                  className={
                    placement === "right" ? "bg-accent text-primary" : undefined
                  }
                  aria-pressed={placement === "right"}
                  icon={<PanelRight size={14} />}
                  onClick={() =>
                    choose(placement === "right" ? "float" : "right")
                  }
                />
              </Tooltip>
            )}
            <Button
              size="small"
              type="text"
              aria-label={t("common.close", "关闭")}
              icon={<X size={14} />}
              onClick={onClose}
            />
          </span>
        </div>
        <div
          className={cn(
            "flex min-h-0 flex-1 flex-col overflow-hidden",
            bodyClassName,
          )}
        >
          {children}
        </div>
      </div>
    </>
  );

  const frame = floating ? (
    <div
      ref={frameRef}
      className="fixed z-1450 box-border flex"
      style={{ left: geo.x, top: geo.y, width: geo.w, height: geo.h }}
    >
      {shell}
    </div>
  ) : dock === "overlay" ? (
    <div
      ref={frameRef}
      className={
        placement === "right"
          ? "fixed top-18 right-3 bottom-3 z-1450 box-border flex"
          : "fixed right-3 bottom-3 left-3 z-1450 box-border flex"
      }
      style={
        placement === "right" ? { width: geo.dockW } : { height: geo.dockH }
      }
    >
      {shell}
    </div>
  ) : (
    <div
      ref={frameRef}
      className={
        placement === "right"
          ? "relative flex h-full min-h-0 min-w-0 shrink-0 flex-row self-stretch"
          : "relative flex min-h-0 min-w-0 shrink-0 flex-col"
      }
      style={
        placement === "right" ? { width: geo.dockW } : { height: geo.dockH }
      }
    >
      {shell}
    </div>
  );

  return overlay ? createPortal(frame, document.body) : frame;
}
