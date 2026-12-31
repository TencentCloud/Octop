import type {
  KnowledgeGraphEdge,
  KnowledgeGraphNode,
} from "@/api/modules/knowledgeBases";
import { neighborIds, type LayoutPoint } from "./knowledgeGraphLayout";
import {
  entityType,
  placeLabels,
  TYPE_COLORS,
  type LabelBox,
} from "./knowledgeGraphView";
import type { GraphFrame } from "./useGraphMotion";

const LABEL_SIZE = 12;
const EDGE_LABEL_SIZE = 11;
const labelOffset = (highlighted: boolean) => (highlighted ? 20 : 13);

export function graphScene(
  nodes: KnowledgeGraphNode[],
  edges: KnowledgeGraphEdge[],
  hiddenTypes: ReadonlySet<string>,
) {
  const maxMentions = Math.max(1, ...nodes.map((node) => node.mentions));
  const visible = nodes
    .filter((node) => !hiddenTypes.has(entityType(node.type)))
    .map((node) => ({
      ...node,
      radius: 6 + 10 * Math.sqrt(node.mentions / maxMentions),
      color: TYPE_COLORS[entityType(node.type)],
      label: node.name.length > 18 ? node.name.slice(0, 17) + "…" : node.name,
    }));
  const byId = new Map(visible.map((node) => [node.id, node]));
  return {
    nodes: visible,
    byId,
    edges: edges
      .filter((edge) => byId.has(edge.source) && byId.has(edge.target))
      .map((edge) => ({
        ...edge,
        id: JSON.stringify([edge.source, edge.target]),
        label: edge.labels.join(" / "),
      })),
  };
}

type Scene = ReturnType<typeof graphScene>;

/** Work in screen pixels at the destination, independent of pan and animation. */
export function graphLabels(
  scene: Scene,
  positions: Map<string, LayoutPoint>,
  scale: number,
  focus: string | null,
  selected: string | null,
) {
  const neighbors = focus ? neighborIds(focus, scene.edges) : new Set<string>();
  const rank = (id: string) =>
    id === focus || id === selected ? 0 : neighbors.has(id) ? 1 : 2;
  const candidates = scene.nodes
    .filter((node) => !focus || rank(node.id) < 2)
    .sort(
      (a, b) =>
        rank(a.id) - rank(b.id) ||
        b.mentions - a.mentions ||
        b.degree - a.degree,
    )
    .flatMap((node) => {
      const point = positions.get(node.id);
      return point
        ? [
            {
              id: node.id,
              x: point.x * scale,
              y:
                point.y * scale +
                node.radius +
                labelOffset(rank(node.id) === 0),
              text: node.label,
              force: rank(node.id) === 0,
            },
          ]
        : [];
    });
  const placed: LabelBox[] = [];
  const nodes = placeLabels(candidates, LABEL_SIZE, placed);
  for (const { id, x, y } of candidates) {
    const radius = scene.byId.get(id)!.radius;
    const cy = y - radius - labelOffset(rank(id) === 0);
    placed.push({
      left: x - radius,
      right: x + radius,
      top: cy - radius,
      bottom: cy + radius,
    });
  }
  const edges = focus
    ? placeLabels(
        scene.edges.flatMap((edge) => {
          if (edge.source !== focus && edge.target !== focus) return [];
          const from = positions.get(edge.source);
          const to = positions.get(edge.target);
          return from && to
            ? [
                {
                  id: edge.id,
                  text: edge.label,
                  x: ((from.x + to.x) * scale) / 2,
                  y: ((from.y + to.y) * scale) / 2 - 4,
                },
              ]
            : [];
        }),
        EDGE_LABEL_SIZE,
        placed,
      )
    : new Set<string>();
  return { nodes, edges, neighbors, focus, selected };
}

export function graphPalette(canvas: HTMLCanvasElement) {
  const style = getComputedStyle(canvas);
  const color = (name: string) => style.getPropertyValue("--fn-" + name).trim();
  return {
    background: color("bg-primary"),
    stroke: color("border-primary"),
    accent: color("color-brand"),
    text: color("text-primary"),
    secondary: color("text-secondary"),
    font: style.fontFamily || "sans-serif",
  };
}

