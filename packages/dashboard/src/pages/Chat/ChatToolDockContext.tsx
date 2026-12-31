import { Workspace } from "@/components/GenerativeUI/Workspace";
import type { ChatPageViewProps } from "./ChatPageView";
import { GenerativeContext } from "@/components/GenerativeUI/Context";
import { createContext, useContext, useMemo, type ReactNode } from "react";
import { dockToolUiTabId } from "./utils/dockToolUiTabId";
import type { DockTab, DockTabId } from "./hooks/useChatDockPanel";

export interface OpenToolUiPanelOptions {
  callId: string;
  title?: string;
  toolName?: string;
}

interface ChatToolDockContextValue {
  openToolUiPanel: (opts: OpenToolUiPanelOptions) => void;
  closeToolUiPanel: (callId: string) => void;
  focusToolUiPanel: (callId: string) => void;
  isToolUiDocked: (callId: string | undefined) => boolean;
}

const ChatToolDockContext = createContext<ChatToolDockContextValue | null>(
  null,
);

export function ChatToolDockProvider({
  generated,
  dockOpen,
  openTabs,
  activeTabId,
  openToolUiPanel,
  closeToolUiPanel,
  focusToolUiPanel,
  children,
}: {
  generated?: ReturnType<typeof generatedViewContext>;
  dockOpen: boolean;
  openTabs: DockTab[];
  activeTabId: DockTabId | null;
  openToolUiPanel: (opts: OpenToolUiPanelOptions) => void;
  closeToolUiPanel: (callId: string) => void;
  focusToolUiPanel: (callId: string) => void;
  children: ReactNode;
}) {
  const activeToolUiCallId = useMemo(() => {
    if (!dockOpen || activeTabId == null) return null;
    const active = openTabs.find((tab) => tab.id === activeTabId);
    return active?.kind === "toolUi" ? active.callId : null;
  }, [dockOpen, openTabs, activeTabId]);

  const value = useMemo<ChatToolDockContextValue>(
    () => ({
      openToolUiPanel,
      closeToolUiPanel,
      focusToolUiPanel,
      // Placeholder only while this tool's tab is the visible dock surface.
      // Closing the dock, the tab, or switching away restores the chat card.
      isToolUiDocked: (callId) => !!callId && activeToolUiCallId === callId,
    }),
    [activeToolUiCallId, openToolUiPanel, closeToolUiPanel, focusToolUiPanel],
  );

  return (
    <ChatToolDockContext.Provider value={value}>
      <GenerativeContext.Provider value={generated ?? null}>
        {generated ? (
          <Workspace
            messages={generated.messages}
            streaming={generated.streaming}
          >
            {children}
          </Workspace>
        ) : (
          children
        )}
      </GenerativeContext.Provider>
    </ChatToolDockContext.Provider>
  );
}

export function useChatToolDock(): ChatToolDockContextValue | null {
  return useContext(ChatToolDockContext);
}

export function dockTabIdForToolCall(callId: string): DockTabId {
  return dockToolUiTabId(callId);
}

export function generatedViewContext(outer: ChatPageViewProps) {
  return {
    messages: outer.messages,
    streaming: outer.isStreaming,
    threadId: outer.activeThreadId ?? null,
    agentId: outer.resolvedAgentId ?? null,
    review:
      outer.activeThreadId &&
      outer.agentChatReady &&
      outer.composerSession?.owned !== false &&
      !outer.isStreaming &&
      !outer.hasPendingHitlPause &&
      !outer.scheduledLocksInput &&
      !outer.memoryMaintBlocking
        ? outer.wrappedHandleSend
        : undefined,
  };
}
