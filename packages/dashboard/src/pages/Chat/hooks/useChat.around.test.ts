import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { octopThreadsApi } from "../../../api/modules/octopThreads";
import { threadSearchApi } from "../../../api/modules/threadSearch";
import * as chatStore from "./chatStore";
import { useChat } from "./useChat";

const thread = "around-window-thread";

class SettledSocket {
  readyState = 0;
  onopen: ((event?: unknown) => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: ((event?: unknown) => void) | null = null;
  onclose: ((event?: unknown) => void) | null = null;
  constructor(_url: string) {
    queueMicrotask(() => {
      this.onerror?.({});
      this.readyState = 3;
      this.onclose?.({});
    });
  }
  send() {}
  close() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.onclose?.({});
  }
  addEventListener() {}
  removeEventListener() {}
}

async function flushChatUpdates() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

afterEach(async () => {
  await flushChatUpdates();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  chatStore.removeSession(thread);
});

describe("useChat around window", () => {
  beforeEach(() => {
    vi.stubGlobal("WebSocket", SettledSocket);
  });

  it("shows the around window and ignores live tail messages", async () => {
    chatStore.setHistoryPage(
      thread,
      [
        {
          id: "live",
          role: "assistant",
          content: "streaming tail",
          timestamp: 9,
          status: "streaming",
        },
      ],
      { hasMore: false, nextOffset: 0, nextCursor: null },
    );
    vi.spyOn(threadSearchApi, "historyAround").mockResolvedValue({
      messages: [
        {
          anchor_key: "seq:2:8",
          seq: 8,
          message_id: null,
          role: "user",
          message: { role: "user", content: "anchor body" },
          created_at: 3,
        },
      ],
      target_anchor_key: "seq:2:8",
      anchor_stale: false,
      has_older: true,
      has_newer: true,
      older_cursor: "old",
      newer_cursor: "new",
      generation: 2,
    });
    const { result } = renderHook(() => useChat(thread, "agent"));
    await act(async () => {
      await result.current.openAnchorWindow(thread, "seq:2:8", "body");
    });
    expect(result.current.anchorWindowActive).toBe(true);
    expect(result.current.targetAnchorKey).toBe("seq:2:8");
    expect(result.current.messages.map((message) => message.content)).toEqual([
      "anchor body",
    ]);
    expect(result.current.messages[0].id).toBe("seq:2:8");
    expect(result.current.anchorHighlightQuery).toBe("body");
    vi.spyOn(chatStore, "sendTurn").mockResolvedValue(undefined);
    act(() => {
      result.current.sendMessage("new question", thread, "agent");
    });
    expect(result.current.targetAnchorKey).toBeNull();
    expect(result.current.anchorHighlightQuery).toBeNull();
  });

  it("dismisses only the highlight and keeps both page cursors and stale state", async () => {
    const history = vi.spyOn(octopThreadsApi, "history");
    const page = {
      messages: [
        {
          anchor_key: "msg:8",
          seq: 8,
          message_id: null,
          role: "user",
          message: { role: "user", content: "nearby" },
          created_at: 3,
        },
      ],
      target_anchor_key: "msg:8",
      anchor_stale: true,
      has_older: true,
      has_newer: true,
      older_cursor: "old",
      newer_cursor: "new",
      generation: 2,
    };
    const around = vi
      .spyOn(threadSearchApi, "historyAround")
      .mockResolvedValue(page);
    const { result } = renderHook(() => useChat(thread, "agent"));
    await act(async () => {
      await result.current.openAnchorWindow(thread, "msg:8", "nearby");
    });
    const messages = result.current.messages;
    act(() => result.current.dismissAnchorHighlight());
    act(() => result.current.dismissAnchorHighlight());
    expect(result.current).toMatchObject({
      targetAnchorKey: null,
      anchorHighlightQuery: null,
      anchorWindowActive: true,
      anchorStale: true,
      historyHasMore: true,
      historyHasNewer: true,
    });
    expect(result.current.messages).toBe(messages);
    expect(around).toHaveBeenCalledOnce();
    expect(history).not.toHaveBeenCalled();
    await act(async () => {
      await result.current.loadMoreHistory();
    });
    await act(async () => {
      await result.current.loadNewerHistory();
    });
    expect(around.mock.calls.slice(1).map((call) => call[2])).toEqual([
      { direction: "older", cursor: "old" },
      { direction: "newer", cursor: "new" },
    ]);
    expect(result.current.targetAnchorKey).toBeNull();
    expect(result.current.anchorHighlightQuery).toBeNull();
    expect(result.current.anchorWindowActive).toBe(true);
    expect(history).not.toHaveBeenCalled();
  });

  it("falls back to latest history when the around window is empty", async () => {
    vi.spyOn(threadSearchApi, "historyAround").mockResolvedValue({
      messages: [],
      target_anchor_key: null,
      anchor_stale: true,
      has_older: false,
      has_newer: false,
      older_cursor: null,
      newer_cursor: null,
      generation: 2,
    });
    vi.spyOn(octopThreadsApi, "history").mockResolvedValue({
      thread_id: thread,
      messages: [{ role: "user", content: "latest", id: "latest" }],
      has_more: false,
    });
    const { result } = renderHook(() => useChat(thread, "agent"));
    await act(async () => {
      await result.current.openAnchorWindow(thread, "seq:missing");
    });
    await waitFor(() => {
      expect(result.current.messages.map((message) => message.content)).toEqual(
        ["latest"],
      );
    });
    await flushChatUpdates();
    expect(result.current.anchorWindowActive).toBe(false);
    expect(result.current.anchorNotice).toBe("empty");
    expect(result.current.messages.map((message) => message.content)).toEqual([
      "latest",
    ]);
    expect(result.current.historyLoadingMore).toBe(false);
  });

  it("does not splice older pages from a different generation", async () => {
    vi.spyOn(threadSearchApi, "historyAround")
      .mockResolvedValueOnce({
        messages: [
          {
            anchor_key: "seq:2:8",
            seq: 8,
            message_id: null,
            role: "user",
            message: { role: "user", content: "anchor body" },
            created_at: 3,
          },
        ],
        target_anchor_key: "seq:2:8",
        anchor_stale: false,
        has_older: true,
        has_newer: false,
        older_cursor: "old",
        newer_cursor: null,
        generation: 2,
      })
      .mockResolvedValueOnce({
        messages: [
          {
            anchor_key: "seq:9:1",
            seq: 1,
            message_id: null,
            role: "assistant",
            message: { role: "assistant", content: "other generation" },
            created_at: 1,
          },
        ],
        target_anchor_key: "seq:9:1",
        anchor_stale: false,
        has_older: false,
        has_newer: false,
        older_cursor: null,
        newer_cursor: null,
        generation: 9,
      });
    vi.spyOn(octopThreadsApi, "history").mockResolvedValue({
      thread_id: thread,
      messages: [{ role: "assistant", content: "fresh tail", id: "tail" }],
      has_more: false,
    });
    const { result } = renderHook(() => useChat(thread, "agent"));
    await act(async () => {
      await result.current.openAnchorWindow(thread, "seq:2:8");
    });
    await act(async () => {
      await result.current.loadMoreHistory();
    });
    await waitFor(() => {
      expect(result.current.messages.map((message) => message.content)).toEqual(
        ["fresh tail"],
      );
    });
    await flushChatUpdates();
    expect(result.current.anchorWindowActive).toBe(false);
    expect(result.current.anchorNotice).toBe("generation");
    expect(result.current.messages.map((message) => message.content)).toEqual([
      "fresh tail",
    ]);
  });

  it("keeps the around window when ordinary history finishes later", async () => {
    let resolveHistory!: (value: {
      thread_id: string;
      messages: Array<{ role: string; content: string; id: string }>;
      has_more: boolean;
    }) => void;
    vi.spyOn(octopThreadsApi, "history").mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveHistory = resolve;
        }),
    );
    vi.spyOn(threadSearchApi, "historyAround").mockResolvedValue({
      messages: [
        {
          anchor_key: "msg:m42",
          seq: 42,
          message_id: null,
          role: "user",
          message: { role: "user", content: "anchor m42" },
          created_at: 3,
        },
      ],
      target_anchor_key: "msg:m42",
      anchor_stale: false,
      has_older: true,
      has_newer: true,
      older_cursor: "old",
      newer_cursor: "new",
      generation: 2,
    });
    const { result } = renderHook(() => useChat(thread, "agent"));
    let historyLoad!: Promise<void>;
    await act(async () => {
      historyLoad = result.current.loadHistory(thread);
      await result.current.openAnchorWindow(thread, "msg:m42");
    });
    await act(async () => {
      resolveHistory({
        thread_id: thread,
        messages: [{ role: "assistant", content: "tail m94", id: "m94" }],
        has_more: false,
      });
      await historyLoad;
    });
    await waitFor(() => {
      expect(result.current.anchorWindowActive).toBe(true);
      expect(result.current.messages.map((message) => message.content)).toEqual(
        ["anchor m42"],
      );
    });
    await flushChatUpdates();
    expect(result.current.anchorWindowActive).toBe(true);
    expect(result.current.targetAnchorKey).toBe("msg:m42");
    expect(result.current.messages.map((message) => message.content)).toEqual([
      "anchor m42",
    ]);
  });

  it("drops a late around response after the session changes", async () => {
    let resolveAround!: (value: {
      messages: Array<{
        anchor_key: string;
        seq: number;
        message_id: null;
        role: string;
        message: { role: string; content: string };
        created_at: number;
      }>;
      target_anchor_key: string;
      anchor_stale: boolean;
      has_older: boolean;
      has_newer: boolean;
      older_cursor: string;
      newer_cursor: string;
      generation: number;
    }) => void;
    vi.spyOn(threadSearchApi, "historyAround").mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveAround = resolve;
        }),
    );
    const { result, rerender } = renderHook(
      ({ sessionId }: { sessionId: string }) => useChat(sessionId, "agent"),
      { initialProps: { sessionId: thread } },
    );
    let pending!: Promise<void>;
    act(() => {
      pending = result.current.openAnchorWindow(thread, "msg:m42");
    });
    rerender({ sessionId: "other-history-thread" });
    await act(async () => {
      resolveAround({
        messages: [
          {
            anchor_key: "msg:m42",
            seq: 42,
            message_id: null,
            role: "user",
            message: { role: "user", content: "stale around" },
            created_at: 3,
          },
        ],
        target_anchor_key: "msg:m42",
        anchor_stale: false,
        has_older: false,
        has_newer: false,
        older_cursor: "old",
        newer_cursor: "new",
        generation: 2,
      });
      await pending;
    });
    expect(result.current.anchorWindowActive).toBe(false);
    expect(
      result.current.messages.map((message) => message.content),
    ).not.toEqual(["stale around"]);
    chatStore.removeSession("other-history-thread");
  });

  it("does not start a second older page while the first is in flight", async () => {
    let resolveOlder!: (value: {
      messages: [];
      target_anchor_key: null;
      anchor_stale: boolean;
      has_older: boolean;
      has_newer: boolean;
      older_cursor: null;
      newer_cursor: null;
      generation: number;
    }) => void;
    vi.spyOn(threadSearchApi, "historyAround")
      .mockResolvedValueOnce({
        messages: [
          {
            anchor_key: "msg:m42",
            seq: 42,
            message_id: null,
            role: "user",
            message: { role: "user", content: "anchor m42" },
            created_at: 3,
          },
        ],
        target_anchor_key: "msg:m42",
        anchor_stale: false,
        has_older: true,
        has_newer: false,
        older_cursor: "old",
        newer_cursor: null,
        generation: 2,
      })
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveOlder = resolve;
          }),
      );
    const { result } = renderHook(() => useChat(thread, "agent"));
    await act(async () => {
      await result.current.openAnchorWindow(thread, "msg:m42");
    });
    let first!: Promise<boolean>;
    act(() => {
      first = result.current.loadMoreHistory() as Promise<boolean>;
    });
    await act(async () => {
      await result.current.loadMoreHistory();
    });
    expect(threadSearchApi.historyAround).toHaveBeenCalledTimes(2);
    await act(async () => {
      resolveOlder({
        messages: [],
        target_anchor_key: null,
        anchor_stale: false,
        has_older: false,
        has_newer: false,
        older_cursor: null,
        newer_cursor: null,
        generation: 2,
      });
      await first;
    });
  });

  it("treats same-generation stale empty pages as empty, not nearby", async () => {
    vi.spyOn(threadSearchApi, "historyAround").mockResolvedValue({
      messages: [],
      target_anchor_key: null,
      anchor_stale: true,
      has_older: false,
      has_newer: false,
      older_cursor: null,
      newer_cursor: null,
      generation: 2,
    });
    vi.spyOn(octopThreadsApi, "history").mockResolvedValue({
      thread_id: thread,
      messages: [{ role: "user", content: "latest", id: "latest" }],
      has_more: false,
    });
    const { result } = renderHook(() => useChat(thread, "agent"));
    await act(async () => {
      await result.current.openAnchorWindow(thread, "msg:missing");
    });
    await waitFor(() => {
      expect(result.current.messages.map((message) => message.content)).toEqual(
        ["latest"],
      );
    });
    await flushChatUpdates();
    expect(result.current.anchorWindowActive).toBe(false);
    expect(result.current.anchorNotice).toBe("empty");
    expect(result.current.anchorStale).toBe(false);
  });

  it("retries failed around older/newer loads and clears historyError on recovery", async () => {
    const aroundSpy = vi
      .spyOn(threadSearchApi, "historyAround")
      .mockResolvedValueOnce({
        messages: [
          {
            anchor_key: "msg:m10",
            seq: 10,
            message_id: "m10",
            role: "user",
            message: { role: "user", content: "mid", id: "m10" },
            created_at: 10,
          },
        ],
        target_anchor_key: "msg:m10",
        anchor_stale: false,
        has_older: true,
        has_newer: true,
        older_cursor: "old-cur",
        newer_cursor: "new-cur",
        generation: 2,
      })
      .mockRejectedValueOnce(new Error("network"))
      .mockResolvedValueOnce({
        messages: [
          {
            anchor_key: "msg:m9",
            seq: 9,
            message_id: "m9",
            role: "user",
            message: { role: "user", content: "older", id: "m9" },
            created_at: 9,
          },
        ],
        target_anchor_key: null,
        anchor_stale: false,
        has_older: false,
        has_newer: true,
        older_cursor: null,
        newer_cursor: "new-cur",
        generation: 2,
      });

    const { result } = renderHook(() => useChat(thread, "agent"));
    await act(async () => {
      await result.current.openAnchorWindow(thread, "msg:m10");
    });
    await act(async () => {
      await result.current.loadMoreHistory();
    });
    expect(result.current.historyError).toBe(true);

    await act(async () => {
      await result.current.retryHistory();
    });
    expect(aroundSpy).toHaveBeenLastCalledWith("agent", thread, {
      direction: "older",
      cursor: "old-cur",
    });
    expect(result.current.historyError).toBe(false);
    expect(result.current.messages.map((m) => m.content)).toEqual([
      "older",
      "mid",
    ]);
  });
});
