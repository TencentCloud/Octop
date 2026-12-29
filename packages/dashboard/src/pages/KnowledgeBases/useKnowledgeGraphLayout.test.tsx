import { act, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { layoutGraph, type LayoutPoint } from "./knowledgeGraphLayout";
import {
  requestGraphLayout,
  useKnowledgeGraphLayout,
} from "./useKnowledgeGraphLayout";

const nodes = [{ id: "a" }, { id: "b" }];
const edges = [{ source: "a", target: "b" }];

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("graph layout jobs", () => {
  it("falls back synchronously to the same deterministic positions without Worker", () => {
    vi.stubGlobal("Worker", undefined);
    const box = { width: 800, height: 520 };
    const apply = vi.fn();
    requestGraphLayout([nodes, edges, box], apply);
    expect(apply).toHaveBeenCalledWith(layoutGraph(nodes, edges, box));
  });

  it("measures before the first job, debounces resize, and discards superseded results", () => {
    vi.useFakeTimers();
    const jobs: TestWorker[] = [];
    class TestWorker {
      constructor() {
        jobs.push(this);
      }
      postMessage = vi.fn();
      terminate = vi.fn();
      onmessage!: (event: { data: Map<string, LayoutPoint> }) => void;
    }
    vi.stubGlobal("Worker", TestWorker);
    let resize!: () => void;
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          resize = callback;
        }
        observe() {}
        disconnect() {}
      },
    );
    const width = vi
      .spyOn(Element.prototype, "clientWidth", "get")
      .mockReturnValue(810);
    vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(570);
    function Stage() {
      const { frameRef, positions } = useKnowledgeGraphLayout(
        nodes,
        edges,
        "a-b",
        false,
      );
      return <div ref={frameRef}>{positions.get("a")?.x}</div>;
    }
    const { container } = render(<Stage />);
    expect(jobs).toHaveLength(1);
    expect(jobs[0].postMessage).toHaveBeenCalledWith([
      nodes,
      edges,
      expect.objectContaining({ width: 810, height: 570 }),
    ]);
    act(() => {
      for (let i = 1; i <= 10; i++) {
        width.mockReturnValue(810 + i);
        resize();
        vi.advanceTimersByTime(20);
      }
    });
    expect(jobs).toHaveLength(1);
    act(() => vi.advanceTimersByTime(120));
    expect(jobs).toHaveLength(2);
    expect(jobs[0].terminate).toHaveBeenCalled();
    act(() => {
      jobs[1].onmessage({ data: new Map([["a", { x: 222, y: 0 }]]) });
      jobs[0].onmessage({ data: new Map([["a", { x: 111, y: 0 }]]) });
    });
    expect(container).toHaveTextContent("222");
  });
});
