import type { ChatMessage } from "./sseHelpers";

type Listener = (sessionId: string, userId: number) => void;
const listeners = new Set<Listener>();

export function onCompletedLocalTurn(listener: Listener) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

// One observer per outbound socket. Thread subscriptions also receive other
// users' frames, and even cancelled sends emit streamEnd.
export function trackLocalTurn(threadId: string, messageId: string) {
  let turnId: string | undefined;
  let owner: number | undefined;
  let ended = false;

  return {
    observe(frame: Record<string, unknown>) {
      if (ended) return;
      switch (frame.type) {
        case "turn.started":
          if (
            turnId ||
            frame.thread_id !== threadId ||
            typeof frame.turn_id !== "string"
          ) {
            ended = true;
          } else {
            turnId = frame.turn_id;
          }
          break;
        case "user": {
          // The echoed question follows turn.started and has no turn_id.
          if (owner) break;
          const id = (frame.author as { user_id?: unknown } | undefined)
            ?.user_id;
          if (
            !turnId ||
            frame.thread_id !== threadId ||
            frame.message_id !== messageId ||
            typeof id !== "number" ||
            id <= 0
          )
            ended = true;
          else owner = id;
          break;
        }
        case "turn.busy":
        case "error":
        case "hitl_required":
          ended = true;
          break;
      }
    },
    finish(
      frame: Record<string, unknown>,
      sessionId: string,
      messages: ChatMessage[],
    ) {
      if (ended || frame.type !== "turn.ended") return;
      ended = true;
      if (
        !turnId ||
        !owner ||
        frame.turn_id !== turnId ||
        frame.thread_id !== threadId ||
        frame.failed ||
        frame.hitl_paused
      )
        return;
      for (let i = messages.length - 1; i >= 0; i--) {
        const m = messages[i];
        if (m.turnId !== turnId || m.role !== "assistant" || m.toolData)
          continue;
        if (m.status === "error" || m.errorInfo) return;
        if (m.status !== "done" || !m.content.trim()) continue;
        for (const listener of listeners) {
          try {
            listener(sessionId, owner);
          } catch {
            /* Never block chat cleanup. */
          }
        }
        return;
      }
    },
  };
}
