import { clamp } from "es-toolkit";
import { useEffect, useEffectEvent, useLayoutEffect, useState } from "react";
import {
  layoutGraph,
  type LayoutNode,
  type LayoutEdge,
  type LayoutPoint,
} from "./knowledgeGraphLayout";

const DEFAULT_SIZE = { width: 760, height: 520 };

export function requestGraphLayout(
  args: Parameters<typeof layoutGraph>,
  apply: (points: Map<string, LayoutPoint>) => void,
) {
  if (typeof Worker === "undefined") {
    apply(layoutGraph(...args));
    return;
  }
  // Each job owns its worker. Terminating a superseded simulation also frees
  // the CPU immediately instead of queueing a fresh layout behind it.
  let active = true;
  let worker: Worker;
  try {
    worker = new Worker(
      new URL("./knowledgeGraphLayout.worker.ts", import.meta.url),
      { type: "module" },
    );
  } catch {
    // Embedders may disallow creation of module workers.
    apply(layoutGraph(...args));
    return;
  }
  worker.onmessage = (event: MessageEvent<Map<string, LayoutPoint>>) => {
    if (!active) return;
    worker.terminate();
    apply(event.data);
  };
  worker.onerror = () => {
    if (!active) return;
    worker.terminate();
    apply(layoutGraph(...args));
  };
  worker.postMessage(args);
  return () => {
    active = false;
    worker.terminate();
  };
}

export function useKnowledgeGraphLayout(
  nodes: LayoutNode[],
  edges: LayoutEdge[],
  layoutKey: string,
  embedded: boolean,
) {
  const [size, setSize] = useState<typeof DEFAULT_SIZE | null>(null);
  const [positions, setPositions] = useState<Map<string, LayoutPoint>>(
    new Map(),
  );
  const hasNodes = nodes.length > 0;
  // Measure after the embedded panel has set its height. Its portal may
  // mount later, so keep track of the actual frame element as well.
  const [node, frameRef] = useState<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    if (!node || !hasNodes) {
      setSize(null);
      return;
    }
    const measure = () => {
      const width = node.clientWidth;
      const height = node.clientHeight;
      if (!width || !height) {
        setSize((current) => current ?? DEFAULT_SIZE);
        return;
      }
      setSize((current) =>
        current &&
        Math.abs(current.width - width) < 4 &&
        Math.abs(current.height - height) < 4
          ? current
          : { width, height },
      );
    };
    measure();
    let timer: number;
    const observer =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(() => {
            window.clearTimeout(timer);
            timer = window.setTimeout(measure, 120);
          });
    observer?.observe(node);
    return () => {
      window.clearTimeout(timer);
      observer?.disconnect();
    };
  }, [node, hasNodes]);

  const readGraph = useEffectEvent(() => ({ nodes, edges }));

  useEffect(() => {
    if (!size || !hasNodes) return;
    const { nodes: currentNodes, edges: currentEdges } = readGraph();
    return requestGraphLayout(
      [
        currentNodes,
        currentEdges,
        {
          ...size,
          margin: 56,
          maxStretch: embedded
            ? clamp(currentNodes.length / 8, 1, 6)
            : undefined,
          minGap: embedded ? 42 : undefined,
        },
      ],
      setPositions,
    );
  }, [layoutKey, size, embedded, hasNodes]);

  return { frameRef, positions, frameSize: size ?? DEFAULT_SIZE };
}
