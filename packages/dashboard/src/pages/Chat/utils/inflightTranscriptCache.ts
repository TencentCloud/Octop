import { currentUserStore } from "@/stores/currentUserStore";
import type { ChatMessage } from "../hooks/sseHelpers";
import { inFlightTail } from "./mergeHistoryTail";

const STORAGE_PREFIX = "octop:inflight-transcript:";
const MAX_TEXT = 80_000;
const MAX_CACHE_CHARS = 1_500_000;
const WRITE_DELAY_MS = 200;

const writeTimers = new Map<string, ReturnType<typeof setTimeout>>();
const latestByThread = new Map<string, ChatMessage[]>();

function storageKey(threadId: string): string {
  // Bind queued writes to the account that scheduled them, even when the
  // tab switches accounts before the timer fires.
  const account = currentUserStore.getState().user?.id ?? "anonymous";
  return `${STORAGE_PREFIX}${account}:${threadId}`;
}

function clipText(value: string | undefined): string {
  if (!value) return "";
  if (value.length <= MAX_TEXT) return value;
  return value.slice(0, MAX_TEXT);
}

function slimMessage(message: ChatMessage): ChatMessage {
  return {
    id: message.id,
    role: message.role,
    content:
      message.role === "user" ? message.content : clipText(message.content),
    attachments: message.attachments,
    composerContext: message.composerContext,
    contentBlocks: message.contentBlocks?.map((block) => ({
      type: block.type,
      content: clipText(block.content),
    })),
    status: message.status,
    timestamp: message.timestamp || 0,
    durationMs:
      typeof message.durationMs === "number" && message.durationMs >= 0
        ? Math.round(message.durationMs)
        : undefined,
    speakerAgentId: message.speakerAgentId,
    turnId: message.turnId,
    // Preserve the turn boundary without restoring a stale withdrawal action.
    steer: message.steer || message.steerPending || undefined,
    author: message.author,
    teamWrapup: message.teamWrapup,
    errorInfo: message.errorInfo,
    toolData: message.toolData
      ? {
          name: message.toolData.name,
          displayName: message.toolData.displayName,
          callId: message.toolData.callId,
          arguments: clipText(message.toolData.arguments),
          output: clipText(message.toolData.output),
        }
      : undefined,
  };
}

function parseCachedAuthor(raw: unknown): ChatMessage["author"] {
  if (!raw || typeof raw !== "object") return undefined;
  const row = raw as Partial<NonNullable<ChatMessage["author"]>>;
  if (typeof row.userId !== "number" || row.userId <= 0) return undefined;
  return {
    userId: row.userId,
    displayName: typeof row.displayName === "string" ? row.displayName : "",
    username: typeof row.username === "string" ? row.username : "",
    avatarUrl: typeof row.avatarUrl === "string" ? row.avatarUrl : null,
    avatarIcon: typeof row.avatarIcon === "string" ? row.avatarIcon : null,
  };
}

function isRole(value: unknown): value is ChatMessage["role"] {
  return (
    value === "user" ||
    value === "assistant" ||
    value === "system" ||
    value === "tool"
  );
}

function parseTail(raw: string): ChatMessage[] | null {
  try {
    const parsed = JSON.parse(raw) as { v?: unknown; tail?: unknown };
    if (parsed.v !== 1 || !Array.isArray(parsed.tail)) return null;
    const tail: ChatMessage[] = [];
    for (const item of parsed.tail) {
      if (!item || typeof item !== "object") return null;
      const row = item as Partial<ChatMessage>;
      if (typeof row.id !== "string" || !isRole(row.role)) return null;
      tail.push({
        id: row.id,
        role: row.role,
        content: typeof row.content === "string" ? row.content : "",
        attachments: Array.isArray(row.attachments)
          ? row.attachments
          : undefined,
        composerContext: row.composerContext,
        contentBlocks: Array.isArray(row.contentBlocks)
          ? row.contentBlocks.flatMap((block) => {
              if (!block || typeof block !== "object") return [];
              const typed = block as { type?: unknown; content?: unknown };
              if (typed.type !== "text" && typed.type !== "thinking") return [];
              return [
                {
                  type: typed.type,
                  content:
                    typeof typed.content === "string" ? typed.content : "",
                },
              ];
            })
          : undefined,
        status:
          row.status === "streaming" ||
          row.status === "done" ||
          row.status === "error"
            ? row.status
            : undefined,
        timestamp: typeof row.timestamp === "number" ? row.timestamp : 0,
        durationMs:
          typeof row.durationMs === "number" && row.durationMs >= 0
            ? Math.round(row.durationMs)
            : undefined,
        speakerAgentId:
          typeof row.speakerAgentId === "string"
            ? row.speakerAgentId
            : undefined,
        turnId:
          typeof row.turnId === "string" && row.turnId.trim()
            ? row.turnId
            : undefined,
        steer: row.steer === true ? true : undefined,
        author: parseCachedAuthor(row.author),
        teamWrapup: row.teamWrapup === true ? true : undefined,
        toolData:
          row.toolData && typeof row.toolData === "object"
            ? row.toolData
            : undefined,
        errorInfo:
          row.errorInfo && typeof row.errorInfo === "object"
            ? row.errorInfo
            : undefined,
      });
    }
    return tail;
  } catch {
    return null;
  }
}

