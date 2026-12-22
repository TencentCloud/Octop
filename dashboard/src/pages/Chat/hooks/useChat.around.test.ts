import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { octopThreadsApi } from "../../../api/modules/octopThreads";
import { threadSearchApi } from "../../../api/modules/threadSearch";
import * as chatStore from "./chatStore";
import { useChat } from "./useChat";

const thread = "around-window-thread";

afterEach(() => {
  vi.restoreAllMocks();
  chatStore.removeSession(thread);
});

describe("useChat around window", () => {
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
      await result.current.openAnchorWindow(thread, "seq:2:8");
    });
    expect(result.current.anchorWindowActive).toBe(true);
    expect(result.current.targetAnchorKey).toBe("seq:2:8");
    expect(result.current.messages.map((message) => message.content)).toEqual([
      "anchor body",
    ]);
    expect(result.current.messages[0].id).toBe("seq:2:8");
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
    expect(result.current.anchorWindowActive).toBe(false);
    expect(result.current.anchorNotice).toBe("generation");
    expect(result.current.messages.map((message) => message.content)).toEqual([
      "fresh tail",
    ]);
  });
});