export function screenPoint(
  frame: GraphFrame,
  dragged: Map<string, LayoutPoint>,
  id: string,
) {
  const p = dragged.get(id) ?? frame.positions.get(id);
  if (!p) return;
  const { scale, x, y } = frame.view;
  return { x: p.x * scale + x, y: p.y * scale + y };
}

export function drawGraph(
  ctx: CanvasRenderingContext2D,
  scene: Scene,
  frame: GraphFrame,
  dragged: Map<string, LayoutPoint>,
  labels: ReturnType<typeof graphLabels>,
  palette: ReturnType<typeof graphPalette>,
) {
  const { focus, selected, neighbors } = labels;
  const points = new Map<string, LayoutPoint>();
  for (const node of scene.nodes) {
    const point = screenPoint(frame, dragged, node.id);
    if (point) points.set(node.id, point);
  }
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.textAlign = "center";
  ctx.lineJoin = "round";
  for (const edge of scene.edges) {
    const from = points.get(edge.source);
    const to = points.get(edge.target);
    if (!from || !to) continue;
    const active = edge.source === focus || edge.target === focus;
    ctx.globalAlpha =
      Math.min(
        frame.appear.get(edge.source) ?? 1,
        frame.appear.get(edge.target) ?? 1,
      ) * (focus && !active ? 0.18 : 1);
    ctx.strokeStyle = active ? palette.accent : palette.stroke;
    ctx.lineWidth = Math.min(1 + edge.weight / 12, 4);
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    ctx.lineTo(to.x, to.y);
    if (active) {
      const dx = to.x - from.x;
      const dy = to.y - from.y;
      const distance = Math.sqrt(dx * dx + dy * dy);
      const offset = scene.byId.get(edge.target)!.radius + 3;
      if (distance > offset + 16) {
        const ux = dx / distance;
        const uy = dy / distance;
        const x = to.x - offset * ux;
        const y = to.y - offset * uy;
        ctx.moveTo(x - 6 * ux + 4 * uy, y - 6 * uy - 4 * ux);
        ctx.lineTo(x, y);
        ctx.lineTo(x - 6 * ux - 4 * uy, y - 6 * uy + 4 * ux);
      }
    }
    ctx.stroke();
  }

  const text = (label: string, x: number, y: number, color: string) => {
    ctx.lineWidth = 3;
    ctx.strokeStyle = palette.background;
    ctx.strokeText(label, x, y);
    ctx.fillStyle = color;
    ctx.fillText(label, x, y);
  };

  for (const node of scene.nodes) {
    const point = points.get(node.id);
    if (!point) continue;
    const { x, y } = point;
    const highlighted = node.id === focus || node.id === selected;
    const arrival = frame.appear.get(node.id) ?? 1;
    ctx.globalAlpha =
      arrival * (focus && !highlighted && !neighbors.has(node.id) ? 0.18 : 1);
    const radius = node.radius * arrival;
    if (highlighted) {
      ctx.beginPath();
      ctx.arc(x, y, radius + 6, 0, Math.PI * 2);
      ctx.strokeStyle = palette.accent;
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fillStyle = node.color;
    ctx.fill();
    ctx.strokeStyle = highlighted ? palette.accent : palette.background;
    ctx.lineWidth = highlighted ? 3 : 1.5;
    ctx.stroke();
    if (labels.nodes.has(node.id)) {
      ctx.font = `${highlighted ? 600 : 400} ${LABEL_SIZE}px ${palette.font}`;
      text(node.label, x, y + radius + labelOffset(highlighted), palette.text);
    }
  }
  ctx.globalAlpha = 1;
  if (!labels.edges.size) return;
  ctx.font = `${EDGE_LABEL_SIZE}px ${palette.font}`;
  for (const edge of scene.edges) {
    if (!labels.edges.has(edge.id)) continue;
    const from = points.get(edge.source);
    const to = points.get(edge.target);
    if (from && to)
      text(
        edge.label,
        (from.x + to.x) / 2,
        (from.y + to.y) / 2 - 4,
        palette.secondary,
      );
  }
}
