import { useRef, type CSSProperties, type ReactNode } from "react";
import { cn } from "@octop/ui";
import AgentProfileDrawer from "@/components/AgentProfileDrawer";
import { ChatFilePreviewProvider } from "../ChatFilePreviewContext";
import {
  ChatToolDockProvider,
  generatedViewContext,
} from "../ChatToolDockContext";
import ShareConversationDialog from "./ShareConversationDialog";
import type { ChatPageViewProps } from "../ChatPageView";

interface ChatPageShellProps {
  outer: ChatPageViewProps;
  style?: CSSProperties;
  historyRailPortal?: ReactNode;
  children: ReactNode;
}

export function ChatPageShell({
  outer,
  style,
  historyRailPortal,
  children,
}: ChatPageShellProps) {
  const chatPageRef = useRef<HTMLDivElement | null>(null);

  return (
    <ChatFilePreviewProvider
      openFilePreview={outer.openFileAt}
      openGitChange={(path) => outer.openGitTab(path)}
      openTurnDiff={outer.openTurnDiffTab}
      openKnowledgeCitation={outer.openKnowledgeCitation}
      threadId={outer.activeThreadId}
    >
      <ChatToolDockProvider
        generated={generatedViewContext(outer)}
        dockOpen={outer.dockOpen}
        openTabs={outer.openTabs}
        activeTabId={outer.activeTabId}
        openToolUiPanel={outer.openToolUiTab}
        closeToolUiPanel={outer.closeToolUiPanel}
        focusToolUiPanel={outer.focusToolUiTab}
      >
        {historyRailPortal}
        <div
          ref={chatPageRef}
          style={style}
          className={cn(
            "chat-page relative flex h-full w-full bg-transparent [--chat-main-min:320px] [--chat-dock-gutter:8px] [--chat-column-max:960px] [--chat-column-pad-x:32px] [--chat-column-pad-x-narrow:12px] [--chat-msg-avatar-slot:48px] [--chat-msg-gutter:4px] [--chat-title-color:var(--foreground)] max-md:[--chat-column-pad-x:var(--chat-column-pad-x-narrow)] max-md:[--chat-msg-avatar-slot:36px] max-md:[--chat-msg-gutter:8px]",
            "overflow-visible",
          )}
          data-bottom-dock={
            outer.dockOpen && outer.dockMode === "bottom" ? "true" : undefined
          }
          data-right-dock={outer.rightDockSplit ? "true" : undefined}
        >
          {children}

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
