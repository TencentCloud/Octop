import { createPortal } from "react-dom";
import {
  PanelLeftOpen,
  Globe,
  FilePen,
  Terminal,
  FolderOpen,
  Activity,
  Link2,
} from "lucide-react";
import { Alert, Button, Tooltip } from "@/ui";
import { cn } from "@octop/ui";
import PlanReadyCard from "./components/PlanReadyCard";
import ScheduledRunBanner from "./components/ScheduledRunBanner";
import * as chatStore from "./hooks/chatStore";
import MessageList from "./components/MessageList";
import WelcomeScreen from "./components/WelcomeScreen";
import AgentNotReadyScreen from "./components/AgentNotReadyScreen";
import ModelConfigEmpty from "./components/ModelConfigEmpty";
import AgentProfileDrawer from "../../components/AgentProfileDrawer";
import ChatDockPanels from "./components/ChatDockPanels";
import ChatDockSplit from "./components/ChatDockSplit";
import { ChatFilePreviewProvider } from "./ChatFilePreviewContext";
import { ChatAgentProfileProvider } from "./ChatAgentProfileContext";
import { ChatToolDockProvider } from "./ChatToolDockContext";
import ChatTitleBar from "./components/ChatTitleBar";
import ShareConversationDialog from "./components/ShareConversationDialog";
import { saveSessionShared } from "./utils/shareSession";
import SessionShareMark from "./components/SessionShareMark";
import TeamChatBadge from "./components/TeamChatBadge";
import RemoteExpertHint from "./components/RemoteExpertHint";
import ChatComposerChrome from "./components/ChatComposerChrome";
import AskQuestionCard from "./components/AskQuestionCard";
import { TodoListView } from "../../components/TodoProgressPanel";
import MemoryMaintenanceBanner from "./components/MemoryMaintenanceBanner";
import HistoryMigrationBanner from "./components/HistoryMigrationBanner";
import PwaInstallPrompt from "../../components/PwaInstallPrompt";
import { OPEN_NAV_RECORDS_EVENT } from "../../layouts/chatHistoryRail";
import { ChatPageComposer } from "./ChatPageComposer";

