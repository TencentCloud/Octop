import { useState } from "react";
import { createPortal } from "react-dom";
import { Alert, Button, cn } from "@octop/ui";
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
                onClose={outer.handleDockClose}
                addTab={outer.dockAddTab}
              />
            }
          >
            <div
              className="chat-main relative z-1 flex h-full w-full min-w-0 flex-1 flex-col overflow-hidden bg-background p-0 max-md:p-0"
              data-turn-rail={outer.turnRailVisible ? "true" : undefined}
            >
              {outer.isMobile && <ChatMobileHeader outer={outer} findSlot={findSlot} />}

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
                            if (!outer.resolvedAgentId || !outer.activeSession)
                              return;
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
                      isStreaming={
                        outer.anchorWindowActive ? false : outer.isStreaming
                      }
                      liveSpeakers={
                        outer.anchorWindowActive ? [] : outer.liveSpeakers
                      }
                      thinkingStartedAt={outer.thinkingStartedAt}
                      sessionKey={outer.activeThreadId ?? undefined}
                      {...outer.messageActions}
                      onTurnRailVisibilityChange={outer.setTurnRailVisible}
                      onOpenBrowser={
                        outer.hasBrowserTool ? outer.openBrowserTab : undefined
                      }
                      onEditFile={
                        outer.sharedExpertViewer
                          ? undefined
                          : outer.openFileList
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
                              if (
                                !outer.activeThreadId ||
                                !outer.resolvedAgentId
                              ) {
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
              </div>

              {!outer.isMobile &&
                !outer.dockOpen &&
                !outer.agentProfileOpen && <ChatFloatingRail outer={outer} />}

              <ChatComposerDocks outer={outer} />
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
