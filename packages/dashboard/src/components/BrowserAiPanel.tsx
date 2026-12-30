import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Tag, Spin } from "@octop/ui";

import AssistantFrame from "./AssistantFrame/AssistantFrame";
import { useTranslation } from "react-i18next";
import { useAgent } from "../context/AgentContext";
import { useAgentThreadChat } from "../hooks/useAgentThreadChat";
import { request } from "../api/request";
import MessageList from "../pages/Chat/components/MessageList";
import * as chatStore from "../pages/Chat/hooks/chatStore";
import {
  BrowserAiComposerBar,
  BrowserAiContextCard,
  BrowserAiEmptyState,
} from "./BrowserAiViewParts";
import {
  CONFIRM_KEYWORDS,
  END_KEYWORDS,
  getBrowserAiPlaceholder,
  readBrowserAgentId,
  runConfirmSkillWorkflow,
  runEndRecordingWorkflow,
  runLastRecordingReplay,
  runSkillReplayWorkflow,
  saveBrowserAgentId,
  type BrowserAiPanelProps,
  type BrowserAiTabContext,
  type RecordingPhase,
} from "./browserAiWorkflowHelpers";

export type { BrowserAiTabContext };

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
    saveBrowserAgentId(next);
  }, [agentId, agents, activeAgentId]);

  const chooseAgent = (id: string) => {
    setAgentId(id);
    saveBrowserAgentId(id);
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
      await runEndRecordingWorkflow({
        browserRecordingId,
        skillName,
        pendingSkillName,
        setBrowserRecording,
        setBrowserRecordingId,
        setBrowserLastRecordingId,
        setPendingSkillContent,
        setPendingSkillName,
        setPendingSkillRecordingId,
        t,
      });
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
      await runConfirmSkillWorkflow({
        pendingSkillContent,
        pendingSkillName,
        agentId,
        setPendingSkillContent,
        setPendingSkillName,
        setPendingSkillRecordingId,
        setSavedSkillNames,
        t,
      });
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
        await runSkillReplayWorkflow({
          agentId,
          skillKeyword,
          browserLastRecordingId,
          profileId,
          t,
        });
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
      await runLastRecordingReplay({
        browserLastRecordingId,
        profileId,
        t,
      });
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

  const placeholder = useMemo(
    () =>
      getBrowserAiPlaceholder({
        recordingPhase,
        browserRecording,
        pendingSkillContent,
        savedSkillNames,
        t,
      }),
    [recordingPhase, browserRecording, pendingSkillContent, savedSkillNames, t],
  );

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
      <BrowserAiEmptyState agentId={agentId} onChooseAgent={chooseAgent} />,
    );
  }

  return frame(
    <>
      <BrowserAiContextCard
        agentId={agentId}
        onChooseAgent={chooseAgent}
        profileId={profileId}
        currentUrl={currentUrl}
        activeTabUrl={activeTab?.url}
      />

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

      <BrowserAiComposerBar
        inputValue={inputValue}
        setInputValue={setInputValue}
        booting={booting}
        threadId={threadId}
        browserReplayBusy={browserReplayBusy}
        placeholder={placeholder}
        isStreaming={isStreaming}
        inputDisabled={inputDisabled}
        browserRecording={browserRecording}
        recordingPhase={recordingPhase}
        browserLastRecordingId={browserLastRecordingId}
        onCompositionStart={() => {
          imeComposingRef.current = true;
        }}
        onCompositionEnd={() => {
          imeComposingRef.current = false;
        }}
        onPressEnter={handleKeyDown}
        onEndRecording={() => void handleEndRecording()}
        onReplay={() => void handleReplay()}
        onCancelStream={cancelStream}
        onSend={handleSend}
      />
    </>,
  );
}
