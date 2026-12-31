import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  WorkspaceThreadItem,
  WorkspaceTreeItem,
} from "../../api/modules/workspaces";
import type { OctopAgent } from "../../context/AgentContext";
import {
  defaultBranding,
  useBrandingStore,
  wordmark,
} from "../../context/branding";
import {
  writeInputDraft,
  writeInputDraftAttachments,
} from "../../pages/Chat/hooks/chatStoreFocus";
import { useThemeStore } from "../../stores/themeStore";
import { chromeStartPadValue } from "../../utils/desktopChrome";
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
    expect(
      screen.queryByRole("link", { name: "专家" }),
    ).not.toBeInTheDocument();
    expect(screen.getByTestId("project-bots-section")).toHaveTextContent(
      "专家",
    );
    expect(screen.queryByText("定时任务")).not.toBeInTheDocument();
    expect(screen.queryByText("技能包")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "搜索会话或文件" }));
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

  it("does not highlight parent workspace or bot row when a thread is selected", () => {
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
    ];
    const agentThreads = {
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
    };

    const { rerender } = render(
      <ProjectSidebar
        workspaces={workspaces}
        agentThreads={agentThreads}
        expandedBotIds={["coder"]}
        botsSectionExpanded
        ungroupedThreads={[]}
        ungroupedTotal={0}
        expandedIds={["ws-work"]}
        ungroupedExpanded={false}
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
        onNewChatInWorkspace={vi.fn()}
        onOpenWorkspaceFiles={vi.fn()}
        onSelectThread={vi.fn()}
      />,
    );

    const wsHeader = screen
      .getByTestId("workspace-group-ws-work")
      .querySelector(":scope > div")!;
    expect(screen.getByTestId("thread-row-thr-1").className).toContain(
      "bg-sidebar-accent",
    );
    expect(wsHeader.className).not.toContain("bg-sidebar-accent/55");

    rerender(
      <ProjectSidebar
        workspaces={workspaces}
        agentThreads={agentThreads}
        expandedBotIds={["coder"]}
        botsSectionExpanded
        ungroupedThreads={[]}
        ungroupedTotal={0}
        expandedIds={["ws-work"]}
        ungroupedExpanded={false}
        activeWorkspaceId={null}
        activeAgentId="coder"
        activeThreadId="thr-bot-1"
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

    const botHeader = screen
      .getByTestId("bot-group-coder")
      .querySelector(":scope > div")!;
    expect(screen.getByTestId("thread-row-thr-bot-1").className).toContain(
      "bg-sidebar-accent",
    );
    expect(botHeader.className).not.toContain("bg-sidebar-accent/40");
    expect(botHeader.className).not.toContain("bg-sidebar-accent/70");

    rerender(
      <ProjectSidebar
        workspaces={workspaces}
        agentThreads={agentThreads}
        expandedBotIds={["coder"]}
        botsSectionExpanded
        ungroupedThreads={[]}
        ungroupedTotal={0}
        expandedIds={["ws-work"]}
        ungroupedExpanded={false}
        activeWorkspaceId="ws-work"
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

    expect(
      screen
        .getByTestId("workspace-group-ws-work")
        .querySelector(":scope > div")!.className,
    ).toContain("bg-sidebar-accent/55");

    rerender(
      <ProjectSidebar
        workspaces={workspaces}
        agentThreads={agentThreads}
        expandedBotIds={["coder"]}
        botsSectionExpanded
        ungroupedThreads={[]}
        ungroupedTotal={0}
        expandedIds={["ws-work"]}
        ungroupedExpanded={false}
        activeWorkspaceId={null}
        activeAgentId="coder"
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

    expect(
      screen.getByTestId("bot-group-coder").querySelector(":scope > div")!
        .className,
    ).toContain("bg-sidebar-accent/70");
  });

  it("renders ungrouped bucket as a direct peer of workspace groups inside the Projects section", () => {
    const workspace = makeWorkspace({
      workspace_id: "ws-octop",
      path: "/repo/octop",
      title: "Octop",
      threads: [],
    });

    const { rerender } = render(
      <ProjectSidebar
        workspaces={[workspace]}
        ungroupedThreads={[
          {
            thread_id: "thr-u-1",
            agent_id: "coder",
            title: "Quick scratch",
            channel_type: "dashboard",
            session_key: "sk-u-1",
            last_active: Math.floor(Date.now() / 1000) - 10,
            created_at: 100,
            workspace_id: null,
          },
        ]}
        ungroupedTotal={1}
        expandedIds={["ws-octop"]}
        ungroupedExpanded
        projectsSectionExpanded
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

    const projectsSection = screen.getByTestId("project-projects-section");
    const wsGroup = screen.getByTestId("workspace-group-ws-octop");
    const ungrouped = screen.getByTestId("project-ungrouped-bucket");

    expect(projectsSection).toContainElement(wsGroup);
    expect(projectsSection).toContainElement(ungrouped);
    expect(ungrouped.parentElement).toBe(wsGroup.parentElement);

    const ungroupedHeader = ungrouped.querySelector(":scope > div")!;
    expect(ungroupedHeader.className).toContain("text-[13px]");
    expect(
      screen.getByTestId("project-ungrouped-folder-icon").getAttribute("class"),
    ).toContain("size-4");
    expect(ungroupedHeader.querySelector(".lucide-chevron-right")).toBeNull();
    expect(
      screen.getByTestId("thread-row-thr-u-1").parentElement?.className,
    ).toContain("pl-4");

    // Collapsing the Projects section hides both workspaces and ungrouped bucket.
    rerender(
      <ProjectSidebar
        workspaces={[workspace]}
        ungroupedThreads={[]}
        ungroupedTotal={0}
        expandedIds={["ws-octop"]}
        ungroupedExpanded
        projectsSectionExpanded={false}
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

    expect(
      screen.queryByTestId("workspace-group-ws-octop"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("project-ungrouped-bucket"),
    ).not.toBeInTheDocument();
  });

  it("surfaces running indicator when collapsed and only highlights header on ungrouped new chat", () => {
    const runningThread = {
      thread_id: "thr-u-run",
      agent_id: "coder",
      title: "Background scratch",
      channel_type: "dashboard",
      session_key: "sk-u-run",
      last_active: Math.floor(Date.now() / 1000) - 10,
      created_at: 100,
      workspace_id: null,
      turn_active: true,
    };

    const { rerender } = render(
      <ProjectSidebar
        workspaces={[]}
        ungroupedThreads={[runningThread]}
        ungroupedTotal={1}
        expandedIds={[]}
        ungroupedExpanded={false}
        isNewChatRoute
        activeWorkspaceId={null}
        activeAgentId={null}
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

    expect(screen.getByTitle("1 个对话运行中")).toBeInTheDocument();
    expect(
      screen
        .getByTestId("project-ungrouped-bucket")
        .querySelector(":scope > div")!.className,
    ).toContain("bg-sidebar-accent/55");

    rerender(
      <ProjectSidebar
        workspaces={[]}
        ungroupedThreads={[runningThread]}
        ungroupedTotal={1}
        expandedIds={[]}
        ungroupedExpanded
        isNewChatRoute={false}
        activeWorkspaceId={null}
        activeAgentId={null}
        activeThreadId="thr-u-run"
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

    expect(
      screen
        .getByTestId("project-ungrouped-bucket")
        .querySelector(":scope > div")!.className,
    ).not.toContain("bg-sidebar-accent/55");
    expect(screen.getByTestId("thread-row-thr-u-run").className).toContain(
      "bg-sidebar-accent",
    );
  });

  it("stretches primary triggers across full hover boxes with cursor-pointer and layers secondary actions at z-1", async () => {
    const user = userEvent.setup();
    const onNewChatInWorkspace = vi.fn();
    const onNewUngroupedChat = vi.fn();
    const onNewChatWithBot = vi.fn();
    const onPinThread = vi.fn();

    const workspace = makeWorkspace({
      workspace_id: "ws-octop",
      path: "/repo/octop",
      title: "Octop",
      threads: [
        {
          thread_id: "thr-ws-1",
          agent_id: "coder",
          title: "Fix sidebar",
          channel_type: "dashboard",
          session_key: "sk-ws-1",
          last_active: Math.floor(Date.now() / 1000) - 60,
          created_at: 100,
          workspace_id: "ws-octop",
        },
      ],
    });

    const { rerender } = render(
      <ProjectSidebar
        workspaces={[workspace]}
        agentThreads={{
          coder: [
            {
              thread_id: "thr-bot-1",
              agent_id: "coder",
              title: "Bot task",
              channel_type: "dashboard",
              session_key: "sk-bot-1",
              last_active: Math.floor(Date.now() / 1000) - 30,
              created_at: 100,
              workspace_id: null,
            },
          ],
        }}
        ungroupedThreads={[]}
        ungroupedTotal={0}
        expandedIds={["ws-octop"]}
        expandedBotIds={["coder"]}
        botsSectionExpanded
        ungroupedExpanded
        projectsSectionExpanded
        activeWorkspaceId={null}
        activeThreadId={null}
        agents={agents}
        user={null}
        onToggleExpand={vi.fn()}
        onToggleBotExpand={vi.fn()}
        onToggleBotsSectionExpand={vi.fn()}
        onNewChatWithBot={onNewChatWithBot}
        onToggleUngroupedExpand={vi.fn()}
        onToggleProjectsSectionExpand={vi.fn()}
        onAddWorkspace={vi.fn()}
        onEditWorkspace={vi.fn()}
        onRemoveWorkspace={vi.fn()}
        onTogglePinWorkspace={vi.fn()}
        onNewChatInWorkspace={onNewChatInWorkspace}
        onNewUngroupedChat={onNewUngroupedChat}
        onOpenWorkspaceFiles={vi.fn()}
        onSelectThread={vi.fn()}
        onPinThread={onPinThread}
      />,
    );

    const expectStretchedRow = (
      header: Element,
      trigger: Element | null,
      actionsContainer?: Element | null,
    ) => {
      expect(header.className).toContain("cursor-pointer");
      expect(header.className).toMatch(/\b(relative|sticky)\b/);
      expect(trigger?.className).toContain("after:inset-0");
      if (actionsContainer) {
        expect(actionsContainer.className).toContain("relative");
        expect(actionsContainer.className).toContain("z-1");
        expect(actionsContainer.className).toContain("pointer-events-none");
      }
    };

    const botsHeader = screen
      .getByTestId("project-bots-section")
      .querySelector(":scope > div")!;
    expectStretchedRow(botsHeader, botsHeader.querySelector("button"));
    expect(botsHeader.className).toContain("z-2");

    const projectsHeader = screen
      .getByTestId("project-projects-section")
      .querySelector(":scope > div")!;
    expectStretchedRow(
      projectsHeader,
      projectsHeader.querySelector("button"),
      screen.getByTestId("project-section-actions"),
    );
    expect(projectsHeader.className).toContain("z-2");

    const wsHeader = screen
      .getByTestId("workspace-group-ws-octop")
      .querySelector(":scope > div")!;
    expectStretchedRow(
      wsHeader,
      wsHeader.querySelector("button"),
      wsHeader.querySelector(":scope > div"),
    );

    const ungroupedHeader = screen
      .getByTestId("project-ungrouped-bucket")
      .querySelector(":scope > div")!;
    expectStretchedRow(
      ungroupedHeader,
      ungroupedHeader.querySelector("button"),
      ungroupedHeader.querySelector(":scope > div"),
    );

    const botHeader = screen
      .getByTestId("bot-group-coder")
      .querySelector(":scope > div")!;
    expectStretchedRow(
      botHeader,
      botHeader.querySelector("button"),
      botHeader.querySelector(":scope > div"),
    );

    const threadRow = screen.getByTestId("thread-row-thr-ws-1");
    expectStretchedRow(
      threadRow,
      threadRow.querySelector("button"),
      threadRow.querySelector(":scope > div"),
    );

    // Secondary actions remain clickable above the stretched trigger.
    await user.click(screen.getByRole("button", { name: "新建对话 - Octop" }));
    expect(onNewChatInWorkspace).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: "新建对话 - Coder" }));
    expect(onNewChatWithBot).toHaveBeenCalledTimes(1);

    await user.click(threadRow.querySelector('button[aria-label="更多"]')!);
    await user.click(await screen.findByRole("menuitem", { name: "置顶对话" }));
    expect(onPinThread).toHaveBeenCalledWith(
      expect.objectContaining({ thread_id: "thr-ws-1" }),
      true,
    );

    // Activity view rows share the same stretched-trigger pattern.
    rerender(
      <ProjectSidebar
        workspaces={[workspace]}
        ungroupedThreads={[]}
        ungroupedTotal={0}
        expandedIds={["ws-octop"]}
        ungroupedExpanded={false}
        sidebarView="activity"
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
        onPinThread={onPinThread}
      />,
    );

    const activityRow = screen
      .getByTestId("project-activity-list")
      .querySelector(".group\\/activity")!;
    expectStretchedRow(
      activityRow,
      activityRow.querySelector("button"),
      activityRow.querySelector(":scope > div"),
    );
  });

  describe("group reveal/collapse (再显示 n 个)", () => {
    function makeThreads(
      count: number,
      workspaceId: string | null,
      overrides: Record<number, Partial<WorkspaceThreadItem>> = {},
    ): WorkspaceThreadItem[] {
      const base = Math.floor(Date.now() / 1000);
      return Array.from({ length: count }, (_, idx) => ({
        thread_id: `${workspaceId ?? "ug"}-thr-${idx + 1}`,
        agent_id: "coder",
        title: `Thread ${idx + 1}`,
        channel_type: "dashboard",
        session_key: `sk-${workspaceId ?? "ug"}-${idx + 1}`,
        last_active: base - idx * 60,
        created_at: base - idx * 60,
        workspace_id: workspaceId,
        ...overrides[idx],
      }));
    }

    it("shows all 6 idle rows without button, folds 7 idle rows to 5 + 再显示 2 个, and toggles independently", async () => {
      const user = userEvent.setup();
      const wsSix = makeWorkspace({
        workspace_id: "ws-six",
        path: "/repo/six",
        title: "Six",
        threads: makeThreads(6, "ws-six"),
      });
      const wsSeven = makeWorkspace({
        workspace_id: "ws-seven",
        path: "/repo/seven",
        title: "Seven",
        threads: makeThreads(7, "ws-seven"),
      });
      const wsOther = makeWorkspace({
        workspace_id: "ws-other",
        path: "/repo/other",
        title: "Other",
        threads: makeThreads(7, "ws-other"),
      });

      render(
        <ProjectSidebar
          workspaces={[wsSix, wsSeven, wsOther]}
          ungroupedThreads={[]}
          ungroupedTotal={0}
          expandedIds={["ws-six", "ws-seven", "ws-other"]}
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

      // Case 1: 6 idle rows -> no button
      expect(
        screen.queryByTestId("workspace-reveal-ws-six"),
      ).not.toBeInTheDocument();
      expect(screen.getByTestId("thread-row-ws-six-thr-6")).toBeInTheDocument();

      // Case 2: 7 idle rows -> 5 rows + "再显示 2 个"
      const revealSeven = screen.getByTestId("workspace-reveal-ws-seven");
      expect(revealSeven).toHaveTextContent("再显示 2 个");
      expect(
        screen.queryByTestId("thread-row-ws-seven-thr-6"),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByTestId("thread-row-ws-seven-thr-7"),
      ).not.toBeInTheDocument();

      // Case 6: expand ws-seven only -> ws-other stays collapsed
      await user.click(revealSeven);
      expect(revealSeven).toHaveTextContent("收起");
      expect(
        screen.getByTestId("thread-row-ws-seven-thr-7"),
      ).toBeInTheDocument();
      expect(screen.getByTestId("workspace-reveal-ws-other")).toHaveTextContent(
        "再显示 2 个",
      );

      // Collapse ws-seven back
      await user.click(revealSeven);
      expect(revealSeven).toHaveTextContent("再显示 2 个");
      expect(
        screen.queryByTestId("thread-row-ws-seven-thr-7"),
      ).not.toBeInTheDocument();
    });

    it("keeps running, awaiting, and draft tail rows visible and updates n live", () => {
      sessionStorage.clear();
      const wsNine = makeWorkspace({
        workspace_id: "ws-nine",
        path: "/repo/nine",
        title: "Nine",
        threads: makeThreads(9, "ws-nine", { 7: { turn_active: true } }),
      });

      render(
        <ProjectSidebar
          workspaces={[wsNine]}
          ungroupedThreads={[]}
          ungroupedTotal={0}
          expandedIds={["ws-nine"]}
          ungroupedExpanded={false}
          activeWorkspaceId={null}
          activeThreadId={null}
          newChatDraftScopeId="ws-nine"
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

      // Case 3: 9 rows with 1 running in tail -> 6 visible, n=3
      expect(
        screen.getByTestId("thread-row-ws-nine-thr-8"),
      ).toBeInTheDocument();
      expect(screen.getByTestId("workspace-reveal-ws-nine")).toHaveTextContent(
        "再显示 3 个",
      );

      // Writing a draft on a tail row keeps it visible and updates n -> 2
      act(() => {
        writeInputDraft("coder", "ws-nine-thr-7", "unsent draft");
      });
      expect(
        screen.getByTestId("thread-row-ws-nine-thr-7"),
      ).toBeInTheDocument();
      expect(screen.getByTestId("workspace-reveal-ws-nine")).toHaveTextContent(
        "再显示 2 个",
      );

      // Clearing the draft restores n -> 3
      act(() => {
        writeInputDraft("coder", "ws-nine-thr-7", "");
      });
      expect(
        screen.queryByTestId("thread-row-ws-nine-thr-7"),
      ).not.toBeInTheDocument();
      expect(screen.getByTestId("workspace-reveal-ws-nine")).toHaveTextContent(
        "再显示 3 个",
      );
      // An image alone marks the new conversation and workspace as a draft.
      act(() => {
        writeInputDraftAttachments("ws-nine", null, [
          { kind: "image", url: "/preview.png", status: "ready" },
        ]);
      });
      expect(
        screen.getByRole("button", { name: "新建对话 草稿" }),
      ).toBeInTheDocument();
      expect(screen.getByTestId("workspace-group-ws-nine")).toHaveTextContent(
        "草稿",
      );
      act(() => writeInputDraftAttachments("ws-nine", null, []));
      expect(screen.queryByText("草稿")).not.toBeInTheDocument();
    });

    it("hides reveal button when status filter is active and auto-reveals active thread in tail while allowing collapse", async () => {
      const user = userEvent.setup();
      const onToggleExpand = vi.fn();
      const onToggleProjectsSectionExpand = vi.fn();
      const ws = makeWorkspace({
        workspace_id: "ws-tail",
        path: "/repo/tail",
        title: "Tail",
        threads: makeThreads(7, "ws-tail"),
      });

      const { rerender } = render(
        <ProjectSidebar
          workspaces={[ws]}
          ungroupedThreads={[]}
          ungroupedTotal={0}
          expandedIds={["ws-tail"]}
          ungroupedExpanded={false}
          onlyActiveThreads
          activeWorkspaceId={null}
          activeThreadId={null}
          agents={agents}
          user={null}
          onToggleExpand={onToggleExpand}
          onToggleProjectsSectionExpand={onToggleProjectsSectionExpand}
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

      // Case 5: status filter active -> no reveal button
      expect(
        screen.queryByTestId("workspace-reveal-ws-tail"),
      ).not.toBeInTheDocument();

      // Case 7: jump to active thread in tail with parent collapsed
      rerender(
        <ProjectSidebar
          workspaces={[ws]}
          ungroupedThreads={[]}
          ungroupedTotal={0}
          expandedIds={["ws-tail"]}
          ungroupedExpanded={false}
          onlyActiveThreads={false}
          activeWorkspaceId="ws-tail"
          activeThreadId="ws-tail-thr-7"
          agents={agents}
          user={null}
          onToggleExpand={onToggleExpand}
          onToggleProjectsSectionExpand={onToggleProjectsSectionExpand}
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

      expect(
        screen.getByTestId("thread-row-ws-tail-thr-7"),
      ).toBeInTheDocument();
      const btn = screen.getByTestId("workspace-reveal-ws-tail");
      expect(btn).toHaveTextContent("收起");

      // FR-7: explicit collapse hides the active tail row and shows "再显示 2 个"
      await user.click(btn);
      expect(btn).toHaveTextContent("再显示 2 个");
      expect(
        screen.queryByTestId("thread-row-ws-tail-thr-7"),
      ).not.toBeInTheDocument();
    });
  });

  it("orders workspace actions as more then plus and moves view files into the more menu", async () => {
    const user = userEvent.setup();
    const onOpenWorkspaceFiles = vi.fn();

    const workspaces: WorkspaceTreeItem[] = [
      makeWorkspace({
        workspace_id: "ws-octop",
        path: "/repo/octop",
        title: "Octop",
      }),
      makeWorkspace({
        workspace_id: "ws-missing",
        path: "/repo/missing",
        title: "Missing",
        path_status: "missing_dir",
      }),
    ];

    render(
      <ProjectSidebar
        workspaces={workspaces}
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
        onOpenWorkspaceFiles={onOpenWorkspaceFiles}
        onSelectThread={vi.fn()}
      />,
    );

    const moreBtn = screen.getByRole("button", { name: "更多 - Octop" });
    const newChatBtn = screen.getByRole("button", { name: "新建对话 - Octop" });

    // `...` comes before `+`
    expect(
      moreBtn.compareDocumentPosition(newChatBtn) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    // No standalone "查看文件" button in the row action bar
    expect(
      screen.queryByRole("button", { name: "查看文件 - Octop" }),
    ).not.toBeInTheDocument();

    // "查看文件" lives inside the `...` menu and triggers onOpenWorkspaceFiles
    fireEvent.click(moreBtn);
    await user.click(await screen.findByRole("menuitem", { name: "查看文件" }));
    expect(onOpenWorkspaceFiles).toHaveBeenCalledWith(
      expect.objectContaining({ workspace_id: "ws-octop" }),
    );

    // Wait for menu unmount/transition to settle before opening the second menu
    fireEvent.click(screen.getByRole("button", { name: "更多 - Missing" }));
    const disabledItem = await screen.findByRole("menuitem", {
      name: "查看文件",
    });
    expect(disabledItem).toHaveAttribute("aria-disabled", "true");
  });

  describe("brand logo and macOS traffic light band", () => {
    afterEach(() => {
      cleanup();
      vi.unstubAllGlobals();
      useThemeStore.setState({ isDark: false, mode: "light" });
      useBrandingStore.setState({ branding: defaultBranding });
    });

    it("renders wordmark logo above new chat (not in top chrome row) and follows theme and branding", () => {
      vi.stubGlobal("BASE_URL", "");
      const { container, rerender } = render(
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
          onToggleCollapse={vi.fn()}
          onOpenSearch={vi.fn()}
          onAddWorkspace={vi.fn()}
          onEditWorkspace={vi.fn()}
          onRemoveWorkspace={vi.fn()}
          onTogglePinWorkspace={vi.fn()}
          onNewChatInWorkspace={vi.fn()}
          onOpenWorkspaceFiles={vi.fn()}
          onSelectThread={vi.fn()}
        />,
      );

      const chromeRow = container.querySelector<HTMLElement>(
        '[data-slot="project-sidebar-chrome-row"]',
      );
      const brandRow = container.querySelector<HTMLElement>(
        '[data-slot="project-sidebar-brand-row"]',
      );
      const logo = container.querySelector<HTMLImageElement>(
        '[data-slot="project-sidebar-brand-logo"]',
      );
      const newChatBtn = screen.getByRole("button", { name: "新建对话" });

      expect(chromeRow).toBeInTheDocument();
      expect(brandRow).toBeInTheDocument();
      expect(logo).toBeInTheDocument();
      expect(brandRow).toContainElement(logo);
      expect(chromeRow).not.toContainElement(logo);
      expect(
        chromeRow!.compareDocumentPosition(brandRow!) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(
        brandRow!.compareDocumentPosition(newChatBtn) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(logo?.getAttribute("src")).toBe(wordmark(defaultBranding, false));
      expect(logo?.getAttribute("alt")).toBe("Octop");

      // Switch to dark theme
      act(() => {
        useThemeStore.setState({ isDark: true, mode: "dark" });
      });
      expect(logo?.getAttribute("src")).toBe(wordmark(defaultBranding, true));

      // Switch to custom branding dark wordmark
      const customBranding = {
        ...defaultBranding,
        revision: "a".repeat(20),
        dark: true,
      };
      act(() => {
        useBrandingStore.setState({ branding: customBranding });
      });
      rerender(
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
          onToggleCollapse={vi.fn()}
          onOpenSearch={vi.fn()}
          onAddWorkspace={vi.fn()}
          onEditWorkspace={vi.fn()}
          onRemoveWorkspace={vi.fn()}
          onTogglePinWorkspace={vi.fn()}
          onNewChatInWorkspace={vi.fn()}
          onOpenWorkspaceFiles={vi.fn()}
          onSelectThread={vi.fn()}
        />,
      );
      expect(logo?.getAttribute("src")).toBe(wordmark(customBranding, true));
    });

    it("applies macOS traffic light inset on top chrome row when reserving", () => {
      const { container } = render(
        <ProjectSidebar
          workspaces={[]}
          ungroupedThreads={[]}
          ungroupedTotal={0}
          expandedIds={[]}
          ungroupedExpanded={false}
          reserveTrafficLightBand
          isMobile={false}
          activeWorkspaceId={null}
          activeThreadId={null}
          agents={agents}
          user={null}
          onToggleExpand={vi.fn()}
          onToggleUngroupedExpand={vi.fn()}
          onToggleCollapse={vi.fn()}
          onOpenSearch={vi.fn()}
          onAddWorkspace={vi.fn()}
          onEditWorkspace={vi.fn()}
          onRemoveWorkspace={vi.fn()}
          onTogglePinWorkspace={vi.fn()}
          onNewChatInWorkspace={vi.fn()}
          onOpenWorkspaceFiles={vi.fn()}
          onSelectThread={vi.fn()}
        />,
      );

      const chromeRow = container.querySelector<HTMLElement>(
        '[data-slot="project-sidebar-chrome-row"]',
      );
      expect(chromeRow).toBeInTheDocument();
      expect(chromeRow).toHaveClass("h-11", "octop-desktop-drag");
      expect(chromeRow?.style.paddingInlineStart).toBe(chromeStartPadValue(8));
    });

    it("omits traffic light inset when not reserving or on mobile", () => {
      const { container, rerender } = render(
        <ProjectSidebar
          workspaces={[]}
          ungroupedThreads={[]}
          ungroupedTotal={0}
          expandedIds={[]}
          ungroupedExpanded={false}
          reserveTrafficLightBand={false}
          isMobile={false}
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

      const chromeRow = container.querySelector<HTMLElement>(
        '[data-slot="project-sidebar-chrome-row"]',
      );
      expect(chromeRow).toHaveClass("h-11");
      expect(chromeRow?.style.paddingInlineStart).toBe("");

      rerender(
        <ProjectSidebar
          workspaces={[]}
          ungroupedThreads={[]}
          ungroupedTotal={0}
          expandedIds={[]}
          ungroupedExpanded={false}
          reserveTrafficLightBand
          isMobile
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

      const mobileChromeRow = container.querySelector<HTMLElement>(
        '[data-slot="project-sidebar-chrome-row"]',
      );
      expect(mobileChromeRow?.style.paddingInlineStart).toBe("");
      expect(mobileChromeRow?.style.height).toContain("safe-area-inset-top");
    });
  });
});
