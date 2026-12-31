import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  WorkspaceThreadItem,
  WorkspaceTreeItem,
} from "../../api/modules/workspaces";
import type { OctopAgent } from "../../context/AgentContext";
import {
  closeGlobalSearch,
  isGlobalSearchOpen,
} from "../../components/GlobalSearch/globalSearchSession";
import { chromeStartPadValue } from "../../utils/desktopChrome";
import ProjectWorkspaceLayout from "./index";

const mocks = vi.hoisted(() => ({
  setActiveAgent: vi.fn(),
  activeAgentId: null as string | null,
  desktopChrome: "none" as string | null,
  windowFullscreen: false,
  agents: [] as OctopAgent[],
  store: {
    workspaces: [] as WorkspaceTreeItem[],
    agentThreads: {} as Record<string, WorkspaceThreadItem[]>,
    ungroupedThreads: [] as WorkspaceThreadItem[],
    ungroupedTotal: 0,
    hasMoreUngrouped: false,
    loading: false,
    error: null as string | null,
    prefs: {
      expandedIds: [] as string[],
      expandedBotIds: [] as string[],
      botsSectionExpanded: true,
      ungroupedExpanded: true,
      projectsSectionExpanded: true,
      sidebarCollapsed: false,
      sidebarWidth: 260,
      sidebarView: "projects" as const,
      overviewOpen: false,
      chatColumnMaxWidth: 820,
      bottomTerminalOpen: false,
      bottomTerminalHeight: 240,
      threadSort: "recent" as const,
      onlyActiveThreads: false,
      activeWorkspaceId: null as string | null,
      lastAgentByWorkspace: {} as Record<string, string>,
    },
    refresh: vi.fn(),
    toggleExpanded: vi.fn(),
    expandWorkspace: vi.fn(),
    toggleBotExpanded: vi.fn(),
    expandBot: vi.fn(),
    toggleBotsSectionExpanded: vi.fn(),
    toggleUngroupedExpanded: vi.fn(),
    toggleProjectsSectionExpanded: vi.fn(),
    expandAllWorkspaces: vi.fn(),
    collapseAllWorkspaces: vi.fn(),
    toggleSidebarCollapsed: vi.fn(),
    setSidebarWidth: vi.fn(),
    setSidebarView: vi.fn(),
    toggleSidebarView: vi.fn(),
    setOverviewOpen: vi.fn(),
    toggleOverviewOpen: vi.fn(),
    setChatColumnMaxWidth: vi.fn(),
    setBottomTerminalOpen: vi.fn(),
    toggleBottomTerminal: vi.fn(),
    setBottomTerminalHeight: vi.fn(),
    setThreadSort: vi.fn(),
    toggleOnlyActiveThreads: vi.fn(),
    setActiveWorkspaceId: vi.fn(),
    recordLastAgent: vi.fn(),
    createWorkspace: vi.fn(),
    updateWorkspace: vi.fn(),
    removeWorkspace: vi.fn(),
    togglePinWorkspace: vi.fn(),
    moveWorkspaceOrder: vi.fn(),
  },
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (_key: string, fallback?: string) => fallback ?? _key,
  }),
}));

vi.mock("../../context/AgentContext", () => ({
  useAgent: () => ({
    agents: mocks.agents,
    activeAgentId: mocks.activeAgentId,
    setActiveAgent: mocks.setActiveAgent,
  }),
}));

vi.mock("../../hooks/useCurrentUser", () => ({
  useCurrentUser: () => ({ id: 1, username: "ada", role: "admin" }),
  useSetCurrentUser: () => vi.fn(),
}));

vi.mock("../../hooks/useDesktopChrome", () => ({
  useDesktopChromeStyle: () => mocks.desktopChrome,
}));

vi.mock("../../hooks/useWindowFullscreen", () => ({
  useWindowFullscreen: () => mocks.windowFullscreen,
}));

vi.mock("../../hooks/useIsMobile", () => ({
  useIsMobile: () => false,
}));

vi.mock("../../hooks/useServerCapabilities", () => ({
  useServerCapabilities: () => ({ mobileEnabled: false }),
}));

vi.mock("../../hooks/useServerTimezone", () => ({
  useServerTimezone: () => "UTC",
}));

