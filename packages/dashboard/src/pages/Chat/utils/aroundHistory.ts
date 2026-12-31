import type { AroundMessageItem } from "../../../api/modules/threadSearch";
import { convertHistoryMessages, type ChatMessage } from "../hooks/useChat";

export interface AnchoredChatMessage extends ChatMessage {
  anchorKey: string;
  historySeq: number;
}

export function normalizeAroundRole(role: string | undefined): string {
  const value = (role || "").trim().toLowerCase();
  if (value === "human" || value === "user") return "user";
  if (value === "ai" || value === "assistant") return "assistant";
  if (value === "tool" || value === "system") return value;
  return value || "assistant";
}

function asHistoryRow(item: AroundMessageItem) {
  const payload = item.message ?? {};
  const rawRole =
    item.role ||
    (typeof payload.role === "string" ? payload.role : "") ||
    (typeof payload.type === "string" ? payload.type : "");
  return {
    role: normalizeAroundRole(rawRole),
    content: payload.content ?? payload,
    // Always stamp anchor_key as the wire row id so split parallel tool calls
    // (`${anchor_key}:tool:1`, …) map cleanly back to their source anchor while
    // folded `role: "tool"` result rows stay absorbed into their parent call.
    id: item.anchor_key,
    usage: payload.usage,
    duration_ms:
      typeof payload.duration_ms === "number" ? payload.duration_ms : undefined,
    timestamp:
      typeof payload.timestamp === "number"
        ? payload.timestamp
        : item.created_at,
    steer: payload.steer === true ? true : undefined,
    composer_context: payload.composer_context,
    inbound_attachments: payload.inbound_attachments,
    status: typeof payload.status === "string" ? payload.status : undefined,
    error_code:
      typeof payload.error_code === "string" ? payload.error_code : undefined,
    agent_id:
      typeof payload.agent_id === "string" ? payload.agent_id : undefined,
    team_wrapup: payload.team_wrapup === true,
    swarm: payload.swarm,
    edited_files: Array.isArray(payload.edited_files)
      ? payload.edited_files.filter(
          (path): path is string => typeof path === "string",
        )
      : undefined,
    decision: payload.decision,
    author:
      payload.author && typeof payload.author === "object"
        ? (payload.author as {
            user_id?: number;
            display_name?: string | null;
            username?: string | null;
            avatar_url?: string | null;
            avatar_icon?: string | null;
          })
        : undefined,
  };
}

/** Convert around-window rows and stamp stable ``anchor_key`` identities. */
export function convertAroundMessages(
  items: AroundMessageItem[],
  agentId?: string,
): AnchoredChatMessage[] {
  const itemByAnchor = new Map(items.map((item) => [item.anchor_key, item]));
  const converted = convertHistoryMessages(items.map(asHistoryRow), agentId);
  const out: AnchoredChatMessage[] = [];
  for (const row of converted) {
    const baseAnchor = row.id.replace(/:tool:\d+$/, "");
    const item = itemByAnchor.get(row.id) ?? itemByAnchor.get(baseAnchor);
    if (!item) continue;
    out.push({
      ...row,
      anchorKey: item.anchor_key,
      historySeq: item.seq,
    });
  }
  return out;
}

export function mergeAroundPages(
  current: AnchoredChatMessage[],
  incoming: AnchoredChatMessage[],
  direction: "older" | "newer",
): AnchoredChatMessage[] {
  const seenIds = new Set(current.map((message) => message.id));
  const extra = incoming.filter((message) => !seenIds.has(message.id));
  return direction === "older"
    ? [...extra, ...current]
    : [...current, ...extra];
}
