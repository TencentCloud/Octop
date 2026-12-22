import type { AroundMessageItem } from "../../../api/modules/threadSearch";
import { convertHistoryMessages, type ChatMessage } from "../hooks/useChat";

export interface AnchoredChatMessage extends ChatMessage {
  anchorKey: string;
  historySeq: number;
}

function asHistoryRow(item: AroundMessageItem) {
  const payload = item.message ?? {};
  return {
    role: item.role || String(payload.role ?? "assistant"),
    content: payload.content ?? payload,
    id:
      item.message_id ||
      (typeof payload.id === "string" ? payload.id : undefined) ||
      item.anchor_key,
    usage: payload.usage,
    duration_ms:
      typeof payload.duration_ms === "number" ? payload.duration_ms : undefined,
    timestamp:
      typeof payload.timestamp === "number"
        ? payload.timestamp
        : item.created_at,
    composer_context: payload.composer_context,
    inbound_attachments: payload.inbound_attachments,
    status: typeof payload.status === "string" ? payload.status : undefined,
    error_code:
      typeof payload.error_code === "string" ? payload.error_code : undefined,
    agent_id:
      typeof payload.agent_id === "string" ? payload.agent_id : undefined,
    team_wrapup: payload.team_wrapup === true,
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
  const converted = convertHistoryMessages(items.map(asHistoryRow), agentId);
  const byId = new Map(converted.map((message) => [message.id, message]));
  const out: AnchoredChatMessage[] = [];
  for (const item of items) {
    const id = item.message_id || item.anchor_key;
    const base = byId.get(id) ?? converted.find((row) => row.id === id);
    if (!base) {
      out.push({
        id: item.anchor_key,
        role:
          item.role === "user" ||
          item.role === "assistant" ||
          item.role === "tool"
            ? item.role
            : "assistant",
        content:
          typeof item.message?.content === "string" ? item.message.content : "",
        timestamp: item.created_at,
        anchorKey: item.anchor_key,
        historySeq: item.seq,
      });
      continue;
    }
    out.push({
      ...base,
      id: item.anchor_key,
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
  const seen = new Set(current.map((message) => message.anchorKey));
  const extra = incoming.filter((message) => !seen.has(message.anchorKey));
  return direction === "older"
    ? [...extra, ...current]
    : [...current, ...extra];
}
