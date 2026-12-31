import {
  useCallback,
  useRef,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";
import { useTranslation } from "react-i18next";
import { beginPointerDragSession } from "../../hooks/usePointerDragSession";
import {
  PROJECT_CHAT_COLUMN_DEFAULT_WIDTH,
  PROJECT_CHAT_COLUMN_MAX_WIDTH,
  PROJECT_CHAT_COLUMN_MIN_WIDTH,
} from "./types";

interface ProjectColumnWidthResizerProps {
  chatPageRef: RefObject<HTMLDivElement | null>;
  width: number;
  onWidthChange: (width: number) => void;
}

export function ProjectColumnWidthResizer({
  chatPageRef,
  width,
  onWidthChange,
}: ProjectColumnWidthResizerProps) {
  const { t } = useTranslation();
  const lastWidthRef = useRef(width);

  const handlePointerDown = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      const startX = e.clientX;
      const startWidth = width;
      lastWidthRef.current = startWidth;

      beginPointerDragSession({
        pointerId: e.pointerId,
        target: e.currentTarget,
        cursor: "col-resize",
        onMove: (clientX) => {
          // Centered column expands symmetrically on both sides.
          const delta = (clientX - startX) * 2;
          const next = Math.min(
            PROJECT_CHAT_COLUMN_MAX_WIDTH,
            Math.max(
              PROJECT_CHAT_COLUMN_MIN_WIDTH,
              Math.round(startWidth + delta),
            ),
          );
          lastWidthRef.current = next;
          chatPageRef.current?.style.setProperty(
            "--chat-column-max",
            `${next}px`,
          );
        },
        onEnd: () => {
          onWidthChange(lastWidthRef.current);
        },
      });
    },
    [chatPageRef, onWidthChange, width],
  );

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={t("project.overview.resizeContentWidth", "调整内容宽度")}
      title={t(
        "project.overview.resizeContentWidthHint",
        "拖动调整内容宽度，双击恢复默认",
      )}
      onPointerDown={handlePointerDown}
      onDoubleClick={() => onWidthChange(PROJECT_CHAT_COLUMN_DEFAULT_WIDTH)}
      className="group/col-resize absolute top-14 right-1 bottom-24 z-4 hidden w-2.5 cursor-col-resize items-center justify-center lg:flex"
    >
      <span
        aria-hidden
        className="h-14 w-0.5 rounded-full bg-border opacity-0 transition-opacity group-hover/col-resize:opacity-100"
      />
    </div>
  );
}
