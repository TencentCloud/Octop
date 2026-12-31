import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  octopThreadsApi,
  type OctopThreadHistory,
} from "@/api/modules/octopThreads";
import * as chatStore from "./chatStore";
import { useChat } from "./useChat";
import {
  clearInflightTail,
  flushInflightTail,
  readInflightTail,
} from "../utils/inflightTranscriptCache";

const thread = "versioned-history-test";

afterEach(() => {
  vi.restoreAllMocks();
  chatStore.removeSession(thread);
  clearInflightTail(thread);
  chatStore.removeSession("other-history-thread");
});

function deferredHistory() {
  let resolve!: (history: OctopThreadHistory) => void;
  const promise = new Promise<OctopThreadHistory>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

async function flushHistoryRequest() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

describe("history failures", () => {
  it("keeps a loaded conversation and its cursor when refreshing fails", async () => {
    chatStore.setHistoryPage(
      thread,
      [{ id: "old", role: "user", content: "keep me", timestamp: 1 }],
      { hasMore: true, nextOffset: 25, nextCursor: "boundary" },
    );
    vi.spyOn(octopThreadsApi, "history").mockRejectedValue(
      new Error("archive unavailable"),
    );
    const { result } = renderHook(() => useChat(thread, "agent"));
    await act(async () => {
      await result.current.refreshHistory();
    });
    expect(result.current.historyError).toBe(true);
    expect(chatStore.getSnapshot(thread).messages[0].content).toBe("keep me");
    expect(chatStore.getSnapshot(thread).historyNextCursor).toBe("boundary");
    expect(chatStore.getSnapshot(thread).historyHasMore).toBe(true);
  });

  it("does not mark a failed initial load as an empty hydrated conversation", async () => {
    const history = vi
      .spyOn(octopThreadsApi, "history")
      .mockRejectedValueOnce(new Error("decode failed"));
    const { result } = renderHook(() => useChat(thread, "agent"));
    await act(async () => {
      await result.current.loadHistory(thread);
    });
    expect(result.current.historyError).toBe(true);
    expect(chatStore.getSnapshot(thread).historyHydrated).toBe(false);
    history.mockResolvedValueOnce({
      thread_id: thread,
      messages: [{ id: "ok", role: "user", content: "restored" }],
      has_more: false,
    });
    await act(async () => {
      await result.current.loadHistory(thread);
    });
    expect(result.current.historyError).toBe(false);
    expect(chatStore.getSnapshot(thread).historyHydrated).toBe(true);
    expect(chatStore.getSnapshot(thread).messages[0].content).toBe("restored");
  });

  it("refetches a thread cached as empty so background turns show up", async () => {
    chatStore.setHistoryPage(thread, [], {
      hasMore: false,
      nextOffset: 0,
      nextCursor: null,
    });
    const history = vi.spyOn(octopThreadsApi, "history").mockResolvedValue({
      thread_id: thread,
      messages: [{ id: "cron", role: "assistant", content: "task done" }],
      has_more: false,
    });
    const { result } = renderHook(() => useChat(thread, "agent"));
    await act(async () => {
      await result.current.loadHistory(thread);
    });
    expect(history).toHaveBeenCalled();
    expect(chatStore.getSnapshot(thread).messages[0].content).toBe("task done");
  });

  it.each([undefined, 200])(
    "keeps the pinned cursor when paging by %s",
    async (pageSize) => {
      chatStore.setHistoryPage(
        thread,
        [{ id: "new", role: "user", content: "new", timestamp: 1 }],
        {
          hasMore: true,
          nextOffset: 25,
          nextCursor: "pinned-boundary",
        },
      );
      const history = vi.spyOn(octopThreadsApi, "history").mockResolvedValue({
        thread_id: thread,
        messages: [],
        has_more: false,
      });
      const { result } = renderHook(() => useChat(thread, "agent"));
      await act(async () => {
        await result.current.loadMoreHistory(pageSize);
      });
      expect(history).toHaveBeenCalledWith(
        "agent",
        thread,
        expect.objectContaining({
          cursor: "pinned-boundary",
          limit: pageSize ?? 25,
        }),
      );
    },
  );
  it("retries the failed older page with the same cursor", async () => {
    chatStore.setHistoryPage(
      thread,
      [{ id: "latest", role: "user", content: "latest", timestamp: 1 }],
      { hasMore: true, nextOffset: 25, nextCursor: "same-boundary" },
    );
    const history = vi
      .spyOn(octopThreadsApi, "history")
      .mockRejectedValueOnce(new Error("unavailable"))
      .mockResolvedValueOnce({
        thread_id: thread,
        messages: [{ id: "older", role: "user", content: "older" }],
        has_more: false,
      });
    const { result } = renderHook(() => useChat(thread, "agent"));
    await act(async () => {
      await result.current.loadMoreHistory();
    });
    expect(result.current.historyError).toBe(true);
    await act(async () => {
      await result.current.retryHistory();
    });
    expect(history).toHaveBeenLastCalledWith(
      "agent",
      thread,
      expect.objectContaining({ cursor: "same-boundary" }),
    );
    expect(result.current.historyError).toBe(false);
    expect(
      chatStore.getSnapshot(thread).messages.map((m) => m.content),
    ).toEqual(["older", "latest"]);
  });

  const sendTime = 1_700_000_000_000;

  it.each([undefined, sendTime - 1_000, sendTime + 1_000])(
    "keeps a message sent while the history request is still in flight (old timestamp %s)",
    async (timestamp) => {
      const history = deferredHistory();
      vi.spyOn(octopThreadsApi, "history").mockReturnValue(history.promise);
      const { result } = renderHook(() => useChat(thread, "agent"));
      let pending!: Promise<void>;
      act(() => {
        pending = result.current.loadHistory(thread);
      });
      // Dynamic import inside the loader yields before the request is awaited.
      await flushHistoryRequest();
      act(() => {
        chatStore.appendUserMessage(thread, {
          id: "local-user",
          role: "user",
          content: "继续做",
          timestamp: sendTime,
        });
      });
      history.resolve({
        thread_id: thread,
        messages: [
          { id: "old", role: "assistant", content: "之前的回复", timestamp },
        ],
        has_more: false,
      });
      await act(async () => {
        await pending;
      });
      expect(
        chatStore
          .getSnapshot(thread)
          .messages.map((message) => message.content),
      ).toEqual(["之前的回复", "继续做"]);
    },
  );

  it("keeps a local question ahead of its stored tool results and answer when a page starts mid-turn", async () => {
    const history = deferredHistory();
    const historyApi = vi
      .spyOn(octopThreadsApi, "history")
      .mockReturnValueOnce(history.promise);
    const { result } = renderHook(() => useChat(thread, "agent"));
    let pending!: Promise<void>;
    act(() => {
      pending = result.current.loadHistory(thread);
    });
    await flushHistoryRequest();
    act(() => {
      chatStore.appendUserMessage(thread, {
        id: "local-user",
        role: "user",
        content: "检查工具执行结果",
        timestamp: sendTime,
      });
    });
    history.resolve({
      thread_id: thread,
      has_more: true,
      messages: [
        {
          id: "tool-result",
          role: "tool",
          content: [
            { type: "tool_result", id: "call", name: "shell", output: "ok" },
          ],
          turn_user_message_id: "local-user",
        },
        {
          id: "final",
          role: "assistant",
          content: "任务完成",
          turn_user_message_id: "local-user",
          timestamp: sendTime - 1_000,
        },
      ],
    });
    await act(async () => {
      await pending;
    });
    expect(
      chatStore.getSnapshot(thread).messages.map((message) => message.id),
    ).toEqual(["local-user", "tool-result", "final"]);

    historyApi.mockResolvedValueOnce({
      thread_id: thread,
      has_more: true,
      messages: [
        {
          id: "tool-preamble",
          role: "assistant",
          content: "开始检查",
          turn_user_message_id: "local-user",
        },
      ],
    });
    await act(async () => {
      await result.current.loadMoreHistory();
    });
    expect(
      chatStore.getSnapshot(thread).messages.map((message) => message.id),
    ).toEqual(["local-user", "tool-preamble", "tool-result", "final"]);

    historyApi.mockResolvedValueOnce({
      thread_id: thread,
      has_more: false,
      messages: [
        { id: "old", role: "assistant", content: "之前的回复" },
        { id: "local-user", role: "user", content: "检查工具执行结果" },
      ],
    });
    await act(async () => {
      await result.current.loadMoreHistory();
    });
    const { messages } = chatStore.getSnapshot(thread);
    expect(messages.map((message) => message.id)).toEqual([
      "old",
      "local-user",
      "tool-preamble",
      "tool-result",
      "final",
    ]);
    expect(messages[1].localPending).toBeUndefined();
  });

  it("shows a cached turn that history has not stored while the server turn is still active", async () => {
    flushInflightTail(thread, [
      {
        id: "local-user",
        role: "user",
        content: "继续做",
        timestamp: 5_000,
      },
      {
        id: "local-a",
        role: "assistant",
        content: "已经写到这里了",
        status: "streaming",
        timestamp: 5_100,
      },
    ]);
    vi.spyOn(octopThreadsApi, "history").mockResolvedValue({
      thread_id: thread,
      turn_active: true,
      messages: [{ id: "old", role: "assistant", content: "之前的回复" }],
      has_more: false,
    });
    const { result } = renderHook(() => useChat(thread, "agent"));
    await act(async () => {
      await result.current.loadHistory(thread);
    });
    expect(result.current.messages.map((message) => message.content)).toEqual([
      "之前的回复",
      "继续做",
      "已经写到这里了",
    ]);
  });

  it("restores a cached in-flight reply that history has not stored yet", async () => {
    flushInflightTail(thread, [
      {
        id: "local-user",
        role: "user",
        content: "继续做",
        timestamp: 5_000,
      },
      {
        id: "local-a",
        role: "assistant",
        content: "已经写到这里了",
        status: "streaming",
        timestamp: 5_100,
      },
    ]);
    vi.spyOn(octopThreadsApi, "history").mockResolvedValue({
      thread_id: thread,
      messages: [
        { id: "old", role: "assistant", content: "之前的回复" },
        { id: "local-user", role: "user", content: "继续做", timestamp: 5_000 },
      ],
      has_more: false,
    });
    const { result } = renderHook(() => useChat(thread, "agent"));
    await act(async () => {
      await result.current.loadHistory(thread);
    });
    expect(
      chatStore.getSnapshot(thread).messages.map((message) => message.content),
    ).toEqual(["之前的回复", "继续做", "已经写到这里了"]);
  });

  it("refreshes a completed turn without replaying a longer local or cached bubble", async () => {
    const local = [
      { id: "u", role: "user" as const, content: "继续", timestamp: 20_000 },
      {
        id: "local-a",
        role: "assistant" as const,
        content: "旧的本地内容比最终回复长",
        status: "done" as const,
        timestamp: 20_100,
      },
    ];
    chatStore.setHistoryPage(thread, local, { hasMore: false, nextOffset: 0 });
    flushInflightTail(thread, local);
    vi.spyOn(octopThreadsApi, "history").mockResolvedValue({
      thread_id: thread,
      messages: [
        { id: "u", role: "user", content: "继续", timestamp: 5_000 },
        { id: "srv-a", role: "assistant", content: "完成", timestamp: 5_100 },
      ],
      has_more: false,
    });
    const { result } = renderHook(() => useChat(thread, "agent"));
    await act(async () => {
      await result.current.refreshHistory();
    });
    expect(
      chatStore.getSnapshot(thread).messages.map((message) => message.id),
    ).toEqual(["u", "srv-a"]);
    expect(chatStore.getSnapshot(thread).messages[0].timestamp).toBe(5_000);
    expect(readInflightTail(thread)).toBeNull();
  });
});

describe("cache ordering and stale history responses", () => {
  const latest: OctopThreadHistory = {
    thread_id: thread,
    messages: Array.from({ length: 25 }, (_, index) => ({
      id: `latest-${index}`,
      role: index % 2 ? "assistant" : "user",
      content: `15:02 message ${index}`,
      timestamp: 1000 + index,
    })),
    has_more: true,
    next_cursor: "latest-boundary",
  };
  const stale = [
    {
      id: "u11",
      role: "user" as const,
      content: "11:02 question",
      timestamp: 999999,
    },
    {
      id: "a11",
      role: "assistant" as const,
      content: "old reply",
      timestamp: 999999,
      status: "streaming" as const,
    },
  ];

  it("keeps an unmatched 11:02 cache out of the latest 25, then loads it once in its historical position", async () => {
    flushInflightTail(thread, stale);
    const history = vi
      .spyOn(octopThreadsApi, "history")
      .mockResolvedValueOnce(latest)
      .mockResolvedValueOnce(latest)
      .mockResolvedValueOnce({
        thread_id: thread,
        messages: stale,
        has_more: false,
      });
    const { result } = renderHook(() => useChat(thread, "agent"));
    await act(async () => {
      await result.current.loadHistory(thread);
    });
    await act(async () => {
      await result.current.refreshHistory();
    });
    expect(result.current.messages.map((message) => message.id)).toEqual(
      latest.messages.map((message) => message.id),
    );
    expect(readInflightTail(thread)?.map((message) => message.id)).toEqual([
      "u11",
      "a11",
    ]);
    await act(async () => {
      await result.current.loadMoreHistory();
    });
    expect(history).toHaveBeenLastCalledWith(
      "agent",
      thread,
      expect.objectContaining({ cursor: "latest-boundary" }),
    );
    expect(result.current.messages.map((message) => message.id)).toEqual([
      "u11",
      "a11",
      ...latest.messages.map((message) => message.id),
    ]);
    expect(
      new Set(result.current.messages.map((message) => message.id)).size,
    ).toBe(27);
  });

  it("does not treat a cached streaming flag as proof that a completed server reply is stale", async () => {
    flushInflightTail(thread, stale);
    vi.spyOn(octopThreadsApi, "history").mockResolvedValue({
      thread_id: thread,
      turn_active: false,
      messages: [stale[0], { id: "final", role: "assistant", content: "done" }],
    });
    const { result } = renderHook(() => useChat(thread, "agent"));
    await act(async () => {
      await result.current.loadHistory(thread);
    });
    expect(result.current.messages.map((message) => message.id)).toEqual([
      "u11",
      "final",
    ]);
    // An older server projection cannot justify deleting a longer cached copy.
    expect(readInflightTail(thread)?.[1].content).toBe("old reply");
    await act(async () => {
      await result.current.loadHistory(thread);
    });
    expect(result.current.messages.map((message) => message.id)).toEqual([
      "u11",
      "final",
    ]);
  });

  it("restores a matching cached reply without importing an unmatched earlier cached turn", async () => {
    flushInflightTail(thread, [
      { ...stale[0], localPending: true },
      stale[1],
      {
        id: "current",
        role: "user",
        content: "current",
        timestamp: 1,
        localPending: true,
      },
      {
        id: "partial",
        role: "assistant",
        content: "partial",
        timestamp: 2,
        status: "streaming",
      },
    ]);
    expect(readInflightTail(thread)?.map((message) => message.id)).toEqual([
      "u11",
      "a11",
      "current",
      "partial",
    ]);
    vi.spyOn(octopThreadsApi, "history").mockResolvedValue({
      thread_id: thread,
      turn_active: true,
      messages: [{ id: "current", role: "user", content: "current" }],
    });
    const { result } = renderHook(() => useChat(thread, "agent"));
    await act(async () => {
      await result.current.loadHistory(thread);
    });
    expect(result.current.messages.map((message) => message.id)).toEqual([
      "current",
      "partial",
    ]);
  });

  it("resets a disconnected paging window when its only overlap is an optimistic send", async () => {
    chatStore.setHistoryPage(
      thread,
      [{ id: "old-window", role: "assistant", content: "old", timestamp: 1 }],
      { hasMore: false, nextOffset: 100, nextCursor: "gap" },
    );
    chatStore.appendUserMessage(thread, {
      id: "latest-0",
      role: "user",
      content: "new",
      timestamp: 2,
    });
    vi.spyOn(octopThreadsApi, "history").mockResolvedValue(latest);
    const { result } = renderHook(() => useChat(thread, "agent"));
    await act(async () => {
      await result.current.refreshHistory();
    });
    expect(result.current.messages.map((message) => message.id)).toEqual(
      latest.messages.map((message) => message.id),
    );
    expect(chatStore.getSnapshot(thread).historyNextCursor).toBe(
      "latest-boundary",
    );
    expect(chatStore.getSnapshot(thread).historyHasMore).toBe(true);
  });

  it("ignores an older page that arrives after a latest-page refresh", async () => {
    chatStore.setHistoryPage(
      thread,
      [{ id: "initial", role: "user", content: "initial", timestamp: 1 }],
      { hasMore: true, nextOffset: 25, nextCursor: "old-boundary" },
    );
    const older = deferredHistory();
    vi.spyOn(octopThreadsApi, "history").mockImplementation(
      (_agent, _thread, options) =>
        options?.offset ? older.promise : Promise.resolve(latest),
    );
    const { result } = renderHook(() => useChat(thread, "agent"));
    let request!: Promise<boolean>;
    act(() => {
      request = result.current.loadMoreHistory();
    });
    await flushHistoryRequest();
    await act(async () => {
      await result.current.refreshHistory();
    });
    await act(async () => {
      older.resolve({ thread_id: thread, messages: stale, has_more: false });
      await request;
    });
    expect(result.current.messages.map((message) => message.id)).toEqual(
      latest.messages.map((message) => message.id),
    );
    expect(chatStore.getSnapshot(thread).historyNextCursor).toBe(
      "latest-boundary",
    );
    expect(chatStore.getSnapshot(thread).historyLoadingMore).toBe(false);
  });

  it.each(["clear", "remove", "navigate", "unmount"])(
    "ignores an initial history response after %s",
    async (action) => {
      const pending = deferredHistory();
      vi.spyOn(octopThreadsApi, "history").mockReturnValue(pending.promise);
      const { result, rerender, unmount } = renderHook(
        ({ id }) => useChat(id, "agent"),
        {
          initialProps: { id: thread },
        },
      );
      let request!: Promise<void>;
      act(() => {
        request = result.current.loadHistory(thread);
      });
      await flushHistoryRequest();
      act(() => {
        if (action === "clear") chatStore.clearMessages(thread);
        else if (action === "remove") chatStore.removeSession(thread);
        else if (action === "navigate")
          rerender({ id: "other-history-thread" });
        else unmount();
      });
      await act(async () => {
        pending.resolve(latest);
        await request;
      });
      expect(chatStore.getSnapshot(thread).messages).toEqual([]);
      expect(chatStore.getSnapshot(thread).historyHydrated).toBe(false);
    },
  );

  it("keeps an edited send when a history response fetched before the edit arrives", async () => {
    chatStore.setHistoryPage(
      thread,
      [{ id: "original", role: "user", content: "before", timestamp: 1 }],
      { hasMore: false, nextOffset: 0 },
    );
    const pending = deferredHistory();
    vi.spyOn(octopThreadsApi, "history").mockReturnValue(pending.promise);
    const send = vi.spyOn(chatStore, "sendTurn").mockResolvedValue();
    const { result } = renderHook(() => useChat(thread, "agent"));
    let request!: Promise<void>;
    act(() => {
      request = result.current.refreshHistory();
    });
    await flushHistoryRequest();
    act(() => {
      result.current.editAndResend("original", "after", "", "agent");
    });
    const edited = chatStore.getSnapshot(thread).messages[0];
    expect(edited.id).not.toBe("original");
    expect(edited.localPending).toBe(true);
    expect(send.mock.calls[0][15]).toBe(edited.id);
    await act(async () => {
      pending.resolve(latest);
      await request;
    });
    expect(result.current.messages.map((message) => message.content)).toEqual([
      "after",
    ]);
  });

  it("rejects a history response belonging to a different thread", async () => {
    vi.spyOn(octopThreadsApi, "history").mockResolvedValue({
      ...latest,
      thread_id: "other-history-thread",
    });
    const { result } = renderHook(() => useChat(thread, "agent"));
    await act(async () => {
      await result.current.loadHistory(thread);
    });
    expect(result.current.messages).toEqual([]);
    expect(result.current.historyError).toBe(true);
  });

  it("does not let a previous thread's finally block clear the current refresh state", async () => {
    const first = deferredHistory();
    const second = deferredHistory();
    vi.spyOn(octopThreadsApi, "history").mockImplementation((_agent, id) =>
      id === thread ? first.promise : second.promise,
    );
    const { result, rerender } = renderHook(({ id }) => useChat(id, "agent"), {
      initialProps: { id: thread },
    });
    let oldRequest!: Promise<void>;
    act(() => {
      oldRequest = result.current.refreshHistory();
    });
    await flushHistoryRequest();
    rerender({ id: "other-history-thread" });
    let newRequest!: Promise<void>;
    act(() => {
      newRequest = result.current.refreshHistory();
    });
    await flushHistoryRequest();
    await act(async () => {
      first.resolve(latest);
      await oldRequest;
    });
    expect(result.current.historyRefreshing).toBe(true);
    expect(result.current.messages).toEqual([]);
    await act(async () => {
      second.resolve({ ...latest, thread_id: "other-history-thread" });
      await newRequest;
    });
    expect(result.current.historyRefreshing).toBe(false);
    expect(result.current.messages).toHaveLength(25);
  });
});

describe("pending HITL on older pages", () => {
  it("does not inject the thread's pending card into an older page", async () => {
    chatStore.setHistoryPage(
      thread,
      [
        {
          id: "live-ask",
          role: "assistant",
          content: "",
          status: "done",
          timestamp: 2,
          hitlData: {
            action_requests: [
              { name: "ask_user_question", args: { questions: [] } },
            ],
            status: "pending",
            pending_id: "p1",
          },
        },
      ],
      { hasMore: true, nextOffset: 25, nextCursor: "boundary" },
    );
    vi.spyOn(octopThreadsApi, "history").mockResolvedValue({
      thread_id: thread,
      messages: [
        { id: "older", role: "user", content: "older question" },
        {
          id: "orphan-ask",
          role: "assistant",
          content: [
            {
              type: "tool_use",
              id: "tooluse_orphan",
              name: "ask_user_question",
              input: { questions: [{ question: "old question" }] },
            },
          ],
        },
      ],
      has_more: false,
      hitl_pending: {
        pending_id: "p1",
        action_requests: [
          { name: "ask_user_question", args: { questions: [] } },
        ],
      },
    });
    const { result } = renderHook(() => useChat(thread, "agent"));
    await act(async () => {
      await result.current.loadMoreHistory();
    });
    const messages = chatStore.getSnapshot(thread).messages;
    const owners = messages
      .filter((m) => m.hitlData?.pending_id === "p1")
      .map((m) => m.id);
    expect(owners).toEqual(["live-ask"]);
    expect(messages.at(-1)?.id).toBe("live-ask");
    expect(messages.some((m) => m.content === "older question")).toBe(true);
  });
});

describe("first history load after cross-channel live frames", () => {
  it.each([false, true])(
    "loads older history above an active turn already on screen (user persisted: %s)",
    async (userPersisted) => {
      let incoming: ((frame: object) => void) | undefined;
      class Socket {
        static OPEN = 1;
        readyState = 0;
        onopen: (() => void) | null = null;
        onmessage: ((event: { data: string }) => void) | null = null;
        constructor() {
          incoming = (frame) =>
            this.onmessage?.({ data: JSON.stringify(frame) });
          queueMicrotask(() => {
            this.readyState = Socket.OPEN;
            this.onopen?.();
          });
        }
        send() {}
        close() {
          this.readyState = 3;
        }
      }
      vi.stubGlobal("WebSocket", Socket);
      try {
        await chatStore.attachThread(thread, "agent", thread);
        const emit = incoming!;
        emit({ type: "turn.resumed", turn_id: "active", thread_id: thread });
        emit({
          type: "user",
          message_id: "live-u",
          content: "current question",
          thread_id: thread,
        });
        emit({
          type: "token",
          content: "current reply",
          turn_id: "active",
          thread_id: thread,
        });
        const history = vi.spyOn(octopThreadsApi, "history").mockResolvedValue({
          thread_id: thread,
          messages: [
            {
              id: "old-u",
              role: "user",
              content: "old question",
              timestamp: 1000,
            },
            {
              id: "old-a",
              role: "assistant",
              content: "old reply",
              timestamp: 2000,
            },
            ...(userPersisted
              ? [
                  {
                    id: "live-u",
                    role: "user" as const,
                    content: "current question",
                    timestamp: 3000,
                  },
                ]
              : []),
          ],
          turn_active: true,
          has_more: true,
          next_cursor: "older-page",
        });
        const { result } = renderHook(() => useChat(thread, "agent"));
        await act(async () => {
          await result.current.loadHistory(thread);
        });
        expect(history).toHaveBeenCalledTimes(1);
        const snap = chatStore.getSnapshot(thread);
        expect(snap.historyHydrated).toBe(true);
        expect(snap.historyNextCursor).toBe("older-page");
        expect(snap.messages.map((m) => m.content)).toEqual([
          "old question",
          "old reply",
          "current question",
          "current reply",
        ]);
        expect(snap.messages.at(-1)?.status).toBe("streaming");
        await act(async () => {
          await result.current.loadHistory(thread);
        });
        expect(history).toHaveBeenCalledTimes(1);
      } finally {
        chatStore.removeSession(thread);
        vi.unstubAllGlobals();
      }
    },
  );
});
