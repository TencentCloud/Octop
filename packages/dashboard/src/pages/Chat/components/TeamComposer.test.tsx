import type { ComponentProps } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  act,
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
import { queryKeys } from "@/query/queryKeys";
import TeamComposer from "./TeamComposer";
import SwarmProgress from "./SwarmProgress";
import { octopThreadsApi } from "@/api/modules/octopThreads";
vi.mock("@/api/modules/octopThreads", () => ({
  octopThreadsApi: { create: vi.fn() },
}));

vi.mock("@/api/modules/teams", () => ({ teamsApi: { get: vi.fn() } }));
vi.mock("@/api/modules/swarm", () => ({
  swarmApi: {
    current: vi.fn(),
    start: vi.fn(),
    run: vi.fn(),
    stop: vi.fn(),
    deliver: vi.fn(),
  },
}));

type Context = ComponentProps<typeof TeamComposer>["outer"];
const owner = {
  activeAgent: { agent_id: "team", user_id: 3, kind: "team" },
  user: { id: 3 },
  chatInputRef: { current: { getDraftText: () => "Review the budget" } },
  activeThreadId: "t1",
  fetchSessions: vi.fn(),
  refreshHistory: vi.fn(),
  navigate: vi.fn(),
  chatBasePath: "/chat",
  agentChatReady: true,
  isTeamChat: true,
} as Context;

function plan(goal: string): SwarmBoard {
  return {
    run_id: "plan",
    request: {
      goal,
      workflow: null,
      concurrency: 2,
      review: true,
      call_limit: 20,
      token_limit: 100000,
    },
    members: [
      { agent_id: "one", name: "Planner" },
      { agent_id: "two", name: "Reviewer" },
    ],
    phase: "planning",
    tasks: [],
    calls: 1,
    tokens: 0,
    unmetered_calls: 0,
    truncated: false,
    reviewer: null,
    result: "",
    reason: null,
  };
}

function mount(context: Context = owner) {
  const client = createAppQueryClient();
  const tree = (outer: Context) => (
    <QueryClientProvider client={client}>
      <TeamComposer outer={outer}>
        <textarea aria-label="Message" />
      </TeamComposer>
    </QueryClientProvider>
  );
  const ui = render(tree(context));
  return (next: Context) => ui.rerender(tree(next));
}

function roster() {
  vi.mocked(teamsApi.get).mockResolvedValue({
    members: ["Planner", "Reviewer"].map((name) => ({
      agent_id: name,
      name,
      user_id: 3,
      kind: "expert",
      state: "running",
    })),
  } as TeamRecord);
}

async function openBoard(button = screen.getByText("swarm.open")) {
  await act(async () => {
    fireEvent.click(button);
    await vi.dynamicImportSettled();
  });
}

