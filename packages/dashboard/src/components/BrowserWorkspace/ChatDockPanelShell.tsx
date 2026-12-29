import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Dropdown,
  Tooltip,
  cn,
  useCommittedRef,
  type MenuProps,
} from "@octop/ui";
import { useTranslation } from "react-i18next";
import {
  Check,
  Maximize2,
  Minimize2,
  MoreVertical,
  PanelBottom,
  PanelRight,
  PictureInPicture2,
  X,
} from "lucide-react";
import { beginPointerDragSession } from "@/hooks/usePointerDragSession";
import type { PanelMode } from "./index";

interface ChatDockPanelShellProps {
  mode: PanelMode;
  onModeChange: (mode: PanelMode) => void;
  onClose: () => void;
  style?: React.CSSProperties;
  /** Left-side title (filename / “远程浏览器”). */
  title?: React.ReactNode;
  /** Content actions left of the layout/close group (mode, refresh, download…). */
  toolbarActions?: React.ReactNode;
  /**
   * True while a portaled overlay (e.g. add-tab menu) is open so popup mask
   * clicks do not close the dock while the menu is dismissing.
   */
  overlayMenuOpen?: boolean;
  /** Align right-dock header height to h-11 (44px) with ProjectStageHeader. */
  projectFramed?: boolean;
  /** Whether the right dock is maximized across the stage in framed mode. */
  maximized?: boolean;
  /** Toggle maximize/restore for the framed right dock. */
  onToggleMaximize?: () => void;
  children: React.ReactNode;
}

const POPUP_MIN_W = 360;
const POPUP_MIN_H = 280;

/**
 * Stacking for floating dock. Keep inline Tailwind z-index classes (z-[1100] mask / z-[1101] popup)
 * and popup z-index hierarchy in sync:
 * Antd Dropdown defaults (~1050) sit *under* the panel without POPUP_Z.menu.
 */
const POPUP_Z = {
  mask: 1100,
  panel: 1101,
  menu: 2100,
} as const;

/** z-index for dock dropdowns portaled to ``document.body`` over popup mode. */
export const CHAT_DOCK_POPUP_MENU_Z = POPUP_Z.menu;

/**
 * Clear drag/placement offsets written outside React.
 * Docked width and height come from the parent resizable track. Popup
 * corner-resize is the only writer of inline size, and only while floating.
 */
function clearPopupPlacementStyles(panel: HTMLElement | null) {
  if (!panel) return;
  for (const prop of ["left", "top", "right", "bottom", "transform"] as const) {
    panel.style.removeProperty(prop);
  }
}

/**
 * Drop size written by corner-resize only when React is not driving that axis.
 * Clearing React-owned ``width`` (right dock) collapses the panel to empty.
 */
function clearPopupSizeIfUnowned(
  panel: HTMLElement | null,
  reactStyle?: React.CSSProperties,
) {
  if (!panel) return;
  if (reactStyle?.width === undefined) {
    panel.style.removeProperty("width");
  }
  if (reactStyle?.height === undefined) {
    panel.style.removeProperty("height");
  }
}

/** Leave popup → right/bottom: placement always; size only if unowned. */
function clearWhenLeavingPopup(
  panel: HTMLElement | null,
  reactStyle?: React.CSSProperties,
) {
  clearPopupPlacementStyles(panel);
  clearPopupSizeIfUnowned(panel, reactStyle);
}

/** Enter/exit fullscreen or reset centered popup: CSS owns geometry. */
function clearAllPopupCommandStyles(panel: HTMLElement | null) {
  clearPopupPlacementStyles(panel);
  if (!panel) return;
  panel.style.removeProperty("width");
  panel.style.removeProperty("height");
}

/**
 * Shared chat dock chrome for file / browser panels: layout mode switch
 * (bottom / right / popup), centered-draggable popup, corner resize, fullscreen
 * (popup only), and close.
 *
 * Popup move/resize mutate the panel DOM directly (rAF) so heavy children
 * (Monaco / markdown) are not React-re-rendered on every pointermove.
 * ``data-dock-resizing`` lets editors pause ``automaticLayout`` until pointerup.
 */
