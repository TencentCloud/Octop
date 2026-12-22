import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  SEARCH_DEFAULT_CONVERSATION_LIMIT,
  threadSearchApi,
  type ConversationGroupItem,
  type ConversationHitItem,
  type ExpertHitItem,
  type FileHitItem,
  type SearchIndexState,
  type SearchResponse,
  type SearchScope,
  type SearchStatusSnapshot,
} from "../api/modules/threadSearch";
import { searchDebounceMs } from "../utils/searchQuery";

export const SEARCH_STATUS_POLL_MS = 2000;

export interface GlobalSearchIdentity {
  userId: number | null;
  asUser?: number | null;
  agentId?: string | null;
}

export interface ConversationListState {
  items: ConversationGroupItem[];
  nextCursor: string | null;
  scanPending: boolean;
  truncated: boolean;
}

export interface FileListState {
  items: FileHitItem[];
  nextCursor: string | null;
  scanPending: boolean;
  truncated: boolean;
}

export interface ExpertListState {
  items: ExpertHitItem[];
}

export interface ExpandedThreadState {
  threadId: string;
  items: ConversationHitItem[];
  nextCursor: string | null;
  scanPending: boolean;
}

export interface GlobalSearchSnapshot {
  query: string;
  scope: SearchScope;
  expandedThreadId: string | null;
  scrollTop: number;
  conversations: ConversationListState;
  files: FileListState;
  experts: ExpertListState;
  expanded: ExpandedThreadState | null;
  buildEpoch: number | null;
}

const EMPTY_CONVERSATIONS: ConversationListState = {
  items: [],
  nextCursor: null,
  scanPending: false,
  truncated: false,
};
const EMPTY_FILES: FileListState = {
  items: [],
  nextCursor: null,
  scanPending: false,
  truncated: false,
};
const EMPTY_EXPERTS: ExpertListState = { items: [] };

function identityKey(identity: GlobalSearchIdentity): string {
  return `${identity.userId ?? ""}:${identity.asUser ?? ""}:${
    identity.agentId ?? ""
  }`;
}

function isAbortError(error: unknown): boolean {
  return (
    (error instanceof DOMException && error.name === "AbortError") ||
    (error instanceof Error && error.name === "AbortError")
  );
}

function conversationKey(item: ConversationGroupItem): string {
  return item.thread_id;
}

function fileKey(item: FileHitItem): string {
  return `${item.producer_agent_id}\0${item.relative_path}\0${item.thread_id}`;
}

function expertKey(item: ExpertHitItem): string {
  return item.agent_id;
}

function hitKey(item: ConversationHitItem): string {
  return `${item.thread_id}\0${item.anchor_key ?? ""}\0${item.msg_seq ?? ""}`;
}

