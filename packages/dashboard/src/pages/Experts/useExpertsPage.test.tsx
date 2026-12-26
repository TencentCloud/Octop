import { act, renderHook } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { OctopAgent } from "@/context/AgentContext";
import { useExpertsPage } from "./useExpertsPage";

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
