import {
  forwardRef,
  useEffect,
  useRef,
  useCallback,
  useMemo,
  useState,
  useLayoutEffect,
  type HTMLAttributes,
  type ReactNode,
} from "react";
import { Spin, Button } from "antd";
import { X } from "lucide-react";
import { Virtuoso, type Components, type VirtuosoHandle } from "react-virtuoso";
import { useTranslation } from "react-i18next";
import cx from "classnames";
import type { HitlDecisionHandler } from "../../../api/types/hitl";
import { isGlobalSearchOpen } from "../../../components/GlobalSearch/globalSearchSession";
import type { ChatMessage } from "../hooks/useChat";
import type { ComposerTagLookups } from "./UserMessageComposerTags";
import MessageBubble from "./MessageBubble";
import AssistantTurnView from "./AssistantTurnView";
import ScrollToBottomButton from "./ScrollToBottomButton";
import GeneratingIndicator from "./GeneratingIndicator";
import TurnTimelineRail from "./TurnTimelineRail";
import { isLiveAssistantTurn } from "./liveAssistantTurn";
import {
  awaitingVisibleAssistantReply,
  chatGeneratingPhase,
} from "./generatingGate";
import { applyDomSearchHighlights } from "../../../utils/domSearchHighlight";
import { useAutoScroll } from "../hooks/useAutoScroll";
import { findLastBrowserTurnGroupIndex } from "../utils/messageContent";
import {
  groupConsecutiveAssistantMessages,
  type MessageGroup,
} from "../utils/messageGrouping";
import { resolveLiveSpeakerNames } from "../utils/liveSpeakerLabel";
import { useAgent } from "../../../context/AgentContext";
import {
  nextCanLoadOlder,
  shouldAutoFillOlderHistory,
  shouldReleaseLoadMoreLatch,
} from "./loadOlderGate";
import { prependAnchorShift } from "../utils/prependAnchor";
import * as chatStore from "../hooks/chatStore";
import { shouldBlockHistoryRefresh } from "../hooks/wsResumeGate";
import styles from "../index.module.less";

/** Virtualize long threads; short chats keep the simpler DOM path. */
const VIRTUALIZE_THRESHOLD = 30;

/** Virtuoso prepend anchor — count down when older pages are prepended. */
const VIRTUOSO_START_INDEX = 1_000_000;

interface VirtuosoListContext {
  historyHeader: ReactNode;
  footer: ReactNode;
}

type VirtuosoListProps = HTMLAttributes<HTMLDivElement> & {
  context?: VirtuosoListContext;
};

const VirtuosoList = forwardRef<HTMLDivElement, VirtuosoListProps>(
  function VirtuosoList(
    { style, children, className, context: _context, ...props },
    ref,
  ) {
    return (
      <div
        ref={ref}
        {...props}
        style={style}
        className={cx(styles.messageListInner, className)}
      >
        {children}
      </div>
    );
  },
);

/** Stable identity — avoid remounting Header/Footer on every parent render. */
const virtuosoComponents: Components<MessageGroup, VirtuosoListContext> = {
  List: VirtuosoList as Components<MessageGroup, VirtuosoListContext>["List"],
  Header: ({ context }) =>
    context?.historyHeader ? <div>{context.historyHeader}</div> : null,
  Footer: ({ context }) =>
    context?.footer ? <div>{context.footer}</div> : null,
};

interface MessageListProps {
  messages: ChatMessage[];
  agentId?: string | null;
  composerLookups?: ComposerTagLookups;
  loading?: boolean;
  historyHasMore?: boolean;
  historyLoadingMore?: boolean;
  historyRefreshing?: boolean;
  /** Return false when the load did not start (caller must release any latch). */
  onLoadMoreHistory?: () => boolean | void | Promise<boolean | void>;
  onLoadNewerHistory?: () => boolean | void | Promise<boolean | void>;
  historyHasNewer?: boolean;
  onRefreshHistory?: () => void;
  pauseAutoScroll?: boolean;
  targetAnchorKey?: string | null;
  highlightQuery?: string | null;
  onDismissHighlight?: () => void;
  anchorStale?: boolean;
  anchorNotice?: "stale" | "empty" | "generation" | null;
  onBackToLatest?: () => void;
  onBackToSearch?: () => void;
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
  onOpenBrowser?: () => void;
  onEditFile?: () => void;
  onRunShellCommand?: (code: string) => void;
  shellCommandDisabled?: boolean;
  shellCommandDisabledTitle?: string;
  compactProcess?: boolean;
  /** Notify chat chrome when the in-thread turn rail is shown (for gutter align). */
  onTurnRailVisibilityChange?: (visible: boolean) => void;
}

