import {
  lazy,
  Suspense,
  useEffect,
  useMemo,
  useState,
  type CSSProperties,
} from "react";
import { Badge, Button } from "@octop/ui";
import {
  AlertTriangle,
  GitBranch,
  PanelRightOpen,
  Settings,
} from "lucide-react";
import type { OctopAgent } from "@/context/AgentContext";
import type { ProjectShellContextValue } from "@/layouts/ProjectWorkspaceLayout/projectShellContext";
import {
  ProjectStageBotIdentity,
  ProjectStageHeader,
} from "@/layouts/ProjectWorkspaceLayout/ProjectStageHeader";
import { ProjectBottomTerminal } from "@/layouts/ProjectWorkspaceLayout/ProjectBottomTerminal";
import { ProjectBotInspectorPanel } from "@/layouts/ProjectWorkspaceLayout/ProjectBotInspectorPanel";
import { ProjectDockLauncher } from "@/layouts/ProjectWorkspaceLayout/ProjectDockLauncher";
import {
  ProjectWelcomeStage,
  type WelcomeRecentThreadEntry,
} from "@/layouts/ProjectWorkspaceLayout/ProjectWelcomeStage";
import { ProjectOverviewPanel } from "@/layouts/ProjectWorkspaceLayout/ProjectOverviewPanel";
import { canEditExpertFromChat } from "./components/canEditExpertFromChat";
import ChatDockPanels from "./components/ChatDockPanels";
import ChatDockSplit from "./components/ChatDockSplit";
import ChatTitleBar from "./components/ChatTitleBar";
import { ChatComposerDocks } from "./components/ChatComposerDocks";
import { ChatMainColumn } from "./components/ChatMainColumn";
import { ChatMobileHeader } from "./components/ChatMobileHeader";
import { ChatPageShell } from "./components/ChatPageShell";
import WelcomeScreen from "./components/WelcomeScreen";
import { ProjectChatPageComposer } from "./ProjectChatPageComposer";
import { saveSessionShared } from "./utils/shareSession";
import type { ChatPageViewProps } from "./ChatPageView";

const ChatEditExpertDrawer = lazy(
  () => import("./components/ChatEditExpertDrawer"),
);

