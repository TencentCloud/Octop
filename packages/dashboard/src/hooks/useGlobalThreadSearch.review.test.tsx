import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  threadSearchApi,
  type ConversationHitItem,
  type FileHitItem,
  type SearchResponse,
  type SearchStatusSnapshot,
} from "../api/modules/threadSearch";
import {
  SEARCH_STATUS_POLL_MS,
  useGlobalThreadSearch,
} from "./useGlobalThreadSearch";

vi.mock("../api/modules/threadSearch", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../api/modules/threadSearch")>();
  return {
    ...actual,
    threadSearchApi: {
      warmup: vi.fn(),
      recent: vi.fn().mockResolvedValue({ items: [] }),
      status: vi.fn(),
      search: vi.fn(),
      historyAround: vi.fn(),
    },
  };
});

const warmup = vi.mocked(threadSearchApi.warmup);
const search = vi.mocked(threadSearchApi.search);
const status = vi.mocked(threadSearchApi.status);

function snapshot(
  partial: Partial<SearchStatusSnapshot> = {},
): SearchStatusSnapshot {
  return {
    activated: true,
    state: "complete",
    build_epoch: 1,
    total_threads: 2,
    ready_threads: 2,
    pending_ready_threads: 0,
    pending_legacy_threads: 0,
    failed_threads: 0,
    running: false,
    ...partial,
  };
}

function hit(id: string, seq = 1): ConversationHitItem {
  return {
    thread_id: id,
    agent_id: "agt",
    title: id,
    snippet: `${id}-${seq}`,
    highlights: [],
    msg_seq: seq,
    anchor_key: `msg:${id}:${seq}`,
    last_active: 1,
    generation: 1,
  };
}

function fileHit(name: string): FileHitItem {
  return {
    thread_id: "t-file",
    agent_id: "agt",
    producer_agent_id: "prod",
    title: "files",
    filename: name,
    relative_path: `docs/${name}`,
    last_active: 1,
    highlights: [],
  };
}

function hits(count: number, start = 0): ConversationHitItem[] {
  return Array.from({ length: count }, (_, index) => hit(`t${index + start}`));
}

function page(
  items: SearchResponse["items"],
  next_cursor: string | null = null,
  scan_pending = false,
  build_epoch = 1,
): SearchResponse {
  return {
    items,
    next_cursor,
    scan_pending,
    build_epoch,
    index_state: "complete",
    cursor_stale: false,
    truncated: false,
    single_char_title_only: false,
  };
}

function fileHits(count: number, start = 0): FileHitItem[] {
  return Array.from({ length: count }, (_, i) =>
    fileHit(`星图${start + i}.md`),
  );
}

function hook() {
  return renderHook(
    ({ userId }: { userId: number }) =>
      useGlobalThreadSearch({ open: true, identity: { userId } }),
    { initialProps: { userId: 1 } },
  );
}

