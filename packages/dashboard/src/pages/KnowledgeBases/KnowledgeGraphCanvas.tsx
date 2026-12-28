import {
  memo,
  useEffect,
  useMemo,
  useRef,
  useState,
  useCallback,
  useLayoutEffect,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
} from "react";
import { Button, Tooltip, cn as cx } from "@octop/ui";
import { Minus, Plus, RotateCcw, Scan } from "lucide-react";
import { useTranslation } from "react-i18next";

import type {
  KnowledgeGraphEdge,
  KnowledgeGraphNode,
} from "@/api/modules/knowledgeBases";
import { useTheme } from "@/context/ThemeContext";
import { type LayoutPoint } from "./knowledgeGraphLayout";
import {
  centerOn,
  fitView,
  IDENTITY_VIEW,
  TYPE_COLORS,
  zoomAt,
  type GraphView,
} from "./knowledgeGraphView";
import {
  drawGraph,
  graphLabels,
  graphPalette,
  graphScene,
  screenPoint,
} from "./knowledgeGraphDrawing";
import { useGraphMotion, type GraphFrame } from "./useGraphMotion";

export const GRAPH_KEYFRAMES = `
  ${Object.entries(TYPE_COLORS)
    .map(
      ([type, color]) =>
        `.graph-type-${type} { --graph-type-color: ${color}; }`,
    )
    .join("\n")}
  @keyframes graphFadeIn { from { opacity: 0; } }
  @keyframes graphPopIn { from { opacity: 0; transform: scale(0.6); } }
  @keyframes graphCardIn { from { opacity: 0; margin-top: 4px; } }
  @keyframes graphSlideIn { from { opacity: 0; transform: translateY(6px); } }
  @keyframes graphHalo {
    0% { opacity: 0.9; transform: scale(0.85); }
    100% { opacity: 0; transform: scale(1.5); }
  }
  @keyframes graphFloat { 50% { transform: translateY(-4px); } }
  @keyframes graphShimmer {
    from { transform: translateX(-100%); }
    to { transform: translateX(100%); }
  }
`;

/** A press that moves less than this (screen px) is a click, not a drag. */
const DRAG_SLOP = 4;
const BUTTON_ZOOM = 1.4;
const FOCUS_SCALE = 1.6;
const PAN_STEP = 60;

interface Gesture {
  id: string | null;
  lastX: number;
  lastY: number;
  moved: boolean;
  pointerId: number;
}

export interface GraphLocateRequest {
  id: string;
  seq: number;
}

interface Props {
  nodes: KnowledgeGraphNode[];
  edges: KnowledgeGraphEdge[];
  /** Where each node belongs; changes are animated. */
  layout: Map<string, LayoutPoint>;
  /** Identity of the node/edge set: dragged nodes are kept until it changes. */
  layoutKey: string;
  width: number;
  height: number;
  label: string;
  selectedId: string | null;
  /** Entity highlighted from outside the canvas (e.g. a relation in the detail pane). */
  peekId: string | null;
  hiddenTypes: ReadonlySet<string>;
  /** Glide the camera to this entity whenever `seq` changes. */
  locate: GraphLocateRequest | null;
  typeClass: (type: string) => string;
  typeLabel: (type: string) => string;
  onSelect: (id: string | null) => void;
}

