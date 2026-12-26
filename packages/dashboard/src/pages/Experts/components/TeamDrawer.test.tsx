import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { App } from "@octop/ui";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { OctopAgent } from "@/context/AgentContext";
import { teamsApi, type TeamRecord } from "@/api/modules/teams";
import TeamDrawer from "./TeamDrawer";

vi.mock("@/hooks/useAgentFormResources", () => ({
  useAgentFormResources: () => ({
    models: [{ model: "model", provider_name: "provider" }],
    modelsLoading: false,
    backends: [],
    backendsLoading: false,
  }),
}));
vi.mock("@/api/request", async (original) => ({
  ...(await original<typeof import("@/api/request")>()),
  request: vi.fn(async (path: string) =>
    path === "/user-groups/audience" ? { user_count: 1, group_count: 0 } : {},
  ),
}));
vi.mock("@/api/modules/teams", () => ({
  teamsApi: {
    get: vi.fn(),
    update: vi.fn(),
    templateFiles: vi.fn(async () => []),
  },
}));

const team = {
  agent_id: "team",
  kind: "team",
  name: "Team",
  member_ids: ["cached", "second"],
} as OctopAgent;
const experts = ["cached", "second", "new"].map(
  (id) => ({ agent_id: id, name: id, is_owner: true }) as OctopAgent,
);
const record: TeamRecord = {
  team_id: "team",
  agent_id: "team",
  kind: "team",
  name: "Updated",
  member_ids: ["second", "new"],
  members: experts.slice(1),
};
function renderDrawer() {
  render(
    <App>
      <TeamDrawer
        open
        mode="edit"
        team={team}
        experts={experts}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />
    </App>,
  );
  return screen.getByRole("button", { name: "common.save" });
}

describe("TeamDrawer roster", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(teamsApi.update).mockResolvedValue(record);
  });

  it("waits for authoritative details and submits only the fresh roster on older servers", async () => {
    let finish!: (record: TeamRecord) => void;
    vi.mocked(teamsApi.get).mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const save = renderDrawer();
    expect(save).toBeDisabled();
    fireEvent.click(save);
    expect(teamsApi.update).not.toHaveBeenCalled();
    await act(async () => finish(record));
    expect(save).toBeEnabled();
    fireEvent.click(save);
    await waitFor(() =>
      expect(teamsApi.update).toHaveBeenCalledWith(
        "team",
        expect.objectContaining({ member_ids: ["second", "new"] }),
      ),
    );
  });

  it.each(["unknown", "failed"])(
    "blocks stale list writes when the detail is %s",
    async (status) => {
      if (status === "unknown") {
        vi.mocked(teamsApi.get).mockResolvedValueOnce({
          ...record,
          roster_state: "unknown",
        });
      } else {
        vi.mocked(teamsApi.get).mockRejectedValueOnce(new Error("unavailable"));
      }
      const save = renderDrawer();
      await screen.findByText(
        status === "unknown"
          ? "experts.teams.membersUnavailable"
          : "unavailable",
      );
      expect(save).toBeDisabled();
      fireEvent.click(save);
      expect(teamsApi.update).not.toHaveBeenCalled();
    },
  );

  it("allows fixing an empty roster but still enforces the minimum member count", async () => {
    vi.mocked(teamsApi.get).mockResolvedValueOnce({
      ...record,
      roster_state: "ready",
      members: [],
      member_ids: [],
    });
    const save = renderDrawer();
    await waitFor(() => expect(save).toBeEnabled());
    expect(
      screen.getByPlaceholderText("experts.teams.membersSearch"),
    ).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(save);
    });
    expect(teamsApi.update).not.toHaveBeenCalled();
  });
});
