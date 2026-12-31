import type { KeyboardEvent } from "react";
import { Button, Input, Tooltip } from "@octop/ui";
import { Bot, Loader2, Play, Send, Square } from "lucide-react";
import { useTranslation } from "react-i18next";
import AgentSelector from "../components/AgentSelector";
import type { RecordingPhase } from "./browserAiWorkflowHelpers";

export function BrowserAiEmptyState({
  agentId,
  onChooseAgent,
}: {
  agentId: string | null;
  onChooseAgent: (id: string) => void;
}) {
  const { t } = useTranslation();

  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-2.5 px-4 py-6 text-center">
      <Bot size={30} className="text-muted-foreground/70" />
      <div className="text-sm font-semibold text-foreground">
        {t("remoteBrowser.ai.noAgentTitle", "请选择一个 Agent")}
      </div>
      <div className="text-[13px] leading-normal text-muted-foreground">
        {t(
          "remoteBrowser.ai.noAgentDesc",
          "这里的专家和对话只属于浏览器，不会改到其他页签。",
        )}
      </div>
      <div className="mt-3 flex justify-center">
        <AgentSelector
          variant="select"
          showLabel={false}
          value={agentId}
          onChange={onChooseAgent}
        />
      </div>
    </div>
  );
}

export function BrowserAiContextCard({
  agentId,
  onChooseAgent,
  profileId,
  currentUrl,
  activeTabUrl,
}: {
  agentId: string | null;
  onChooseAgent: (id: string) => void;
  profileId?: string | null;
  currentUrl: string;
  activeTabUrl?: string;
}) {
  const { t } = useTranslation();

  return (
    <div className="shrink-0 rounded-[10px] bg-muted/60 px-2.5 pt-2.25 pb-2.5">
      <div className="mb-1.5 flex items-center gap-2 [&>div]:min-w-0 [&>div]:flex-1">
        <span className="text-[11px] whitespace-nowrap text-muted-foreground">
          {t("remoteBrowser.ai.expert", "专家")}
        </span>
        <AgentSelector
          variant="select"
          showLabel={false}
          value={agentId}
          onChange={onChooseAgent}
        />
      </div>
      <div className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 text-[11px]">
        <span className="whitespace-nowrap text-muted-foreground">
          {t("remoteBrowser.ai.profile", "Profile")}
        </span>
        <span className="truncate font-mono text-foreground/80">
          {profileId || "default"}
        </span>
        <span className="whitespace-nowrap text-muted-foreground">
          {t("remoteBrowser.ai.currentUrl", "当前网页")}
        </span>
        <span
          className="truncate font-mono text-foreground/80"
          title={currentUrl || activeTabUrl}
        >
          {currentUrl || activeTabUrl || "about:blank"}
        </span>
      </div>
    </div>
  );
}

export function BrowserAiComposerBar({
  inputValue,
  setInputValue,
  booting,
  threadId,
  browserReplayBusy,
  placeholder,
  isStreaming,
  inputDisabled,
  browserRecording,
  recordingPhase,
  browserLastRecordingId,
  onCompositionStart,
  onCompositionEnd,
  onPressEnter,
  onEndRecording,
  onReplay,
  onCancelStream,
  onSend,
}: {
  inputValue: string;
  setInputValue: (value: string) => void;
  booting: boolean;
  threadId: string | null;
  browserReplayBusy: boolean;
  placeholder: string;
  isStreaming: boolean;
  inputDisabled: boolean;
  browserRecording: boolean;
  recordingPhase: RecordingPhase;
  browserLastRecordingId: string | null;
  onCompositionStart: () => void;
  onCompositionEnd: () => void;
  onPressEnter: (e: KeyboardEvent<HTMLTextAreaElement>) => void;
  onEndRecording: () => void;
  onReplay: () => void;
  onCancelStream: () => void;
  onSend: () => void;
}) {
  const { t } = useTranslation();

  return (
    <div className="flex flex-none flex-col gap-1.5 border-t border-border/60 pt-2.5">
      <Input.TextArea
        autoSize={{ minRows: 2, maxRows: 5 }}
        value={inputValue}
        disabled={booting || !threadId || browserReplayBusy}
        placeholder={placeholder}
        onChange={(event) => setInputValue(event.target.value)}
        onCompositionStart={onCompositionStart}
        onCompositionEnd={onCompositionEnd}
        onPressEnter={onPressEnter}
      />
      <div className="flex items-center justify-between gap-2">
        <span className="flex min-w-0 flex-1 items-center gap-2">
          {browserRecording && recordingPhase === "recording" && (
            <Tooltip title={t("browser.recordReplay.stop", "停止浏览器录制")}>
              <button
                type="button"
                className="inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-destructive bg-muted/60 text-destructive transition-all duration-150 hover:enabled:bg-destructive/8 disabled:cursor-not-allowed disabled:opacity-45"
                onClick={onEndRecording}
              >
                <Square size={14} />
              </button>
            </Tooltip>
          )}
          {!browserRecording &&
            browserLastRecordingId &&
            !browserReplayBusy && (
              <Tooltip
                title={t(
                  "browser.recordReplay.replay",
                  "回放最近一次浏览器录制",
                )}
              >
                <button
                  type="button"
                  className="inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-border bg-muted/60 text-foreground/80 transition-all duration-150 hover:enabled:bg-muted hover:enabled:text-foreground disabled:cursor-not-allowed disabled:opacity-45"
                  disabled={isStreaming}
                  onClick={onReplay}
                >
                  <Play size={14} />
                </button>
              </Tooltip>
            )}
          {browserReplayBusy && <Loader2 size={14} className="animate-spin" />}
          <span className="min-w-0 text-[11px] opacity-50">
            {t("chat.composerHint")}
          </span>
        </span>
        {isStreaming ? (
          <Button
            size="small"
            danger
            icon={<Square size={13} />}
            disabled={booting || !threadId}
            onClick={onCancelStream}
          >
            {t("chat.stop")}
          </Button>
        ) : (
          <Button
            size="small"
            type="primary"
            icon={<Send size={13} />}
            disabled={!inputValue.trim() || inputDisabled}
            onClick={onSend}
          >
            {t("chat.send")}
          </Button>
        )}
      </div>
    </div>
  );
}
