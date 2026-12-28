import {
  useCallback,
  useEffect,
  useEffectEvent,
  useReducer,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import {
  SEARCH_DEFAULT_CONVERSATION_LIMIT,
  threadSearchApi,
  type ConversationHitItem,
  type SearchScope,
} from "../api/modules/threadSearch";
import { searchDebounceMs } from "../utils/searchQuery";
import { EMPTY_LIST, mergePage, type SearchPage } from "../utils/searchResults";
import { initialSearch, searchReducer, type SearchMode } from "./searchState";
import {
  isDenied,
  searchIdentityKey,
  useSearchIndex,
  type GlobalSearchIdentity,
} from "./useSearchIndex";

export { hitKey } from "../utils/searchResults";
export { SEARCH_STATUS_POLL_MS, searchIdentityKey } from "./useSearchIndex";

/** Identity-bounded restore intent. Hit contents are never persisted. */
export interface GlobalSearchSnapshot {
  identityKey: string;
  query: string;
  scope: SearchScope;
  scrollTop: number;
}

export function useGlobalThreadSearch({
  open,
  identity,
}: {
  open: boolean;
  identity: GlobalSearchIdentity;
}) {
  const { t } = useTranslation();
  const { agentId, asUser } = identity;
  const key = searchIdentityKey(identity);
  const [state, dispatch] = useReducer(searchReducer, initialSearch);
  const [recent, setRecent] = useState<ConversationHitItem[]>([]);
  // A restore, tab switch and submit can all happen before React renders.
  // Keep only the immediate input here. The reducer owns the result lists.
  const input = useRef<GlobalSearchSnapshot>({
    identityKey: key,
    query: "",
    scope: "conversations",
    scrollTop: 0,
  });
  const pending = useRef<{
    controller: AbortController;
    invalidated: SearchScope | "both" | null;
  } | null>(null);
  const debounce = useRef<number | undefined>(undefined);
  const epoch = useRef<number | null>(null);

  const cancel = useCallback(() => {
    window.clearTimeout(debounce.current);
    pending.current?.controller.abort();
    pending.current = null;
  }, []);

  const acceptEpoch = useCallback((next: number) => {
    const previous = epoch.current;
    if (next === previous) return false;
    epoch.current = next;
    dispatch({ type: "epoch", epoch: next });
    return previous !== null;
  }, []);

  const fetchPage = useCallback(
    async function run(
      mode: SearchMode | "restore",
      restarted = false,
    ): Promise<void> {
      const { scope, query } = input.current;
      const q = query.trim();
      const append = mode === "append";
      if (!open || !q || input.current.identityKey !== key) return;
      let page: SearchPage =
        scope === "files"
          ? { scope, list: append ? state.files : EMPTY_LIST }
          : { scope, list: append ? state.conversations : EMPTY_LIST };
      if (
        append &&
        (pending.current || !page.list.nextCursor || q !== state.submittedQuery)
      )
        return;
      cancel();
      const controller = new AbortController();
      const { signal } = controller;
      // A synchronous tab switch must see invalidations before React renders.
      // Appending keeps the last complete page usable, restoring clears both.
      pending.current = {
        controller,
        invalidated:
          mode === "restore" || restarted ? "both" : append ? null : scope,
      };
      dispatch({ type: "start", mode: mode === "restore" ? "replace" : mode });
      const target = page.list.items.length + SEARCH_DEFAULT_CONVERSATION_LIMIT;
      try {
        let titleOnly = false;
        do {
          const cursor = page.list.nextCursor ?? undefined;
          const response = await threadSearchApi.search({
            q,
            scope,
            agent_id: agentId,
            as_user: asUser,
            cursor,
            limit: target - page.list.items.length,
            signal,
          });
          // The transport may still resolve after cancellation.
          if (signal.aborted) return;
          const rebuilt = acceptEpoch(response.build_epoch);
          if (response.cursor_stale || (cursor && rebuilt)) {
            dispatch({ type: "invalidate" });
            // A bad first page must not trigger an unbounded retry loop.
            if (restarted)
              throw new Error(
                t("chat.globalSearch.resultsChanged", "搜索结果已更新，请重试"),
              );
            return run("replace", true);
          }
          if (!cursor) titleOnly = response.single_char_title_only;
          page = mergePage(page, response, q, target);
        } while (page.list.scanPending);
        dispatch({ type: "success", page, titleOnly });
      } catch (error) {
        if (signal.aborted) return;
        if (error instanceof Error && error.name === "AbortError") {
          dispatch({ type: "cancel" });
          return;
        }
        dispatch({
          type: "failure",
          denied: isDenied(error),
          message: error instanceof Error ? error.message : "search failed",
        });
      } finally {
        if (!signal.aborted) pending.current = null;
      }
    },
    [
      t,
      open,
      key,
      agentId,
      asUser,
      state.conversations,
      state.files,
      state.submittedQuery,
      cancel,
      acceptEpoch,
    ],
  );

  const index = useSearchIndex(
    open,
    identity,
    (snapshot, advanced) => {
      if (acceptEpoch(snapshot.build_epoch)) {
        if (state.submittedQuery || pending.current) void fetchPage("replace");
      } else if (advanced && state.submittedQuery) {
        if (input.current.scope === "files") {
          dispatch({ type: "staleConversations" });
        } else if (
          !pending.current &&
          state.conversations.items.length <= SEARCH_DEFAULT_CONVERSATION_LIMIT
        ) {
          void fetchPage("refresh");
        }
      }
    },
    () => {
      cancel();
      dispatch({ type: "invalidate" });
    },
  );

  function scheduleSearch() {
    const q = input.current.query.trim();
    if (q && open) {
      debounce.current = window.setTimeout(
        () => void fetchPage("replace"),
        searchDebounceMs(q),
      );
    }
  }

  function setQuery(query: string) {
    if (query === input.current.query) return;
    const changed = query.trim() !== input.current.query.trim();
    input.current.query = query;
    dispatch({ type: "input", query });
    if (changed) {
      cancel();
      scheduleSearch();
    }
  }

  function setScope(scope: SearchScope) {
    const draft = input.current;
    const invalidated = pending.current?.invalidated;
    cancel();
    draft.scope = scope;
    draft.scrollTop = 0;
    dispatch({ type: "select", scope });
    if (
      invalidated === "both" ||
      invalidated === scope ||
      state.query.trim() !== draft.query.trim() ||
      state[scope].loadedQuery !== draft.query.trim()
    ) {
      void fetchPage("replace");
    }
  }

  function restoreSnapshot(snapshot: GlobalSearchSnapshot) {
    if (snapshot.identityKey !== key) return;
    cancel();
    const scope = snapshot.scope === "files" ? "files" : "conversations";
    input.current = { ...snapshot, scope };
    dispatch({
      type: "restore",
      scope,
      query: snapshot.query,
      scrollTop: snapshot.scrollTop,
    });
    void fetchPage("restore");
  }

  function takeSnapshot(): GlobalSearchSnapshot {
    const draft = input.current;
    return { ...draft, query: draft.query.trim() || draft.query };
  }

  const openSession = useEffectEvent(() => {
    if (input.current.identityKey !== key) {
      input.current.identityKey = key;
      input.current.scrollTop = 0;
      epoch.current = null;
      dispatch({ type: "reset" });
      if (open) void fetchPage("replace");
    } else if (open) {
      scheduleSearch();
    } else {
      dispatch({ type: "cancel" });
    }
  });

  useEffect(() => {
    openSession();
    setRecent([]);
    if (!open) return;
    const controller = new AbortController();
    const { signal } = controller;
    void threadSearchApi
      .recent({ agent_id: agentId, as_user: asUser, signal })
      .then(({ items }) => {
        if (!signal.aborted) setRecent(items);
      })
      .catch(() => {
        // Recent conversations are optional. A failure must not block search.
      });
    return () => {
      controller.abort();
      cancel();
    };
  }, [open, key, agentId, asUser, cancel]);

  const loadMore = useCallback(
    (scope: SearchScope) => {
      if (input.current.scope === scope && !state.error)
        return fetchPage("append");
    },
    [fetchPage, state.error],
  );

  // Hide the previous user's results even on the render before effect cleanup.
  const sameUser = input.current.identityKey === key;
  const visible = sameUser ? state : initialSearch;
  return {
    ...index,
    query: visible.query,
    scope: visible.scope,
    submittedQuery: visible.submittedQuery,
    conversations: visible.conversations,
    files: visible.files,
    singleCharTitleOnly: visible.singleCharTitleOnly,
    buildEpoch: visible.buildEpoch,
    loading: visible.phase === "replace",
    loadingMore: visible.phase === "append",
    error: visible.error,
    recent: open && sameUser ? recent : [],
    scrollTop: visible.scrollTop,
    restoreScrollSeq: visible.restoreScrollSeq,
    setQuery,
    setScope,
    restoreSnapshot,
    takeSnapshot,
    setScrollTop: (value: number) => {
      input.current.scrollTop = value;
    },
    submitNow: () => void fetchPage("replace"),
    loadMoreConversations: useCallback(
      () => loadMore("conversations"),
      [loadMore],
    ),
    loadMoreFiles: useCallback(() => loadMore("files"), [loadMore]),
    retry: () => void fetchPage(state.retryMore ? "append" : "replace"),
  };
}
