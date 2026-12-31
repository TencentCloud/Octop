import { Profiler } from "react";
import { App } from "@octop/ui";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { knowledgeBasesApi } from "@/api/modules/knowledgeBases";
import KnowledgeGraphCanvas from "./KnowledgeGraphCanvas";
import KnowledgeGraphModal from "./KnowledgeGraphModal";

// The shared mock hands out a new `t` on every render; the entity panel loads
// its detail in an effect keyed on `t`, which then would never settle.
const { t } = vi.hoisted(() => ({
  t: (key: string, options?: { defaultValue?: string }) =>
    options?.defaultValue ?? key,
}));
vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({ t, i18n: { language: "en" } }),
}));

vi.mock("@/api/modules/knowledgeBases", () => ({
  knowledgeBasesApi: {
    getGraph: vi.fn(),
    getGraphEntity: vi.fn(),
    buildGraph: vi.fn(),
  },
}));

const api = vi.mocked(knowledgeBasesApi);

const graph = {
  stats: {
    built: true,
    entities: 3,
    relations: 2,
    documents_total: 1,
    documents_ready: 1,
    documents_partial: 0,
    documents_pending: 0,
    documents_failed: 0,
    passages_total: 2,
    passages_extracted: 2,
  },
  nodes: [
    { id: "alice", name: "Alice", type: "person", mentions: 3, degree: 2 },
    { id: "acme", name: "Acme", type: "organization", mentions: 2, degree: 1 },
    { id: "berlin", name: "Berlin", type: "location", mentions: 1, degree: 1 },
  ],
  edges: [
    { source: "alice", target: "acme", labels: ["works at"], weight: 8 },
    { source: "alice", target: "berlin", labels: ["lives in"], weight: 6 },
  ],
};

const detailOf = (id: string, name: string) => ({
  entity: { id, name, type: "person", description: "", mentions: 3 },
  relations: [
    {
      source: { id: "alice", name: "Alice" },
      target: { id: "acme", name: "Acme" },
      label: "works at",
      description: "",
    },
  ],
  passages: [
    {
      doc_id: "d1",
      filename: "notes.md",
      ordinal: 0,
      text: "Alice works at Acme.",
    },
  ],
});

const renderModal = () =>
  render(
    <App>
      <KnowledgeGraphModal
        open
        kbId="kb1"
        kbName="Notes"
        canWrite={false}
        canBuild={false}
        onClose={() => {}}
      />
    </App>,
  );

const node = (name: string) => screen.findByRole("button", { name });

const context = {
  setTransform: vi.fn(),
  clearRect: vi.fn(),
  beginPath: vi.fn(),
  moveTo: vi.fn(),
  lineTo: vi.fn(),
  arc: vi.fn(),
  stroke: vi.fn(),
  fill: vi.fn(),
  fillText: vi.fn(),
  strokeText: vi.fn(),
};

