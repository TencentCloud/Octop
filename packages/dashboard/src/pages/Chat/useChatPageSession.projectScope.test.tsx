import { renderHook, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { octopThreadsApi } from "@/api/modules/octopThreads";
import {
  peekPendingSearchJump,
  setPendingSearchJump,
  takePendingSearchJump,
} from "@/components/GlobalSearch/globalSearchSession";
import type { WorkspaceTreeItem } from "@/api/modules/workspaces";
import type { ProjectShellContextValue } from "@/layouts/ProjectWorkspaceLayout/projectShellContext";
import { ProjectShellProvider } from "@/layouts/ProjectWorkspaceLayout/projectShellContext";
import { useChatPageSession } from "./useChatPageSession";

const mocks = vi.hoisted(() => ({
  layoutMode: "project" as "classic" | "project",
  user: { id: 1, username: "ada", role: "admin" as const },
  agents: [
    {
      id: 1,
      agent_id: "coder",
      name: "Coder",
      state: "running",
      config: {},
    },
  ],
  activeAgentId: "coder",
  openAnchorWindow: vi.fn().mockResolvedValue(undefined),
  shell: {
    workspacesLoading: false,
    activeWorkspace: null as WorkspaceTreeItem | null,
  },
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (_key: string, fallback?: string) => fallback ?? _key,
  }),
}));

vi.mock("@/plugins/toolRenderers", () => ({
  usePluginToolUis: () => undefined,
}));

vi.mock("@/hooks/useIsMobile", () => ({
  useIsMobile: () => false,
}));

vi.mock("@/hooks/useHitlEnabled", () => ({
  useHitlEnabled: () => false,
}));

vi.mock("@/hooks/useCurrentUser", () => ({
  useCurrentUser: () => mocks.user,
}));

vi.mock("@/hooks/useVoiceConfig", () => ({
  prefetchVoiceConfig: () => undefined,
}));

vi.mock("@/context/LayoutModeContext", () => ({
  useLayoutMode: () => ({ layoutMode: mocks.layoutMode }),
}));

vi.mock("@/context/AgentContext", () => ({
  useAgent: (selector: (s: unknown) => unknown) =>
    selector({
      activeAgentId: mocks.activeAgentId,
      agents: mocks.agents,
      setActiveAgent: vi.fn(),
      refresh: vi.fn().mockResolvedValue(undefined),
      loading: false,
    }),
  selectEnabledExperts: (agents: unknown[]) => agents,
}));

vi.mock("./hooks/useChat", () => ({
  useChat: () => ({
    messages: [],
    isStreaming: false,
    thinkingStartedAt: null,
    historyLoading: false,
    historyError: null,
    historyHasMore: false,
    historyLoadingMore: false,
    historyRefreshing: false,
    historyHydrated: true,
    runUsage: null,
    contextUsage: null,
    pendingPlanPath: null,
    liveSpeakers: [],
    lastTurn: null,
    activeTurnId: null,
    sendMessage: vi.fn(),
    editAndResend: vi.fn(),
    cancelStream: vi.fn(),
    loadHistory: vi.fn().mockResolvedValue(undefined),
    loadMoreHistory: vi.fn().mockResolvedValue(undefined),
    loadNewerHistory: vi.fn().mockResolvedValue(undefined),
    refreshHistory: vi.fn().mockResolvedValue(undefined),
    retryHistory: vi.fn().mockResolvedValue(undefined),
    clearMessages: vi.fn(),
    resumeHitl: vi.fn(),
    openAnchorWindow: mocks.openAnchorWindow,
    exitAnchorWindow: vi.fn().mockResolvedValue(undefined),
    resetAnchorWindow: vi.fn(),
    anchorWindowActive: false,
    anchorLoading: false,
    targetAnchorKey: null,
    anchorStale: false,
    anchorNotice: null,
    historyHasNewer: false,
  }),
}));

vi.mock("./hooks/useThreadExecution", () => ({
  useThreadExecution: () => ({ phase: "idle" }),
}));

vi.mock("./hooks/useSessions", () => ({
  useSessions: () => ({
    sessions: [],
    loading: false,
    hasMore: false,
    loadingMore: false,
    createSession: vi.fn(),
    deleteSession: vi.fn(),
    renameSession: vi.fn(),
    pinSession: vi.fn(),
    fetchSessions: vi.fn().mockResolvedValue([]),
    loadMoreSessions: vi.fn(),
    fetchAllSessions: vi.fn(),
    ensureThreadInList: vi.fn().mockResolvedValue("missing"),
  }),
  fetchAndSyncSessionArtifacts: vi.fn(),
}));

