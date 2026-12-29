import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { WorkspaceTreeItem } from "../../api/modules/workspaces";
import type { OctopAgent } from "../../context/AgentContext";
import ProjectSidebar from "./ProjectSidebar";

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

vi.mock("../../components/AvatarDropdown", () => ({
  default: () => <div data-testid="avatar-dropdown" />,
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
    const onOpenSearch = vi.fn();
    const onCollapseAll = vi.fn();
    const onExpandAll = vi.fn();
    const onNewPrimaryChat = vi.fn();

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
            last_active: Math.floor(Date.now() / 1000) - 300,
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
            last_active: Math.floor(Date.now() / 1000) - 86_400 * 3,
            created_at: 90,
            workspace_id: "ws-personal",
          },
        ],
      }),
      makeWorkspace({
        workspace_id: "ws-collapsed",
        path: "/Users/ada/docs",
        title: "docs",
        threads: [
          {
            thread_id: "thr-running",
            agent_id: "coder",
            title: "Running in background",
            channel_type: "dashboard",
            session_key: "sk4",
            last_active: Math.floor(Date.now() / 1000) - 30,
            created_at: 70,
            workspace_id: "ws-collapsed",
            turn_active: true,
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
            last_active: Math.floor(Date.now() / 1000) - 10,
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
        onCollapseAll={onCollapseAll}
        onExpandAll={onExpandAll}
        onOpenSearch={onOpenSearch}
        onNewPrimaryChat={onNewPrimaryChat}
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

    // Compact relative age rendered on thread rows
    expect(screen.getByText("5分钟")).toBeInTheDocument();
    expect(screen.getByText("3天")).toBeInTheDocument();
    expect(screen.getByText("刚刚")).toBeInTheDocument();

    // Quick actions keep only "新建对话" as a text row; search lives in the
    // window chrome as an icon button (⌘K), like Antigravity / WorkBuddy.
    await user.click(screen.getByText("新建对话"));
    expect(onNewPrimaryChat).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("搜索")).not.toBeInTheDocument();
    expect(screen.queryByText("专家")).not.toBeInTheDocument();
    expect(screen.queryByText("定时任务")).not.toBeInTheDocument();
    expect(screen.queryByText("技能包")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "搜索" }));
    expect(onOpenSearch).toHaveBeenCalledTimes(1);

    // A collapsed folder still surfaces a running thread instead of hiding it
    expect(screen.queryByText("Running in background")).not.toBeInTheDocument();
    expect(screen.getByTitle("1 个对话运行中")).toBeInTheDocument();

    // Not every folder is expanded, so the header offers "展开全部"
    await user.click(screen.getByRole("button", { name: "展开全部" }));
    expect(onExpandAll).toHaveBeenCalledTimes(1);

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

  it("toggles into activity view grouped by live status with project subtitles", async () => {
    const user = userEvent.setup();
    const onToggleSidebarView = vi.fn();
    const onSelectThread = vi.fn();

    const workspaces: WorkspaceTreeItem[] = [
      makeWorkspace({
        workspace_id: "ws-alpha",
        path: "/Users/ada/alpha",
        title: "Alpha",
        threads: [
          {
            thread_id: "thr-run",
            agent_id: "coder",
            title: "Build dashboard",
            channel_type: "dashboard",
            session_key: "sk-run",
            last_active: Math.floor(Date.now() / 1000) - 20,
            created_at: 100,
            workspace_id: "ws-alpha",
            turn_active: true,
          },
          {
            thread_id: "thr-done",
            agent_id: "coder",
            title: "Ship release",
            channel_type: "dashboard",
            session_key: "sk-done",
            last_active: Math.floor(Date.now() / 1000) - 600,
            created_at: 90,
            workspace_id: "ws-alpha",
          },
        ],
      }),
    ];

    render(
      <ProjectSidebar
        workspaces={workspaces}
        ungroupedThreads={[]}
        ungroupedTotal={0}
        expandedIds={["ws-alpha"]}
        ungroupedExpanded={false}
        sidebarView="activity"
        activeWorkspaceId="ws-alpha"
        activeThreadId={null}
        agents={agents}
        user={null}
        onToggleExpand={vi.fn()}
        onToggleUngroupedExpand={vi.fn()}
        onToggleSidebarView={onToggleSidebarView}
        onAddWorkspace={vi.fn()}
        onEditWorkspace={vi.fn()}
        onRemoveWorkspace={vi.fn()}
        onTogglePinWorkspace={vi.fn()}
        onNewChatInWorkspace={vi.fn()}
        onOpenWorkspaceFiles={vi.fn()}
        onSelectThread={onSelectThread}
      />,
    );

    expect(
      screen.queryByRole("button", { name: "活动视图" }),
    ).not.toBeInTheDocument();

    expect(screen.getByTestId("project-activity-list")).toBeInTheDocument();
    expect(screen.getByText("运行中")).toBeInTheDocument();
    expect(screen.getByText("最近对话")).toBeInTheDocument();
    expect(screen.getAllByText("Alpha")).toHaveLength(2);

    await user.click(screen.getByText("Build dashboard"));
    expect(onSelectThread).toHaveBeenCalledWith(
      expect.objectContaining({ thread_id: "thr-run" }),
    );
  });

  it("omits primary quick nav links and platform nav popover button", () => {
    render(
      <ProjectSidebar
        workspaces={[]}
        ungroupedThreads={[]}
        ungroupedTotal={0}
        expandedIds={[]}
        ungroupedExpanded={false}
        activeWorkspaceId={null}
        activeThreadId={null}
        agents={agents}
        user={{
          id: 1,
          username: "admin",
          role: "admin",
          display_name: "Admin",
          permissions: ["experts", "tasks", "skill_packages", "token_usage"],
        }}
        onToggleExpand={vi.fn()}
        onToggleUngroupedExpand={vi.fn()}
        onAddWorkspace={vi.fn()}
        onEditWorkspace={vi.fn()}
        onRemoveWorkspace={vi.fn()}
        onTogglePinWorkspace={vi.fn()}
        onNewChatInWorkspace={vi.fn()}
        onOpenWorkspaceFiles={vi.fn()}
        onSelectThread={vi.fn()}
        onNavigate={vi.fn()}
      />,
    );

    expect(
      screen.queryByRole("button", { name: "nav.experts" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "nav.tasks" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "nav.skillPackages" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "nav.tokenUsage" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "更多页面" }),
    ).not.toBeInTheDocument();
  });

  it("reveals project header actions only on hover and shows dashed folder icon for ungrouped section", () => {
    render(
      <ProjectSidebar
        workspaces={[]}
        ungroupedThreads={[]}
        ungroupedTotal={0}
        expandedIds={[]}
        ungroupedExpanded={false}
        activeWorkspaceId={null}
        activeThreadId={null}
        agents={agents}
        user={null}
        onToggleExpand={vi.fn()}
        onToggleUngroupedExpand={vi.fn()}
        onAddWorkspace={vi.fn()}
        onEditWorkspace={vi.fn()}
        onRemoveWorkspace={vi.fn()}
        onTogglePinWorkspace={vi.fn()}
        onNewChatInWorkspace={vi.fn()}
        onOpenWorkspaceFiles={vi.fn()}
        onSelectThread={vi.fn()}
      />,
    );

    const actions = screen.getByTestId("project-section-actions");
    expect(actions.className).toContain("opacity-0");
    expect(actions.className).toContain("group-hover/section:opacity-100");

    const ungrouped = screen.getByTestId("project-ungrouped-bucket");
    expect(ungrouped).toHaveTextContent("无项目");
    const icon = screen.getByTestId("project-ungrouped-folder-icon");
    expect(icon.querySelector("path")?.getAttribute("stroke-dasharray")).toBe(
      "3 2.2",
    );
  });

  it("renders Bot section above Projects with bot historical threads carried underneath", async () => {
    const user = userEvent.setup();
    const onNewChatWithBot = vi.fn();
    const onSelectThread = vi.fn();
    const onToggleBotExpand = vi.fn();

    render(
      <ProjectSidebar
        workspaces={[
          makeWorkspace({
            workspace_id: "ws-proj",
            path: "/repo/octop",
            title: "Octop",
            threads: [],
          }),
        ]}
        agentThreads={{
          coder: [
            {
              thread_id: "thr-bot-1",
              agent_id: "coder",
              title: "Fix CI workflow",
              channel_type: "dashboard",
              session_key: "sk-bot-1",
              last_active: Math.floor(Date.now() / 1000) - 60,
              created_at: 100,
              workspace_id: null,
            },
          ],
        }}
        expandedBotIds={["coder"]}
        botsSectionExpanded
        ungroupedThreads={[]}
        ungroupedTotal={0}
        expandedIds={[]}
        ungroupedExpanded
        activeWorkspaceId={null}
        activeThreadId={null}
        agents={agents}
        user={null}
        onToggleExpand={vi.fn()}
        onToggleBotExpand={onToggleBotExpand}
        onNewChatWithBot={onNewChatWithBot}
        onToggleUngroupedExpand={vi.fn()}
        onAddWorkspace={vi.fn()}
        onEditWorkspace={vi.fn()}
        onRemoveWorkspace={vi.fn()}
        onTogglePinWorkspace={vi.fn()}
        onNewChatInWorkspace={vi.fn()}
        onOpenWorkspaceFiles={vi.fn()}
        onSelectThread={onSelectThread}
      />,
    );

    const botsSection = screen.getByTestId("project-bots-section");
    const wsGroup = screen.getByTestId("workspace-group-ws-proj");
    // Bot section sits before project workspace group in DOM order.
    expect(
      botsSection.compareDocumentPosition(wsGroup) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    // Thread carried under bot, not under 无项目.
    expect(botsSection).toHaveTextContent("Fix CI workflow");
    const ungrouped = screen.getByTestId("project-ungrouped-bucket");
    expect(ungrouped).not.toHaveTextContent("Fix CI workflow");

    // Fixed height row for zero hover shift.
    const threadRow = screen.getByTestId("thread-row-thr-bot-1");
    expect(threadRow.className).toContain("h-8");

    // New chat button on bot invokes onNewChatWithBot.
    await user.click(screen.getByRole("button", { name: "新建对话 - Coder" }));
    expect(onNewChatWithBot).toHaveBeenCalledWith(
      expect.objectContaining({ agent_id: "coder" }),
    );
  });
});
