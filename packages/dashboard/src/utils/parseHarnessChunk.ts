/**
 * Typed parser for harness chat stream chunks.
 *
 * The dashboard receives JSON frames over WebSocket (and HITL resume SSE).
 * Each frame is a single JSON object, e.g.
 *
 *   {"type":"token","node":"agent","content":"hi"}
 *
 * ``parseHarnessChunk`` also accepts legacy ``data: …`` SSE lines.
 */

export interface TokenChunk {
  type: "token";
  /** Graph node that produced the chunk (e.g. ``agent``, ``tool``). */
  node: string;
  /** Streamed text fragment. Concatenate with prior tokens of the same node. */
  content: string;
  /** Team-room speaker (`agent` on the wire is an alias). */
  agent_id?: string;
  agent?: string;
  /** Full member turn replay — replace/merge instead of appending fragments. */
  team_snapshot?: boolean;
  /** Snapshot of a member who is still speaking. Keep the bubble streaming. */
  team_live?: boolean;
  /** Host wrap-up after members finish — start a new bubble, do not continue dispatch. */
  team_wrapup?: boolean;
  /** Server turn. Chunks from another turn must not join this bubble. */
  turn_id?: string;
}

export interface ReasoningChunk {
  type: "reasoning";
  content: string;
  /** Team-room speaker when this reasoning was fanned in from another agent. */
  agent_id?: string;
  /** Server turn. A new id starts a new thinking block. */
  turn_id?: string;
}

export interface ToolCallChunk {
  type: "tool_call_chunk";
  turn_id?: string;
  /** Stable tool-call id from the harness stream (preferred correlation key). */
  id?: string;
  /** Tool name; absent on continuation chunks for the same call. */
  name?: string;
  /** Server-localized label (when provided by Octop gateway). */
  display_name?: string;
  /** Streamed JSON-encoded args fragment. */
  args?: string;
  /** Index inside a multi-tool call sequence. */
  index?: number;
  /** Team-room speaker when this tool call was fanned in from another agent. */
  agent_id?: string;
}

export interface ToolResultChunk {
  type: "tool_result";
  node: string;
  /** Tool output messages — opaque to the parser; renderers project to UI. */
  messages: unknown[];
  /** Team-room speaker when this tool result was fanned in from another agent. */
  agent_id?: string;
}

export interface StateUpdateChunk {
  type: "state_update";
  node: string;
  data: unknown;
}

export interface StateSnapshotChunk {
  type: "state_snapshot";
  data: unknown;
}

export interface CustomChunk {
  type: "custom";
  data: unknown;
  agent_id?: string;
  /** Host wrap-up decision — attach to the wrap-up bubble, not the dispatch turn. */
  team_wrapup?: boolean;
}

export interface UsageChunk {
  type: "usage";
  call_id?: string;
  model?: string;
  node?: string;
  usage: Record<string, unknown>;
}

export interface DoneChunk {
  type: "done";
  /** Team-room speaker; omitted on the host turn's own done frame. */
  agent_id?: string;
  /** Seal only the wrap-up bubble — do not finish the dispatch turn. */
  team_wrapup?: boolean;
  /** Member approval was accepted; the answer continues on the room socket. */
  team_member_continuing?: boolean;
  cron_continuing?: boolean;
  steer_continuing?: boolean;
  /** Resume stopped on another approval. Do not flush the local queue. */
  hitl_paused?: boolean;
  conversation_mode?: "ask" | "plan" | "craft";
  pending_plan_path?: string | null;
  /** Server wall time for this turn, milliseconds. */
  duration_ms?: number;
}

export interface ErrorChunk {
  type: "error";
  message: string;
  error_code?: string;
  /** Structured context for some codes, e.g. connectors awaiting authorization. */
  error_details?: Record<string, unknown>;
  agent_id?: string;
}

export interface HitlRequiredChunk {
  type: "hitl_required";
  request: Record<string, unknown>;
  /** Team-room speaker asking for this approval. */
  agent_id?: string;
  agent?: string;
}

export interface SlashActionChunk {
  type: "slash_action";
  action: string;
  agent_id?: string;
  mode?: string;
}

