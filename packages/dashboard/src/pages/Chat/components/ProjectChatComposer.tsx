import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { Badge, cn } from "@octop/ui";
import { modelOptionValue } from "@/utils/modelOptions";
import { useIsMobile } from "@/hooks/useIsMobile";
import { useSlashCommands } from "@/hooks/useSlashCommands";
import type { AgentSubagentSummary } from "@/api/modules/subagents";
import type { ChatAgentOption } from "./ExpertAgentAvatar";
import { useChatFilePreview } from "../ChatFilePreviewContext";
import { useChatAttachments } from "../hooks/useChatAttachments";
import { readInputDraft } from "../hooks/chatStore";
import { useSlashMentionInput } from "../hooks/useSlashMentionInput";
import { modelSupportsVision } from "../utils/attachmentRules";
import { toggleExpertMention } from "../utils/expertMention";
import {
  insertSkillSlash,
  parseSkillSlugsInText,
  type SkillTokenRef,
} from "../utils/skillSlash";
import { isSlashCommandText } from "../utils/slashText";
import { useSkillDisplayName } from "../../Agent/Skills/skillDisplayNames";
import { useProjectComposerExtras } from "./useProjectComposerExtras";
import { useChatInputSubmit } from "./useChatInputSubmit";
import {
  useChatInputLifecycle,
  type ChatInputHandle,
  type ChatInputProps,
} from "./useChatInputLifecycle";
import type { MentionPick } from "./MentionPickerMenu";
import {
  ProjectRichPromptEditor,
  type ProjectRichEditorHandle,
} from "./ProjectRichPromptEditor";
import { ProjectComposerSuggestionMenu } from "./ProjectComposerSuggestionMenu";
import { ProjectComposerAttachmentRail } from "./ProjectComposerAttachmentRail";
import ChatQueuedMessages from "./ChatQueuedMessages";
import { ProjectComposerActionBar } from "./ProjectComposerActionBar";

