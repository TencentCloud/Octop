import type {
  ConversationHitItem,
  FileHitItem,
  SearchScope,
} from "../api/modules/threadSearch";
import {
  EMPTY_LIST,
  type SearchList,
  type SearchPage,
} from "../utils/searchResults";

export type SearchMode = "replace" | "append" | "refresh";

const cleared = {
  conversations: EMPTY_LIST as SearchList<ConversationHitItem>,
  files: EMPTY_LIST as SearchList<FileHitItem>,
  submittedQuery: "",
  singleCharTitleOnly: false,
};
const idle = {
  phase: "idle" as SearchMode | "idle",
  error: null as string | null,
  retryMore: false,
};

export const initialSearch = {
  ...cleared,
  ...idle,
  query: "",
  scope: "conversations" as SearchScope,
  scrollTop: 0,
  restoreScrollSeq: 0,
  buildEpoch: null as number | null,
};

type State = typeof initialSearch;
type Action =
  | { type: "reset" }
  | { type: "input"; query: string }
  | { type: "select"; scope: SearchScope }
  | { type: "restore"; query: string; scope: SearchScope; scrollTop: number }
  | { type: "start"; mode: SearchMode }
  | { type: "success"; page: SearchPage; titleOnly: boolean }
  | { type: "failure"; message: string; denied: boolean }
  | { type: "cancel" }
  | { type: "invalidate" }
  | { type: "epoch"; epoch: number }
  | { type: "staleConversations" };

function markStale(state: State, scope: SearchScope) {
  return { ...state, [scope]: { ...state[scope], loadedQuery: null } };
}

export function searchReducer(state: State, action: Action): State {
  switch (action.type) {
    case "reset":
      return {
        ...initialSearch,
        query: state.query,
        scope: state.scope,
        restoreScrollSeq: state.restoreScrollSeq,
      };
    case "input":
      return action.query.trim() === state.query.trim()
        ? { ...state, query: action.query }
        : { ...state, ...cleared, ...idle, query: action.query };
    case "select":
      return { ...state, ...idle, scope: action.scope, scrollTop: 0 };
    case "restore":
      return {
        ...state,
        ...cleared,
        ...idle,
        query: action.query,
        scope: action.scope,
        scrollTop: action.scrollTop,
        restoreScrollSeq: state.restoreScrollSeq + 1,
      };
    case "start":
      return {
        ...(action.mode === "append" ? state : markStale(state, state.scope)),
        ...idle,
        phase: action.mode,
      };
    case "success": {
      const { scope, list } = action.page;
      return {
        ...state,
        ...idle,
        [scope]: list,
        submittedQuery: state.query.trim(),
        singleCharTitleOnly:
          scope === "conversations" && state.phase !== "append"
            ? action.titleOnly
            : state.singleCharTitleOnly,
      };
    }
    case "failure": {
      const retryMore = !action.denied && state.phase === "append";
      return {
        ...(retryMore ? markStale(state, state.scope) : state),
        ...(action.denied ? cleared : {}),
        ...idle,
        error: action.message,
        retryMore,
      };
    }
    case "cancel":
      return { ...state, ...idle };
    case "invalidate":
      return { ...state, ...cleared, ...idle };
    case "epoch":
      return {
        ...state,
        ...(state.buildEpoch !== null && state.buildEpoch !== action.epoch
          ? cleared
          : {}),
        buildEpoch: action.epoch,
      };
    case "staleConversations":
      return markStale(state, "conversations");
  }
}
