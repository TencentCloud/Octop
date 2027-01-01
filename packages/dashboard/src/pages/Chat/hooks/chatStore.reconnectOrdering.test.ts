import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as store from "./chatStore";
import { onCompletedLocalTurn } from "./completedLocalTurn";
import {
  clearInflightTail,
  flushInflightTail,
  readInflightTail,
} from "../utils/inflightTranscriptCache";

const session = "reconnect-ordering";
class Socket {
  static instances: Socket[] = [];
  static OPEN = 1;
  readyState = 0;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  sent: string[] = [];
  constructor() {
    Socket.instances.push(this);
    queueMicrotask(() => {
      this.readyState = 1;
      this.onopen?.();
    });
  }
  send(data: string) {
    this.sent.push(data);
  }
  close() {
    this.readyState = 3;
    this.onclose?.();
  }
  frame(data: object) {
    this.onmessage?.({ data: JSON.stringify(data) });
  }
}

beforeEach(() => {
  Socket.instances = [];
  vi.stubGlobal("WebSocket", Socket);
});
afterEach(() => {
  store.removeSession(session);
  clearInflightTail(session);
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it.each([
  ["complete", 1],
  ["failed", 0],
  ["paused", 0],
  ["other", 0],
  ["empty", 0],
  ["team", 0],
  ["cancelled", 0],
] as const)(
  "reports an owned, successful response once (%s)",
  async (kind, count) => {
    const completed = vi.fn();
    const off = onCompletedLocalTurn(completed);
    try {
      store.setSessionTeamRoom(session, kind === "team");
      const pending = store.sendTurn(
        session,
        "question",
        "agent",
        "",
        undefined,
        undefined,
        null,
        session,
        null,
        null,
        null,
        undefined,
        undefined,
        undefined,
        null,
        "mine",
      );
      await Promise.resolve();
      const socket = Socket.instances[0];
      const tag = { thread_id: session, turn_id: "t1" };
      socket.frame({ type: "turn.started", ...tag });
      socket.frame({
        type: "user",
        thread_id: session,
        message_id: kind === "other" ? "other" : "mine",
        author: { user_id: 12 },
        content: "question",
      });
      if (kind !== "empty")
        socket.frame({ type: "token", ...tag, content: "useful reply" });
      socket.frame({ type: "done", ...tag });
      expect(completed).not.toHaveBeenCalled();
      if (kind === "cancelled") {
        vi.stubGlobal("BASE_URL", "");
        vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true }));
        store.cancelStream(session);
      }
      const ended = {
        type: "turn.ended",
        ...tag,
        failed: kind === "failed" || null,
        hitl_paused: kind === "paused",
      };
      socket.frame(ended);
      socket.frame(ended);
      await pending;
      expect(completed).toHaveBeenCalledTimes(count);
      if (count) expect(completed).toHaveBeenCalledWith(session, 12);
    } finally {
      off();
    }
  },
);

it("ignores late frames and close events from a replaced socket", async () => {
  const first = store.sendTurn(
    session,
    "first",
    "agent",
    "",
    undefined,
    undefined,
    null,
    session,
  );
  await Promise.resolve();
  const old = Socket.instances[0];
  old.frame({ type: "turn.started", turn_id: "old" });
  old.frame({ type: "token", content: "first reply" });
  old.frame({ type: "turn.ended", turn_id: "old" });
  await first;
  store.appendUserMessage(session, {
    id: "new-user",
    role: "user",
    content: "next",
    timestamp: 1,
  });
  const second = store.sendTurn(
    session,
    "second",
    "agent",
    "",
    undefined,
    undefined,
    null,
    session,
  );
  await Promise.resolve();
  const current = Socket.instances[1];
  current.frame({
    type: "turn.started",
    turn_id: "new",
  });
  old.frame({ type: "token", content: "ghost old reply" });
  old.frame({ type: "turn.ended", turn_id: "old" });
  old.close();
  current.frame({ type: "turn.ended", turn_id: "old" });
  expect(store.getSnapshot(session).activeTurnId).toBe("new");
  expect(store.getSnapshot(session).isStreaming).toBe(true);
  expect(
    store.getSnapshot(session).messages.find((m) => m.id === "new-user")
      ?.localPending,
  ).toBe(true);
  current.frame({ type: "token", content: "second reply" });
  current.frame({ type: "turn.ended", turn_id: "new" });
  await second;
  expect(store.getSnapshot(session).messages.map((m) => m.content)).toEqual([
    "first reply",
    "next",
    "second reply",
  ]);
});

