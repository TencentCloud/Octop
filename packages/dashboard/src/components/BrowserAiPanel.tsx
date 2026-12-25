import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Button, Input, Tooltip, Tag, Spin } from "@octop/ui";
import { message as antMessage } from "@/utils/message";

import { Bot, Square, Play, Loader2, Send } from "lucide-react";
import AssistantFrame, {
  type AssistantPlacement,
} from "./AssistantFrame/AssistantFrame";
import { useTranslation } from "react-i18next";
import { useAgent } from "../context/AgentContext";
import AgentSelector from "../components/AgentSelector";
import { useAgentThreadChat } from "../hooks/useAgentThreadChat";
import { browserApi } from "../api/modules/browser";
import { request } from "../api/request";
import MessageList from "../pages/Chat/components/MessageList";
import * as chatStore from "../pages/Chat/hooks/chatStore";

export interface BrowserAiTabContext {
  id: number | string;
  url: string;
  title: string;
  active: boolean;
}

const BROWSER_AI_AGENT_KEY = "octop:remote-browser:ai-agent";

function readBrowserAgentId(): string | null {
  try {
    return localStorage.getItem(BROWSER_AI_AGENT_KEY);
  } catch {
    return null;
  }
}

interface BrowserAiPanelProps {
  tabs: BrowserAiTabContext[];
  currentUrl: string;
  profileId?: string | null;
  onClose: () => void;
  placement: AssistantPlacement;
  placementLocked?: boolean;
  onPlacementChange: (placement: AssistantPlacement) => void;
  /** 工作台切走时收起窗口，会话仍留在这个面板里。 */
  hidden?: boolean;
  /** Skill recording state from parent (RemoteBrowserPage) */
  browserRecording?: boolean;
  browserRecordingId?: string | null;
  browserLastRecordingId?: string | null;
  setBrowserRecording?: (v: boolean) => void;
  setBrowserRecordingId?: (v: string | null) => void;
  setBrowserLastRecordingId?: (v: string | null) => void;
  /** Skill name (task objective) — used as the trigger keyword */
  skillName?: string;
  /** Callback in parent to persist the skill name when user sets it in chat */
  onSkillNameSet?: (name: string) => void;
  /** Whether a browser session is currently active */
  browserSessionActive?: boolean;
  /** Whether a browser session is currently being started */
  browserStarting?: boolean;
  /** Callback to start a browser session */
  onStartBrowser?: () => void;
}

// Keywords that trigger "stop recording and generate skill"
const END_KEYWORDS = ["结束", "end", "stop recording", "结束录制"];

// Keywords that trigger "confirm and apply skill"
const CONFIRM_KEYWORDS = ["确认", "confirm", "ok", "确认应用", "apply"];

type RecordingPhase =
  | "idle"
  | "awaitObjective"
  | "awaitDescription"
  | "recording";

