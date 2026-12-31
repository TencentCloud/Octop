import type { ReactNode } from "react";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  ProjectShellProvider,
  type ProjectShellContextValue,
} from "@/layouts/ProjectWorkspaceLayout/projectShellContext";
import { ChatPageView, type ChatPageViewProps } from "./ChatPageView";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, fallback?: string) => fallback ?? key,
  }),
}));

vi.mock("./components/ChatPageShell", () => ({
  ChatPageShell: ({ children }: { children: ReactNode }) => (
    <div data-testid="chat-page-shell">{children}</div>
  ),
}));

vi.mock("./components/ChatDockSplit", () => ({
  default: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

vi.mock("./components/ChatDockPanels", () => ({
  default: () => null,
}));

vi.mock("./components/ChatMainColumn", () => ({
  ChatMainColumn: ({
    composerArea,
    welcome,
  }: {
    composerArea?: ReactNode;
    welcome?: ReactNode;
  }) => (
    <div>
      {welcome}
      {composerArea}
    </div>
  ),
}));

vi.mock("./components/ChatComposerDocks", () => ({
  ChatComposerDocks: () => null,
}));

vi.mock("./components/ChatMobileHeader", () => ({
  ChatMobileHeader: () => null,
}));

vi.mock("./components/ChatTitleBar", () => ({
  default: () => null,
}));

vi.mock("./components/WelcomeScreen", () => ({
  default: () => <div data-testid="welcome-screen" />,
}));

vi.mock("./ChatPageComposer", () => ({
  ChatPageComposer: () => <div data-testid="classic-composer" />,
}));

vi.mock("./ProjectChatPageComposer", () => ({
  ProjectChatPageComposer: () => <div data-testid="project-composer" />,
}));

vi.mock("@/layouts/ProjectWorkspaceLayout/ProjectStageHeader", () => ({
  ProjectStageHeader: () => null,
  ProjectStageBotIdentity: () => null,
}));

vi.mock("@/layouts/ProjectWorkspaceLayout/ProjectBottomTerminal", () => ({
  ProjectBottomTerminal: () => null,
}));

vi.mock("@/layouts/ProjectWorkspaceLayout/ProjectBotInspectorPanel", () => ({
  ProjectBotInspectorPanel: () => null,
}));

vi.mock("@/layouts/ProjectWorkspaceLayout/ProjectDockLauncher", () => ({
  ProjectDockLauncher: () => null,
}));

vi.mock("@/layouts/ProjectWorkspaceLayout/ProjectWelcomeStage", () => ({
  ProjectWelcomeStage: ({ composer }: { composer: ReactNode }) => (
    <div>{composer}</div>
  ),
}));

vi.mock("@/layouts/ProjectWorkspaceLayout/ProjectOverviewPanel", () => ({
  ProjectOverviewPanel: () => null,
}));

function makeOuter(isProjectLayout: boolean): ChatPageViewProps {
  return {
    isProjectLayout,
    isMobile: false,
    isProjectRuntime: true,
    activeAgent: null,
    rightDockSplit: false,
    dockSplitActive: false,
    dockSplitOrientation: "horizontal",
    dockSplitSize: 320,
    dockSplitMotion: { isClosing: false },
    dockPopup: false,
    dockOpen: false,
    openTabs: [],
    activeTabId: null,
    dockMode: "right",
    showWelcome: false,
    agentChatReady: true,
    noAgents: false,
    modelsReady: true,
    availableModels: [],
    activeSession: null,
    activeSessionTitle: "",
    activeThreadId: "thr-1",
    resolvedAgentId: "agent-1",
    effectiveWorkspaceId: null,
    sharedExpertViewer: false,
    panelFilePaths: [],
    dockAgentNameById: {},
    browserEnvironment: null,
    bridgeConnectionId: null,
    isStreaming: false,
    liveSpeakers: [],
    isTeamChat: false,
    welcomeSuffix: null,
    expertQuickCards: [],
    sessionUsageLabel: "13389 输入 / 867 输出 / 14256 总计",
    canTerminal: false,
    chatHistoryRail: null,
    chatSidebarPanel: null,
    agentProfileOpen: false,
    sidePanelToggle: null,
    contextUsedTokens: 13_000,
    contextMaxTokens: 128_000,
    t: (key: string, fallback?: string) => fallback ?? key,
    handleDockClose: vi.fn(),
    handleDockModeChange: vi.fn(),
    commitPanelSize: vi.fn(),
    setDockActiveTab: vi.fn(),
    closeDockTab: vi.fn(),
    openFileAt: vi.fn(),
    openGitHistoryTab: vi.fn(),
    dockAddTab: {},
    handlePromptClick: vi.fn(),
    toggleSidePanel: vi.fn(),
    setProfileAgentId: vi.fn(),
    setAgentProfileOpen: vi.fn(),
    navigate: vi.fn(),
  } as unknown as ChatPageViewProps;
}

const mockProjectShell: ProjectShellContextValue = {
  sidebarCollapsed: false,
  isMobile: false,
  reserveTrafficLightBand: false,
  workspaces: [],
  agentThreads: {},
  ungroupedThreads: [],
  activeWorkspace: null,
  activeWorkspaceSuffix: "",
  overviewOpen: false,
  chatColumnMaxWidth: 960,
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
};

describe("ChatPageView split", () => {
  it("renders ChatComposerChrome in classic mode when sessionUsageLabel is set", () => {
    const { container } = render(<ChatPageView {...makeOuter(false)} />);

    expect(container.querySelector(".run-usage-dock")).not.toBeNull();
    expect(screen.getByTestId("classic-composer")).toBeInTheDocument();
    expect(screen.queryByTestId("project-composer")).toBeNull();
  });

  it("omits ChatComposerChrome in minimal/project mode even when sessionUsageLabel is set", () => {
    const { container } = render(
      <ProjectShellProvider value={mockProjectShell}>
        <ChatPageView {...makeOuter(true)} />
      </ProjectShellProvider>,
    );

    expect(container.querySelector(".run-usage-dock")).toBeNull();
    expect(screen.getByTestId("project-composer")).toBeInTheDocument();
    expect(screen.queryByTestId("classic-composer")).toBeNull();
  });
});
