import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
} from "react";
import { Button, Tooltip } from "@/ui";
import { Minus, Plus, RotateCcw, Scan } from "lucide-react";
import { useTranslation } from "react-i18next";
import cx from "classnames";

import type {
  KnowledgeGraphEdge,
  KnowledgeGraphNode,
} from "../../api/modules/knowledgeBases";
import { neighborIds, type LayoutPoint } from "./knowledgeGraphLayout";
import {
  centerOn,
  entityType,
  fitView,
  IDENTITY_VIEW,
  placeLabels,
  type LabelBox,
  zoomAt,
  type GraphView,
} from "./knowledgeGraphView";
import { useAnimatedLayout, useAnimatedView } from "./useGraphMotion";

export const GRAPH_KEYFRAMES = `
  @keyframes graphFadeIn { from { opacity: 0; } }
  @keyframes graphPopIn { from { opacity: 0; transform: scale(0.6); } }
  @keyframes graphCardIn { from { opacity: 0; margin-top: 4px; } }
  @keyframes graphSlideIn { from { opacity: 0; transform: translateY(6px); } }
  @keyframes graphHalo {
    0% { opacity: 0.9; transform: scale(0.85); }
    100% { opacity: 0; transform: scale(1.5); }
  }
  @keyframes graphFloat { 50% { transform: translateY(-4px); } }
  @keyframes graphEdgeFlow {
    to { stroke-dashoffset: calc(var(--graph-dash, 10px) * -1); }
  }
  @keyframes graphShimmer {
    from { transform: translateX(-100%); }
    to { transform: translateX(100%); }
  }
`;

const LABEL_CHARS = 18;
const LABEL_SIZE = 12;
const EDGE_LABEL_SIZE = 11;
/** A press that moves less than this (screen px) is a click, not a drag. */
const DRAG_SLOP = 4;
const BUTTON_ZOOM = 1.4;
const FOCUS_SCALE = 1.6;
const PAN_STEP = 60;

