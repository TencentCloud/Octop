import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { WorkspaceTreeItem } from "../../api/modules/workspaces";
import type { OctopAgent } from "../../context/AgentContext";
import ProjectSidebar from "./ProjectSidebar";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (_key: string, fallback?: string) => fallback ?? _key,
  }),
}));

vi.mock("../../context/ThemeContext", () => ({
  useTheme: () => ({ isDark: false }),
}));

vi.mock("../../components/AvatarDropdown", () => ({
  default: () => <div data-testid="avatar-dropdown" />,
}));

vi.mock("../../components/CurrentVersionBadge", () => ({
  default: () => null,
}));

function makeWorkspace(
  partial: Partial<WorkspaceTreeItem> &
    Pick<WorkspaceTreeItem, "workspace_id" | "path" | "title">,
): WorkspaceTreeItem {
  return {
    description: "",
    default_agent_id: null,
    pinned: false,
    position: 0,
    path_status: "ok",
    is_git_repo: false,
    created_at: 1000,
    updated_at: 1000,
    threads: [],
    ...partial,
  };
}

const agents: OctopAgent[] = [
  {
    id: 1,
    agent_id: "coder",
    name: "Coder",
    description: null,
    persona_mbti: null,
    default_model: null,
    system_prompt: null,
    template_name: null,
    state: "running",
    last_error: null,
    icon: null,
    icon_name: null,
    icon_url: null,
    color: null,
    config: {},
  },
];

describe("ProjectSidebar", () => {
  it("groups strictly by folder without expert-group toggle and shows distinguishing suffixes", async () => {
    const user = userEvent.setup();
    const onSelectThread = vi.fn();
    const onNewChatInWorkspace = vi.fn();

    const workspaces: WorkspaceTreeItem[] = [
      makeWorkspace({
        workspace_id: "ws-work",
        path: "/Users/ada/work/api",
        title: "api",
        threads: [
          {
            thread_id: "thr-1",
            agent_id: "coder",
            title: "Refactor auth",
            channel_type: "dashboard",
            session_key: "sk1",
            last_active: 100,
            created_at: 100,
            workspace_id: "ws-work",
          },
        ],
      }),
      makeWorkspace({
        workspace_id: "ws-personal",
        path: "/Users/ada/personal/api",
        title: "api",
        path_status: "missing_dir",
        threads: [
          {
            thread_id: "thr-2",
            agent_id: "coder",
            title: "Legacy chat in missing dir",
            channel_type: "dashboard",
            session_key: "sk2",
            last_active: 90,
            created_at: 90,
            workspace_id: "ws-personal",
          },
        ],
      }),
    ];

    render(
      <ProjectSidebar
        workspaces={workspaces}
        ungroupedThreads={[
          {
            thread_id: "thr-ungrouped",
            agent_id: "coder",
            title: "Sandbox scratch",
            channel_type: "dashboard",
            session_key: "sk3",
            last_active: 80,
            created_at: 80,
            workspace_id: null,
          },
        ]}
        ungroupedTotal={1}
        expandedIds={["ws-work", "ws-personal"]}
        ungroupedExpanded
        activeWorkspaceId="ws-work"
        activeThreadId="thr-1"
        agents={agents}
        user={null}
        onToggleExpand={vi.fn()}
        onToggleUngroupedExpand={vi.fn()}
        onAddWorkspace={vi.fn()}
        onEditWorkspace={vi.fn()}
        onRemoveWorkspace={vi.fn()}
        onTogglePinWorkspace={vi.fn()}
        onNewChatInWorkspace={onNewChatInWorkspace}
        onOpenWorkspaceFiles={vi.fn()}
        onSelectThread={onSelectThread}
      />,
    );

    // Strictly folder-grouped: no expert-group toggle button
    expect(screen.queryByText("按专家")).not.toBeInTheDocument();

    // Shortest distinguishing suffixes rendered for duplicate folder names
    expect(screen.getByText("work")).toBeInTheDocument();
    expect(screen.getByText("personal")).toBeInTheDocument();

    // Missing dir badge + disabled new chat / files buttons, while history stays clickable
    expect(screen.getByText("目录不存在")).toBeInTheDocument();
    const newChatBtns = screen.getAllByRole("button", {
      name: /新建对话 - api/,
    });
    expect(newChatBtns).toHaveLength(2);
    expect(newChatBtns.some((b) => (b as HTMLButtonElement).disabled)).toBe(
      true,
    );
    expect(newChatBtns.some((b) => !(b as HTMLButtonElement).disabled)).toBe(
      true,
    );

    await user.click(screen.getByText("Legacy chat in missing dir"));
    expect(onSelectThread).toHaveBeenCalledWith(
      expect.objectContaining({ thread_id: "thr-2" }),
    );

    // Ungrouped bucket renders legacy/sandbox threads
    expect(screen.getByTestId("project-ungrouped-bucket")).toBeInTheDocument();
    expect(screen.getByText("Sandbox scratch")).toBeInTheDocument();
  });
});
