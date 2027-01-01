import { forwardRef, type HTMLAttributes, type ReactNode } from "react";
import { Button, cn, ConversationContent, Loader } from "@octop/ui";
import { UserContent } from "@/components/GenerativeUI";
import { isProjectRuntimeId } from "@/api/modules/workspaces";
import type { HitlDecisionHandler } from "@/api/types/hitl";
import type { ChatMessage } from "../hooks/useChat";
import type { ComposerTagLookups } from "./UserMessageComposerTags";
import MessageBubble from "./MessageBubble";
import ProjectUserMessageBubble from "./ProjectUserMessageBubble";
import AssistantTurnView from "./AssistantTurnView";
import { isLiveAssistantTurn } from "./liveAssistantTurn";
import GeneratingIndicator from "./GeneratingIndicator";
import { type MessageGroup } from "../utils/messageGrouping";
import { type Components } from "react-virtuoso";

export const TURN_INSET_CLASS =
  "grid w-full max-w-full min-w-0 box-border justify-center grid-cols-[var(--chat-msg-avatar-slot,48px)_minmax(0,var(--chat-column-max,960px))_var(--chat-msg-avatar-slot,48px)] gap-x-(--chat-msg-gutter,0px) max-md:grid-cols-[var(--chat-msg-avatar-slot,44px)_minmax(0,1fr)] max-md:gap-x-(--chat-msg-gutter) *:col-start-2 *:min-w-0 max-md:*:col-[2/-1]";

export const MESSAGE_LIST_CLASS =
  "messageList relative flex-1 overflow-y-auto pt-5 pr-0 pb-4 max-md:pt-3.5 max-md:pb-3.5";

export const MESSAGE_LIST_INNER_CLASS =
  "messageListInner box-border mx-auto w-full min-w-70 px-(--chat-column-pad-x,24px) max-md:[--chat-column-pad-x:var(--chat-column-pad-x-narrow,12px)] max-md:[--chat-msg-avatar-slot:36px] max-md:[--chat-msg-gutter:8px]";

export const MESSAGE_LIST_NO_AVATAR_CLASS =
  "[--chat-msg-avatar-slot:0px] [--chat-msg-gutter:0px] max-md:[--chat-msg-avatar-slot:0px] max-md:[--chat-msg-gutter:0px]";

/** Virtualize long threads; short chats keep the simpler DOM path. */
export const VIRTUALIZE_THRESHOLD = 30;

/** Virtuoso prepend anchor — count down when older pages are prepended. */
export const VIRTUOSO_START_INDEX = 1_000_000;

export interface VirtuosoListContext {
  historyHeader: ReactNode;
  footer: ReactNode;
  hideAvatars?: boolean;
}

type VirtuosoListProps = HTMLAttributes<HTMLDivElement> & {
  context?: VirtuosoListContext;
};

const VirtuosoList = forwardRef<HTMLDivElement, VirtuosoListProps>(
  function VirtuosoList(
    { style, children, className, context, ...props },
    ref,
  ) {
    return (
      <ConversationContent
        ref={ref}
        {...props}
        style={style}
        className={cn(
          MESSAGE_LIST_INNER_CLASS,
          context?.hideAvatars && MESSAGE_LIST_NO_AVATAR_CLASS,
          "gap-0 py-0",
          className,
        )}
      >
        {children}
      </ConversationContent>
    );
  },
);

/** Stable identity — avoid remounting Header/Footer on every parent render. */
export const virtuosoComponents: Components<MessageGroup, VirtuosoListContext> =
  {
    List: VirtuosoList as Components<MessageGroup, VirtuosoListContext>["List"],
    Header: ({ context }) =>
      context?.historyHeader ? <div>{context.historyHeader}</div> : null,
    Footer: ({ context }) =>
      context?.footer ? (
        <div
          className={cn(
            MESSAGE_LIST_INNER_CLASS,
            context.hideAvatars && MESSAGE_LIST_NO_AVATAR_CLASS,
          )}
        >
          {context.footer}
        </div>
      ) : null,
  };

