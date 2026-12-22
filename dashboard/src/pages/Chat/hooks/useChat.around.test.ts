import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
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
});