export interface AttachmentChunk {
  type: "attachment";
  url?: string;
  preview_url?: string;
  data?: string;
  mime_type?: string;
  kind?: string;
  filename?: string;
  agent_id?: string;
}

export interface CompactedChunk {
  type: "compacted";
  summarized_count: number;
  preserved_count?: number;
  removed_tokens?: number;
  summary?: string;
  file_path?: string;
  agent_id?: string;
}

export type HarnessChunk =
  | TokenChunk
  | ReasoningChunk
  | ToolCallChunk
  | ToolResultChunk
  | StateUpdateChunk
  | StateSnapshotChunk
  | CustomChunk
  | UsageChunk
  | DoneChunk
  | ErrorChunk
  | HitlRequiredChunk
  | SlashActionChunk
  | AttachmentChunk
  | CompactedChunk;

/**
 * Parse one ``data: …`` SSE frame line into a typed chunk.
 *
 * Returns ``null`` when:
 *  - the line is not a ``data:`` payload (event/comment/keep-alive frames),
 *  - the payload is empty or whitespace only,
 *  - the JSON is malformed.
 *
 * Unknown ``type`` values pass through as ``{type: "custom", data: <raw>}`` so
 * the renderer can show a debug pill rather than dropping data silently.
 */
export function parseHarnessChunk(line: string): HarnessChunk | null {
  // Tolerate both "data:foo" and "data: foo" (the standard form has a
  // single space, but our backend doesn't insert one — match either).
  const prefix = line.startsWith("data:")
    ? line.startsWith("data: ")
      ? "data: "
      : "data:"
    : null;
  if (prefix === null) return null;
  const payload = line.slice(prefix.length).trim();
  if (!payload) return null;

  let raw: unknown;
  try {
    raw = JSON.parse(payload);
  } catch {
    return null;
  }
  if (raw === null || typeof raw !== "object") return null;

  const obj = raw as Record<string, unknown>;
  const t = obj.type;
  if (typeof t !== "string") return null;
  const agentId = optionalAgentId(obj);

  switch (t) {
    case "token":
      return {
        type: "token",
        node: typeof obj.node === "string" ? obj.node : "agent",
        content: typeof obj.content === "string" ? obj.content : "",
        agent_id: agentId,
        team_snapshot: obj.team_snapshot === true,
        team_live: obj.team_live === true,
        team_wrapup: obj.team_wrapup === true,
        turn_id: optionalTurnId(obj),
      };
    case "reasoning":
      return {
        type: "reasoning",
        content: typeof obj.content === "string" ? obj.content : "",
        agent_id: agentId,
        turn_id: optionalTurnId(obj),
      };
    case "usage":
      return {
        type: "usage",
        call_id: typeof obj.call_id === "string" ? obj.call_id : undefined,
        model: typeof obj.model === "string" ? obj.model : undefined,
        node: typeof obj.node === "string" ? obj.node : undefined,
        usage:
          obj.usage &&
          typeof obj.usage === "object" &&
          !Array.isArray(obj.usage)
            ? (obj.usage as Record<string, unknown>)
            : {},
      };
    case "tool_call_chunk":
      return {
        type: "tool_call_chunk",
        turn_id: optionalTurnId(obj),
        id:
          typeof obj.id === "string" && obj.id.trim()
            ? obj.id.trim()
            : undefined,
        name: typeof obj.name === "string" ? obj.name : undefined,
        display_name:
          typeof obj.display_name === "string" && obj.display_name.trim()
            ? obj.display_name.trim()
            : undefined,
        args: typeof obj.args === "string" ? obj.args : undefined,
        index: typeof obj.index === "number" ? obj.index : undefined,
        agent_id: agentId,
      };
    case "tool_result":
      return {
        type: "tool_result",
        node: typeof obj.node === "string" ? obj.node : "tool",
        messages: Array.isArray(obj.messages) ? obj.messages : [],
        agent_id: agentId,
      };
    case "state_update":
      return {
        type: "state_update",
        node: typeof obj.node === "string" ? obj.node : "",
        data: obj.data,
      };
    case "state_snapshot":
      return { type: "state_snapshot", data: obj.data };
    case "done":
      return {
        type: "done",
        agent_id: agentId,
        team_wrapup: obj.team_wrapup === true,
        ...(obj.team_member_continuing === true
          ? { team_member_continuing: true as const }
          : {}),
        ...(obj.steer_continuing === true
          ? { steer_continuing: true as const }
          : {}),
        ...(obj.cron_continuing === true
          ? { cron_continuing: true as const }
          : {}),
        ...(obj.hitl_paused === true ? { hitl_paused: true as const } : {}),
        conversation_mode:
          obj.conversation_mode === "ask" ||
          obj.conversation_mode === "plan" ||
          obj.conversation_mode === "craft"
            ? obj.conversation_mode
            : undefined,
        pending_plan_path:
          typeof obj.pending_plan_path === "string"
            ? obj.pending_plan_path
            : obj.pending_plan_path === null
              ? null
              : undefined,
        duration_ms:
          typeof obj.duration_ms === "number" &&
          Number.isFinite(obj.duration_ms) &&
          obj.duration_ms >= 0
            ? obj.duration_ms
            : undefined,
      };
    case "error":
      return {
        type: "error",
        message:
          typeof obj.message === "string" ? obj.message : "unknown error",
        error_code:
          typeof obj.error_code === "string" ? obj.error_code : undefined,
        agent_id: agentId,
      };
    case "hitl_required":
      return {
        type: "hitl_required",
        request:
          obj.request &&
          typeof obj.request === "object" &&
          !Array.isArray(obj.request)
            ? (obj.request as Record<string, unknown>)
            : {},
      };
    case "slash_action":
      return {
        type: "slash_action",
        action: typeof obj.action === "string" ? obj.action : "",
        agent_id: agentId,
        mode: typeof obj.mode === "string" ? obj.mode : undefined,
      };
    case "custom":
      return {
        type: "custom",
        data: "data" in obj ? obj.data : raw,
        agent_id: agentId,
        team_wrapup: obj.team_wrapup === true,
      };
    case "attachment":
      return {
        type: "attachment",
        url: typeof obj.url === "string" ? obj.url : undefined,
        preview_url:
          typeof obj.preview_url === "string" ? obj.preview_url : undefined,
        data: typeof obj.data === "string" ? obj.data : undefined,
        mime_type:
          typeof obj.mime_type === "string" ? obj.mime_type : undefined,
        kind: typeof obj.kind === "string" ? obj.kind : undefined,
        filename: typeof obj.filename === "string" ? obj.filename : undefined,
        agent_id: agentId,
      };
    case "compacted":
      return {
        type: "compacted",
        summarized_count:
          typeof obj.summarized_count === "number" ? obj.summarized_count : 0,
        preserved_count:
          typeof obj.preserved_count === "number"
            ? obj.preserved_count
            : undefined,
        removed_tokens:
          typeof obj.removed_tokens === "number"
            ? obj.removed_tokens
            : undefined,
        summary: typeof obj.summary === "string" ? obj.summary : undefined,
        file_path:
          typeof obj.file_path === "string" ? obj.file_path : undefined,
        agent_id: agentId,
      };
    default:
      // Forward-compatible: keep the unrecognized payload around so
      // a debug toggle can render it instead of dropping it.
      return { type: "custom", data: raw };
  }
}

/** Speaker id on a live stream frame. Accepts ``agent_id``, ``agent``,
 *  and history's ``speaker_agent_id``. Ignores the LangGraph node name
 *  ``agent`` so ``{"node":"agent"}`` is never treated as a speaker. */
export function streamSpeakerId(
  chunk: object | null | undefined,
): string | undefined {
  if (!chunk || typeof chunk !== "object") return undefined;
  return optionalAgentId(chunk as Record<string, unknown>);
}

function optionalTurnId(obj: Record<string, unknown>): string | undefined {
  const raw = obj.turn_id;
  if (typeof raw !== "string") return undefined;
  const value = raw.trim();
  return value || undefined;
}

function optionalAgentId(obj: Record<string, unknown>): string | undefined {
  for (const key of ["agent_id", "agent", "speaker_agent_id"] as const) {
    const raw = obj[key];
    if (typeof raw !== "string") continue;
    const value = raw.trim();
    if (!value) continue;
    if (key === "agent" && value === "agent") continue;
    return value;
  }
  return undefined;
}
