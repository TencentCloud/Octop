import {
  useCallback,
  useState,
  type CSSProperties,
  type PointerEvent,
} from "react";
import { beginPointerDragSession } from "@/hooks/usePointerDragSession";

const MARGIN = 12;

const clamp = (value: number, low: number, high: number) =>
  Math.max(low, Math.min(value, Math.max(low, high)));

/**
 * Lets the user pull the docked capsule off what it covers, by its header.
 * The capsule keeps its distance to the nearer edge, so growing with a
 * question card moves it away from that edge and never out of the picture.
 */
export function useDockDrag() {
  const [style, setStyle] = useState<CSSProperties>();

  const onPointerDown = useCallback((event: PointerEvent<HTMLElement>) => {
    const from = event.target as HTMLElement;
    const dock = event.currentTarget;
    const area = dock.offsetParent;
    if (event.button !== 0 || !area) return;
    if (!from.closest("header") || from.closest("button")) return;
    event.preventDefault();

    const box = dock.getBoundingClientRect();
    const bounds = area.getBoundingClientRect();
    const start = { x: event.clientX, y: event.clientY };
    let left = box.left - bounds.left;
    let top = box.top - bounds.top;
    const origin = { left, top };
    const maxTop = bounds.height - box.height - MARGIN;
    let moved = false;
    beginPointerDragSession({
      pointerId: event.pointerId,
      target: dock,
      cursor: "grabbing",
      onMove: (x, y) => {
        left = clamp(
          origin.left + x - start.x,
          MARGIN,
          bounds.width - box.width - MARGIN,
        );
        top = clamp(origin.top + y - start.y, MARGIN, maxTop);
        if (left !== origin.left || top !== origin.top) moved = true;
        dock.style.transform = `translate(${left - origin.left}px, ${top - origin.top}px)`;
      },
      onEnd: () => {
        dock.style.transform = "";
        if (!moved) return;
        // Relative to the width, and kept inside after the window shrinks.
        const half = box.width / 2;
        const inset = half + MARGIN;
        const center = `clamp(min(${inset}px, 50%), ${((left + half) / bounds.width) * 100}%, max(100% - ${inset}px, 50%))`;
        setStyle(
          top < maxTop / 2
            ? { left: center, top, bottom: "auto" }
            : {
                left: center,
                bottom: bounds.height - box.height - top,
              },
        );
      },
    });
  }, []);

  return { style, onPointerDown };
}