vi.mock("./hooks/chatStore", () => ({
  setSessionExpertId: vi.fn(),
  onStreamEvent: () => () => undefined,
  onToolEvent: () => () => undefined,
  attachThread: vi.fn(),
  settleIdleCronTurn: vi.fn(),
}));

vi.mock("./hooks/useChatSidebarState", () => ({
  useChatSidebarState: () => ({
    sidebarOpen: false,
    setSidebarOpen: vi.fn(),
    sidebarWidth: 260,
    isSidebarResizing: false,
    sidebarElRef: { current: null },
    handleSidebarResizeStart: vi.fn(),
  }),
}));

vi.mock("./hooks/useChatHistoryRail", () => ({
  useChatHistoryRail: () => ({}),
}));

vi.mock("./hooks/useChatPrefill", () => ({
  useChatPrefill: () => ({
    prefillInputRef: { current: "" },
    chatInputRef: { current: null },
  }),
}));

vi.mock("./hooks/useChatBrowserDock", () => ({
  useChatBrowserDock: () => ({ openFileAt: vi.fn() }),
}));

vi.mock("./hooks/useExpertQuickCards", () => ({
  useExpertChatWelcome: () => ({ quickCards: [], welcomeSuffix: null }),
}));

vi.mock("./hooks/useChatCatalogs", () => ({
  useChatCatalogs: () => ({ chatSkills: [], chatSubagents: [] }),
}));

vi.mock("./hooks/useMemoryMaintenance", () => ({
  useMemoryMaintenance: () => ({
    status: null,
    visible: false,
    blocking: false,
    connectionLost: false,
  }),
}));

vi.mock("./hooks/useHistoryMigration", () => ({
  useHistoryMigration: () => null,
}));

vi.mock("./hooks/useProjectChatWorkspace", () => ({
  useProjectChatWorkspace: ({
    queryWorkspaceParam,
  }: {
    queryWorkspaceParam: string | null;
  }) => ({
    projectWorkspaces: [],
    setDraftWorkspaceId: vi.fn(),
    workspaceEditorOpen: false,
    setWorkspaceEditorOpen: vi.fn(),
    effectiveWorkspaceId: queryWorkspaceParam,
    handleSelectWorkspace: vi.fn(),
  }),
}));

function makeShell(
  overrides: Partial<ProjectShellContextValue> = {},
): ProjectShellContextValue {
  return {
    sidebarCollapsed: false,
    isMobile: false,
    reserveTrafficLightBand: false,
    workspaces: [],
    workspacesLoading: mocks.shell.workspacesLoading,
    agentThreads: {},
    ungroupedThreads: [],
    activeWorkspace: mocks.shell.activeWorkspace,
    activeWorkspaceSuffix: "",
    overviewOpen: false,
    chatColumnMaxWidth: 820,
    bottomTerminalOpen: false,
    bottomTerminalHeight: 240,
    onExpandSidebar: vi.fn(),
    onOpenMobileSidebar: vi.fn(),
    onGoBack: vi.fn(),
    onGoForward: vi.fn(),
    onNewChat: vi.fn(),
    onOpenSearch: vi.fn(),
    onSetOverviewOpen: vi.fn(),
    onToggleOverview: vi.fn(),
    onChatColumnMaxWidthChange: vi.fn(),
    onSelectThread: vi.fn(),
    onToggleBottomTerminal: vi.fn(),
    onCloseBottomTerminal: vi.fn(),
    onBottomTerminalHeightChange: vi.fn(),
    onOpenWorkspaceFiles: vi.fn(),
    onOpenWorkspaceGit: vi.fn(),
    onOpenWorkspaceGitHistory: vi.fn(),
    ...overrides,
  };
}

function makeWorkspace(
  workspace_id: string,
  path_status = "ok",
): WorkspaceTreeItem {
  return {
    workspace_id,
    path: `/repo/${workspace_id}`,
    title: workspace_id,
    description: "",
    default_agent_id: null,
    pinned: false,
    position: 0,
    path_status,
    is_git_repo: false,
    created_at: 100,
    updated_at: 100,
    threads: [],
  };
}

