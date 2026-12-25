import {
  useState,
  useRef,
  useCallback,
  useEffect,
  useMemo,
  forwardRef,
  useImperativeHandle,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import { App } from "@octop/ui";
import { useIsMobile } from "@/hooks/useIsMobile";
import { isPwaDisplay, needsComposerVisualViewportFix } from "@/hooks/viewport";
import { useKeepInVisualViewport } from "@/hooks/useKeepInVisualViewport";
import { useSlashCommands } from "@/hooks/useSlashCommands";
import type { ChatAttachment } from "../hooks/useChat";
import type { AcpSessionMode } from "@/api/modules/acp";
import type { UserPreferences } from "@/api/modules/preferences";
import type { ResolvedModel } from "@/api/types";
import type { KnowledgeBase } from "@/api/modules/knowledgeBases";
import type { SkillSpec } from "../../Agent/Skills/useSkills";
import type { ChatAgentOption } from "./ExpertAgentAvatar";
import type { AgentSubagentSummary } from "@/api/modules/subagents";
import { useVoiceInput } from "@/hooks/useVoiceInput";
import { useChatAttachments } from "../hooks/useChatAttachments";
import { onSteerRestore } from "../hooks/chatStore";
import { useSlashMentionInput } from "../hooks/useSlashMentionInput";
import { toggleExpertMention } from "../utils/expertMention";
import {
  insertSkillSlash,
  parseSkillSlugsInText,
  type SkillTokenRef,
} from "../utils/skillSlash";
import { useSkillDisplayName } from "../../Agent/Skills/skillDisplayNames";
import {
  consumePendingPrefillAttachments,
  readInputDraft,
  writeInputDraft,
} from "../hooks/chatStore";
import type {
  EnqueueChatItemInput,
  QueuedChatItem,
} from "../hooks/useChatMessageQueue";
import type { HitlSessionPolicy } from "@/utils/hitlSessionPolicy";
import { useChatInputSubmit } from "./useChatInputSubmit";
import { ChatInputBody } from "./ChatInputBody";

/** Imperative handle exposed via ref for programmatic text injection. */
export interface ChatInputHandle {
  setPrefillText: (text: string) => void;
  setPrefillComposer: (text: string, attachments?: ChatAttachment[]) => void;
  focusComposer: () => void;
}

interface ChatInputProps {
  onSend: (text: string, attachments?: ChatAttachment[]) => void;
  /** Queue a message while the current turn is still streaming. */
  onQueue?: (item: EnqueueChatItemInput) => "ok" | "empty" | "full";
  queuedItems?: QueuedChatItem[];
  onRemoveQueued?: (id: string) => void;
  onReclaimQueued?: (id: string) => QueuedChatItem | null;
  /** Commit a local queued draft as a mid-turn steer (chip-row ↑ Steer). */
  onSteerQueued?: (id: string) => void;
  onCancel: () => void;
  onNewChat: () => void;
  onUserInput?: () => void;
  onComposerFocus?: () => void;
  browserRecording?: boolean;
  browserReplayBusy?: boolean;
  browserLastRecordingId?: string | null;
  onStartBrowserRecording?: () => void;
  onStopBrowserRecording?: () => void;
  onReplayBrowserRecording?: () => void;
  isStreaming: boolean;
  /**
   * Team members are still producing. Queue the next message instead of
   * starting another host turn on top of them.
   */
  holdSend?: boolean;
  /** Team room: the host turn itself can still be interrupted while it is the only speaker. */
  isTeam?: boolean;
  disabled?: boolean;
  /** Pre-fill the input with this text on mount (e.g. navigated from another page). */
  initialText?: string;
  /** Called when the composer is cleared after a successful send/queue. */
  onComposerCleared?: () => void;
  availableModels?: ResolvedModel[];
  selectedModel?: string | null;
  onModelChange?: (model: string | null) => void;
  reasoningMode?: "auto" | "enabled" | "disabled";
  reasoningEffort?: string | null;
  modelReasoning?: UserPreferences["model_reasoning"];
  onModelReasoningChange?: (
    modelReasoning: UserPreferences["model_reasoning"],
  ) => void;
  onReasoningChange?: (
    mode: "auto" | "enabled" | "disabled",
    effort: string | null,
  ) => void;
  conversationMode?: "ask" | "plan" | "craft";
  onConversationModeChange?: (mode: "ask" | "plan" | "craft") => void;
  sessionModes?: AcpSessionMode[];
  sessionMode?: string;
  onSessionModeChange?: (modeId: string) => void;
  hitlPolicy?: HitlSessionPolicy;
  onHitlPolicyChange?: (policy: HitlSessionPolicy) => void;
  /** Shared conversation: model, reasoning, mode, and approval stay with the owner. */
  lockThreadSettings?: boolean;
  availableConnectors?: {
    mcp_server_name: string;
    label: string;
    kind: string;
    avatar_icon?: string | null;
    avatar_url?: string | null;
  }[];
  selectedConnectors?: string[];
  onConnectorsChange?: (names: string[]) => void;
  availableKnowledgeBases?: KnowledgeBase[];
  selectedKnowledgeBaseIds?: string[];
  onKnowledgeBaseIdsChange?: (ids: string[]) => void;
  availableSkills?: SkillSpec[];
  availableAgents?: ChatAgentOption[];
  /**
   * Subset of experts the user can currently pick — only running ones
   * (stopped / failed experts would dispatch into an unloaded harness and
   * silently fail). Pass the same list as ``availableAgents`` if every
   * expert is guaranteed to be running.
   */
  availableExperts?: ChatAgentOption[];
  availableSubagents?: AgentSubagentSummary[];
  agentId?: string | null;
  threadId?: string | null;
  defaultModel?: string | null;
  contextUsedTokens?: number | null;
  contextMaxTokens?: number;
  decisionSaved?: number;
  /** Managed experts hide model, connectors, knowledge, and expert pickers. */
  managed?: boolean;
  /** Quiet controls sitting on the top edge of the composer. */
  leading?: ReactNode;
  /** Task card docked right above the input box. */
  taskDock?: ReactNode;
}

const ChatInput = forwardRef<ChatInputHandle, ChatInputProps>(
  function ChatInput(
    {
      onSend,
      onQueue,
      queuedItems = [],
      onRemoveQueued,
      onReclaimQueued,
      onSteerQueued,
      onCancel,
      onNewChat,
      onUserInput,
      onComposerFocus,
      browserRecording,
      browserReplayBusy,
      browserLastRecordingId,
      onStartBrowserRecording,
      onStopBrowserRecording,
      onReplayBrowserRecording,
      isStreaming,
      holdSend = false,
      isTeam = false,
      disabled,
      initialText = "",
      onComposerCleared,
      availableModels,
      selectedModel,
      onModelChange,
      reasoningMode = "auto",
      reasoningEffort = null,
      modelReasoning,
      onModelReasoningChange,
      onReasoningChange,
      conversationMode = "craft",
      onConversationModeChange,
      sessionModes,
      sessionMode,
      onSessionModeChange,
      hitlPolicy,
      onHitlPolicyChange,
      lockThreadSettings = false,
      availableConnectors,
      selectedConnectors = [],
      onConnectorsChange,
      availableKnowledgeBases,
      selectedKnowledgeBaseIds = [],
      onKnowledgeBaseIdsChange,
      availableSkills,
      availableAgents = [],
      // Default ``availableExperts`` to the full projection so older callers
      // (and tests) keep working. Production callers in ``Chat/index.tsx``
      // explicitly pass the filtered list — keep that explicit to avoid
      // accidentally re-surfacing stopped experts in the @-picker.
      availableExperts = availableAgents,
      availableSubagents = [],
      agentId,
      threadId,
      defaultModel,
      contextUsedTokens = null,
      contextMaxTokens = 128_000,
      leading = null,
      taskDock = null,
      decisionSaved = 0,
      managed = false,
    },
    ref,
  ) {
    const { t, i18n } = useTranslation();

    const { modal, message: antMessage } = App.useApp();

    const { commands: slashCommands, labelFor } = useSlashCommands("ui");

    const skillDisplayName = useSkillDisplayName();

    const isMobile = useIsMobile();

    const shellRef = useRef<HTMLDivElement>(null);

    const [nativeDropActive, setNativeDropActive] = useState(false);

    useEffect(() => {
      const el = shellRef.current;
      if (!el) return;
      const sync = () => {
        setNativeDropActive(el.classList.contains("file-drop-target-active"));
      };
      const observer = new MutationObserver(sync);
      observer.observe(el, {
        attributes: true,
        attributeFilter: ["class"],
      });
      return () => observer.disconnect();
    }, []);

    const keepComposerInView =
      typeof window !== "undefined" &&
      !isPwaDisplay() &&
      (isMobile || needsComposerVisualViewportFix());

    useKeepInVisualViewport(shellRef, keepComposerInView);

    const [text, setText] = useState(
      () => initialText || readInputDraft(agentId, threadId),
    );

    const [polishing, setPolishing] = useState(false);

    // Track whether the user has manually edited the text after a prefill.
    // Once they start editing, we must not overwrite their input with a new
    // initialText value (e.g. from a parent re-render or a stale effect).
    const userHasEditedRef = useRef(false);

    // After submit, ignore one re-application of this exact initialText value
    // (parent may still hold the prefill string in a ref across the next render).
    const ignoreInitialTextRef = useRef<string | null>(null);

    const setComposerText = useCallback((value: string) => {
      userHasEditedRef.current = true;
      setText(value);
    }, []);

    const textRef = useRef(text);

    useEffect(() => {
      textRef.current = text;
    }, [text]);

    // Text that existed before the current voice session started; the session's
    // (possibly still refining) transcript is appended to it on every update.
    const voiceBaselineRef = useRef("");

    const applyVoiceText = useCallback(
      (spoken: string) => {
        const base = voiceBaselineRef.current.trim();
        const next = spoken.trim();
        setText(base ? (next ? `${base} ${next}` : base) : next);
        userHasEditedRef.current = true;
        onUserInput?.();
      },
      [onUserInput],
    );

    const {
      recording,
      transcribing,
      realtime: realtimeVoice,
      start: startVoice,
      stop: stopVoice,
      toggle: toggleVoice,
    } = useVoiceInput({
      onStart: () => {
        voiceBaselineRef.current = textRef.current;
      },
      onInterim: applyVoiceText,
      onText: applyVoiceText,
    });

    const textareaRef = useRef<HTMLTextAreaElement>(null);

    const {
      attachments,
      uploading,
      dragOver,
      fileInputRef,
      folderInputRef,
      handleFileSelect,
      handleFolderSelect,
      handleFileChange,
      removeAttachment,
      clearAttachments,
      restoreAttachments,
      handlePaste,
      handleDragEnter,
      handleDragLeave,
      handleDragOver,
      handleDrop,
    } = useChatAttachments(agentId);

    // Expose an imperative handle so the parent can push a new prefill without
    // triggering a prop change that would cause a re-render cascade.
    useImperativeHandle(
      ref,
      () => ({
        setPrefillText: (newText: string) => {
          userHasEditedRef.current = false;
          ignoreInitialTextRef.current = null;
          prevInitialTextRef.current = newText;
          setText(newText);
          setTimeout(() => {
            const el = textareaRef.current;
            if (el) {
              el.focus();
              el.setSelectionRange(el.value.length, el.value.length);
            }
          }, 50);
        },
        setPrefillComposer: (
          newText: string,
          nextAttachments?: ChatAttachment[],
        ) => {
          userHasEditedRef.current = false;
          ignoreInitialTextRef.current = null;
          prevInitialTextRef.current = newText;
          setText(newText);
          if (nextAttachments && nextAttachments.length > 0) {
            restoreAttachments(
              nextAttachments.map((attachment) => ({ ...attachment })),
            );
          } else {
            clearAttachments();
          }
          setTimeout(() => {
            const el = textareaRef.current;
            if (el) {
              el.focus();
              el.setSelectionRange(el.value.length, el.value.length);
            }
          }, 50);
        },
        focusComposer: () => {
          const el = textareaRef.current;
          if (!el) return;
          el.focus();
          el.setSelectionRange(el.value.length, el.value.length);
        },
      }),
      [clearAttachments, restoreAttachments],
    );

    // When the parent passes a non-empty initialText after mount (e.g. navigated
    // from cron-jobs), update the input value and move the cursor to the end.
    // Only fires when initialText actually changes AND the user hasn't started
    // editing yet (prevents overwriting mid-edit content).
    const prevInitialTextRef = useRef(initialText);

    const prevComposerKeyRef = useRef(`${agentId ?? ""}:${threadId ?? ""}`);

    useEffect(() => {
      if (
        ignoreInitialTextRef.current !== null &&
        initialText === ignoreInitialTextRef.current
      ) {
        // Stale post-submit prop — acknowledge without restoring cleared text.
        ignoreInitialTextRef.current = null;
        prevInitialTextRef.current = initialText;
        return;
      }
      if (ignoreInitialTextRef.current !== null) {
        // A different (or empty) prop arrived — stop ignoring.
        ignoreInitialTextRef.current = null;
      }
      if (
        initialText &&
        initialText !== prevInitialTextRef.current &&
        !userHasEditedRef.current
      ) {
        prevInitialTextRef.current = initialText;
        setText(initialText);
        // Focus the textarea so the user can immediately start editing
        setTimeout(() => {
          const el = textareaRef.current;
          if (el) {
            el.focus();
            el.setSelectionRange(el.value.length, el.value.length);
          }
        }, 50);
      }
    }, [initialText]);

    // Restore per-thread draft when switching conversations or remounting.
    useEffect(() => {
      const composerKey = `${agentId ?? ""}:${threadId ?? ""}`;
      if (composerKey === prevComposerKeyRef.current) return;
      prevComposerKeyRef.current = composerKey;
      userHasEditedRef.current = false;
      ignoreInitialTextRef.current = null;
      prevInitialTextRef.current = "";
      setText(readInputDraft(agentId, threadId));
      const pendingAttachments = consumePendingPrefillAttachments();
      if (pendingAttachments.length > 0) {
        restoreAttachments(pendingAttachments);
      } else {
        clearAttachments();
      }
    }, [agentId, threadId, initialText, clearAttachments, restoreAttachments]);

    useEffect(() => {
      return onSteerRestore((event) => {
        if (threadId && event.sessionId && event.sessionId !== threadId) {
          return;
        }
        if (event.applyToComposer === false) {
          if (event.reason === "already_drained") {
            antMessage.info(t("chat.steer.alreadyDrained"));
          } else {
            antMessage.warning(
              t("chat.steer.rejected", {
                reason: t(`chat.steer.reasons.${event.reason}`, {
                  defaultValue: event.reason,
                }),
              }),
            );
          }
          return;
        }
        const reasonLabel =
          event.reason === "withdrawn"
            ? t("chat.steer.withdrawn")
            : t("chat.steer.rejected", {
                reason: t(`chat.steer.reasons.${event.reason}`, {
                  defaultValue: event.reason,
                }),
              });
        if (event.reason === "withdrawn") antMessage.success(reasonLabel);
        else antMessage.warning(reasonLabel);
        const apply = () => {
          userHasEditedRef.current = true;
          setText(event.text);
          restoreAttachments(event.attachments ?? []);
          setTimeout(() => {
            const el = textareaRef.current;
            if (el) {
              el.focus();
              el.setSelectionRange(el.value.length, el.value.length);
            }
          }, 50);
        };
        if (text.trim() || attachments.length > 0) {
          modal.confirm({
            title: t("chat.queue.reclaimOverwriteTitle"),
            content: t("chat.queue.reclaimOverwrite"),
            okText: t("common.confirm", "确认"),
            cancelText: t("common.cancel", "取消"),
            onOk: apply,
          });
          return;
        }
        apply();
      });
    }, [threadId, text, attachments, t, antMessage, modal, restoreAttachments]);

    // Persist draft while typing so leaving /chat and returning keeps content.
    useEffect(() => {
      if (!agentId) return;
      const timer = window.setTimeout(() => {
        writeInputDraft(agentId, threadId, text);
      }, 250);
      return () => window.clearTimeout(timer);
    }, [text, agentId, threadId]);

    const submitRef = useRef<() => void>(() => {});

    const MIN_TEXTAREA_HEIGHT = isMobile ? 42 : 44;

    const {
      slashMenuOpen,
      slashMenuIndex,
      setSlashMenuIndex,
      mentionMenuOpen,
      mentionMenuIndex,
      setMentionMenuIndex,
      mentionQuery,
      mentionAgents,
      slashMenuFlat,
      slashMenuGroups,
      slashPickerGroups,
      slashMenuItems,
      mentionItems,
      filesLoading,
      filesError,
      filesTruncated,
      runSlashCommand,
      matchSlashCommand,
      handleMentionSelect,
      handleSlashSelect,
      handleTextChange,
      handleKeyDown,
    } = useSlashMentionInput({
      text,
      setText: setComposerText,
      textareaRef,
      slashCommands,
      labelFor,
      locale: i18n.language,
      availableSkills,
      availableConnectors,
      availableExperts,
      availableSubagents,
      agentId,
      selectedConnectors,
      onConnectorsChange,
      onSend,
      onNewChat,
      onCancel,
      isStreaming,
      onSubmitRef: submitRef,
      enterToSend: !isMobile,
      slashMenuEnabled: !managed,
    });

    const skillTokenRefs = useMemo<SkillTokenRef[]>(
      () =>
        (availableSkills ?? []).map((skill) => ({
          slug: skill.slug,
          label: skillDisplayName(skill),
          emoji: skill.emoji,
        })),
      [availableSkills, skillDisplayName],
    );

    const insertSkillCommand = useCallback(
      (slug: string) => {
        userHasEditedRef.current = true;
        const ref =
          skillTokenRefs.find(
            (item) => item.slug.toLowerCase() === slug.toLowerCase(),
          ) ?? ({ slug } satisfies SkillTokenRef);
        const next = insertSkillSlash(text, ref);
        setText(next);
        requestAnimationFrame(() => {
          const el = textareaRef.current;
          if (!el) return;
          el.focus();
          el.setSelectionRange(next.length, next.length);
        });
      },
      [text, skillTokenRefs],
    );

    const selectedSkillSlugs = useMemo(
      () => parseSkillSlugsInText(text, skillTokenRefs),
      [text, skillTokenRefs],
    );

    const insertExpertMention = useCallback(
      (agent: ChatAgentOption) => {
        userHasEditedRef.current = true;
        const next = toggleExpertMention(text, agent.name);
        setText(next.text);
        requestAnimationFrame(() => {
          const el = textareaRef.current;
          if (!el) return;
          el.focus();
          el.setSelectionRange(next.cursor, next.cursor);
        });
      },
      [text],
    );

    const insertSubagentMention = useCallback(
      (subagent: AgentSubagentSummary) => {
        userHasEditedRef.current = true;
        const next = toggleExpertMention(text, subagent.slug);
        setText(next.text);
        requestAnimationFrame(() => {
          const el = textareaRef.current;
          if (!el) return;
          el.focus();
          el.setSelectionRange(next.cursor, next.cursor);
        });
      },
      [text],
    );

    const submit = useChatInputSubmit({
      MIN_TEXTAREA_HEIGHT,
      agentId,
      antMessage,
      attachments,
      availableAgents,
      clearAttachments,
      defaultModel,
      disabled,
      dragOver,
      holdSend,
      ignoreInitialTextRef,
      initialText,
      isStreaming,
      isTeam,
      matchSlashCommand,
      modal,
      nativeDropActive,
      onComposerCleared,
      onConnectorsChange,
      onKnowledgeBaseIdsChange,
      onModelChange,
      onQueue,
      onReasoningChange,
      onReclaimQueued,
      onSend,
      onUserInput,
      polishing,
      prevInitialTextRef,
      reasoningEffort,
      reasoningMode,
      restoreAttachments,
      runSlashCommand,
      selectedConnectors,
      selectedKnowledgeBaseIds,
      selectedModel,
      selectedSkillSlugs,
      setPolishing,
      setText,
      skillTokenRefs,
      submitRef,
      t,
      text,
      textareaRef,
      threadId,
      userHasEditedRef,
    });

    return (
      <ChatInputBody
        {...submit}
        agentId={agentId}
        attachments={attachments}
        availableConnectors={availableConnectors}
        availableExperts={availableExperts}
        availableKnowledgeBases={availableKnowledgeBases}
        availableModels={availableModels}
        availableSkills={availableSkills}
        availableSubagents={availableSubagents}
        browserLastRecordingId={browserLastRecordingId}
        browserRecording={browserRecording}
        browserReplayBusy={browserReplayBusy}
        contextMaxTokens={contextMaxTokens}
        contextUsedTokens={contextUsedTokens}
        conversationMode={conversationMode}
        decisionSaved={decisionSaved}
        defaultModel={defaultModel}
        disabled={disabled}
        fileInputRef={fileInputRef}
        filesError={filesError}
        filesLoading={filesLoading}
        filesTruncated={filesTruncated}
        folderInputRef={folderInputRef}
        handleDragEnter={handleDragEnter}
        handleDragLeave={handleDragLeave}
        handleDragOver={handleDragOver}
        handleDrop={handleDrop}
        handleFileChange={handleFileChange}
        handleFileSelect={handleFileSelect}
        handleFolderSelect={handleFolderSelect}
        handleKeyDown={handleKeyDown}
        handleMentionSelect={handleMentionSelect}
        handlePaste={handlePaste}
        handleSlashSelect={handleSlashSelect}
        handleTextChange={handleTextChange}
        hitlPolicy={hitlPolicy}
        holdSend={holdSend}
        insertExpertMention={insertExpertMention}
        insertSkillCommand={insertSkillCommand}
        insertSubagentMention={insertSubagentMention}
        isMobile={isMobile}
        isStreaming={isStreaming}
        isTeam={isTeam}
        leading={leading}
        lockThreadSettings={lockThreadSettings}
        managed={managed}
        mentionAgents={mentionAgents}
        mentionItems={mentionItems}
        mentionMenuIndex={mentionMenuIndex}
        mentionMenuOpen={mentionMenuOpen}
        mentionQuery={mentionQuery}
        onCancel={onCancel}
        onComposerFocus={onComposerFocus}
        onConnectorsChange={onConnectorsChange}
        onConversationModeChange={onConversationModeChange}
        onHitlPolicyChange={onHitlPolicyChange}
        onKnowledgeBaseIdsChange={onKnowledgeBaseIdsChange}
        onModelChange={onModelChange}
        onNewChat={onNewChat}
        onReasoningChange={onReasoningChange}
        onReclaimQueued={onReclaimQueued}
        onRemoveQueued={onRemoveQueued}
        onReplayBrowserRecording={onReplayBrowserRecording}
        onSend={onSend}
        onSessionModeChange={onSessionModeChange}
        onStartBrowserRecording={onStartBrowserRecording}
        onSteerQueued={onSteerQueued}
        onStopBrowserRecording={onStopBrowserRecording}
        polishing={polishing}
        queuedItems={queuedItems}
        realtimeVoice={realtimeVoice}
        reasoningEffort={reasoningEffort}
        reasoningMode={reasoningMode}
        modelReasoning={modelReasoning}
        onModelReasoningChange={onModelReasoningChange}
        recording={recording}
        removeAttachment={removeAttachment}
        selectedConnectors={selectedConnectors}
        selectedKnowledgeBaseIds={selectedKnowledgeBaseIds}
        selectedModel={selectedModel}
        sessionMode={sessionMode}
        sessionModes={sessionModes}
        setMentionMenuIndex={setMentionMenuIndex}
        setSlashMenuIndex={setSlashMenuIndex}
        shellRef={shellRef}
        slashMenuFlat={slashMenuFlat}
        slashMenuGroups={slashMenuGroups}
        slashMenuIndex={slashMenuIndex}
        slashMenuItems={slashMenuItems}
        slashMenuOpen={slashMenuOpen}
        slashPickerGroups={slashPickerGroups}
        startVoice={startVoice}
        stopVoice={stopVoice}
        t={t}
        taskDock={taskDock}
        text={text}
        textareaRef={textareaRef}
        threadId={threadId}
        toggleVoice={toggleVoice}
        transcribing={transcribing}
        uploading={uploading}
        userHasEditedRef={userHasEditedRef}
      />
    );
  },
);

export default ChatInput;