vi.mock("./projectStore", () => ({
  useProjectWorkspaceStore: () => mocks.store,
  notifyWorkspacesChanged: vi.fn(),
  dispatchOpenWorkspaceDock: vi.fn(),
}));

vi.mock("../../components/AvatarDropdown", () => ({
  default: () => <div data-testid="avatar-dropdown" />,
}));

vi.mock("./WorkspaceEditorDialog", () => ({
  default: ({
    open,
    onCreate,
  }: {
    open: boolean;
    onCreate: (body: { path: string }) => Promise<WorkspaceTreeItem>;
  }) =>
    open ? (
      <button
        type="button"
        onClick={() => void onCreate({ path: "/repo/ws_new" })}
      >
        mock-create-workspace
      </button>
    ) : null,
}));

function makeAgent(
  agent_id: string,
  state: OctopAgent["state"] = "running",
): OctopAgent {
  return {
    id: 1,
    agent_id,
    name: agent_id,
    description: null,
    persona_mbti: null,
    default_model: null,
    system_prompt: null,
    template_name: null,
    state,
    last_error: null,
    icon: null,
    icon_name: null,
    icon_url: null,
    color: null,
    config: {},
  };
}

function makeThread(
  partial: Partial<WorkspaceThreadItem> &
    Pick<WorkspaceThreadItem, "thread_id" | "agent_id">,
): WorkspaceThreadItem {
  return {
    title: partial.thread_id,
    channel_type: "dashboard",
    session_key: `sk-${partial.thread_id}`,
    last_active: 1000,
    created_at: 1000,
    workspace_id: null,
    ...partial,
  };
}