export function ProjectChatPageView({
  outer,
  projectShell,
}: {
  outer: ChatPageViewProps;
  projectShell: ProjectShellContextValue;
}) {
  const [findHost, setFindHost] = useState<HTMLDivElement | null>(null);
  const [dockMaximized, setDockMaximized] = useState(false);
  const [editAgent, setEditAgent] = useState<OctopAgent | null>(null);
  const findSlot = (
    <div
      ref={setFindHost}
      className="chat-find-slot ms-auto min-w-0 empty:hidden"
      data-octop-no-drag=""
    />
  );

  const projectFramedDesktop = !outer.isMobile;
  const activeWs = projectShell.activeWorkspace ?? null;
  const isBotRoute = Boolean(
    !outer.isProjectRuntime && !activeWs && outer.activeAgent,
  );
  const dockMaximizedActive = Boolean(
    projectFramedDesktop && outer.rightDockSplit && dockMaximized,
  );

  useEffect(() => {
    if (!outer.rightDockSplit && dockMaximized) setDockMaximized(false);
  }, [dockMaximized, outer.rightDockSplit]);

  useEffect(() => {
    if (!dockMaximizedActive) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      const target = e.target;
      if (
        target instanceof HTMLElement &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (document.querySelector('[role="dialog"], [role="alertdialog"]')) {
        return;
      }
      setDockMaximized(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [dockMaximizedActive]);

  const handleFramedDockClose = () => {
    setDockMaximized(false);
    outer.handleDockClose();
  };

  const handleToggleDockMaximize = projectFramedDesktop
    ? () => setDockMaximized((prev) => !prev)
    : undefined;

  const useCenteredWelcome =
    outer.showWelcome &&
    outer.agentChatReady &&
    !outer.noAgents &&
    !(outer.modelsReady && outer.availableModels.length === 0);

  const hasActiveThreadHeader = Boolean(
    outer.activeSession && outer.activeSessionTitle,
  );
  const activeWsMissing = activeWs?.path_status === "missing_dir";
  const terminalWorkspaceId =
    outer.effectiveWorkspaceId ?? activeWs?.workspace_id ?? null;

  const welcomeRecentThreads = useMemo<WelcomeRecentThreadEntry[]>(() => {
    if (!useCenteredWelcome) return [];
    const seen = new Set<string>();
    const out: WelcomeRecentThreadEntry[] = [];
    const push = (
      thread: WelcomeRecentThreadEntry["thread"],
      workspaceTitle: string,
    ) => {
      if (seen.has(thread.thread_id)) return;
      seen.add(thread.thread_id);
      out.push({ thread, workspaceTitle });
    };
    if (activeWs) {
      for (const th of activeWs.threads) push(th, activeWs.title);
    }
    if (out.length === 0) {
      for (const ws of projectShell.workspaces) {
        for (const th of ws.threads) push(th, ws.title);
      }
      for (const [agentId, threads] of Object.entries(
        projectShell.agentThreads,
      )) {
        const botName =
          outer.agents?.find((a) => a.agent_id === agentId)?.name || agentId;
        for (const th of threads) push(th, botName);
      }
      const ungroupedLabel = outer.t(
        "project.sidebar.ungroupedTitle",
        "无项目",
      );
      for (const th of projectShell.ungroupedThreads) {
        push(th, ungroupedLabel);
      }
    }
    return out
      .sort((a, b) => (b.thread.last_active ?? 0) - (a.thread.last_active ?? 0))
      .slice(0, 4);
  }, [activeWs, outer, projectShell, useCenteredWelcome]);

  const openBotSettings =
    !outer.sharedExpertViewer &&
    isBotRoute &&
    outer.activeAgent &&
    canEditExpertFromChat(outer.activeAgent)
      ? () => {
          if (outer.activeAgent) setEditAgent(outer.activeAgent);
        }
      : undefined;

  const openBotProfile =
    !outer.sharedExpertViewer && isBotRoute && outer.activeAgent
      ? () => {
          if (!outer.dockOpen) {
            projectShell.onSetOverviewOpen(false);
            outer.toggleSidePanel();
          } else if (outer.openTabs.length === 0) {
            handleFramedDockClose();
          }
        }
      : undefined;
  const botProfileLabel = outer.t(
    outer.isTeamChat ? "chat.agentProfile.openTeam" : "chat.agentProfile.open",
  );

  const projectHeaderLeft =
    hasActiveThreadHeader && outer.activeSession && outer.activeSessionTitle ? (
      <div className="flex min-w-0 flex-1 items-center gap-1.5">
        {activeWs && (
          <span className="hidden min-w-0 shrink-0 items-center gap-1 sm:inline-flex">
            <button
              type="button"
              title={activeWs.path}
              disabled={activeWsMissing}
              onClick={() =>
                projectShell.onOpenWorkspaceFiles(activeWs.workspace_id)
              }
              className="inline-flex max-w-45 cursor-pointer items-center gap-1 rounded-md border-0 bg-transparent px-1 py-0.5 text-[13px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:cursor-default disabled:hover:bg-transparent"
            >
              {activeWsMissing ? (
                <AlertTriangle className="size-3 shrink-0 text-amber-500" />
              ) : null}
              <span className="truncate">{activeWs.title}</span>
              {activeWs.is_git_repo && !activeWsMissing && (
                <GitBranch className="size-3 shrink-0 opacity-70" />
              )}
            </button>
            <span
              aria-hidden
              className="me-0.5 text-[13px] leading-none text-muted-foreground/45"
            >
              /
            </span>
          </span>
        )}
        {!activeWs && isBotRoute && outer.activeAgent && (
          <ProjectStageBotIdentity
            name={outer.activeAgent.name}
            iconUrl={outer.activeAgent.icon_url}
            iconName={outer.activeAgent.icon_name}
            asBreadcrumb
            onClick={openBotProfile}
            clickLabel={botProfileLabel}
          />
        )}
        <ChatTitleBar
          inline
          session={outer.activeSession}
          title={outer.activeSessionTitle}
          onRename={outer.renameSession}
          onPin={outer.pinSession}
          onFork={outer.handleForkSession}
          onDelete={outer.handleDeleteSession}
          onShare={
            !outer.shareLinks ||
            !outer.activeSession ||
            outer.activeSession.owned === false
              ? undefined
              : () =>
                  outer.activeSession &&
                  outer.openShare(
                    outer.activeSession.threadId,
                    outer.resolvedAgentId,
                  )
          }
          onContribute={
            outer.activeAgent?.is_shared &&
            outer.activeSession &&
            outer.activeSession.owned !== false
              ? (contributed) => {
                  if (!outer.resolvedAgentId || !outer.activeSession) return;
                  void saveSessionShared(
                    outer.resolvedAgentId,
                    outer.activeSession.id,
                    contributed,
                    () => undefined,
                    outer.t("chat.shareFailed"),
                  );
                }
              : undefined
          }
          forkDisabled={outer.sessionForkDisabled}
          forkDisabledHint={outer.sessionForkDisabledHint}
          isTeam={outer.isTeamChat}
          agent={outer.activeAgent}
        />
      </div>
    ) : isBotRoute && outer.activeAgent ? (
      <ProjectStageBotIdentity
        name={outer.activeAgent.name}
        iconUrl={outer.activeAgent.icon_url}
        iconName={outer.activeAgent.icon_name}
        onClick={openBotProfile}
        clickLabel={botProfileLabel}
      />
    ) : activeWsMissing && activeWs ? (
      <Badge
        variant="outline"
        className="h-5 gap-1 border-amber-500/40 px-1.5 text-[11px] text-amber-600 dark:text-amber-400"
      >
        <AlertTriangle className="size-3" />
        {outer.t("project.sidebar.missingDir", "目录不存在")}
      </Badge>
    ) : null;

  const projectHeaderRight = (
    <div className="flex items-center gap-0.5">
      {findSlot}
      {openBotSettings && !outer.dockOpen && (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={openBotSettings}
          aria-label={outer.t("project.bot.settings", "设置")}
          title={outer.t("project.bot.settings", "设置")}
          className="size-7 rounded-md text-muted-foreground hover:text-foreground"
        >
          <Settings className="size-4" />
        </Button>
      )}
      {!outer.sharedExpertViewer && !outer.dockOpen && (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          disabled={!outer.agentChatReady && !outer.effectiveWorkspaceId}
          onClick={() => {
            projectShell.onSetOverviewOpen(false);
            outer.toggleSidePanel();
          }}
          aria-label={outer.t("chat.openSidePanel", "展开侧栏")}
          title={outer.t("chat.openSidePanel", "展开侧栏")}
          aria-expanded={false}
          className="size-7 rounded-md text-muted-foreground hover:text-foreground"
        >
          <PanelRightOpen className="size-4" />
        </Button>
      )}
    </div>
  );

  return (
    <ChatPageShell
      outer={outer}
      style={
        projectFramedDesktop
          ? ({
              "--chat-column-max": `${projectShell.chatColumnMaxWidth}px`,
            } as CSSProperties)
          : undefined
      }
    >
      <ChatDockSplit
        active={outer.dockSplitActive}
        orientation={outer.dockSplitOrientation}
        dockSize={outer.dockSplitSize}
        dockMounted={
          outer.openTabs.length > 0 ||
          outer.dockOpen ||
          outer.dockSplitMotion.isClosing
        }
        motion={outer.dockSplitMotion}
        overflowVisible={
          outer.rightDockSplit || outer.dockPopup || projectFramedDesktop
        }
        projectFramed={projectFramedDesktop}
        maximized={dockMaximizedActive}
        isMobile={outer.isMobile}
        onCommitSize={outer.commitPanelSize}
        dock={
          <ChatDockPanels
            isMobile={outer.isMobile}
            dockOpen={outer.dockOpen}
            closing={outer.dockSplitMotion.isClosing}
            dockMode={outer.dockMode}
            agentId={outer.resolvedAgentId ?? ""}
            projectWorkspaceId={outer.effectiveWorkspaceId ?? null}
            filePaths={outer.sharedExpertViewer ? [] : outer.panelFilePaths}
            agentNameById={outer.dockAgentNameById}
            openTabs={outer.openTabs}
            activeTabId={outer.activeTabId}
            onSelectTab={outer.setDockActiveTab}
            onCloseTab={outer.closeDockTab}
            onOpenFile={outer.openFileAt}
            onOpenGitHistory={outer.openGitHistoryTab}
            browserEnvironment={outer.browserEnvironment}
            bridgeConnectionId={outer.bridgeConnectionId}
            threadId={outer.activeThreadId}
            isStreamingTurn={outer.isStreaming}
            onModeChange={outer.handleDockModeChange}
            onClose={handleFramedDockClose}
            addTab={outer.dockAddTab}
            allowEmptyOpen
            projectFramed={projectFramedDesktop}
            maximized={dockMaximizedActive}
            onToggleMaximize={handleToggleDockMaximize}
            onMoveTerminalToBottom={
              projectFramedDesktop && outer.canTerminal
                ? () => {
                    setDockMaximized(false);
                    outer.closeDockTab("terminal");
                    if (!projectShell.bottomTerminalOpen) {
                      projectShell.onToggleBottomTerminal();
                    }
                  }
                : undefined
            }
            emptyContent={
              isBotRoute && outer.activeAgent ? (
                <ProjectBotInspectorPanel
                  agent={outer.activeAgent}
                  threads={
                    projectShell.agentThreads[outer.activeAgent.agent_id] ?? []
                  }
                  isStreaming={outer.isStreaming}
                  isMobile={outer.isMobile}
                  onClose={handleFramedDockClose}
                  onOpenSettings={openBotSettings}
                  onOpenFile={(path) =>
                    outer.openFileAt(path, outer.activeAgent?.agent_id)
                  }
                  onOpenWorkspace={outer.dockAddTab.onOpenWorkspace}
                  onNavigate={(path) => outer.navigate(path)}
                />
              ) : (
                <ProjectDockLauncher
                  addTab={outer.dockAddTab}
                  workspaceId={activeWs?.workspace_id ?? null}
                  workspaceTitle={activeWs?.title ?? null}
                  isMobile={outer.isMobile}
                  maximized={dockMaximizedActive}
                  onToggleMaximize={handleToggleDockMaximize}
                  projectFramed={projectFramedDesktop}
                  onClose={handleFramedDockClose}
                />
              )
            }
          />
        }
      >
        <div className="flex h-full min-h-0 w-full flex-col">
          {projectFramedDesktop && (
            <ProjectStageHeader
              sidebarCollapsed={projectShell.sidebarCollapsed}
              isMobile={outer.isMobile}
              reserveTrafficLightBand={projectShell.reserveTrafficLightBand}
              rightEdgeTouchesWindow={!outer.rightDockSplit}
              showDivider={false}
              onExpandSidebar={projectShell.onExpandSidebar}
              onOpenMobileSidebar={projectShell.onOpenMobileSidebar}
              onGoBack={projectShell.onGoBack}
              onGoForward={projectShell.onGoForward}
              onNewChat={projectShell.onNewChat}
              leftContent={projectHeaderLeft}
              rightContent={projectHeaderRight}
            />
          )}
          <div className="flex min-h-0 flex-1 gap-2">
            <div className="flex min-w-0 min-h-0 flex-1 flex-col">
              <ChatMainColumn
                outer={outer}
                findHost={findHost}
                projectStyle
                className={
                  projectFramedDesktop
                    ? "rounded-xl border border-border/45 dark:border-white/6"
                    : undefined
                }
                header={
                  outer.isMobile ? (
                    <ChatMobileHeader outer={outer} findSlot={findSlot} />
                  ) : null
                }
                welcome={
                  useCenteredWelcome ? (
                    <ProjectWelcomeStage
                      workspaceTitle={activeWs?.title ?? null}
                      workspacePath={activeWs?.path ?? null}
                      workspaceIsGit={Boolean(activeWs?.is_git_repo)}
                      workspaceMissing={activeWsMissing}
                      onOpenWorkspaceFiles={
                        activeWs
                          ? () =>
                              projectShell.onOpenWorkspaceFiles(
                                activeWs.workspace_id,
                              )
                          : undefined
                      }
                      agentName={
                        outer.isTeamChat
                          ? (outer.activeAgent?.name ?? null)
                          : null
                      }
                      welcomeSuffix={
                        outer.isTeamChat ? outer.welcomeSuffix : null
                      }
                      isTeam={outer.isTeamChat}
                      recentThreads={welcomeRecentThreads}
                      onSelectThread={projectShell.onSelectThread}
                      quickCards={outer.expertQuickCards}
                      onPromptClick={outer.handlePromptClick}
                      composer={<ProjectChatPageComposer outer={outer} />}
                    />
                  ) : (
                    <WelcomeScreen
                      agentName={outer.activeAgent?.name ?? null}
                      welcomeSuffix={outer.welcomeSuffix}
                      quickCards={outer.expertQuickCards}
                      onPromptClick={outer.handlePromptClick}
                      hideMascot={
                        outer.isStreaming || outer.liveSpeakers.length > 0
                      }
                      isTeam={outer.isTeamChat}
                    />
                  )
                }
                composerArea={
                  !useCenteredWelcome ? (
                    <>
                      <ChatComposerDocks outer={outer} />
                      <ProjectChatPageComposer outer={outer} />
                    </>
                  ) : null
                }
              />
            </div>
            {projectFramedDesktop &&
              projectShell.overviewOpen &&
              !outer.rightDockSplit && (
                <ProjectOverviewPanel
                  activeWorkspace={activeWs}
                  ungroupedThreads={projectShell.ungroupedThreads}
                  activeThreadId={outer.activeThreadId ?? null}
                  contextUsedTokens={outer.contextUsedTokens ?? null}
                  contextMaxTokens={outer.contextMaxTokens ?? 128_000}
                  canTerminal={outer.canTerminal}
                  onClose={() => projectShell.onSetOverviewOpen(false)}
                  onOpenFiles={projectShell.onOpenWorkspaceFiles}
                  onOpenGit={projectShell.onOpenWorkspaceGit}
                  onOpenGitHistory={projectShell.onOpenWorkspaceGitHistory}
                  onToggleTerminal={projectShell.onToggleBottomTerminal}
                  onSelectThread={projectShell.onSelectThread}
                />
              )}
          </div>
          {outer.canTerminal &&
            !outer.isMobile &&
            (!activeWs || activeWs.capabilities?.can_terminal !== false) && (
              <ProjectBottomTerminal
                open={projectShell.bottomTerminalOpen}
                height={projectShell.bottomTerminalHeight}
                workspaceId={terminalWorkspaceId}
                workspaceTitle={activeWs?.title ?? null}
                onHeightChange={projectShell.onBottomTerminalHeightChange}
                onMoveToRight={() => {
                  projectShell.onCloseBottomTerminal();
                  outer.dockAddTab.onOpenTerminal?.();
                }}
                onClose={projectShell.onCloseBottomTerminal}
              />
            )}
          {editAgent ? (
            <Suspense fallback={null}>
              <ChatEditExpertDrawer
                agent={editAgent}
                onClose={() => setEditAgent(null)}
              />
            </Suspense>
          ) : null}
        </div>
      </ChatDockSplit>
    </ChatPageShell>
  );
}