function dedupeBy<T>(items: T[], keyOf: (item: T) => string): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const item of items) {
    const key = keyOf(item);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

function asConversationGroups(
  items: SearchResponse["items"],
): ConversationGroupItem[] {
  return items.filter(
    (item): item is ConversationGroupItem =>
      "best_hit" in item && "hit_count" in item,
  );
}

function asConversationHits(
  items: SearchResponse["items"],
): ConversationHitItem[] {
  return items.filter(
    (item): item is ConversationHitItem =>
      "snippet" in item && !("best_hit" in item),
  );
}

function asFiles(items: SearchResponse["items"]): FileHitItem[] {
  return items.filter(
    (item): item is FileHitItem =>
      "relative_path" in item && "filename" in item,
  );
}

function asExperts(items: SearchResponse["items"]): ExpertHitItem[] {
  return items.filter(
    (item): item is ExpertHitItem => "name" in item && !("thread_id" in item),
  );
}

export function useGlobalThreadSearch(options: {
  open: boolean;
  identity: GlobalSearchIdentity;
}) {
  const { open, identity } = options;
  const [query, setQueryState] = useState("");
  const [submittedQuery, setSubmittedQuery] = useState("");
  const [scope, setScopeState] = useState<SearchScope>("all");
  const [status, setStatus] = useState<SearchStatusSnapshot | null>(null);
  const [indexState, setIndexState] = useState<SearchIndexState>("idle");
  const [buildEpoch, setBuildEpoch] = useState<number | null>(null);
  const [conversations, setConversations] =
    useState<ConversationListState>(EMPTY_CONVERSATIONS);
  const [files, setFiles] = useState<FileListState>(EMPTY_FILES);
  const [experts, setExperts] = useState<ExpertListState>(EMPTY_EXPERTS);
  const [expanded, setExpanded] = useState<ExpandedThreadState | null>(null);
  const [expandedThreadId, setExpandedThreadId] = useState<string | null>(null);
  const [singleCharTitleOnly, setSingleCharTitleOnly] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [warmupError, setWarmupError] = useState<string | null>(null);
  const [scrollTop, setScrollTop] = useState(0);

  const requestGen = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const moreAbortRef = useRef<AbortController | null>(null);
  const debounceRef = useRef<number | null>(null);
  const identityRef = useRef(identityKey(identity));
  const conversationsRef = useRef(conversations);
  const filesRef = useRef(files);
  const expandedRef = useRef(expanded);
  const submittedRef = useRef(submittedQuery);
  const scopeRef = useRef(scope);
  const expandedThreadRef = useRef(expandedThreadId);
  const epochRef = useRef(buildEpoch);
  const readyThreadsRef = useRef(0);
  const fillingRef = useRef(false);
  conversationsRef.current = conversations;
  filesRef.current = files;
  expandedRef.current = expanded;
  submittedRef.current = submittedQuery;
  scopeRef.current = scope;
  expandedThreadRef.current = expandedThreadId;
  epochRef.current = buildEpoch;

  const clearResults = useCallback(() => {
    setConversations(EMPTY_CONVERSATIONS);
    setFiles(EMPTY_FILES);
    setExperts(EMPTY_EXPERTS);
    setExpanded(null);
    setSingleCharTitleOnly(false);
    setError(null);
  }, []);

  const abortInFlight = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    moreAbortRef.current?.abort();
    moreAbortRef.current = null;
    fillingRef.current = false;
  }, []);

  const applyEpoch = useCallback(
    (epoch: number) => {
      if (epochRef.current != null && epochRef.current !== epoch) {
        clearResults();
      }
      epochRef.current = epoch;
      setBuildEpoch(epoch);
    },
    [clearResults],
  );

  const warmup = useCallback(
    async (retryFailed = false) => {
      try {
        const snapshot = await threadSearchApi.warmup({
          retry_failed: retryFailed,
          agent_id: identity.agentId,
          as_user: identity.asUser,
        });
        setStatus(snapshot);
        setIndexState(snapshot.state);
        applyEpoch(snapshot.build_epoch);
        readyThreadsRef.current = snapshot.ready_threads;
        setWarmupError(null);
        return snapshot;
      } catch (err) {
        if (!isAbortError(err)) {
          setWarmupError(err instanceof Error ? err.message : "warmup failed");
        }
        return null;
      }
    },
    [applyEpoch, identity.agentId, identity.asUser],
  );

  const fillConversations = useCallback(
    async (
      gen: number,
      q: string,
      current: ConversationListState,
      signal: AbortSignal,
    ): Promise<ConversationListState> => {
      let state = current;
      while (
        state.scanPending &&
        state.nextCursor &&
        state.items.length < SEARCH_DEFAULT_CONVERSATION_LIMIT
      ) {
        const remaining =
          SEARCH_DEFAULT_CONVERSATION_LIMIT - state.items.length;
        const previousCursor = state.nextCursor;
        const page = await threadSearchApi.search({
          q,
          scope: "conversations",
          agent_id: identity.agentId,
          as_user: identity.asUser,
          cursor: previousCursor,
          limit: remaining,
          signal,
        });
        if (gen !== requestGen.current) return state;
        if (page.cursor_stale) {
          throw Object.assign(new Error("cursor_stale"), { cursorStale: true });
        }
        applyEpoch(page.build_epoch);
        const incoming = asConversationGroups(page.items);
        state = {
          items: dedupeBy([...state.items, ...incoming], conversationKey),
          nextCursor: page.next_cursor,
          scanPending: page.scan_pending,
          truncated: page.truncated,
        };
        if (page.next_cursor === previousCursor) {
          state = { ...state, scanPending: false };
          break;
        }
        if (!page.scan_pending) break;
      }
      return state;
    },
    [applyEpoch, identity.agentId, identity.asUser],
  );

  const fillFiles = useCallback(
    async (
      gen: number,
      q: string,
      current: FileListState,
      signal: AbortSignal,
    ): Promise<FileListState> => {
      let state = current;
      while (state.scanPending && state.nextCursor) {
        const previousCursor = state.nextCursor;
        const page = await threadSearchApi.search({
          q,
          scope: "files",
          agent_id: identity.agentId,
          as_user: identity.asUser,
          cursor: previousCursor,
          limit: SEARCH_DEFAULT_CONVERSATION_LIMIT,
          signal,
        });
        if (gen !== requestGen.current) return state;
        if (page.cursor_stale) {
          throw Object.assign(new Error("cursor_stale"), { cursorStale: true });
        }
        applyEpoch(page.build_epoch);
        state = {
          items: dedupeBy([...state.items, ...asFiles(page.items)], fileKey),
          nextCursor: page.next_cursor,
          scanPending: page.scan_pending,
          truncated: page.truncated,
        };
        if (page.next_cursor === previousCursor) {
          state = { ...state, scanPending: false };
          break;
        }
        if (!page.scan_pending) break;
      }
      return state;
    },
    [applyEpoch, identity.agentId, identity.asUser],
  );

  const runSearch = useCallback(
    async (q: string, nextScope: SearchScope, gentle = false) => {
      const trimmed = q.trim();
      abortInFlight();
      const gen = ++requestGen.current;
      if (!trimmed) {
        clearResults();
        setLoading(false);
        setSubmittedQuery("");
        return;
      }
      const controller = new AbortController();
      abortRef.current = controller;
      if (!gentle) {
        setLoading(true);
        setError(null);
      }
      try {
        const response = await threadSearchApi.search({
          q: trimmed,
          scope: nextScope,
          agent_id: identity.agentId,
          as_user: identity.asUser,
          thread_id: expandedThreadRef.current,
          limit: SEARCH_DEFAULT_CONVERSATION_LIMIT,
          signal: controller.signal,
        });
        if (gen !== requestGen.current) return;
        if (response.cursor_stale) {
          clearResults();
        }
        applyEpoch(response.build_epoch);
        setIndexState(response.index_state);
        setSingleCharTitleOnly(Boolean(response.single_char_title_only));
        setSubmittedQuery(trimmed);

        if (nextScope === "all") {
          const convPage = response.conversations;
          let convState: ConversationListState = {
            items: dedupeBy(convPage?.items ?? [], conversationKey),
            nextCursor: convPage?.next_cursor ?? null,
            scanPending: Boolean(convPage?.scan_pending),
            truncated: Boolean(convPage?.truncated),
          };
          convState = await fillConversations(
            gen,
            trimmed,
            convState,
            controller.signal,
          );
          if (gen !== requestGen.current) return;
          let fileState: FileListState = {
            items: dedupeBy(response.files?.items ?? [], fileKey),
            nextCursor: response.files?.next_cursor ?? null,
            scanPending: Boolean(response.files?.scan_pending),
            truncated: Boolean(response.files?.truncated),
          };
          fileState = await fillFiles(
            gen,
            trimmed,
            fileState,
            controller.signal,
          );
          if (gen !== requestGen.current) return;
          setConversations(convState);
          setFiles(fileState);
          setExperts({
            items: dedupeBy(response.experts ?? [], expertKey),
          });
          setExpanded(null);
        } else if (nextScope === "conversations") {
          if (expandedThreadRef.current) {
            let hits = dedupeBy(asConversationHits(response.items), hitKey);
            let cursor = response.next_cursor;
            let pending = response.scan_pending;
            while (
              pending &&
              cursor &&
              hits.length < SEARCH_DEFAULT_CONVERSATION_LIMIT
            ) {
              const previous = cursor;
              const page = await threadSearchApi.search({
                q: trimmed,
                scope: "conversations",
                agent_id: identity.agentId,
                as_user: identity.asUser,
                thread_id: expandedThreadRef.current,
                cursor,
                limit: SEARCH_DEFAULT_CONVERSATION_LIMIT - hits.length,
                signal: controller.signal,
              });
              if (gen !== requestGen.current) return;
              hits = dedupeBy(
                [...hits, ...asConversationHits(page.items)],
                hitKey,
              );
              cursor = page.next_cursor;
              pending = page.scan_pending;
              if (page.next_cursor === previous) {
                pending = false;
                break;
              }
            }
            setExpanded({
              threadId: expandedThreadRef.current,
              items: hits,
              nextCursor: cursor,
              scanPending: pending,
            });
          } else {
            let convState: ConversationListState = {
              items: dedupeBy(
                asConversationGroups(response.items),
                conversationKey,
              ),
              nextCursor: response.next_cursor,
              scanPending: response.scan_pending,
              truncated: response.truncated,
            };
            convState = await fillConversations(
              gen,
              trimmed,
              convState,
              controller.signal,
            );
            if (gen !== requestGen.current) return;
            setConversations(convState);
          }
        } else if (nextScope === "files") {
          let fileState: FileListState = {
            items: dedupeBy(asFiles(response.items), fileKey),
            nextCursor: response.next_cursor,
            scanPending: response.scan_pending,
            truncated: response.truncated,
          };
          fileState = await fillFiles(
            gen,
            trimmed,
            fileState,
            controller.signal,
          );
          if (gen !== requestGen.current) return;
          setFiles(fileState);
        } else {
          setExperts({ items: dedupeBy(asExperts(response.items), expertKey) });
        }
        setError(null);
      } catch (err) {
        if (gen !== requestGen.current || isAbortError(err)) return;
        if (
          err &&
          typeof err === "object" &&
          "cursorStale" in err &&
          (err as { cursorStale?: boolean }).cursorStale
        ) {
          clearResults();
          void runSearch(trimmed, nextScope, false);
          return;
        }
        setError(err instanceof Error ? err.message : "search failed");
      } finally {
        if (gen === requestGen.current) setLoading(false);
      }
    },
    [
      abortInFlight,
      applyEpoch,
      clearResults,
      fillConversations,
      fillFiles,
      identity.agentId,
      identity.asUser,
    ],
  );

  const loadMoreConversations = useCallback(async () => {
    const current = conversationsRef.current;
    const q = submittedRef.current;
    if (
      !q ||
      loadingMore ||
      fillingRef.current ||
      current.scanPending ||
      !current.nextCursor
    ) {
      return;
    }
    fillingRef.current = true;
    setLoadingMore(true);
    const gen = requestGen.current;
    const controller = new AbortController();
    moreAbortRef.current = controller;
    const previousCursor = current.nextCursor;
    try {
      const page = await threadSearchApi.search({
        q,
        scope: "conversations",
        agent_id: identity.agentId,
        as_user: identity.asUser,
        cursor: previousCursor,
        limit: SEARCH_DEFAULT_CONVERSATION_LIMIT,
        signal: controller.signal,
      });
      if (gen !== requestGen.current) return;
      if (page.cursor_stale) {
        clearResults();
        await runSearch(q, scopeRef.current);
        return;
      }
      applyEpoch(page.build_epoch);
      let next: ConversationListState = {
        items: dedupeBy(
          [...current.items, ...asConversationGroups(page.items)],
          conversationKey,
        ),
        nextCursor: page.next_cursor,
        scanPending: page.scan_pending,
        truncated: page.truncated,
      };
      if (page.next_cursor === previousCursor) {
        next = { ...next, scanPending: false, nextCursor: null };
      } else {
        next = await fillConversations(gen, q, next, controller.signal);
      }
      if (gen !== requestGen.current) return;
      setConversations(next);
      setError(null);
    } catch (err) {
      if (gen !== requestGen.current || isAbortError(err)) return;
      setError(err instanceof Error ? err.message : "search failed");
    } finally {
      fillingRef.current = false;
      if (gen === requestGen.current) setLoadingMore(false);
    }
  }, [
    applyEpoch,
    clearResults,
    fillConversations,
    identity.agentId,
    identity.asUser,
    loadingMore,
    runSearch,
  ]);

  const loadMoreFiles = useCallback(async () => {
    const current = filesRef.current;
    const q = submittedRef.current;
    if (!q || loadingMore || !current.nextCursor || current.scanPending) return;
    setLoadingMore(true);
    const gen = requestGen.current;
    const controller = new AbortController();
    moreAbortRef.current = controller;
    const previousCursor = current.nextCursor;
    try {
      const page = await threadSearchApi.search({
        q,
        scope: "files",
        agent_id: identity.agentId,
        as_user: identity.asUser,
        cursor: previousCursor,
        limit: SEARCH_DEFAULT_CONVERSATION_LIMIT,
        signal: controller.signal,
      });
      if (gen !== requestGen.current) return;
      if (page.cursor_stale) {
        clearResults();
        await runSearch(q, scopeRef.current);
        return;
      }
      let next: FileListState = {
        items: dedupeBy([...current.items, ...asFiles(page.items)], fileKey),
        nextCursor: page.next_cursor,
        scanPending: page.scan_pending,
        truncated: page.truncated,
      };
      if (page.next_cursor === previousCursor) {
        next = { ...next, scanPending: false, nextCursor: null };
      } else {
        next = await fillFiles(gen, q, next, controller.signal);
      }
      if (gen !== requestGen.current) return;
      setFiles(next);
    } catch (err) {
      if (gen !== requestGen.current || isAbortError(err)) return;
      setError(err instanceof Error ? err.message : "search failed");
    } finally {
      if (gen === requestGen.current) setLoadingMore(false);
    }
  }, [
    clearResults,
    fillFiles,
    identity.agentId,
    identity.asUser,
    loadingMore,
    runSearch,
  ]);

  const expandThread = useCallback(
    async (threadId: string) => {
      setExpandedThreadId(threadId);
      expandedThreadRef.current = threadId;
      setScopeState("conversations");
      scopeRef.current = "conversations";
      await runSearch(submittedRef.current || query, "conversations");
    },
    [query, runSearch],
  );

  const collapseThread = useCallback(() => {
    setExpandedThreadId(null);
    expandedThreadRef.current = null;
    setExpanded(null);
  }, []);

  const setQuery = useCallback((value: string) => {
    setQueryState(value);
  }, []);

  const submitNow = useCallback(() => {
    if (debounceRef.current != null) {
      window.clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    void runSearch(query, scopeRef.current);
  }, [query, runSearch]);

  const setScope = useCallback(
    (next: SearchScope) => {
      setScopeState(next);
      scopeRef.current = next;
      if (next !== "conversations") {
        setExpandedThreadId(null);
        expandedThreadRef.current = null;
        setExpanded(null);
      }
      if (
        next === "conversations" &&
        conversationsRef.current.items.length > 0
      ) {
        return;
      }
      if (submittedRef.current) {
        void runSearch(submittedRef.current, next);
      }
    },
    [runSearch],
  );

  const restoreSnapshot = useCallback((snapshot: GlobalSearchSnapshot) => {
    setQueryState(snapshot.query);
    setSubmittedQuery(snapshot.query);
    setScopeState(snapshot.scope);
    setExpandedThreadId(snapshot.expandedThreadId);
    setConversations(snapshot.conversations);
    setFiles(snapshot.files);
    setExperts(snapshot.experts);
    setExpanded(snapshot.expanded);
    setScrollTop(snapshot.scrollTop);
    epochRef.current = snapshot.buildEpoch;
    setBuildEpoch(snapshot.buildEpoch);
  }, []);

  const takeSnapshot = useCallback((): GlobalSearchSnapshot => {
    return {
      query: submittedRef.current || query,
      scope: scopeRef.current,
      expandedThreadId: expandedThreadRef.current,
      scrollTop,
      conversations: conversationsRef.current,
      files: filesRef.current,
      experts,
      expanded: expandedRef.current,
      buildEpoch: epochRef.current,
    };
  }, [experts, query, scrollTop]);

  const refreshVisibility = useCallback(async () => {
    const q = submittedRef.current;
    if (!q) return;
    await runSearch(q, scopeRef.current, true);
  }, [runSearch]);

  useEffect(() => {
    const next = identityKey(identity);
    if (identityRef.current !== next) {
      identityRef.current = next;
      abortInFlight();
      clearResults();
      setStatus(null);
      setBuildEpoch(null);
      epochRef.current = null;
    }
  }, [abortInFlight, clearResults, identity]);

  useEffect(() => {
    if (!open) {
      abortInFlight();
      if (debounceRef.current != null) {
        window.clearTimeout(debounceRef.current);
        debounceRef.current = null;
      }
      return;
    }
    void warmup(false);
  }, [abortInFlight, open, warmup]);

  useEffect(() => {
    if (!open || !status?.running) return;
    const timer = window.setInterval(() => {
      void threadSearchApi
        .status({
          agent_id: identity.agentId,
          as_user: identity.asUser,
        })
        .then((snapshot) => {
          setStatus(snapshot);
          setIndexState(snapshot.state);
          const epochChanged =
            epochRef.current != null &&
            snapshot.build_epoch !== epochRef.current;
          applyEpoch(snapshot.build_epoch);
          if (epochChanged) {
            if (submittedRef.current) {
              void runSearch(submittedRef.current, scopeRef.current);
            }
            return;
          }
          if (
            snapshot.ready_threads > readyThreadsRef.current &&
            submittedRef.current
          ) {
            readyThreadsRef.current = snapshot.ready_threads;
            void runSearch(submittedRef.current, scopeRef.current, true);
          } else {
            readyThreadsRef.current = snapshot.ready_threads;
          }
        })
        .catch(() => {});
    }, SEARCH_STATUS_POLL_MS);
    return () => window.clearInterval(timer);
  }, [
    applyEpoch,
    identity.agentId,
    identity.asUser,
    open,
    runSearch,
    status?.running,
  ]);

  useEffect(() => {
    if (!open) return;
    if (debounceRef.current != null) window.clearTimeout(debounceRef.current);
    const trimmed = query.trim();
    if (!trimmed) {
      abortInFlight();
      clearResults();
      setSubmittedQuery("");
      return;
    }
    debounceRef.current = window.setTimeout(() => {
      debounceRef.current = null;
      void runSearch(trimmed, scopeRef.current);
    }, searchDebounceMs(trimmed));
    return () => {
      if (debounceRef.current != null) {
        window.clearTimeout(debounceRef.current);
        debounceRef.current = null;
      }
    };
  }, [abortInFlight, clearResults, open, query, runSearch, scope]);

  useEffect(() => {
    return () => abortInFlight();
  }, [abortInFlight]);

  const progress = useMemo(() => {
    if (!status) return null;
    if (status.total_threads <= 0) return 0;
    return Math.min(
      100,
      Math.round((status.ready_threads / status.total_threads) * 100),
    );
  }, [status]);

  return {
    query,
    setQuery,
    submitNow,
    submittedQuery,
    scope,
    setScope,
    status,
    indexState,
    progress,
    conversations,
    files,
    experts,
    expanded,
    expandedThreadId,
    expandThread,
    collapseThread,
    singleCharTitleOnly,
    loading,
    loadingMore,
    error,
    warmupError,
    warmup,
    loadMoreConversations,
    loadMoreFiles,
    retry: () => runSearch(query.trim() || submittedQuery, scope),
    retryFailedIndex: () => warmup(true),
    restoreSnapshot,
    takeSnapshot,
    refreshVisibility,
    setScrollTop,
    scrollTop,
    buildEpoch,
  };
}