it("seals a restored streaming bubble when the turn is already idle", async () => {
  store.setMessages(session, [
    {
      id: "u",
      role: "user",
      content: "问题",
      timestamp: 1,
      turnId: "turn-a",
    },
    {
      id: "a",
      role: "assistant",
      content: "半截",
      status: "streaming",
      timestamp: 2,
      turnId: "turn-a",
    },
  ]);
  const pending = store.attachThread(session, "agent", session);
  await pending;
  Socket.instances[0].frame({
    type: "turn_status",
    active: false,
    thread_id: session,
  });
  expect(store.getSnapshot(session).messages[1]?.status).toBe("done");
  expect(store.getSnapshot(session).isStreaming).toBe(false);
});

it("stays idle when subscribe replays a turn parked at an approval", async () => {
  store.setMessages(session, [
    { id: "u", role: "user", content: "问题", timestamp: 1 },
  ]);
  await store.attachThread(session, "agent", session);
  const socket = Socket.instances[0];
  socket.frame({ type: "turn_status", active: false, thread_id: session });
  socket.frame({
    type: "steer.queue_snapshot",
    seq: 1,
    turn_id: "parked",
    queue_length: 0,
    continuation_count: 0,
    items: [],
    thread_id: session,
  });
  socket.frame({
    type: "turn.resumed",
    turn_id: "parked",
    seq: 1,
    phase: "hitl_paused",
    thread_id: session,
  });
  expect(store.getSnapshot(session).isStreaming).toBe(false);
  expect(store.getSnapshot(session).activeTurnId).toBe("parked");
});

it("reconnects by subscribing without resending the user message", async () => {
  vi.useFakeTimers();
  const sent = store.sendTurn(
    session,
    "question",
    "agent",
    "",
    undefined,
    undefined,
    null,
    session,
  );
  await Promise.resolve();
  const old = Socket.instances[0];
  old.frame({ type: "token", content: "first" });
  old.close();
  await sent;
  await vi.advanceTimersByTimeAsync(400);
  const resumed = Socket.instances[1];
  expect(resumed).toBeDefined();
  expect(resumed.sent.map((row) => JSON.parse(row).type)).toEqual([
    "subscribe",
  ]);
  resumed.frame({
    type: "turn_status",
    active: true,
    thread_id: session,
  });
  old.frame({ type: "token", content: "ghost" });
  resumed.frame({ type: "token", content: " second" });
  const listener = vi.fn();
  const unsubscribe = store.onStreamEvent(listener);
  resumed.frame({ type: "done" });
  unsubscribe();
  expect(listener).toHaveBeenCalledWith(
    expect.objectContaining({
      kind: "streamEnd",
      sessionId: session,
      reattached: true,
    }),
  );
  expect(store.getSnapshot(session).messages.at(-1)?.content).toBe(
    "first second",
  );
  expect(store.getSnapshot(session).isStreaming).toBe(false);
});

it("keeps a drained steer distinct from a new question through reconnect", async () => {
  store.setMessages(session, [
    { id: "u", role: "user", content: "问题", timestamp: 1 },
  ]);
  await store.attachThread(session, "agent", session);
  const socket = Socket.instances[0];
  expect(
    store.sendSteerWhileBusy(session, "补充", { clientPendingId: "cp" }),
  ).toBe("ok");
  expect(store.getSnapshot(session).messages.at(-1)?.steerPending).toBe(true);
  socket.frame({
    type: "user",
    thread_id: session,
    message_id: "drained",
    content: "补充",
    meta: { steer: true },
  });
  const { messages } = store.getSnapshot(session);
  expect(messages).toHaveLength(2);
  expect(messages[1]).toMatchObject({ id: "drained", steer: true });
  expect(messages[1].steerPending).toBeFalsy();
  flushInflightTail(session, messages);
  expect(readInflightTail(session)?.at(-1)?.steer).toBe(true);
});

it("treats a pending steer accepted as a fresh turn on an idle server as a new question", async () => {
  store.setMessages(session, [
    { id: "u", role: "user", content: "问题", timestamp: 1 },
  ]);
  await store.attachThread(session, "agent", session);
  expect(store.sendSteerWhileBusy(session, "下一题", {})).toBe("ok");
  Socket.instances[0].frame({
    type: "turn.started",
    thread_id: session,
    turn_id: "new-turn",
  });
  const question = store.getSnapshot(session).messages.at(-1);
  expect(question?.content).toBe("下一题");
  expect(question?.steerPending).toBeFalsy();
  expect(question?.steer).toBeFalsy();
});