interface GroupRenderContext {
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
  onOpenBrowser?: () => void;
  onEditFile?: () => void;
  onRunShellCommand?: (code: string) => void;
  shellCommandDisabled?: boolean;
  shellCommandDisabledTitle?: string;
  compactProcess?: boolean;
  registerBubbleRef: (messageId: string, el: HTMLDivElement | null) => void;
  targetAnchorKey?: string | null;
}

function renderMessageGroup(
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
            onOpenBrowser={openBrowserHandler}
            onEditFile={ctx.onEditFile}
            onRunShellCommand={ctx.onRunShellCommand}
            shellCommandDisabled={ctx.shellCommandDisabled}
            shellCommandDisabledTitle={ctx.shellCommandDisabledTitle}
            compactProcess={ctx.compactProcess}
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
        <MessageBubble
          message={msg}
          agentId={ctx.agentId}
          composerLookups={ctx.composerLookups}
          onRegenerate={ctx.onRegenerate}
          onDisableStreamUsage={ctx.onDisableStreamUsage}
          onEditUserMessage={ctx.onEditUserMessage}
          onWithdrawSteer={ctx.onWithdrawSteer}
        />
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
        onOpenBrowser={openBrowserHandler}
        onEditFile={ctx.onEditFile}
        onRunShellCommand={ctx.onRunShellCommand}
        shellCommandDisabled={ctx.shellCommandDisabled}
        shellCommandDisabledTitle={ctx.shellCommandDisabledTitle}
        compactProcess={ctx.compactProcess}
      />
    </div>
  );
}