describe("team composer", () => {
  afterEach(() => {
    cleanup();
    vi.resetAllMocks();
  });

  it("keeps non-team, shared and remote chat free of board requests", () => {
    const swap = mount({ ...owner, isTeamChat: false });
    for (const flags of [
      { user_id: 4 },
      { is_owner: false },
      { bridge: true },
    ]) {
      swap({
        ...owner,
        activeAgent: {
          ...owner.activeAgent,
          ...flags,
        } as Context["activeAgent"],
      });
      expect(screen.queryByText("swarm.open")).toBeNull();
      expect(screen.getByRole("textbox")).toBeVisible();
    }
    expect(swarmApi.current).not.toHaveBeenCalled();
  });

  it("keeps both drafts in place and sends only the reviewed goal on explicit start", async () => {
    roster();
    vi.mocked(swarmApi.current).mockResolvedValue(null);
    vi.mocked(swarmApi.start).mockResolvedValue(plan("Verify costs"));
    const swap = mount();
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "Review the budget" },
    });
    await openBoard();
    const goal = await screen.findByRole("textbox", { name: "swarm.goal" });
    expect(goal).toHaveValue("Review the budget");
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.change(goal, { target: { value: "Verify costs" } });
    fireEvent.click(screen.getByText("swarm.settings"));
    expect(screen.getByText("swarm.review")).toBeVisible();
    fireEvent.click(screen.getByText("swarm.chat"));
    expect(screen.getByRole("textbox")).toHaveValue("Review the budget");
    fireEvent.click(screen.getByText("swarm.open"));
    expect(
      await screen.findByRole("textbox", { name: "swarm.goal" }),
    ).toHaveValue("Verify costs");
    expect(swarmApi.start).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("swarm.start"));
    await waitFor(() =>
      expect(swarmApi.start).toHaveBeenCalledWith(
        "team",
        {
          goal: "Verify costs",
          review: true,
          workflow: null,
          call_limit: 20,
          concurrency: 2,
          token_limit: 100000,
        },
        "t1",
      ),
    );
    await waitFor(() =>
      expect(owner.refreshHistory).toHaveBeenCalledWith("t1", {
        afterCurrent: true,
      }),
    );
    expect(screen.getByRole("textbox")).toHaveValue("Review the budget");
    swap({ ...owner, activeThreadId: "t2" });
    expect(screen.getByText("swarm.chat").closest("button")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByRole("textbox")).toHaveValue("");
  });

  it("creates a conversation for the first collaboration, including keyboard submission", async () => {
    roster();
    vi.mocked(octopThreadsApi.create).mockResolvedValue({
      thread_id: "new",
      session_key: "key",
    });
    vi.mocked(swarmApi.start).mockResolvedValue(plan("Check"));
    mount({ ...owner, activeThreadId: null });
    await openBoard();
    const goal = await screen.findByRole("textbox", { name: "swarm.goal" });
    fireEvent.keyDown(goal, { key: "Enter", isComposing: true });
    fireEvent.keyDown(goal, { key: "Enter", shiftKey: true });
    expect(octopThreadsApi.create).not.toHaveBeenCalled();
    fireEvent.keyDown(goal, { key: "Enter" });
    await waitFor(() =>
      expect(owner.navigate).toHaveBeenCalledWith("/chat/team/new"),
    );
    expect(swarmApi.start).toHaveBeenCalledWith(
      "team",
      expect.objectContaining({ goal: "Review the budget" }),
      "new",
    );
  });
  it.each([false, true])(
    "reuses the new thread after a lost response (accepted: %s)",
    async (accepted) => {
      roster();
      vi.mocked(octopThreadsApi.create).mockResolvedValue({
        thread_id: "new",
        session_key: "key",
      });
      const board = { ...plan("Review the budget"), thread_id: "new" };
      vi.mocked(swarmApi.start)
        .mockRejectedValueOnce(new Error("Disconnected"))
        .mockResolvedValue(board);
      vi.mocked(swarmApi.current).mockResolvedValue(accepted ? board : null);
      mount({ ...owner, activeThreadId: null });
      await openBoard();
      fireEvent.click(await screen.findByText("swarm.start"));
      await waitFor(() => expect(swarmApi.start).toHaveBeenCalledOnce());
      await waitFor(() =>
        expect(screen.getByText("swarm.start").closest("button")).toBeEnabled(),
      );
      fireEvent.click(screen.getByText("swarm.start"));
      await waitFor(() =>
        expect(owner.navigate).toHaveBeenCalledWith("/chat/team/new"),
      );
      expect(octopThreadsApi.create).toHaveBeenCalledOnce();
      expect(swarmApi.start).toHaveBeenCalledTimes(accepted ? 1 : 2);
      expect(swarmApi.start).toHaveBeenLastCalledWith(
        "team",
        expect.anything(),
        "new",
      );
    },
  );

  it("holds a draft while the thread is refreshing", async () => {
    roster();
    const swap = mount({ ...owner, historyRefreshing: true });
    await openBoard();
    const start = (await screen.findByText("swarm.start")).closest("button");
    expect(start).toBeDisabled();
    fireEvent.keyDown(screen.getByRole("textbox", { name: "swarm.goal" }), {
      key: "Enter",
    });
    expect(swarmApi.start).not.toHaveBeenCalled();
    swap(owner);
    expect(start).toBeEnabled();
    expect(screen.getByRole("textbox", { name: "swarm.goal" })).toHaveValue(
      "Review the budget",
    );
  });

  it("does not post into contributed conversations or while awaiting approval", async () => {
    roster();
    const swap = mount({
      ...owner,
      composerSession: { contributed: true } as Context["composerSession"],
    });
    expect(screen.queryByText("swarm.open")).toBeNull();
    swap({ ...owner, hasPendingHitlPause: true });
    await openBoard();
    expect(
      (await screen.findByText("swarm.start")).closest("button"),
    ).toBeDisabled();
  });
  it("stops a running card and refreshes the original conversation for its persisted reply", async () => {
    const refresh = vi.fn();
    const board = plan("Count");
    vi.mocked(swarmApi.run).mockResolvedValue(board);
    vi.mocked(swarmApi.stop).mockResolvedValue({
      ...board,
      phase: "cancelled",
    });
    render(
      <QueryClientProvider client={createAppQueryClient()}>
        <SwarmProgress
          teamId="team"
          userId={3}
          threadId="t1"
          runId="plan"
          hasReply={false}
          blocked={false}
          refresh={refresh}
        />
      </QueryClientProvider>,
    );
    fireEvent.click(await screen.findByText("swarm.stop"));
    expect(await screen.findByText("swarm.cancelled")).toBeVisible();
    expect(swarmApi.stop).toHaveBeenCalledWith("team", "plan");
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
  });
  it("keeps an inspected step open through completion without activating its markdown media", async () => {
    const client = createAppQueryClient();
    const first = {
      title: "Check tickets",
      state: "done" as const,
      worker: 2,
      depends_on: [],
      previous: 1,
      note: "Check discounts",
      answer:
        "**Verified** ![media](https://example.org/pixel) [link](https://example.org) <script>bad()</script>",
    };
    const board: SwarmBoard = {
      ...plan("Calculate sales"),
      phase: "working",
      tasks: [
        first,
        {
          ...first,
          title: "Sum sales",
          state: "running",
          note: "",
          answer: "",
        },
        {
          ...first,
          title: "Report",
          state: "pending",
          depends_on: [1, 2],
          worker: null,
          note: "",
          answer: "",
        },
      ],
    };
    vi.mocked(swarmApi.run).mockResolvedValue(board);
    const refresh = vi.fn();
    render(
      <QueryClientProvider client={client}>
        <SwarmProgress
          teamId="team"
          userId={3}
          threadId="t1"
          runId="plan"
          hasReply={false}
          blocked={false}
          refresh={refresh}
        />
      </QueryClientProvider>,
    );
    const inspect = await screen.findByRole("button", {
      name: /Check tickets/,
    });
    expect(screen.getByText("swarm.waitingFor")).toBeVisible();
    expect(screen.queryByRole("button", { name: /Sum sales/ })).toBeNull();
    expect(screen.queryByText("Verified")).toBeNull();
    fireEvent.click(inspect);
    expect(screen.getByText("Verified").tagName).toBe("STRONG");
    expect(screen.getByText("Check discounts")).toBeVisible();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByText("bad()")).toBeNull();
    act(() => {
      client.setQueryData<SwarmBoard>(
        queryKeys.swarmRun(3, "team", "t1", "plan"),
        {
          ...board,
          phase: "completed",
          tasks: board.tasks.map((task) => ({
            ...task,
            state: "done",
            answer: task.answer || "Total 50",
          })),
        },
      );
    });
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    expect(screen.queryByText("swarm.waitingFor")).toBeNull();
    expect(screen.getByText("Verified")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: /Sum sales/ }));
    expect(screen.getByText("Total 50")).toBeVisible();
    expect(screen.queryByText("Verified")).toBeNull();
    expect(swarmApi.start).not.toHaveBeenCalled();
  });
  it("posts a missing reply without running the team again", async () => {
    const refresh = vi.fn();
    const board: SwarmBoard = {
      ...plan("Check"),
      phase: "completed",
      result: "Done",
    };
    vi.mocked(swarmApi.run).mockResolvedValue({
      ...board,
      delivery_failed: true,
    });
    vi.mocked(swarmApi.deliver).mockResolvedValue(board);
    render(
      <QueryClientProvider client={createAppQueryClient()}>
        <SwarmProgress
          teamId="team"
          userId={3}
          threadId="t1"
          runId="plan"
          hasReply={false}
          blocked={false}
          refresh={refresh}
        />
      </QueryClientProvider>,
    );
    const retry = await screen.findByText("swarm.resend");
    expect(screen.queryByText("swarm.rerun")).toBeNull();
    expect(screen.getByText("swarm.completed")).toBeVisible();
    expect(screen.getByText("swarm.deliveryFailed")).toBeVisible();
    expect(refresh).not.toHaveBeenCalled();
    fireEvent.click(retry);
    await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
    expect(swarmApi.deliver).toHaveBeenCalledWith("team", "t1", "plan");
    expect(screen.queryByText("swarm.resend")).toBeNull();
    expect(screen.getByText("swarm.rerun")).toBeVisible();
    expect(swarmApi.start).not.toHaveBeenCalled();
  });

  it.each([false, true])("reopens a run (stale: %s)", async (stale) => {
    roster();
    const refresh = vi.fn();
    const previous = {
      ...plan("Check the count"),
      phase: "completed" as const,
      tasks: ["Count seats", "Count people", "Compare", "Report"].map(
        (title) => ({
          title,
          state: "done" as const,
          worker: 1,
          previous: null,
          depends_on: [],
          note: "",
          answer: "60",
        }),
      ),
      reviewer: 2,
      result: "60 participants",
    };
    vi.mocked(swarmApi.run).mockResolvedValue(previous);
    vi.mocked(swarmApi.start).mockResolvedValue({
      ...plan("Check again"),
      run_id: "next",
    });
    const client = createAppQueryClient();
    if (stale) {
      client.setQueryData(queryKeys.swarmRun(3, "team", "t1", "plan"), {
        ...previous,
        phase: "working",
        tasks: [],
        result: "",
      });
    }
    render(
      <QueryClientProvider client={client}>
        <SwarmProgress
          teamId="team"
          userId={3}
          threadId="t1"
          runId="plan"
          hasReply
          summary={{ phase: "completed", done: 4, total: 4 }}
          blocked={false}
          refresh={refresh}
        />
      </QueryClientProvider>,
    );
    expect(screen.getByText("4/4")).toBeVisible();
    expect(screen.getByText("swarm.completed")).toBeVisible();
    expect(screen.queryByText("swarm.stop")).toBeNull();
    expect(screen.getByText("swarm.rerun")).toBeVisible();
    expect(swarmApi.run).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("swarm.details"));
    expect(await screen.findByText("60 participants")).toBeVisible();
    expect(swarmApi.run).toHaveBeenCalledWith(
      "team",
      "t1",
      "plan",
      expect.anything(),
    );
    fireEvent.click(screen.getByText("swarm.again"));
    const goal = await screen.findByRole("textbox", { name: "swarm.goal" });
    expect(goal).toHaveValue("Check the count");
    expect(screen.getByText("swarm.editPlan")).toBeVisible();
    expect(screen.queryByDisplayValue("Count seats")).toBeNull();
    fireEvent.change(goal, { target: { value: "Check again" } });
    fireEvent.click(screen.getByText("swarm.start"));
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    expect(swarmApi.start).toHaveBeenCalledWith(
      "team",
      { ...previous.request, goal: "Check again" },
      "t1",
    );
  });
  it("requires shortening oversize chat text instead of silently truncating it", async () => {
    roster();
    vi.mocked(swarmApi.current).mockResolvedValue(null);
    const long = "x".repeat(4001);
    mount({
      ...owner,
      chatInputRef: {
        current: { ...owner.chatInputRef.current!, getDraftText: () => long },
      },
    });
    await openBoard();
    expect(
      await screen.findByRole("textbox", { name: "swarm.goal" }),
    ).toHaveValue(long);
    expect(screen.getByText("swarm.start").closest("button")).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent("swarm.tooLong");
  });
});