function encodeTail(messages: ChatMessage[]): string | null | undefined {
  const tail = inFlightTail(messages).map(slimMessage);
  if (tail.length === 0) return null;
  let raw = JSON.stringify({ v: 1, tail });
  if (raw.length <= MAX_CACHE_CHARS) return raw;
  const lighter = tail.map((message) =>
    message.toolData
      ? {
          ...message,
          toolData: {
            ...message.toolData,
            arguments: undefined,
            output: undefined,
          },
        }
      : message,
  );
  raw = JSON.stringify({ v: 1, tail: lighter });
  if (raw.length <= MAX_CACHE_CHARS) return raw;
  return undefined;
}

function writeNow(key: string, messages: ChatMessage[]): boolean {
  try {
    const raw = encodeTail(messages);
    if (raw === undefined) return false;
    if (raw === null) {
      sessionStorage.removeItem(key);
      return true;
    }
    sessionStorage.setItem(key, raw);
    return true;
  } catch {
    // Keep the last successful write if storage is unavailable or full.
    return false;
  }
}

/** Read the in-flight turn cached for this thread, if any. */
export function readInflightTail(threadId: string): ChatMessage[] | null {
  if (!threadId || threadId.startsWith("__")) return null;
  const key = storageKey(threadId);
  const queued = latestByThread.get(key);
  // Cache provenance is separate from a send created in the running store.
  if (queued) return inFlightTail(queued).map(slimMessage);
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return null;
    return parseTail(raw);
  } catch {
    return null;
  }
}

/**
 * Persist the current turn at most once per window.
 * A trailing debounce never fires while tokens arrive continuously.
 */
export function scheduleInflightTail(
  threadId: string,
  messages: ChatMessage[],
): void {
  if (!threadId || threadId.startsWith("__")) return;
  const key = storageKey(threadId);
  latestByThread.set(key, messages);
  if (writeTimers.has(key)) return;
  writeTimers.set(
    key,
    setTimeout(() => {
      writeTimers.delete(key);
      const tail = latestByThread.get(key);
      latestByThread.delete(key);
      if (tail) writeNow(key, tail);
    }, WRITE_DELAY_MS),
  );
}

function takePending(key: string): ChatMessage[] | undefined {
  const pending = writeTimers.get(key);
  if (pending !== undefined) {
    clearTimeout(pending);
    writeTimers.delete(key);
  }
  const latest = latestByThread.get(key);
  latestByThread.delete(key);
  return latest;
}

/** Write immediately (stream end, or tests). */
export function flushInflightTail(
  threadId: string,
  messages: ChatMessage[],
): void {
  if (!threadId || threadId.startsWith("__")) return;
  const key = storageKey(threadId);
  takePending(key);
  writeNow(key, messages);
}

export function clearInflightTail(threadId: string): void {
  const key = storageKey(threadId);
  takePending(key);
  try {
    sessionStorage.removeItem(key);
  } catch {
    // ignore
  }
}

export function moveInflightTail(fromId: string, toId: string): void {
  if (!fromId || !toId || fromId === toId) return;
  const fromKey = storageKey(fromId);
  const toKey = storageKey(toId);
  const latest = takePending(fromKey);
  if (latest && !toId.startsWith("__")) {
    if (!writeNow(toKey, latest)) return;
    try {
      sessionStorage.removeItem(fromKey);
    } catch {
      // ignore
    }
    return;
  }
  try {
    const raw = sessionStorage.getItem(fromKey);
    if (raw && !toId.startsWith("__")) {
      sessionStorage.setItem(toKey, raw);
    }
    sessionStorage.removeItem(fromKey);
  } catch {
    // ignore
  }
}
