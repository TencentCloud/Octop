import { afterEach, describe, expect, it, vi } from "vitest";
import {
  appendUserMessage,
  clearMessages,
  getSnapshot,
  removeSession,
  sendTurn,
  type ChatMessage,
} from "./chatStore";

const SESSION = "test-clear-messages";

/** A socket that never opens: keeps these store tests off the network. */
class OfflineSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  readyState = OfflineSocket.CONNECTING;
  constructor() {
    queueMicrotask(() => {
      this.readyState = OfflineSocket.CLOSED;
      this.onclose?.();
    });
  }
  send(_data: string) {}
  close() {
    this.readyState = OfflineSocket.CLOSED;
    this.onclose?.();
  }
}

function makeMessage(id: string): ChatMessage {
  return { id, role: "user", content: `message ${id}`, timestamp: Date.now() };
}

describe("clearMessages", () => {
  afterEach(() => {
    removeSession(SESSION);
    vi.unstubAllGlobals();
  });

  it("empties an idle session", () => {
    appendUserMessage(SESSION, makeMessage("m1"));

    clearMessages(SESSION);

    expect(getSnapshot(SESSION).messages).toHaveLength(0);
  });

  it("keeps a session that still has a turn in flight", async () => {
    appendUserMessage(SESSION, makeMessage("m1"));
    vi.stubGlobal("WebSocket", OfflineSocket);
    const turn = sendTurn(SESSION, "hi", "agent-1", "", undefined);
    expect(getSnapshot(SESSION).isStreaming).toBe(true);

    clearMessages(SESSION);

    expect(getSnapshot(SESSION).isStreaming).toBe(true);
    expect(getSnapshot(SESSION).messages).toHaveLength(1);

    await turn;
  });
});