describe("KnowledgeGraphModal canvas", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
      function (this: HTMLCanvasElement) {
        return {
          ...context,
          canvas: this,
        } as unknown as CanvasRenderingContext2D;
      },
    );
    // Reduced motion: nodes and the camera land at once instead of animating,
    // which also keeps the zoom assertions independent of frame timing.
    vi.spyOn(window, "matchMedia").mockImplementation(
      (query: string) =>
        ({
          matches: query.includes("prefers-reduced-motion"),
          media: query,
          onchange: null,
          addListener: vi.fn(),
          removeListener: vi.fn(),
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
          dispatchEvent: vi.fn(),
        }) as MediaQueryList,
    );
    api.getGraph.mockResolvedValue(graph);
    api.getGraphEntity.mockImplementation(async (_kb: string, id: string) =>
      detailOf(id, id === "acme" ? "Acme" : "Alice"),
    );
  });

  it("opens an entity on click and lets go of it on Escape", async () => {
    renderModal();
    fireEvent.click(await node("Alice"));

    await waitFor(() =>
      expect(api.getGraphEntity).toHaveBeenCalledWith("kb1", "alice"),
    );
    expect(
      await screen.findByText("knowledgeBases.graphMentions"),
    ).toBeInTheDocument();
    // The entity is marked in its source passage.
    expect(screen.getByText("Alice", { selector: "mark" })).toBeInTheDocument();

    fireEvent.keyDown(await node("Alice"), { key: "Escape" });
    expect(
      await screen.findByText("knowledgeBases.graphSelectHint"),
    ).toBeInTheDocument();
  });

  it("follows a relation to the other entity", async () => {
    renderModal();
    fireEvent.click(await node("Alice"));
    await screen.findByText("knowledgeBases.graphMentions");
    // The canvas also offers an accessible button. Click the relation itself.
    fireEvent.click(
      screen
        .getAllByRole("button", { name: "Acme" })
        .find((element) => !element.hasAttribute("aria-pressed"))!,
    );

    await waitFor(() =>
      expect(api.getGraphEntity).toHaveBeenLastCalledWith("kb1", "acme"),
    );
  });

  it("hides an entity type from the legend and shows it again", async () => {
    renderModal();
    await node("Berlin");
    // Legend entries read "<type><count>"; the type label falls back to the raw type.
    const toggle = screen.getByRole("button", { name: /^location/ });

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Berlin" }),
      ).not.toBeInTheDocument(),
    );

    fireEvent.click(toggle);
    expect(await node("Berlin")).toBeInTheDocument();
  });

  it("zooms with the canvas controls", async () => {
    renderModal();
    await node("Alice");
    expect(screen.getByText("100%")).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "knowledgeBases.graphZoomIn" }),
    );
    expect(await screen.findByText("140%")).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "knowledgeBases.graphFitView" }),
    );
    expect(await screen.findByText("100%")).toBeInTheDocument();
  });

  it("searches as the user types, without Enter", async () => {
    renderModal();
    await node("Alice");
    fireEvent.change(
      screen.getByPlaceholderText("knowledgeBases.graphSearch"),
      {
        target: { value: " Ber " },
      },
    );

    await waitFor(() =>
      expect(api.getGraph).toHaveBeenLastCalledWith("kb1", {
        q: "Ber",
        limit: 80,
      }),
    );
  });

  it("draws at device resolution and hit-tests hover, drag, pan, zoom and selection", async () => {
    vi.stubGlobal("devicePixelRatio", 2);
    api.getGraph.mockResolvedValue({
      ...graph,
      nodes: graph.nodes.slice(0, 1),
      edges: [],
    });
    renderModal();
    await node("Alice");
    const canvas = document.querySelector("canvas")!;
    expect(canvas.width).toBe(1520);
    await waitFor(() =>
      expect(context.fillText).toHaveBeenCalledWith("Alice", 380, 289),
    );
    fireEvent.pointerMove(canvas, { clientX: 380, clientY: 260 });
    expect(screen.getByRole("tooltip")).toHaveTextContent("Alice");
    const drag = (x: number, y: number, dx: number, dy: number) => {
      const from = { clientX: x, clientY: y };
      const to = { clientX: x + dx, clientY: y + dy };
      fireEvent.pointerDown(canvas, from);
      fireEvent.pointerMove(canvas, to);
      fireEvent.pointerUp(canvas, to);
      fireEvent.click(canvas, to);
    };
    drag(380, 260, 60, 30);
    expect(
      screen.getByRole("button", { name: "knowledgeBases.graphResetLayout" }),
    ).toBeInTheDocument();
    drag(20, 20, 40, 10);
    expect(api.getGraphEntity).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(context.fillText).toHaveBeenCalledWith("Alice", 480, 329),
    );
    fireEvent.wheel(canvas, { clientX: 480, clientY: 300, deltaY: -120 });
    await screen.findByText("120%");
    fireEvent.click(canvas, { clientX: 480, clientY: 300 });
    await screen.findByText("knowledgeBases.graphMentions");
    expect(api.getGraphEntity).toHaveBeenCalledWith("kb1", "alice");
    expect(await node("Alice")).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(canvas, { clientX: 5, clientY: 5 });
    await screen.findByText("knowledgeBases.graphSelectHint");
  });

  it("paints the entrance animation and camera glide without React frame commits", () => {
    vi.useFakeTimers();
    vi.mocked(window.matchMedia).mockReturnValue({
      matches: false,
    } as MediaQueryList);
    const commits = vi.fn();
    const { container } = render(
      <Profiler id="canvas" onRender={commits}>
        <KnowledgeGraphCanvas
          nodes={graph.nodes}
          edges={graph.edges}
          layout={
            new Map(
              graph.nodes.map(({ id }, i) => [id, { x: 100 * (1 + i), y: 80 }]),
            )
          }
          layoutKey="graph"
          width={600}
          height={400}
          label="Graph"
          selectedId={null}
          peekId={null}
          hiddenTypes={new Set()}
          locate={null}
          typeClass={() => ""}
          typeLabel={(type) => type}
          onSelect={vi.fn()}
        />
      </Profiler>,
    );
    const canvas = container.querySelector("canvas")!;
    const initial = commits.mock.calls.length;
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(context.clearRect.mock.calls.length).toBeGreaterThan(30);
    expect(context.lineTo).toHaveBeenCalledWith(200, 80);
    expect(commits).toHaveBeenCalledTimes(initial);
    fireEvent.keyDown(canvas, { key: "+" });
    const beforeGlide = commits.mock.calls.length;
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(screen.getByText("140%")).toBeInTheDocument();
    expect(commits).toHaveBeenCalledTimes(beforeGlide);
  });

  it.each([
    [true, "graphEmpty"],
    [false, "graphNotBuilt"],
  ] as const)(
    "shows the %s built state without an interactive canvas",
    async (built, key) => {
      api.getGraph.mockResolvedValue({
        stats: { ...graph.stats, built, entities: 0, relations: 0 },
        nodes: [],
        edges: [],
      });
      renderModal();
      await screen.findByText("knowledgeBases." + key);
      expect(document.querySelector("canvas")).toBeNull();
    },
  );
});
