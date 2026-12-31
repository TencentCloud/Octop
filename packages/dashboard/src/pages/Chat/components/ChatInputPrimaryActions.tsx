import {
  CircleDot,
  Loader2,
  MessageSquarePlus,
  Mic,
  Play,
  Send,
  Square,
  Wand2,
} from "lucide-react";
import { PromptInputButton, PromptInputSubmit, Tooltip, cn } from "@octop/ui";
import LiveControlButton from "@/components/LiveControl/LiveControlButton";
import ContextWindowRing from "./ContextWindowRing";
import type { ChatInputActionsBarProps } from "./chatInputTypes";

export function ChatInputPrimaryActions({
  outer,
}: {
  outer: ChatInputActionsBarProps;
}) {
  return (
    <div className="chat-input-actions order-3 ml-auto flex shrink-0 items-center gap-1.5 max-md:gap-1">
      {!outer.managed && (
        <ContextWindowRing
          usedTokens={outer.contextUsedTokens}
          usageEstimated={outer.contextUsedTokens == null}
          maxTokens={outer.contextMaxTokens}
          agentId={outer.agentId}
          threadId={outer.threadId}
          selectedConnectors={outer.selectedConnectors}
          isMobile={outer.isMobile}
          decisionSaved={outer.decisionSaved}
          onCompact={outer.onCompact}
          compactDisabled={outer.isStreaming || outer.disabled}
        />
      )}
      {outer.useCompactControls ? (
        <Tooltip title={outer.t("chatWelcome.newChat")} mouseEnterDelay={0.4}>
          <PromptInputButton
            className={outer.NEW_CHAT_BTN_CLASS}
            onClick={outer.onNewChat}
            size="icon"
          >
            <MessageSquarePlus size={16} strokeWidth={1.7} />
          </PromptInputButton>
        </Tooltip>
      ) : (
        <>
          <Tooltip title={outer.t("chatWelcome.newChat")} mouseEnterDelay={0.4}>
            <PromptInputButton
              className={outer.NEW_CHAT_BTN_CLASS}
              onClick={outer.onNewChat}
              size="icon"
            >
              <MessageSquarePlus size={16} strokeWidth={1.7} />
            </PromptInputButton>
          </Tooltip>
          <Tooltip title={outer.t("chat.polish.tooltip")} mouseEnterDelay={0.4}>
            <PromptInputButton
              className={outer.SECONDARY_BTN_CLASS}
              onClick={outer.onPolish}
              size="icon"
              disabled={outer.polishDisabled}
            >
              <Wand2
                size={16}
                strokeWidth={1.7}
                className={outer.polishing ? outer.SPIN_ICON_CLASS : undefined}
              />
            </PromptInputButton>
          </Tooltip>
        </>
      )}
      <Tooltip
        title={
          !outer._sttAvailable
            ? outer.t(
                "voice.sttNotAvailable",
                "此设备不支持语音输入（需要 HTTPS）",
              )
            : outer.voiceHoldToTalk
              ? outer.recording
                ? outer.t("voice.releaseToStop", "松开结束")
                : outer.t("voice.holdToTalk", "按住说话")
              : outer.recording
                ? outer.t("voice.stopRecording", "停止录音")
                : outer.transcribing
                  ? outer.t("voice.transcribing", "识别中…")
                  : outer.t("voice.startRecording", "语音输入")
        }
        mouseEnterDelay={0.4}
      >
        <button
          className={cn(
            outer.SECONDARY_BTN_CLASS,
            (outer.recording || outer.transcribing) &&
              outer.SECONDARY_BTN_ACTIVE_CLASS,
          )}
          type="button"
          disabled={
            outer.disabled || outer.transcribing || !outer._sttAvailable
          }
          onClick={outer.voiceHoldToTalk ? undefined : outer.onToggleVoice}
          onPointerDown={
            outer.voiceHoldToTalk
              ? (event) => {
                  event.preventDefault();
                  outer.handleVoicePressStart();
                }
              : undefined
          }
          onPointerUp={
            outer.voiceHoldToTalk ? outer.handleVoicePressEnd : undefined
          }
          onPointerLeave={
            outer.voiceHoldToTalk ? outer.handleVoicePressEnd : undefined
          }
          onPointerCancel={
            outer.voiceHoldToTalk ? outer.handleVoicePressEnd : undefined
          }
          onContextMenu={
            outer.voiceHoldToTalk
              ? (event) => event.preventDefault()
              : undefined
          }
          style={
            outer.voiceHoldToTalk
              ? { touchAction: "none", userSelect: "none" }
              : undefined
          }
        >
          <Mic size={16} strokeWidth={1.7} />
        </button>
      </Tooltip>
      {(outer.onStartBrowserRecording || outer.onStopBrowserRecording) &&
        (!outer.useCompactControls || outer.browserRecording) && (
          <Tooltip
            title={
              outer.browserRecording
                ? outer.t("browser.recordReplay.stop", "停止浏览器录制")
                : outer.t("browser.recordReplay.start", "开始浏览器录制")
            }
            mouseEnterDelay={0.4}
          >
            <button
              className={cn(
                outer.SECONDARY_BTN_CLASS,
                outer.browserRecording && outer.SECONDARY_BTN_RECORDING_CLASS,
              )}
              type="button"
              disabled={outer.disabled || outer.browserReplayBusy}
              onClick={
                outer.browserRecording
                  ? outer.onStopBrowserRecording
                  : outer.onStartBrowserRecording
              }
            >
              {outer.browserRecording ? (
                <Square size={14} strokeWidth={1.7} />
              ) : (
                <CircleDot size={16} strokeWidth={1.7} />
              )}
            </button>
          </Tooltip>
        )}
      {outer.onReplayBrowserRecording &&
        (!outer.useCompactControls || outer.browserReplayBusy) && (
          <Tooltip
            title={
              outer.browserLastRecordingId
                ? outer.t(
                    "browser.recordReplay.replay",
                    "回放最近一次浏览器录制",
                  )
                : outer.t(
                    "browser.recordReplay.noRecording",
                    "请先完成一次浏览器录制",
                  )
            }
            mouseEnterDelay={0.4}
          >
            <button
              className={cn(
                outer.SECONDARY_BTN_CLASS,
                outer.browserReplayBusy && outer.SECONDARY_BTN_ACTIVE_CLASS,
              )}
              type="button"
              disabled={
                outer.disabled ||
                outer.browserRecording ||
                outer.browserReplayBusy ||
                !outer.browserLastRecordingId
              }
              onClick={outer.onReplayBrowserRecording}
            >
              {outer.browserReplayBusy ? (
                <Loader2
                  size={16}
                  strokeWidth={1.7}
                  className={outer.SPIN_ICON_CLASS}
                />
              ) : (
                <Play size={16} strokeWidth={1.7} />
              )}
            </button>
          </Tooltip>
        )}
      <LiveControlButton
        agentId={!outer.isTeam && !outer.managed ? outer.agentId : null}
        className={outer.SECONDARY_BTN_CLASS}
        disabled={outer.disabled}
      />
      {outer.isStreaming ? (
        outer.canSend ? (
          <Tooltip title={outer.t("chat.queue.action")} mouseEnterDelay={0.4}>
            <PromptInputSubmit
              status="ready"
              className={outer.SEND_BTN_CLASS}
              onClick={outer.onSubmit}
              title={outer.t("chat.queue.action")}
              aria-label={outer.t("chat.queue.action")}
            >
              <Send
                size={15}
                strokeWidth={1.8}
                style={{ transform: "translate(-0.5px, 0.5px)" }}
              />
            </PromptInputSubmit>
          </Tooltip>
        ) : (
          <Tooltip
            title={
              outer.isTeam
                ? outer.t("chat.stopTeamHint", {
                    defaultValue:
                      "停止本轮生成；已开始的成员回复可能仍会继续推送",
                  })
                : outer.t("chat.stop", "Stop")
            }
            mouseEnterDelay={0.4}
          >
            <PromptInputSubmit
              status="streaming"
              className={outer.SEND_BTN_CLASS}
              onClick={outer.onCancel}
              title={
                outer.isTeam
                  ? outer.t("chat.stopTeamHint", {
                      defaultValue:
                        "停止本轮生成；已开始的成员回复可能仍会继续推送",
                    })
                  : outer.t("chat.stop", "Stop")
              }
              aria-label={outer.t("chat.stop", "Stop")}
            >
              <Square size={13} strokeWidth={2} className="!size-[13px]" />
            </PromptInputSubmit>
          </Tooltip>
        )
      ) : (
        <PromptInputSubmit
          status="ready"
          className={outer.SEND_BTN_CLASS}
          onClick={outer.onSubmit}
          disabled={!outer.canSend}
          title={outer.t("chat.send", "Send")}
          aria-label={outer.t("chat.send", "Send")}
        >
          <Send
            size={15}
            strokeWidth={1.8}
            style={{ transform: "translate(-0.5px, 0.5px)" }}
          />
        </PromptInputSubmit>
      )}
    </div>
  );
}
