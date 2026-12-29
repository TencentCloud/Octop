import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { createPortal } from "react-dom";
import { Alert, Badge, Button, cn } from "@octop/ui";
import {
  AlertTriangle,
  FolderOpen,
  GitBranch,
  PanelRightOpen,
  Settings,
} from "lucide-react";
import * as chatStore from "./hooks/chatStore";
import MessageList from "./components/MessageList";
import WelcomeScreen from "./components/WelcomeScreen";
import AgentNotReadyScreen from "@/components/AgentNotReadyScreen";
import ModelConfigEmpty from "@/components/ModelConfigEmpty";
import AgentProfileDrawer from "@/components/AgentProfileDrawer";
import ChatDockPanels from "./components/ChatDockPanels";
import ChatDockSplit from "./components/ChatDockSplit";
import { ChatFilePreviewProvider } from "./ChatFilePreviewContext";
import { ChatAgentProfileProvider } from "./ChatAgentProfileContext";
import { ChatToolDockProvider } from "./ChatToolDockContext";
import ChatTitleBar from "./components/ChatTitleBar";
import ShareConversationDialog from "./components/ShareConversationDialog";
import { saveSessionShared } from "./utils/shareSession";
import ChatComposerChrome from "./components/ChatComposerChrome";
import TurnOutcomeNotice, {
  shouldShowTurnOutcome,
} from "./components/TurnOutcomeNotice";
import MemoryMaintenanceBanner from "./components/MemoryMaintenanceBanner";
import HistoryMigrationBanner from "./components/HistoryMigrationBanner";
import { ChatMobileHeader } from "./components/ChatMobileHeader";
import { ChatFloatingRail } from "./components/ChatFloatingRail";
import { ChatComposerDocks } from "./components/ChatComposerDocks";
import { ChatPageComposer } from "./ChatPageComposer";
import { useProjectShell } from "@/layouts/ProjectWorkspaceLayout/projectShellContext";
import { ProjectStageHeader } from "@/layouts/ProjectWorkspaceLayout/ProjectStageHeader";
import { ProjectBottomTerminal } from "@/layouts/ProjectWorkspaceLayout/ProjectBottomTerminal";
import { ProjectBotInspectorPanel } from "@/layouts/ProjectWorkspaceLayout/ProjectBotInspectorPanel";
import { ProjectDockLauncher } from "@/layouts/ProjectWorkspaceLayout/ProjectDockLauncher";
import {
  ProjectWelcomeStage,
  type WelcomeRecentThreadEntry,
} from "@/layouts/ProjectWorkspaceLayout/ProjectWelcomeStage";
import { ProjectOverviewPanel } from "@/layouts/ProjectWorkspaceLayout/ProjectOverviewPanel";
import { ProjectColumnWidthResizer } from "@/layouts/ProjectWorkspaceLayout/ProjectColumnWidthResizer";
import type { ChatPageSession } from "./useChatPageSession";
import type { ChatPageComposer as ChatPageComposerState } from "./useChatPageComposer";
import type { ChatPageActions } from "./useChatPageActions";

export type ChatPageViewProps = ChatPageSession &
  ChatPageComposerState &
  ChatPageActions & {
    DOCK_BAR_CLASS: string;
    DOCK_BAR_INNER_CLASS: string;
    FLOAT_BTN_BASE_CLASS: string;
    FLOAT_WRAP_CLASS: string;
    FLOAT_WRAP_NARROW_HIDE_CLASS: string;
    MOBILE_MENU_BTN_CLASS: string;
  };

