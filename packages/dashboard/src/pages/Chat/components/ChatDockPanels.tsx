import type { ReactNode } from "react";
import type { PanelMode } from "@/components/BrowserWorkspace";
import type { DisplayEnvironment } from "@/api/types/browser";
import type { DockTab, DockTabId } from "../hooks/useChatDockPanel";
import ChatDockPanel, { type ChatDockAddTabHandlers } from "./ChatDockPanel";

interface ChatDockPanelsProps {
  isMobile: boolean;
  dockOpen: boolean;
  closing?: boolean;
  dockMode: PanelMode;
  agentId: string;
  projectWorkspaceId?: string | null;
  filePaths: Array<string | { path: string; agentId?: string }>;
  agentNameById?: Record<string, string>;
  openTabs: DockTab[];
  activeTabId: DockTabId | null;
  onSelectTab: (id: DockTabId) => void;
  onCloseTab: (id: DockTabId) => void;
  onOpenFile: (path: string, agentId?: string | null) => void;
  onOpenGitHistory?: () => void;
  browserEnvironment: DisplayEnvironment;
  bridgeConnectionId?: string | null;
  threadId?: string | null;
  isStreamingTurn?: boolean;
  onModeChange: (mode: PanelMode) => void;
  onClose: () => void;
  addTab?: ChatDockAddTabHandlers;
  allowEmptyOpen?: boolean;
  emptyContent?: ReactNode;
  projectFramed?: boolean;
  maximized?: boolean;
  onToggleMaximize?: () => void;
  onMoveTerminalToBottom?: () => void;
}

/**
 * Single chat dock host (file list / files / browser / terminal).
 *
 * One React tree for all layout modes so switching bottom ↔ right ↔ popup
 * does not remount TerminalPage / BrowserWorkspace. Placement is CSS/flex on
 * the chat page; popup geometry stays inside ChatDockPanelShell.
 *
 * Like Workbench keep-alive: once tabs exist, the panel stays mounted while
 * the dock is closed (display:none) so sessions are reused.
 */
export default function ChatDockPanels({
  isMobile,
  dockOpen,
  closing = false,
  dockMode,
  agentId,
  projectWorkspaceId = null,
  filePaths,
  agentNameById,
  openTabs,
  activeTabId,
  onSelectTab,
  onCloseTab,
  onOpenFile,
  onOpenGitHistory,
  browserEnvironment,
  bridgeConnectionId = null,
  threadId = null,
  isStreamingTurn = false,
  onModeChange,
  onClose,
  addTab,
  allowEmptyOpen = false,
  emptyContent = null,
  projectFramed = false,
  maximized = false,
  onToggleMaximize,
  onMoveTerminalToBottom,
}: ChatDockPanelsProps) {
  const hasTabs = openTabs.length > 0;
  const openOrClosing = dockOpen || closing;
  const showEmpty =
    !hasTabs && allowEmptyOpen && openOrClosing && Boolean(emptyContent);
  const keepAlive = hasTabs || showEmpty;
  const visible = openOrClosing && keepAlive;
  const effectiveMode: PanelMode =
    dockMode === "right" && isMobile ? "popup" : dockMode;

  if (!keepAlive) {
    return null;
  }

  if (showEmpty) {
    return (
      <div
        className={
          projectFramed && effectiveMode === "right"
            ? "flex h-full min-h-0 w-full flex-col overflow-hidden bg-transparent"
            : "flex h-full min-h-0 w-full flex-col overflow-hidden bg-background"
        }
      >
        {emptyContent}
      </div>
    );
  }

  const panel = (
    <ChatDockPanel
      mode={effectiveMode}
      onModeChange={onModeChange}
      onClose={onClose}
      agentId={agentId}
      projectWorkspaceId={projectWorkspaceId}
      filePaths={filePaths}
      agentNameById={agentNameById}
      openTabs={openTabs}
      activeTabId={activeTabId}
      onSelectTab={onSelectTab}
      onCloseTab={onCloseTab}
      onOpenFile={onOpenFile}
      onOpenGitHistory={onOpenGitHistory}
      browserEnvironment={browserEnvironment}
      bridgeConnectionId={bridgeConnectionId}
      threadId={threadId}
      isStreamingTurn={isStreamingTurn}
      surfaceVisible={visible}
      addTab={addTab}
      projectFramed={projectFramed}
      maximized={maximized}
      onToggleMaximize={onToggleMaximize}
      onMoveTerminalToBottom={onMoveTerminalToBottom}
    />
  );

  if (projectFramed && effectiveMode === "right") {
    return (
      <div
        style={{ display: visible ? "flex" : "none" }}
        aria-hidden={!visible}
        className="h-full min-h-0 w-full flex-col overflow-hidden bg-transparent"
      >
        {panel}
      </div>
    );
  }

  return (
    <div
      style={{ display: visible ? "contents" : "none" }}
      aria-hidden={!visible}
    >
      {panel}
    </div>
  );
}
