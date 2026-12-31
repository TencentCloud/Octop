import { clamp } from "es-toolkit";
import {
  memo,
  useMemo,
  useState,
  useCallback,
  useRef,
  useEffect,
  type ReactNode,
} from "react";
import {
  Tooltip,
  Button,
  Message,
  MessageContent,
  MessageResponse,
  Textarea,
  cn,
} from "@octop/ui";
import Markdown from "@/components/Markdown/LazyMarkdown";
import { useTranslation } from "react-i18next";
import type { ChatMessage } from "../hooks/useChat";
import UserMessageComposerTags, {
  hasUserComposerTags,
  type ComposerTagLookups,
} from "./UserMessageComposerTags";
import { deriveMessageContent } from "../utils/messageContent";
import { isImeComposing } from "@/utils/ime";
import { useServerTimezone } from "@/hooks/useServerTimezone";
import { useVoiceOutputContext } from "@/context/VoiceOutputContext";
import { prepareSpeechText } from "@/utils/plainTextForSpeech";
import {
  chatStreamErrorAction,
  formatChatStreamError,
  isChatStreamError,
} from "@/utils/chatStreamError";
import { useLayoutMode } from "@/context/LayoutModeContext";
import AskQuestionCard from "@/components/hitl/AskQuestionCard";
import { isConnectorAuthError } from "./ConnectorAuthAction";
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
  MESSAGE_BUBBLE_BASE_CLASS,
  formatErrorDebugTags,
  hasTurnUsage,
} from "./MessageBubbleParts";
import { MessageBubbleAttachments } from "./MessageBubbleAttachments";
import { MessageBubbleErrorCard } from "./MessageBubbleErrorCard";
import { MessageBubbleMetaRow } from "./MessageBubbleMetaRow";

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
  onAskDismiss?: (actions: unknown[], pendingId?: string) => void;
  compact?: boolean;
  groupPosition?: "first" | "middle" | "last" | "only";
  showAvatar?: boolean;
  onRunShellCommand?: (code: string) => void;
  shellCommandDisabled?: boolean;
  shellCommandDisabledTitle?: string;
  readAloud?: boolean;
  /** Turn-level outcome (e.g. 「已停止」) shown just above the action row. */
  statusNotice?: ReactNode;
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
  onAskDismiss,
  compact,
  groupPosition = "only",
  showAvatar = true,
  onRunShellCommand,
  shellCommandDisabled,
  shellCommandDisabledTitle,
  readAloud = true,
  statusNotice,
}: MessageBubbleProps) {
  const { t } = useTranslation();
  const { layoutMode } = useLayoutMode();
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

  useEffect(() => {
    if (!isEditing) return;
    const el = editTextareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${clamp(el.scrollHeight, 120, 360)}px`;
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

  if (message.hitlData) {
    const actions = message.hitlData.action_requests ?? [];
    const hitlStatus = message.hitlData.status ?? "pending";
    if (isAskHitl(actions)) {
      const minimal = layoutMode === "project";
      if (!minimal && hitlStatus === "pending" && message.hitlData.pending_id) {
        return null;
      }
      const questions = extractAskQuestions(actions);
      const pendingId = message.hitlData.pending_id;
      return (
        <div
          className={cn(
            MESSAGE_BUBBLE_BASE_CLASS,
            ASSISTANT_BUBBLE_CLASS,
            compact && "my-0",
          )}
        >
          <div className={ASSISTANT_BUBBLE_CONTENT_CLASS}>
            <AskQuestionCard
              key={pendingId || message.id}
              questions={questions}
              status={hitlStatus}
              answer={message.hitlData.answer}
              variant={minimal ? "minimal" : "default"}
              onSubmit={
                minimal && hitlStatus === "pending" && onHitlDecision
                  ? (answer) =>
                      onHitlDecision(
                        actions.map(() => ({
                          type: "respond",
                          message: answer,
                        })),
                        undefined,
                        pendingId,
                      )
                  : undefined
              }
              onDismiss={
                minimal && hitlStatus === "pending" && onAskDismiss
                  ? () => onAskDismiss(actions, pendingId)
                  : undefined
              }
            />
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
  const swarmReply =
    message.role === "assistant" && message.id.startsWith("swarm:");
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
  const hasAttachments = attachments.length > 0;
  const isLastInGroup = groupPosition === "last" || groupPosition === "only";

  if (!isUser && !isError && !textContent && !hasAttachments) return null;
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

  const showMetaRow =
    isLastInGroup &&
    !hasToolData &&
    (message.timestamp > 0 ||
      showTurnUsage ||
      (isUser &&
        !isEditing &&
        Boolean(message.content || onEditUserMessage || message.steerPending)));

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
                  <MessageBubbleAttachments
                    attachments={attachments}
                    agentId={agentId}
                  />
                  {message.content && (
                    <div data-find-content>{message.content}</div>
                  )}
                </div>
              )}
            </div>
          </div>
        ) : isError ? (
          <MessageBubbleErrorCard
            message={message}
            errorBodyText={errorBodyText}
            errorDebugTags={errorDebugTags}
            errorAction={errorAction}
            connectorAuthError={connectorAuthError}
            onRegenerate={onRegenerate}
            onDisableStreamUsage={onDisableStreamUsage}
          />
        ) : (
          <div
            className={cn(
              "chat-assistant-text relative overflow-visible rounded-none border-0 bg-transparent px-0 py-0 text-sm leading-relaxed wrap-break-word text-foreground shadow-none",
              isGroupedAssistant && "px-0 py-0.5",
            )}
          >
            <MessageBubbleAttachments
              attachments={attachments}
              agentId={agentId}
            />
            {textContent && (
              <MessageResponse
                data-find-content
                className={swarmReply ? "[&_p]:whitespace-pre-line" : undefined}
              >
                <Markdown
                  content={textContent}
                  isStreaming={isStreaming}
                  streamId={message.id}
                  onRunShellCommand={onRunShellCommand}
                  shellCommandDisabled={shellCommandDisabled}
                  shellCommandDisabledTitle={shellCommandDisabledTitle}
                />
              </MessageResponse>
            )}
          </div>
        )}
        {statusNotice ? (
          <div data-slot="turn-status-notice" className="mt-2 min-w-0">
            {statusNotice}
          </div>
        ) : null}
        {showMetaRow && (
          <MessageBubbleMetaRow
            message={message}
            isUser={isUser}
            isEditing={isEditing}
            isStreaming={isStreaming}
            textContent={textContent}
            speechText={speechText}
            speakingId={speakingId}
            readAloud={readAloud}
            showTurnUsage={showTurnUsage}
            serverTimezone={serverTimezone}
            forkDisabled={forkDisabled}
            forkDisabledHint={forkDisabledHint}
            onEditUserMessage={onEditUserMessage}
            onStartEdit={() => {
              setEditText(message.content);
              setIsEditing(true);
            }}
            onWithdrawSteer={onWithdrawSteer}
            onSpeak={speak}
            onRegenerate={swarmReply ? undefined : onRegenerate}
            onForkAssistantMessage={onForkAssistantMessage}
          />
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