export const ProjectChatComposer = forwardRef<ChatInputHandle, ChatInputProps>(
  function ProjectChatComposer(
    {
      onSend,
      onSteer,
      onQueue,
      queuedItems = [],
      onRemoveQueued,
      onReclaimQueued,
      onReorderQueued,
      onSteerQueued,
      onCancel,
      onNewChat,
      onUserInput,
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
      taskDock = null,
      attachedFooter = null,
      managed = false,
      sessionArtifacts = [],
      isRemoteOffline = false,
      placeholder,
    },
    ref,
  ) {
    const { t, i18n } = useTranslation();
    const { commands: slashCommands, labelFor } = useSlashCommands("ui");
    const skillDisplayName = useSkillDisplayName();
    const filePreview = useChatFilePreview();
    const isMobile = useIsMobile();
    const shellRef = useRef<HTMLDivElement>(null);
    const textareaRef = useRef<HTMLTextAreaElement>(null);
    const editorRef = useRef<ProjectRichEditorHandle>(null);
    const lifecycleHandleRef = useRef<ChatInputHandle | null>(null);
    const [text, setText] = useState(
      () => initialText || readInputDraft(agentId, threadId),
    );
    const [polishing, setPolishing] = useState(false);
    const userHasEditedRef = useRef(false);
    const ignoreInitialTextRef = useRef<string | null>(null);
    const prevInitialTextRef = useRef(initialText);

    const activeModel = useMemo(
      () =>
        selectedModel
          ? ((availableModels ?? []).find(
              (m) => modelOptionValue(m) === selectedModel,
            ) ?? null)
          : null,
      [availableModels, selectedModel],
    );
    const visionSupported = useMemo(
      () => modelSupportsVision(activeModel),
      [activeModel],
    );
    const isRemoteHost = Boolean(agentId?.startsWith("bridge:"));

    const setComposerText = useCallback((value: string) => {
      userHasEditedRef.current = true;
      setText(value);
    }, []);

    const {
      attachments,
      uploading,
      dragOver,
      messageImageDragOver,
      selectedAttachmentId,
      setSelectedAttachmentId,
      liveAnnouncement,
      canUndoRemove,
      imageInputRef,
      fileInputRef,
      folderInputRef,
      addWorkspaceArtifact,
      handleImageSelect,
      handleFileSelect,
      handleFolderSelect,
      handleFileChange,
      handleFolderChange,
      removeAttachment,
      undoRemoveAttachment,
      markAttachmentUnavailable,
      selectLastAttachment,
      clearSelectedAttachment,
      clearAttachments,
      restoreAttachments,
      handlePaste,
      handleDragEnter,
      handleDragLeave,
      handleDragOver,
      handleDrop,
    } = useChatAttachments(agentId, {
      disabled: Boolean(disabled),
      visionSupported,
      modelLabel: activeModel?.name || activeModel?.model,
      isRemoteHost,
    });

    const { nativeDropActive } = useChatInputLifecycle({
      ref: lifecycleHandleRef,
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

    useImperativeHandle(
      ref,
      () => ({
        setPrefillText: (newText: string) => {
          lifecycleHandleRef.current?.setPrefillText(newText);
          setTimeout(() => editorRef.current?.focusEnd(), 50);
        },
        setPrefillComposer: (newText, nextAttachments) => {
          lifecycleHandleRef.current?.setPrefillComposer(
            newText,
            nextAttachments,
          );
          setTimeout(() => editorRef.current?.focusEnd(), 50);
        },
        focusComposer: () => {
          editorRef.current?.focusEnd();
        },
        getInputElement: () => editorRef.current?.getElement() ?? null,
      }),
      [],
    );

    const submitRef = useRef<() => void>(() => {});
    const steerSubmitRef = useRef<() => void>(() => {});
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
      handleMentionSelect: baseHandleMentionSelect,
      handleSlashSelect: baseHandleSlashSelect,
      handleTextChangeWithCursor,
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
      onSteerSubmitRef: steerSubmitRef,
      enterToSend: !isMobile,
      slashMenuEnabled: !managed,
      fileMentionMinChars: 0,
    });

    const handleMentionSelect = useCallback(
      (pick: MentionPick) => {
        baseHandleMentionSelect(pick);
        requestAnimationFrame(() => {
          editorRef.current?.focusEnd();
        });
      },
      [baseHandleMentionSelect],
    );

    const handleSlashSelect = useCallback(
      (command: string) => {
        baseHandleSlashSelect(command);
        requestAnimationFrame(() => {
          editorRef.current?.focusEnd();
        });
      },
      [baseHandleSlashSelect],
    );

    const richTextLookups = useMemo(
      () => ({
        skills: availableSkills,
        skillLabelFor: skillDisplayName,
        commands: slashCommands,
        agents: availableExperts,
        subagents: availableSubagents,
      }),
      [
        availableSkills,
        skillDisplayName,
        slashCommands,
        availableExperts,
        availableSubagents,
      ],
    );

    const handleOpenFileChip = useCallback(
      (path: string) => {
        filePreview?.openFilePreview(path, agentId);
      },
      [filePreview, agentId],
    );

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
          editorRef.current?.focusEnd();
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
          editorRef.current?.setCursorOffset(next.cursor);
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
          editorRef.current?.setCursorOffset(next.cursor);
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
      onSteer,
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
      visionSupported,
    });

    useEffect(() => {
      submitRef.current = submit.submitMessage;
      steerSubmitRef.current = submit.steerMessage;
    }, [submit.submitMessage, submit.steerMessage]);

    const {
      handlePasteAsText,
      handleTriggerMentionFile,
      handleTriggerCommand,
      handleEditorKeyDownWithAttachments,
    } = useProjectComposerExtras({
      disabled,
      text,
      attachments,
      selectedAttachmentId,
      canUndoRemove,
      mentionMenuOpen,
      slashMenuOpen,
      shellRef,
      editorRef,
      userHasEditedRef,
      setComposerText,
      handleTextChangeWithCursor,
      handleKeyDown,
      handleFileSelect,
      handleDrop,
      removeAttachment,
      undoRemoveAttachment,
      selectLastAttachment,
      clearSelectedAttachment,
    });

    const filteredExperts = useMemo(
      () => availableExperts.filter((a) => a.agent_id !== agentId),
      [availableExperts, agentId],
    );

    const showComposerHighlight = submit.showDrop || messageImageDragOver;

    return (
      <div
        ref={shellRef}
        id="octop-chat-file-drop"
        data-file-drop-target=""
        data-octop-chat-drop="1"
        data-slot="ai-prompt-input"
        className={cn(
          "chat-input shrink-0 bg-background px-(--chat-column-pad-x,24px) pt-2 pb-3 max-md:px-3 max-md:pt-1.5 max-md:pb-[calc(0.75rem+max(env(safe-area-inset-bottom,0px),var(--keyboard-offset,0px)))] max-md:transition-[padding-bottom] max-md:duration-150 max-md:ease-[ease]",
          showComposerHighlight && "group/drop-active",
        )}
        onDragEnter={handleDragEnter}
        onDragLeave={handleDragLeave}
        onDragOver={handleDragOver}
        onDrop={handleDrop}
      >
        {taskDock ? (
          <div className="mx-auto mb-2 w-full max-w-(--chat-column-max,960px)">
            {taskDock}
          </div>
        ) : null}

        {onRemoveQueued && onReclaimQueued && queuedItems.length > 0 ? (
          <div
            data-testid="project-composer-queue-dock"
            className="mx-auto w-full max-w-(--chat-column-max,960px) px-3 sm:px-5"
          >
            <div className="overflow-hidden rounded-t-2xl border border-b-0 border-border/45 bg-white/95 shadow-[0_-4px_14px_-8px_rgba(0,0,0,0.08)] dark:border-white/6 dark:bg-zinc-900/95">
              <ChatQueuedMessages
                items={queuedItems}
                onRemove={onRemoveQueued}
                onReclaim={submit.handleReclaimQueued}
                onSteer={onSteerQueued}
                onReorder={onReorderQueued}
              />
            </div>
          </div>
        ) : null}

        <div
          data-testid="project-chat-composer"
          className={cn(
            "relative mx-auto my-0 w-full max-w-(--chat-column-max,960px) min-w-0 rounded-2xl border border-border/40 bg-muted/45 transition-[border-color,box-shadow,transform] duration-200 ease-(--octop-ease) dark:border-white/5 dark:bg-zinc-950/75",
            showComposerHighlight &&
              "scale-[1.005] border-primary ring-2 ring-primary/20 dark:border-primary/70",
          )}
        >
          {showComposerHighlight && (
            <div
              className="pointer-events-none absolute inset-0 z-5 flex flex-col items-center justify-center gap-0.5 rounded-[inherit] border-[1.5px] border-dashed border-primary bg-background/92 p-3 text-center select-none"
              data-testid="chat-drop-overlay"
            >
              <span className="text-sm font-semibold text-primary">
                {t("upload.dropTitle", "松手即可添加")}
              </span>
              <span className="text-xs text-muted-foreground">
                {t(
                  "upload.dropSubtitle",
                  "图片、文件和文件夹 · 一次最多 20 个",
                )}
              </span>
            </div>
          )}

          <div
            data-testid="project-composer-main-box"
            className="relative -mx-px -mt-px flex flex-col rounded-2xl border border-border/45 bg-white px-3.5 pt-2.5 pb-2 transition-colors focus-within:border-border/55 dark:border-white/6 dark:bg-zinc-900 dark:focus-within:border-white/8"
          >
            <ProjectComposerAttachmentRail
              agentId={agentId}
              attachments={attachments}
              uploading={uploading}
              selectedAttachmentId={selectedAttachmentId}
              onSelectAttachment={setSelectedAttachmentId}
              liveAnnouncement={liveAnnouncement}
              selectedConnectors={selectedConnectors}
              availableConnectors={availableConnectors}
              availableKnowledgeBases={availableKnowledgeBases}
              onRemoveAttachment={removeAttachment}
              onPasteAsText={handlePasteAsText}
              onMarkUnavailable={markAttachmentUnavailable}
              onFocusEditor={() => editorRef.current?.focusEnd()}
              onConnectorsChange={onConnectorsChange}
              selectedKnowledgeBaseIds={selectedKnowledgeBaseIds}
              onKnowledgeBaseIdsChange={onKnowledgeBaseIdsChange}
            />

            <div className="relative flex flex-row items-end gap-2">
              <ProjectRichPromptEditor
                ref={editorRef}
                value={text}
                lookups={richTextLookups}
                onChange={(nextVal, cursorOffset) => {
                  userHasEditedRef.current = true;
                  handleTextChangeWithCursor(nextVal, cursorOffset);
                }}
                onKeyDown={handleEditorKeyDownWithAttachments}
                onPaste={handlePaste}
                onOpenFileChip={handleOpenFileChip}
                placeholder={
                  isStreaming || holdSend
                    ? t(
                        "chat.steer.placeholder",
                        "Keep typing to queue a mid-turn steer…",
                      )
                    : (placeholder ??
                      t("chatWelcome.inputPlaceholder", "Message Octop..."))
                }
                disabled={Boolean(disabled)}
                enterKeyHint={isMobile ? "enter" : undefined}
              />
              {isSlashCommandText(text) && (
                <Badge
                  variant="secondary"
                  data-testid="slash-badge"
                  className="pointer-events-none absolute top-1.5 right-2 select-none"
                >
                  /<span className="font-medium">slash</span>
                </Badge>
              )}
            </div>

            {mentionMenuOpen && (
              <ProjectComposerSuggestionMenu
                mode="mention"
                activeIndex={mentionMenuIndex}
                mentionItems={mentionItems}
                mentionQuery={mentionQuery}
                connectors={availableConnectors}
                agents={mentionAgents}
                subagents={availableSubagents}
                filesLoading={filesLoading}
                filesError={filesError}
                filesTruncated={filesTruncated}
                onMentionSelect={handleMentionSelect}
                onMentionHover={setMentionMenuIndex}
                onSlashSelect={handleSlashSelect}
                onSlashHover={setSlashMenuIndex}
              />
            )}

            {!mentionMenuOpen && slashMenuOpen && slashMenuFlat.length > 0 && (
              <ProjectComposerSuggestionMenu
                mode="slash"
                activeIndex={slashMenuIndex}
                disabled={isStreaming || disabled}
                slashGroups={slashMenuGroups}
                slashFlatItems={slashMenuFlat}
                onSlashSelect={handleSlashSelect}
                onSlashHover={setSlashMenuIndex}
                onMentionSelect={handleMentionSelect}
                onMentionHover={setMentionMenuIndex}
              />
            )}

            <ProjectComposerActionBar
              isMobile={isMobile}
              isStreaming={Boolean(isStreaming || holdSend)}
              isTeam={isTeam}
              disabled={Boolean(disabled)}
              canSend={submit.canSend}
              text={text}
              uploading={uploading}
              agentId={agentId}
              availableModels={availableModels}
              selectedModel={selectedModel}
              onModelChange={onModelChange}
              reasoningMode={reasoningMode}
              reasoningEffort={reasoningEffort}
              modelReasoning={modelReasoning}
              onModelReasoningChange={onModelReasoningChange}
              onReasoningChange={onReasoningChange}
              conversationMode={conversationMode}
              onConversationModeChange={onConversationModeChange}
              sessionModes={sessionModes}
              sessionMode={sessionMode}
              onSessionModeChange={onSessionModeChange}
              lockThreadSettings={lockThreadSettings}
              availableConnectors={availableConnectors}
              selectedConnectors={selectedConnectors}
              onConnectorsChange={onConnectorsChange}
              availableKnowledgeBases={availableKnowledgeBases}
              selectedKnowledgeBaseIds={selectedKnowledgeBaseIds}
              onKnowledgeBaseIdsChange={onKnowledgeBaseIdsChange}
              availableSkills={availableSkills}
              onInsertSkillCommand={insertSkillCommand}
              availableExperts={filteredExperts}
              onInsertExpertMention={insertExpertMention}
              availableSubagents={availableSubagents}
              onInsertSubagentMention={insertSubagentMention}
              slashPickerGroups={slashPickerGroups}
              slashMenuItems={slashMenuItems}
              onSlashShortcutSelect={handleSlashSelect}
              managed={managed}
              sessionArtifacts={sessionArtifacts}
              isRemoteOffline={isRemoteOffline}
              onImageSelect={handleImageSelect}
              onFileSelect={handleFileSelect}
              onFolderSelect={handleFolderSelect}
              onSelectArtifact={addWorkspaceArtifact}
              onTriggerMentionFile={handleTriggerMentionFile}
              onTriggerCommand={handleTriggerCommand}
              onCancel={onCancel}
              onSubmit={submit.submitMessage}
            />
          </div>

          {attachedFooter ? (
            <div
              data-testid="project-composer-attached-footer"
              className="@container/composer-footer flex flex-nowrap items-center justify-between gap-1.5 px-3 py-1.5"
            >
              {attachedFooter}
            </div>
          ) : null}

          <input
            ref={imageInputRef}
            type="file"
            accept="image/*"
            multiple
            style={{ display: "none" }}
            onChange={handleFileChange}
          />
          <input
            ref={fileInputRef}
            type="file"
            multiple
            style={{ display: "none" }}
            onChange={handleFileChange}
          />
          <input
            ref={folderInputRef}
            type="file"
            multiple
            style={{ display: "none" }}
            onChange={handleFolderChange}
          />
        </div>
      </div>
    );
  },
);
