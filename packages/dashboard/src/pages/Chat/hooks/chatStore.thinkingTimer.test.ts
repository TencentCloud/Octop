import { afterEach, describe, expect, it, vi } from "vitest";
import { getSnapshot, removeSession, sendTurn } from "./chatStore";

const SESSION = "test-thinking-started-at";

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

describe("thinkingStartedAt", () => {
  afterEach(() => {
    removeSession(SESSION);
    vi.unstubAllGlobals();
  });

  it("is set when sendTurn starts and cleared when the turn ends", async () => {
    expect(getSnapshot(SESSION).thinkingStartedAt).toBeNull();

    vi.stubGlobal("WebSocket", OfflineSocket);

    const before = Date.now();
    const turn = sendTurn(SESSION, "hi", "agent-1", "", undefined);
    const snap = getSnapshot(SESSION);
    expect(snap.thinkingStartedAt).not.toBeNull();
    expect(snap.thinkingStartedAt).toBeGreaterThanOrEqual(before);
    expect(snap.isStreaming).toBe(true);

    await turn;

    expect(getSnapshot(SESSION).thinkingStartedAt).toBeNull();
    expect(getSnapshot(SESSION).isStreaming).toBe(false);
  });
});
