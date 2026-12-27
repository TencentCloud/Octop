import { memo, useMemo, useState, useCallback, useRef, useEffect } from "react";
import {
  Tooltip,
  Badge,
  Button,
  Message,
  MessageAction,
  MessageActions,
  MessageContent,
  MessageResponse,
  Textarea,
  cn,
} from "@octop/ui";
import Markdown from "@/components/Markdown/LazyMarkdown";
import {
  RotateCcw,
  Pencil,
  Undo2,
  Volume2,
  Settings,
  GitFork,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import type { ChatMessage } from "../hooks/useChat";
import UserMessageComposerTags, {
  hasUserComposerTags,
  type ComposerTagLookups,
} from "./UserMessageComposerTags";
import { deriveMessageContent } from "../utils/messageContent";
import { inferKindFromNameAndMime } from "../utils/chatAttachments";
import { ChatMediaPlayer } from "./ChatMediaPlayer";
import { isImeComposing } from "@/utils/ime";
import { formatMessageTime } from "@/utils/formatMessageTime";
import { useServerTimezone } from "@/hooks/useServerTimezone";
import { useVoiceOutputContext } from "@/context/VoiceOutputContext";
import { prepareSpeechText } from "@/utils/plainTextForSpeech";
import {
  chatStreamErrorAction,
  formatChatStreamError,
  isChatStreamError,
} from "@/utils/chatStreamError";
import AskQuestionCard from "@/components/hitl/AskQuestionCard";
import {
  ConnectorAuthAction,
  isConnectorAuthError,
} from "./ConnectorAuthAction";
import HitlApprovalCard from "@/components/hitl/HitlApprovalCard";
import { managedRunnerId } from "../../Experts/components/ManagedAvatarMark";
import { incomingShareProps } from "@/components/SharedResourceBadge";
import MessageSender, { ExpertMessageAvatar } from "./MessageSender";
import { useCurrentUser } from "@/hooks/useCurrentUser";
import { useAgent } from "@/context/AgentContext";
import {
  isTeamAgent,
  isTeamHostSpeaker as isTeamHostSpeakerId,
  resolveSpeakerFace,
} from "@/utils/teamAgent";
import { rewritePeerSpeakerId } from "@/utils/remoteExpert";
import { accountDisplayName } from "../utils/accountDisplayName";
import { ProfileAvatar } from "../../Admin/Users/ProfileAvatar";
import {
  extractAskQuestions,
  isAskHitl,
  type HitlDecisionHandler,
} from "@/api/types/hitl";
import {
  ASSISTANT_BUBBLE_CLASS,
  ASSISTANT_BUBBLE_CONTENT_CLASS,
  ASSISTANT_MSG_ACTION_BTN_CLASS,
  CopyButton,
  ERROR_RETRY_BTN_CLASS,
  FileAttachmentList,
  ImageGallery,
  MEDIA_LIST_CLASS,
  MESSAGE_BUBBLE_BASE_CLASS,
  TurnUsageInfo,
  USER_MSG_ACTION_BTN_CLASS,
  formatErrorDebugTags,
  hasTurnUsage,
} from "./MessageBubbleParts";
export { ToolDetailsInline } from "./MessageBubbleParts";

interface MessageBubbleProps {
  message: ChatMessage;
  agentId?: string | null;
  composerLookups?: ComposerTagLookups;
  onRegenerate?: (messageId: string) => void;
  /** Turn off streamed token usage then retry (invalid_request / MindIE). */
  onDisableStreamUsage?: () => Promise<boolean>;
  onEditUserMessage?: (messageId: string, newText: string) => void;
  onWithdrawSteer?: (messageId: string) => void;
  onForkAssistantMessage?: (messageId: string) => void;
  forkDisabled?: boolean;
  forkDisabledHint?: string;
  onHitlDecision?: HitlDecisionHandler;

  /** When true, the outer bubble uses reduced spacing (part of a group). */
  compact?: boolean;
  /** Position within an assistant group — controls border-radius & meta visibility. */
  groupPosition?: "first" | "middle" | "last" | "only";
  /** Assistant avatar. Hide when the turn already shows one on the process row. */
  showAvatar?: boolean;
  onRunShellCommand?: (code: string) => void;
  shellCommandDisabled?: boolean;
  shellCommandDisabledTitle?: string;
  /** Public transcripts hide this. It calls the signed-in voice API. */
  readAloud?: boolean;
}

function MessageBubble({
  message,
  agentId = null,
  composerLookups,
  onRegenerate,
  onDisableStreamUsage,
  onEditUserMessage,
  onWithdrawSteer,
  onForkAssistantMessage,
  forkDisabled,
  forkDisabledHint,
  onHitlDecision,
  compact,
  groupPosition = "only",
  showAvatar = true,
  onRunShellCommand,
  shellCommandDisabled,
  shellCommandDisabledTitle,
  readAloud = true,
}: MessageBubbleProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const serverTimezone = useServerTimezone();
  const user = useCurrentUser();
  const isOwnMessage =
    message.author == null ||
    (user != null && message.author.userId === user.id);
  const authorName = accountDisplayName(
    isOwnMessage
      ? user
      : {
          display_name: message.author?.displayName,
          username: message.author?.username,
        },
  );
  const userAvatarUrl = isOwnMessage
    ? user?.avatar_url
    : message.author?.avatarUrl;
  const userAvatarIcon = isOwnMessage
    ? user?.avatar_icon
    : message.author?.avatarIcon;
  const { agents, activeAgent } = useAgent((state) => ({
    agents: state.agents,
    activeAgent: state.activeAgent,
  }));
  const isTeamRoom = isTeamAgent(activeAgent);
  const speakerId =
    rewritePeerSpeakerId(
      activeAgent?.agent_id,
      message.speakerAgentId || agentId,
    ) ||
    message.speakerAgentId ||
    agentId;
  const isTeamHostSpeaker = isTeamHostSpeakerId(
    isTeamRoom,
    speakerId,
    activeAgent?.agent_id,
  );
  const expert = useMemo(
    () =>
      resolveSpeakerFace(agents, activeAgent?.members, speakerId) ||
      (isTeamHostSpeaker || !isTeamRoom ? activeAgent : undefined),
    [speakerId, agents, activeAgent, isTeamHostSpeaker, isTeamRoom],
  );
  const shareFace = message.speakerFace;
  const faceName = expert?.name || shareFace?.name || undefined;
  const faceIconUrl = expert?.icon_url || shareFace?.iconUrl || undefined;
  const faceIconName = expert?.icon_name || shareFace?.iconName || undefined;
  const faceColor = expert?.color || shareFace?.color || undefined;
  const avatarTooltip = isTeamHostSpeaker
    ? t("chat.teamHostHover", {
        name: activeAgent?.name || faceName || "",
      })
    : faceName;
  const avatarProfileId = isTeamHostSpeaker
    ? activeAgent?.agent_id
    : speakerId || shareFace?.name;
  const userName = authorName || accountDisplayName(user);

  const [isEditing, setIsEditing] = useState(false);
  const [editText, setEditText] = useState(message.content);
  const editTextareaRef = useRef<HTMLTextAreaElement>(null);

  const { speakingId, speak } = useVoiceOutputContext();

  const handleEditSubmit = useCallback(() => {
    if (onEditUserMessage && editText.trim()) {
      onEditUserMessage(message.id, editText.trim());
    }
    setIsEditing(false);
  }, [onEditUserMessage, message.id, editText]);

  const handleEditCancel = useCallback(() => {
    setEditText(message.content);
    setIsEditing(false);
  }, [message.content]);

  // Grow the edit box with content so short/long messages both feel usable.
  useEffect(() => {
    if (!isEditing) return;
    const el = editTextareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(Math.max(el.scrollHeight, 120), 360)}px`;
  }, [isEditing, editText]);
  const showTurnUsage = hasTurnUsage(message);
  const errorDebugTags = useMemo(
    () => formatErrorDebugTags(message.errorInfo),
    [message.errorInfo],
  );

  const { textContent } = useMemo(
    () => deriveMessageContent(message),
    [message],
  );
  const speechText = useMemo(
    () => prepareSpeechText(textContent),
    [textContent],
  );

  if (message.role === "system" && message.type === "compacted") {
    const count = message.compaction?.summarizedCount ?? 0;
    const label =
      count > 0
        ? t("chat.contextCompacted", {
            count,
            defaultValue:
              "Context compacted ({{count}} earlier messages summarized)",
          })
        : t("chat.contextCompactedGeneric", "Context compacted");
    return (
      <div
        role="status"
        className="my-2 flex items-center justify-center gap-2 px-4 text-xs text-muted-foreground"
      >
        <span className="h-px max-w-16 flex-1 bg-border" aria-hidden />
        <span className="rounded-full border border-border bg-muted/60 px-2.5 py-0.5">
          {label}
        </span>
        <span className="h-px max-w-16 flex-1 bg-border" aria-hidden />
      </div>
    );
  }

  if (message.hitlData) {
    const actions = message.hitlData.action_requests ?? [];
    const hitlStatus = message.hitlData.status ?? "pending";
    if (isAskHitl(actions)) {
      // Recoverable pending questions stay in ChatPage's composer dock.
      // Reconstructed history without pending_id stays in the transcript.
      if (hitlStatus === "pending" && message.hitlData.pending_id) return null;
      const questions = extractAskQuestions(actions);
      return (
        <div
          className={cn(
            MESSAGE_BUBBLE_BASE_CLASS,
            ASSISTANT_BUBBLE_CLASS,
            compact && "my-0",
          )}
        >
          <div className={ASSISTANT_BUBBLE_CONTENT_CLASS}>
            <AskQuestionCard questions={questions} status={hitlStatus} />
          </div>
        </div>
      );
    }
    return (
      <div
        className={cn(
          MESSAGE_BUBBLE_BASE_CLASS,
          ASSISTANT_BUBBLE_CLASS,
          compact && "my-0",
        )}
      >
        <div className={ASSISTANT_BUBBLE_CONTENT_CLASS}>
          <HitlApprovalCard
            actions={actions}
            status={hitlStatus}
            resolution={message.hitlData.resolution}
            pendingId={message.hitlData.pending_id}
            speakerName={
              isTeamRoom && !isTeamHostSpeaker ? expert?.name : undefined
            }
            onDecision={onHitlDecision}
          />
        </div>
      </div>
    );
  }

  const isUser = message.role === "user";
  const showUserComposerTags =
    isUser && !isEditing && hasUserComposerTags(message.composerContext);
  const isStreaming = message.status === "streaming";
  const hasToolData = !!message.toolData;
  const isError =
    message.status === "error" ||
    (!isUser && !hasToolData && isChatStreamError(textContent));
  const errorSource = isError
    ? message.errorInfo?.message?.trim() || textContent
    : textContent;
  const errorBodyText = isError
    ? formatChatStreamError(errorSource, t)
    : textContent;
  const errorAction = isError ? chatStreamErrorAction(errorSource) : null;
  const connectorAuthError =
    isError && isConnectorAuthError(message.errorInfo?.code, errorSource);
  const attachments = message.attachments || [];
  const imageAttachments = attachments.filter(
    (attachment) =>
      inferKindFromNameAndMime(
        attachment.mediaType,
        attachment.filename,
        attachment.kind,
      ) === "image",
  );
  const videoAttachments = attachments.filter(
    (attachment) =>
      inferKindFromNameAndMime(
        attachment.mediaType,
        attachment.filename,
        attachment.kind,
      ) === "video",
  );
  const audioAttachments = attachments.filter(
    (attachment) =>
      inferKindFromNameAndMime(
        attachment.mediaType,
        attachment.filename,
        attachment.kind,
      ) === "audio",
  );
  const fileAttachments = attachments.filter(
    (attachment) =>
      inferKindFromNameAndMime(
        attachment.mediaType,
        attachment.filename,
        attachment.kind,
      ) === "file",
  );
  const hasAttachments = attachments.length > 0;

  // Determine if this bubble is at the top/bottom of an assistant group
  const isLastInGroup = groupPosition === "last" || groupPosition === "only";

  // For skip-render checks: answer bubble only shows text and attachments.
  // An error still renders its box when the body is only a title.
  if (!isUser && !isError && !textContent && !hasAttachments) {
    return null;
  }

  if (
    !isUser &&
    !isError &&
    !hasAttachments &&
    textContent &&
    !textContent.trim()
  ) {
    return null;
  }

  const isGroupedAssistant =
    !isUser &&
    !isError &&
    (groupPosition === "first" ||
      groupPosition === "middle" ||
      groupPosition === "last");

  const showSender =
    (isUser || groupPosition === "first" || groupPosition === "only") &&
    (isUser || showAvatar);
  const senderAvatar = !showSender ? null : isUser ? (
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
  ) : expert || shareFace || avatarProfileId ? (
    <ExpertMessageAvatar
      name={faceName || avatarProfileId}
      color={faceColor}
      iconName={faceIconName}
      iconUrl={faceIconUrl}
      tooltip={avatarTooltip}
      profileAgentId={avatarProfileId}
      managedRunner={managedRunnerId(expert)}
      {...incomingShareProps(expert)}
    />
  ) : null;

  return (
    <Message
      from={isUser ? "user" : "assistant"}
      className={cn(
        MESSAGE_BUBBLE_BASE_CLASS,
        isUser
          ? "animate-[chatFadeIn_0.25s_ease] max-md:grid-cols-[minmax(0,1fr)_var(--chat-msg-avatar-slot,44px)]"
          : ASSISTANT_BUBBLE_CLASS,
        showUserComposerTags && "gap-y-0",
        compact && "my-0",
      )}
    >
      {!isUser && senderAvatar ? (
        <div
          data-slot="avatar-col"
          className="col-start-1 flex min-w-0 justify-center justify-self-center max-md:col-start-1 max-md:row-start-1"
        >
          {senderAvatar}
        </div>
      ) : null}
      {showUserComposerTags ? (
        <UserMessageComposerTags
          context={message.composerContext}
          lookups={composerLookups}
        />
      ) : null}
      <MessageContent
        className={cn(
          "gap-0",
          isUser
            ? "col-start-2 min-w-0 max-w-[80%] justify-self-end max-md:col-start-1"
            : ASSISTANT_BUBBLE_CONTENT_CLASS,
          isError && "text-foreground",
          isUser && showUserComposerTags && "row-start-2",
        )}
      >
        {isUser ? (
          <div className="flex w-full items-start justify-end gap-1.5">
            <div className="flex flex-[0_1_auto] min-w-0 max-w-full flex-col items-end">
              {isEditing ? (
                <div className="box-border flex w-[min(560px,70vw)] min-w-[min(320px,100%)] max-w-full flex-col gap-2">
                  <Textarea
                    ref={editTextareaRef}
                    className="chat-user-text box-border max-h-90 min-h-30 w-full resize-y overflow-y-auto rounded-xl border-primary bg-background px-3.5 py-3 text-base leading-relaxed text-foreground md:text-[15px]"
                    value={editText}
                    onChange={(e) => setEditText(e.target.value)}
                    autoFocus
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
                  data-variant="muted"
                  data-align="end"
                  className="chat-user-text w-fit max-w-full min-w-0 overflow-hidden rounded-xl border border-transparent bg-muted px-3 py-2 leading-relaxed wrap-break-word whitespace-pre-wrap text-foreground"
                >
                  {imageAttachments.length > 0 && (
                    <ImageGallery images={imageAttachments} agentId={agentId} />
                  )}
                  {videoAttachments.length > 0 && (
                    <div className={MEDIA_LIST_CLASS}>
                      {videoAttachments.map((attachment, idx) => (
                        <ChatMediaPlayer
                          key={`${attachment.url}-${idx}`}
                          url={attachment.url}
                          filename={attachment.filename}
                          workspacePath={attachment.workspacePath}
                          mediaType={attachment.mediaType}
                          kind="video"
                          agentId={agentId}
                        />
                      ))}
                    </div>
                  )}
                  {audioAttachments.length > 0 && (
                    <div className={MEDIA_LIST_CLASS}>
                      {audioAttachments.map((attachment, idx) => (
                        <ChatMediaPlayer
                          key={`${attachment.url}-${idx}`}
                          url={attachment.url}
                          filename={attachment.filename}
                          workspacePath={attachment.workspacePath}
                          mediaType={attachment.mediaType}
                          kind="audio"
                          agentId={agentId}
                        />
                      ))}
                    </div>
                  )}
                  {fileAttachments.length > 0 && (
                    <FileAttachmentList
                      files={fileAttachments}
                      agentId={agentId}
                    />
                  )}
                  {message.content && <div>{message.content}</div>}
                </div>
              )}
            </div>
          </div>
        ) : (
          <>
            {isError ? (
              <div className="flex flex-col gap-2 rounded-xl border border-primary/35 bg-primary/5 px-3.5 py-3">
                <div className="flex items-center gap-1.5">
                  <span className="text-sm text-primary">⚠</span>
                  <span className="text-sm font-semibold text-primary">
                    {t("chat.errorOccurred", "出现错误")}
                  </span>
                </div>
                {errorBodyText && (
                  <div className="text-sm leading-relaxed wrap-break-word whitespace-pre-wrap text-foreground">
                    {errorBodyText}
                  </div>
                )}
                {errorDebugTags.length > 0 && (
                  <div className="mt-1 flex flex-wrap gap-1.5">
                    {errorDebugTags.map((tag) => (
                      <Badge
                        key={tag}
                        variant="outline"
                        className="rounded-full text-[10px] text-destructive select-text"
                      >
                        {tag}
                      </Badge>
                    ))}
                  </div>
                )}
                {(errorAction || onRegenerate || connectorAuthError) && (
                  <div className="flex flex-wrap gap-2 self-start">
                    {connectorAuthError ? (
                      <ConnectorAuthAction
                        details={message.errorInfo?.details}
                        onAuthorized={
                          onRegenerate
                            ? () => onRegenerate(message.id)
                            : undefined
                        }
                      />
                    ) : null}
                    {errorAction?.fix === "disable_stream_usage" &&
                    onDisableStreamUsage ? (
                      <Button
                        variant="outline"
                        size="sm"
                        className={ERROR_RETRY_BTN_CLASS}
                        onClick={() => {
                          void onDisableStreamUsage().then((ok) => {
                            if (ok) onRegenerate?.(message.id);
                          });
                        }}
                        type="button"
                      >
                        <RotateCcw className="size-3.5" />
                        {t(errorAction.labelKey)}
                      </Button>
                    ) : errorAction ? (
                      <Button
                        variant="outline"
                        size="sm"
                        className={ERROR_RETRY_BTN_CLASS}
                        onClick={() => navigate(errorAction.path)}
                        type="button"
                      >
                        <Settings className="size-3.5" />
                        {t(errorAction.labelKey)}
                      </Button>
                    ) : null}
                    {onRegenerate && (
                      <Button
                        variant="outline"
                        size="sm"
                        className={ERROR_RETRY_BTN_CLASS}
                        onClick={() => onRegenerate(message.id)}
                        type="button"
                      >
                        <RotateCcw className="size-3.5" />
                        {t("chat.retry", "重试")}
                      </Button>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <div
                className={cn(
                  "chat-assistant-text relative overflow-visible rounded-none border-0 bg-transparent px-0 py-0 text-sm leading-relaxed wrap-break-word text-foreground shadow-none",
                  isGroupedAssistant && "px-0 py-0.5",
                )}
              >
                {imageAttachments.length > 0 && (
                  <ImageGallery images={imageAttachments} agentId={agentId} />
                )}
                {videoAttachments.length > 0 && (
                  <div className={MEDIA_LIST_CLASS}>
                    {videoAttachments.map((attachment, idx) => (
                      <ChatMediaPlayer
                        key={`${attachment.url}-${idx}`}
                        url={attachment.url}
                        filename={attachment.filename}
                        workspacePath={attachment.workspacePath}
                        mediaType={attachment.mediaType}
                        kind="video"
                        agentId={agentId}
                      />
                    ))}
                  </div>
                )}
                {audioAttachments.length > 0 && (
                  <div className={MEDIA_LIST_CLASS}>
                    {audioAttachments.map((attachment, idx) => (
                      <ChatMediaPlayer
                        key={`${attachment.url}-${idx}`}
                        url={attachment.url}
                        filename={attachment.filename}
                        workspacePath={attachment.workspacePath}
                        mediaType={attachment.mediaType}
                        kind="audio"
                        agentId={agentId}
                      />
                    ))}
                  </div>
                )}
                {fileAttachments.length > 0 && (
                  <FileAttachmentList
                    files={fileAttachments}
                    agentId={agentId}
                  />
                )}
                {textContent && (
                  <MessageResponse>
                    <Markdown
                      content={textContent}
                      isStreaming={isStreaming}
                      onRunShellCommand={onRunShellCommand}
                      shellCommandDisabled={shellCommandDisabled}
                      shellCommandDisabledTitle={shellCommandDisabledTitle}
                    />
                  </MessageResponse>
                )}
              </div>
            )}
          </>
        )}
        {/* Meta row: last-in-group only. Timestamp shows on message hover.
            User time sits left of copy/edit; assistant time sits right of the icons. */}
        {isLastInGroup &&
          !hasToolData &&
          (message.timestamp > 0 ||
            showTurnUsage ||
            (isUser &&
              !isEditing &&
              Boolean(
                message.content || onEditUserMessage || message.steerPending,
              ))) && (
            <div
              className={cn(
                "mt-1.5 flex w-full max-w-full min-w-0 flex-wrap items-center gap-2 px-0 py-0 text-xs font-medium text-muted-foreground opacity-[0.72] transition-[opacity,color] duration-200 group-hover/msg-bubble:opacity-95 group-focus-within/msg-bubble:opacity-95",
                isUser && "flex-nowrap justify-end",
              )}
            >
              {isUser && message.timestamp > 0 && (
                <span className="hidden whitespace-nowrap select-none group-hover/msg-bubble:inline group-focus-within/msg-bubble:inline max-md:inline">
                  {formatMessageTime(message.timestamp, serverTimezone)}
                </span>
              )}
              {isUser &&
                !isEditing &&
                (message.content ||
                  onEditUserMessage ||
                  message.steerPending) && (
                  <MessageActions
                    className="m-0 flex items-center justify-end gap-1 p-0"
                    role="group"
                  >
                    {message.content ? (
                      <CopyButton text={message.content} />
                    ) : null}
                    {onWithdrawSteer && message.steerPending ? (
                      <MessageAction
                        className={USER_MSG_ACTION_BTN_CLASS}
                        onClick={() => onWithdrawSteer(message.id)}
                        tooltip={t("chat.steer.withdraw")}
                        label={t("chat.steer.withdraw")}
                      >
                        <Undo2 size={13} />
                      </MessageAction>
                    ) : null}
                    {onEditUserMessage ? (
                      <MessageAction
                        className={USER_MSG_ACTION_BTN_CLASS}
                        onClick={() => {
                          setEditText(message.content);
                          setIsEditing(true);
                        }}
                        tooltip={t("common.edit")}
                        label={t("common.edit")}
                      >
                        <Pencil size={13} />
                      </MessageAction>
                    ) : null}
                  </MessageActions>
                )}
              {!isUser && message.timestamp > 0 && (
                <div className="mt-0 flex max-w-full min-w-0 items-center gap-0.5 px-0 text-xs font-medium text-muted-foreground select-none">
                  {!isStreaming && textContent && (
                    <CopyButton
                      text={textContent}
                      className={ASSISTANT_MSG_ACTION_BTN_CLASS}
                      iconClassName="size-3.5"
                    />
                  )}
                  {!isUser && !isStreaming && readAloud && speechText && (
                    <MessageAction
                      className={cn(
                        ASSISTANT_MSG_ACTION_BTN_CLASS,
                        speakingId === message.id &&
                          "border-primary! text-primary! opacity-100!",
                      )}
                      onClick={(e) => {
                        e.stopPropagation();
                        speak(message.id, textContent);
                      }}
                      tooltip={t("voice.readAloud", "朗读")}
                    >
                      <Volume2 className="size-3.5" />
                    </MessageAction>
                  )}
                  {!isUser && !isStreaming && onRegenerate && (
                    <MessageAction
                      className={ASSISTANT_MSG_ACTION_BTN_CLASS}
                      onClick={() => onRegenerate(message.id)}
                      tooltip={t("chat.regenerate", "重新生成")}
                    >
                      <RotateCcw className="size-3.5" />
                    </MessageAction>
                  )}
                  {!isUser && !isStreaming && onForkAssistantMessage && (
                    <MessageAction
                      className={ASSISTANT_MSG_ACTION_BTN_CLASS}
                      onClick={() => onForkAssistantMessage(message.id)}
                      disabled={forkDisabled}
                      tooltip={
                        forkDisabled && forkDisabledHint
                          ? forkDisabledHint
                          : t("chat.forkFromHere")
                      }
                      label={t("chat.forkFromHere")}
                    >
                      <GitFork className="size-3.5" />
                    </MessageAction>
                  )}
                  {showTurnUsage && <TurnUsageInfo message={message} />}
                  <span className="hidden whitespace-nowrap group-hover/msg-bubble:inline group-focus-within/msg-bubble:inline max-md:inline">
                    {formatMessageTime(message.timestamp, serverTimezone)}
                  </span>
                </div>
              )}
              {!(message.timestamp > 0) && showTurnUsage && (
                <TurnUsageInfo message={message} />
              )}
            </div>
          )}
      </MessageContent>
      {isUser && senderAvatar ? (
        <div
          data-slot="avatar-col"
          className={cn(
            "col-start-3 flex min-w-0 justify-center justify-self-center max-md:col-start-2",
            showUserComposerTags && "row-start-2",
          )}
        >
          {senderAvatar}
        </div>
      ) : null}
    </Message>
  );
}

export default memo(MessageBubble);