export interface MessageListProps {
  messages: ChatMessage[];
  agentId?: string | null;
  composerLookups?: ComposerTagLookups;
  loading?: boolean;
  historyHasMore?: boolean;
  historyLoadingMore?: boolean;
  historyRefreshing?: boolean;
  /** Return false when the load did not start (caller must release any latch). */
  onLoadMoreHistory?: (
    limit?: number,
  ) => boolean | void | Promise<boolean | void>;
  onLoadNewerHistory?: (
    limit?: number,
  ) => boolean | void | Promise<boolean | void>;
  historyHasNewer?: boolean;
  onRefreshHistory?: () => void;
  pauseAutoScroll?: boolean;
  targetAnchorKey?: string | null;
  findHost?: HTMLElement | null;
  historyError?: boolean;
  anchorStale?: boolean;
  anchorNotice?: "stale" | "empty" | "generation" | null;
  onBackToLatest?: () => void;
  isStreaming?: boolean;
  /** Speakers still generating (tool gaps after composer unlock). */
  liveSpeakers?: ReadonlyArray<string>;
  thinkingStartedAt?: number | null;
  sessionKey?: string;
  onRegenerate?: (messageId: string) => void;
  onDisableStreamUsage?: () => Promise<boolean>;
  onEditUserMessage?: (messageId: string, newText: string) => void;
  onWithdrawSteer?: (messageId: string) => void;
  onForkAssistantMessage?: (messageId: string) => void;
  forkDisabled?: boolean;
  forkDisabledHint?: string;
  onAcpPermissionSelect?: (message: string) => void;
  onHitlDecision?: HitlDecisionHandler;
  onAskDismiss?: (actions: unknown[], pendingId?: string) => void;
  onOpenBrowser?: () => void;
  onEditFile?: () => void;
  onRunShellCommand?: (code: string) => void;
  shellCommandDisabled?: boolean;
  shellCommandDisabledTitle?: string;
  compactProcess?: boolean;
  /** Use dedicated Project Mode rich-text user message bubbles. */
  projectStyle?: boolean;
  /** Notify chat chrome when the in-thread turn rail is shown (for gutter align). */
  onTurnRailVisibilityChange?: (visible: boolean) => void;
  /** Optional inline turn status notice rendered below the last message. */
  turnStatusNotice?: ReactNode;
  /**
   * Turn outcome (「已停止」etc.) rendered inside the last assistant bubble,
   * directly above its action row — reads as part of the turn, not the footer.
   */
  turnNotice?: ReactNode;
}

export interface GroupRenderContext {
  agentId?: string | null;
  composerLookups?: ComposerTagLookups;
  isStreaming?: boolean;
  liveSpeakers?: ReadonlyArray<string>;
  lastBrowserGroupIndex: number;
  lastAssistantGroupIndex: number;
  lastUserGroupIndex: number;
  onRegenerate?: (messageId: string) => void;
  onDisableStreamUsage?: () => Promise<boolean>;
  onEditUserMessage?: (messageId: string, newText: string) => void;
  onWithdrawSteer?: (messageId: string) => void;
  onForkAssistantMessage?: (messageId: string) => void;
  forkDisabled?: boolean;
  forkDisabledHint?: string;
  onAcpPermissionSelect?: (message: string) => void;
  onHitlDecision?: HitlDecisionHandler;
  onAskDismiss?: (actions: unknown[], pendingId?: string) => void;
  onOpenBrowser?: () => void;
  onEditFile?: () => void;
  onRunShellCommand?: (code: string) => void;
  shellCommandDisabled?: boolean;
  shellCommandDisabledTitle?: string;
  compactProcess?: boolean;
  projectStyle?: boolean;
  registerBubbleRef: (messageId: string, el: HTMLDivElement | null) => void;
  targetAnchorKey?: string | null;
  turnNotice?: ReactNode;
}

