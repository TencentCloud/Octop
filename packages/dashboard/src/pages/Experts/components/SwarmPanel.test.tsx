import { QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { teamsApi, type TeamRecord } from "@/api/modules/teams";
import { swarmApi, type SwarmBoard } from "@/api/modules/swarm";
import { createAppQueryClient } from "@/query/queryClient";
import SwarmPanel from "./SwarmPanel";

vi.mock("@/api/modules/teams", () => ({ teamsApi: { get: vi.fn() } }));
vi.mock("@/api/modules/swarm", () => ({
  swarmApi: {
    current: vi.fn(),
    start: vi.fn(),
    stop: vi.fn(),
    assign: vi.fn(),
  },
}));

const board: SwarmBoard = {
  run_id: "run",
  phase: "claiming",
  tasks: [
    {
      title: "Verify",
      depends_on: [],
      state: "pending",
      worker: null,
      previous: null,
      note: "",
      answer: "",
    },
  ],
  request: {
    goal: "Check stock",
    workflow: null,
    concurrency: 2,
    review: true,
    call_limit: 20,
    token_limit: 100000,
  },
  calls: 1,
  tokens: 100,
  unmetered_calls: 0,
  truncated: false,
  members: [
    { agent_id: "a", name: "Research" },
    { agent_id: "b", name: "Audit" },
  ],
  reviewer: null,
  result: "",
  reason: null,
};

function mount(count = 2, state = "running") {
  vi.mocked(teamsApi.get).mockResolvedValue({
    members: Array.from({ length: count }, (_, i) => ({
      agent_id: String(i),
      name: "Member " + i,
      user_id: 3,
      kind: "expert",
      state,
    })),
  } as TeamRecord);
  render(
    <QueryClientProvider client={createAppQueryClient()}>
      <SwarmPanel teamId="team" userId={3} />
    </QueryClientProvider>,
  );
}

describe("SwarmPanel", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });
  it("starts an explicit join after two independent steps", async () => {
    vi.mocked(swarmApi.current).mockResolvedValue(null);
    vi.mocked(swarmApi.start).mockResolvedValue(board);
    mount();
    fireEvent.click(await screen.findByText("swarm.workflow"));
    fireEvent.click(screen.getByText("swarm.add"));
    screen.getAllByRole("textbox").forEach((field, i) =>
      fireEvent.change(field, {
        target: { value: ["Check stock", "Count", "Price", "Join"][i] },
      }),
    );
    const deps = screen.getAllByRole("button", { name: "swarm.dependency" });
    fireEvent.click(deps[1]);
    fireEvent.click(screen.getByText("swarm.start"));
    await waitFor(() =>
      expect(swarmApi.start).toHaveBeenCalledWith("team", {
        ...board.request,
        workflow: {
          steps: [
            { title: "Count", depends_on: [] },
            { title: "Price", depends_on: [] },
            { title: "Join", depends_on: expect.arrayContaining([1, 2]) },
          ],
        },
      }),
    );
    expect(await screen.findByText("swarm.stop")).toBeTruthy();
  });
  it("blocks a stopped team before asking for a goal", async () => {
    vi.mocked(swarmApi.current).mockResolvedValue(null);
    mount(2, "stopped");
    expect(await screen.findByText("swarm.reason.member")).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
  });
  it("reuses only the generated plan and reconnects dependencies when removing a middle step", async () => {
    const task = {
      ...board.tasks[0],
      state: "done" as const,
      worker: 1,
      answer: "Private result",
    };
    const original = {
      ...board,
      phase: "completed" as const,
      tasks: [
        { ...task, title: "Count" },
        { ...task, title: "Double", depends_on: [1] },
        { ...task, title: "Price", depends_on: [2] },
        { ...task, title: "Join", depends_on: [1, 2, 3] },
      ],
    };
    vi.mocked(swarmApi.current).mockResolvedValue(original);
    vi.mocked(swarmApi.start).mockResolvedValue(board);
    mount();
    fireEvent.click(await screen.findByText("swarm.again"));
    fireEvent.click(await screen.findByText("swarm.editPlan"));
    expect(screen.getByDisplayValue("Double")).toBeVisible();
    fireEvent.click(screen.getAllByRole("button", { name: "swarm.remove" })[1]);
    expect(screen.queryByDisplayValue("Double")).toBeNull();
    fireEvent.change(screen.getByDisplayValue("Price"), {
      target: { value: "Reprice" },
    });
    fireEvent.click(screen.getByText("swarm.auto"));
    fireEvent.click(screen.getByText("swarm.workflow"));
    expect(screen.getByDisplayValue("Reprice")).toBeVisible();
    expect(swarmApi.start).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("swarm.start"));
    await waitFor(() =>
      expect(swarmApi.start).toHaveBeenCalledWith("team", {
        ...board.request,
        workflow: {
          steps: [
            { title: "Count", depends_on: [] },
            { title: "Reprice", depends_on: [1] },
            { title: "Join", depends_on: [1, 2] },
          ],
        },
      }),
    );
    expect(original.tasks[2].depends_on).toEqual([2]);
  });
  it("estimates the minimum budget and can raise the limit before retrying", async () => {
    vi.mocked(swarmApi.current).mockResolvedValue({
      ...board,
      phase: "limited",
      truncated: true,
      reason: "calls",
      request: {
        ...board.request,
        call_limit: 16,
        workflow: {
          steps: Array.from({ length: 8 }, (_, i) => ({
            title: String(i),
            depends_on: [],
          })),
        },
      },
    });
    vi.mocked(swarmApi.start).mockResolvedValue(board);
    mount(8);
    expect(await screen.findByText("swarm.truncated")).toBeTruthy();
    fireEvent.click(screen.getByText("swarm.again"));
    expect(await screen.findByText("swarm.insufficient")).toBeTruthy();
    fireEvent.click(screen.getByText("swarm.start"));
    expect(swarmApi.start).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("swarm.increase"));
    fireEvent.click(screen.getByText("swarm.start"));
    await waitFor(() =>
      expect(swarmApi.start).toHaveBeenCalledWith(
        "team",
        expect.objectContaining({ call_limit: 17 }),
      ),
    );
  });
  it("pins a queued step and stops only the displayed run", async () => {
    vi.mocked(swarmApi.current).mockResolvedValue(board);
    vi.mocked(swarmApi.assign).mockResolvedValue({
      ...board,
      tasks: [{ ...board.tasks[0], worker: 2 }],
    });
    vi.mocked(swarmApi.stop).mockResolvedValue({
      ...board,
      phase: "cancelled",
      tasks: [],
    });
    mount();
    fireEvent.change(await screen.findByRole("combobox"), {
      target: { value: "2" },
    });
    await waitFor(() =>
      expect(swarmApi.assign).toHaveBeenCalledWith("team", {
        run: "run",
        step: 1,
        worker: 2,
      }),
    );
    await waitFor(() =>
      expect((screen.getByRole("combobox") as HTMLSelectElement).value).toBe(
        "2",
      ),
    );
    fireEvent.click(screen.getByText("swarm.stop"));
    expect(await screen.findByText("swarm.cancelled")).toBeTruthy();
    expect(swarmApi.stop).toHaveBeenCalledWith("team", "run");
  });
  it("shows a real handoff chain and renders answers without active media", async () => {
    vi.mocked(swarmApi.current).mockResolvedValue({
      ...board,
      phase: "completed",
      tasks: [
        {
          ...board.tasks[0],
          worker: 2,
          previous: 1,
          note: "Please check",
          state: "done",
          answer:
            "**Confirmed** ![image](https://example.org/tracker) <script>bad()</script>",
        },
      ],
    });
    mount();
    fireEvent.click(await screen.findByText(/1\. Verify/));
    expect(screen.getByText("Research")).toBeTruthy();
    expect(screen.getByText("Audit")).toBeTruthy();
    expect(screen.getByText("Please check")).toBeTruthy();
    expect(screen.getByText("Confirmed").tagName).toBe("STRONG");
    expect(screen.queryByRole("img")).toBeNull();
  });
});
