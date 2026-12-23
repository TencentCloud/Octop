import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ApiResponseError } from "../api/responseError";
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

interface SearchListState<T> {
  items: T[];
  nextCursor: string | null;
  scanPending: boolean;
  truncated: boolean;
  loadedQuery: string | null;
}

export type ConversationListState = SearchListState<ConversationGroupItem>;
export type FileListState = SearchListState<FileHitItem>;
export type ExpertListState = SearchListState<ExpertHitItem>;

export interface ExpandedThreadState {
  threadId: string;
  items: ConversationHitItem[];
  nextCursor: string | null;
  scanPending: boolean;
}

/** Identity-bounded restore intent. Hit contents are never persisted. */
export interface GlobalSearchSnapshot {
  identityKey: string;
  query: string;
  scope: SearchScope;
  expandedThreadId: string | null;
  scrollTop: number;
}

const EMPTY_LIST: SearchListState<never> = {
  items: [],
  nextCursor: null,
  scanPending: false,
  truncated: false,
  loadedQuery: null,
};

export function searchIdentityKey(identity: GlobalSearchIdentity): string {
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

function isDeniedError(error: unknown): boolean {
  return (
    error instanceof ApiResponseError &&
    (error.status === 403 || error.status === 404)
  );
}

function isCursorStaleError(error: unknown): boolean {
  return Boolean(
    error &&
      typeof error === "object" &&
      "cursorStale" in error &&
      (error as { cursorStale?: boolean }).cursorStale,
  );
}

function isEpochChangedError(error: unknown): boolean {
  return Boolean(
    error &&
      typeof error === "object" &&
      "epochChanged" in error &&
      (error as { epochChanged?: boolean }).epochChanged,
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

function cursorStaleError(): Error {
  return Object.assign(new Error("cursor_stale"), { cursorStale: true });
}

function epochChangedError(): Error {
  return Object.assign(new Error("epoch_changed"), { epochChanged: true });
}

export function useGlobalThreadSearch(options: {
  open: boolean;
  identity: GlobalSearchIdentity;
}) {
  const { open, identity } = options;
  const [query, setQueryState] = useState("");
  const [submittedQuery, setSubmittedQuery] = useState("");
  const [scope, setScopeState] = useState<SearchScope>("conversations");
  const [status, setStatus] = useState<SearchStatusSnapshot | null>(null);
  const [indexState, setIndexState] = useState<SearchIndexState>("idle");
  const [buildEpoch, setBuildEpoch] = useState<number | null>(null);
  const [conversations, setConversations] =
    useState<ConversationListState>(EMPTY_LIST);
  const [files, setFiles] = useState<FileListState>(EMPTY_LIST);
  const [experts, setExperts] = useState<ExpertListState>(EMPTY_LIST);
  const [expanded, setExpanded] = useState<ExpandedThreadState | null>(null);
  const [expandedThreadId, setExpandedThreadId] = useState<string | null>(null);
  const [singleCharTitleOnly, setSingleCharTitleOnly] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [warmupError, setWarmupError] = useState<string | null>(null);
  const [scrollTop, setScrollTop] = useState(0);

  const requestGen = useRef(0);
  const sessionGen = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const moreAbortRef = useRef<AbortController | null>(null);
  const warmupAbortRef = useRef<AbortController | null>(null);
  const statusAbortRef = useRef<AbortController | null>(null);
  const debounceRef = useRef<number | null>(null);
  const identityRef = useRef(searchIdentityKey(identity));
  const conversationsRef = useRef(conversations);
  const filesRef = useRef(files);
  const expertsRef = useRef(experts);
  const expandedRef = useRef(expanded);
  const submittedRef = useRef(submittedQuery);
  const scopeRef = useRef(scope);
  const expandedThreadRef = useRef(expandedThreadId);
  const epochRef = useRef(buildEpoch);
  const readyThreadsRef = useRef(0);
  const fillingRef = useRef(false);
  const loadingMoreRef = useRef(false);
  const skipDebounceRef = useRef(false);
  const restoredQueryRef = useRef<string | null>(null);
  const lastMoreKindRef = useRef<SearchScope | "expanded" | null>(null);
  const queryRef = useRef(query);
  const errorRef = useRef(error);
  errorRef.current = error;
  conversationsRef.current = conversations;
  filesRef.current = files;
  expertsRef.current = experts;
  expandedRef.current = expanded;
  submittedRef.current = submittedQuery;
  scopeRef.current = scope;
  expandedThreadRef.current = expandedThreadId;
  epochRef.current = buildEpoch;
  queryRef.current = query;

  const clearResults = useCallback(() => {
    conversationsRef.current = EMPTY_LIST;
    filesRef.current = EMPTY_LIST;
    expertsRef.current = EMPTY_LIST;
    setConversations(EMPTY_LIST);
    setFiles(EMPTY_LIST);
    setExperts(EMPTY_LIST);
    setExpanded(null);
    setSingleCharTitleOnly(false);
    setError(null);
  }, []);

  const markStale = useCallback((scope: SearchScope) => {
    if (scope === "conversations") {
      conversationsRef.current = {
        ...conversationsRef.current,
        loadedQuery: null,
      };
      setConversations(conversationsRef.current);
    } else if (scope === "files") {
      filesRef.current = { ...filesRef.current, loadedQuery: null };
      setFiles(filesRef.current);
    } else {
      expertsRef.current = { ...expertsRef.current, loadedQuery: null };
      setExperts(expertsRef.current);
    }
  }, []);

  const cancelDebounce = useCallback(() => {
    if (debounceRef.current != null) {
      window.clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
  }, []);

  const abortInFlight = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    moreAbortRef.current?.abort();
    moreAbortRef.current = null;
    fillingRef.current = false;
    loadingMoreRef.current = false;
  }, []);

  const abortSessionRequests = useCallback(() => {
    abortInFlight();
    warmupAbortRef.current?.abort();
    warmupAbortRef.current = null;
    statusAbortRef.current?.abort();
    statusAbortRef.current = null;
  }, [abortInFlight]);

  const invalidateRequests = useCallback(() => {
    requestGen.current += 1;
    abortInFlight();
    lastMoreKindRef.current = null;
  }, [abortInFlight]);

  const invalidateSession = useCallback(() => {
    sessionGen.current += 1;
    requestGen.current += 1;
    abortSessionRequests();
    lastMoreKindRef.current = null;
  }, [abortSessionRequests]);

  const resetSessionFlags = useCallback(() => {
    fillingRef.current = false;
    loadingMoreRef.current = false;
    readyThreadsRef.current = 0;
    lastMoreKindRef.current = null;
    epochRef.current = null;
    setBuildEpoch(null);
    setStatus(null);
    setLoading(false);
    setLoadingMore(false);
    setWarmupError(null);
    setIndexState("idle");
  }, []);

  const applyEpoch = useCallback((epoch: number): boolean => {
    const changed = epochRef.current != null && epochRef.current !== epoch;
    epochRef.current = epoch;
    setBuildEpoch(epoch);
    return changed;
  }, []);

  const warmup = useCallback(
    async (retryFailed = false) => {
      const gen = sessionGen.current;
      warmupAbortRef.current?.abort();
      const controller = new AbortController();
      warmupAbortRef.current = controller;
      try {
        const snapshot = await threadSearchApi.warmup({
          retry_failed: retryFailed,
          agent_id: identity.agentId,
          as_user: identity.asUser,
          signal: controller.signal,
        });
        if (gen !== sessionGen.current) return null;
        setStatus(snapshot);
        setIndexState(snapshot.state);
        if (applyEpoch(snapshot.build_epoch) && submittedRef.current) {
          clearResults();
          void runSearchRef.current?.(submittedRef.current, scopeRef.current);
        }
        readyThreadsRef.current = snapshot.ready_threads;
        setWarmupError(null);
        return snapshot;
      } catch (err) {
        if (gen !== sessionGen.current || isAbortError(err)) return null;
        if (isDeniedError(err)) {
          clearResults();
        }
        setWarmupError(err instanceof Error ? err.message : "warmup failed");
        return null;
      }
    },
    [applyEpoch, clearResults, identity.agentId, identity.asUser],
  );

  const runSearchRef = useRef<
    | ((q: string, nextScope: SearchScope, gentle?: boolean) => Promise<void>)
    | null
  >(null);

  // A first page and a continuation use the same scan loop. Publish a list
  // only once the page is complete so an interrupted scan cannot be reused.
  const { fillConversations, fillFiles, fillExperts } = useMemo(() => {
    function fillList<T>(
      scope: SearchScope,
      select: (items: SearchResponse["items"]) => T[],
      keyOf: (item: T) => string,
    ) {
      return async (
        gen: number,
        q: string,
        signal: AbortSignal,
        current: SearchListState<T>,
        firstPage?: SearchResponse,
      ): Promise<SearchListState<T>> => {
        const target = current.items.length + SEARCH_DEFAULT_CONVERSATION_LIMIT;
        let state = current;
        let page = firstPage;
        do {
          const previousCursor = state.nextCursor;
          if (!page) {
            page = await threadSearchApi.search({
              q,
              scope,
              agent_id: identity.agentId,
              as_user: identity.asUser,
              cursor: previousCursor,
              limit: target - state.items.length,
              signal,
            });
            if (gen !== requestGen.current) return current;
            if (page.cursor_stale) throw cursorStaleError();
            if (applyEpoch(page.build_epoch)) throw epochChangedError();
          }
          const items = dedupeBy(
            [...state.items, ...select(page.items)],
            keyOf,
          );
          const nextCursor =
            page.next_cursor !== previousCursor ? page.next_cursor : null;
          state = {
            items,
            nextCursor,
            scanPending:
              Boolean(nextCursor) && page.scan_pending && items.length < target,
            truncated: page.truncated,
            loadedQuery: q,
          };
          page = undefined;
        } while (state.scanPending);
        return state;
      };
    }
    return {
      fillConversations: fillList(
        "conversations",
        asConversationGroups,
        conversationKey,
      ),
      fillFiles: fillList("files", asFiles, fileKey),
      fillExperts: fillList("experts", asExperts, expertKey),
    };
  }, [applyEpoch, identity.agentId, identity.asUser]);

  const fillExpanded = useCallback(
    async (
      gen: number,
      q: string,
      threadId: string,
      current: ExpandedThreadState,
      signal: AbortSignal,
      targetCount: number,
    ): Promise<ExpandedThreadState> => {
      let state = current;
      while (
        state.scanPending &&
        state.nextCursor &&
        state.items.length < targetCount
      ) {
        const remaining = targetCount - state.items.length;
        const previousCursor = state.nextCursor;
        const page = await threadSearchApi.search({
          q,
          scope: "conversations",
          agent_id: identity.agentId,
          as_user: identity.asUser,
          thread_id: threadId,
          cursor: previousCursor,
          limit: remaining,
          signal,
        });
        if (gen !== requestGen.current) return state;
        if (page.cursor_stale) throw cursorStaleError();
        if (applyEpoch(page.build_epoch)) throw epochChangedError();
        state = {
          threadId,
          items: dedupeBy(
            [...state.items, ...asConversationHits(page.items)],
            hitKey,
          ),
          nextCursor: page.next_cursor,
          scanPending: page.scan_pending,
        };
        if (page.next_cursor === previousCursor) {
          state = { ...state, scanPending: false, nextCursor: null };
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
      if (gentle) {
        if (
          fillingRef.current ||
          loadingMoreRef.current ||
          expandedRef.current ||
          conversationsRef.current.items.length >
            SEARCH_DEFAULT_CONVERSATION_LIMIT
        ) {
          return;
        }
      }
      abortInFlight();
      setLoadingMore(false);
      lastMoreKindRef.current = null;
      const gen = ++requestGen.current;
      if (!trimmed) {
        clearResults();
        setLoading(false);
        setSubmittedQuery("");
        return;
      }
      const controller = new AbortController();
      abortRef.current = controller;
      fillingRef.current = true;
      if (!expandedThreadRef.current) markStale(nextScope);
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
          throw cursorStaleError();
        }
        if (applyEpoch(response.build_epoch)) {
          clearResults();
        }
        setIndexState(response.index_state);
        setSingleCharTitleOnly(Boolean(response.single_char_title_only));
        setSubmittedQuery(trimmed);

        if (nextScope === "conversations" && expandedThreadRef.current) {
          let expandedState: ExpandedThreadState = {
            threadId: expandedThreadRef.current,
            items: dedupeBy(asConversationHits(response.items), hitKey),
            nextCursor: response.next_cursor,
            scanPending: response.scan_pending,
          };
          expandedState = await fillExpanded(
            gen,
            trimmed,
            expandedThreadRef.current,
            expandedState,
            controller.signal,
            SEARCH_DEFAULT_CONVERSATION_LIMIT,
          );
          if (gen !== requestGen.current) return;
          setExpanded(expandedState);
        } else if (nextScope === "conversations") {
          const next = await fillConversations(
            gen,
            trimmed,
            controller.signal,
            EMPTY_LIST,
            response,
          );
          if (gen !== requestGen.current) return;
          setConversations(next);
        } else if (nextScope === "files") {
          const next = await fillFiles(
            gen,
            trimmed,
            controller.signal,
            EMPTY_LIST,
            response,
          );
          if (gen !== requestGen.current) return;
          setFiles(next);
        } else {
          const next = await fillExperts(
            gen,
            trimmed,
            controller.signal,
            EMPTY_LIST,
            response,
          );
          if (gen !== requestGen.current) return;
          setExperts(next);
        }
        setError(null);
        lastMoreKindRef.current = null;
      } catch (err) {
        if (gen !== requestGen.current || isAbortError(err)) return;
        if (isCursorStaleError(err) || isEpochChangedError(err)) {
          clearResults();
          void runSearch(trimmed, nextScope, false);
          return;
        }
        if (isDeniedError(err)) {
          clearResults();
        }
        setError(err instanceof Error ? err.message : "search failed");
      } finally {
        if (gen === requestGen.current) {
          fillingRef.current = false;
          setLoading(false);
        }
      }
    },
    [
      abortInFlight,
      applyEpoch,
      clearResults,
      fillConversations,
      fillExpanded,
      fillExperts,
      fillFiles,
      markStale,
      identity.agentId,
      identity.asUser,
    ],
  );
  runSearchRef.current = runSearch;

  const loadMore = useCallback(
    async <T>(
      kind: SearchScope,
      current: SearchListState<T>,
      fill: (
        gen: number,
        q: string,
        signal: AbortSignal,
        current: SearchListState<T>,
      ) => Promise<SearchListState<T>>,
      update: (state: SearchListState<T>) => void,
    ) => {
      const q = submittedRef.current;
      if (
        scopeRef.current !== kind ||
        !q ||
        loadingMoreRef.current ||
        fillingRef.current ||
        current.scanPending ||
        !current.nextCursor ||
        errorRef.current
      ) {
        return;
      }

      loadingMoreRef.current = true;
      setLoadingMore(true);
      const gen = requestGen.current;
      const controller = new AbortController();
      moreAbortRef.current = controller;
      try {
        const next = await fill(gen, q, controller.signal, current);
        if (gen !== requestGen.current) return;
        update(next);
        lastMoreKindRef.current = null;
      } catch (err) {
        if (gen !== requestGen.current || isAbortError(err)) return;
        if (isCursorStaleError(err) || isEpochChangedError(err)) {
          clearResults();
          await runSearch(q, kind);
          return;
        }
        if (isDeniedError(err)) {
          clearResults();
        } else {
          update({ ...current, loadedQuery: null });
          lastMoreKindRef.current = kind;
        }
        setError(err instanceof Error ? err.message : "search failed");
      } finally {
        if (gen === requestGen.current) {
          loadingMoreRef.current = false;
          setLoadingMore(false);
        }
      }
    },
    [clearResults, runSearch],
  );

  const loadMoreConversations = useCallback(
    () =>
      loadMore(
        "conversations",
        conversationsRef.current,
        fillConversations,
        setConversations,
      ),
    [loadMore, fillConversations],
  );
  const loadMoreFiles = useCallback(
    () => loadMore("files", filesRef.current, fillFiles, setFiles),
    [loadMore, fillFiles],
  );
  const loadMoreExperts = useCallback(
    () => loadMore("experts", expertsRef.current, fillExperts, setExperts),
    [loadMore, fillExperts],
  );

  const loadMoreExpanded = useCallback(async () => {
    const current = expandedRef.current;
    const q = submittedRef.current;
    if (
      !q ||
      !current ||
      loadingMoreRef.current ||
      fillingRef.current ||
      current.scanPending ||
      !current.nextCursor ||
      errorRef.current
    ) {
      return;
    }
    fillingRef.current = true;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    const gen = requestGen.current;
    const controller = new AbortController();
    moreAbortRef.current = controller;
    const previousCursor = current.nextCursor;
    const targetCount =
      current.items.length + SEARCH_DEFAULT_CONVERSATION_LIMIT;
    try {
      const page = await threadSearchApi.search({
        q,
        scope: "conversations",
        agent_id: identity.agentId,
        as_user: identity.asUser,
        thread_id: current.threadId,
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
      if (applyEpoch(page.build_epoch)) {
        clearResults();
        await runSearch(q, scopeRef.current);
        return;
      }
      let next: ExpandedThreadState = {
        threadId: current.threadId,
        items: dedupeBy(
          [...current.items, ...asConversationHits(page.items)],
          hitKey,
        ),
        nextCursor: page.next_cursor,
        scanPending: page.scan_pending,
      };
      if (page.next_cursor === previousCursor) {
        next = { ...next, scanPending: false, nextCursor: null };
      } else {
        next = await fillExpanded(
          gen,
          q,
          current.threadId,
          next,
          controller.signal,
          targetCount,
        );
      }
      if (gen !== requestGen.current) return;
      setExpanded(next);
      setError(null);
      lastMoreKindRef.current = null;
    } catch (err) {
      if (gen !== requestGen.current || isAbortError(err)) return;
      if (isCursorStaleError(err) || isEpochChangedError(err)) {
        clearResults();
        await runSearch(q, scopeRef.current);
        return;
      }
      if (isDeniedError(err)) {
        clearResults();
      }
      lastMoreKindRef.current = "expanded";
      setError(err instanceof Error ? err.message : "search failed");
    } finally {
      if (gen === requestGen.current) {
        fillingRef.current = false;
        loadingMoreRef.current = false;
        setLoadingMore(false);
      }
    }
  }, [
    applyEpoch,
    clearResults,
    fillExpanded,
    identity.agentId,
    identity.asUser,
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

  const setQuery = useCallback(
    (value: string) => {
      queryRef.current = value;
      setQueryState(value);
      if (value.trim() !== submittedRef.current) {
        invalidateRequests();
        setLoading(false);
        setLoadingMore(false);
        submittedRef.current = "";
        setSubmittedQuery("");
        clearResults();
      }
    },
    [clearResults, invalidateRequests],
  );

  const submitNow = useCallback(() => {
    cancelDebounce();
    void runSearch(queryRef.current, scopeRef.current);
  }, [cancelDebounce, runSearch]);

  const showList = useCallback(
    (next: SearchScope, activeQuery: string) => {
      cancelDebounce();
      invalidateRequests();
      setError(null);
      setLoading(false);
      setLoadingMore(false);
      setScopeState(next);
      scopeRef.current = next;
      setScrollTop(0);
      setExpandedThreadId(null);
      expandedThreadRef.current = null;
      setExpanded(null);

      if (!activeQuery) return;
      const target = {
        conversations: conversationsRef.current,
        files: filesRef.current,
        experts: expertsRef.current,
      }[next];
      if (target.loadedQuery !== activeQuery) {
        void runSearch(activeQuery, next);
      }
    },
    [cancelDebounce, invalidateRequests, runSearch],
  );

  const setScope = useCallback(
    (next: SearchScope) =>
      showList(next, queryRef.current.trim() || submittedRef.current),
    [showList],
  );

  const collapseThread = useCallback(
    () =>
      showList(
        "conversations",
        submittedRef.current || queryRef.current.trim(),
      ),
    [showList],
  );

  const restoreSnapshot = useCallback(
    (snapshot: GlobalSearchSnapshot) => {
      if (snapshot.identityKey !== identityRef.current) {
        return;
      }
      cancelDebounce();
      const next =
        snapshot.scope === "files" || snapshot.scope === "experts"
          ? snapshot.scope
          : "conversations";
      const threadId =
        next === "conversations" ? snapshot.expandedThreadId : null;
      skipDebounceRef.current = true;
      restoredQueryRef.current = snapshot.query;
      queryRef.current = snapshot.query;
      submittedRef.current = snapshot.query.trim();
      setQueryState(snapshot.query);
      setSubmittedQuery(submittedRef.current);
      setScopeState(next);
      scopeRef.current = next;
      setExpandedThreadId(threadId);
      expandedThreadRef.current = threadId;
      setScrollTop(snapshot.scrollTop);
      clearResults();
      if (snapshot.query.trim()) {
        void runSearch(snapshot.query, next);
      }
    },
    [cancelDebounce, clearResults, runSearch],
  );

  const takeSnapshot = useCallback((): GlobalSearchSnapshot => {
    return {
      identityKey: identityRef.current,
      query: submittedRef.current || query,
      scope: scopeRef.current,
      expandedThreadId: expandedThreadRef.current,
      scrollTop,
    };
  }, [query, scrollTop]);

  const refreshVisibility = useCallback(async () => {
    const q = submittedRef.current || queryRef.current;
    if (!q) return;
    await runSearch(q, scopeRef.current, true);
  }, [runSearch]);

  const retry = useCallback(() => {
    const kind = lastMoreKindRef.current;
    errorRef.current = null;
    setError(null);
    if (kind === "conversations") {
      void loadMoreConversations();
      return;
    }
    if (kind === "files") {
      void loadMoreFiles();
      return;
    }
    if (kind === "experts") {
      void loadMoreExperts();
      return;
    }
    if (kind === "expanded") {
      void loadMoreExpanded();
      return;
    }
    void runSearch(query.trim() || submittedQuery, scope);
  }, [
    loadMoreConversations,
    loadMoreExpanded,
    loadMoreExperts,
    loadMoreFiles,
    query,
    runSearch,
    scope,
    submittedQuery,
  ]);

  const dropFileHit = useCallback((item: FileHitItem) => {
    setFiles((current) => ({
      ...current,
      items: current.items.filter(
        (row) =>
          !(
            row.thread_id === item.thread_id &&
            row.producer_agent_id === item.producer_agent_id &&
            row.relative_path === item.relative_path
          ),
      ),
    }));
  }, []);

  useEffect(() => {
    const next = searchIdentityKey(identity);
    if (identityRef.current !== next) {
      identityRef.current = next;
      invalidateSession();
      clearResults();
      resetSessionFlags();
      setSubmittedQuery("");
      if (open) {
        void warmup(false);
        if (queryRef.current.trim()) {
          void runSearchRef.current?.(queryRef.current, scopeRef.current);
        }
      }
    }
  }, [
    clearResults,
    identity,
    invalidateSession,
    open,
    resetSessionFlags,
    warmup,
  ]);

  useEffect(() => {
    if (!open) {
      invalidateSession();
      skipDebounceRef.current = false;
      restoredQueryRef.current = null;
      cancelDebounce();
      return;
    }
    void warmup(false);
  }, [cancelDebounce, invalidateSession, open, warmup]);

  useEffect(() => {
    if (!open || !status?.running) return;
    const timer = window.setInterval(() => {
      const identityAtStart = identityRef.current;
      const sessionAtStart = sessionGen.current;
      statusAbortRef.current?.abort();
      const controller = new AbortController();
      statusAbortRef.current = controller;
      void threadSearchApi
        .status({
          agent_id: identity.agentId,
          as_user: identity.asUser,
          signal: controller.signal,
        })
        .then((snapshot) => {
          if (identityAtStart !== identityRef.current) return;
          if (sessionAtStart !== sessionGen.current) return;
          if (!open) return;
          setStatus(snapshot);
          setIndexState(snapshot.state);
          const advanced = snapshot.ready_threads > readyThreadsRef.current;
          readyThreadsRef.current = snapshot.ready_threads;
          if (applyEpoch(snapshot.build_epoch)) {
            clearResults();
            if (submittedRef.current) {
              void runSearch(submittedRef.current, scopeRef.current);
            }
            return;
          }
          if (advanced && submittedRef.current) {
            if (scopeRef.current === "conversations") {
              void runSearch(submittedRef.current, "conversations", true);
            } else {
              markStale("conversations");
            }
          }
        })
        .catch(() => {});
    }, SEARCH_STATUS_POLL_MS);
    return () => window.clearInterval(timer);
  }, [
    applyEpoch,
    clearResults,
    identity.agentId,
    identity.asUser,
    markStale,
    open,
    runSearch,
    status?.running,
  ]);

  useEffect(() => {
    if (!open) return;
    if (skipDebounceRef.current) {
      skipDebounceRef.current = false;
      if (query === restoredQueryRef.current) {
        restoredQueryRef.current = null;
        return;
      }
      restoredQueryRef.current = null;
    }
    cancelDebounce();
    const trimmed = query.trim();
    if (!trimmed) {
      invalidateRequests();
      clearResults();
      setSubmittedQuery("");
      return;
    }
    debounceRef.current = window.setTimeout(() => {
      debounceRef.current = null;
      void runSearch(trimmed, scopeRef.current);
    }, searchDebounceMs(trimmed));
    return cancelDebounce;
  }, [
    cancelDebounce,
    clearResults,
    invalidateRequests,
    open,
    query,
    runSearch,
  ]);

  useEffect(() => {
    return () => abortSessionRequests();
  }, [abortSessionRequests]);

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
    loadMoreExperts,
    loadMoreExpanded,
    retry,
    retryFailedIndex: () => warmup(true),
    restoreSnapshot,
    takeSnapshot,
    refreshVisibility,
    setScrollTop,
    scrollTop,
    buildEpoch,
    dropFileHit,
  };
}