export default function BrowserAiPanel({
  tabs,
  currentUrl,
  profileId,
  onClose,
  placement,
  placementLocked = false,
  onPlacementChange,
  hidden = false,
  browserRecording = false,
  browserRecordingId = null,
  browserLastRecordingId = null,
  setBrowserRecording,
  setBrowserRecordingId,
  setBrowserLastRecordingId,
  skillName = "",
  onSkillNameSet,
}: BrowserAiPanelProps) {
  const { t } = useTranslation();
  const [inputValue, setInputValue] = useState("");
  const [browserReplayBusy, setBrowserReplayBusy] = useState(false);
  const [pendingSkillContent, setPendingSkillContent] = useState<string | null>(
    null,
  );
  const [pendingSkillName, setPendingSkillName] = useState<string | null>(null);
  const [, setPendingSkillRecordingId] = useState<string | null>(null);
  const workflowBusyRef = useRef(false);
  const imeComposingRef = useRef(false);

  // Recording workflow phase
  const [recordingPhase, setRecordingPhase] = useState<RecordingPhase>("idle");
  const recordingTag =
    browserRecording && recordingPhase !== "idle" ? (
      <Tag color="red" className="ml-2 text-[11px]">
        ● REC{" "}
        {skillName && recordingPhase === "recording" ? `— ${skillName}` : ""}
      </Tag>
    ) : null;

  // Saved skill names for keyword-trigger replay
  const [savedSkillNames, setSavedSkillNames] = useState<string[]>([]);

  const { agents, activeAgentId } = useAgent((state) => ({
    agents: state.agents,
    activeAgentId: state.activeAgentId,
  }));
  const [agentId, setAgentId] = useState<string | null>(readBrowserAgentId);
  const activeAgent =
    agents.find((agent) => agent.agent_id === agentId) ?? null;
  const activeTab = useMemo(() => tabs.find((tab) => tab.active), [tabs]);

  useEffect(() => {
    if (agentId && agents.some((agent) => agent.agent_id === agentId)) return;
    if (!agents.length) return;
    const fromGlobal =
      activeAgentId && agents.some((agent) => agent.agent_id === activeAgentId)
        ? activeAgentId
        : null;
    const next = fromGlobal ?? agents[0].agent_id;
    setAgentId(next);
    try {
      localStorage.setItem(BROWSER_AI_AGENT_KEY, next);
    } catch {
      /* 忽略写入失败 */
    }
  }, [agentId, agents, activeAgentId]);

  const chooseAgent = (id: string) => {
    setAgentId(id);
    try {
      localStorage.setItem(BROWSER_AI_AGENT_KEY, id);
    } catch {
      /* 忽略写入失败 */
    }
  };

  // Load saved skill names from API on mount / agent change
  useEffect(() => {
    if (!agentId) {
      setSavedSkillNames([]);
      return;
    }
    void (async () => {
      try {
        const skills = await request<{ slug: string; name: string }[]>(
          `/agents/${agentId}/skills`,
        );
        if (Array.isArray(skills)) {
          setSavedSkillNames(skills.map((s) => s.slug ?? s.name));
        }
      } catch {
        // Non-critical
      }
    })();
  }, [agentId]);

  const {
    threadId,
    booting,
    bootError,
    messages,
    isStreaming,
    send,
    cancelStream,
  } = useAgentThreadChat(agentId, { pinKey: "octop:remote-browser:ai-thread" });

  // When browserRecording transitions, sync phase
  useEffect(() => {
    if (browserRecording && recordingPhase === "idle") {
      setRecordingPhase("awaitObjective");
    }
    if (!browserRecording && recordingPhase !== "idle") {
      setRecordingPhase("idle");
    }
  }, [browserRecording, recordingPhase]);

  // --- Skill recording workflow ---
  const isEndRecordingCommand = useCallback(
    (text: string): boolean => {
      const normalized = text.trim().toLowerCase();
      return (
        browserRecording &&
        recordingPhase === "recording" &&
        END_KEYWORDS.some((kw) => normalized === kw.toLowerCase())
      );
    },
    [browserRecording, recordingPhase],
  );

  const isConfirmSkillCommand = useCallback(
    (text: string): boolean => {
      const normalized = text.trim().toLowerCase();
      return (
        !!pendingSkillContent &&
        CONFIRM_KEYWORDS.some((kw) => normalized === kw.toLowerCase())
      );
    },
    [pendingSkillContent],
  );

  const isSkillTriggerCommand = useCallback(
    (text: string): boolean => {
      const trimmed = text.trim();
      return (
        !browserRecording &&
        !pendingSkillContent &&
        savedSkillNames.some(
          (name) => name.toLowerCase() === trimmed.toLowerCase(),
        )
      );
    },
    [browserRecording, pendingSkillContent, savedSkillNames],
  );

  const handleObjectiveInput = useCallback(
    (text: string) => {
      const objective = text.trim();
      if (!objective) return;
      setInputValue("");
      setPendingSkillName(objective);
      if (onSkillNameSet) onSkillNameSet(objective);
      setRecordingPhase("awaitDescription");
      chatStore.appendPushMessage(
        t("remoteBrowser.ai.objectiveSet", { objective }),
      );
    },
    [onSkillNameSet, t],
  );

  const handleDescriptionInput = useCallback(
    (text: string) => {
      const description = text.trim();
      setInputValue("");
      setRecordingPhase("recording");
      send(description);
    },
    [send],
  );

  const handleEndRecording = useCallback(async () => {
    if (workflowBusyRef.current) return;
    workflowBusyRef.current = true;
    try {
      const effectiveSkillName =
        skillName || pendingSkillName || "browser-skill";
      const data = await browserApi.stopAndGenerateSkill({
        recordingId: browserRecordingId,
        name: effectiveSkillName,
        generateSteps: true,
      });
      const recordingId = data.recordingId ?? browserRecordingId;
      if (setBrowserRecording) setBrowserRecording(false);
      if (setBrowserRecordingId) setBrowserRecordingId(null);
      if (recordingId && setBrowserLastRecordingId)
        setBrowserLastRecordingId(recordingId);

      if (data.skillContent) {
        setPendingSkillContent(data.skillContent);
        setPendingSkillName(effectiveSkillName);
        setPendingSkillRecordingId(recordingId ?? null);

        const previewLines = data.skillContent.split("\n").slice(0, 20);
        const previewText = previewLines.join("\n");
        const truncationNotice =
          data.skillContent.split("\n").length > 20
            ? t("skillRecord.previewTruncation", {
                lines: data.skillContent.split("\n").length,
              })
            : "";
        chatStore.appendPushMessage(
          t("remoteBrowser.ai.previewMessage", {
            steps: data.steps ?? 0,
            name: effectiveSkillName,
            preview: previewText,
            truncation: truncationNotice,
          }),
        );
      } else {
        chatStore.appendPushMessage(
          t("remoteBrowser.ai.previewNoScript", { steps: data.steps ?? 0 }),
        );
      }
      antMessage.success(
        t("skillRecord.recordingStopped", { steps: data.steps ?? 0 }),
      );
    } catch (err) {
      antMessage.error(
        err instanceof Error
          ? err.message
          : t("skillRecord.stopFailed", "停止录制失败"),
      );
    } finally {
      workflowBusyRef.current = false;
    }
  }, [
    browserRecordingId,
    skillName,
    pendingSkillName,
    setBrowserRecording,
    setBrowserRecordingId,
    setBrowserLastRecordingId,
    t,
  ]);

  const handleConfirmSkill = useCallback(async () => {
    if (
      !pendingSkillContent ||
      !pendingSkillName ||
      !agentId ||
      workflowBusyRef.current
    )
      return;
    workflowBusyRef.current = true;
    try {
      const result = await request<{
        slug: string;
        name: string;
        enabled: boolean;
      }>(`/agents/${agentId}/skills`, {
        method: "POST",
        body: JSON.stringify({
          name: pendingSkillName,
          content: pendingSkillContent,
        }),
      });
      const finalName = result.slug || result.name || pendingSkillName;
      setPendingSkillContent(null);
      setPendingSkillName(null);
      setPendingSkillRecordingId(null);
      setSavedSkillNames((prev) =>
        prev.includes(finalName) ? prev : [...prev, finalName],
      );
      chatStore.appendPushMessage(
        t("remoteBrowser.ai.skillAppliedMessage", { name: finalName }),
      );
      antMessage.success(t("skillRecord.skillApplied", { name: finalName }));
    } catch (err) {
      antMessage.error(
        err instanceof Error
          ? err.message
          : t("skillRecord.applyFailed", "应用技能失败"),
      );
    } finally {
      workflowBusyRef.current = false;
    }
  }, [pendingSkillContent, pendingSkillName, agentId, t]);

  const handleSkillReplay = useCallback(
    async (skillKeyword: string) => {
      if (workflowBusyRef.current) return;
      workflowBusyRef.current = true;
      setBrowserReplayBusy(true);
      try {
        const skillDetail = await request<{ body: string; raw: string }>(
          `/agents/${agentId}/skills/${encodeURIComponent(skillKeyword)}`,
        );
        const rawContent = skillDetail.raw || skillDetail.body || "";
        const recordingIdMatch = rawContent.match(
          /recording[_\s-]*id[:\s]*`?([a-zA-Z0-9_-]+)`?/i,
        );
        const recordingId = recordingIdMatch?.[1] ?? browserLastRecordingId;
        if (!recordingId) {
          chatStore.appendPushMessage(
            t("remoteBrowser.ai.noRecordingFound", { name: skillKeyword }),
          );
          antMessage.error(
            t("remoteBrowser.ai.recordingNotFound", "找不到录制记录"),
          );
          return;
        }
        const data = await browserApi.replayRecording({
          recordingId,
          profile: `${profileId || "default"}-replay`,
        });
        if (data.status === "passed") {
          antMessage.success(
            t("browser.recordReplay.replayPassed", "回放完成"),
          );
          chatStore.appendPushMessage(
            t("remoteBrowser.ai.replayDone", { name: skillKeyword }),
          );
        } else {
          const globalError = data.error || "";
          const failedSteps = (data.steps || [])
            .filter((s) => s.status === "failed")
            .map((s) =>
              t("remoteBrowser.ai.stepLine", {
                id: s.id,
                kind: s.kind,
                error: s.error || t("remoteBrowser.ai.stepFailed", "执行失败"),
              }),
            );
          const detailMsg =
            globalError ||
            (failedSteps.length > 0 ? failedSteps.join("\n") : "") ||
            t("browser.recordReplay.replayFailed", "回放失败");
          antMessage.error(detailMsg);
          chatStore.appendPushMessage(
            t("remoteBrowser.ai.replayFailedDetail", {
              name: skillKeyword,
              detail: detailMsg,
            }),
          );
        }
      } catch (err) {
        antMessage.error(
          err instanceof Error
            ? err.message
            : t("browser.recordReplay.replayFailed", "回放失败"),
        );
        chatStore.appendPushMessage(
          t("remoteBrowser.ai.replayError", {
            error:
              err instanceof Error
                ? err.message
                : t("remoteBrowser.ai.unknownError", "未知错误"),
          }),
        );
      } finally {
        workflowBusyRef.current = false;
        setBrowserReplayBusy(false);
      }
    },
    [agentId, browserLastRecordingId, profileId, t],
  );

  const handleReplay = useCallback(async () => {
    if (!browserLastRecordingId || browserRecording || browserReplayBusy)
      return;
    setBrowserReplayBusy(true);
    try {
      const data = await browserApi.replayRecording({
        recordingId: browserLastRecordingId!,
        profile: `${profileId || "default"}-replay`,
      });
      if (data.status === "passed") {
        antMessage.success(t("browser.recordReplay.replayPassed", "回放完成"));
        chatStore.appendPushMessage(t("remoteBrowser.ai.replayComplete"));
      } else {
        antMessage.error(
          data.error || t("browser.recordReplay.replayFailed", "回放失败"),
        );
        chatStore.appendPushMessage(
          t("remoteBrowser.ai.replayFailedSimple", {
            error: data.error || t("remoteBrowser.ai.unknownError", "未知错误"),
          }),
        );
      }
    } catch (err) {
      antMessage.error(
        err instanceof Error
          ? err.message
          : t("browser.recordReplay.replayFailed", "回放失败"),
      );
    } finally {
      setBrowserReplayBusy(false);
    }
  }, [
    browserLastRecordingId,
    browserRecording,
    browserReplayBusy,
    profileId,
    t,
  ]);

  // --- Intercept user messages based on recording phase ---
  const handleSend = useCallback(() => {
    const text = inputValue.trim();
    if (!text || isStreaming || !activeAgent) return;
    setInputValue("");

    if (recordingPhase === "awaitObjective") {
      void handleObjectiveInput(text);
      return;
    }
    if (recordingPhase === "awaitDescription") {
      void handleDescriptionInput(text);
      return;
    }
    if (isEndRecordingCommand(text)) {
      void handleEndRecording();
      return;
    }
    if (isConfirmSkillCommand(text)) {
      void handleConfirmSkill();
      return;
    }
    if (isSkillTriggerCommand(text)) {
      chatStore.appendPushMessage(
        t("remoteBrowser.ai.replayingSkill", { text }),
      );
      void handleSkillReplay(text);
      return;
    }
    send(text);
  }, [
    activeAgent,
    inputValue,
    isStreaming,
    send,
    recordingPhase,
    isEndRecordingCommand,
    isConfirmSkillCommand,
    isSkillTriggerCommand,
    handleObjectiveInput,
    handleDescriptionInput,
    handleEndRecording,
    handleConfirmSkill,
    handleSkillReplay,
    t,
  ]);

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

  // When recording is active and agent stream just finished, append reminder
  const prevStreamingRef = useRef(false);
  useEffect(() => {
    const wasStreaming = prevStreamingRef.current;
    prevStreamingRef.current = isStreaming;
    if (
      wasStreaming &&
      !isStreaming &&
      browserRecording &&
      recordingPhase === "recording" &&
      messages.length > 0 &&
      !workflowBusyRef.current
    ) {
      chatStore.appendPushMessage(t("remoteBrowser.ai.recordingHint"));
    }
  }, [isStreaming, browserRecording, recordingPhase, messages.length, t]);

  const inputDisabled =
    isStreaming || booting || !threadId || browserReplayBusy;

  // Dynamic placeholder
  const placeholder = useMemo(() => {
    if (recordingPhase === "awaitObjective") {
      return t(
        "remoteBrowser.ai.objectivePlaceholder",
        "请输入任务目标（将作为技能名称和触发关键词）",
      );
    }
    if (recordingPhase === "awaitDescription") {
      return t(
        "remoteBrowser.ai.descriptionPlaceholder",
        "请描述你想让AI在浏览器中执行的操作...",
      );
    }
    if (browserRecording) {
      return t(
        "remoteBrowser.ai.recordingPlaceholder",
        '录制进行中...输入"结束"停止录制',
      );
    }
    if (pendingSkillContent) {
      return t(
        "remoteBrowser.ai.confirmPlaceholder",
        '输入"确认"应用技能，或继续对话',
      );
    }
    if (savedSkillNames.length > 0) {
      return t(
        "remoteBrowser.ai.placeholderWithSkills",
        `输入技能名触发回放，或继续对话`,
      );
    }
    return t(
      "remoteBrowser.ai.inputPlaceholder",
      "问问当前网页或让 AI 继续操作浏览器...",
    );
  }, [
    recordingPhase,
    browserRecording,
    pendingSkillContent,
    savedSkillNames,
    t,
  ]);

  // No agent → show empty state
  const frame = (content: React.ReactNode) => (
    <AssistantFrame
      placement={placement}
      onPlacementChange={onPlacementChange}
      placementKey="octop:remote-browser:ai-placement"
      storageKey="octop:remote-browser:ai"
      legacySize={{
        widthKey: "octop:remote-browser:ai-panel-width",
        heightKey: "octop:remote-browser:ai-panel-height",
      }}
      dock="inline"
      defaultDockWidth={400}
      placementLocked={placementLocked}
      hidden={hidden}
      title={t("remoteBrowser.ai.title", "AI 助手")}
      headerExtra={recordingTag}
      onClose={onClose}
    >
      <div className="box-border flex h-full min-h-0 min-w-0 flex-1 flex-col gap-2.5 overflow-hidden bg-transparent px-4 pt-3 pb-4">
        {content}
      </div>
    </AssistantFrame>
  );

  if (!activeAgent) {
    return frame(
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
            onChange={chooseAgent}
          />
        </div>
      </div>,
    );
  }

  return frame(
    <>
      <div className="shrink-0 rounded-[10px] bg-muted/60 px-2.5 pt-2.25 pb-2.5">
        <div className="mb-1.5 flex items-center gap-2 [&>div]:min-w-0 [&>div]:flex-1">
          <span className="text-[11px] whitespace-nowrap text-muted-foreground">
            {t("remoteBrowser.ai.expert", "专家")}
          </span>
          <AgentSelector
            variant="select"
            showLabel={false}
            value={agentId}
            onChange={chooseAgent}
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
            title={currentUrl || activeTab?.url}
          >
            {currentUrl || activeTab?.url || "about:blank"}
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

      <div className="flex flex-none flex-col gap-1.5 border-t border-border/60 pt-2.5">
        <Input.TextArea
          autoSize={{ minRows: 2, maxRows: 5 }}
          value={inputValue}
          disabled={booting || !threadId || browserReplayBusy}
          placeholder={placeholder}
          onChange={(event) => setInputValue(event.target.value)}
          onCompositionStart={() => {
            imeComposingRef.current = true;
          }}
          onCompositionEnd={() => {
            imeComposingRef.current = false;
          }}
          onPressEnter={handleKeyDown}
        />
        <div className="flex items-center justify-between gap-2">
          <span className="flex min-w-0 flex-1 items-center gap-2">
            {browserRecording && recordingPhase === "recording" && (
              <Tooltip title={t("browser.recordReplay.stop", "停止浏览器录制")}>
                <button
                  type="button"
                  className="inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-destructive bg-muted/60 text-destructive transition-all duration-150 hover:enabled:bg-destructive/8 disabled:cursor-not-allowed disabled:opacity-45"
                  onClick={handleEndRecording}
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
                    onClick={handleReplay}
                  >
                    <Play size={14} />
                  </button>
                </Tooltip>
              )}
            {browserReplayBusy && (
              <Loader2 size={14} className="animate-spin" />
            )}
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
              onClick={cancelStream}
            >
              {t("chat.stop")}
            </Button>
          ) : (
            <Button
              size="small"
              type="primary"
              icon={<Send size={13} />}
              disabled={!inputValue.trim() || inputDisabled}
              onClick={handleSend}
            >
              {t("chat.send")}
            </Button>
          )}
        </div>
      </div>
    </>,
  );
}
