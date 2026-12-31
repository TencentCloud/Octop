import {
  useState,
  useRef,
  useCallback,
  useEffect,
  useMemo,
  forwardRef,
} from "react";
import { useTranslation } from "react-i18next";
import { useCommittedRef } from "@octop/ui";
import { useIsMobile } from "@/hooks/useIsMobile";
import { useSlashCommands } from "@/hooks/useSlashCommands";
import type { ChatAgentOption } from "./ExpertAgentAvatar";
import type { AgentSubagentSummary } from "@/api/modules/subagents";
import { useVoiceInput } from "@/hooks/useVoiceInput";
import { useChatAttachments } from "../hooks/useChatAttachments";
import { readInputDraft } from "../hooks/chatStore";
import { useSlashMentionInput } from "../hooks/useSlashMentionInput";
import { toggleExpertMention } from "../utils/expertMention";
import {
  insertSkillSlash,
  parseSkillSlugsInText,
  type SkillTokenRef,
} from "../utils/skillSlash";
import { useSkillDisplayName } from "../../Agent/Skills/skillDisplayNames";
import { useChatInputSubmit } from "./useChatInputSubmit";
import { ChatInputBody } from "./ChatInputBody";
import {
  useChatInputLifecycle,
  type ChatInputHandle,
  type ChatInputProps,
} from "./useChatInputLifecycle";

export type { ChatInputHandle } from "./useChatInputLifecycle";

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
      availableExperts = availableAgents,
      availableSubagents = [],
      agentId,
      threadId,
      defaultModel,
      contextUsedTokens = null,
      contextMaxTokens = 128_000,
      leading = null,
      taskDock = null,
      attachedFooter = null,
      decisionSaved = 0,
      managed = false,
      placeholder,
    },
    ref,
  ) {
    const { t, i18n } = useTranslation();
    const { commands: slashCommands, labelFor } = useSlashCommands("ui");
    const skillDisplayName = useSkillDisplayName();
    const isMobile = useIsMobile();
    const shellRef = useRef<HTMLDivElement>(null);
    const textareaRef = useRef<HTMLTextAreaElement>(null);
    const [text, setText] = useState(
      () => initialText || readInputDraft(agentId, threadId),
    );
    const [polishing, setPolishing] = useState(false);
    const userHasEditedRef = useRef(false);
    const ignoreInitialTextRef = useRef<string | null>(null);
    const prevInitialTextRef = useRef(initialText);

    const setComposerText = useCallback((value: string) => {
      userHasEditedRef.current = true;
      setText(value);
    }, []);

    const textRef = useCommittedRef(text);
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

    const { nativeDropActive } = useChatInputLifecycle({
      ref,
      shellRef,
      textareaRef,
      userHasEditedRef,
      ignoreInitialTextRef,
      prevInitialTextRef,
      isMobile,
      agentId,
      threadId,
      initialText,
      text,
      setText,
      attachments,
      clearAttachments,
      restoreAttachments,
      t,
    });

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
        const found =
          skillTokenRefs.find(
            (item) => item.slug.toLowerCase() === slug.toLowerCase(),
          ) ?? ({ slug } satisfies SkillTokenRef);
        const next = insertSkillSlash(text, found);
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
      t,
      text,
      textareaRef,
      threadId,
      userHasEditedRef,
    });

    useEffect(() => {
      submitRef.current = submit.submitMessage;
    }, [submit.submitMessage]);

    return (
      <ChatInputBody
        {...submit}
        agentId={agentId}
        attachedFooter={attachedFooter}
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
        placeholder={placeholder}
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