export default function MessageList(props: MessageListProps) {
  const {
    messages,
    agentId,
    composerLookups,
    loading,
    historyHasMore,
    historyLoadingMore,
    historyRefreshing,
    onLoadMoreHistory,
    onLoadNewerHistory,
    historyHasNewer,
    onRefreshHistory,
    pauseAutoScroll = false,
    targetAnchorKey = null,
    highlightQuery = null,
    onDismissHighlight,
    anchorStale = false,
    anchorNotice = null,
    onBackToLatest,
    onBackToSearch,
    isStreaming,
    liveSpeakers = [],
    thinkingStartedAt = null,
    sessionKey,
    onRegenerate,
    onDisableStreamUsage,
    onEditUserMessage,
    onWithdrawSteer,
    onForkAssistantMessage,
    forkDisabled,
    forkDisabledHint,
    onAcpPermissionSelect,
    onHitlDecision,
    onOpenBrowser,
    onEditFile,
    onRunShellCommand,
    shellCommandDisabled,
    shellCommandDisabledTitle,
    compactProcess,
    onTurnRailVisibilityChange,
  } = props;

  const { t } = useTranslation();
  const { agents, activeAgent } = useAgent();
  const virtuosoRef = useRef<VirtuosoHandle | null>(null);
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const scrollerRef = useRef<HTMLElement | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  const bubbleRefsMap = useRef<Map<string, HTMLDivElement>>(new Map());
  const prevInitialLoadingRef = useRef(false);
  const scrollHeightBeforePrependRef = useRef<number | null>(null);
  const loadMoreRequestedRef = useRef(false);
  const canLoadOlderRef = useRef(false);
  /** Virtuoso reports at-top separately — scrollTop is not near 0 with firstItemIndex. */
  const atTopRef = useRef(false);
  const lastSmoothScrolledUserIdRef = useRef<string | null>(null);
  const skipNextDepsScrollRef = useRef(false);
  const [scrollerMountKey, setScrollerMountKey] = useState(0);
  const [useVirtualLocked, setUseVirtualLocked] = useState(false);
  const [firstItemIndex, setFirstItemIndex] = useState(VIRTUOSO_START_INDEX);
  /** First group id when an older-page load starts. Appends must not count as prepends. */
  const prependAnchorIdRef = useRef<string | null>(null);
  const locatedAnchorRef = useRef<{ key: string; matched: boolean } | null>(
    null,
  );
  const query = highlightQuery?.trim();
  const dismissHighlight =
    targetAnchorKey || query ? onDismissHighlight : undefined;
  const handleMessageClick = dismissHighlight
    ? () => {
        if (!window.getSelection()?.toString()) dismissHighlight();
      }
    : undefined;

  useEffect(() => {
    if (!dismissHighlight) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.key !== "Escape" ||
        event.defaultPrevented ||
        isGlobalSearchOpen()
      )
        return;
      // Ant Design keeps closed dialogs mounted inside hidden wrappers.
      const dialogs = document.querySelectorAll(
        '[role="dialog"], [role="alertdialog"], .ant-modal-wrap',
      );
      for (const dialog of dialogs) {
        if (
          dialog.checkVisibility?.({ checkVisibilityCSS: true }) ??
          !dialog.closest(
            '[hidden], [style*="display: none"], [style*="display:none"]',
          )
        )
          return;
      }
      dismissHighlight();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [dismissHighlight]);

  const messageGroups = useMemo(
    () => groupConsecutiveAssistantMessages(messages, agentId ?? undefined),
    [messages, agentId],
  );
  const targetGroupIndex = useMemo(
    () =>
      targetAnchorKey
        ? messageGroups.findIndex((group) =>
            group.messages.some((msg) => msg.anchorKey === targetAnchorKey),
          )
        : -1,
    [messageGroups, targetAnchorKey],
  );
  const messageGroupsRef = useRef(messageGroups);
  messageGroupsRef.current = messageGroups;

  const useVirtual =
    useVirtualLocked || messageGroups.length >= VIRTUALIZE_THRESHOLD;

  const lastMsg = messages[messages.length - 1];
  const hasLiveSpeakers = liveSpeakers.length > 0;
  const hostId = (agentId || "").trim();
  const membersLive = liveSpeakers.some((id) => {
    const key = id.trim();
    return Boolean(key) && key !== hostId;
  });
  const awaitingVisibleReply = useMemo(
    () => awaitingVisibleAssistantReply(messages),
    [messages],
  );
  const {
    showFooter: showGenerating,
    showElapsed: isAwaitingAssistantReply,
    membersOnly: generatingMembersOnly,
  } = chatGeneratingPhase({
    isStreaming: Boolean(isStreaming),
    loading: Boolean(loading),
    lastMessageRole: lastMsg?.role,
    hasLiveSpeakers,
    membersLive,
    awaitingVisibleReply,
  });
  const liveSpeakerNames = useMemo(
    () =>
      resolveLiveSpeakerNames(
        membersLive
          ? liveSpeakers.filter((id) => {
              const key = id.trim();
              return Boolean(key) && key !== hostId;
            })
          : liveSpeakers,
        [
          ...agents,
          ...(activeAgent?.members ?? [])
            .filter(
              (member) =>
                !agents.some((item) => item.agent_id === member.agent_id),
            )
            .map((member) => ({
              agent_id: member.agent_id,
              name: member.name,
            })),
        ],
        {
          hostId: activeAgent?.agent_id,
          hostName: activeAgent?.name,
          limit: 2,
        },
      ),
    [
      liveSpeakers,
      membersLive,
      hostId,
      agents,
      activeAgent?.agent_id,
      activeAgent?.name,
      activeAgent?.members,
    ],
  );

  const stableSessionKey = sessionKey || "__default__";

  // Keep this callback identity stable. An inline parent `onLoadMoreHistory`
  // (or flag churn) used to recreate it every render → useAutoScroll re-bound
  // scroll listeners and Virtuoso Header/Footer remounted, which broke the
  // "scroll up → load earlier" gesture in practice.
  const loadOlderGateRef = useRef({
    historyHasMore,
    historyLoadingMore,
    loading,
    onLoadMoreHistory,
    useVirtual,
  });
  loadOlderGateRef.current = {
    historyHasMore,
    historyLoadingMore,
    loading,
    onLoadMoreHistory,
    useVirtual,
  };

  const requestOlderMessages = useCallback(() => {
    const g = loadOlderGateRef.current;
    if (
      !canLoadOlderRef.current ||
      !g.historyHasMore ||
      g.historyLoadingMore ||
      g.loading ||
      !g.onLoadMoreHistory ||
      loadMoreRequestedRef.current
    ) {
      return;
    }
    const scroller = g.useVirtual ? scrollerRef.current : containerRef.current;
    if (scroller instanceof HTMLElement) {
      scrollHeightBeforePrependRef.current = scroller.scrollHeight;
    }
    const anchorGroup = messageGroupsRef.current[0];
    prependAnchorIdRef.current = anchorGroup?.messages[0]?.id ?? null;
    loadMoreRequestedRef.current = true;
    void Promise.resolve(g.onLoadMoreHistory()).then(
      (started) => {
        // Early-return in loadMoreHistory leaves historyLoadingMore false, so the
        // effect below never clears this latch — release it explicitly.
        if (shouldReleaseLoadMoreLatch(started)) {
          loadMoreRequestedRef.current = false;
          scrollHeightBeforePrependRef.current = null;
          prependAnchorIdRef.current = null;
        }
      },
      () => {
        loadMoreRequestedRef.current = false;
        scrollHeightBeforePrependRef.current = null;
        prependAnchorIdRef.current = null;
      },
    );
  }, []);

  // Keep the refresh trigger's identity stable so the scroll-listener effect
  // in useAutoScroll never re-mounts (which would reset its overscroll guard
  // and fire the refresh twice). Latest values are read from a ref.
  const refreshStateRef = useRef({
    historyRefreshing,
    loading,
    isStreaming,
    liveSpeakerCount: liveSpeakers.length,
    onRefreshHistory,
    hasMessages: messages.length > 0,
    sessionKey: stableSessionKey,
  });
  refreshStateRef.current = {
    historyRefreshing,
    loading,
    isStreaming,
    liveSpeakerCount: liveSpeakers.length,
    onRefreshHistory,
    hasMessages: messages.length > 0,
    sessionKey: stableSessionKey,
  };
  const refreshCooldownRef = useRef(0);

  const requestRefreshMessages = useCallback(() => {
    const s = refreshStateRef.current;
    const now = Date.now();
    const snap = chatStore.getSnapshot(s.sessionKey);
    if (
      s.historyRefreshing ||
      s.loading ||
      shouldBlockHistoryRefresh({
        isStreaming: Boolean(snap.isStreaming || s.isStreaming),
        hasLiveSocket: chatStore.hasLiveSocket(s.sessionKey),
        liveSpeakerCount: Math.max(
          snap.liveSpeakers.length,
          s.liveSpeakerCount,
        ),
        hasStreamingMessage: snap.messages.some(
          (message) => message.status === "streaming",
        ),
      }) ||
      !s.onRefreshHistory ||
      !s.hasMessages ||
      now - refreshCooldownRef.current < 3000
    ) {
      return;
    }
    refreshCooldownRef.current = now;
    s.onRefreshHistory();
  }, []);

  const virtualItemCountRef = useRef(messageGroups.length);
  virtualItemCountRef.current = messageGroups.length;
  const firstItemIndexRef = useRef(firstItemIndex);
  firstItemIndexRef.current = firstItemIndex;

  const virtualScrollConfig = useMemo(
    () =>
      useVirtual
        ? {
            virtuosoRef,
            scrollerRef,
            itemCountRef: virtualItemCountRef,
            firstItemIndexRef,
          }
        : null,
    [useVirtual],
  );

  // Fingerprint the in-progress assistant turn (not only the last message).
  // Thinking often lives on an earlier bubble while tools stream on later ones;
  // tool results grow in toolData without changing `content`.
  // Generating footer height is stable for the whole stream — omit from token.
  const scrollFollowToken = useMemo(() => {
    let token = `${messages.length}|${showGenerating ? 1 : 0}`;
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      if (m.role === "user") break;
      const blocksLen =
        m.contentBlocks?.reduce((n, b) => n + b.content.length, 0) ?? 0;
      const toolArgs = m.toolData?.arguments?.length ?? 0;
      const toolResult = m.toolData?.output?.length ?? 0;
      token += `|${m.id}:${m.status}:${m.content.length}:${blocksLen}:${toolArgs}:${toolResult}`;
    }
    return token;
  }, [messages, showGenerating]);

  const {
    showScrollBtn,
    scrollToBottom,
    armProgrammaticGuard,
    handleAtBottomChange,
  } = useAutoScroll({
    containerRef,
    endRef,
    virtual: virtualScrollConfig,
    scrollerMountKey,
    onNearTop: requestOlderMessages,
    // Virtuoso + firstItemIndex: at-top is not scrollTop≈0. Non-virtual omits
    // this so scrollTop near 0 still counts.
    ...(useVirtual ? { isAtTop: () => atTopRef.current } : {}),
    onOverscrollBottom: requestRefreshMessages,
    deps: [scrollFollowToken],
    skipNextDepsScrollRef,
    pauseFollow: pauseAutoScroll,
  });

  const handleAtTopStateChange = useCallback(
    (atTop: boolean) => {
      atTopRef.current = atTop;
      if (atTop) requestOlderMessages();
    },
    [requestOlderMessages],
  );
  useEffect(() => {
    if (!historyLoadingMore) {
      loadMoreRequestedRef.current = false;
      // Still parked at the top after a page lands — keep loading without a click.
      if (atTopRef.current) {
        requestOlderMessages();
      }
    }
  }, [historyLoadingMore, requestOlderMessages]);

  useLayoutEffect(() => {
    if (scrollHeightBeforePrependRef.current === null) return;

    const shift = prependAnchorShift(messageGroups, prependAnchorIdRef.current);
    const clearPrependGuard = () => {
      scrollHeightBeforePrependRef.current = null;
      prependAnchorIdRef.current = null;
    };
    const restoreScrollByHeight = () => {
      const scroller = useVirtual ? scrollerRef.current : containerRef.current;
      if (!(scroller instanceof HTMLElement)) return;
      const before = scrollHeightBeforePrependRef.current;
      if (before === null) return;
      armProgrammaticGuard();
      scroller.scrollTop += scroller.scrollHeight - before;
    };

    // A send while older history is loading grows the list at the bottom.
    // Shifting firstItemIndex by that delta opens a blank slot and the new
    // bubble never lands where the user is looking.
    if (shift.prependedGroups === 0 && !shift.mergedIntoFirst) {
      if (!historyLoadingMore) clearPrependGuard();
      return;
    }

    if (useVirtual && shift.prependedGroups > 0) {
      setFirstItemIndex((idx) => idx - shift.prependedGroups);
      clearPrependGuard();
      return;
    }

    // Non-virtual prepend, or older rows merged into the anchored group:
    // keep the viewport on the same messages by the height delta.
    restoreScrollByHeight();
    clearPrependGuard();
  }, [
    messages,
    messageGroups,
    useVirtual,
    historyLoadingMore,
    armProgrammaticGuard,
  ]);

  const historyHeader = useMemo(() => {
    if (!historyHasMore && !historyLoadingMore) return null;
    return (
      <div className={styles.turnInset}>
        <div className={styles.historyLoadMore}>
          {historyLoadingMore ? (
            <>
              <Spin size="small" />
              <span>{t("chat.loadingEarlierMessages")}</span>
            </>
          ) : (
            <>
              <span className={styles.historyLoadMoreHint}>
                {t("chat.scrollForEarlierMessages")}
              </span>
              <Button
                type="link"
                size="small"
                className={styles.historyLoadMoreBtn}
                onClick={requestOlderMessages}
              >
                {t("chat.loadEarlierMessages")}
              </Button>
            </>
          )}
        </div>
      </div>
    );
  }, [historyHasMore, historyLoadingMore, requestOlderMessages, t]);

  useEffect(() => {
    if (!targetAnchorKey) {
      locatedAnchorRef.current = null;
      return;
    }
    const wrapper = wrapperRef.current;
    if (!wrapper) return;
    const key = JSON.stringify([stableSessionKey, targetAnchorKey, query]);
    if (targetGroupIndex < 0) return;
    if (useVirtual && locatedAnchorRef.current?.key !== key) {
      virtuosoRef.current?.scrollToIndex({
        index: targetGroupIndex,
        align: "center",
      });
    }

    let frame: number | undefined;
    let target: HTMLElement | null = null;
    let cleanup: (() => void) | undefined;
    const locate = (changes: MutationRecord[] = []) => {
      const node = wrapper.querySelector<HTMLElement>(
        '[data-search-anchor="true"]',
      );
      if (
        target === node &&
        !changes.some((change) => node?.contains(change.target))
      )
        return;
      cleanup?.();
      if (frame !== undefined) cancelAnimationFrame(frame);
      target = node;
      if (!node) return;

      // The plain-text Suspense placeholder has different line wrapping.
      if (query && node.querySelector("[data-markdown-pending]")) return;
      const result = query ? applyDomSearchHighlights(node, query) : null;
      cleanup = result?.cleanup;
      const previous = locatedAnchorRef.current;
      if (previous?.key === key && previous.matched) return;
      const center = (framesLeft: number) => {
        // Virtuoso positions the initial row after four animation frames.
        // Let it finish before centering the narrower text range.
        if (framesLeft > 4) {
          frame = requestAnimationFrame(() => center(framesLeft - 1));
          return;
        }
        const scroller = useVirtual
          ? scrollerRef.current
          : containerRef.current;
        const rect = result?.firstRange?.getBoundingClientRect?.();
        if (scroller && rect && rect.height > 0) {
          const viewport = scroller.getBoundingClientRect();
          const delta =
            rect.top + rect.height / 2 - viewport.top - viewport.height / 2;
          if (Math.abs(delta) > 1) {
            armProgrammaticGuard();
            scroller.scrollTop += delta;
          }
          // Recycling rows above the match may shift its measured position.
          if (framesLeft > 0 && Math.abs(delta) > 1) {
            frame = requestAnimationFrame(() => center(framesLeft - 1));
          } else {
            locatedAnchorRef.current = { key, matched: true };
          }
        } else if (previous?.key !== key) {
          node.scrollIntoView?.({ block: "center" });
          locatedAnchorRef.current = { key, matched: false };
        }
      };
      center(useVirtual ? 8 : 0);
    };
    locate();
    // Virtuoso can reuse a row and set its anchor after the parent effect.
    // Markdown can also finish rendering after the bubble itself.
    const observer = new MutationObserver(locate);
    observer.observe(wrapper, {
      attributeFilter: ["data-search-anchor"],
      childList: true,
      subtree: true,
      characterData: true,
    });
    return () => {
      observer.disconnect();
      if (frame !== undefined) cancelAnimationFrame(frame);
      cleanup?.();
    };
  }, [
    messages,
    targetGroupIndex,
    targetAnchorKey,
    query,
    stableSessionKey,
    useVirtual,
    armProgrammaticGuard,
  ]);

  const refreshFooter = useMemo(() => {
    if (!historyRefreshing) return null;
    return (
      <div className={styles.turnInset}>
        <div className={styles.historyLoadMore}>
          <Spin size="small" />
          <span>{t("chat.refreshingMessages")}</span>
        </div>
      </div>
    );
  }, [historyRefreshing, t]);

  const lastBrowserGroupIndex = useMemo(
    () => findLastBrowserTurnGroupIndex(messageGroups),
    [messageGroups],
  );

  const lastAssistantGroupIndex = useMemo(() => {
    for (let i = messageGroups.length - 1; i >= 0; i--) {
      if (messageGroups[i].messages.some((m) => m.role === "assistant"))
        return i;
    }
    return -1;
  }, [messageGroups]);

  const lastUserGroupIndex = useMemo(() => {
    for (let i = messageGroups.length - 1; i >= 0; i--) {
      if (messageGroups[i].messages.some((m) => m.role === "user")) return i;
    }
    return -1;
  }, [messageGroups]);

  const registerBubbleRef = useCallback(
    (messageId: string, el: HTMLDivElement | null) => {
      if (el) bubbleRefsMap.current.set(messageId, el);
      else bubbleRefsMap.current.delete(messageId);
    },
    [],
  );

  // Keep scrollToBottom identity out of session-reset deps: virtual itemCount
  // changes every message and would re-disarm canLoadOlder permanently.
  const scrollToBottomRef = useRef(scrollToBottom);
  scrollToBottomRef.current = scrollToBottom;

  useEffect(() => {
    setUseVirtualLocked(false);
    loadMoreRequestedRef.current = false;
    canLoadOlderRef.current = nextCanLoadOlder({
      kind: "session-reset",
      loading: !!loading,
      messageCount: messages.length,
    });
    atTopRef.current = false;
    lastSmoothScrolledUserIdRef.current = null;
    scrollHeightBeforePrependRef.current = null;
    prependAnchorIdRef.current = null;
    setFirstItemIndex(VIRTUOSO_START_INDEX);
    if (!pauseAutoScroll) scrollToBottomRef.current(true);
    // Intentionally only sessionKey — see scrollToBottomRef above.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- session switch only
  }, [stableSessionKey]);

  // Re-arm after session reset (must run after the effect above).
  useEffect(() => {
    if (
      nextCanLoadOlder({
        kind: "history-ready",
        loading: !!loading,
        messageCount: messages.length,
      })
    ) {
      canLoadOlderRef.current = true;
    }
  }, [loading, messages.length, stableSessionKey]);

  // When the list does not overflow, scroll-to-top never fires — keep loading
  // older pages until content can scroll or the server says there is no more.
  // Do not gate on isStreaming: load-earlier must work during an in-flight reply.
  useEffect(() => {
    if (
      !shouldAutoFillOlderHistory({
        historyHasMore: Boolean(historyHasMore),
        historyLoadingMore: Boolean(historyLoadingMore),
        loading: Boolean(loading),
        canLoadOlder: canLoadOlderRef.current,
      })
    ) {
      return;
    }
    const scroller = useVirtual ? scrollerRef.current : containerRef.current;
    if (!(scroller instanceof HTMLElement)) return;
    if (scroller.scrollHeight <= scroller.clientHeight + 80) {
      requestOlderMessages();
    }
  }, [
    historyHasMore,
    historyLoadingMore,
    loading,
    messages.length,
    useVirtual,
    scrollerMountKey,
    requestOlderMessages,
  ]);

  useEffect(() => {
    if (messageGroups.length >= VIRTUALIZE_THRESHOLD) {
      setUseVirtualLocked(true);
    }
  }, [messageGroups.length]);

  useLayoutEffect(() => {
    // First paint after history arrives: pin before the browser paints the
    // top-of-thread frame (avoids a visible top→bottom jump on refresh).
    if (messages.length === 0) return;
    if (!(prevInitialLoadingRef.current || loading)) return;
    const scroller = useVirtual ? scrollerRef.current : containerRef.current;
    if (scroller instanceof HTMLElement) {
      armProgrammaticGuard(320);
      scroller.scrollTop = scroller.scrollHeight;
    } else {
      scrollToBottomRef.current(true);
    }
    prevInitialLoadingRef.current = !!loading;
  }, [loading, messages.length, useVirtual, armProgrammaticGuard]);

  useEffect(() => {
    prevInitialLoadingRef.current = !!loading;
  }, [loading]);

  // On send: pin instantly in layout so the new user bubble is visible before
  // paint. A deferred smooth scroll left a frame where the message was below
  // the fold, then animated the list upward.
  useLayoutEffect(() => {
    if (!isStreaming) {
      lastSmoothScrolledUserIdRef.current = null;
      return;
    }

    const lastUserMsg = [...messages].reverse().find((m) => m.role === "user");
    if (!lastUserMsg) return;
    if (lastSmoothScrolledUserIdRef.current === lastUserMsg.id) return;
    lastSmoothScrolledUserIdRef.current = lastUserMsg.id;

    skipNextDepsScrollRef.current = true;
    scrollToBottom(true, true);
  }, [isStreaming, messages, scrollToBottom]);

  const groupContext = useMemo<GroupRenderContext>(
    () => ({
      agentId,
      composerLookups,
      isStreaming,
      liveSpeakers,
      lastBrowserGroupIndex,
      lastAssistantGroupIndex,
      lastUserGroupIndex,
      onRegenerate,
      onDisableStreamUsage,
      onEditUserMessage,
      onWithdrawSteer,
      onForkAssistantMessage,
      forkDisabled,
      forkDisabledHint,
      onAcpPermissionSelect,
      onHitlDecision,
      onOpenBrowser,
      onEditFile,
      onRunShellCommand,
      shellCommandDisabled,
      shellCommandDisabledTitle,
      compactProcess,
      registerBubbleRef,
      targetAnchorKey,
    }),
    [
      agentId,
      composerLookups,
      isStreaming,
      liveSpeakers,
      lastBrowserGroupIndex,
      lastAssistantGroupIndex,
      lastUserGroupIndex,
      onRegenerate,
      onDisableStreamUsage,
      onEditUserMessage,
      onWithdrawSteer,
      onForkAssistantMessage,
      forkDisabled,
      forkDisabledHint,
      onAcpPermissionSelect,
      onHitlDecision,
      onOpenBrowser,
      onEditFile,
      onRunShellCommand,
      shellCommandDisabled,
      shellCommandDisabledTitle,
      compactProcess,
      registerBubbleRef,
      targetAnchorKey,
    ],
  );

  const newerHistoryControl = useMemo(
    () =>
      historyHasNewer ? (
        <div className={styles.historyLoadMore}>
          <button type="button" onClick={() => void onLoadNewerHistory?.()}>
            {t("chat.globalSearch.loadNewer", "加载更新的消息")}
          </button>
        </div>
      ) : null,
    [historyHasNewer, onLoadNewerHistory, t],
  );

  const footer = useMemo(
    () => (
      <>
        {newerHistoryControl}
        {showGenerating && (
          <div className={styles.generatingSlot}>
            <GeneratingIndicator
              startedAt={thinkingStartedAt}
              showElapsed={isAwaitingAssistantReply}
              membersOnly={generatingMembersOnly}
              speakerNames={liveSpeakerNames}
              showAvatar={isAwaitingAssistantReply}
              agentId={agentId}
            />
          </div>
        )}
        {refreshFooter}
      </>
    ),
    [
      newerHistoryControl,
      showGenerating,
      thinkingStartedAt,
      isAwaitingAssistantReply,
      generatingMembersOnly,
      liveSpeakerNames,
      agentId,
      refreshFooter,
    ],
  );

  const hasFooter =
    showGenerating || Boolean(refreshFooter) || Boolean(historyHasNewer);

  const virtuosoContext = useMemo<VirtuosoListContext>(
    () => ({
      historyHeader,
      footer: hasFooter ? footer : null,
    }),
    [historyHeader, hasFooter, footer],
  );

  // History first paint uses a loading spinner with no scroll node. When messages
  // arrive the list mounts; bump scrollerMountKey so useAutoScroll re-binds
  // wheel/scroll listeners (deps would otherwise stay stale after a null bind).
  const bindVirtualScroller = useCallback((el: HTMLElement | Window | null) => {
    const next = el instanceof HTMLElement ? el : null;
    if (next === scrollerRef.current) return;
    scrollerRef.current = next;
    if (next) setScrollerMountKey((k) => k + 1);
  }, []);

  const bindNonVirtualScroller = useCallback((el: HTMLDivElement | null) => {
    containerRef.current = el;
    if (el) {
      setScrollerMountKey((k) => k + 1);
    }
  }, []);

  if (loading && messages.length === 0) {
    return (
      <div className={styles.messageListLoading}>
        <Spin />
      </div>
    );
  }

  return (
    <div
      ref={wrapperRef}
      className={cx(
        styles.messageListWrapper,
        pauseAutoScroll && styles.anchorWindow,
      )}
    >
      <TurnTimelineRail
        messages={messages}
        messageGroups={messageGroups}
        isStreaming={isStreaming}
        following={!showScrollBtn}
        useVirtual={useVirtual}
        firstItemIndex={firstItemIndex}
        scrollerRef={scrollerRef}
        containerRef={containerRef}
        virtuosoRef={virtuosoRef}
        bubbleRefsMap={bubbleRefsMap}
        wrapperRef={wrapperRef}
        armProgrammaticGuard={armProgrammaticGuard}
        onVisibilityChange={onTurnRailVisibilityChange}
      />
      {(anchorStale || anchorNotice === "stale") && messages.length > 0 ? (
        <div className={styles.historyLoadMore} role="status">
          {t(
            "chat.globalSearch.anchorStale",
            "这条命中已过期，已定位到附近消息。",
          )}
        </div>
      ) : null}
      {anchorNotice === "empty" ? (
        <div className={styles.historyLoadMore} role="status">
          {t(
            "chat.globalSearch.anchorEmpty",
            "没有找到这条命中附近的消息，已回到最新记录。",
          )}
        </div>
      ) : null}
      {anchorNotice === "generation" ? (
        <div className={styles.historyLoadMore} role="status">
          {t(
            "chat.globalSearch.anchorGeneration",
            "会话记录已更新，已停止拼接旧窗口并回到最新记录。",
          )}
        </div>
      ) : null}
      {onBackToSearch ||
      onBackToLatest ||
      dismissHighlight ||
      (targetAnchorKey && query) ? (
        <div className={cx(styles.historyLoadMore, styles.searchAnchorBanner)}>
          {targetAnchorKey && query ? (
            <span className={styles.searchAnchorQuery} title={query}>
              {t("chat.globalSearch.jumpedTo", "定位到「{{query}}」", {
                query,
              })}
            </span>
          ) : null}
          {onBackToSearch ? (
            <button type="button" onClick={onBackToSearch}>
              {t("chat.globalSearch.backToSearch", "回到搜索")}
            </button>
          ) : null}
          {onBackToLatest ? (
            <button type="button" onClick={onBackToLatest}>
              {t("chat.globalSearch.backToLatest", "回到最新消息")}
            </button>
          ) : null}
          {dismissHighlight ? (
            <button
              type="button"
              className={styles.searchAnchorCloseBtn}
              aria-label={t("chat.globalSearch.clearHighlight", "清除高亮")}
              title={t("chat.globalSearch.clearHighlight", "清除高亮")}
              onClick={dismissHighlight}
            >
              <X size={14} aria-hidden />
            </button>
          ) : null}
        </div>
      ) : null}
      {useVirtual ? (
        <Virtuoso
          key={stableSessionKey}
          ref={virtuosoRef}
          className={styles.messageList}
          onClick={handleMessageClick}
          style={{ height: "100%" }}
          data={messageGroups}
          context={virtuosoContext}
          firstItemIndex={firstItemIndex}
          initialTopMostItemIndex={
            targetGroupIndex >= 0
              ? targetGroupIndex
              : messageGroups.length === 0
              ? firstItemIndex
              : firstItemIndex + messageGroups.length - 1
          }
          increaseViewportBy={{ top: 600, bottom: 800 }}
          followOutput={false}
          atBottomStateChange={handleAtBottomChange}
          atTopStateChange={handleAtTopStateChange}
          atTopThreshold={200}
          startReached={requestOlderMessages}
          scrollerRef={bindVirtualScroller}
          components={virtuosoComponents}
          itemContent={(index, group) =>
            renderMessageGroup(group, index - firstItemIndex, groupContext)
          }
        />
      ) : (
        <div
          className={styles.messageList}
          ref={bindNonVirtualScroller}
          onClick={handleMessageClick}
        >
          <div className={styles.messageListInner}>
            {historyHeader}
            {messageGroups.map((group, groupIndex) => (
              // Stable key: first message id only. Joining all ids remounts the
              // whole assistant turn whenever a tool/thinking bubble is appended.
              <div key={group.messages[0]?.id ?? `g-${groupIndex}`}>
                {renderMessageGroup(group, groupIndex, groupContext)}
              </div>
            ))}
            {footer}
            <div ref={endRef} style={{ height: 1 }} aria-hidden="true" />
          </div>
        </div>
      )}

      <ScrollToBottomButton
        visible={showScrollBtn}
        hasNewActivity={Boolean(isStreaming || hasLiveSpeakers)}
        onClick={() => scrollToBottom()}
      />
    </div>
  );
}
