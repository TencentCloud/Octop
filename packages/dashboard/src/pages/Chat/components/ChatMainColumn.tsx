import type { ReactNode } from "react";
import { Alert, Button, cn } from "@octop/ui";
import AgentNotReadyScreen from "@/components/AgentNotReadyScreen";
import ModelConfigEmpty from "@/components/ModelConfigEmpty";
import { ChatAgentProfileProvider } from "../ChatAgentProfileContext";
import * as chatStore from "../hooks/chatStore";
import HistoryMigrationBanner from "./HistoryMigrationBanner";
import MemoryMaintenanceBanner from "./MemoryMaintenanceBanner";
import MessageList from "./MessageList";
import TurnOutcomeNotice, { shouldShowTurnOutcome } from "./TurnOutcomeNotice";
import type { ChatPageViewProps } from "../ChatPageView";

interface ChatMainColumnProps {
  outer: ChatPageViewProps;
  findHost: HTMLDivElement | null;
  className?: string;
  header?: ReactNode;
  welcome: ReactNode;
  projectStyle?: boolean;
  floatingRail?: ReactNode;
  composerArea?: ReactNode;
}

export function ChatMainColumn({
  outer,
  findHost,
  className,
  header,
  welcome,
  projectStyle = false,
  floatingRail,
  composerArea,
}: ChatMainColumnProps) {
  const turnOutcomeShown = Boolean(
    !outer.anchorWindowActive &&
    !outer.isTeamChat &&
    outer.lastTurn &&
    shouldShowTurnOutcome(outer.lastTurn),
  );
  const canResumeTurn = Boolean(
    outer.composerSession?.owned !== false &&
    outer.activeThreadId &&
    outer.resolvedAgentId &&
    !outer.hasPendingHitlPause,
  );
  const resumeTurn = (resumeTurnId: string) => {
    if (!outer.activeThreadId || !outer.resolvedAgentId) return;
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
  };
  // 「已停止」belongs to the reply itself: it renders inside the last bubble,
  // right above the copy / regenerate row. Everything else keeps the footer
  // notice because it can carry an action (resume / retry).
  const turnNotice =
    turnOutcomeShown && outer.lastTurn?.status === "aborted" ? (
      <TurnOutcomeNotice
        variant="inline"
        lastTurn={outer.lastTurn}
        canResume={canResumeTurn}
        isStreaming={outer.isStreaming}
        onResume={resumeTurn}
      />
    ) : undefined;
  const showTurnStatusNotice =
    turnOutcomeShown && outer.lastTurn?.status !== "aborted";

  return (
    <div
      className={cn(
        "chat-main relative z-1 flex h-full w-full min-w-0 flex-1 flex-col overflow-hidden bg-background p-0 max-md:p-0",
        className,
      )}
      data-turn-rail={outer.turnRailVisible ? "true" : undefined}
    >
      {header}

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
          welcome
        ) : (
          <ChatAgentProfileProvider
            canOpen={
              Boolean(outer.resolvedAgentId) && !outer.sharedExpertViewer
            }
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
              projectStyle={projectStyle}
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
              turnNotice={turnNotice}
              turnStatusNotice={
                showTurnStatusNotice && outer.lastTurn ? (
                  <TurnOutcomeNotice
                    lastTurn={outer.lastTurn}
                    canResume={canResumeTurn}
                    isStreaming={outer.isStreaming}
                    onResume={resumeTurn}
                  />
                ) : undefined
              }
            />
          </ChatAgentProfileProvider>
        )}
      </div>

      {floatingRail}
      {composerArea}
    </div>
  );
}