function makeWorkspace(
  workspace_id: string,
  partial: Partial<WorkspaceTreeItem> = {},
): WorkspaceTreeItem {
  return {
    workspace_id,
    path: `/repo/${workspace_id}`,
    title: workspace_id,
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

function LocationProbe({
  onChange,
}: {
  onChange: (pathname: string, state: unknown) => void;
}) {
  const loc = useLocation();
  onChange(loc.pathname, loc.state);
  return (
    <div data-testid="location-probe" data-pathname={loc.pathname}>
      {JSON.stringify(loc.state)}
    </div>
  );
}

describe("ProjectWorkspaceLayout primary new chat scope inheritance", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.agents = [makeAgent("coder", "running")];
    mocks.activeAgentId = "coder";
    mocks.store.loading = false;
    mocks.store.workspaces = [
      makeWorkspace("ws_1", {
        threads: [
          makeThread({
            thread_id: "thr-p1",
            agent_id: "ws_1",
            workspace_id: "ws_1",
          }),
          makeThread({
            thread_id: "thr-legacy",
            agent_id: "coder",
            workspace_id: "ws_1",
          }),
        ],
      }),
      makeWorkspace("ws_missing", {
        path_status: "missing_dir",
        threads: [
          makeThread({
            thread_id: "thr-m1",
            agent_id: "ws_missing",
            workspace_id: "ws_missing",
          }),
        ],
      }),
    ];
    mocks.store.agentThreads = {
      coder: [makeThread({ thread_id: "thr-bot-1", agent_id: "coder" })],
    };
    mocks.store.ungroupedThreads = [
      makeThread({ thread_id: "thr-u1", agent_id: "ws_deleted" }),
    ];
    mocks.store.ungroupedTotal = 1;
    mocks.store.prefs.activeWorkspaceId = "ws_1";
    mocks.store.prefs.sidebarCollapsed = false;
  });

  function renderAt(initialEntry: string) {
    let lastPathname = initialEntry;
    let lastState: unknown = null;
    render(
      <MemoryRouter initialEntries={[initialEntry]}>
        <ProjectWorkspaceLayout>
          <LocationProbe
            onChange={(pathname, state) => {
              lastPathname = pathname;
              lastState = state;
            }}
          />
        </ProjectWorkspaceLayout>
      </MemoryRouter>,
    );
    return {
      getLocation: () => ({ pathname: lastPathname, state: lastState }),
    };
  }

  it("keeps Bot scope when starting a new chat from an open Bot thread", async () => {
    const user = userEvent.setup();
    const { getLocation } = renderAt("/session/thr-bot-1");

    await user.click(screen.getByText("新建对话"));

    expect(getLocation()).toEqual({
      pathname: "/experts/coder",
      state: { newChat: true },
    });
    expect(mocks.store.setActiveWorkspaceId).toHaveBeenCalledWith(null);
    expect(mocks.store.expandBot).not.toHaveBeenCalled();
    expect(mocks.setActiveAgent).toHaveBeenCalledWith("coder");
  });

  it("keeps Project scope when starting a new chat from a project thread", async () => {
    const user = userEvent.setup();
    mocks.store.prefs.activeWorkspaceId = null;
    const { getLocation } = renderAt("/session/thr-p1");

    await user.click(screen.getByText("新建对话"));

    expect(getLocation()).toEqual({
      pathname: "/projects/1",
      state: { newChat: true },
    });
    expect(mocks.store.setActiveWorkspaceId).toHaveBeenCalledWith("ws_1");
    expect(mocks.store.expandWorkspace).toHaveBeenCalledWith("ws_1");
  });

  it("keeps Project scope for a legacy expert thread bound to a workspace", async () => {
    const user = userEvent.setup();
    mocks.store.prefs.activeWorkspaceId = null;
    const { getLocation } = renderAt("/session/thr-legacy");

    await user.click(screen.getByText("新建对话"));

    expect(getLocation()).toEqual({
      pathname: "/projects/1",
      state: { newChat: true },
    });
    expect(mocks.store.setActiveWorkspaceId).toHaveBeenCalledWith("ws_1");
    expect(mocks.store.expandWorkspace).toHaveBeenCalledWith("ws_1");
  });

  it("keeps Ungrouped scope on neutral runtime without selecting an expert", async () => {
    const user = userEvent.setup();
    mocks.activeAgentId = "ws_1";
    const { getLocation } = renderAt("/session/thr-u1");

    await user.click(screen.getByText("新建对话"));

    expect(getLocation()).toEqual({
      pathname: "/session",
      state: { newChat: true },
    });
    expect(mocks.store.setActiveWorkspaceId).toHaveBeenCalledWith(null);
    expect(mocks.setActiveAgent).not.toHaveBeenCalled();
  });

  it("falls back to neutral Ungrouped runtime when the active project directory is missing", async () => {
    const user = userEvent.setup();
    const { getLocation } = renderAt("/session/thr-m1");

    await user.click(screen.getByText("新建对话"));

    expect(getLocation()).toEqual({
      pathname: "/session",
      state: { newChat: true },
    });
    expect(mocks.store.setActiveWorkspaceId).toHaveBeenCalledWith(null);
    expect(mocks.setActiveAgent).not.toHaveBeenCalled();
  });

  it("does not show the empty project folder entry when there are no workspaces", () => {
    mocks.store.workspaces = [];
    mocks.store.prefs.activeWorkspaceId = null;
    renderAt("/projects/coder");

    expect(screen.queryByText("打开项目文件夹")).toBeNull();
    expect(screen.queryByText("暂无项目，添加一个文件夹开始。")).toBeNull();
  });
});