export function renderMessageGroup(
  group: MessageGroup,
  groupIndex: number,
  ctx: GroupRenderContext,
) {
  const openBrowserHandler =
    ctx.onOpenBrowser && groupIndex === ctx.lastBrowserGroupIndex
      ? ctx.onOpenBrowser
      : undefined;
  const afterLatestUser = groupIndex > ctx.lastUserGroupIndex;
  const isTurnInProgress = isLiveAssistantTurn({
    isStreaming: Boolean(ctx.isStreaming),
    groupIndex,
    lastAssistantGroupIndex: ctx.lastAssistantGroupIndex,
    lastUserGroupIndex: ctx.lastUserGroupIndex,
  });

  const hideAvatars = Boolean(
    ctx.projectStyle && isProjectRuntimeId(ctx.agentId),
  );
  if (!group.isGroup || group.messages.length === 1) {
    const msg = group.messages[0];
    if (msg.role === "assistant") {
      return (
        <div
          data-message-id={msg.id}
          data-anchor-key={msg.anchorKey}
          data-search-anchor={
            ctx.targetAnchorKey && msg.anchorKey === ctx.targetAnchorKey
              ? "true"
              : undefined
          }
          data-role="assistant"
          ref={(el) => {
            ctx.registerBubbleRef(msg.id, el);
          }}
        >
          <AssistantTurnView
            messages={[msg]}
            agentId={ctx.agentId}
            isTurnInProgress={isTurnInProgress}
            afterLatestUser={afterLatestUser}
            liveSpeakers={ctx.liveSpeakers}
            onRegenerate={ctx.onRegenerate}
            onDisableStreamUsage={ctx.onDisableStreamUsage}
            onEditUserMessage={ctx.onEditUserMessage}
            onForkAssistantMessage={ctx.onForkAssistantMessage}
            forkDisabled={ctx.forkDisabled}
            forkDisabledHint={ctx.forkDisabledHint}
            onAcpPermissionSelect={ctx.onAcpPermissionSelect}
            onHitlDecision={ctx.onHitlDecision}
            onAskDismiss={ctx.onAskDismiss}
            onOpenBrowser={openBrowserHandler}
            onEditFile={ctx.onEditFile}
            onRunShellCommand={ctx.onRunShellCommand}
            shellCommandDisabled={ctx.shellCommandDisabled}
            shellCommandDisabledTitle={ctx.shellCommandDisabledTitle}
            compactProcess={ctx.compactProcess}
            hideAvatar={hideAvatars}
            turnNotice={
              groupIndex === ctx.lastAssistantGroupIndex && afterLatestUser
                ? ctx.turnNotice
                : undefined
            }
          />
        </div>
      );
    }
    return (
      <div
        data-message-id={msg.id}
        data-anchor-key={msg.anchorKey}
        data-search-anchor={
          ctx.targetAnchorKey && msg.anchorKey === ctx.targetAnchorKey
            ? "true"
            : undefined
        }
        data-role={msg.role}
        ref={(el) => {
          ctx.registerBubbleRef(msg.id, el);
        }}
      >
        <UserContent id={msg.id} content={msg.content}>
          {(receipt) =>
            ctx.projectStyle && msg.role === "user" ? (
              <ProjectUserMessageBubble
                message={msg}
                receipt={receipt}
                agentId={ctx.agentId}
                composerLookups={ctx.composerLookups}
                onEditUserMessage={ctx.onEditUserMessage}
                onWithdrawSteer={ctx.onWithdrawSteer}
                hideAvatar={hideAvatars}
              />
            ) : (
              <MessageBubble
                message={msg}
                receipt={receipt}
                agentId={ctx.agentId}
                composerLookups={ctx.composerLookups}
                onRegenerate={ctx.onRegenerate}
                onDisableStreamUsage={ctx.onDisableStreamUsage}
                onEditUserMessage={ctx.onEditUserMessage}
                onWithdrawSteer={ctx.onWithdrawSteer}
                showAvatar={!hideAvatars}
              />
            )
          }
        </UserContent>
      </div>
    );
  }

  const groupKey = group.messages[0]?.id ?? "assistant-turn";
  return (
    <div
      key={groupKey}
      data-message-id={group.messages[0]?.id}
      data-anchor-key={
        ctx.targetAnchorKey &&
        group.messages.some((msg) => msg.anchorKey === ctx.targetAnchorKey)
          ? ctx.targetAnchorKey
          : group.messages.find((msg) => msg.anchorKey)?.anchorKey
      }
      data-search-anchor={
        ctx.targetAnchorKey &&
        group.messages.some((msg) => msg.anchorKey === ctx.targetAnchorKey)
          ? "true"
          : undefined
      }
      data-role="assistant"
      ref={(el) => {
        for (const msg of group.messages) {
          ctx.registerBubbleRef(msg.id, el);
        }
      }}
    >
      <AssistantTurnView
        messages={group.messages}
        agentId={ctx.agentId}
        isTurnInProgress={isTurnInProgress}
        afterLatestUser={afterLatestUser}
        liveSpeakers={ctx.liveSpeakers}
        onRegenerate={ctx.onRegenerate}
        onDisableStreamUsage={ctx.onDisableStreamUsage}
        onEditUserMessage={ctx.onEditUserMessage}
        onForkAssistantMessage={ctx.onForkAssistantMessage}
        forkDisabled={ctx.forkDisabled}
        forkDisabledHint={ctx.forkDisabledHint}
        onAcpPermissionSelect={ctx.onAcpPermissionSelect}
        onHitlDecision={ctx.onHitlDecision}
        onAskDismiss={ctx.onAskDismiss}
        onOpenBrowser={openBrowserHandler}
        onEditFile={ctx.onEditFile}
        onRunShellCommand={ctx.onRunShellCommand}
        shellCommandDisabled={ctx.shellCommandDisabled}
        shellCommandDisabledTitle={ctx.shellCommandDisabledTitle}
        compactProcess={ctx.compactProcess}
        hideAvatar={hideAvatars}
        turnNotice={
          groupIndex === ctx.lastAssistantGroupIndex && afterLatestUser
            ? ctx.turnNotice
            : undefined
        }
      />
    </div>
  );
}

