import {
  useCallback,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type ReactNode,
} from "react";
import { Alert, Button, cn } from "@octop/ui";
import AgentNotReadyScreen from "@/components/AgentNotReadyScreen";
import SwarmEntry from "@/pages/Experts/components/SwarmEntry";
import ModelConfigEmpty from "@/components/ModelConfigEmpty";
import { ChatAgentProfileProvider } from "../ChatAgentProfileContext";
import * as chatStore from "../hooks/chatStore";
import { dragHasFiles } from "../utils/droppedFiles";
import { ChatColumnDropProvider } from "./ChatColumnDropContext";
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
  const isAbortedTurn =
    turnOutcomeShown && outer.lastTurn?.status === "aborted";
  const isFailedTurn = turnOutcomeShown && outer.lastTurn?.status === "failed";
  const failedTurnHasResume = Boolean(
    canResumeTurn && outer.lastTurn?.can_resume,
  );
  const turnNotice =
    outer.lastTurn &&
    (isAbortedTurn || (isFailedTurn && failedTurnHasResume)) ? (
      <TurnOutcomeNotice
        variant="inline"
        lastTurn={outer.lastTurn}
        canResume={canResumeTurn}
        isStreaming={outer.isStreaming}
        onResume={resumeTurn}
      />
    ) : undefined;
  const showTurnStatusNotice =
    turnOutcomeShown && outer.lastTurn?.status !== "aborted" && !isFailedTurn;

  const [columnDragOver, setColumnDragOver] = useState(false);
  const dropHandlerRef = useRef<((e: DragEvent) => void) | null>(null);
  const dropDisabledRef = useRef(false);

  const setColumnDropHandler = useCallback(
    (handler: ((e: DragEvent) => void) | null) => {
      dropHandlerRef.current = handler;
    },
    [],
  );
  const setColumnDropDisabled = useCallback((disabled: boolean) => {
    dropDisabledRef.current = disabled;
  }, []);

  const columnDropValue = useMemo(
    () => ({ columnDragOver, setColumnDropHandler, setColumnDropDisabled }),
    [columnDragOver, setColumnDropDisabled, setColumnDropHandler],
  );

  const handleColumnDragEnter = useCallback((e: DragEvent<HTMLDivElement>) => {
    if (dropDisabledRef.current || !dragHasFiles(e.dataTransfer)) return;
    e.preventDefault();
    setColumnDragOver(true);
  }, []);

  const handleColumnDragOver = useCallback((e: DragEvent<HTMLDivElement>) => {
    if (dropDisabledRef.current || !dragHasFiles(e.dataTransfer)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    setColumnDragOver(true);
  }, []);

  const handleColumnDragLeave = useCallback((e: DragEvent<HTMLDivElement>) => {
    const next = e.relatedTarget;
    if (next instanceof Node && e.currentTarget.contains(next)) return;
    setColumnDragOver(false);
  }, []);

  const handleColumnDrop = useCallback((e: DragEvent<HTMLDivElement>) => {
    setColumnDragOver(false);
    if (dropDisabledRef.current || !dragHasFiles(e.dataTransfer)) return;
    dropHandlerRef.current?.(e);
  }, []);

  return (
    <ChatColumnDropProvider value={columnDropValue}>
      <div
        className={cn(
          "chat-main relative z-1 flex h-full w-full min-w-0 flex-1 flex-col overflow-hidden bg-background p-0 max-md:p-0",
          className,
        )}
        data-turn-rail={outer.turnRailVisible ? "true" : undefined}
        onDragEnter={handleColumnDragEnter}
        onDragOver={handleColumnDragOver}
        onDragLeave={handleColumnDragLeave}
        onDrop={handleColumnDrop}
      >
        {columnDragOver && (
          <div
            data-testid="chat-column-drop-overlay"
            className="pointer-events-none absolute inset-3 z-50 flex flex-col items-center justify-center gap-1 rounded-2xl border-2 border-dashed border-primary bg-background/88 text-center backdrop-blur-xs select-none"
          >
            <span className="text-base font-semibold text-primary">
              {outer.t("upload.dropTitle", "松手即可添加")}
            </span>
            <span className="text-xs text-muted-foreground">
              {outer.t(
                "upload.dropSubtitle",
                "图片、文件和文件夹 · 一次最多 20 个",
              )}
            </span>
          </div>
        )}
        {header}
        {outer.isTeamChat && outer.activeAgent && (
          <SwarmEntry
            key={outer.activeAgent.agent_id}
            agent={outer.activeAgent}
            className="mx-4 my-1 inline-flex shrink-0 cursor-pointer items-center gap-1.5 self-end rounded-md px-2 py-1 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
          />
        )}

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
                !projectStyle &&
                Boolean(outer.resolvedAgentId) &&
                !outer.sharedExpertViewer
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
    </ChatColumnDropProvider>
  );
}
