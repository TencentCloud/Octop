import { useCallback, useRef, useState } from "react";
import { Button, Spin, Tooltip } from "@octop/ui";
import { Bot, Send, Square, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { OctopAgent } from "../context/AgentContext";
import AgentSelector from "./AgentSelector";
import { useAgentThreadChat } from "../hooks/useAgentThreadChat";
import MessageList from "../pages/Chat/components/MessageList";

const PANEL_CLASS =
  "box-border flex h-full min-h-0 min-w-0 flex-1 flex-col gap-2.5 overflow-hidden bg-transparent px-4 pt-3 pb-4";
const CONTEXT_LABEL_CLASS = "whitespace-nowrap text-muted-foreground";
const CONTEXT_VALUE_CLASS = "truncate font-mono text-foreground/80";

export interface MobileAiPanelProps {
  activeAgent: OctopAgent | null;
  device: string | null;
  deviceName?: string | null;
  /** True while a Remote Phone stream session is open (agent may use the device). */
  streamActive: boolean;
  onClose: () => void;
  layout?: "right" | "bottom";
}

/**
 * Agent chat side panel for Remote Phone (mirrors Browser AI chrome, phone context).
 */
export default function MobileAiPanel({
  activeAgent,
  device,
  deviceName,
  streamActive,
  onClose,
}: MobileAiPanelProps) {
  const { t } = useTranslation();
  const [inputValue, setInputValue] = useState("");
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const imeComposingRef = useRef(false);

  const agentId = activeAgent?.agent_id ?? null;
  const {
    threadId,
    booting,
    bootError,
    messages,
    isStreaming,
    send,
    cancelStream,
  } = useAgentThreadChat(agentId);

  const handleSend = useCallback(() => {
    const text = inputValue.trim();
    if (!text || isStreaming || !activeAgent) return;
    setInputValue("");
    if (textareaRef.current) textareaRef.current.style.height = "auto";
    send(text);
  }, [activeAgent, inputValue, isStreaming, send]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (e.key !== "Enter" || e.shiftKey) return;
      if (
        imeComposingRef.current ||
        e.nativeEvent.isComposing ||
        e.keyCode === 229
      )
        return;
      e.preventDefault();
      handleSend();
    },
    [handleSend],
  );

  const handleTextareaInput = useCallback(
    (e: React.ChangeEvent<HTMLTextAreaElement>) => {
      setInputValue(e.target.value);
      const el = e.target;
      el.style.height = "auto";
      el.style.height = `${Math.min(el.scrollHeight, 120)}px`;
    },
    [],
  );

  if (!activeAgent) {
    return (
      <div className={PANEL_CLASS}>
        <div>
          <div>
            <Bot size={14} />
            <span>{t("remoteAndroid.ai.title", "AI 助手")}</span>
          </div>
          <Tooltip title={t("common.close", "关闭")}>
            <Button
              type="text"
              size="small"
              icon={<X size={14} />}
              onClick={onClose}
            />
          </Tooltip>
        </div>
        <div className="flex flex-1 flex-col items-center justify-center gap-2.5 px-4 py-6 text-center">
          <Bot size={30} className="text-muted-foreground/70" />
          <div className="text-sm font-semibold text-foreground">
            {t("remoteAndroid.ai.noAgentTitle", "请选择一个 Agent")}
          </div>
          <div className="text-[13px] leading-normal text-muted-foreground">
            {t(
              "remoteAndroid.ai.noAgentDesc",
              "远程手机右侧助手会复用当前 Agent 的对话能力。连接手机后，Agent 即可操作该设备。",
            )}
          </div>
          <div className="mt-3 flex justify-center">
            <AgentSelector variant="select" showLabel={false} />
          </div>
        </div>
      </div>
    );
  }

  const none = t("remoteAndroid.infoNone", "—");

  return (
    <div className={PANEL_CLASS}>
      <div>
        <div>
          <Bot size={14} />
          <span>{t("remoteAndroid.ai.title", "AI 助手")}</span>
        </div>
        <div>
          <Tooltip title={t("common.close", "关闭")}>
            <Button
              type="text"
              size="small"
              icon={<X size={14} />}
              onClick={onClose}
            />
          </Tooltip>
        </div>
      </div>

      <div className="shrink-0 rounded-[10px] bg-muted/60 px-2.5 pt-2.25 pb-2.5">
        <div className="mb-1.5 flex items-center gap-2 [&>div]:min-w-0 [&>div]:flex-1">
          <span className={CONTEXT_LABEL_CLASS}>
            {t("remoteAndroid.ai.expert", "专家")}
          </span>
          <AgentSelector variant="select" showLabel={false} />
        </div>
        <div className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 text-[11px]">
          <span className={CONTEXT_LABEL_CLASS}>
            {t("remoteAndroid.ai.device", "设备")}
          </span>
          <span
            className={CONTEXT_VALUE_CLASS}
            title={deviceName || device || undefined}
          >
            {deviceName || device || none}
          </span>
          <span className={CONTEXT_LABEL_CLASS}>
            {t("remoteAndroid.ai.serial", "序列号")}
          </span>
          <span className={CONTEXT_VALUE_CLASS}>{device || none}</span>
          <span className={CONTEXT_LABEL_CLASS}>
            {t("remoteAndroid.ai.session", "会话")}
          </span>
          <span className={CONTEXT_VALUE_CLASS}>
            {streamActive
              ? t("remoteAndroid.ai.sessionActive", "已连接（Agent 可用）")
              : t("remoteAndroid.ai.sessionIdle", "未连接")}
          </span>
        </div>
      </div>

      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden [&_.messageList]:pt-2 [&_.messageList]:pb-3 [&_.messageListInner]:max-w-full [&_.messageListInner]:min-w-0 [&_.messageListInner]:px-2">
        {booting ? (
          <div className="flex flex-1 items-center justify-center p-4 text-xs text-muted-foreground">
            <Spin size="small" />
          </div>
        ) : bootError ? (
          <div className="flex flex-1 items-center justify-center p-4 text-center text-xs text-destructive">
            {bootError}
          </div>
        ) : (
          <MessageList
            messages={messages}
            isStreaming={isStreaming}
            sessionKey={threadId ?? undefined}
          />
        )}
      </div>

      <div>
        <div>
          <textarea
            ref={textareaRef}
            value={inputValue}
            onCompositionStart={() => {
              imeComposingRef.current = true;
            }}
            onCompositionEnd={() => {
              imeComposingRef.current = false;
            }}
            onChange={handleTextareaInput}
            onKeyDown={handleKeyDown}
            placeholder={t(
              "remoteAndroid.ai.inputPlaceholder",
              "让 Agent 在手机上操作，或询问当前屏幕…",
            )}
            rows={1}
            disabled={isStreaming || booting}
          />
          <button
            type="button"
            disabled={isStreaming ? booting : !inputValue.trim() || booting}
            onClick={isStreaming ? cancelStream : handleSend}
            title={
              isStreaming
                ? t("chat.stop", "停止")
                : t("terminal.ai.send", "发送")
            }
          >
            {isStreaming ? <Square size={16} /> : <Send size={16} />}
          </button>
        </div>
      </div>
    </div>
  );
}
