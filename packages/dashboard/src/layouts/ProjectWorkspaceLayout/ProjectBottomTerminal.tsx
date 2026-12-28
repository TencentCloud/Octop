import {
  lazy,
  Suspense,
  useCallback,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { useTranslation } from "react-i18next";
import { Badge, Button, Spin } from "@octop/ui";
import { Terminal, X } from "lucide-react";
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
  onClose: () => void;
}

export function ProjectBottomTerminal({
  open,
  height,
  workspaceId,
  workspaceTitle = null,
  onHeightChange,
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
        className="flex min-h-0 w-full shrink-0 flex-col overflow-hidden rounded-xl border border-border/70 bg-background"
      >
        <div className="flex h-9 shrink-0 items-center gap-2 border-b border-border/60 bg-background px-3">
          <Terminal className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="text-xs font-medium text-foreground">
            {t("chat.dockTerminalTitle", "终端")}
          </span>
          {workspaceTitle && (
            <Badge
              variant="secondary"
              className="h-5 max-w-50 truncate px-1.5 font-normal text-[11px]"
            >
              {workspaceTitle}
            </Badge>
          )}
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={onClose}
            aria-label={t("common.close", "关闭")}
            className="ml-auto size-6 rounded-md text-muted-foreground hover:text-foreground"
          >
            <X className="size-3.5" />
          </Button>
        </div>

        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <Suspense
            fallback={
              <div className="flex flex-1 items-center justify-center">
                <Spin size="small" />
              </div>
            }
          >
            <TerminalPage embedded isVisible={open} workspaceId={workspaceId} />
          </Suspense>
        </div>
      </div>
    </div>
  );
}