interface Gesture {
  kind: "pan" | "node";
  id: string | null;
  startX: number;
  startY: number;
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

export default function KnowledgeGraphCanvas({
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
  const svgRef = useRef<SVGSVGElement>(null);
  const { view, viewRef, setView, animateTo } = useAnimatedView();
  const frame = useAnimatedLayout(
    layout,
    useMemo(() => ({ x: width / 2, y: height / 2 }), [width, height]),
  );
  const [dragged, setDragged] = useState<Map<string, LayoutPoint>>(new Map());
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [grabbing, setGrabbing] = useState(false);
  const gesture = useRef<Gesture | null>(null);
  const suppressClick = useRef(false);

  // A new node set means a new layout; hand-placed nodes no longer fit it.
  useEffect(() => setDragged(new Map()), [layoutKey]);

  const positions = useMemo(() => {
    if (dragged.size === 0) return frame.positions;
    const merged = new Map(frame.positions);
    dragged.forEach((point, id) => {
      if (merged.has(id)) merged.set(id, point);
    });
    return merged;
  }, [frame.positions, dragged]);
  const positionsRef = useRef(positions);
  positionsRef.current = positions;

  const visibleNodes = useMemo(
    () => nodes.filter((node) => !hiddenTypes.has(entityType(node.type))),
    [nodes, hiddenTypes],
  );
  const visibleIds = useMemo(
    () => new Set(visibleNodes.map((node) => node.id)),
    [visibleNodes],
  );
  const visibleEdges = useMemo(
    () =>
      edges.filter(
        (edge) => visibleIds.has(edge.source) && visibleIds.has(edge.target),
      ),
    [edges, visibleIds],
  );
  const maxMentions = useMemo(
    () => Math.max(1, ...nodes.map((node) => node.mentions)),
    [nodes],
  );

  const visible = (id: string | null) =>
    id !== null && visibleIds.has(id) && positions.has(id) ? id : null;
  // A selected entity that the search or a legend filter hides must not dim what is shown.
  const focusId = visible(hoveredId) ?? visible(peekId) ?? visible(selectedId);
  const focusNeighbors = useMemo(
    () => (focusId ? neighborIds(focusId, visibleEdges) : new Set<string>()),
    [focusId, visibleEdges],
  );

  const radiusOf = (node: KnowledgeGraphNode) =>
    (6 + 10 * Math.sqrt(node.mentions / maxMentions)) / view.scale;
  const labelOf = (node: KnowledgeGraphNode) =>
    node.name.length > LABEL_CHARS
      ? `${node.name.slice(0, LABEL_CHARS - 1)}…`
      : node.name;

  // Labels that fit without overlapping: the focused entity and its neighbours
  // first, then by how often an entity is mentioned. Zooming in makes room.
  const labelled = useMemo(() => {
    const rank = (node: KnowledgeGraphNode) =>
      node.id === focusId || node.id === selectedId
        ? 0
        : focusNeighbors.has(node.id)
        ? 1
        : 2;
    const candidates = visibleNodes
      .filter((node) => focusId === null || rank(node) < 2)
      .sort(
        (a, b) =>
          rank(a) - rank(b) || b.mentions - a.mentions || b.degree - a.degree,
      )
      .flatMap((node) => {
        const point = positions.get(node.id);
        if (!point) return [];
        return [
          {
            id: node.id,
            x: point.x,
            y: point.y + radiusOf(node) + 13 / view.scale,
            text: labelOf(node),
            force: rank(node) === 0,
          },
        ];
      });
    const placed: LabelBox[] = [];
    const nodeLabels = placeLabels(candidates, LABEL_SIZE / view.scale, placed);
    // Relation names of the focused entity go wherever node names and the
    // focused nodes themselves left room.
    for (const node of visibleNodes) {
      const point = positions.get(node.id);
      if (!point || (node.id !== focusId && !focusNeighbors.has(node.id))) {
        continue;
      }
      const radius = radiusOf(node);
      placed.push({
        left: point.x - radius,
        right: point.x + radius,
        top: point.y - radius,
        bottom: point.y + radius,
      });
    }
    const edgeLabels = focusId
      ? placeLabels(
          visibleEdges.flatMap((edge) => {
            const from = positions.get(edge.source);
            const to = positions.get(edge.target);
            if (
              !from ||
              !to ||
              (edge.source !== focusId && edge.target !== focusId)
            ) {
              return [];
            }
            return [
              {
                id: `${edge.source}>${edge.target}`,
                x: (from.x + to.x) / 2,
                y: (from.y + to.y) / 2 - 4 / view.scale,
                text: edge.labels.join(" / "),
              },
            ];
          }),
          EDGE_LABEL_SIZE / view.scale,
          placed,
        )
      : new Set<string>();
    return { nodes: nodeLabels, edges: edgeLabels };
    // radiusOf and labelOf only read maxMentions and view.scale.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    visibleNodes,
    visibleEdges,
    positions,
    view.scale,
    focusId,
    focusNeighbors,
    selectedId,
    maxMentions,
  ]);

  useEffect(() => {
    if (!locate) return;
    const point = positionsRef.current.get(locate.id);
    if (!point) return;
    animateTo(
      centerOn(
        point,
        Math.max(viewRef.current.scale, FOCUS_SCALE),
        width,
        height,
      ),
    );
    // Only a new request moves the camera, not later layout or size changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locate]);

  /** Client (screen) coordinates → canvas coordinates of the viewBox. */
  const toCanvas = (clientX: number, clientY: number): LayoutPoint => {
    const svg = svgRef.current;
    const matrix = svg?.getScreenCTM?.();
    if (svg && matrix && typeof DOMPoint === "function") {
      const point = new DOMPoint(clientX, clientY).matrixTransform(
        matrix.inverse(),
      );
      return { x: point.x, y: point.y };
    }
    const box = svg?.getBoundingClientRect();
    if (!box || box.width === 0 || box.height === 0) {
      return { x: width / 2, y: height / 2 };
    }
    return {
      x: ((clientX - box.left) / box.width) * width,
      y: ((clientY - box.top) / box.height) * height,
    };
  };
  const toCanvasRef = useRef(toCanvas);
  toCanvasRef.current = toCanvas;

  // React registers wheel listeners as passive, so the page would scroll along
  // with the zoom; a native listener can keep the wheel to the canvas.
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const onWheel = (event: globalThis.WheelEvent) => {
      event.preventDefault();
      // Trackpad pinches arrive as ctrl+wheel with small deltas; scale them up.
      const speed = event.ctrlKey ? 0.01 : 0.0015;
      const delta = event.deltaMode === 1 ? event.deltaY * 33 : event.deltaY;
      const factor = Math.exp(-delta * speed);
      const at = toCanvasRef.current(event.clientX, event.clientY);
      setView((current) => zoomAt(current, factor, at));
    };
    svg.addEventListener("wheel", onWheel, { passive: false });
    return () => svg.removeEventListener("wheel", onWheel);
  }, [setView]);

  const onPointerDown = (event: PointerEvent<SVGSVGElement>) => {
    if (event.button !== 0) return;
    const node = (event.target as Element).closest("[data-node-id]");
    gesture.current = {
      kind: node ? "node" : "pan",
      id: node?.getAttribute("data-node-id") ?? null,
      startX: event.clientX,
      startY: event.clientY,
      lastX: event.clientX,
      lastY: event.clientY,
      moved: false,
      pointerId: event.pointerId,
    };
  };

  const onPointerMove = (event: PointerEvent<SVGSVGElement>) => {
    const current = gesture.current;
    if (!current) return;
    if (
      !current.moved &&
      Math.hypot(
        event.clientX - current.startX,
        event.clientY - current.startY,
      ) < DRAG_SLOP
    ) {
      return;
    }
    if (!current.moved) {
      current.moved = true;
      setGrabbing(true);
      // Capture only once it is a drag: a captured press reports its click on
      // the canvas instead of the node that was pressed.
      event.currentTarget.setPointerCapture?.(current.pointerId);
    }
    const from = toCanvas(current.lastX, current.lastY);
    const to = toCanvas(event.clientX, event.clientY);
    current.lastX = event.clientX;
    current.lastY = event.clientY;
    const moveX = to.x - from.x;
    const moveY = to.y - from.y;
    if (current.kind === "pan") {
      setView((value) => ({
        ...value,
        x: value.x + moveX,
        y: value.y + moveY,
      }));
      return;
    }
    const id = current.id;
    const point = id ? positionsRef.current.get(id) : undefined;
    if (!id || !point) return;
    const scale = viewRef.current.scale;
    setDragged((value) =>
      new Map(value).set(id, {
        x: point.x + moveX / scale,
        y: point.y + moveY / scale,
      }),
    );
  };

  const onPointerUp = () => {
    const current = gesture.current;
    gesture.current = null;
    setGrabbing(false);
    // The click that follows a drag must not select or clear anything.
    suppressClick.current = Boolean(current?.moved);
  };

  const onClick = (event: MouseEvent<SVGSVGElement>) => {
    if (suppressClick.current) {
      suppressClick.current = false;
      return;
    }
    const node = (event.target as Element).closest("[data-node-id]");
    onSelect(node?.getAttribute("data-node-id") ?? null);
  };

  const onDoubleClick = (event: MouseEvent<SVGSVGElement>) => {
    const node = (event.target as Element).closest("[data-node-id]");
    const id = node?.getAttribute("data-node-id");
    const point = id ? positions.get(id) : undefined;
    if (point) {
      animateTo(
        centerOn(
          point,
          Math.max(viewRef.current.scale, FOCUS_SCALE),
          width,
          height,
        ),
      );
      return;
    }
    animateTo(
      zoomAt(
        viewRef.current,
        BUTTON_ZOOM,
        toCanvas(event.clientX, event.clientY),
      ),
    );
  };

  const center = { x: width / 2, y: height / 2 };
  const zoomBy = (factor: number) =>
    animateTo(zoomAt(viewRef.current, factor, center));
  const fit = () => {
    const shown = visibleNodes
      .map((node) => positions.get(node.id))
      .filter((point): point is LayoutPoint => Boolean(point));
    animateTo(
      dragged.size === 0 && hiddenTypes.size === 0
        ? IDENTITY_VIEW
        : fitView(shown, width, height),
    );
  };
  const resetLayout = () => {
    setDragged(new Map());
    animateTo(IDENTITY_VIEW);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const pan = (x: number, y: number) =>
      animateTo({
        ...viewRef.current,
        x: viewRef.current.x + x,
        y: viewRef.current.y + y,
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

  const hovered = hoveredId
    ? visibleNodes.find((node) => node.id === hoveredId)
    : undefined;
  const hoverPoint = hovered ? positions.get(hovered.id) : undefined;

  return (
    <div
      className={cx(
        "absolute inset-0 size-full min-h-0 overflow-hidden bg-[radial-gradient(circle,var(--fn-border-secondary)_1px,transparent_1.2px)] bg-[length:22px_22px]",
        grabbing && "is-grabbing [&_svg]:cursor-grabbing",
      )}
      onKeyDown={onKeyDown}
    >
      <style>{GRAPH_KEYFRAMES}</style>
      <svg
        ref={svgRef}
        className="block size-full cursor-grab touch-none select-none outline-none animate-[graphFadeIn_0.3s_ease-out] focus-visible:shadow-[inset_0_0_0_2px_var(--fn-color-brand)] motion-reduce:animate-none"
        viewBox={`0 0 ${width} ${height}`}
        role="group"
        tabIndex={0}
        aria-label={label}
        aria-roledescription={t("knowledgeBases.graphCanvasRole")}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onClick={onClick}
        onDoubleClick={onDoubleClick}
      >
        <g transform={`translate(${view.x} ${view.y}) scale(${view.scale})`}>
          {visibleEdges.map((edge) => {
            const from = positions.get(edge.source);
            const to = positions.get(edge.target);
            if (!from || !to) return null;
            const active =
              focusId !== null &&
              (edge.source === focusId || edge.target === focusId);
            const arriving = Math.min(
              frame.appear.get(edge.source) ?? 1,
              frame.appear.get(edge.target) ?? 1,
            );
            return (
              <line
                key={`${edge.source}>${edge.target}`}
                className={cx(
                  "[stroke:var(--fn-border-primary)] transition-[opacity,stroke] duration-200",
                  active &&
                    "[stroke:var(--fn-color-brand)] animate-[graphEdgeFlow_1.2s_linear_infinite] motion-reduce:animate-none",
                  focusId && !active && "opacity-[0.18]",
                )}
                style={
                  {
                    opacity: arriving < 1 ? arriving : undefined,
                    // One dash cycle, so the flow animation loops seamlessly at any zoom.
                    "--graph-dash": `${10 / view.scale}px`,
                  } as CSSProperties
                }
                x1={from.x}
                y1={from.y}
                x2={to.x}
                y2={to.y}
                strokeWidth={Math.min(1 + edge.weight / 12, 4) / view.scale}
                strokeDasharray={
                  active ? `${6 / view.scale} ${4 / view.scale}` : undefined
                }
              />
            );
          })}
          {visibleNodes.map((node) => {
            const point = positions.get(node.id);
            if (!point) return null;
            const radius = radiusOf(node);
            const focused = node.id === focusId;
            const related = focusNeighbors.has(node.id);
            const selected = node.id === selectedId;
            const arriving = frame.appear.get(node.id);
            return (
              <g
                key={node.id}
                data-node-id={node.id}
                className={cx(
                  "group cursor-pointer outline-none transition-opacity duration-200 [.is-grabbing_&]:cursor-grabbing",
                  focusId && !focused && !related && "opacity-[0.18]",
                )}
                transform={`translate(${point.x} ${point.y})${
                  arriving !== undefined ? ` scale(${arriving})` : ""
                }`}
                style={
                  arriving !== undefined ? { opacity: arriving } : undefined
                }
                tabIndex={0}
                role="button"
                aria-label={node.name}
                aria-pressed={selected}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    event.stopPropagation();
                    onSelect(node.id);
                  }
                }}
                onPointerEnter={() => setHoveredId(node.id)}
                onPointerLeave={() =>
                  setHoveredId((current) =>
                    current === node.id ? null : current,
                  )
                }
                onFocus={() => setHoveredId(node.id)}
                onBlur={() =>
                  setHoveredId((current) =>
                    current === node.id ? null : current,
                  )
                }
              >
                {selected ? (
                  <circle
                    className="pointer-events-none origin-center fill-none [stroke:var(--fn-color-brand)] [transform-box:fill-box] animate-[graphHalo_1.8s_ease-out_infinite] motion-reduce:animate-none motion-reduce:opacity-60"
                    r={radius + 7 / view.scale}
                    strokeWidth={2 / view.scale}
                  />
                ) : null}
                <circle
                  className={cx(
                    "origin-center [stroke:var(--fn-bg-primary)] [transform-box:fill-box] transition-transform duration-[180ms] ease-[cubic-bezier(0.34,1.56,0.64,1)] [.group:hover_&]:scale-[1.18] [.group:focus-visible_&]:scale-[1.18] [.group:focus-visible_&]:[stroke:var(--fn-color-brand)] motion-reduce:transition-none",
                    typeClass(node.type),
                    selected && "[stroke:var(--fn-color-brand)]",
                  )}
                  r={radius}
                  strokeWidth={(selected ? 3 : 1.5) / view.scale}
                />
                {labelled.nodes.has(node.id) ? (
                  <text
                    className={cx(
                      "pointer-events-none fill-[var(--fn-text-primary)] [paint-order:stroke] [stroke:var(--fn-bg-primary)] [stroke-width:3px] animate-[graphFadeIn_0.2s_ease-out] motion-reduce:animate-none",
                      (focused || selected) && "font-semibold",
                    )}
                    y={radius + 13 / view.scale}
                    fontSize={LABEL_SIZE / view.scale}
                    textAnchor="middle"
                  >
                    {labelOf(node)}
                  </text>
                ) : null}
              </g>
            );
          })}
          {/* Drawn last so relation names stay readable over node labels. */}
          {focusId
            ? visibleEdges.map((edge) => {
                const from = positions.get(edge.source);
                const to = positions.get(edge.target);
                const key = `${edge.source}>${edge.target}`;
                if (!from || !to || !labelled.edges.has(key)) return null;
                return (
                  <text
                    key={key}
                    className="pointer-events-none fill-[var(--fn-text-secondary)] [paint-order:stroke] [stroke:var(--fn-bg-primary)] [stroke-width:3px]"
                    x={(from.x + to.x) / 2}
                    y={(from.y + to.y) / 2 - 4 / view.scale}
                    fontSize={EDGE_LABEL_SIZE / view.scale}
                    textAnchor="middle"
                  >
                    {edge.labels.join(" / ")}
                  </text>
                );
              })
            : null}
        </g>
      </svg>
      {hovered && hoverPoint && !grabbing ? (
        <HoverCard
          key={hovered.id}
          node={hovered}
          point={hoverPoint}
          radius={radiusOf(hovered)}
          view={view}
          width={width}
          height={height}
          typeClass={typeClass}
          typeLabel={typeLabel}
        />
      ) : null}
      <div
        className="absolute right-3 bottom-3 flex flex-col items-center gap-0.5 rounded-[var(--fn-radius-md)] border border-[var(--fn-border-secondary)] bg-[var(--fn-bg-primary)] p-1 shadow-[0_2px_8px_rgba(0,0,0,0.06)]"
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
        {dragged.size > 0 ? (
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
          className="min-w-[34px] border-t border-[var(--fn-border-secondary)] pt-0.5 text-center text-[11px] tabular-nums text-[var(--fn-text-tertiary)]"
          aria-live="polite"
        >
          {Math.round(view.scale * 100)}%
        </span>
      </div>
    </div>
  );
}

function HoverCard({
  node,
  point,
  radius,
  view,
  width,
  height,
  typeClass,
  typeLabel,
}: {
  node: KnowledgeGraphNode;
  point: LayoutPoint;
  radius: number;
  view: GraphView;
  width: number;
  height: number;
  typeClass: (type: string) => string;
  typeLabel: (type: string) => string;
}) {
  const { t } = useTranslation();
  // Percentages of the viewBox match the stage box, whatever its pixel size.
  const x = point.x * view.scale + view.x;
  const top = (point.y - radius) * view.scale + view.y;
  const below = top < 72;
  const y = below ? (point.y + radius) * view.scale + view.y : top;
  return (
    <div
      className={cx(
        "pointer-events-none absolute z-[2] max-w-[260px] -translate-x-1/2 -translate-y-[calc(100%+8px)] rounded-[var(--fn-radius-md)] border border-[var(--fn-border-secondary)] bg-[var(--fn-bg-primary)] px-2.5 py-1.5 shadow-[0_6px_20px_rgba(0,0,0,0.12)] animate-[graphCardIn_0.16s_ease-out] motion-reduce:animate-none",
        below && "translate-y-2",
      )}
      style={{
        left: `${Math.min(Math.max(x / width, 0.08), 0.92) * 100}%`,
        top: `${(y / height) * 100}%`,
      }}
      role="tooltip"
    >
      <div className="text-[13px] leading-[1.4] font-semibold break-words text-[var(--fn-text-primary)]">
        {node.name}
      </div>
      <div className="mt-0.5 flex items-center gap-1 text-xs whitespace-nowrap text-[var(--fn-text-secondary)]">
        <span
          className={cx(
            "inline-block size-2 shrink-0 rounded-full",
            typeClass(node.type),
          )}
        />
        {typeLabel(node.type)}
        <span className="text-[var(--fn-text-tertiary)]">·</span>
        {t("knowledgeBases.graphHoverStats", {
          mentions: node.mentions,
          degree: node.degree,
        })}
      </div>
    </div>
  );
}
