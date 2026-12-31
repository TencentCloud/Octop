import { noop } from "es-toolkit";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Bot, FileText, GraduationCap, Terminal } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  Button,
  Message,
  MessageContent,
  Textarea,
  Tooltip,
  cn,
} from "@octop/ui";
import { useCurrentUser } from "@/hooks/useCurrentUser";
import type { FormReceipt } from "@/components/GenerativeUI";
import { useServerTimezone } from "@/hooks/useServerTimezone";
import { isImeComposing } from "@/utils/ime";
import { buildFallbackSlashCommands } from "@/utils/slashFallbackCommands";
import { ProfileAvatar } from "../../Admin/Users/ProfileAvatar";
import { useSkillDisplayName } from "../../Agent/Skills/skillDisplayNames";
import { useChatFilePreview } from "../ChatFilePreviewContext";
import type { ChatMessage } from "../hooks/useChat";
import { accountDisplayName } from "../utils/accountDisplayName";
import { MESSAGE_BUBBLE_BASE_CLASS } from "./MessageBubbleParts";
import { MessageBubbleAttachments } from "./MessageBubbleAttachments";
import { MessageBubbleMetaRow } from "./MessageBubbleMetaRow";
import MessageSender from "./MessageSender";
import UserMessageComposerTags, {
  type ComposerTagLookups,
} from "./UserMessageComposerTags";
import {
  PROJECT_CHIP_BASE_CLASS,
  PROJECT_CHIP_VARIANT_CLASS,
  chipTooltip,
  parseProjectRichText,
  type ProjectRichChipSegment,
} from "./projectRichText";

interface ProjectUserMessageBubbleProps {
  receipt?: FormReceipt;
  message: ChatMessage;
  agentId?: string | null;
  composerLookups?: ComposerTagLookups;
  onEditUserMessage?: (messageId: string, newText: string) => void;
  onWithdrawSteer?: (messageId: string) => void;
  compact?: boolean;
  hideAvatar?: boolean;
}

function ProjectInlineChip({
  segment,
  onOpenFile,
}: {
  segment: ProjectRichChipSegment;
  onOpenFile?: (path: string) => void;
}) {
  const icon =
    segment.chipKind === "skill" ? (
      <span aria-hidden="true" className="shrink-0 text-[0.9em] leading-none">
        {segment.emoji || "✦"}
      </span>
    ) : segment.chipKind === "file" ? (
      <FileText size={12} strokeWidth={2} className="shrink-0 opacity-85" />
    ) : segment.chipKind === "subagent" ? (
      <Bot size={12} strokeWidth={2} className="shrink-0 opacity-85" />
    ) : segment.chipKind === "expert" ? (
      <GraduationCap
        size={12}
        strokeWidth={2}
        className="shrink-0 opacity-85"
      />
    ) : (
      <Terminal size={12} strokeWidth={2} className="shrink-0 opacity-85" />
    );

  const chipClass = cn(
    PROJECT_CHIP_BASE_CLASS,
    PROJECT_CHIP_VARIANT_CLASS[segment.chipKind],
    "text-[0.93em]",
  );

  if (segment.chipKind === "file" && onOpenFile) {
    return (
      <button
        type="button"
        data-project-chip="1"
        data-chip-kind={segment.chipKind}
        title={chipTooltip(segment)}
        onClick={() => onOpenFile(segment.value)}
        className={cn(chipClass, "cursor-pointer border-0")}
      >
        {icon}
        <span className="max-w-60 truncate">{segment.label}</span>
      </button>
    );
  }

  return (
    <span
      data-project-chip="1"
      data-chip-kind={segment.chipKind}
      title={chipTooltip(segment)}
      className={chipClass}
    >
      {icon}
      <span className="max-w-60 truncate">{segment.label}</span>
    </span>
  );
}

