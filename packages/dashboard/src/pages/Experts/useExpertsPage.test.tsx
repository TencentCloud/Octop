import { act, render, renderHook, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { OctopAgent } from "@/context/AgentContext";
import {
  installedPublishedIdsFromAgents,
  useExpertsPage,
} from "./useExpertsPage";
import { PublishedExpertCard } from "./components/PublishedExpertCard";

const state = vi.hoisted(() => ({
  agents: [] as OctopAgent[],
  refresh: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/context/AgentContext", () => ({ useAgent: () => state }));
vi.mock("@/api/modules/publishedExperts", () => ({
  publishedExpertsApi: { list: async () => [] },
}));

beforeEach(() => {
  vi.useFakeTimers();
  state.refresh.mockClear();
  state.agents = Array.from(
    { length: 20 },
    (_, index) =>
      ({
        agent_id: String(index),
        kind: "team",
        roster_state: "unknown",
      }) as OctopAgent,
  );
});
afterEach(() => {
  vi.useRealTimers();
});

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

it("shares three bounded list retries across all slow teams without overlapping", async () => {
  let finish!: () => void;
  state.refresh.mockReturnValueOnce(
    new Promise<void>((resolve) => {
      finish = resolve;
    }),
  );
  renderHook(useExpertsPage, { wrapper: MemoryRouter });
  await advance(999);
  expect(state.refresh).not.toHaveBeenCalled();
  await advance(30_000);
  expect(state.refresh).toHaveBeenCalledTimes(1);
  expect(state.refresh).toHaveBeenCalledWith({ silent: true });
  finish();
  await advance(60_000);
  expect(state.refresh).toHaveBeenCalledTimes(3);
});

it("stops retrying when empty rosters are confirmed or the page closes", async () => {
  const view = renderHook(useExpertsPage, { wrapper: MemoryRouter });
  await advance(1_000);
  const unknown = state.agents;
  state.agents = unknown.map((team) => ({
    ...team,
    roster_state: "ready",
    member_ids: [],
  }));
  view.rerender();
  await advance(30_000);
  expect(state.refresh).toHaveBeenCalledTimes(1);
  state.agents = unknown;
  view.rerender();
  await advance(1_000);
  view.unmount();
  await advance(30_000);
  expect(state.refresh).toHaveBeenCalledTimes(2);
});

it("collects installed published_expert_id values and renders installed status", () => {
  const ids = installedPublishedIdsFromAgents([
    { published_expert_id: "pub-123", config: {} },
    {
      published_expert_id: null,
      config: { published_expert_id: "pub-legacy" },
    },
    { published_expert_id: "   ", config: {} },
  ]);
  expect(Array.from(ids)).toEqual(["pub-123", "pub-legacy"]);

  const { rerender } = render(
    <PublishedExpertCard
      expert={{
        id: "pub-123",
        slug: "paper-search",
        name: "论文检索专家",
        description: "desc",
        created_by: 1,
        creator_username: "alice",
        skill_count: 2,
        created_at: 0,
        updated_at: 0,
      }}
      installed={false}
      onInstall={vi.fn()}
    />,
  );
  expect(screen.queryByText("experts.installedBadge")).not.toBeInTheDocument();

  rerender(
    <PublishedExpertCard
      expert={{
        id: "pub-123",
        slug: "paper-search",
        name: "论文检索专家",
        description: "desc",
        created_by: 1,
        creator_username: "alice",
        skill_count: 2,
        created_at: 0,
        updated_at: 0,
      }}
      installed
      onInstall={vi.fn()}
    />,
  );
  expect(screen.getByText("experts.installedBadge")).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "experts.createAgainFromMarket" }),
  ).toBeInTheDocument();
});
