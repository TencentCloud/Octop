import { App } from "@octop/ui";
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  knowledgeBasesApi,
  type KnowledgeGraph,
} from "@/api/modules/knowledgeBases";
import { useKnowledgeGraphModel, POLL_MS } from "./useKnowledgeGraphModel";

vi.mock("@/api/modules/knowledgeBases", () => ({
  knowledgeBasesApi: { getGraph: vi.fn() },
}));

const getGraph = vi.mocked(knowledgeBasesApi.getGraph);
function graph(pending: number): KnowledgeGraph {
  return {
    nodes: [],
    edges: [],
    stats: {
      built: true,
      documents_pending: pending,
      documents_total: 2,
      documents_ready: 2 - pending,
      documents_failed: 0,
      documents_partial: 0,
      entities: 0,
      relations: 0,
    },
  };
}

function mount() {
  return renderHook(
    () =>
      useKnowledgeGraphModel({
        open: true,
        kbId: "kb1",
        kbName: "Notes",
        canWrite: true,
        canBuild: true,
        onClose: vi.fn(),
      }),
    { wrapper: App },
  );
}
const advance = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  getGraph.mockReset();
});

describe("knowledge graph polling", () => {
  it("waits for a slow poll to finish and delivers its result before scheduling another", async () => {
    vi.useFakeTimers();
    let resolve!: (value: KnowledgeGraph) => void;
    getGraph
      .mockResolvedValueOnce(graph(2))
      .mockReturnValueOnce(
        new Promise((done) => {
          resolve = done;
        }),
      )
      .mockResolvedValue(graph(0));
    const { result } = mount();
    await advance(POLL_MS + 20);
    expect(getGraph).toHaveBeenCalledTimes(2);
    await advance(4 * POLL_MS);
    expect(getGraph).toHaveBeenCalledTimes(2);
    resolve(graph(1));
    await advance(20);
    expect(result.current.pending).toBe(1);
    await advance(POLL_MS - 100);
    expect(getGraph).toHaveBeenCalledTimes(2);
    await advance(100);
    expect(result.current.pending).toBe(0);
    await advance(3 * POLL_MS);
    expect(getGraph).toHaveBeenCalledTimes(3);
  });

  it("pauses in a hidden tab, resumes and backs off after a poll error", async () => {
    vi.useFakeTimers();
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
    getGraph
      .mockResolvedValueOnce(graph(1))
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue(graph(0));
    const { result } = mount();
    await advance(20);
    const setHidden = (value: boolean) =>
      act(() => {
        hidden.mockReturnValue(value);
        document.dispatchEvent(new Event("visibilitychange"));
      });
    setHidden(true);
    await advance(4 * POLL_MS);
    expect(getGraph).toHaveBeenCalledTimes(1);
    setHidden(false);
    await advance(POLL_MS + 20);
    expect(getGraph).toHaveBeenCalledTimes(2);
    await advance(POLL_MS);
    expect(getGraph).toHaveBeenCalledTimes(2);
    await advance(POLL_MS);
    expect(result.current.pending).toBe(0);
  });
});