function ProjectUserMessageBubble({
  message,
  receipt,
  agentId = null,
  composerLookups,
  onEditUserMessage,
  onWithdrawSteer,
  compact,
  hideAvatar = false,
}: ProjectUserMessageBubbleProps) {
  const { t } = useTranslation();
  const skillDisplayName = useSkillDisplayName();
  const serverTimezone = useServerTimezone();
  const filePreview = useChatFilePreview();
  const currentUser = useCurrentUser();
  const [isEditing, setIsEditing] = useState(false);
  const [editText, setEditText] = useState(message.content);
  const editTextareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!isEditing) return;
    const el = editTextareaRef.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, [isEditing]);

  const userName = accountDisplayName(currentUser);
  const userAvatarUrl = currentUser?.avatar_url;
  const userAvatarIcon = currentUser?.avatar_icon;

  // Omit model and inline skill/expert chips (skills/experts appear inline in rich text).
  const railContext = useMemo(() => {
    const ctx = message.composerContext;
    if (!ctx) return undefined;
    const hasConnectors = Boolean(ctx.connectors?.length);
    const hasKb = Boolean(ctx.knowledgeBaseIds?.length);
    if (!hasConnectors && !hasKb) return undefined;
    return {
      connectors: ctx.connectors,
      knowledgeBaseIds: ctx.knowledgeBaseIds,
    };
  }, [message.composerContext]);

  const commands = useMemo(
    () => composerLookups?.commands ?? buildFallbackSlashCommands(t),
    [composerLookups?.commands, t],
  );

  const segments = useMemo(
    () =>
      parseProjectRichText(message.content ?? "", {
        skills: composerLookups?.skills,
        skillLabelFor: skillDisplayName,
        commands,
        agents: composerLookups?.agents,
        subagents: composerLookups?.subagents,
      }),
    [message.content, composerLookups, skillDisplayName, commands],
  );

  const handleOpenFile = useCallback(
    (path: string) => {
      filePreview?.openFilePreview(path, agentId);
    },
    [filePreview, agentId],
  );

  const handleEditSubmit = useCallback(() => {
    const trimmed = editText.trim();
    if (!trimmed) return;
    setIsEditing(false);
    onEditUserMessage?.(message.id, trimmed);
  }, [editText, message.id, onEditUserMessage]);

  const handleEditCancel = useCallback(() => {
    setIsEditing(false);
    setEditText(message.content);
  }, [message.content]);

  const attachments = message.attachments || [];
  const showMetaRow =
    message.timestamp > 0 ||
    (!isEditing &&
      Boolean(message.content || onEditUserMessage || message.steerPending));

  return (
    <Message
      from="user"
      data-testid="project-user-message-bubble"
      className={cn(
        MESSAGE_BUBBLE_BASE_CLASS,
        "animate-[chatFadeIn_0.25s_ease] max-md:grid-cols-[minmax(0,1fr)_var(--chat-msg-avatar-slot,44px)]",
        Boolean(railContext) && "gap-y-0",
        compact && "my-0",
      )}
    >
      {railContext ? (
        <UserMessageComposerTags
          context={railContext}
          lookups={composerLookups}
        />
      ) : null}

      <MessageContent
        className={cn(
          "col-start-2 min-w-0 max-w-[80%] gap-0 justify-self-end max-md:col-start-1",
          Boolean(railContext) && "row-start-2",
        )}
      >
        <div className="flex w-full items-start justify-end gap-1.5">
          <div className="flex min-w-0 max-w-full flex-[0_1_auto] flex-col items-end">
            {isEditing ? (
              <div className="box-border flex w-[min(560px,70vw)] min-w-[min(320px,100%)] max-w-full flex-col gap-2">
                <Textarea
                  ref={editTextareaRef}
                  className="chat-user-text box-border max-h-90 min-h-30 w-full resize-y overflow-y-auto rounded-xl border-primary bg-background px-3.5 py-3 text-base leading-relaxed text-foreground md:text-[15px]"
                  value={editText}
                  onChange={(e) => setEditText(e.target.value)}
                  rows={4}
                  onKeyDown={(e) => {
                    if (isImeComposing(e)) return;
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      handleEditSubmit();
                    }
                    if (e.key === "Escape") handleEditCancel();
                  }}
                />
                <div className="flex justify-end gap-2">
                  <Button
                    size="sm"
                    variant="default"
                    onClick={handleEditSubmit}
                    type="button"
                  >
                    {t("common.save", "保存并重新发送")}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={handleEditCancel}
                    type="button"
                  >
                    {t("common.cancel", "取消")}
                  </Button>
                </div>
              </div>
            ) : (
              <div
                data-slot="bubble"
                data-variant="project-user"
                data-align="end"
                className="chat-user-text w-fit min-w-0 max-w-full overflow-hidden rounded-2xl rounded-tr-sm border border-border/40 bg-muted/65 px-4 py-2.5 leading-relaxed wrap-break-word whitespace-pre-wrap text-foreground dark:border-white/6 dark:bg-white/7"
              >
                <MessageBubbleAttachments
                  attachments={attachments}
                  agentId={agentId}
                />
                {message.content ? (
                  <div data-find-content>
                    {receipt?.card ??
                      segments.map((seg, idx) =>
                        seg.kind === "text" ? (
                          <span key={idx}>{seg.text}</span>
                        ) : (
                          <ProjectInlineChip
                            key={`${seg.chipKind}-${seg.value}-${idx}`}
                            segment={seg}
                            onOpenFile={
                              filePreview ? handleOpenFile : undefined
                            }
                          />
                        ),
                      )}
                  </div>
                ) : null}
              </div>
            )}
          </div>
        </div>

        {showMetaRow ? (
          <MessageBubbleMetaRow
            message={message}
            receiptText={receipt?.text}
            isUser
            isEditing={isEditing}
            isStreaming={false}
            textContent={message.content ?? ""}
            speechText=""
            speakingId={null}
            readAloud={false}
            showTurnUsage={false}
            serverTimezone={serverTimezone}
            onEditUserMessage={onEditUserMessage}
            onStartEdit={() => {
              setEditText(message.content);
              setIsEditing(true);
            }}
            onWithdrawSteer={onWithdrawSteer}
            onSpeak={noop}
          />
        ) : null}
      </MessageContent>

      {!hideAvatar ? (
        <div
          data-slot="avatar-col"
          className={cn(
            "col-start-3 flex min-w-0 justify-center justify-self-center max-md:col-start-2",
            Boolean(railContext) && "row-start-2",
          )}
        >
          <Tooltip title={userName || undefined} mouseEnterDelay={0.35}>
            <MessageSender
              name={userName}
              avatar={
                <ProfileAvatar
                  url={userAvatarUrl}
                  icon={userAvatarIcon}
                  kind="user"
                  className="inline-flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-full select-none [&_img]:size-full [&_img]:object-cover [&_svg]:size-4.5"
                />
              }
            />
          </Tooltip>
        </div>
      ) : null}
    </Message>
  );
}

export default memo(ProjectUserMessageBubble);
