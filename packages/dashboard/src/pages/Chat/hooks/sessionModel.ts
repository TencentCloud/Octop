import {
  normalizeThreadArtifacts,
  type ThreadArtifact,
  type TurnOutcome,
} from "@/api/modules/octopThreads";
import type { HitlSessionPolicy } from "@/api/types/hitl";
import { formatThreadTitle } from "../utils/threadTitle";
import { parseHitlSessionPolicy } from "@/utils/hitlSessionPolicy";

export interface Session {
  id: string;
  name: string;
  threadId: string;
  updatedAt: string | null;
  channelType: string;
  isActive?: boolean;
  hasActivity?: boolean;
  pinned?: boolean;
  modelRef?: string | null;
  reasoningMode?: "auto" | "enabled" | "disabled" | null;
  reasoningEffort?: string | null;
  conversationMode?: "ask" | "plan" | "craft" | null;
  sessionMode?: string | null;
  pendingPlanPath?: string | null;
  hitlPolicy?: HitlSessionPolicy | null;
  artifacts?: ThreadArtifact[];
  lastTurn?: TurnOutcome | null;
  turnActive?: boolean;
  awaitingUser?: boolean;
  unreadCount?: number;
  contributed?: boolean;
  /** False when another user contributed this conversation. */
  owned?: boolean;
  workspaceId?: string | null;
  cwd?: string | null;
  expertId?: string | null;
}

/** Result of probing whether a thread exists for the current agent. */
export type ThreadProbeResult = "found" | "missing" | "unknown";

export function toSession(row: {
  thread_id: string;
  title: string | null;
  last_active: number;
  created_at?: number;
  channel_type?: string;
  is_active?: boolean;
  has_messages?: boolean;
  pinned?: boolean;
  model_ref?: string | null;
  reasoning_mode?: "auto" | "enabled" | "disabled" | null;
  reasoning_effort?: string | null;
  conversation_mode?: "ask" | "plan" | "craft" | null;
  session_mode?: string | null;
  pending_plan_path?: string | null;
  hitl_policy?: HitlSessionPolicy | null;
  artifacts?: Array<string | ThreadArtifact> | null;
  artifact_refs?: ThreadArtifact[] | null;
  agent_id?: string | null;
  last_turn?: TurnOutcome | null;
  turn_active?: boolean;
  awaiting_user?: boolean;
  unread_count?: number;
  contributed?: boolean;
  owned?: boolean;
  workspace_id?: string | null;
  cwd?: string | null;
  expert_id?: string | null;
}): Session {
  const hasActivity =
    Boolean(row.has_messages) || Boolean(row.title) || row.last_active > 0;
  // Match backend list order: empty threads (last_active=0) sort by created_at.
  const sortTs =
    row.last_active > 0
      ? row.last_active
      : typeof row.created_at === "number" && row.created_at > 0
        ? row.created_at
        : 0;
  return {
    id: row.thread_id,
    name: formatThreadTitle(row.title) || "New Chat",
    threadId: row.thread_id,
    updatedAt: sortTs > 0 ? new Date(sortTs * 1000).toISOString() : null,
    channelType: row.channel_type ?? "dashboard",
    isActive: row.is_active ?? false,
    hasActivity,
    pinned: Boolean(row.pinned),
    modelRef: row.model_ref ?? null,
    reasoningMode: row.reasoning_mode ?? null,
    reasoningEffort: row.reasoning_effort ?? null,
    conversationMode: row.conversation_mode ?? null,
    sessionMode: row.session_mode ?? null,
    pendingPlanPath: row.pending_plan_path ?? null,
    hitlPolicy: row.hitl_policy
      ? parseHitlSessionPolicy(row.hitl_policy)
      : null,
    artifacts: normalizeThreadArtifacts(
      row.artifacts,
      row.agent_id,
      row.artifact_refs,
    ),
    lastTurn: row.last_turn,
    turnActive: Boolean(row.turn_active),
    awaitingUser: Boolean(row.awaiting_user),
    unreadCount: row.unread_count ?? 0,
    contributed: Boolean(row.contributed),
    owned: row.owned !== false,
    workspaceId: row.workspace_id ?? null,
    cwd: row.cwd ?? null,
    expertId: row.expert_id ?? null,
  };
}

/** Mirror server order: pinned first, then recency (empty chats use created_at). */
export function sortSessions(sessions: Session[]): Session[] {
  return [...sessions].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    const ta = a.updatedAt ? Date.parse(a.updatedAt) : 0;
    const tb = b.updatedAt ? Date.parse(b.updatedAt) : 0;
    if (tb !== ta) return tb - ta;
    return b.id.localeCompare(a.id);
  });
}

/** Pick the thread bound to the dashboard session_key, else best history candidate. */
export function pickPreferredSession(sessions: Session[]): Session | null {
  if (sessions.length === 0) return null;
  return (
    sessions.find((s) => s.isActive) ??
    sessions.find((s) => s.hasActivity && s.name !== "New Chat") ??
    sessions.find((s) => s.hasActivity) ??
    sessions.find((s) => s.name !== "New Chat") ??
    sessions[0]
  );
}
