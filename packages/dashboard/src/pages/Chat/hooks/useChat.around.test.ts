import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { octopThreadsApi } from "../../../api/modules/octopThreads";
import {
  threadSearchApi,
  type HistoryAroundResponse,
} from "../../../api/modules/threadSearch";
import * as chatStore from "./chatStore";
import { useChat } from "./useChat";

const thread = "around-window-thread";

function page(
  seq: number,
  content: string,
  overrides: Partial<HistoryAroundResponse> = {},
): HistoryAroundResponse {
  const anchor = overrides.target_anchor_key ?? `msg:m${seq}`;
  return {
    messages: [
      {
        anchor_key: anchor,
        seq,
        message_id: anchor.startsWith("msg:") ? anchor.slice(4) : null,
        role: "user",
        message: { role: "user", content },
        created_at: seq,
      },
    ],
    target_anchor_key: anchor,
    anchor_stale: false,
    has_older: true,
    has_newer: true,
    older_cursor: "old",
    newer_cursor: "new",
    generation: 2,
    ...overrides,
  };
}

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
  act(() => chatStore.removeSession(thread));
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
    vi.spyOn(threadSearchApi, "historyAround").mockResolvedValue(
      page(8, "anchor body", { target_anchor_key: "seq:2:8" }),
    );
    const { result } = renderHook(() => useChat(thread, "agent"));
    await act(async () => {
      await result.current.openAnchorWindow(thread, "seq:2:8");
    });
    expect(result.current.anchorWindowActive).toBe(true);
    expect(result.current.targetAnchorKey).toBe("seq:2:8");
    expect(result.current.messages.map((message) => message.content)).toEqual([
      "anchor body",
    ]);
    expect(result.current.messages[0].id).toBe("seq:2:8");
    const send = vi.spyOn(chatStore, "sendTurn").mockResolvedValue(undefined);
    act(() => {
      result.current.sendMessage("new question", "agent");
    });
    expect(result.current.targetAnchorKey).toBeNull();
    expect(send).toHaveBeenCalledOnce();
  });

  it.each([undefined, 100])(
    "preserves both cursors and the anchor while paging with limit %s",
    async (limit) => {
      const history = vi.spyOn(octopThreadsApi, "history");
      const around = vi
        .spyOn(threadSearchApi, "historyAround")
        .mockResolvedValueOnce(
          page(8, "nearby", { target_anchor_key: "msg:8", anchor_stale: true }),
        )
        .mockResolvedValueOnce(
          page(7, "earlier", {
            has_older: false,
            older_cursor: null,
            newer_cursor: "unused",
          }),
        )
        .mockResolvedValueOnce(
          page(9, "later", {
            has_newer: false,
            newer_cursor: null,
            older_cursor: "unused",
          }),
        );
      const { result } = renderHook(() => useChat(thread, "agent"));
      await act(async () => {
        await result.current.openAnchorWindow(thread, "msg:8");
      });
      expect(result.current).toMatchObject({
        targetAnchorKey: "msg:8",
        anchorWindowActive: true,
        anchorStale: true,
        historyHasMore: true,
        historyHasNewer: true,
      });
      expect(around).toHaveBeenCalledOnce();
      expect(history).not.toHaveBeenCalled();
      await act(async () => {
        await result.current.loadMoreHistory(limit);
      });
      await act(async () => {
        await result.current.loadNewerHistory(limit);
      });
      expect(around.mock.calls.slice(1).map((call) => call[2])).toStrictEqual([
        { direction: "older", cursor: "old", ...(limit && { before: limit }) },
        { direction: "newer", cursor: "new", ...(limit && { after: limit }) },
      ]);
      expect(result.current.messages.map((m) => m.content)).toEqual([
        "earlier",
        "nearby",
        "later",
      ]);
      expect(result.current.historyHasMore).toBe(false);
      expect(result.current.historyHasNewer).toBe(false);
      expect(result.current.targetAnchorKey).toBe("msg:8");
      expect(result.current.anchorStale).toBe(true);
      expect(result.current.anchorWindowActive).toBe(true);
      expect(history).not.toHaveBeenCalled();
    },
  );

  it.each([true, false])(
    "falls back to latest history on an empty window (stale=%s)",
    async (stale) => {
      vi.spyOn(threadSearchApi, "historyAround").mockResolvedValue({
        messages: [],
        target_anchor_key: null,
        anchor_stale: stale,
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
        expect(
          result.current.messages.map((message) => message.content),
        ).toEqual(["latest"]);
      });
      await flushChatUpdates();
      expect(result.current.anchorWindowActive).toBe(false);
      expect(result.current.anchorNotice).toBe("empty");
      expect(result.current.anchorStale).toBe(false);
      expect(result.current.messages.map((message) => message.content)).toEqual(
        ["latest"],
      );
      expect(result.current.historyLoadingMore).toBe(false);
    },
  );

  it("does not splice older pages from a different generation", async () => {
    vi.spyOn(threadSearchApi, "historyAround")
      .mockResolvedValueOnce(
        page(8, "anchor body", { target_anchor_key: "seq:2:8" }),
      )
      .mockResolvedValueOnce(
        page(1, "other generation", {
          target_anchor_key: "seq:9:1",
          generation: 9,
        }),
      );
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
    vi.spyOn(threadSearchApi, "historyAround").mockResolvedValue(
      page(42, "anchor m42"),
    );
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
    let resolveAround!: (value: HistoryAroundResponse) => void;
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
      resolveAround(page(42, "stale around"));
      await pending;
    });
    expect(result.current.anchorWindowActive).toBe(false);
    expect(
      result.current.messages.map((message) => message.content),
    ).not.toEqual(["stale around"]);
    chatStore.removeSession("other-history-thread");
  });

  it("serializes both paging directions and retains the target on an empty page", async () => {
    let resolveOlder!: (value: HistoryAroundResponse) => void;
    vi.spyOn(threadSearchApi, "historyAround")
      .mockResolvedValueOnce(page(42, "anchor m42"))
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
      await result.current.loadNewerHistory();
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
    expect(result.current.messages[0].id).toBe("msg:m42");
    expect(result.current.historyHasMore).toBe(false);
    expect(result.current.historyHasNewer).toBe(true);
  });

  it.each(["older", "newer"] as const)(
    "retries the failed %s page and clears historyError",
    async (direction) => {
      const older = direction === "older";
      const aroundSpy = vi
        .spyOn(threadSearchApi, "historyAround")
        .mockResolvedValueOnce(page(10, "mid"))
        .mockRejectedValueOnce(new Error("network"))
        .mockResolvedValueOnce(
          page(older ? 9 : 11, direction, { target_anchor_key: null }),
        );
      const { result } = renderHook(() => useChat(thread, "agent"));
      await act(async () => {
        await result.current.openAnchorWindow(thread, "msg:m10");
      });
      await act(async () => {
        if (older) await result.current.loadMoreHistory();
        else await result.current.loadNewerHistory();
      });
      expect(result.current.historyError).toBe(true);
      await act(async () => {
        await result.current.retryHistory();
      });
      expect(aroundSpy).toHaveBeenLastCalledWith("agent", thread, {
        direction,
        cursor: older ? "old" : "new",
      });
      expect(result.current.historyError).toBe(false);
      expect(result.current.messages.map((m) => m.content)).toEqual(
        older ? ["older", "mid"] : ["mid", "newer"],
      );
    },
  );
});
