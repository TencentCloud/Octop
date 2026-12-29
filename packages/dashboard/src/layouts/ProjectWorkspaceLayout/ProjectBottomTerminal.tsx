import {
  lazy,
  Suspense,
  useCallback,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { useTranslation } from "react-i18next";
import { Button, Spin, Tooltip } from "@octop/ui";
import { PanelRight, X } from "lucide-react";
import { beginPointerDragSession } from "../../hooks/usePointerDragSession";
import {
  PROJECT_BOTTOM_TERMINAL_DEFAULT_HEIGHT,
  PROJECT_BOTTOM_TERMINAL_MAX_HEIGHT,
  PROJECT_BOTTOM_TERMINAL_MIN_HEIGHT,
} from "./types";

const TerminalPage = lazy(() => import("../../pages/Control/Terminal"));

interface ProjectBottomTerminalProps {
  open: boolean;
  height: number;
  workspaceId: string | null;
  workspaceTitle?: string | null;
  onHeightChange: (height: number) => void;
  onMoveToRight?: () => void;
  onClose: () => void;
}

export function ProjectBottomTerminal({
  open,
  height,
  workspaceId,
  workspaceTitle: _workspaceTitle = null,
  onHeightChange,
  onMoveToRight,
  onClose,
}: ProjectBottomTerminalProps) {
  const { t } = useTranslation();
  const [mounted, setMounted] = useState(open);
  if (open && !mounted) {
    setMounted(true);
  }
  const panelRef = useRef<HTMLDivElement | null>(null);
  const lastHeightRef = useRef(height);

  const handleResizeStart = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      const startY = e.clientY;
      const startHeight = panelRef.current?.offsetHeight ?? height;
      lastHeightRef.current = startHeight;

      beginPointerDragSession({
        pointerId: e.pointerId,
        target: e.currentTarget,
        cursor: "row-resize",
        onMove: (_clientX, clientY) => {
          const delta = startY - clientY;
          const maxCap = Math.min(
            PROJECT_BOTTOM_TERMINAL_MAX_HEIGHT,
            Math.max(
              PROJECT_BOTTOM_TERMINAL_MIN_HEIGHT,
              Math.floor(window.innerHeight * 0.6),
            ),
          );
          const next = Math.min(
            maxCap,
            Math.max(PROJECT_BOTTOM_TERMINAL_MIN_HEIGHT, startHeight + delta),
          );
          lastHeightRef.current = next;
          if (panelRef.current) {
            panelRef.current.style.height = `${next}px`;
          }
        },
        onEnd: () => {
          onHeightChange(Math.round(lastHeightRef.current));
          window.dispatchEvent(new Event("resize"));
        },
      });
    },
    [height, onHeightChange],
  );

  if (!mounted) return null;

  return (
    <div
      className="flex shrink-0 flex-col"
      style={{ display: open ? "flex" : "none" }}
      aria-hidden={!open}
    >
      {/* Horizontal gutter resizer */}
      <div
        role="separator"
        aria-orientation="horizontal"
        aria-label={t("project.terminal.resizeHeight", "调整终端高度")}
        onPointerDown={handleResizeStart}
        onDoubleClick={() =>
          onHeightChange(PROJECT_BOTTOM_TERMINAL_DEFAULT_HEIGHT)
        }
        className="group/term-resize flex h-2 w-full shrink-0 cursor-row-resize items-center justify-center bg-transparent"
      >
        <span
          aria-hidden
          className="h-0.5 w-10 rounded-full bg-border opacity-0 transition-opacity group-hover/term-resize:opacity-100"
        />
      </div>

      {/* Framed bottom terminal card */}
      <div
        ref={panelRef}
        data-testid="project-bottom-terminal"
        style={{ height }}
        className="flex min-h-0 w-full shrink-0 flex-col overflow-hidden rounded-xl border border-border/60 bg-background dark:border-white/8"
      >
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <Suspense
            fallback={
              <div className="flex flex-1 items-center justify-center">
                <Spin size="small" />
              </div>
            }
          >
            <TerminalPage
              embedded
              headerMode="seamless-bar"
              isVisible={open}
              workspaceId={workspaceId}
              headerTrailing={
                <>
                  {onMoveToRight ? (
                    <Tooltip
                      title={t("project.terminal.moveToRight", "移到右侧")}
                    >
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        onClick={onMoveToRight}
                        aria-label={t(
                          "project.terminal.moveToRight",
                          "移到右侧",
                        )}
                        className="size-6 rounded-md text-muted-foreground hover:text-foreground"
                      >
                        <PanelRight className="size-3.5" />
                      </Button>
                    </Tooltip>
                  ) : null}
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    onClick={onClose}
                    aria-label={t("common.close", "关闭")}
                    className="size-6 rounded-md text-muted-foreground hover:text-foreground"
                  >
                    <X className="size-3.5" />
                  </Button>
                </>
              }
            />
          </Suspense>
        </div>
      </div>
    </div>
  );
}