describe("ProjectWorkspaceLayout left sidebar slide motion", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.agents = [makeAgent("coder", "running")];
    mocks.activeAgentId = "coder";
    mocks.store.loading = false;
    mocks.store.workspaces = [];
    mocks.store.agentThreads = {};
    mocks.store.ungroupedThreads = [];
    mocks.store.ungroupedTotal = 0;
    mocks.store.prefs.activeWorkspaceId = null;
    mocks.store.prefs.sidebarCollapsed = false;
  });

  it("opens global search from the minimal sidebar", async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={["/session"]}>
        <ProjectWorkspaceLayout>
          <div>main</div>
        </ProjectWorkspaceLayout>
      </MemoryRouter>,
    );

    try {
      await user.click(screen.getByRole("button", { name: "搜索会话或文件" }));
      expect(isGlobalSearchOpen()).toBe(true);
    } finally {
      closeGlobalSearch();
    }
  });

  it("animates collapse with transform overlay and animates reopen without width transition", () => {
    const { container, rerender } = render(
      <MemoryRouter initialEntries={["/projects"]}>
        <ProjectWorkspaceLayout>
          <div>main</div>
        </ProjectWorkspaceLayout>
      </MemoryRouter>,
    );

    const openWrap = container.querySelector<HTMLElement>(
      "[data-sidebar-motion]",
    );
    expect(openWrap?.getAttribute("data-sidebar-motion")).toBe("open");
    expect(openWrap?.className).not.toContain("transition-[width]");
    expect(
      screen.getByRole("separator", { name: "调整侧边栏宽度" }),
    ).toBeTruthy();

    // Collapse: sidebar stays mounted as a non-interactive overlay sliding out.
    mocks.store.prefs.sidebarCollapsed = true;
    rerender(
      <MemoryRouter initialEntries={["/projects"]}>
        <ProjectWorkspaceLayout>
          <div>main</div>
        </ProjectWorkspaceLayout>
      </MemoryRouter>,
    );

    const closingWrap = container.querySelector<HTMLElement>(
      "[data-sidebar-motion]",
    );
    expect(closingWrap).toBe(openWrap);
    expect(closingWrap?.getAttribute("data-sidebar-motion")).toBe("closing");
    expect(closingWrap?.className).toContain("octop-panel-exit-left");
    expect(closingWrap?.className).toContain("absolute");
    expect(closingWrap?.className).toContain("pointer-events-none");
    expect(closingWrap?.className).not.toContain("transition-[width]");
    expect(
      screen.queryByRole("separator", { name: "调整侧边栏宽度" }),
    ).toBeNull();

    // Animation ends: sidebar unmounts.
    fireEvent.animationEnd(closingWrap!);
    expect(container.querySelector("[data-sidebar-motion]")).toBeNull();

    // Re-expand: enters opening phase and settles to open on animationEnd.
    mocks.store.prefs.sidebarCollapsed = false;
    rerender(
      <MemoryRouter initialEntries={["/projects"]}>
        <ProjectWorkspaceLayout>
          <div>main</div>
        </ProjectWorkspaceLayout>
      </MemoryRouter>,
    );

    const openingWrap = container.querySelector<HTMLElement>(
      "[data-sidebar-motion]",
    );
    expect(openingWrap?.getAttribute("data-sidebar-motion")).toBe("opening");
    expect(openingWrap?.className).toContain("octop-panel-enter-left");
    expect(openingWrap?.className).not.toContain("transition-[width]");
    expect(
      screen.getByRole("separator", { name: "调整侧边栏宽度" }),
    ).toBeTruthy();

    fireEvent.animationEnd(openingWrap!);
    expect(openingWrap?.getAttribute("data-sidebar-motion")).toBe("open");
    expect(openingWrap?.className).not.toContain("octop-panel-enter-left");
  });
});

describe("ProjectWorkspaceLayout macOS traffic light band reservation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.agents = [makeAgent("coder", "running")];
    mocks.activeAgentId = "coder";
    mocks.desktopChrome = "mac";
    mocks.windowFullscreen = false;
    mocks.store.loading = false;
    mocks.store.workspaces = [];
    mocks.store.agentThreads = {};
    mocks.store.ungroupedThreads = [];
    mocks.store.ungroupedTotal = 0;
    mocks.store.prefs.activeWorkspaceId = null;
    mocks.store.prefs.sidebarCollapsed = false;
  });

  it("reserves traffic light inset on chrome row in macOS windowed mode and drops it in fullscreen", () => {
    const { container, rerender } = render(
      <MemoryRouter initialEntries={["/projects"]}>
        <ProjectWorkspaceLayout>
          <div>main</div>
        </ProjectWorkspaceLayout>
      </MemoryRouter>,
    );

    expect(
      container.querySelector<HTMLElement>(
        '[data-slot="project-sidebar-chrome-row"]',
      )?.style.paddingInlineStart,
    ).toBe(chromeStartPadValue(8));

    mocks.windowFullscreen = true;
    rerender(
      <MemoryRouter initialEntries={["/projects"]}>
        <ProjectWorkspaceLayout>
          <div>main</div>
        </ProjectWorkspaceLayout>
      </MemoryRouter>,
    );

    expect(
      container.querySelector<HTMLElement>(
        '[data-slot="project-sidebar-chrome-row"]',
      )?.style.paddingInlineStart,
    ).toBe("");
    mocks.desktopChrome = "none";
    mocks.windowFullscreen = false;
  });
});