const ChatDockPanelShell: React.FC<ChatDockPanelShellProps> = ({
  mode,
  onModeChange,
  onClose,
  style,
  title,
  toolbarActions,
  overlayMenuOpen = false,
  projectFramed = false,
  maximized = false,
  onToggleMaximize,
  children,
}) => {
  const { t } = useTranslation();
  const framedRight = Boolean(projectFramed && mode === "right");
  const panelRef = useRef<HTMLDivElement | null>(null);
  const prevModeRef = useRef<PanelMode>(mode);
  const styleRef = useCommittedRef(style);
  const [popupPos, setPopupPos] = useState<{ x: number; y: number } | null>(
    null,
  );
  const [isPopupDragging, setIsPopupDragging] = useState(false);
  const [isPopupResizing, setIsPopupResizing] = useState(false);
  /** Popup-only: expand to full viewport (not a separate PanelMode). */
  const [popupFullscreen, setPopupFullscreen] = useState(false);
  const [layoutMenuOpen, setLayoutMenuOpen] = useState(false);
  const popupDragRef = useRef<{
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);
  const popupSizeRef = useRef<{
    startX: number;
    startY: number;
    origW: number;
    origH: number;
    origLeft: number;
    origTop: number;
  } | null>(null);
  const pendingPosRef = useRef<{ x: number; y: number } | null>(null);
  // After a drag, the mouseup can land on the mask (panel has pointer-events:
  // none while dragging) and would otherwise fire a spurious close.
  const suppressMaskCloseRef = useRef(false);

  const setResizingFlag = useCallback((on: boolean) => {
    const panel = panelRef.current;
    if (!panel) return;
    if (on) panel.setAttribute("data-dock-resizing", "1");
    else panel.removeAttribute("data-dock-resizing");
  }, []);

  // Only when the dock mode actually changes: drop drag state + rogue
  // inline geometry. Right/bottom ``style`` is a fresh object on every chat
  // render (width/height literals), so it must not be a dependency — that
  // was closing the layout menu a couple of seconds after it opened.
  // Do not clear size on ordinary right/bottom mounts (wipes React width).
  useEffect(() => {
    const prev = prevModeRef.current;
    prevModeRef.current = mode;
    if (prev === mode) return;

    setLayoutMenuOpen(false);
    if (mode === "popup") return;

    setPopupPos(null);
    setIsPopupDragging(false);
    setIsPopupResizing(false);
    setPopupFullscreen(false);
    if (prev === "popup") {
      clearWhenLeavingPopup(panelRef.current, styleRef.current);
    }
  }, [mode, styleRef]);

  // Esc exits fullscreen only (keeps popup open).
  useEffect(() => {
    if (mode !== "popup" || !popupFullscreen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      setPopupFullscreen(false);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [mode, popupFullscreen]);

  // Enter/exit fullscreen: CSS owns size; drop command styles + nudge editors.
  useEffect(() => {
    if (mode !== "popup") return;
    clearAllPopupCommandStyles(panelRef.current);
    setPopupPos(null);
    setIsPopupDragging(false);
    setIsPopupResizing(false);
    setResizingFlag(true);
    const t = window.setTimeout(() => {
      setResizingFlag(false);
      window.dispatchEvent(new Event("resize"));
    }, 50);
    return () => {
      window.clearTimeout(t);
      setResizingFlag(false);
    };
  }, [popupFullscreen, mode, setResizingFlag]);

  const handlePopupDragStart = useCallback(
    (e: React.PointerEvent) => {
      if (mode !== "popup" || popupFullscreen || e.button !== 0) return;
      const target = e.target as HTMLElement;
      if (
        target.closest("button") ||
        target.closest("input") ||
        target.closest("a") ||
        target.closest('[role="button"]') ||
        target.closest('[role="tab"]') ||
        target.closest('[data-slot="select-trigger"]') ||
        target.closest('[data-slot="segmented"]') ||
        target.closest('[data-slot="dropdown-trigger"]') ||
        target.closest('[data-slot="dock-popup-resize-handle"]')
      ) {
        return;
      }
      e.preventDefault();
      const panel = panelRef.current;
      if (!panel) return;
      const handle = e.currentTarget as HTMLElement;
      const rect = panel.getBoundingClientRect();
      // Lock centered (transform) position into left/top before the first move.
      const origin = popupPos ?? { x: rect.left, y: rect.top };
      if (!popupPos) {
        panel.style.left = `${origin.x}px`;
        panel.style.top = `${origin.y}px`;
        panel.style.right = "auto";
        panel.style.bottom = "auto";
        panel.style.transform = "none";
        setPopupPos(origin);
      }
      popupDragRef.current = {
        startX: e.clientX,
        startY: e.clientY,
        origX: origin.x,
        origY: origin.y,
      };
      pendingPosRef.current = origin;
      setIsPopupDragging(true);

      beginPointerDragSession({
        pointerId: e.pointerId,
        target: handle,
        onMove: (clientX, clientY) => {
          const drag = popupDragRef.current;
          if (!drag) return;
          const dx = clientX - drag.startX;
          const dy = clientY - drag.startY;
          const el = panelRef.current;
          let newX = drag.origX + dx;
          let newY = drag.origY + dy;
          if (el) {
            const w = el.offsetWidth;
            const h = el.offsetHeight;
            newX = Math.max(0, Math.min(newX, window.innerWidth - w));
            newY = Math.max(0, Math.min(newY, window.innerHeight - h));
          }
          pendingPosRef.current = { x: newX, y: newY };
          if (panelRef.current) {
            panelRef.current.style.left = `${newX}px`;
            panelRef.current.style.top = `${newY}px`;
          }
        },
        onEnd: () => {
          const finalPos = pendingPosRef.current;
          pendingPosRef.current = null;
          popupDragRef.current = null;
          suppressMaskCloseRef.current = true;
          setIsPopupDragging(false);
          if (finalPos) setPopupPos(finalPos);
          window.setTimeout(() => {
            suppressMaskCloseRef.current = false;
          }, 0);
        },
      });
    },
    [mode, popupFullscreen, popupPos],
  );

  const handlePopupResizeStart = useCallback(
    (e: React.PointerEvent) => {
      if (mode !== "popup" || popupFullscreen || e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      const panel = panelRef.current;
      if (!panel) return;
      const handle = e.currentTarget as HTMLElement;

      const rect = panel.getBoundingClientRect();
      // Ensure placed coordinates before resizing a centered popup.
      if (!popupPos) {
        panel.style.left = `${rect.left}px`;
        panel.style.top = `${rect.top}px`;
        panel.style.right = "auto";
        panel.style.bottom = "auto";
        panel.style.transform = "none";
        setPopupPos({ x: rect.left, y: rect.top });
      }

      popupSizeRef.current = {
        startX: e.clientX,
        startY: e.clientY,
        origW: rect.width,
        origH: rect.height,
        origLeft: rect.left,
        origTop: rect.top,
      };
      setIsPopupResizing(true);
      setResizingFlag(true);

      beginPointerDragSession({
        pointerId: e.pointerId,
        target: handle,
        cursor: "nwse-resize",
        onMove: (clientX, clientY) => {
          const start = popupSizeRef.current;
          if (!start || !panelRef.current) return;
          const maxW = window.innerWidth - start.origLeft - 8;
          const maxH = window.innerHeight - start.origTop - 8;
          const w = Math.min(
            maxW,
            Math.max(POPUP_MIN_W, start.origW + (clientX - start.startX)),
          );
          const h = Math.min(
            maxH,
            Math.max(POPUP_MIN_H, start.origH + (clientY - start.startY)),
          );
          panelRef.current.style.width = `${w}px`;
          panelRef.current.style.height = `${h}px`;
        },
        onEnd: () => {
          popupSizeRef.current = null;
          setIsPopupResizing(false);
          setResizingFlag(false);
        },
      });
    },
    [mode, popupFullscreen, popupPos, setResizingFlag],
  );

  const blockMaskClose = layoutMenuOpen || overlayMenuOpen || popupFullscreen;

  const handleMaskClick = useCallback(() => {
    if (
      suppressMaskCloseRef.current ||
      isPopupDragging ||
      isPopupResizing ||
      blockMaskClose
    ) {
      // Fullscreen / open menus cover the mask visually; don't close on stray clicks.
      return;
    }
    onClose();
  }, [blockMaskClose, isPopupDragging, isPopupResizing, onClose]);

  const applyLayoutMode = useCallback(
    (next: PanelMode) => {
      if (next === mode) return;
      if (mode === "popup") {
        setPopupFullscreen(false);
        // Clear before mode switch; right/bottom `style` still intact on next paint.
        clearWhenLeavingPopup(panelRef.current, style);
      }
      onModeChange(next);
    },
    [mode, onModeChange, style],
  );

  const toolbarStyle: React.CSSProperties | undefined = popupFullscreen
    ? { cursor: "default" }
    : undefined;

  const togglePopupFullscreen = useCallback(() => {
    setPopupFullscreen((v) => !v);
  }, []);

  const popupStyle: React.CSSProperties | undefined =
    mode === "popup" && popupFullscreen
      ? { ...style }
      : mode === "popup" && popupPos
        ? {
            ...style,
            left: popupPos.x,
            top: popupPos.y,
            right: "auto",
            bottom: "auto",
            transform: "none",
          }
        : style;

  const layoutMenuItems: MenuProps["items"] = useMemo(
    () => [
      {
        key: "bottom",
        label: t("browserWorkspace.panelBottom"),
        icon: <PanelBottom size={14} />,
        extra: mode === "bottom" ? <Check size={14} /> : undefined,
      },
      {
        key: "right",
        label: t("browserWorkspace.panelRight"),
        icon: <PanelRight size={14} />,
        extra: mode === "right" ? <Check size={14} /> : undefined,
      },
      {
        key: "popup",
        label: t("browserWorkspace.panelPopup"),
        icon: <PictureInPicture2 size={14} />,
        extra: mode === "popup" ? <Check size={14} /> : undefined,
      },
    ],
    [mode, t],
  );

  const toolbarIconBtnClass =
    "inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent p-0 leading-none text-foreground/80 hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary";

  const panel = (
    <div
      ref={panelRef}
      data-dock-panel=""
      className={cn(
        "relative flex h-full flex-col text-foreground",
        framedRight ? "bg-transparent" : "bg-background",
        mode === "bottom" &&
          "min-h-0 w-full min-w-0 overflow-hidden border-t border-l-0 border-border",
        mode === "right" &&
          "min-h-0 w-full min-w-0 overflow-hidden rounded-none border-0 shadow-none",
        mode === "popup" &&
          "fixed top-1/2 left-1/2 z-1101 h-150 max-h-[calc(100vh-48px)] w-180 max-w-[calc(100vw-48px)] -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-md border border-border shadow-lg",
        mode === "popup" &&
          popupPos &&
          !popupFullscreen &&
          "translate-x-0 translate-y-0",
        isPopupDragging && "pointer-events-none select-none",
        isPopupResizing && "select-none",
        popupFullscreen &&
          "inset-0! top-0! right-0! bottom-0! left-0! h-screen! max-h-screen! w-screen! max-w-screen! translate-x-0! translate-y-0! rounded-none! border-0! shadow-none!",
      )}
      style={popupStyle}
    >
      <div
        className={cn(
          "octop-dock-toolbar relative z-2 box-border flex items-center gap-2 overflow-hidden text-foreground",
          framedRight
            ? "h-11 max-h-11 min-h-11 flex-[0_0_44px] cursor-default border-b-0 bg-transparent px-1"
            : "h-(--fn-chat-chrome-height,52px) max-h-(--fn-chat-chrome-height,52px) min-h-(--fn-chat-chrome-height,52px) flex-[0_0_var(--fn-chat-chrome-height,52px)] cursor-grab border-b-0 bg-background pr-3 pl-4 active:cursor-grabbing",
        )}
        onPointerDown={handlePopupDragStart}
        style={toolbarStyle}
      >
        <div className="octop-dock-toolbar-title flex max-w-none min-w-0 flex-1 items-center gap-2 overflow-hidden text-sm leading-[1.3] font-normal text-(--chat-title-color,var(--foreground))">
          {title}
        </div>
        {toolbarActions ? (
          <div className="octop-dock-toolbar-actions flex min-h-0 min-w-0 shrink items-center gap-1.5 overflow-x-auto">
            {toolbarActions}
          </div>
        ) : null}
        <div className="flex shrink-0 items-center gap-0.5">
          {framedRight ? (
            <>
              {onToggleMaximize ? (
                <Tooltip
                  title={
                    maximized
                      ? t("project.dock.restore", "还原")
                      : t("project.dock.maximize", "最大化")
                  }
                >
                  <button
                    type="button"
                    className={toolbarIconBtnClass}
                    onClick={onToggleMaximize}
                    onPointerDown={(e) => e.stopPropagation()}
                    aria-label={
                      maximized
                        ? t("project.dock.restore", "还原")
                        : t("project.dock.maximize", "最大化")
                    }
                    aria-pressed={maximized}
                  >
                    {maximized ? (
                      <Minimize2 size={15} strokeWidth={1.8} />
                    ) : (
                      <Maximize2 size={15} strokeWidth={1.8} />
                    )}
                  </button>
                </Tooltip>
              ) : null}
              <Tooltip title={t("chat.closeSidePanel", "收起侧栏")}>
                <button
                  type="button"
                  className={toolbarIconBtnClass}
                  onClick={onClose}
                  onPointerDown={(e) => e.stopPropagation()}
                  aria-label={t("chat.closeSidePanel", "收起侧栏")}
                >
                  <PanelRight size={15} strokeWidth={1.8} />
                </button>
              </Tooltip>
            </>
          ) : (
            <>
              {mode === "popup" && (
                <Tooltip
                  title={
                    popupFullscreen
                      ? t("browserWorkspace.exitFullscreen", "退出全屏")
                      : t("browserWorkspace.enterFullscreen", "全屏")
                  }
                >
                  <button
                    type="button"
                    className={toolbarIconBtnClass}
                    onClick={togglePopupFullscreen}
                    onPointerDown={(e) => e.stopPropagation()}
                    aria-label={
                      popupFullscreen
                        ? t("browserWorkspace.exitFullscreen", "退出全屏")
                        : t("browserWorkspace.enterFullscreen", "全屏")
                    }
                    aria-pressed={popupFullscreen}
                  >
                    {popupFullscreen ? (
                      <Minimize2 size={16} strokeWidth={1.8} />
                    ) : (
                      <Maximize2 size={16} strokeWidth={1.8} />
                    )}
                  </button>
                </Tooltip>
              )}
              <Dropdown
                menu={{
                  items: layoutMenuItems,
                  selectedKeys: [mode],
                  onClick: ({ key }) => applyLayoutMode(key as PanelMode),
                }}
                trigger={["click"]}
                placement="bottomRight"
                getPopupContainer={() => document.body}
                open={layoutMenuOpen}
                onOpenChange={setLayoutMenuOpen}
                overlayStyle={
                  mode === "popup" ? { zIndex: POPUP_Z.menu } : undefined
                }
                overlayClassName={mode === "popup" ? "!z-[2100]" : undefined}
              >
                <button
                  type="button"
                  className={toolbarIconBtnClass}
                  aria-label={t("browserWorkspace.panelLayout", "面板布局")}
                  onPointerDown={(e) => e.stopPropagation()}
                >
                  <MoreVertical size={16} strokeWidth={1.8} />
                </button>
              </Dropdown>
              <button
                type="button"
                className={toolbarIconBtnClass}
                onClick={onClose}
                onPointerDown={(e) => e.stopPropagation()}
                aria-label={t("common.close", "关闭")}
              >
                <X size={14} strokeWidth={1.8} />
              </button>
            </>
          )}
        </div>
      </div>
      {framedRight ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-border/45 bg-background dark:border-white/6">
          {children}
        </div>
      ) : (
        children
      )}
      {mode === "popup" && !popupFullscreen && (
        <div
          data-slot="dock-popup-resize-handle"
          className="absolute right-0 bottom-0 z-5 size-4 cursor-nwse-resize touch-none after:absolute after:right-0.75 after:bottom-0.75 after:size-2 after:border-r-2 after:border-b-2 after:border-muted-foreground/70 after:opacity-70 after:content-[''] hover:after:border-foreground hover:after:opacity-100"
          onPointerDown={handlePopupResizeStart}
          role="separator"
          aria-orientation="horizontal"
          aria-label={t("chat.resizePopup", "调整窗口大小")}
        />
      )}
    </div>
  );

  if (mode !== "popup") {
    return panel;
  }

  return (
    <>
      <div
        className={cn(
          "fixed inset-0 z-1100 bg-black/45 dark:bg-black/65",
          popupFullscreen && "bg-black/85!",
        )}
        onClick={handleMaskClick}
        aria-hidden
        style={blockMaskClose ? { pointerEvents: "none" } : undefined}
      />
      {panel}
    </>
  );
};

export default ChatDockPanelShell;
