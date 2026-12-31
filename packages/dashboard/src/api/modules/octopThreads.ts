import type { HitlPendingPayload, HitlSessionPolicy } from "../types/hitl";
import { request } from "../request";

/** Workspace file produced in a thread; ``agent_id`` is the producer. */
export type ThreadArtifact = {
  path: string;
  agent_id?: string;
};

/**
 * Prefer ``artifact_refs``; fall back to legacy ``artifacts`` (strings or
 * objects) so older servers / clients keep working.
 */
export function normalizeThreadArtifacts(
  raw: unknown,
  fallbackAgentId?: string | null,
  refs?: unknown,
): ThreadArtifact[] {
  const source = Array.isArray(refs) && refs.length > 0 ? refs : raw;
  if (!Array.isArray(source)) return [];
  const out: ThreadArtifact[] = [];
  const seen = new Set<string>();
  const fallback = (fallbackAgentId || "").trim();
  for (const item of source) {
    let path = "";
    let agentId = fallback;
    if (typeof item === "string") {
      path = item.trim();
    } else if (item && typeof item === "object") {
      const row = item as { path?: unknown; agent_id?: unknown };
      if (typeof row.path === "string") path = row.path.trim();
      if (typeof row.agent_id === "string" && row.agent_id.trim()) {
        agentId = row.agent_id.trim();
      }
    }
    if (!path) continue;
    const key = `${agentId}\0${path}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(agentId ? { path, agent_id: agentId } : { path });
  }
  return out;
}

export interface TurnOutcome {
  id: string;
  status: "running" | "done" | "failed" | "limit_reached" | "aborted";
  phase: string;
  resume_count: number;
  max_attempts?: number;
  retry_after?: number;
  provider_status?: number;
  recursion_limit?: number;
  reason?: string;
  can_resume?: boolean;
}

export interface OctopThread {
  thread_id: string;
  title: string | null;
  channel_type: string;
  session_key: string;
  last_active: number;
  created_at: number;
  is_active?: boolean;
  has_messages?: boolean;
  pinned?: boolean;
  archived?: boolean;
  archived_at?: number | null;
  unread_count?: number;
  model_ref?: string | null;
  reasoning_mode?: "auto" | "enabled" | "disabled" | null;
  reasoning_effort?: string | null;
  conversation_mode?: "ask" | "plan" | "craft" | null;
  session_mode?: string | null;
  pending_plan_path?: string | null;
  hitl_policy?: HitlSessionPolicy | null;
  /** Legacy path list (compat). Prefer ``artifact_refs`` when present. */
  artifacts?: Array<string | ThreadArtifact>;
  /** Structured refs with producer ``agent_id``. */
  artifact_refs?: ThreadArtifact[];
  /** True while a turn is still streaming server-side for this thread. */
  turn_active?: boolean;
  last_turn?: TurnOutcome | null;
  /** True when this thread is paused on a HITL approval or question. */
  awaiting_user?: boolean;
  /** Optional project workspace id bound to this thread. */
  workspace_id?: string | null;
  /** Immutable host directory pinned when this thread was created in project mode. */
  cwd?: string | null;
  /** Shared with other users who can open this expert. */
  contributed?: boolean;
  /** False when the thread was contributed by someone else. */
  owned?: boolean;
}

export interface OctopThreadHistory {
  thread_id: string;
  messages: Array<{
    role: string;
    steer?: boolean;
    content: unknown;
    id?: string;
    /** User message that started this reply, including across page boundaries. */
    turn_user_message_id?: string;
    usage?: unknown;
    timestamp?: number;
    status?: string;
    error_code?: string;
    agent_id?: string;
    team_wrapup?: boolean;
    decision?: unknown;
  }>;
  pinned?: boolean;
  archived?: boolean;
  archived_at?: number | null;
  model_ref?: string | null;
  reasoning_mode?: "auto" | "enabled" | "disabled" | null;
  reasoning_effort?: string | null;
  conversation_mode?: "ask" | "plan" | "craft" | null;
  session_mode?: string | null;
  pending_plan_path?: string | null;
  hitl_policy?: HitlSessionPolicy | null;
  has_more?: boolean;
  limit?: number;
  offset?: number;
  next_cursor?: string | null;
  /** Legacy checkpoint is being projected by the bounded background worker. */
  history_loading?: boolean;
  history_status?: "pending" | "queued" | "running" | "ready" | "failed";
  history_retry_after_ms?: number;
  /** True while a turn is still streaming server-side for this thread. */
  turn_active?: boolean;
  last_turn?: TurnOutcome | null;
  /** Pending tool approval for this thread (survives page reload). */
  hitl_pending?: HitlPendingPayload | null;
  /** Legacy path list (compat). Prefer ``artifact_refs`` when present. */
  artifacts?: Array<string | ThreadArtifact>;
  /** Structured refs with producer ``agent_id``. */
  artifact_refs?: ThreadArtifact[];
}

/** Result of deleting a thread when the client asks about compaction. */
export interface ThreadDeleteResult {
  compacted?: boolean;
  scheduled?: boolean;
}

export interface OctopThreadPatch {
  title?: string;
  pinned?: boolean;
  archived?: boolean;
  contributed?: boolean;
  model_ref?: string | null;
  reasoning_mode?: "auto" | "enabled" | "disabled" | null;
  reasoning_effort?: string | null;
  conversation_mode?: "ask" | "plan" | "craft" | null;
  session_mode?: string | null;
  hitl_policy?: HitlSessionPolicy | null;
}

export type ArchivedThreadScope = "all" | "workspace" | "bot" | "ungrouped";

export interface ArchivedThreadItem extends OctopThread {
  agent_id: string;
  archived: true;
  archived_at: number | null;
  expert_id?: string | null;
}

export interface ArchivedThreadsResponse {
  items: ArchivedThreadItem[];
  total: number;
  limit: number;
  offset: number;
  has_more: boolean;
}

export type ContextUsageSegmentKey =
  | "system_prompt"
  | "tool_definitions"
  | "rules"
  | "skills"
  | "mcp"
  | "subagent_definitions"
  | "conversation";

export interface ContextUsageSegment {
  key: ContextUsageSegmentKey;
  tokens: number;
}

export interface ContextUsageBreakdown {
  max_tokens: number;
  used_tokens: number;
  segments: ContextUsageSegment[];
  /** Tokens the decision filter kept out of the latest model request. */
  decision_saved?: number;
}

export interface HistoryMigrationStatus {
  remaining: number;
  pending: number;
  queued: number;
  running: number;
  failed: number;
  processing: boolean;
  agent_busy: boolean;
  can_start: boolean;
  accepted?: number;
}

export const CHAT_HISTORY_PAGE_SIZE = 25;

export interface ThreadShareLink {
  active: boolean;
  share_id?: string | null;
  created_at?: number | null;
}

export interface PublicShareMessage {
  role: "user" | "assistant" | "tool";
  content: unknown;
  timestamp?: number;
  author_name?: string;
  /** Preset portrait key; public pages never get signed-in ``/api/`` avatars. */
  author_avatar_icon?: string;
  author_avatar_url?: string;
  speaker_name?: string;
  speaker_icon_url?: string;
  speaker_icon_name?: string;
  speaker_color?: string;
  decision?: unknown;
}

export interface PublicShareView {
  title: string;
  agent_name: string;
  timezone: string;
  ready: boolean;
  truncated: boolean;
  messages: PublicShareMessage[];
}

function threadSharePath(agentId: string, threadId: string): string {
  return `/agents/${encodeURIComponent(agentId)}/threads/${encodeURIComponent(threadId)}/share`;
}

/** Read-only transcript. The share token is the credential. */
export function fetchPublicShare(shareId: string): Promise<PublicShareView> {
  return request<PublicShareView>(`/shares/${encodeURIComponent(shareId)}`);
}

export const octopThreadsApi = {
  get: (threadId: string) =>
    request<{
      thread_id: string;
      agent_id: string;
      workspace_id: string | null;
      expert_id: string | null;
      title: string | null;
      pinned: boolean;
      archived: boolean;
      created_at: number;
      last_active: number;
    }>(`/threads/${encodeURIComponent(threadId)}`),

  list: (agentId: string, limit = 50) =>
    request<OctopThread[]>(
      `/agents/${encodeURIComponent(agentId)}/threads?limit=${limit}`,
    ),

  listArchived: (
    params: {
      scope?: ArchivedThreadScope;
      workspace_id?: string;
      agent_id?: string;
      q?: string;
      limit?: number;
      offset?: number;
    } = {},
  ) => {
    const search = new URLSearchParams();
    if (params.scope) search.set("scope", params.scope);
    if (params.workspace_id) search.set("workspace_id", params.workspace_id);
    if (params.agent_id) search.set("agent_id", params.agent_id);
    if (params.q && params.q.trim()) search.set("q", params.q.trim());
    if (params.limit != null) search.set("limit", String(params.limit));
    if (params.offset != null) search.set("offset", String(params.offset));
    const qs = search.toString();
    return request<ArchivedThreadsResponse>(
      `/threads/archived${qs ? `?${qs}` : ""}`,
    );
  },

  create: (
    agentId: string,
    options?: { rebind?: boolean; workspaceId?: string | null },
  ) => {
    const params = new URLSearchParams();
    if (options?.rebind === false) params.set("rebind", "false");
    if (options?.workspaceId) params.set("workspace_id", options.workspaceId);
    const qs = params.toString();
    return request<{
      thread_id: string;
      session_key: string;
      workspace_id?: string | null;
      cwd?: string | null;
    }>(`/agents/${encodeURIComponent(agentId)}/threads${qs ? `?${qs}` : ""}`, {
      method: "POST",
    });
  },

  historyMigrationStatus: (agentId: string) =>
    request<HistoryMigrationStatus>(
      `/agents/${encodeURIComponent(agentId)}/history-migration/status`,
    ),

  startHistoryMigration: (agentId: string) =>
    request<HistoryMigrationStatus>(
      `/agents/${encodeURIComponent(agentId)}/history-migration/start`,
      { method: "POST" },
    ),

  history: (
    agentId: string,
    threadId: string,
    params: {
      limit?: number;
      offset?: number;
      cursor?: string | null;
      onResponseStatus?: (status: number) => void;
    } = {},
  ) => {
    const limit = params.limit ?? CHAT_HISTORY_PAGE_SIZE;
    const offset = params.offset ?? 0;
    return request<OctopThreadHistory>(
      `/agents/${encodeURIComponent(agentId)}/threads/${encodeURIComponent(
        threadId,
      )}/history?limit=${limit}&offset=${offset}${
        params.cursor ? `&cursor=${encodeURIComponent(params.cursor)}` : ""
      }`,
      undefined,
      params.onResponseStatus,
    );
  },

  contextUsage: (
    agentId: string,
    threadId: string,
    params: {
      maxTokens?: number;
      inputTokens?: number;
      mcpServers?: string[];
      skills?: string[];
    } = {},
  ) => {
    const search = new URLSearchParams();
    if (params.maxTokens != null) {
      search.set("max_tokens", String(params.maxTokens));
    }
    if (params.inputTokens != null && params.inputTokens > 0) {
      search.set("input_tokens", String(params.inputTokens));
    }
    if (params.mcpServers != null && params.mcpServers.length > 0) {
      search.set("mcp_servers", params.mcpServers.join(","));
    }
    if (params.skills != null && params.skills.length > 0) {
      search.set("skills", params.skills.join(","));
    }
    const qs = search.toString();
    return request<ContextUsageBreakdown>(
      `/agents/${encodeURIComponent(agentId)}/threads/${encodeURIComponent(
        threadId,
      )}/context-usage${qs ? `?${qs}` : ""}`,
    );
  },

  rename: (agentId: string, threadId: string, title: string) =>
    octopThreadsApi.patch(agentId, threadId, { title }),

  patch: (agentId: string, threadId: string, body: OctopThreadPatch) =>
    request<{
      thread_id: string;
      title: string | null;
      pinned?: boolean;
      archived?: boolean;
      archived_at?: number | null;
      contributed?: boolean;
      owned?: boolean;
      model_ref?: string | null;
      reasoning_mode?: "auto" | "enabled" | "disabled" | null;
      reasoning_effort?: string | null;
      conversation_mode?: "ask" | "plan" | "craft" | null;
      session_mode?: string | null;
      pending_plan_path?: string | null;
      hitl_policy?: HitlSessionPolicy | null;
    }>(
      `/agents/${encodeURIComponent(agentId)}/threads/${encodeURIComponent(threadId)}`,
      {
        method: "PATCH",
        body: JSON.stringify(body),
      },
    ),

  delete: (agentId: string, threadId: string, compact: boolean) =>
    request<ThreadDeleteResult>(
      `/agents/${encodeURIComponent(agentId)}/threads/${encodeURIComponent(
        threadId,
      )}?compact=${compact ? "true" : "false"}`,
      { method: "DELETE" },
    ),

  fork: (
    agentId: string,
    threadId: string,
    body: {
      message_id?: string;
      content?: string;
      assistant_turns_from_end?: number;
    },
  ) =>
    request<{
      thread_id: string;
      session_key: string;
      source_thread_id: string;
      copied_messages: number;
      title: string | null;
      last_active: number;
      created_at: number;
    }>(
      `/agents/${encodeURIComponent(agentId)}/threads/${encodeURIComponent(threadId)}/fork`,
      {
        method: "POST",
        body: JSON.stringify(body),
      },
    ),

  markRead: (agentId: string, threadId: string) =>
    request<void>(
      `/agents/${encodeURIComponent(agentId)}/threads/${encodeURIComponent(threadId)}/read`,
      { method: "POST" },
    ),

  shareStatus: (agentId: string, threadId: string) =>
    request<ThreadShareLink>(threadSharePath(agentId, threadId)),

  createShare: (agentId: string, threadId: string, rotate = false) =>
    request<ThreadShareLink>(threadSharePath(agentId, threadId), {
      method: "POST",
      body: JSON.stringify({ rotate }),
    }),

  revokeShare: (agentId: string, threadId: string) =>
    request<void>(threadSharePath(agentId, threadId), { method: "DELETE" }),

  rebind: (agentId: string, threadId: string) =>
    request<{ session_key: string; thread_id: string }>(
      `/agents/${encodeURIComponent(agentId)}/session`,
      { method: "PATCH", body: JSON.stringify({ thread_id: threadId }) },
    ),
};
