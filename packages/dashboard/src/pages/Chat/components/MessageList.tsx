import {
  useEffect,
  useRef,
  useCallback,
  useMemo,
  useState,
  useLayoutEffect,
} from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import {
  Button,
  cn,
  Conversation,
  ConversationContent,
  Loader,
} from "@octop/ui";
import { SearchAnchorBanners } from "./SearchAnchorChrome";
import ConversationFind from "./ConversationFind";
import ScrollToBottomButton from "./ScrollToBottomButton";
import GeneratingIndicator from "./GeneratingIndicator";
import TurnTimelineRail from "./TurnTimelineRail";
import {
  awaitingVisibleAssistantReply,
  chatGeneratingPhase,
} from "./generatingGate";
import { useAutoScroll } from "../hooks/useAutoScroll";
import { findLastBrowserTurnGroupIndex } from "../utils/messageContent";
import { groupConsecutiveAssistantMessages } from "../utils/messageGrouping";
import { resolveLiveSpeakerNames } from "../utils/liveSpeakerLabel";
import { useAgent } from "@/context/AgentContext";
import {
  nextCanLoadOlder,
  shouldAutoFillOlderHistory,
  shouldReleaseLoadMoreLatch,
} from "./loadOlderGate";
import { prependAnchorShift } from "../utils/prependAnchor";
import { Virtuoso, type VirtuosoHandle } from "react-virtuoso";
import * as chatStore from "../hooks/chatStore";
import { shouldBlockHistoryRefresh } from "../hooks/wsResumeGate";
import {
  type GroupRenderContext,
  MESSAGE_LIST_CLASS,
  MESSAGE_LIST_INNER_CLASS,
  type MessageListProps,
  TURN_INSET_CLASS,
  VIRTUALIZE_THRESHOLD,
  VIRTUOSO_START_INDEX,
  type VirtuosoListContext,
  renderMessageGroup,
  virtuosoComponents,
} from "./messageListRender";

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
    findHost,
    historyError,
    anchorStale = false,
    anchorNotice = null,
    onBackToLatest,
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
    turnStatusNotice,
  } = props;

  const { t } = useTranslation();
  const { agents, activeAgent } = useAgent((state) => ({
    agents: state.agents,
    activeAgent: state.activeAgent,
  }));
  const virtuosoRef = useRef<VirtuosoHandle | null>(null);
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const scrollerRef = useRef<HTMLElement | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  const bubbleRefsMap = useRef<Map<string, HTMLDivElement>>(new Map());
  const prevInitialLoadingRef = useRef(false);
  const scrollHeightBeforePrependRef = useRef<number | null>(null);
  const loadMoreRequestedRef = useRef(false);
  const findPagingRef = useRef(false);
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

  const requestOlderMessages = useCallback((limit?: number) => {
    const g = loadOlderGateRef.current;
    if (
      // Mounting Virtuoso after a find page can also trigger a near-top load.
      (findPagingRef.current && limit === undefined) ||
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
    void Promise.resolve(g.onLoadMoreHistory(limit)).then(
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
    stopFollowing,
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
      <div className={TURN_INSET_CLASS}>
        <div className="flex items-center justify-center gap-2 pt-3 pr-0 pb-4 text-[12px] text-muted-foreground">
          {historyLoadingMore ? (
            <>
              <Loader size={14} />
              <span>{t("chat.loadingEarlierMessages")}</span>
            </>
          ) : (
            <>
              <span className="text-inherit">
                {t("chat.scrollForEarlierMessages")}
              </span>
              <Button
                variant="link"
                size="sm"
                className="h-auto px-1 py-0 text-[12px]"
                onClick={() => requestOlderMessages()}
              >
                {t("chat.loadEarlierMessages")}
              </Button>
            </>
          )}
        </div>
      </div>
    );
  }, [historyHasMore, historyLoadingMore, requestOlderMessages, t]);

  // Prepending preserves the message object. Reopening even the same hit
  // creates a new one, so only an explicit jump repositions the reader.
  const anchorMessage = messageGroups[targetGroupIndex]?.messages.find(
    (msg) => msg.anchorKey === targetAnchorKey,
  );
  const lastAnchor = useRef<typeof anchorMessage>(undefined);
  useEffect(() => {
    if (lastAnchor.current === anchorMessage) return;
    lastAnchor.current = anchorMessage;
    if (!anchorMessage) return;
    if (useVirtual) {
      virtuosoRef.current?.scrollToIndex({
        index: targetGroupIndex,
        align: "center",
      });
    } else {
      wrapperRef.current
        ?.querySelector('[data-search-anchor="true"]')
        ?.scrollIntoView?.({ block: "center" });
    }
  }, [anchorMessage, targetGroupIndex, useVirtual]);

  const refreshFooter = useMemo(() => {
    if (!historyRefreshing) return null;
    return (
      <div className={TURN_INSET_CLASS}>
        <div className="flex items-center justify-center gap-2 pt-3 pr-0 pb-4 text-[12px] text-muted-foreground">
          <Loader size={14} />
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
    if (pauseAutoScroll) {
      prevInitialLoadingRef.current = !!loading;
      return;
    }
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
  }, [
    loading,
    messages.length,
    pauseAutoScroll,
    useVirtual,
    armProgrammaticGuard,
  ]);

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
        <div className="flex items-center justify-center gap-2 py-3 text-[12px] text-muted-foreground">
          <button
            type="button"
            className="cursor-pointer rounded-md border-0 bg-secondary px-2.5 py-1 text-[12px] text-foreground hover:bg-accent"
            onClick={() => void onLoadNewerHistory?.()}
          >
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
          <div className="box-border flex min-h-9 w-full min-w-0 max-w-full items-center overflow-hidden px-1 pt-1 pb-2 *:box-border *:w-full *:min-w-0 *:max-w-full *:flex-auto">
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
        {turnStatusNotice}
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
      turnStatusNotice,
      refreshFooter,
    ],
  );

  const hasFooter =
    showGenerating ||
    Boolean(turnStatusNotice) ||
    Boolean(refreshFooter) ||
    Boolean(historyHasNewer);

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
      <div className="flex flex-1 items-center justify-center">
        <Loader size={22} />
      </div>
    );
  }

  return (
    <Conversation ref={wrapperRef} className="message-list-wrapper">
      {findHost &&
        createPortal(
          <ConversationFind
            key={stableSessionKey}
            groups={messageGroups}
            wrapperRef={wrapperRef}
            virtuosoRef={virtuosoRef}
            stopFollowing={stopFollowing}
            loading={!!(loading || historyLoadingMore)}
            historyError={historyError}
            pageSize={pauseAutoScroll ? 100 : 200}
            paging={findPagingRef}
            loadPage={
              historyHasMore
                ? requestOlderMessages
                : historyHasNewer
                  ? onLoadNewerHistory
                  : undefined
            }
          />,
          findHost,
        )}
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
      <SearchAnchorBanners
        anchorStale={anchorStale}
        anchorNotice={anchorNotice}
        hasMessages={messages.length > 0}
      />
      {useVirtual ? (
        <Virtuoso
          key={stableSessionKey}
          ref={virtuosoRef}
          className={MESSAGE_LIST_CLASS}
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
          startReached={() => requestOlderMessages()}
          scrollerRef={bindVirtualScroller}
          components={virtuosoComponents}
          itemContent={(index, group) =>
            renderMessageGroup(group, index - firstItemIndex, groupContext)
          }
        />
      ) : (
        <div className={MESSAGE_LIST_CLASS} ref={bindNonVirtualScroller}>
          <ConversationContent
            className={cn(MESSAGE_LIST_INNER_CLASS, "gap-0 py-0")}
          >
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
          </ConversationContent>
        </div>
      )}

      <ScrollToBottomButton
        visible={showScrollBtn}
        hasNewActivity={Boolean(isStreaming || hasLiveSpeakers)}
        onClick={onBackToLatest ?? (() => scrollToBottom(true))}
      />
    </Conversation>
  );
}