export interface MessageListHistoryHeaderProps {
  historyLoadingMore: boolean;
  loadingLabel: string;
  scrollHintLabel: string;
  loadLabel: string;
  onLoadMore: () => void;
}

export function MessageListHistoryHeader({
  historyLoadingMore,
  loadingLabel,
  scrollHintLabel,
  loadLabel,
  onLoadMore,
}: MessageListHistoryHeaderProps) {
  return (
    <div className={TURN_INSET_CLASS}>
      <div className="flex items-center justify-center gap-2 pt-3 pr-0 pb-4 text-[12px] text-muted-foreground">
        {historyLoadingMore ? (
          <>
            <Loader size={14} />
            <span>{loadingLabel}</span>
          </>
        ) : (
          <>
            <span className="text-inherit">{scrollHintLabel}</span>
            <Button
              variant="link"
              size="sm"
              className="h-auto px-1 py-0 text-[12px]"
              onClick={onLoadMore}
            >
              {loadLabel}
            </Button>
          </>
        )}
      </div>
    </div>
  );
}

export interface MessageListFooterProps {
  historyHasNewer: boolean;
  loadNewerLabel: string;
  onLoadNewerHistory?: () => void;
  showGenerating: boolean;
  thinkingStartedAt: number | null;
  isAwaitingAssistantReply: boolean;
  generatingMembersOnly: boolean;
  liveSpeakerNames: string[];
  hideAvatars: boolean;
  agentId?: string | null;
  fallbackTurnNotice?: ReactNode;
  turnStatusNotice?: ReactNode;
  refreshFooter: ReactNode;
}

export function MessageListFooter({
  historyHasNewer,
  loadNewerLabel,
  onLoadNewerHistory,
  showGenerating,
  thinkingStartedAt,
  isAwaitingAssistantReply,
  generatingMembersOnly,
  liveSpeakerNames,
  hideAvatars,
  agentId,
  fallbackTurnNotice,
  turnStatusNotice,
  refreshFooter,
}: MessageListFooterProps) {
  return (
    <>
      {historyHasNewer ? (
        <div className="flex items-center justify-center gap-2 py-3 text-[12px] text-muted-foreground">
          <button
            type="button"
            className="cursor-pointer rounded-md border-0 bg-secondary px-2.5 py-1 text-[12px] text-foreground hover:bg-accent"
            onClick={() => void onLoadNewerHistory?.()}
          >
            {loadNewerLabel}
          </button>
        </div>
      ) : null}
      {showGenerating && (
        <div className="box-border flex min-h-9 w-full min-w-0 max-w-full items-center overflow-hidden px-1 pt-1 pb-2 *:box-border *:w-full *:min-w-0 *:max-w-full *:flex-auto">
          <GeneratingIndicator
            startedAt={thinkingStartedAt}
            showElapsed={isAwaitingAssistantReply}
            membersOnly={generatingMembersOnly}
            speakerNames={liveSpeakerNames}
            showAvatar={isAwaitingAssistantReply && !hideAvatars}
            agentId={agentId}
          />
        </div>
      )}
      {fallbackTurnNotice ? (
        <div className={cn(TURN_INSET_CLASS, "-mt-1")}>
          <div className="min-w-0 pb-3">{fallbackTurnNotice}</div>
        </div>
      ) : null}
      {turnStatusNotice}
      {refreshFooter}
    </>
  );
}