describe("useGlobalThreadSearch review regressions", () => {
  beforeEach(() => {
    warmup.mockResolvedValue(snapshot());
    status.mockResolvedValue(snapshot());
    search.mockReset();
  });

  afterEach(() => {
    vi.clearAllMocks();
    vi.useRealTimers();
  });

  it("clears the pending first page when the query is erased", async () => {
    search.mockImplementationOnce(() => new Promise(() => {}));
    const { result } = hook();
    await act(async () => {
      result.current.setQuery("星图");
      result.current.submitNow();
    });
    expect(result.current.loading).toBe(true);
    act(() => result.current.setQuery(""));
    expect(search.mock.calls[0][0].signal?.aborted).toBe(true);
    expect(result.current.loading).toBe(false);
    expect(result.current.loadingMore).toBe(false);
  });

  it("submits immediately without repeating the pending debounce", async () => {
    vi.useFakeTimers();
    search.mockResolvedValue(page([hit("now")]));
    const { result } = hook();
    await act(async () => {
      result.current.setQuery("星图");
      result.current.submitNow();
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(search).toHaveBeenCalledOnce();
    expect(result.current.conversations.items).toEqual([hit("now")]);
  });

  it("stops after one stale-page restart and allows a manual retry", async () => {
    const stale = { ...page([]), cursor_stale: true };
    search
      .mockResolvedValueOnce(stale)
      .mockResolvedValueOnce(stale)
      .mockResolvedValue(page([hit("ok")]));
    const { result } = hook();
    await act(async () => {
      result.current.setQuery("星图");
      result.current.submitNow();
    });
    expect(search).toHaveBeenCalledTimes(2);
    expect(result.current.loading).toBe(false);
    expect(result.current.error).toBeTruthy();
    await act(async () => result.current.retry());
    expect(result.current.conversations.items).toEqual([hit("ok")]);
  });

  it("keeps normal search available when recent conversations fail", async () => {
    vi.mocked(threadSearchApi.recent).mockRejectedValueOnce(
      new Error("unavailable"),
    );
    search.mockResolvedValueOnce(page([hit("ok")]));
    const { result } = hook();
    await act(async () => {
      result.current.restoreSnapshot({
        ...result.current.takeSnapshot(),
        query: "find",
      });
    });
    expect(result.current.recent).toEqual([]);
    expect(result.current.error).toBeNull();
    expect(result.current.warmupError).toBeNull();
    expect(result.current.conversations.items).toEqual([hit("ok")]);
  });

  it("fills the next page using remaining 12 of 20 and continues through empty scans", async () => {
    search
      .mockResolvedValueOnce(page(hits(20), "first"))
      .mockResolvedValueOnce(page(hits(8, 20), "second", true))
      .mockResolvedValueOnce(page([], "third", true))
      .mockResolvedValueOnce(page(hits(12, 28), "fourth"));
    const { result } = hook();
    act(() => {
      result.current.setQuery("find");
    });
    await waitFor(() => {
      expect(result.current.conversations.items).toHaveLength(20);
    });
    await act(async () => {
      await result.current.loadMoreConversations();
    });
    expect(search.mock.calls.map((call) => call[0].limit)).toEqual([
      20, 20, 12, 12,
    ]);
    expect(result.current.conversations.items).toHaveLength(40);
  });

  it("loads each tab for the same keyword and reuses complete pages, including empty results", async () => {
    search
      .mockResolvedValueOnce(page(hits(20), "c20"))
      .mockResolvedValueOnce(page(hits(20, 20), "c40"))
      .mockResolvedValueOnce(page([]));
    const { result } = hook();
    act(() => {
      result.current.setQuery(" 星图 ");
    });
    await waitFor(() =>
      expect(result.current.conversations.items).toHaveLength(20),
    );
    await act(async () => {
      await result.current.loadMoreConversations();
    });
    act(() => {
      result.current.setScrollTop(77);
    });
    await act(async () => {
      result.current.setScope("files");
    });
    expect(result.current.scrollTop).toBe(0);
    expect(result.current.files.loadedQuery).toBe("星图");
    await act(async () => {
      result.current.setScope("conversations");
    });
    expect(result.current.conversations.items).toHaveLength(40);
    expect(result.current.conversations.nextCursor).toBe("c40");
    await act(async () => {
      result.current.setScope("files");
    });
    expect(result.current.files.items).toEqual([]);
    expect(result.current.query).toBe(" 星图 ");
    expect(
      search.mock.calls.map(([{ scope, q, limit }]) => [scope, q, limit]),
    ).toEqual([
      ["conversations", "星图", 20],
      ["conversations", "星图", 20],
      ["files", "星图", 20],
    ]);
  });

  it("uses the pending keyword immediately and fetches conversations after starting on files", async () => {
    vi.useFakeTimers();
    search
      .mockResolvedValueOnce(page(fileHits(20)))
      .mockResolvedValueOnce(page(hits(2)));
    const { result } = hook();
    act(() => {
      result.current.setQuery("星图");
    });
    await act(async () => {
      result.current.setScope("files");
    });
    expect(result.current.files.items).toHaveLength(20);
    await act(async () => {
      result.current.setScope("conversations");
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(result.current.conversations.items).toHaveLength(2);
    expect(search.mock.calls.map(([{ scope, q }]) => [scope, q])).toEqual([
      ["files", "星图"],
      ["conversations", "星图"],
    ]);
  });

  it("keeps 25 distinct files, reuses the second page, and stops at the end", async () => {
    search
      .mockResolvedValueOnce(page(fileHits(20), "f20"))
      .mockResolvedValueOnce(page(fileHits(6, 19)))
      .mockResolvedValueOnce(page(hits(1)));
    const { result } = hook();
    act(() => {
      result.current.setScope("files");
    });
    expect(search).not.toHaveBeenCalled();
    act(() => {
      result.current.setQuery("星图");
    });
    await waitFor(() => expect(result.current.files.items).toHaveLength(20));
    await act(async () => {
      await result.current.loadMoreFiles();
    });
    expect(search.mock.calls[1][0]).toMatchObject({
      q: "星图",
      scope: "files",
      cursor: "f20",
      limit: 20,
    });
    expect(result.current.files.items).toEqual(fileHits(25));
    expect(result.current.files.nextCursor).toBeNull();
    await act(async () => {
      await result.current.loadMoreFiles();
    });
    await act(async () => {
      result.current.setScope("conversations");
    });
    await act(async () => {
      result.current.setScope("files");
    });
    expect(result.current.files.items).toHaveLength(25);
    expect(search).toHaveBeenCalledTimes(3);
  });

  it("retries file pagination, continues a partial scan, and stops a repeated cursor", async () => {
    search
      .mockResolvedValueOnce(page(fileHits(20), "f20"))
      .mockRejectedValueOnce(new Error("network"))
      .mockResolvedValueOnce(page(fileHits(3, 20), "f23", true))
      .mockResolvedValueOnce(page(fileHits(2, 23), "f23", true));
    const { result } = hook();
    act(() => {
      result.current.setQuery("星图");
    });
    await act(async () => {
      result.current.setScope("files");
    });
    await act(async () => {
      await result.current.loadMoreFiles();
    });
    expect(result.current.error).toBe("network");
    await act(async () => {
      result.current.retry();
    });
    expect(
      search.mock.calls.slice(1).map(([{ cursor, limit }]) => [cursor, limit]),
    ).toEqual([
      ["f20", 20],
      ["f20", 20],
      ["f23", 17],
    ]);
    expect(result.current.error).toBeNull();
    expect(result.current.files.items).toHaveLength(25);
    expect(result.current.files.nextCursor).toBeNull();
    expect(result.current.files.scanPending).toBe(false);
  });

  it("cancels an incomplete file scan and ignores its late response", async () => {
    let finish: ((response: SearchResponse) => void) | undefined;
    search
      .mockResolvedValueOnce(page(fileHits(1), "partial", true))
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      )
      .mockResolvedValueOnce(page(hits(1)))
      .mockResolvedValueOnce(page(fileHits(20), "complete"));
    const { result } = hook();
    act(() => {
      result.current.setQuery("星图");
    });
    await act(async () => {
      result.current.setScope("files");
    });
    expect(result.current.files.loadedQuery).toBeNull();
    await act(async () => {
      result.current.setScope("conversations");
    });
    expect(search.mock.calls[1][0].signal?.aborted).toBe(true);
    await act(async () => {
      result.current.setScope("files");
    });
    await act(async () => {
      finish?.(page(fileHits(1, 1)));
    });
    expect(result.current.files.items).toHaveLength(20);
    expect(result.current.files.nextCursor).toBe("complete");
    expect(result.current.loading).toBe(false);
  });

  it.each(["cursor", "epoch"])(
    "restarts file paging after a stale %s",
    async (reason) => {
      const epoch = reason === "epoch" ? 2 : 1;
      search
        .mockResolvedValueOnce(page(fileHits(20), "f20"))
        .mockResolvedValueOnce({
          ...page(fileHits(1, 20), null, false, epoch),
          cursor_stale: reason === "cursor",
        })
        .mockResolvedValueOnce(page(fileHits(1, 30), null, false, epoch));
      const { result } = hook();
      act(() => {
        result.current.setQuery("星图");
      });
      await act(async () => {
        result.current.setScope("files");
      });
      await act(async () => {
        await result.current.loadMoreFiles();
      });
      expect(search.mock.calls.map(([params]) => params.cursor)).toEqual([
        undefined,
        "f20",
        undefined,
      ]);
      expect(result.current.files.items).toEqual(fileHits(1, 30));
      expect(result.current.loadingMore).toBe(false);
    },
  );

  it("keeps both complete pages when the current tab is reselected during the third request", async () => {
    search
      .mockResolvedValueOnce(page(hits(20), "c20"))
      .mockResolvedValueOnce(page(hits(20, 20), "c40"))
      .mockImplementationOnce(() => new Promise(() => {}))
      .mockResolvedValue(page(hits(20), "c20"));
    const { result } = hook();
    await act(async () => {
      result.current.setQuery("星图");
      result.current.submitNow();
    });
    await act(async () => result.current.loadMoreConversations());
    await act(async () => {
      void result.current.loadMoreConversations();
      result.current.setScope("conversations");
    });
    expect(search.mock.calls[2][0].signal?.aborted).toBe(true);
    expect(search).toHaveBeenCalledTimes(3);
    expect(result.current.conversations.items).toHaveLength(40);
    expect(result.current.conversations.nextCursor).toBe("c40");
    expect(result.current.loadingMore).toBe(false);
  });

  it("aborts file pagination when returning to a cached tab and keeps the last complete cursor", async () => {
    let finish: ((response: SearchResponse) => void) | undefined;
    search
      .mockResolvedValueOnce(page(hits(1)))
      .mockResolvedValueOnce(page(fileHits(20), "f20"))
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      );
    const { result } = hook();
    act(() => {
      result.current.setQuery("星图");
    });
    await act(async () => {
      result.current.setScope("conversations");
    });
    await act(async () => {
      result.current.setScope("files");
    });
    act(() => {
      void result.current.loadMoreFiles();
    });
    expect(result.current.loadingMore).toBe(true);
    act(() => {
      result.current.setScope("conversations");
    });
    expect(search.mock.calls[2][0].signal?.aborted).toBe(true);
    expect(result.current.loadingMore).toBe(false);
    await act(async () => {
      finish?.(page(fileHits(5, 20)));
    });
    expect(result.current.files.items).toHaveLength(20);
    expect(result.current.files.nextCursor).toBe("f20");
    expect(search).toHaveBeenCalledTimes(3);
  });

  it("invalidates cached conversations without refreshing files when indexing advances", async () => {
    vi.useFakeTimers();
    warmup.mockResolvedValue(snapshot({ running: true, ready_threads: 1 }));
    status.mockResolvedValue(snapshot({ running: false, ready_threads: 2 }));
    search
      .mockResolvedValueOnce(page(hits(1)))
      .mockResolvedValueOnce(page([]))
      .mockResolvedValueOnce(page(hits(2)));
    const { result } = hook();
    act(() => {
      result.current.setQuery("星图");
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(result.current.conversations.items).toHaveLength(1);
    await act(async () => {
      result.current.setScope("files");
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SEARCH_STATUS_POLL_MS);
    });
    expect(result.current.conversations.loadedQuery).toBeNull();
    expect(search).toHaveBeenCalledTimes(2);
    await act(async () => {
      result.current.setScope("conversations");
    });
    expect(result.current.conversations.items).toHaveLength(2);
    expect(search.mock.calls.map(([params]) => params.scope)).toEqual([
      "conversations",
      "files",
      "conversations",
    ]);
  });

  it.each(["conversations", "files"] as const)(
    "refetches %s when reselected before an invalidation renders",
    async (scope) => {
      search.mockResolvedValue(page([]));
      const { result } = hook();
      await act(async () => {
        result.current.restoreSnapshot({
          ...result.current.takeSnapshot(),
          query: "find",
          scope,
        });
      });
      expect(result.current[scope].loadedQuery).toBe("find");
      await act(async () => {
        result.current.submitNow();
        result.current.setScope(scope);
      });
      expect(search.mock.calls[1][0].signal?.aborted).toBe(true);
      expect(search).toHaveBeenCalledTimes(3);
      expect(search.mock.calls[2][0]).toMatchObject({ q: "find", scope });
      expect(result.current[scope].loadedQuery).toBe("find");
    },
  );

  it("uses the restored keyword when switching tabs before the next render", async () => {
    search.mockResolvedValue(page([]));
    const { result } = hook();
    act(() => {
      result.current.setQuery("old");
    });
    await act(async () => {
      result.current.restoreSnapshot({
        ...result.current.takeSnapshot(),
        query: "  restored  ",
      });
      expect(result.current.takeSnapshot().query).toBe("restored");
      result.current.setScope("files");
    });
    expect(result.current.query).toBe("  restored  ");
    expect(result.current.files.loadedQuery).toBe("restored");
    expect(search.mock.calls[1][0]).toMatchObject({
      q: "restored",
      scope: "files",
    });
  });

  it("does not reuse a tab cleared in the same event by restoring the same keyword", async () => {
    search
      .mockResolvedValueOnce(page(fileHits(1)))
      .mockResolvedValueOnce(page([]))
      .mockResolvedValueOnce(page(fileHits(2)));
    const { result } = hook();
    await act(async () => {
      result.current.setQuery("星图");
      result.current.setScope("files");
    });
    const snapshot = result.current.takeSnapshot();
    await act(async () => {
      result.current.restoreSnapshot({ ...snapshot, scope: "conversations" });
      result.current.setScope("files");
    });
    expect(result.current.files.items).toEqual(fileHits(2));
  });

  it.each(["experts", "all", "obsolete"])(
    "restores the %s snapshot scope as conversations",
    async (legacyScope) => {
      search.mockResolvedValue(page(hits(2)));
      const { result } = hook();
      await act(async () => {
        result.current.restoreSnapshot({
          ...result.current.takeSnapshot(),
          scope: legacyScope as never,
          query: "星图",
        });
      });
      expect(result.current.scope).toBe("conversations");
      expect(search.mock.calls[0][0].scope).toBe("conversations");
    },
  );

  it("discards old identity responses even if the network ignores cancellation", async () => {
    let fire: ((value: SearchResponse) => void) | undefined;
    search.mockImplementationOnce(
      () =>
        new Promise<SearchResponse>((resolve) => {
          fire = resolve;
        }),
    );
    const { result, rerender } = hook();
    act(() => {
      result.current.setQuery("old");
    });
    await waitFor(() => {
      expect(fire).toBeDefined();
    });
    rerender({ userId: 2 });
    await act(async () => {
      fire?.(page([hit("private-from-user-1")]));
    });
    expect(result.current.conversations.items).toHaveLength(0);
  });

  it("never mixes pages when the build epoch changes mid-load", async () => {
    search
      .mockResolvedValueOnce(page(hits(20), "first"))
      .mockResolvedValueOnce(page([hit("new")], null, false, 2))
      .mockResolvedValue(page([hit("new")]));
    const { result } = hook();
    act(() => {
      result.current.setQuery("find");
    });
    await waitFor(() => {
      expect(result.current.conversations.items).toHaveLength(20);
    });
    await act(async () => {
      await result.current.loadMoreConversations();
    });
    expect(
      result.current.conversations.items.map((item) => item.thread_id),
    ).toEqual(["new"]);
  });

  it("refreshes from a consistent second-round build_epoch without keeping old hits", async () => {
    warmup.mockResolvedValue(snapshot({ running: true, ready_threads: 1 }));
    status.mockResolvedValue(
      snapshot({ running: true, ready_threads: 1, build_epoch: 1 }),
    );
    search.mockResolvedValueOnce(page(hits(20), "first"));
    const { result } = hook();
    act(() => {
      result.current.setQuery("find");
    });
    await waitFor(() => {
      expect(result.current.conversations.items).toHaveLength(20);
    });
    status.mockResolvedValue(
      snapshot({ running: false, ready_threads: 2, build_epoch: 2 }),
    );
    search.mockResolvedValue({
      ...page([hit("epoch-2")]),
      build_epoch: 2,
    });
    await waitFor(
      () => {
        expect(
          result.current.conversations.items.map((item) => item.thread_id),
        ).toEqual(["epoch-2"]);
      },
      { timeout: 5000 },
    );
    expect(result.current.buildEpoch).toBe(2);
  });

  it("fills a short files page up to the normal page size of 20", async () => {
    search
      .mockResolvedValueOnce(
        page([fileHit("a.md"), fileHit("b.md")], "f1", true),
      )
      .mockResolvedValueOnce(page([fileHit("c.md")]));
    const { result } = hook();
    act(() => {
      result.current.setScope("files");
    });
    act(() => {
      result.current.setQuery("find");
    });
    await waitFor(() => {
      expect(result.current.files.items).toHaveLength(3);
    });
    expect(search.mock.calls[1][0]).toMatchObject({
      limit: 18,
      scope: "files",
      cursor: "f1",
    });
  });

  it("does not let progress polling collapse an in-progress second page", async () => {
    warmup.mockResolvedValue(snapshot({ running: true, ready_threads: 1 }));
    status.mockResolvedValue(
      snapshot({ running: true, ready_threads: 1, build_epoch: 1 }),
    );
    search
      .mockResolvedValueOnce(page(hits(20), "first"))
      .mockResolvedValueOnce(page(hits(20, 20), "second"));
    const { result } = hook();
    act(() => {
      result.current.setQuery("find");
    });
    await waitFor(() => {
      expect(result.current.conversations.items).toHaveLength(20);
    });
    await act(async () => {
      await result.current.loadMoreConversations();
    });
    expect(result.current.conversations.items).toHaveLength(40);
    status.mockResolvedValue(
      snapshot({ running: true, ready_threads: 2, build_epoch: 1 }),
    );
    search.mockResolvedValue(page(hits(20), "first"));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 2100));
    });
    expect(result.current.conversations.items).toHaveLength(40);
  });

  it("keeps title and distinct message hits from one thread while deduplicating pages", async () => {
    const title = { ...hit("t1"), anchor_key: null, msg_seq: null };
    const messages = Array.from({ length: 19 }, (_, i) => hit("t1", i + 1));
    const next = hit("t1", 20);
    const sameAnchor = { ...next, msg_seq: 21 };
    const otherAnchor = { ...next, anchor_key: "msg:other" };
    const otherThread = { ...next, thread_id: "t2" };
    search
      .mockResolvedValueOnce(page([title, ...messages], "c20"))
      .mockResolvedValueOnce(
        page([title, messages[18], next, next], "c21", true),
      )
      .mockResolvedValueOnce(page([sameAnchor, otherAnchor, otherThread]));
    const { result } = hook();
    await act(async () => {
      result.current.restoreSnapshot({
        ...result.current.takeSnapshot(),
        query: "find",
      });
    });
    expect(result.current.conversations.items).toEqual([title, ...messages]);
    await act(async () => {
      await result.current.loadMoreConversations();
    });
    expect(result.current.conversations.items).toEqual([
      title,
      ...messages,
      next,
      sameAnchor,
      otherAnchor,
      otherThread,
    ]);
    expect(result.current.conversations.nextCursor).toBeNull();
    expect(
      search.mock.calls.map(([{ cursor, limit }]) => [cursor, limit]),
    ).toEqual([
      [undefined, 20],
      ["c20", 20],
      ["c21", 19],
    ]);
    expect(
      search.mock.calls.every(([params]) => params.thread_id == null),
    ).toBe(true);
  });

  it("retries the last successful cursor after a load-more failure", async () => {
    search
      .mockResolvedValueOnce(page(hits(20), "first"))
      .mockRejectedValueOnce(new Error("network"))
      .mockResolvedValueOnce(page(hits(20, 20), "second"));
    const { result } = hook();
    act(() => {
      result.current.setQuery("find");
    });
    await waitFor(() => {
      expect(result.current.conversations.items).toHaveLength(20);
    });
    await act(async () => {
      await result.current.loadMoreConversations();
    });
    expect(result.current.conversations.items).toHaveLength(20);
    expect(result.current.conversations.nextCursor).toBe("first");
    await act(async () => {
      result.current.retry();
    });
    await waitFor(() => {
      expect(result.current.conversations.items).toHaveLength(40);
    });
    expect(search.mock.calls[2]?.[0].cursor).toBe("first");
  });

  it("searches the new query after restoring the same snapshot query", async () => {
    search.mockImplementation(async (params) =>
      page(params.q === "分批查找" ? [hit("batch")] : [hit("star")]),
    );
    const { result, rerender } = renderHook(
      ({ open }: { open: boolean }) =>
        useGlobalThreadSearch({ open, identity: { userId: 1 } }),
      { initialProps: { open: true } },
    );
    act(() => {
      result.current.setQuery("星图");
    });
    await waitFor(() => {
      expect(result.current.conversations.items[0]?.thread_id).toBe("star");
    });
    const snapshot = result.current.takeSnapshot();
    rerender({ open: false });
    rerender({ open: true });
    act(() => {
      result.current.restoreSnapshot(snapshot);
    });
    await waitFor(() => {
      expect(result.current.query).toBe("星图");
    });
    search.mockClear();
    act(() => {
      result.current.setQuery("分批查找");
    });
    expect(result.current.conversations.items).toEqual([]);
    await waitFor(() => {
      expect(search.mock.calls.some((call) => call[0].q === "分批查找")).toBe(
        true,
      );
    });
    expect(search.mock.calls.every((call) => call[0].q === "分批查找")).toBe(
      true,
    );
    await waitFor(() => {
      expect(result.current.conversations.items[0]?.thread_id).toBe("batch");
    });
  });
});