function KnowledgeGraphCanvas({
  nodes,
  edges,
  layout,
  layoutKey,
  width,
  height,
  label,
  selectedId,
  peekId,
  hiddenTypes,
  locate,
  typeClass,
  typeLabel,
  onSelect,
}: Props) {
  const { t } = useTranslation();
  const canvas = useRef<HTMLCanvasElement>(null);
  const tooltip = useRef<HTMLDivElement>(null);
  const percent = useRef<HTMLSpanElement>(null);
  const context = useRef<CanvasRenderingContext2D | null>(null);
  const palette = useRef<ReturnType<typeof graphPalette> | null>(null);
  const theme = useTheme();
  const gesture = useRef<Gesture | null>(null);
  const suppressClick = useRef(false);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [grabbing, setGrabbing] = useState(false);
  const [labelScale, setLabelScale] = useState(1);
  const settle = useRef<number>(0);
  // The live map changes during drag. Commit a snapshot only on release.
  const dragged = useRef(new Map<string, LayoutPoint>()).current;
  const [placed, setPlaced] = useState<Map<string, LayoutPoint>>(
    () => new Map(),
  );
  useLayoutEffect(() => {
    if (dragged.size) {
      dragged.clear();
      setPlaced(new Map());
    }
  }, [dragged, layoutKey]);
  const scene = useMemo(
    () => graphScene(nodes, edges, hiddenTypes),
    [nodes, edges, hiddenTypes],
  );
  const visible = (id: string | null) =>
    id && scene.byId.has(id) && layout.has(id) ? id : null;
  const focusId = visible(hoveredId) ?? visible(peekId) ?? visible(selectedId);
  const hovered = hoveredId ? scene.byId.get(hoveredId) : undefined;
  const labels = useMemo(
    () =>
      graphLabels(
        scene,
        new Map([...layout, ...placed]),
        labelScale,
        focusId,
        selectedId,
      ),
    [scene, layout, placed, labelScale, focusId, selectedId],
  );

  const paint = useCallback(
    (frame: GraphFrame) => {
      if (context.current && palette.current) {
        drawGraph(
          context.current,
          scene,
          frame,
          dragged,
          labels,
          palette.current,
        );
      }
      const zoom = Math.round(frame.view.scale * 100) + "%";
      if (percent.current && percent.current.textContent !== zoom) {
        percent.current.textContent = zoom;
      }
      if (hovered && tooltip.current) {
        const point = screenPoint(frame, dragged, hovered.id);
        if (!point) return;
        const below = point.y - hovered.radius < 72;
        const y = point.y + (below ? 1 : -1) * (hovered.radius + 8);
        const style = tooltip.current.style;
        style.left =
          Math.min(Math.max(point.x / width, 0.08), 0.92) * 100 + "%";
        style.top = (y / height) * 100 + "%";
        style.transform = below ? "translateX(-50%)" : "translate(-50%, -100%)";
      }
    },
    [scene, dragged, labels, hovered, width, height],
  );
  const center = useMemo(
    () => ({ x: width / 2, y: height / 2 }),
    [width, height],
  );
  const motion = useGraphMotion(layout, center, paint);

  useLayoutEffect(() => {
    const element = canvas.current!;
    const ctx = element.getContext("2d");
    context.current = ctx;
    if (!ctx) return;
    const resize = () => {
      const ratio = window.devicePixelRatio || 1;
      const w = Math.round(width * ratio);
      const h = Math.round(height * ratio);
      if (element.width !== w || element.height !== h) {
        element.width = w;
        element.height = h;
      }
      ctx.setTransform(w / width, 0, 0, h / height, 0, 0);
      motion.draw();
    };
    palette.current = graphPalette(element);
    resize();
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, [width, height, motion, theme]);

  const animateTo = useCallback(
    (view: GraphView) => {
      window.clearTimeout(settle.current);
      setLabelScale(view.scale);
      motion.setView(view, true);
    },
    [motion],
  );

  const centerNode = (id: string) => {
    const point = dragged.get(id) ?? layout.get(id);
    if (!point) return;
    animateTo(
      centerOn(
        point,
        Math.max(motion.frame.view.scale, FOCUS_SCALE),
        width,
        height,
      ),
    );
  };
  useEffect(() => {
    if (locate) centerNode(locate.id);
    // Only a new locate request moves the camera.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locate]);

  // Wheel events must be non-passive so a zoom does not scroll the page.
  useEffect(() => {
    const element = canvas.current!;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const speed = event.ctrlKey ? 0.01 : 0.0015;
      const delta = event.deltaMode === 1 ? event.deltaY * 33 : event.deltaY;
      const view = zoomAt(motion.frame.view, Math.exp(-delta * speed), {
        x: event.offsetX,
        y: event.offsetY,
      });
      motion.setView(view);
      window.clearTimeout(settle.current);
      settle.current = window.setTimeout(() => setLabelScale(view.scale), 120);
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      element.removeEventListener("wheel", onWheel);
      window.clearTimeout(settle.current);
    };
  }, [motion]);

  const hit = (event: MouseEvent<HTMLCanvasElement>) => {
    const { offsetX, offsetY } = event.nativeEvent;
    for (let i = scene.nodes.length - 1; i >= 0; i--) {
      const { id, radius } = scene.nodes[i];
      const point = screenPoint(motion.frame, dragged, id);
      if (!point) continue;
      const dx = offsetX - point.x;
      const dy = offsetY - point.y;
      if (dx * dx + dy * dy <= (radius + 3) ** 2) return id;
    }
    return null;
  };

  const onPointerDown = (event: PointerEvent<HTMLCanvasElement>) => {
    if (event.button !== 0 || gesture.current) return;
    suppressClick.current = false;
    gesture.current = {
      id: hit(event),
      lastX: event.clientX,
      lastY: event.clientY,
      moved: false,
      pointerId: event.pointerId,
    };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };
  const onPointerMove = (event: PointerEvent<HTMLCanvasElement>) => {
    const current = gesture.current;
    if (!current) {
      const id = hit(event);
      if (id !== hoveredId) setHoveredId(id);
      return;
    }
    if (event.pointerId !== current.pointerId) return;
    const dx = event.clientX - current.lastX;
    const dy = event.clientY - current.lastY;
    if (!current.moved) {
      if (dx * dx + dy * dy < DRAG_SLOP ** 2) return;
      current.moved = true;
      setGrabbing(true);
      setHoveredId(null);
    }
    current.lastX = event.clientX;
    current.lastY = event.clientY;
    const { id } = current;
    const { view, positions } = motion.frame;
    if (!id) {
      motion.setView({ ...view, x: view.x + dx, y: view.y + dy });
      return;
    }
    const point = dragged.get(id) ?? positions.get(id);
    if (!point) return;
    dragged.set(id, {
      x: point.x + dx / view.scale,
      y: point.y + dy / view.scale,
    });
    motion.draw();
  };
  const onPointerUp = (event: PointerEvent<HTMLCanvasElement>) => {
    const current = gesture.current;
    if (!current || event.pointerId !== current.pointerId) return;
    gesture.current = null;
    suppressClick.current = current.moved;
    if (current.moved) {
      setGrabbing(false);
      if (current.id) setPlaced(new Map(dragged));
    }
  };
  const onClick = (event: MouseEvent<HTMLCanvasElement>) => {
    if (!suppressClick.current) onSelect(hit(event));
    suppressClick.current = false;
  };
  const onDoubleClick = (event: MouseEvent<HTMLCanvasElement>) => {
    const id = hit(event);
    if (id) centerNode(id);
    else
      animateTo(
        zoomAt(motion.frame.view, BUTTON_ZOOM, {
          x: event.nativeEvent.offsetX,
          y: event.nativeEvent.offsetY,
        }),
      );
  };
  const zoomBy = (factor: number) =>
    animateTo(zoomAt(motion.frame.view, factor, center));
  const fit = () => {
    const shown = scene.nodes
      .map(({ id }) => dragged.get(id) ?? layout.get(id))
      .filter((point): point is LayoutPoint => Boolean(point));
    animateTo(
      dragged.size || hiddenTypes.size
        ? fitView(shown, width, height)
        : IDENTITY_VIEW,
    );
  };
  const resetLayout = () => {
    dragged.clear();
    setPlaced(new Map());
    animateTo(IDENTITY_VIEW);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const pan = (x: number, y: number) =>
      animateTo({
        ...motion.frame.view,
        x: motion.frame.view.x + x,
        y: motion.frame.view.y + y,
      });
    const actions: Record<string, () => void> = {
      "+": () => zoomBy(BUTTON_ZOOM),
      "=": () => zoomBy(BUTTON_ZOOM),
      "-": () => zoomBy(1 / BUTTON_ZOOM),
      "0": fit,
      ArrowLeft: () => pan(PAN_STEP, 0),
      ArrowRight: () => pan(-PAN_STEP, 0),
      ArrowUp: () => pan(0, PAN_STEP),
      ArrowDown: () => pan(0, -PAN_STEP),
    };
    const action = actions[event.key];
    if (!action || event.metaKey || event.ctrlKey || event.altKey) return;
    event.preventDefault();
    action();
  };

  return (
    <div
      className="absolute inset-0 size-full min-h-0 overflow-hidden bg-[radial-gradient(circle,var(--fn-border-secondary)_1px,transparent_1.2px)] bg-size-[22px_22px]"
      onKeyDown={onKeyDown}
      role="group"
      aria-label={label}
      aria-roledescription={t("knowledgeBases.graphCanvasRole")}
    >
      <style>{GRAPH_KEYFRAMES}</style>
      <canvas
        ref={canvas}
        className={cx(
          "block size-full touch-none select-none outline-none animate-[graphFadeIn_0.3s_ease-out] focus-visible:shadow-[inset_0_0_0_2px_var(--fn-color-brand)] motion-reduce:animate-none",
          grabbing
            ? "cursor-grabbing"
            : hovered
              ? "cursor-pointer"
              : "cursor-grab",
        )}
        tabIndex={0}
        aria-label={label}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onPointerLeave={() => setHoveredId(null)}
        onClick={onClick}
        onDoubleClick={onDoubleClick}
      />
      <div className="sr-only">
        {scene.nodes.map((node) => (
          <button
            type="button"
            key={node.id}
            aria-pressed={node.id === selectedId}
            onFocus={() => setHoveredId(node.id)}
            onBlur={() => setHoveredId(null)}
            onClick={() => onSelect(node.id)}
          >
            {node.name}
          </button>
        ))}
      </div>
      {hovered && !grabbing ? (
        <div
          key={hovered.id}
          ref={tooltip}
          className="pointer-events-none absolute z-2 max-w-65 rounded-(--fn-radius-md) border border-(--fn-border-secondary) bg-(--fn-bg-primary) px-2.5 py-1.5 shadow-[0_6px_20px_rgba(0,0,0,0.12)] animate-[graphCardIn_0.16s_ease-out] motion-reduce:animate-none"
          role="tooltip"
        >
          <div className="text-[13px] leading-[1.4] font-semibold wrap-break-word text-(--fn-text-primary)">
            {hovered.name}
          </div>
          <div className="mt-0.5 flex items-center gap-1 text-xs whitespace-nowrap text-(--fn-text-secondary)">
            <span
              className={cx(
                "inline-block size-2 shrink-0 rounded-full",
                typeClass(hovered.type),
              )}
            />
            {typeLabel(hovered.type)}
            <span className="text-(--fn-text-tertiary)">·</span>
            {t("knowledgeBases.graphHoverStats", {
              mentions: hovered.mentions,
              degree: hovered.degree,
            })}
          </div>
        </div>
      ) : null}
      <div
        className="absolute right-3 bottom-3 flex flex-col items-center gap-0.5 rounded-(--fn-radius-md) border border-(--fn-border-secondary) bg-(--fn-bg-primary) p-1 shadow-[0_2px_8px_rgba(0,0,0,0.06)]"
        role="toolbar"
        aria-label={label}
      >
        <Tooltip title={t("knowledgeBases.graphZoomIn")} placement="left">
          <Button
            type="text"
            size="small"
            icon={<Plus size={15} />}
            aria-label={t("knowledgeBases.graphZoomIn")}
            onClick={() => zoomBy(BUTTON_ZOOM)}
          />
        </Tooltip>
        <Tooltip title={t("knowledgeBases.graphZoomOut")} placement="left">
          <Button
            type="text"
            size="small"
            icon={<Minus size={15} />}
            aria-label={t("knowledgeBases.graphZoomOut")}
            onClick={() => zoomBy(1 / BUTTON_ZOOM)}
          />
        </Tooltip>
        <Tooltip title={t("knowledgeBases.graphFitView")} placement="left">
          <Button
            type="text"
            size="small"
            icon={<Scan size={15} />}
            aria-label={t("knowledgeBases.graphFitView")}
            onClick={fit}
          />
        </Tooltip>
        {placed.size > 0 ? (
          <Tooltip
            title={t("knowledgeBases.graphResetLayout")}
            placement="left"
          >
            <Button
              type="text"
              size="small"
              className="animate-[graphPopIn_0.2s_ease-out] motion-reduce:animate-none"
              icon={<RotateCcw size={15} />}
              aria-label={t("knowledgeBases.graphResetLayout")}
              onClick={resetLayout}
            />
          </Tooltip>
        ) : null}
        <span
          className="min-w-8.5 border-t border-(--fn-border-secondary) pt-0.5 text-center text-[11px] tabular-nums text-(--fn-text-tertiary)"
          ref={percent}
          aria-live="polite"
        >
          100%
        </span>
      </div>
    </div>
  );
}

export default memo(KnowledgeGraphCanvas);
