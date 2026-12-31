import { useTranslation } from "react-i18next";
import { useToolMessageByCallId } from "../hooks/useToolMessageByCallId";
import { ToolDetailsInline } from "./MessageBubble";

interface ChatDockToolUiContentProps {
  threadId: string | null;
  callId: string;
  agentId: string;
  isStreamingTurn: boolean;
}

export default function ChatDockToolUiContent({
  threadId,
  callId,
  agentId,
  isStreamingTurn,
}: ChatDockToolUiContentProps) {
  const { t } = useTranslation();
  const message = useToolMessageByCallId(threadId, callId);

  if (!message?.toolData) {
    return (
      <div className="flex flex-1 min-h-0 items-center justify-center p-6 text-center text-[13px] text-muted-foreground">
        {t(
          "chat.dockToolUiMissing",
          "Tool result is no longer available in this conversation.",
        )}
      </div>
    );
  }

  const isStreaming = message.status === "streaming" && isStreamingTurn;

  return (
    <div className="chat-dock-tool-ui-body box-border flex-1 min-h-0 min-w-0 w-full overflow-auto p-3">
      <ToolDetailsInline
        toolData={message.toolData}
        isStreaming={isStreaming}
        agentId={agentId}
        forceInline
      />
    </div>
  );
}
