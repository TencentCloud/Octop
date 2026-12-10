import { useEffect, useRef, useState } from "react";
import type { PanelMode } from "../../../components/BrowserWorkspace";
import type { DisplayEnvironment } from "../../../api/types/browser";
import type { DockTab, DockTabId } from "../hooks/useChatDockPanel";
import ChatDockPanel, { type ChatDockAddTabHandlers } from "./ChatDockPanel";
import { CHAT_DOCK_MOTION_MS } from "./ChatDockSplit";

/**
 * Keep the dock chrome mounted through the close transition.
 * A restored closed dock stays hidden — the delay only follows a visible frame.
 */
function useKeepDockPainted(visible: boolean, animate: boolean): boolean {
  const [painted, setPainted] = useState(visible);
  const seenOpen = useRef(visible);

  if (visible && !painted) {
    seenOpen.current = true;
    setPainted(true);
  }

  useEffect(() => {
    if (visible) {
      seenOpen.current = true;
      return;
    }
    const reduce = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    if (!seenOpen.current || !animate || reduce) {
      seenOpen.current = false;
      setPainted(false);
      return;
    }
    seenOpen.current = false;
    const id = window.setTimeout(() => setPainted(false), CHAT_DOCK_MOTION_MS);
    return () => window.clearTimeout(id);
  }, [visible, animate]);

  return painted;
}

interface ChatDockPanelsProps {
  isMobile: boolean;
  dockOpen: boolean;
  dockMode: PanelMode;
  agentId: string;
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
  dockMode,
  agentId,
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
}: ChatDockPanelsProps) {
  const keepAlive = openTabs.length > 0;
  const visible = dockOpen && keepAlive;
  const effectiveMode: PanelMode =
    dockMode === "right" && isMobile ? "popup" : dockMode;
  const painted = useKeepDockPainted(visible, effectiveMode !== "popup");

  if (!keepAlive) {
    return null;
  }

  const panel = (
    <ChatDockPanel
      mode={effectiveMode}
      onModeChange={onModeChange}
      onClose={onClose}
      agentId={agentId}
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
    />
  );

  return (
    <div
      // ``contents`` keeps the shell in the resizable track while it eases
      // open or closed. ``none`` hides without unmounting once the motion ends.
      style={{ display: painted ? "contents" : "none" }}
      aria-hidden={!visible}
    >
      {panel}
    </div>
  );
}
