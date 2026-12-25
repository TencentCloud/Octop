import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { OctopAgent } from "../../../context/AgentContext";

const state = vi.hoisted(() => ({ activeAgentId: null as string | null }));
const agents = [
  { agent_id: "writer", name: "Writer", kind: "expert", is_owner: true },
  { agent_id: "crew", name: "Research team", kind: "team", is_owner: true },
  {
    agent_id: "shared-expert",
    name: "Shared expert",
    kind: "expert",
    is_owner: false,
    is_shared: true,
  },
  {
    agent_id: "shared",
    name: "Shared team",
    kind: "team",
    is_owner: false,
    is_shared: true,
  },
] as OctopAgent[];

vi.mock("../../../context/AgentContext", () => ({
  useAgent: () => ({
    agents,
    activeAgentId: state.activeAgentId,
    activeAgent: agents.find((agent) => agent.agent_id === state.activeAgentId),
    loading: false,
    setActiveAgent: (id: string) => {
      state.activeAgentId = id;
    },
  }),
}));

vi.mock("./useTaskExamples", () => ({ useTaskExamples: () => [] }));
vi.mock("../../../components/RemoteDisconnectBanner", () => ({
  default: () => null,
}));
vi.mock("../../../components/EmptyState", () => ({
  OctopEmptyMascot: () => null,
}));
vi.mock("./components", () => ({
  createColumns: () => [],
  CronJobCard: () => null,
  ExecuteNowModal: () => null,
  JobDrawer: () => null,
  JobDetailDrawer: () => null,
  RunHistoryDrawer: () => null,
  useCronJobs: () => ({
    jobs: [],
    loading: false,
    listRefreshing: false,
    listStale: false,
    cronTimezone: "Asia/Shanghai",
  }),
}));

import CronJobsPage from "./index";

describe("cron task scope picker", () => {
  beforeEach(() => {
    state.activeAgentId = null;
  });

  it("keeps a shared expert selected after switching from an owned expert", () => {
    state.activeAgentId = "writer";
    const { rerender } = render(
      <MemoryRouter>
        <CronJobsPage />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole("button", { name: /Shared expert/ }));
    rerender(
      <MemoryRouter>
        <CronJobsPage />
      </MemoryRouter>,
    );

    expect(state.activeAgentId).toBe("shared-expert");
    expect(screen.getByText("cronJobs.noJobs")).toBeInTheDocument();
  });

  it.each([null, "writer", "crew"])(
    "allows selecting an owned team from scope %s",
    (initialScope) => {
      state.activeAgentId = initialScope;
      const page = (
        <MemoryRouter>
          <CronJobsPage />
        </MemoryRouter>
      );
      const { rerender } = render(page);

      expect(
        screen.getByRole("button", { name: "Writer" }),
      ).toBeInTheDocument();
      expect(screen.queryByText("Shared team")).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: /Research team/ }));
      expect(state.activeAgentId).toBe("crew");

      rerender(
        <MemoryRouter>
          <CronJobsPage />
        </MemoryRouter>,
      );
      expect(screen.getByText("cronJobs.noJobs")).toBeInTheDocument();
      expect(
        screen.queryByText("cronJobs.noAgentSelected"),
      ).not.toBeInTheDocument();
    },
  );
});