export function ChatPageView(outer: ChatPageViewProps) {
  const [findHost, setFindHost] = useState<HTMLDivElement | null>(null);
  const [dockMaximized, setDockMaximized] = useState(false);
  const findSlot = (
    <div
      ref={setFindHost}
      className="chat-find-slot ms-auto min-w-0 empty:hidden"
      data-octop-no-drag=""
    />
  );
  const titleActions = (
    <>
      {findSlot}
      {outer.sidePanelToggle}
    </>
  );
  const projectShell = useProjectShell();
  const chatPageRef = useRef<HTMLDivElement | null>(null);
  const isFramedProject = Boolean(outer.isProjectLayout && projectShell);
  const projectFramedDesktop = isFramedProject && !outer.isMobile;
  const isBotRoute = Boolean(
    isFramedProject && !outer.isProjectRuntime && outer.activeAgent,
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
    isFramedProject &&
    outer.showWelcome &&
    outer.agentChatReady &&
    !outer.noAgents &&
    !(outer.modelsReady && outer.availableModels.length === 0);

  const hasActiveThreadHeader = Boolean(
    outer.activeSession && outer.activeSessionTitle,
  );
  const activeWs = projectShell?.activeWorkspace ?? null;
  const activeWsMissing = activeWs?.path_status === "missing_dir";
  const terminalWorkspaceId =
    outer.effectiveWorkspaceId ?? activeWs?.workspace_id ?? null;

  const welcomeRecentThreads = useMemo<WelcomeRecentThreadEntry[]>(() => {
    if (!projectShell || !useCenteredWelcome) return [];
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

  const projectHeaderLeft =
    hasActiveThreadHeader && outer.activeSession && outer.activeSessionTitle ? (
      <div className="flex min-w-0 flex-1 items-center gap-1">
        {activeWs && (
          // Breadcrumb「项目 / 对话」(Antigravity style); the project crumb
          // opens the file dock so the folder is one click away.
          <span className="hidden min-w-0 shrink-0 items-center gap-1 sm:inline-flex">
            <button
              type="button"
              title={activeWs.path}
              disabled={activeWsMissing || !projectShell}
              onClick={() =>
                projectShell?.onOpenWorkspaceFiles(activeWs.workspace_id)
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
            <span aria-hidden className="text-[13px] text-muted-foreground/50">
              /
            </span>
          </span>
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
    ) : activeWsMissing && activeWs ? (
      <Badge
        variant="outline"
        className="h-5 gap-1 border-amber-500/40 px-1.5 text-[11px] text-amber-600 dark:text-amber-400"
      >
        <AlertTriangle className="size-3" />
        {outer.t("project.sidebar.missingDir", "目录不存在")}
      </Badge>
    ) : null;

  const projectHeaderRight =
    isFramedProject && projectShell ? (
      <div className="flex items-center gap-0.5">
        {findSlot}
        {!outer.sharedExpertViewer &&
          isBotRoute &&
          !outer.dockOpen &&
          outer.activeAgent && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={() => {
                outer.setProfileAgentId(null);
                outer.setAgentProfileOpen(true);
              }}
              aria-label={outer.t("project.bot.settings", "设置")}
              title={outer.t("project.bot.settings", "设置")}
              className="size-7 rounded-md text-muted-foreground hover:text-foreground"
            >
              <Settings className="size-4" />
            </Button>
          )}
        {!outer.sharedExpertViewer && activeWs && !activeWsMissing && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={() =>
              projectShell.onOpenWorkspaceFiles(activeWs.workspace_id)
            }
            aria-label={outer.t("chat.dock.files", "文件")}
            title={outer.t("chat.dock.files", "文件")}
            className="size-7 rounded-md text-muted-foreground hover:text-foreground"
          >
            <FolderOpen className="size-4" />
          </Button>
        )}
        {!outer.sharedExpertViewer &&
          activeWs &&
          !activeWsMissing &&
          activeWs.is_git_repo &&
          activeWs.capabilities?.can_git !== false && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={() =>
                projectShell.onOpenWorkspaceGit(activeWs.workspace_id)
              }
              aria-label="Git"
              title="Git"
              className="size-7 rounded-md text-muted-foreground hover:text-foreground"
            >
              <GitBranch className="size-4" />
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
    ) : null;

  const messageOrStateBody = (
    <>
      {!outer.agentChatReady || outer.noAgents ? (
        <AgentNotReadyScreen
          agent={outer.activeAgent}
          noAgents={outer.noAgents}
          loading={outer.agentsLoading}
          canConfigureModels={outer.canConfigureModels}
        />
      ) : outer.showWelcome &&
        outer.modelsReady &&
        outer.availableModels.length === 0 ? (
        <ModelConfigEmpty canConfigure={outer.canConfigureModels} />
      ) : useCenteredWelcome ? (
        <ProjectWelcomeStage
          workspaceTitle={activeWs?.title ?? null}
          workspacePath={activeWs?.path ?? null}
          workspaceIsGit={Boolean(activeWs?.is_git_repo)}
          workspaceMissing={activeWsMissing}
          onOpenWorkspaceFiles={
            activeWs && projectShell
              ? () => projectShell.onOpenWorkspaceFiles(activeWs.workspace_id)
              : undefined
          }
          agentName={
            outer.isTeamChat ? (outer.activeAgent?.name ?? null) : null
          }
          welcomeSuffix={outer.isTeamChat ? outer.welcomeSuffix : null}
          isTeam={outer.isTeamChat}
          recentThreads={welcomeRecentThreads}
          onSelectThread={projectShell?.onSelectThread}
          quickCards={outer.expertQuickCards}
          onPromptClick={outer.handlePromptClick}
          composer={<ChatPageComposer outer={outer} />}
        />
      ) : outer.showWelcome ? (
        <WelcomeScreen
          agentName={outer.activeAgent?.name ?? null}
          welcomeSuffix={outer.welcomeSuffix}
          quickCards={outer.expertQuickCards}
          onPromptClick={outer.handlePromptClick}
          hideMascot={outer.isStreaming || outer.liveSpeakers.length > 0}
          isTeam={outer.isTeamChat}
        />
      ) : (
        <ChatAgentProfileProvider
          canOpen={Boolean(outer.resolvedAgentId) && !outer.sharedExpertViewer}
          onOpen={(agentId) => {
            outer.setProfileAgentId(
              agentId && agentId !== outer.resolvedAgentId ? agentId : null,
            );
            outer.setAgentProfileOpen(true);
          }}
          isTeam={outer.isTeamChat}
        >
          <MessageList
            messages={outer.messages}
            agentId={outer.resolvedAgentId}
            composerLookups={outer.composerLookups}
            projectStyle={isFramedProject}
            loading={outer.awaitingThreadHistory}
            historyHasMore={outer.historyHasMore}
            historyLoadingMore={outer.historyLoadingMore}
            historyRefreshing={outer.historyRefreshing}
            onLoadMoreHistory={outer.loadMoreHistory}
            onLoadNewerHistory={outer.loadNewerHistory}
            historyHasNewer={outer.historyHasNewer}
            onRefreshHistory={outer.refreshHistory}
            pauseAutoScroll={outer.anchorWindowActive}
            targetAnchorKey={outer.targetAnchorKey}
            findHost={findHost}
            historyError={outer.historyError}
            anchorStale={outer.anchorStale}
            anchorNotice={outer.anchorNotice}
            onBackToLatest={
              outer.anchorWindowActive
                ? () => void outer.exitAnchorWindow()
                : undefined
            }
            isStreaming={outer.anchorWindowActive ? false : outer.isStreaming}
            liveSpeakers={outer.anchorWindowActive ? [] : outer.liveSpeakers}
            thinkingStartedAt={outer.thinkingStartedAt}
            sessionKey={outer.activeThreadId ?? undefined}
            {...outer.messageActions}
            onTurnRailVisibilityChange={outer.setTurnRailVisible}
            onOpenBrowser={
              outer.hasBrowserTool ? outer.openBrowserTab : undefined
            }
            onEditFile={
              outer.sharedExpertViewer ? undefined : outer.openFileList
            }
            turnStatusNotice={
              !outer.anchorWindowActive &&
              !outer.isTeamChat &&
              outer.lastTurn &&
              shouldShowTurnOutcome(outer.lastTurn) ? (
                <TurnOutcomeNotice
                  lastTurn={outer.lastTurn}
                  canResume={Boolean(
                    outer.composerSession?.owned !== false &&
                    outer.activeThreadId &&
                    outer.resolvedAgentId &&
                    !outer.hasPendingHitlPause,
                  )}
                  isStreaming={outer.isStreaming}
                  onResume={(resumeTurnId) => {
                    if (!outer.activeThreadId || !outer.resolvedAgentId) {
                      return;
                    }
                    outer.resetAnchorWindow?.();
                    void chatStore.sendTurn(
                      outer.activeThreadId,
                      { resumeTurnId },
                      outer.resolvedAgentId,
                      "",
                      undefined,
                      () => void outer.refreshHistory(),
                      null,
                      outer.activeThreadId,
                    );
                  }}
                />
              ) : undefined
            }
          />
        </ChatAgentProfileProvider>
      )}
    </>
  );

  const mainCardBody = (
    <div
      className={cn(
        "chat-main relative z-1 flex h-full w-full min-w-0 flex-1 flex-col overflow-hidden bg-background p-0 max-md:p-0",
        projectFramedDesktop &&
          "rounded-xl border border-border/45 dark:border-white/6",
      )}
      data-turn-rail={outer.turnRailVisible ? "true" : undefined}
    >
      {outer.isMobile && <ChatMobileHeader outer={outer} findSlot={findSlot} />}

      {!outer.isMobile &&
        (isFramedProject && projectShell ? (
          <ProjectStageHeader
            sidebarCollapsed={projectShell.sidebarCollapsed}
            isMobile={outer.isMobile}
            reserveTrafficLightBand={projectShell.reserveTrafficLightBand}
            rightEdgeTouchesWindow={!outer.rightDockSplit}
            showDivider={hasActiveThreadHeader}
            onExpandSidebar={projectShell.onExpandSidebar}
            onOpenMobileSidebar={projectShell.onOpenMobileSidebar}
            onGoBack={projectShell.onGoBack}
            onGoForward={projectShell.onGoForward}
            onNewChat={projectShell.onNewChat}
            leftContent={projectHeaderLeft}
            rightContent={projectHeaderRight}
          />
        ) : outer.activeSession && outer.activeSessionTitle ? (
          <ChatTitleBar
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
            sideSlot={titleActions}
          />
        ) : (
          <div className="box-border flex h-13 w-full shrink-0 items-center py-0 ps-(--chat-column-pad-x,24px) pe-3">
            {titleActions}
          </div>
        ))}

      {outer.memoryMaintVisible && outer.memoryMaint && (
        <MemoryMaintenanceBanner
          status={outer.memoryMaint}
          blocking={outer.memoryMaintBlocking}
          connectionLost={outer.memoryMaintConnectionLost}
        />
      )}

      {outer.historyMigration.visible && outer.historyMigration.status && (
        <HistoryMigrationBanner
          status={outer.historyMigration.status}
          starting={outer.historyMigration.starting}
          startFailed={outer.historyMigration.startFailed}
          onStart={() => void outer.historyMigration.start()}
        />
      )}

      {outer.historyError && (
        <div className="shrink-0 px-(--chat-column-pad-x,24px) pt-2 max-md:px-(--chat-column-pad-x-narrow,12px)">
          <Alert
            type="error"
            showIcon
            message={outer.t("chat.historyLoadFailed")}
            action={
              <Button
                size="small"
                loading={
                  outer.historyLoading ||
                  outer.historyRefreshing ||
                  outer.historyLoadingMore
                }
                onClick={() => void outer.retryHistory()}
              >
                {outer.t("chat.historyRetry")}
              </Button>
            }
          />
        </div>
      )}

      <div className="chat-content relative z-1 flex min-h-0 flex-1 flex-col bg-background">
        {messageOrStateBody}
      </div>

      {!isFramedProject &&
        !outer.isMobile &&
        !outer.dockOpen &&
        !outer.agentProfileOpen && <ChatFloatingRail outer={outer} />}

      {projectFramedDesktop && projectShell && !useCenteredWelcome && (
        <ProjectColumnWidthResizer
          chatPageRef={chatPageRef}
          width={projectShell.chatColumnMaxWidth}
          onWidthChange={projectShell.onChatColumnMaxWidthChange}
        />
      )}

      {!useCenteredWelcome && (
        <>
          <ChatComposerDocks outer={outer} />
          <ChatComposerChrome sessionUsageLabel={outer.sessionUsageLabel} />
          <ChatPageComposer outer={outer} />
        </>
      )}
    </div>
  );

  return (
    <ChatFilePreviewProvider
      openFilePreview={outer.openFileAt}
      openGitChange={(path) => outer.openGitTab(path)}
      openTurnDiff={outer.openTurnDiffTab}
      openKnowledgeCitation={outer.openKnowledgeCitation}
      threadId={outer.activeThreadId}
    >
      <ChatToolDockProvider
        dockOpen={outer.dockOpen}
        openTabs={outer.openTabs}
        activeTabId={outer.activeTabId}
        openToolUiPanel={outer.openToolUiTab}
        closeToolUiPanel={outer.closeToolUiPanel}
        focusToolUiPanel={outer.focusToolUiTab}
      >
        {outer.chatHistoryRail
          ? createPortal(outer.chatSidebarPanel, outer.chatHistoryRail)
          : null}
        <div
          ref={chatPageRef}
          style={
            projectFramedDesktop && projectShell
              ? ({
                  "--chat-column-max": `${projectShell.chatColumnMaxWidth}px`,
                } as CSSProperties)
              : undefined
          }
          className={cn(
            "chat-page relative flex h-full w-full bg-transparent [--chat-main-min:320px] [--chat-dock-gutter:8px] [--chat-column-max:960px] [--chat-column-pad-x:32px] [--chat-column-pad-x-narrow:12px] [--chat-msg-avatar-slot:48px] [--chat-msg-gutter:4px] [--chat-title-color:var(--foreground)] max-md:[--chat-column-pad-x:var(--chat-column-pad-x-narrow)] max-md:[--chat-msg-avatar-slot:36px] max-md:[--chat-msg-gutter:8px]",
            "overflow-visible",
          )}
          data-bottom-dock={
            outer.dockOpen && outer.dockMode === "bottom" ? "true" : undefined
          }
          data-right-dock={outer.rightDockSplit ? "true" : undefined}
        >
          <ChatDockSplit
            active={outer.dockSplitActive}
            orientation={outer.bottomDockSplit ? "vertical" : "horizontal"}
            dockSize={
              outer.bottomDockSplit
                ? outer.dockPanelSizes.bottomHeight
                : outer.dockPanelSizes.rightWidth
            }
            dockMounted={
              outer.openTabs.length > 0 || (isFramedProject && outer.dockOpen)
            }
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
                allowEmptyOpen={isFramedProject}
                projectFramed={projectFramedDesktop}
                maximized={dockMaximizedActive}
                onToggleMaximize={handleToggleDockMaximize}
                onMoveTerminalToBottom={
                  projectFramedDesktop && projectShell && outer.canTerminal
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
                        projectShell?.agentThreads[
                          outer.activeAgent.agent_id
                        ] ?? []
                      }
                      isStreaming={outer.isStreaming}
                      isMobile={outer.isMobile}
                      onClose={handleFramedDockClose}
                      onOpenSettings={() => {
                        outer.setProfileAgentId(null);
                        outer.setAgentProfileOpen(true);
                      }}
                      onSelectThread={projectShell?.onSelectThread}
                      onOpenFile={(path) =>
                        outer.openFileAt(path, outer.activeAgent?.agent_id)
                      }
                      onOpenWorkspace={outer.dockAddTab.onOpenWorkspace}
                      onOpenTrajectory={
                        outer.dockAddTab.trajectoryDisabled
                          ? undefined
                          : outer.dockAddTab.onOpenTrajectory
                      }
                      onNavigate={(path) => outer.navigate(path)}
                    />
                  ) : isFramedProject ? (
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
                  ) : null
                }
              />
            }
          >
            {isFramedProject && projectShell ? (
              <div className="flex h-full min-h-0 w-full flex-col">
                <div className="flex min-h-0 flex-1 gap-2">
                  <div className="flex min-w-0 min-h-0 flex-1 flex-col">
                    {mainCardBody}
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
                        onOpenGitHistory={
                          projectShell.onOpenWorkspaceGitHistory
                        }
                        onToggleTerminal={projectShell.onToggleBottomTerminal}
                        onSelectThread={projectShell.onSelectThread}
                      />
                    )}
                </div>
                {outer.canTerminal &&
                  !outer.isMobile &&
                  (!activeWs ||
                    activeWs.capabilities?.can_terminal !== false) && (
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
              </div>
            ) : (
              mainCardBody
            )}
          </ChatDockSplit>

          {!outer.sharedExpertViewer && (
            <AgentProfileDrawer
              open={outer.agentProfileOpen}
              agent={outer.profileAgent}
              isMobile={outer.isMobile}
              onClose={() => {
                outer.setAgentProfileOpen(false);
                outer.setProfileAgentId(null);
              }}
            />
          )}
          {outer.shareTarget ? (
            <ShareConversationDialog
              open
              agentId={outer.shareTarget.agentId}
              threadId={outer.shareTarget.threadId}
              onClose={() => outer.setShareTarget(null)}
            />
          ) : null}
        </div>
      </ChatToolDockProvider>
    </ChatFilePreviewProvider>
  );
}