export function ChatPageView(outer: Record<string, any>) {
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
            dockMounted={outer.openTabs.length > 0}
            overflowVisible={outer.rightDockSplit || outer.dockPopup}
            isMobile={outer.isMobile}
            onCommitSize={outer.commitPanelSize}
            dock={
              <ChatDockPanels
                isMobile={outer.isMobile}
                dockOpen={outer.dockOpen}
                dockMode={outer.dockMode}
                agentId={outer.resolvedAgentId ?? ""}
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
                onClose={outer.handleDockClose}
                addTab={outer.dockAddTab}
              />
            }
          >
            {/* Main chat area */}
            <div
              className="chat-main relative z-1 flex h-full w-full min-w-0 flex-1 flex-col overflow-hidden bg-background p-0 max-md:p-0"
              data-turn-rail={outer.turnRailVisible ? "true" : undefined}
            >
              {/* Mobile toolbar — session list + optional title + agent profile */}
              {outer.isMobile && (
                <div className="flex shrink-0 items-center justify-between px-2 py-1">
                  <button
                    className={outer.MOBILE_MENU_BTN_CLASS}
                    onClick={() => {
                      if (outer.isMinimalLayout) {
                        window.dispatchEvent(new Event(OPEN_NAV_RECORDS_EVENT));
                        return;
                      }
                      outer.setSidebarOpen(!outer.sidebarOpen);
                    }}
                    title={outer.t("nav.chatHistory") || "会话列表"}
                  >
                    <PanelLeftOpen size={18} strokeWidth={1.8} />
                  </button>
                  {outer.activeSessionTitle && (
                    <div
                      className="flex min-w-0 flex-1 items-center justify-center gap-1.5 overflow-hidden px-1 py-0 text-center text-sm font-semibold text-foreground"
                      title={outer.activeSessionTitle}
                    >
                      <span className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap">
                        {outer.activeSessionTitle}
                      </span>
                      <SessionShareMark
                        contributed={outer.activeSession?.contributed}
                        owned={outer.activeSession?.owned}
                      />
                      <TeamChatBadge show={outer.isTeamChat} />
                      <RemoteExpertHint agent={outer.activeAgent} />
                    </div>
                  )}
                  {outer.shareLinks &&
                  outer.activeSession &&
                  outer.activeSession.owned !== false &&
                  outer.resolvedAgentId ? (
                    <button
                      type="button"
                      className={outer.MOBILE_MENU_BTN_CLASS}
                      onClick={() =>
                        outer.openShare(
                          outer.activeSession.threadId,
                          outer.resolvedAgentId,
                        )
                      }
                      title={outer.t("chat.publicShare.action", "分享链接")}
                      aria-label={outer.t(
                        "chat.publicShare.action",
                        "分享链接",
                      )}
                    >
                      <Link2 size={18} strokeWidth={1.8} />
                    </button>
                  ) : null}
                  {outer.resolvedAgentId && !outer.sharedExpertViewer && (
                    <div className="ml-auto flex shrink-0 items-center gap-1">
                      <button
                        className={outer.MOBILE_MENU_BTN_CLASS}
                        onClick={() => outer.setAgentProfileOpen(true)}
                        title={outer.profileOpenLabel}
                        aria-label={outer.profileOpenLabel}
                      >
                        <outer.ProfileIcon size={18} strokeWidth={1.8} />
                      </button>
                      <button
                        className={outer.MOBILE_MENU_BTN_CLASS}
                        onClick={outer.toggleWorkspacePanel}
                        disabled={!outer.agentChatReady}
                        title={
                          outer.agentChatReady
                            ? outer.t("chat.openWorkspace", "工作区")
                            : outer.t("workspace.requiresRunning")
                        }
                        aria-label={outer.t("chat.openWorkspace", "工作区")}
                      >
                        <FolderOpen size={18} strokeWidth={1.8} />
                      </button>
                      <button
                        className={outer.MOBILE_MENU_BTN_CLASS}
                        onClick={() => void outer.handleToggleBrowserPanel()}
                        title={outer.t("chat.openBrowser")}
                        aria-label={outer.t("chat.openBrowser")}
                      >
                        <Globe size={18} strokeWidth={1.8} />
                      </button>
                      {!outer.sharedExpertViewer &&
                        outer.panelFilePaths.length > 0 && (
                          <button
                            className={outer.MOBILE_MENU_BTN_CLASS}
                            onClick={() => outer.openFileList()}
                            title={outer.t("chat.modifiedFiles", {
                              count: outer.panelFilePaths.length,
                              defaultValue: "已修改文件（{{count}}）",
                            })}
                            aria-label={outer.t("chat.modifiedFiles", {
                              count: outer.panelFilePaths.length,
                              defaultValue: "已修改文件（{{count}}）",
                            })}
                          >
                            <FilePen size={18} strokeWidth={1.8} />
                          </button>
                        )}
                    </div>
                  )}
                </div>
              )}

              {!outer.isMobile &&
                (outer.activeSession && outer.activeSessionTitle ? (
                  <ChatTitleBar
                    session={outer.activeSession}
                    title={outer.activeSessionTitle}
                    onRename={outer.renameSession}
                    onPin={outer.pinSession}
                    onFork={outer.handleForkSession}
                    onDelete={outer.handleDeleteSession}
                    onShare={
                      !outer.shareLinks || outer.activeSession.owned === false
                        ? undefined
                        : () =>
                            outer.openShare(
                              outer.activeSession.threadId,
                              outer.resolvedAgentId,
                            )
                    }
                    onContribute={
                      outer.activeAgent?.is_shared &&
                      outer.activeSession.owned !== false
                        ? (contributed) => {
                            if (!outer.resolvedAgentId) return;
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
                    sideSlot={outer.sidePanelToggle}
                  />
                ) : (
                  /* Empty chat: same row, same bounds — the composer must not
                   jump up before the first message exists. */
                  <div className="box-border flex h-13 w-full shrink-0 items-center py-0 ps-(--chat-column-pad-x,24px) pe-3">
                    {outer.sidePanelToggle}
                  </div>
                ))}

              {outer.memoryMaintVisible && outer.memoryMaint && (
                <MemoryMaintenanceBanner
                  status={outer.memoryMaint}
                  blocking={outer.memoryMaintBlocking}
                  connectionLost={outer.memoryMaintConnectionLost}
                />
              )}

              {outer.historyMigration.visible &&
                outer.historyMigration.status && (
                  <HistoryMigrationBanner
                    status={outer.historyMigration.status}
                    starting={outer.historyMigration.starting}
                    startFailed={outer.historyMigration.startFailed}
                    onStart={() => void outer.historyMigration.start()}
                  />
                )}

              {outer.historyError && (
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
              )}
              <div className="chat-content relative z-1 flex min-h-0 flex-1 flex-col bg-background">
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
                ) : outer.showWelcome ? (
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
                ) : (
                  <>
                    <ChatAgentProfileProvider
                      canOpen={
                        Boolean(outer.resolvedAgentId) &&
                        !outer.sharedExpertViewer
                      }
                      onOpen={(agentId) => {
                        outer.setProfileAgentId(
                          agentId && agentId !== outer.resolvedAgentId
                            ? agentId
                            : null,
                        );
                        outer.setAgentProfileOpen(true);
                      }}
                      isTeam={outer.isTeamChat}
                    >
                      <MessageList
                        messages={outer.messages}
                        agentId={outer.resolvedAgentId}
                        composerLookups={outer.composerLookups}
                        loading={outer.awaitingThreadHistory}
                        historyHasMore={outer.historyHasMore}
                        historyLoadingMore={outer.historyLoadingMore}
                        historyRefreshing={outer.historyRefreshing}
                        onLoadMoreHistory={outer.loadMoreHistory}
                        onRefreshHistory={outer.refreshHistory}
                        isStreaming={outer.isStreaming}
                        liveSpeakers={outer.liveSpeakers}
                        thinkingStartedAt={outer.thinkingStartedAt}
                        sessionKey={outer.activeThreadId ?? undefined}
                        onRegenerate={outer.handleRegenerate}
                        onDisableStreamUsage={outer.handleDisableStreamUsage}
                        onEditUserMessage={outer.handleEditUserMessage}
                        onWithdrawSteer={outer.handleWithdrawSteer}
                        onForkAssistantMessage={
                          outer.handleForkAssistantMessage
                        }
                        forkDisabled={outer.forkDisabled}
                        forkDisabledHint={outer.forkDisabledHint}
                        onAcpPermissionSelect={outer.handleAcpPermissionSelect}
                        onHitlDecision={outer.handleHitlDecision}
                        onTurnRailVisibilityChange={outer.setTurnRailVisible}
                        onOpenBrowser={
                          outer.hasBrowserTool
                            ? outer.openBrowserTab
                            : undefined
                        }
                        onEditFile={
                          outer.sharedExpertViewer
                            ? undefined
                            : outer.openFileList
                        }
                      />
                    </ChatAgentProfileProvider>
                  </>
                )}
              </div>

              {!outer.isMobile &&
                !outer.dockOpen &&
                !outer.agentProfileOpen && (
                  <div className="box-border absolute top-1/2 right-0 z-5 flex -translate-y-1/2 flex-col items-center gap-3 py-10 pr-3.5 pl-10 opacity-0 transition-opacity duration-150 hover:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100 max-md:top-auto max-md:right-2.5 max-md:bottom-22 max-md:translate-y-0 max-md:p-0 max-md:opacity-100">
                    {/* PWA install first when available — same column as browser / experts. */}
                    <PwaInstallPrompt appearance="chatFloat" />
                    {outer.resolvedAgentId && !outer.sharedExpertViewer && (
                      <>
                        <Tooltip
                          title={outer.profileOpenLabel}
                          mouseEnterDelay={0.35}
                          placement="left"
                        >
                          <span className={outer.FLOAT_WRAP_CLASS}>
                            <button
                              type="button"
                              className={outer.FLOAT_BTN_BASE_CLASS}
                              onClick={() => outer.setAgentProfileOpen(true)}
                              aria-label={outer.profileOpenLabel}
                            >
                              <outer.ProfileIcon size={20} strokeWidth={2.1} />
                            </button>
                          </span>
                        </Tooltip>
                        <Tooltip
                          title={
                            outer.agentChatReady
                              ? outer.t("chat.openWorkspace", "工作区")
                              : outer.t("workspace.requiresRunning")
                          }
                          mouseEnterDelay={0.35}
                          placement="left"
                        >
                          <span className={outer.FLOAT_WRAP_NARROW_HIDE_CLASS}>
                            <button
                              type="button"
                              className={outer.FLOAT_BTN_BASE_CLASS}
                              disabled={!outer.agentChatReady}
                              onClick={outer.toggleWorkspacePanel}
                              aria-label={outer.t(
                                "chat.openWorkspace",
                                "工作区",
                              )}
                            >
                              <FolderOpen size={20} strokeWidth={2.1} />
                            </button>
                          </span>
                        </Tooltip>
                      </>
                    )}
                    {!outer.sharedExpertViewer &&
                      outer.panelFilePaths.length > 0 && (
                        <Tooltip
                          title={outer.t("chat.modifiedFiles", {
                            count: outer.panelFilePaths.length,
                            defaultValue: "已修改文件（{{count}}）",
                          })}
                          mouseEnterDelay={0.35}
                          placement="left"
                        >
                          <span className={outer.FLOAT_WRAP_NARROW_HIDE_CLASS}>
                            <button
                              type="button"
                              className={outer.FLOAT_BTN_BASE_CLASS}
                              onClick={() => outer.openFileList()}
                              aria-label={outer.t("chat.modifiedFiles", {
                                count: outer.panelFilePaths.length,
                                defaultValue: "已修改文件（{{count}}）",
                              })}
                            >
                              <FilePen size={20} strokeWidth={2.1} />
                            </button>
                            {outer.panelFilePaths.length > 1 && (
                              <span className="pointer-events-none absolute -top-1.5 -right-1.5 h-4.5 min-w-4.5 rounded-full bg-primary px-1.5 text-center text-[11px] leading-4.5 font-bold text-primary-foreground ring-2 ring-background">
                                {outer.panelFilePaths.length > 99
                                  ? "99+"
                                  : outer.panelFilePaths.length}
                              </span>
                            )}
                          </span>
                        </Tooltip>
                      )}
                    {outer.canTerminal && (
                      <Tooltip
                        title={outer.t("chat.openTerminal", "打开终端")}
                        mouseEnterDelay={0.35}
                        placement="left"
                      >
                        <span className={outer.FLOAT_WRAP_NARROW_HIDE_CLASS}>
                          <button
                            type="button"
                            className={outer.FLOAT_BTN_BASE_CLASS}
                            onClick={outer.toggleTerminalPanel}
                            aria-label={outer.t(
                              "chat.openTerminal",
                              "打开终端",
                            )}
                          >
                            <Terminal size={20} strokeWidth={2.1} />
                          </button>
                        </span>
                      </Tooltip>
                    )}
                    {outer.trajectoryEnabled && (
                      <Tooltip
                        title={
                          !outer.agentChatReady
                            ? outer.t("workspace.requiresRunning")
                            : !outer.activeThreadId
                              ? outer.t(
                                  "chat.trajectorySelectSession",
                                  "Select a session to view trajectory",
                                )
                              : outer.t("chat.openTrajectory", "运行轨迹")
                        }
                        mouseEnterDelay={0.35}
                        placement="left"
                      >
                        <span className={outer.FLOAT_WRAP_CLASS}>
                          <button
                            type="button"
                            className={outer.FLOAT_BTN_BASE_CLASS}
                            disabled={
                              !outer.activeThreadId || !outer.agentChatReady
                            }
                            onClick={outer.toggleTrajectoryPanel}
                            aria-label={outer.t(
                              "chat.openTrajectory",
                              "运行轨迹",
                            )}
                          >
                            <Activity size={20} strokeWidth={2.1} />
                          </button>
                        </span>
                      </Tooltip>
                    )}
                    <Tooltip
                      title={
                        outer.browserSessionId
                          ? outer.t("browserWorkspace.browserStatusActive", {
                              owner:
                                outer.browserControlOwner === "agent"
                                  ? outer.t("browserWorkspace.agentControl")
                                  : outer.t("browserWorkspace.userTakeover"),
                            })
                          : outer.t("browserWorkspace.browserStatusIdle")
                      }
                      mouseEnterDelay={0.35}
                      placement="left"
                    >
                      <span className={outer.FLOAT_WRAP_CLASS}>
                        <button
                          type="button"
                          className={cn(
                            outer.FLOAT_BTN_BASE_CLASS,
                            "relative text-muted-foreground",
                            outer.browserSessionId &&
                              "border-primary bg-primary/5 text-foreground",
                            outer.browserSessionId &&
                              (outer.browserSessionState ===
                                "awaiting_user_auth" ||
                                outer.browserSessionState ===
                                  "authenticating") &&
                              "animate-[chatBrowserAuthPulse_2s_ease-in-out_infinite] border-[#faad14] text-[#faad14]",
                            outer.browserSessionId &&
                              outer.browserControlOwner === "user" &&
                              "animate-[chatBrowserTakeoverPulse_1.2s_ease-in-out_infinite] border-[#fa8c16] bg-[rgba(250,140,22,0.1)] text-[#fa8c16] shadow-[0_0_12px_rgba(250,140,22,0.4)] hover:bg-[rgba(250,140,22,0.15)] hover:shadow-[0_0_20px_rgba(250,140,22,0.5)]",
                          )}
                          onClick={() => void outer.handleToggleBrowserPanel()}
                          aria-label={outer.t("chat.openBrowser")}
                        >
                          <Globe size={20} strokeWidth={2.1} />
                          {outer.browserSessionId && (
                            <span
                              className={cn(
                                "absolute top-2 right-2 size-2.25 rounded-full border-[1.5px] border-background",
                                outer.browserControlOwner === "agent" &&
                                  "bg-[#52c41a]",
                                outer.browserControlOwner === "user" &&
                                  "animate-[chatBrowserUserDotPulse_1.2s_ease-in-out_infinite] bg-[#faad14]",
                              )}
                            />
                          )}
                        </button>
                      </span>
                    </Tooltip>
                  </div>
                )}

              {outer.lastTurn &&
                !outer.isTeamChat &&
                outer.lastTurn.status !== "done" &&
                (outer.lastTurn.status !== "running" ||
                  ["waiting", "resuming", "unconfirmed"].includes(
                    outer.lastTurn.phase,
                  )) && (
                  <Alert
                    showIcon
                    type={
                      outer.lastTurn.status === "running"
                        ? "info"
                        : outer.lastTurn.status === "failed"
                        ? "error"
                        : "warning"
                    }
                    message={
                      outer.lastTurn.status === "running"
                        ? outer.t(
                            outer.lastTurn.phase === "unconfirmed"
                              ? "chat.turn.unconfirmed"
                              : outer.lastTurn.phase === "waiting"
                              ? "chat.turn.waiting"
                              : "chat.turn.resuming",
                            {
                              current:
                                outer.lastTurn.resume_count +
                                (outer.lastTurn.phase === "waiting" ? 1 : 0),
                              max: outer.lastTurn.max_attempts,
                              seconds: Math.ceil(
                                outer.lastTurn.retry_after || 0,
                              ),
                            },
                          )
                        : outer.t("chat.turn." + outer.lastTurn.status) +
                          (outer.lastTurn.provider_status
                            ? " (HTTP " + outer.lastTurn.provider_status + ")"
                            : outer.lastTurn.recursion_limit
                            ? " (" + outer.lastTurn.recursion_limit + ")"
                            : "")
                    }
                    description={
                      outer.lastTurn.status === "limit_reached" &&
                      !outer.lastTurn.can_resume
                        ? outer.t("chat.turn.limitHint")
                        : undefined
                    }
                    action={
                      outer.lastTurn.can_resume &&
                      outer.composerSession?.owned !== false &&
                      outer.activeThreadId &&
                      outer.resolvedAgentId &&
                      !outer.hasPendingHitlPause ? (
                        <Button
                          size="small"
                          disabled={outer.isStreaming}
                          onClick={() =>
                            void chatStore.sendTurn(
                              outer.activeThreadId,
                              { resumeTurnId: outer.lastTurn.id },
                              outer.resolvedAgentId,
                              "",
                              undefined,
                              () => void outer.refreshHistory(),
                              null,
                              outer.activeThreadId,
                            )
                          }
                        >
                          {outer.t(
                            outer.lastTurn.status === "limit_reached"
                              ? "chat.turn.newBudget"
                              : "chat.turn.resume",
                          )}
                        </Button>
                      ) : undefined
                    }
                  />
                )}

              {outer.pendingAsk ? (
                <div className={cn("ask-question-dock", outer.DOCK_BAR_CLASS)}>
                  <div
                    className={cn(
                      outer.DOCK_BAR_INNER_CLASS,
                      "overflow-visible",
                    )}
                  >
                    <AskQuestionCard
                      key={
                        outer.pendingAsk.pendingId || outer.pendingAsk.messageId
                      }
                      questions={outer.pendingAsk.questions}
                      status="pending"
                      docked
                      onSubmit={(answer) =>
                        outer.handleHitlDecision(
                          outer.pendingAsk.actions.map(() => ({
                            type: "respond",
                            message: answer,
                          })),
                          undefined,
                          outer.pendingAsk.pendingId,
                        )
                      }
                      onDismiss={() =>
                        outer.handleAskDismiss(
                          outer.pendingAsk.actions,
                          outer.pendingAsk.pendingId,
                        )
                      }
                    />
                  </div>
                </div>
              ) : null}
              {outer.conversationMode === "plan" && outer.pendingPlanPath ? (
                <div className={cn("ask-question-dock", outer.DOCK_BAR_CLASS)}>
                  <div
                    className={cn(
                      outer.DOCK_BAR_INNER_CLASS,
                      "overflow-visible",
                    )}
                  >
                    <PlanReadyCard
                      path={outer.pendingPlanPath}
                      onExecute={() => {
                        const path = outer.pendingPlanPath;
                        if (outer.activeThreadId) {
                          chatStore.setPendingPlanPath(
                            outer.activeThreadId,
                            null,
                          );
                        }
                        outer.handleConversationModeChange("craft", {
                          persist: false,
                        });
                        outer.wrappedHandleSend(
                          outer.t("chat.conversationMode.executeUtterance", {
                            path,
                          }),
                          undefined,
                          { conversationMode: "craft" },
                        );
                      }}
                      onKeepEditing={() =>
                        outer.chatInputRef.current?.focusComposer()
                      }
                    />
                  </div>
                </div>
              ) : null}
              {!outer.showWelcome &&
              !outer.isManagedChat &&
              outer.modelsReady &&
              outer.availableModels.length === 0 ? (
                <div className={cn("model-config-dock", outer.DOCK_BAR_CLASS)}>
                  <div className={outer.DOCK_BAR_INNER_CLASS}>
                    <Alert
                      type="info"
                      showIcon
                      message={outer.t("modelConfig.promptTitle")}
                      description={
                        outer.canConfigureModels
                          ? outer.t("modelConfig.promptMessage")
                          : outer.t("modelConfig.promptMessageNoPermission")
                      }
                      action={
                        outer.canConfigureModels ? (
                          <Button
                            type="primary"
                            size="small"
                            onClick={() => outer.navigate("/admin/models")}
                          >
                            {outer.t("modelConfig.configureButton")}
                          </Button>
                        ) : null
                      }
                    />
                  </div>
                </div>
              ) : null}
              <ScheduledRunBanner
                phase={outer.scheduledRun.phase}
                partialText={
                  outer.isStreaming ? "" : outer.scheduledRun.partial_text
                }
                actions={outer.scheduledRun.action_requests ?? []}
                pendingId={outer.scheduledRun.pending_id}
                showCard={!outer.hasPendingHitlPause}
                onDecision={outer.handleHitlDecision}
              />
              {outer.todoPlan ? (
                <div className="box-border w-full shrink-0 px-[var(--chat-column-pad-x,32px)] max-md:px-3">
                  <div className="mx-auto max-w-[var(--chat-column-max,1000px)] min-w-[280px] px-3">
                    <TodoListView
                      key={outer.activeThreadId ?? ""}
                      items={outer.todoPlan.items}
                      isStreaming={outer.todoPlanLive}
                    />
                  </div>
                </div>
              ) : null}
              <ChatComposerChrome sessionUsageLabel={outer.sessionUsageLabel} />
              <ChatPageComposer outer={outer} />
            </div>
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
