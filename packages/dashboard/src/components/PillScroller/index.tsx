import { cn } from "@octop/ui";
import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";

export interface PillOption {
  value: string;
  label: string;
}

function ScrollArrow({
  show,
  side,
  label,
  onClick,
}: {
  show: boolean;
  side: "prev" | "next";
  label: string;
  onClick: () => void;
}) {
  return (
    <AnimatePresence initial={false}>
      {show ? (
        <motion.button
          key={side}
          type="button"
          className={cn(
            "group absolute inset-y-0 z-[1] m-0 flex w-12 cursor-pointer items-center border-0 p-0 text-foreground/80 hover:text-foreground",
            side === "prev"
              ? "left-0 justify-start bg-[linear-gradient(to_right,var(--background)_36%,transparent)]"
              : "right-0 justify-end bg-[linear-gradient(to_left,var(--background)_36%,transparent)]",
          )}
          aria-label={label}
          initial={false}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={onClick}
        >
          <span className="relative z-[1] inline-flex size-[22px] items-center justify-center rounded-full border border-border bg-background transition-[background-color,border-color] duration-150 group-hover:border-muted-foreground group-hover:bg-accent">
            {side === "prev" ? (
              <ChevronLeft size={14} />
            ) : (
              <ChevronRight size={14} />
            )}
          </span>
        </motion.button>
      ) : null}
    </AnimatePresence>
  );
}

/** One-row pills that scroll with the trackpad, a drag, or the end arrows. */
export default function PillScroller({
  options,
  active,
  onSelect,
  prevLabel,
  nextLabel,
  className,
}: {
  options: PillOption[];
  active: string;
  onSelect: (value: string) => void;
  prevLabel: string;
  nextLabel: string;
  className?: string;
}) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef({
    pointerId: -1,
    startX: 0,
    startScroll: 0,
    moved: false,
  });
  const [edges, setEdges] = useState({ left: false, right: false });

  const updateEdges = useCallback(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const max = el.scrollWidth - el.clientWidth;
    const left = el.scrollLeft > 2;
    const right = max - el.scrollLeft > 2;
    setEdges((prev) =>
      prev.left === left && prev.right === right ? prev : { left, right },
    );
  }, []);

  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    updateEdges();
    el.addEventListener("scroll", updateEdges, { passive: true });
    const observer = new ResizeObserver(updateEdges);
    observer.observe(el);
    return () => {
      el.removeEventListener("scroll", updateEdges);
      observer.disconnect();
    };
  }, [options, updateEdges]);

  const scrollByDir = (dir: -1 | 1) => {
    const el = scrollerRef.current;
    if (!el) return;
    el.scrollBy({
      left: dir * Math.max(160, Math.round(el.clientWidth * 0.7)),
      behavior: "smooth",
    });
  };

  return (
    <div className={cn("relative mt-3 mb-4 min-w-0", className)}>
      <ScrollArrow
        show={edges.left}
        side="prev"
        label={prevLabel}
        onClick={() => scrollByDir(-1)}
      />
      <div
        ref={scrollerRef}
        className="octop-no-scrollbar flex min-w-0 cursor-grab flex-nowrap items-center gap-2 overflow-x-auto overflow-y-hidden overscroll-x-contain select-none [-webkit-overflow-scrolling:touch] active:cursor-grabbing"
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          const el = scrollerRef.current;
          if (!el || el.scrollWidth <= el.clientWidth + 1) return;
          // Capture only after the pointer actually drags. Capturing on
          // pointerdown retargets the click away from the pill.
          dragRef.current = {
            pointerId: event.pointerId,
            startX: event.clientX,
            startScroll: el.scrollLeft,
            moved: false,
          };
        }}
        onPointerMove={(event) => {
          const drag = dragRef.current;
          if (drag.pointerId !== event.pointerId) return;
          const el = scrollerRef.current;
          if (!el) return;
          const dx = event.clientX - drag.startX;
          if (!drag.moved) {
            if (Math.abs(dx) <= 6) return;
            drag.moved = true;
            el.setPointerCapture(event.pointerId);
          }
          el.scrollLeft = drag.startScroll - dx;
        }}
        onPointerUp={(event) => {
          if (dragRef.current.pointerId !== event.pointerId) return;
          dragRef.current.pointerId = -1;
        }}
        onPointerCancel={() => {
          dragRef.current.pointerId = -1;
          dragRef.current.moved = false;
        }}
        onClickCapture={(event) => {
          if (!dragRef.current.moved) return;
          dragRef.current.moved = false;
          event.preventDefault();
          event.stopPropagation();
        }}
      >
        {options.map((opt) => {
          const selected = active === opt.value;
          return (
              <button
                key={opt.value || "__all"}
                type="button"
                aria-pressed={selected}
                className={cn(
                  "m-0 shrink-0 cursor-pointer appearance-none rounded-full border border-transparent px-3 py-[5px] text-[13px] leading-5 font-medium whitespace-nowrap transition-[background-color,color,border-color] duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
                  selected
                    ? "bg-primary text-primary-foreground hover:bg-primary/90"
                    : "bg-muted text-foreground/80 hover:bg-accent hover:text-foreground",
                )}
                onClick={() => onSelect(opt.value)}
              >
              {opt.label}
            </button>
          );
        })}
      </div>
      <ScrollArrow
        show={edges.right}
        side="next"
        label={nextLabel}
        onClick={() => scrollByDir(1)}
      />
    </div>
  );
}
