import { octopThreadsApi } from "@/api/modules/octopThreads";

// ── Tool / stream event hooks (for cross-module bridging) ──
export type ToolEventKind = "toolStart" | "toolDone";

export interface ToolEvent {
  kind: ToolEventKind;
  sessionId: string;
  toolName: string;
  toolId: string;
}

export type StreamEventKind = "streamStart" | "streamEnd" | "streamResume";

export interface StreamEvent {
  reattached?: boolean;
  kind: StreamEventKind;
  sessionId: string;
  cancelled?: boolean;
}

export type SlashActionEvent = {
  action: string;
  agent_id?: string;
  sessionId?: string;
  mode?: string;
};

type ToolEventListener = (event: ToolEvent) => void;

type StreamEventListener = (event: StreamEvent) => void;

type SlashActionListener = (event: SlashActionEvent) => void;

const toolEventListeners = new Set<ToolEventListener>();

const streamEventListeners = new Set<StreamEventListener>();

const slashActionListeners = new Set<SlashActionListener>();

/** Register a listener for tool call start/done events. Returns unsubscribe fn. */
export function onToolEvent(listener: ToolEventListener): () => void {
  toolEventListeners.add(listener);
  return () => {
    toolEventListeners.delete(listener);
  };
}

/** Register a listener for stream start/end events. Returns unsubscribe fn. */
export function onStreamEvent(listener: StreamEventListener): () => void {
  streamEventListeners.add(listener);
  return () => {
    streamEventListeners.delete(listener);
  };
}

/** Register a listener for slash_action events (e.g. switch_agent). */
export function onSlashAction(listener: SlashActionListener): () => void {
  slashActionListeners.add(listener);
  return () => {
    slashActionListeners.delete(listener);
  };
}

export function emitToolEvent(event: ToolEvent) {
  for (const fn of toolEventListeners) {
    try {
      fn(event);
    } catch {
      /* ignore */
    }
  }
}

export function emitStreamEvent(event: StreamEvent) {
  for (const fn of streamEventListeners) {
    try {
      fn(event);
    } catch {
      /* ignore */
    }
  }
}

export function emitSlashAction(event: SlashActionEvent) {
  for (const fn of slashActionListeners) {
    try {
      fn(event);
    } catch {
      /* ignore */
    }
  }
}

import type { TurnOutcome } from "../../../api/modules/octopThreads";

// Session lifecycle events (e.g. deletion) for cross-module bridging.
export type SessionEventKind =
  | "sessionDeleted"
  | "sessionsChanged"
  | "sessionRenamed"
  | "turnSettled";

export interface SessionEvent {
  lastTurn?: TurnOutcome;
  kind: SessionEventKind;
  sessionId: string;
  /** Owning agent, when the event comes from a server push. */
  agentId?: string;
  /** New thread title from a ``thread_title`` frame. */
  title?: string;
  /** Local clipped question shown until the server title arrives. */
  provisional?: boolean;
}

type SessionEventListener = (event: SessionEvent) => void;

const sessionEventListeners = new Set<SessionEventListener>();

/** Register a listener for session lifecycle events. Returns unsubscribe fn. */
export function onSessionEvent(listener: SessionEventListener): () => void {
  sessionEventListeners.add(listener);
  return () => {
    sessionEventListeners.delete(listener);
  };
}

export function emitSessionEvent(event: SessionEvent) {
  for (const fn of sessionEventListeners) {
    try {
      fn(event);
    } catch {
      /* ignore */
    }
  }
}

export function applyThreadTitleFrame(data: Record<string, unknown>): boolean {
  if (data.type !== "thread_title") return false;
  const title = typeof data.title === "string" ? data.title.trim() : "";
  const threadId =
    typeof data.thread_id === "string" ? data.thread_id.trim() : "";
  const agentId = typeof data.agent_id === "string" ? data.agent_id.trim() : "";
  if (title && threadId) {
    emitSessionEvent({
      kind: "sessionRenamed",
      sessionId: threadId,
      title,
      ...(agentId ? { agentId } : {}),
    });
  }
  return true;
}

const TITLE_SETTLE_DELAYS_MS = [1000, 2000, 4000, 8000];

/** Read the stored title after the socket that carried the turn has closed. */
export function settleGeneratedTitle(agentId: string, threadId: string): void {
  if (!agentId || !threadId || threadId.startsWith("__")) return;
  void (async () => {
    for (const delay of TITLE_SETTLE_DELAYS_MS) {
      await new Promise((resolve) => setTimeout(resolve, delay));
      try {
        const rows = await octopThreadsApi.list(agentId, 50);
        const title = rows
          .find((row) => row.thread_id === threadId)
          ?.title?.trim();
        if (!title) continue;
        emitSessionEvent({
          kind: "sessionRenamed",
          sessionId: threadId,
          agentId,
          title,
        });
        return;
      } catch {
        // The next attempt still covers a title that lands after this miss.
      }
    }
  })();
}
