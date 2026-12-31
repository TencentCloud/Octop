import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkspaceTreeItem } from "../../api/modules/workspaces";
import { ProjectArchivedThreadsDialog } from "./ProjectArchivedThreadsDialog";

const mocks = vi.hoisted(() => ({
  listArchived: vi.fn(),
  patch: vi.fn(),
  deleteConversation: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
  notifyWorkspacesChanged: vi.fn(),
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, fallback?: string, opts?: Record<string, unknown>) => {
      const tpl = fallback ?? key;
      if (!opts) return tpl;
      return tpl.replace(/\{\{(\w+)\}\}/g, (_m, k: string) =>
        String(opts[k] ?? ""),
      );
    },
  }),
}));

vi.mock("../../hooks/useServerTimezone", () => ({
  useServerTimezone: () => "UTC",
}));

vi.mock("../../api/modules/octopThreads", () => ({
  octopThreadsApi: {
    listArchived: mocks.listArchived,
    patch: mocks.patch,
  },
}));

vi.mock("../../pages/Chat/utils/deleteConversation", () => ({
  deleteConversation: mocks.deleteConversation,
}));

vi.mock("../../utils/message", () => ({
  message: {
    success: mocks.success,
    error: mocks.error,
  },
}));

vi.mock("./projectStore", () => ({
  notifyWorkspacesChanged: mocks.notifyWorkspacesChanged,
}));

const WORKSPACES: WorkspaceTreeItem[] = [
  {
    workspace_id: "ws_1",
    path: "/Users/ada/work/api",
    title: "API",
    description: "",
    default_agent_id: null,
    pinned: false,
    position: 0,
    path_status: "ok",
    is_git_repo: true,
    created_at: 1,
    updated_at: 1,
    threads: [],
  },
];

describe("ProjectArchivedThreadsDialog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.listArchived.mockResolvedValue({
      items: [
        {
          thread_id: "thr-ws",
          agent_id: "ws_1",
          workspace_id: "ws_1",
          title: "Project chat",
          channel_type: "dashboard",
          session_key: "sk-1",
          last_active: 100,
          created_at: 90,
          archived: true,
          archived_at: 110,
        },
        {
          thread_id: "thr-bot",
          agent_id: "coder",
          workspace_id: null,
          title: "Expert chat",
          channel_type: "dashboard",
          session_key: "sk-2",
          last_active: 100,
          created_at: 90,
          archived: true,
          archived_at: 120,
        },
      ],
      total: 2,
      limit: 30,
      offset: 0,
      has_more: false,
    });
    mocks.patch.mockResolvedValue({
      thread_id: "thr-bot",
      title: "Expert chat",
      archived: false,
    });
  });

  it("lists archived project and expert threads with their scope labels", async () => {
    render(
      <ProjectArchivedThreadsDialog
        open
        onOpenChange={vi.fn()}
        workspaces={WORKSPACES}
        agentNameById={new Map([["coder", "Coder"]])}
        onSelectThread={vi.fn()}
      />,
    );

    expect(await screen.findByText("Project chat")).toBeInTheDocument();
    expect(screen.getByText("Expert chat")).toBeInTheDocument();
    expect(screen.getByText("API")).toBeInTheDocument();
    expect(screen.getByText("Coder")).toBeInTheDocument();
    expect(mocks.listArchived).toHaveBeenCalledWith(
      expect.objectContaining({ scope: "all", limit: 30, offset: 0 }),
    );
  });

  it("filters by scope tab", async () => {
    const user = userEvent.setup();
    render(
      <ProjectArchivedThreadsDialog
        open
        onOpenChange={vi.fn()}
        workspaces={WORKSPACES}
        agentNameById={new Map([["coder", "Coder"]])}
        onSelectThread={vi.fn()}
      />,
    );

    await screen.findByText("Project chat");
    await user.click(screen.getByRole("button", { name: "专家" }));

    await waitFor(() => {
      expect(mocks.listArchived).toHaveBeenLastCalledWith(
        expect.objectContaining({ scope: "bot" }),
      );
    });
  });

  it("unarchives a thread and notifies workspace store", async () => {
    const user = userEvent.setup();
    render(
      <ProjectArchivedThreadsDialog
        open
        onOpenChange={vi.fn()}
        workspaces={WORKSPACES}
        agentNameById={new Map([["coder", "Coder"]])}
        onSelectThread={vi.fn()}
      />,
    );

    await screen.findByText("Expert chat");
    const botRow = screen.getByTestId("archived-row-thr-bot");
    const restoreBtn = botRow.querySelector(
      'button[aria-label="取消归档"]',
    ) as HTMLButtonElement;
    await user.click(restoreBtn);

    await waitFor(() => {
      expect(mocks.patch).toHaveBeenCalledWith("coder", "thr-bot", {
        archived: false,
      });
    });
    await waitFor(() => {
      expect(screen.queryByText("Expert chat")).not.toBeInTheDocument();
    });
    expect(mocks.notifyWorkspacesChanged).toHaveBeenCalledTimes(1);
    expect(mocks.success).toHaveBeenCalledWith("已取消归档");
  });
});
