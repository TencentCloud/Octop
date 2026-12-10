import { cn } from "@octop/ui";

import type { PanelMode } from "../../../components/BrowserWorkspace";
import type { DisplayEnvironment } from "../../../api/types/browser";
import type { DockTab, DockTabId } from "../hooks/useChatDockPanel";
import ChatDockPanel, { type ChatDockAddTabHandlers } from "./ChatDockPanel";

const PANEL_RESIZER_CLASS =
  "group/resizer relative z-10 flex shrink-0 touch-none items-center justify-center transition-[background] duration-150";
const RESIZER_HANDLE_BASE_CLASS =
  "rounded-[1px] bg-border opacity-0 transition-[opacity,background,width,height] duration-150 group-hover/resizer:opacity-100 group-hover/resizer:bg-[#1890ff]";

interface ChatDockPanelsProps {
  isMobile: boolean;
  dockOpen: boolean;
  dockMode: PanelMode;
  isResizing: boolean;
  panelSizes: { rightWidth: number; bottomHeight: number };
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
  onResizeStart: (
    e: React.PointerEvent,
    direction: "horizontal" | "vertical",
  ) => void;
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
  isResizing,
  panelSizes,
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
  onResizeStart,
  addTab,
}: ChatDockPanelsProps) {
  const keepAlive = openTabs.length > 0;
  const visible = dockOpen && keepAlive;

  if (!keepAlive) {
    return null;
  }

  const effectiveMode: PanelMode =
    dockMode === "right" && isMobile ? "popup" : dockMode;

  const panel = (
    <ChatDockPanel
      mode={effectiveMode}
      onModeChange={onModeChange}
      onClose={onClose}
      style={
        effectiveMode === "bottom"
          ? { height: panelSizes.bottomHeight }
          : effectiveMode === "right"
          ? { width: panelSizes.rightWidth }
          : undefined
      }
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

  const showBottomResizer = visible && effectiveMode === "bottom";
  const showSideResizer = visible && effectiveMode === "right" && !isMobile;

  return (
    <>
      {showBottomResizer && (
        <div
          className={cn(
            PANEL_RESIZER_CLASS,
            "h-1.5 cursor-row-resize border-t border-border",
            isResizing && "bg-[rgba(24,144,255,0.06)]",
          )}
          onPointerDown={(e) => onResizeStart(e, "vertical")}
        >
          <div
            className={cn(
              RESIZER_HANDLE_BASE_CLASS,
              "h-px w-7 group-hover/resizer:h-0.5",
              isResizing && "h-0.5 bg-[#1890ff] opacity-100",
            )}
          />
        </div>
      )}

      {showSideResizer && (
        <div
          className={cn(
            PANEL_RESIZER_CLASS,
            "w-[var(--chat-dock-gutter,8px)] cursor-col-resize",
            isResizing && "bg-[rgba(24,144,255,0.06)]",
          )}
          onPointerDown={(e) => onResizeStart(e, "horizontal")}
        >
          <div
            className={cn(
              RESIZER_HANDLE_BASE_CLASS,
              "h-7 w-px group-hover/resizer:w-0.5",
              isResizing && "w-0.5 bg-[#1890ff] opacity-100",
            )}
          />
        </div>
      )}

      <div
        // ``contents`` keeps flex/layout identical to a direct child when open;
        // ``none`` hides without unmounting (Workbench-style keep-alive).
        style={{ display: visible ? "contents" : "none" }}
        aria-hidden={!visible}
      >
        {panel}
      </div>
    </>
  );
}
