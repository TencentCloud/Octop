import { useState } from "react";
import { createPortal } from "react-dom";
import ChatDockPanels from "./components/ChatDockPanels";
import ChatDockSplit from "./components/ChatDockSplit";
import ChatTitleBar from "./components/ChatTitleBar";
import ChatComposerChrome from "./components/ChatComposerChrome";
import { ChatComposerDocks } from "./components/ChatComposerDocks";
import { ChatMainColumn } from "./components/ChatMainColumn";
import { ChatMobileHeader } from "./components/ChatMobileHeader";
import { ChatPageShell } from "./components/ChatPageShell";
import WelcomeScreen from "./components/WelcomeScreen";
import { ChatPageComposer } from "./ChatPageComposer";
import { saveSessionShared } from "./utils/shareSession";
import type { ChatPageViewProps } from "./ChatPageView";

export function ClassicChatPageView({ outer }: { outer: ChatPageViewProps }) {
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

  const header = outer.isMobile ? (
    <ChatMobileHeader outer={outer} findSlot={findSlot} />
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
  );

  return (
    <ChatPageShell
      outer={outer}
      historyRailPortal={
        outer.chatHistoryRail
          ? createPortal(outer.chatSidebarPanel, outer.chatHistoryRail)
          : null
      }
    >
      <ChatDockSplit
        active={outer.dockSplitActive}
        orientation={outer.dockSplitOrientation}
        dockSize={outer.dockSplitSize}
        dockMounted={
          outer.openTabs.length > 0 || outer.dockSplitMotion.isClosing
        }
        motion={outer.dockSplitMotion}
        overflowVisible={outer.rightDockSplit || outer.dockPopup}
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
            onClose={outer.handleDockClose}
            addTab={outer.dockAddTab}
          />
        }
      >
        <ChatMainColumn
          outer={outer}
          findHost={findHost}
          header={header}
          welcome={
            <WelcomeScreen
              agentName={outer.activeAgent?.name ?? null}
              welcomeSuffix={outer.welcomeSuffix}
              quickCards={outer.expertQuickCards}
              onPromptClick={outer.handlePromptClick}
              hideMascot={outer.isStreaming || outer.liveSpeakers.length > 0}
              isTeam={outer.isTeamChat}
            />
          }
          composerArea={
            <>
              <ChatComposerDocks outer={outer} />
              <ChatComposerChrome sessionUsageLabel={outer.sessionUsageLabel} />
              <ChatPageComposer outer={outer} />
            </>
          }
        />
      </ChatDockSplit>
    </ChatPageShell>
  );
}
