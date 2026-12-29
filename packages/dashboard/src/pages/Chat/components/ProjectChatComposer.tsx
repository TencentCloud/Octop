import {
  forwardRef,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { Badge, cn, PromptInputBody, PromptInputTextarea } from "@octop/ui";
import { useIsMobile } from "@/hooks/useIsMobile";
import { useSlashCommands } from "@/hooks/useSlashCommands";
import type { AgentSubagentSummary } from "@/api/modules/subagents";
import type { ChatAgentOption } from "./ExpertAgentAvatar";
import { useChatAttachments } from "../hooks/useChatAttachments";
import { readInputDraft } from "../hooks/chatStore";
import { useSlashMentionInput } from "../hooks/useSlashMentionInput";
import { toggleExpertMention } from "../utils/expertMention";
import {
  insertSkillSlash,
  parseSkillSlugsInText,
  type SkillTokenRef,
} from "../utils/skillSlash";
import { isSlashCommandText } from "../utils/slashText";
import { useSkillDisplayName } from "../../Agent/Skills/skillDisplayNames";
import { useChatInputSubmit } from "./useChatInputSubmit";
import {
  useChatInputLifecycle,
  type ChatInputHandle,
  type ChatInputProps,
} from "./useChatInputLifecycle";
import SlashCommandMenu from "./SlashCommandMenu";
import MentionPickerMenu from "./MentionPickerMenu";
import ChatInputPreviewBar from "./ChatInputPreviewBar";
import ChatQueuedMessages from "./ChatQueuedMessages";
import { ProjectComposerActionBar } from "./ProjectComposerActionBar";

export const ProjectChatComposer = forwardRef<ChatInputHandle, ChatInputProps>(
  function ProjectChatComposer(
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

    const filteredExperts = useMemo(
      () => availableExperts.filter((a) => a.agent_id !== agentId),
      [availableExperts, agentId],
    );

    return (
      <div
        ref={shellRef}
        id="octop-chat-file-drop"
        data-file-drop-target=""
        data-octop-chat-drop="1"
        data-slot="ai-prompt-input"
        className={cn(
          "chat-input shrink-0 bg-background px-(--chat-column-pad-x,24px) pt-2 pb-3 max-md:px-3 max-md:pt-1.5 max-md:pb-[calc(0.75rem+max(env(safe-area-inset-bottom,0px),var(--keyboard-offset,0px)))] max-md:transition-[padding-bottom] max-md:duration-150 max-md:ease-[ease]",
          submit.showDrop && "group/drop-active",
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

        <div
          data-testid="project-chat-composer"
          className={cn(
            "relative mx-auto my-0 w-full max-w-(--chat-column-max,960px) min-w-0 rounded-2xl border border-border/40 bg-muted/45 transition-[border-color,box-shadow,transform] duration-200 ease-(--octop-ease) dark:border-white/5 dark:bg-zinc-950/75",
            submit.showDrop &&
              "scale-[1.005] border-(--focus-accent) ring-[3px] ring-[color-mix(in_srgb,var(--focus-accent)_18%,transparent)]",
          )}
        >
          {submit.showDrop && (
            <div
              className="pointer-events-none absolute inset-0 z-5 flex items-center justify-center rounded-[inherit] border-[1.5px] border-dashed border-primary bg-background/90 p-3 text-center text-sm font-semibold text-primary select-none"
              data-testid="chat-drop-overlay"
            >
              {t("upload.dropHint", "Drop files or a folder to upload")}
            </div>
          )}

          <div
            data-testid="project-composer-main-box"
            className="relative -mx-px -mt-px flex flex-col rounded-2xl border border-border/45 bg-white px-3.5 pt-2.5 pb-2 transition-colors focus-within:border-border/65 dark:border-white/6 dark:bg-zinc-900 dark:focus-within:border-white/10"
          >
            {onRemoveQueued && onReclaimQueued && (
              <div className="-mx-3.5 -mt-2.5 mb-2 overflow-hidden rounded-t-2xl">
                <ChatQueuedMessages
                  items={queuedItems}
                  onRemove={onRemoveQueued}
                  onReclaim={submit.handleReclaimQueued}
                  onSteer={onSteerQueued}
                />
              </div>
            )}

            <ChatInputPreviewBar
              attachments={attachments}
              uploading={uploading}
              selectedConnectors={selectedConnectors}
              selectedModel={selectedModel}
              availableModels={availableModels}
              availableConnectors={availableConnectors}
              availableKnowledgeBases={availableKnowledgeBases}
              onRemoveAttachment={removeAttachment}
              onConnectorsChange={onConnectorsChange}
              selectedKnowledgeBaseIds={selectedKnowledgeBaseIds}
              onKnowledgeBaseIdsChange={onKnowledgeBaseIdsChange}
              onModelChange={onModelChange}
            />

            <PromptInputBody className="relative flex-row items-end gap-2">
              <PromptInputTextarea
                ref={textareaRef}
                className="chat-user-text min-h-11 max-h-40 flex-1 px-0 py-1 text-base leading-relaxed text-foreground transition-[height] duration-150 placeholder:text-muted-foreground md:text-[15px] max-md:min-h-10"
                value={text}
                onChange={(e) => {
                  userHasEditedRef.current = true;
                  handleTextChange(e.target.value);
                }}
                onKeyDown={handleKeyDown}
                onPaste={handlePaste}
                placeholder={
                  isStreaming || holdSend
                    ? t(
                        "chat.steer.placeholder",
                        "Keep typing to queue a mid-turn steer…",
                      )
                    : (placeholder ??
                      t("chatWelcome.inputPlaceholder", "Message Octop..."))
                }
                rows={1}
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
            </PromptInputBody>

            {mentionMenuOpen && (
              <MentionPickerMenu
                items={mentionItems}
                query={mentionQuery}
                connectors={availableConnectors}
                agents={mentionAgents}
                subagents={availableSubagents}
                filesLoading={filesLoading}
                filesError={filesError}
                filesTruncated={filesTruncated}
                activeIndex={mentionMenuIndex}
                onSelect={handleMentionSelect}
                onHover={setMentionMenuIndex}
              />
            )}

            {slashMenuOpen && slashMenuFlat.length > 0 && (
              <div className="mx-0 mt-1.5 mb-1 max-h-[min(280px,38vh)] overflow-y-auto rounded-md border border-border bg-popover px-1.5 pt-1 pb-0.5 shadow-md animate-[chatShortcutFadeIn_0.12s_ease]">
                <SlashCommandMenu
                  groups={slashMenuGroups}
                  flatItems={slashMenuFlat}
                  activeIndex={slashMenuIndex}
                  disabled={isStreaming || disabled}
                  variant="inline"
                  itemsGridClassName="grid grid-cols-2 gap-x-1.5 gap-y-1 px-0.5 pt-0 pb-1 min-[520px]:grid-cols-3"
                  itemClassName="flex min-w-0 cursor-pointer flex-col items-start gap-0.5 rounded-sm border-0 bg-transparent px-2 py-1.5 text-left text-xs leading-tight text-foreground transition-[background,color] duration-150 disabled:cursor-not-allowed disabled:opacity-40"
                  activeClassName="bg-accent text-accent-foreground"
                  categoryClassName="col-span-full px-1 pt-1.5 pb-1 text-[10px] font-semibold tracking-wider text-muted-foreground uppercase [&:not(:first-child)]:mt-0 [&:not(:first-child)]:border-t [&:not(:first-child)]:border-border [&:not(:first-child)]:pt-1.5"
                  labelClassName="flex w-full min-w-0 items-center gap-1.5 text-xs font-medium [&>span:last-child]:min-w-0 [&>span:last-child]:flex-1 [&>span:last-child]:overflow-hidden [&>span:last-child]:text-ellipsis [&>span:last-child]:whitespace-nowrap"
                  cmdClassName="max-w-full overflow-hidden rounded-xs bg-muted px-1.5 py-px font-mono text-[10px] text-ellipsis whitespace-nowrap text-muted-foreground max-md:text-xs"
                  onSelect={handleSlashSelect}
                  onHover={setSlashMenuIndex}
                  footer={
                    <div className="col-span-full mt-0.5 border-t border-border px-1 pt-1.5 pb-1 text-[10px] tracking-wide text-muted-foreground max-md:text-xs">
                      {t(
                        "slash.menuHint",
                        "↑↓ navigate · Enter confirm · Esc close",
                      )}
                    </div>
                  }
                />
              </div>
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
              onFileSelect={handleFileSelect}
              onFolderSelect={handleFolderSelect}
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
            onChange={handleFileChange}
          />
        </div>
      </div>
    );
  },
);