function createWrapper(initialEntry: string) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <MemoryRouter initialEntries={[initialEntry]}>
        <ProjectShellProvider value={makeShell()}>
          <Routes>
            <Route path="/projects" element={children} />
            <Route path="/projects/:agentId" element={children} />
            <Route path="/chat" element={children} />
            <Route path="/session/:threadId" element={children} />
          </Routes>
        </ProjectShellProvider>
      </MemoryRouter>
    );
  };
}

describe("useChatPageSession minimal mode scope resolution", () => {
  beforeEach(() => {
    mocks.layoutMode = "project";
    mocks.activeAgentId = "coder";
    mocks.shell.workspacesLoading = false;
    mocks.shell.activeWorkspace = null;
  });

  it("waits while workspaces are still loading on bare /projects instead of falling back to an expert", () => {
    mocks.shell.workspacesLoading = true;
    const { result } = renderHook(() => useChatPageSession(), {
      wrapper: createWrapper("/projects"),
    });
    expect(result.current.resolvedAgentId).toBeNull();
    expect(result.current.activeAgent).toBeNull();
    expect(result.current.agentChatReady).toBe(true);
    expect(result.current.noAgents).toBe(false);
  });

  it("resolves bare /projects to the active workspace when available", () => {
    mocks.shell.activeWorkspace = makeWorkspace("ws_alpha");
    const { result } = renderHook(() => useChatPageSession(), {
      wrapper: createWrapper("/projects"),
    });
    expect(result.current.resolvedAgentId).toBe("ws_alpha");
    expect(result.current.effectiveWorkspaceId).toBe("ws_alpha");
    expect(result.current.isProjectRuntime).toBe(true);
    expect(result.current.activeAgent).toBeNull();
  });

  it("resolves bare /projects to ws_ungrouped_<uid> when no workspace is active", () => {
    const { result } = renderHook(() => useChatPageSession(), {
      wrapper: createWrapper("/projects"),
    });
    expect(result.current.resolvedAgentId).toBe("ws_ungrouped_1");
    expect(result.current.effectiveWorkspaceId).toBeNull();
    expect(result.current.isProjectRuntime).toBe(true);
    expect(result.current.activeAgent).toBeNull();
  });

  it("keeps effectiveWorkspaceId null on /projects/ws_ungrouped_<uid>", () => {
    const { result } = renderHook(() => useChatPageSession(), {
      wrapper: createWrapper("/projects/ws_ungrouped_1"),
    });
    expect(result.current.resolvedAgentId).toBe("ws_ungrouped_1");
    expect(result.current.effectiveWorkspaceId).toBeNull();
    expect(result.current.isProjectRuntime).toBe(true);
  });

  it("waits for the owner of a flat search result before opening its message anchor", async () => {
    const owner = vi.spyOn(octopThreadsApi, "get").mockResolvedValue({
      thread_id: "found",
      agent_id: "coder",
      workspace_id: null,
      expert_id: "coder",
      title: "Found",
      pinned: false,
      archived: false,
      created_at: 1,
      last_active: 1,
    });
    mocks.openAnchorWindow.mockClear();
    const jump = {
      kind: "conversation",
      agentId: "coder",
      threadId: "found",
      anchorKey: "msg:42",
    } as const;
    setPendingSearchJump(jump);

    try {
      const { result } = renderHook(() => useChatPageSession(), {
        wrapper: createWrapper("/session/found"),
      });
      expect(result.current.resolvedAgentId).toBeNull();
      expect(peekPendingSearchJump()).toEqual(jump);
      expect(mocks.openAnchorWindow).not.toHaveBeenCalled();
      await waitFor(() => {
        expect(result.current.resolvedAgentId).toBe("coder");
        expect(mocks.openAnchorWindow).toHaveBeenCalledExactlyOnceWith(
          "found",
          "msg:42",
        );
      });
      expect(peekPendingSearchJump()).toBeNull();
    } finally {
      owner.mockRestore();
      takePendingSearchJump();
    }
  });

  it("preserves activeAgentId fallback in classic mode", () => {
    mocks.layoutMode = "classic";
    const { result } = renderHook(() => useChatPageSession(), {
      wrapper: createWrapper("/chat"),
    });
    expect(result.current.resolvedAgentId).toBe("coder");
    expect(result.current.activeAgent?.agent_id).toBe("coder");
  });
});
