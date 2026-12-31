import { MessageAction, MessageActions, cn } from "@octop/ui";
import { GitFork, Pencil, RotateCcw, Undo2, Volume2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { formatMessageTime } from "@/utils/formatMessageTime";
import type { ChatMessage } from "../hooks/useChat";
import {
  ASSISTANT_MSG_ACTION_BTN_CLASS,
  CopyButton,
  TurnUsageInfo,
  USER_MSG_ACTION_BTN_CLASS,
} from "./MessageBubbleParts";

interface MessageBubbleMetaRowProps {
  message: ChatMessage;
  receiptText?: string;
  isUser: boolean;
  isEditing: boolean;
  isStreaming: boolean;
  textContent: string;
  speechText: string;
  speakingId: string | null;
  readAloud: boolean;
  showTurnUsage: boolean;
  serverTimezone: string;
  forkDisabled?: boolean;
  forkDisabledHint?: string;
  onEditUserMessage?: (messageId: string, newText: string) => void;
  onStartEdit: () => void;
  onWithdrawSteer?: (messageId: string) => void;
  onSpeak: (id: string, text: string) => void;
  onRegenerate?: (messageId: string) => void;
  onForkAssistantMessage?: (messageId: string) => void;
}

export function MessageBubbleMetaRow({
  message,
  receiptText,
  isUser,
  isEditing,
  isStreaming,
  textContent,
  speechText,
  speakingId,
  readAloud,
  showTurnUsage,
  serverTimezone,
  forkDisabled,
  forkDisabledHint,
  onEditUserMessage,
  onStartEdit,
  onWithdrawSteer,
  onSpeak,
  onRegenerate,
  onForkAssistantMessage,
}: MessageBubbleMetaRowProps) {
  const { t } = useTranslation();
  const editLabel = t(receiptText ? "genui.editRaw" : "common.edit");

  return (
    <div
      className={cn(
        "mt-1.5 flex w-full max-w-full min-w-0 flex-wrap items-center gap-2 px-0 py-0 text-xs font-medium text-muted-foreground opacity-[0.72] transition-[opacity,color] duration-200 group-hover/msg-bubble:opacity-95 group-focus-within/msg-bubble:opacity-95",
        isUser && "flex-nowrap justify-end",
      )}
    >
      {isUser && message.timestamp > 0 && (
        <span className="hidden whitespace-nowrap select-none group-hover/msg-bubble:inline group-focus-within/msg-bubble:inline max-md:inline">
          {formatMessageTime(message.timestamp, serverTimezone)}
        </span>
      )}
      {isUser &&
        !isEditing &&
        (message.content || onEditUserMessage || message.steerPending) && (
          <MessageActions
            className="m-0 flex items-center justify-end gap-1 p-0"
            role="group"
          >
            {message.content ? (
              <CopyButton text={receiptText ?? message.content} />
            ) : null}
            {onWithdrawSteer && message.steerPending ? (
              <MessageAction
                className={USER_MSG_ACTION_BTN_CLASS}
                onClick={() => onWithdrawSteer(message.id)}
                tooltip={t("chat.steer.withdraw")}
                label={t("chat.steer.withdraw")}
              >
                <Undo2 size={13} />
              </MessageAction>
            ) : null}
            {onEditUserMessage ? (
              <MessageAction
                className={USER_MSG_ACTION_BTN_CLASS}
                onClick={onStartEdit}
                tooltip={editLabel}
                label={editLabel}
              >
                <Pencil size={13} />
              </MessageAction>
            ) : null}
          </MessageActions>
        )}
      {!isUser && message.timestamp > 0 && (
        <div className="mt-0 flex max-w-full min-w-0 items-center gap-0.5 px-0 text-xs font-medium text-muted-foreground select-none">
          {!isStreaming && textContent && (
            <CopyButton
              text={textContent}
              className={ASSISTANT_MSG_ACTION_BTN_CLASS}
              iconClassName="size-3.5"
            />
          )}
          {!isStreaming && readAloud && speechText && (
            <MessageAction
              className={cn(
                ASSISTANT_MSG_ACTION_BTN_CLASS,
                speakingId === message.id &&
                  "border-primary! text-primary! opacity-100!",
              )}
              onClick={(e) => {
                e.stopPropagation();
                onSpeak(message.id, textContent);
              }}
              tooltip={t("voice.readAloud", "朗读")}
            >
              <Volume2 className="size-3.5" />
            </MessageAction>
          )}
          {!isStreaming && onRegenerate && (
            <MessageAction
              className={ASSISTANT_MSG_ACTION_BTN_CLASS}
              onClick={() => onRegenerate(message.id)}
              tooltip={t("chat.regenerate", "重新生成")}
            >
              <RotateCcw className="size-3.5" />
            </MessageAction>
          )}
          {!isStreaming && onForkAssistantMessage && (
            <MessageAction
              className={ASSISTANT_MSG_ACTION_BTN_CLASS}
              onClick={() => onForkAssistantMessage(message.id)}
              disabled={forkDisabled}
              tooltip={
                forkDisabled && forkDisabledHint
                  ? forkDisabledHint
                  : t("chat.forkFromHere")
              }
              label={t("chat.forkFromHere")}
            >
              <GitFork className="size-3.5" />
            </MessageAction>
          )}
          {showTurnUsage && <TurnUsageInfo message={message} />}
          <span className="hidden whitespace-nowrap group-hover/msg-bubble:inline group-focus-within/msg-bubble:inline max-md:inline">
            {formatMessageTime(message.timestamp, serverTimezone)}
          </span>
        </div>
      )}
      {!(message.timestamp > 0) && showTurnUsage && (
        <TurnUsageInfo message={message} />
      )}
    </div>
  );
}
