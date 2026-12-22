import { request } from "../request";

export type SearchScope = "all" | "conversations" | "files" | "experts";
export type SearchIndexState =
  | "idle"
  | "backfilling"
  | "complete"
  | "partial_failed"
  | "degraded";
export type AroundDirection = "around" | "older" | "newer";

export const SEARCH_DEFAULT_CONVERSATION_LIMIT = 20;
export const SEARCH_ALL_EXPERTS_LIMIT = 3;
export const SEARCH_ALL_FILES_LIMIT = 5;
export const SEARCH_ALL_CONVERSATIONS_LIMIT = 20;
export const SEARCH_MAX_QUERY_CHARS = 256;

export interface SearchHighlightSpan {
  start: number;
  end: number;
}

export interface SearchStatusSnapshot {
  activated: boolean;
  state: SearchIndexState;
  build_epoch: number;
  total_threads: number;
  ready_threads: number;
  pending_ready_threads: number;
  pending_legacy_threads: number;
  failed_threads: number;
  running: boolean;
}

export interface ConversationHitItem {
  thread_id: string;
  agent_id: string;
  title: string | null;
  snippet: string;
  highlights: SearchHighlightSpan[];
  msg_seq: number | null;
  anchor_key: string | null;
  last_active: number;
  generation: number;
}

export interface ConversationGroupItem {
  thread_id: string;
  agent_id: string;
  title: string | null;
  last_active: number;
  hit_count: number;
  best_hit: ConversationHitItem;
}

export interface FileHitItem {
  thread_id: string;
  agent_id: string;
  producer_agent_id: string;
  title: string | null;
  filename: string;
  relative_path: string;
  last_active: number;
  highlights: SearchHighlightSpan[];
}

export interface ExpertHitItem {
  agent_id: string;
  name: string;
  description: string | null;
  highlights: SearchHighlightSpan[];
}

export interface ConversationsPage {
  items: ConversationGroupItem[];
  next_cursor: string | null;
  scan_pending: boolean;
  truncated: boolean;
  single_char_title_only: boolean;
  cursor_stale: boolean;
}

export interface FilesPage {
  items: FileHitItem[];
  next_cursor: string | null;
  scan_pending: boolean;
  truncated: boolean;
  cursor_stale: boolean;
}

export interface SearchResponse {
  items: Array<
    ConversationGroupItem | ConversationHitItem | FileHitItem | ExpertHitItem
  >;
  next_cursor: string | null;
  scan_pending: boolean;
  index_state: SearchIndexState;
  build_epoch: number;
  truncated: boolean;
  single_char_title_only: boolean;
  cursor_stale: boolean;
  conversations?: ConversationsPage;
  files?: FilesPage;
  experts?: ExpertHitItem[];
}

export interface AroundMessageItem {
  anchor_key: string;
  seq: number;
  message_id: string | null;
  role: string;
  message: Record<string, unknown>;
  created_at: number;
}

export interface HistoryAroundResponse {
  messages: AroundMessageItem[];
  target_anchor_key: string | null;
  anchor_stale: boolean;
  has_older: boolean;
  has_newer: boolean;
  older_cursor: string | null;
  newer_cursor: string | null;
  generation: number;
}

export interface SearchQueryParams {
  q: string;
  scope?: SearchScope;
  agent_id?: string | null;
  thread_id?: string | null;
  as_user?: number | null;
  cursor?: string | null;
  limit?: number;
  signal?: AbortSignal;
}

export interface SearchStatusParams {
  agent_id?: string | null;
  as_user?: number | null;
  signal?: AbortSignal;
}

export interface WarmupParams {
  retry_failed?: boolean;
  agent_id?: string | null;
  as_user?: number | null;
  signal?: AbortSignal;
}

export interface HistoryAroundParams {
  anchor?: string | null;
  direction?: AroundDirection;
  cursor?: string | null;
  before?: number;
  after?: number;
  as_user?: number | null;
  signal?: AbortSignal;
}

function appendOptional(
  params: URLSearchParams,
  key: string,
  value: string | number | null | undefined,
) {
  if (value == null || value === "") return;
  params.set(key, String(value));
}

export const threadSearchApi = {
  warmup: (body: WarmupParams = {}) => {
    const payload: Record<string, unknown> = {};
    if (body.retry_failed) payload.retry_failed = true;
    if (body.agent_id) payload.agent_id = body.agent_id;
    if (body.as_user != null) payload.as_user = body.as_user;
    return request<SearchStatusSnapshot>("/threads/search/warmup", {
      method: "POST",
      body: JSON.stringify(payload),
      signal: body.signal,
    });
  },

  status: (params: SearchStatusParams = {}) => {
    const query = new URLSearchParams();
    appendOptional(query, "agent_id", params.agent_id);
    appendOptional(query, "as_user", params.as_user);
    const suffix = query.toString();
    return request<SearchStatusSnapshot>(
      `/threads/search/status${suffix ? `?${suffix}` : ""}`,
      { signal: params.signal },
    );
  },

  search: (params: SearchQueryParams) => {
    const query = new URLSearchParams();
    query.set("q", params.q);
    query.set("scope", params.scope ?? "all");
    appendOptional(query, "agent_id", params.agent_id);
    appendOptional(query, "thread_id", params.thread_id);
    appendOptional(query, "as_user", params.as_user);
    appendOptional(query, "cursor", params.cursor);
    query.set(
      "limit",
      String(params.limit ?? SEARCH_DEFAULT_CONVERSATION_LIMIT),
    );
    return request<SearchResponse>(`/threads/search?${query.toString()}`, {
      signal: params.signal,
    });
  },

  historyAround: (
    agentId: string,
    threadId: string,
    params: HistoryAroundParams = {},
  ) => {
    const query = new URLSearchParams();
    appendOptional(query, "anchor", params.anchor);
    query.set("direction", params.direction ?? "around");
    appendOptional(query, "cursor", params.cursor);
    query.set("before", String(params.before ?? 10));
    query.set("after", String(params.after ?? 10));
    appendOptional(query, "as_user", params.as_user);
    return request<HistoryAroundResponse>(
      `/agents/${encodeURIComponent(agentId)}/threads/${encodeURIComponent(
        threadId,
      )}/history/around?${query.toString()}`,
      { signal: params.signal },
    );
  },
};
