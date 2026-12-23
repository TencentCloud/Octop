import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  threadSearchApi,
  type ConversationGroupItem,
  type ConversationHitItem,
  type FileHitItem,
  type ExpertHitItem,
  type SearchResponse,
  type SearchStatusSnapshot,
} from "../api/modules/threadSearch";
import {
  SEARCH_STATUS_POLL_MS,
  useGlobalThreadSearch,
} from "./useGlobalThreadSearch";

vi.mock("../api/modules/threadSearch", async (importOriginal) => {
  const actual = await importOriginal<
    typeof import("../api/modules/threadSearch")
  >();
  return {
    ...actual,
    threadSearchApi: {
      warmup: vi.fn(),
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

function group(id: string): ConversationGroupItem {
  return {
    thread_id: id,
    agent_id: "agt",
    title: id,
    last_active: 1,
    hit_count: 1,
    best_hit: {
      thread_id: id,
      agent_id: "agt",
      title: id,
      snippet: id,
      highlights: [],
      msg_seq: 1,
      anchor_key: `msg:${id}`,
      last_active: 1,
      generation: 1,
    },
  };
}

function hit(id: string, seq: number): ConversationHitItem {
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

function groups(count: number, start = 0): ConversationGroupItem[] {
  return Array.from({ length: count }, (_, index) =>
    group(`t${index + start}`),
  );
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

function experts(count: number, start = 0): ExpertHitItem[] {
  return Array.from({ length: count }, (_, i) => ({
    agent_id: "e" + (start + i),
    name: "星图" + (start + i),
    description: null,
    name_highlights: [{ start: 0, end: 2 }],
    description_highlights: [],
  }));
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

  it("fills the next page using remaining 12 of 20 and continues through empty scans", async () => {
    search
      .mockResolvedValueOnce(page(groups(20), "first"))
      .mockResolvedValueOnce(page(groups(8, 20), "second", true))
      .mockResolvedValueOnce(page([], "third", true))
      .mockResolvedValueOnce(page(groups(12, 28), "fourth"));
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
      .mockResolvedValueOnce(page(groups(20), "c20"))
      .mockResolvedValueOnce(page(groups(20, 20), "c40"))
      .mockResolvedValueOnce(page(experts(20), "e20"))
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
      result.current.setScope("experts");
    });
    expect(result.current.scrollTop).toBe(0);
    expect(result.current.experts.items).toHaveLength(20);
    await act(async () => {
      result.current.setScope("files");
    });
    expect(result.current.files.loadedQuery).toBe("星图");
    await act(async () => {
      result.current.setScope("conversations");
    });
    expect(result.current.conversations.items).toHaveLength(40);
    expect(result.current.conversations.nextCursor).toBe("c40");
    await act(async () => {
      result.current.setScope("files");
    });
    await act(async () => {
      result.current.setScope("experts");
    });
    expect(result.current.experts.nextCursor).toBe("e20");
    expect(result.current.query).toBe(" 星图 ");
    expect(
      search.mock.calls.map(([{ scope, q, limit }]) => [scope, q, limit]),
    ).toEqual([
      ["conversations", "星图", 20],
      ["conversations", "星图", 20],
      ["experts", "星图", 20],
      ["files", "星图", 20],
    ]);
  });

  it("uses the pending keyword immediately and fetches conversations after starting on experts", async () => {
    vi.useFakeTimers();
    search
      .mockResolvedValueOnce(page(experts(20)))
      .mockResolvedValueOnce(page(groups(2)));
    const { result } = hook();
    act(() => {
      result.current.setQuery("星图");
    });
    await act(async () => {
      result.current.setScope("experts");
    });
    expect(result.current.experts.items).toHaveLength(20);
    await act(async () => {
      result.current.setScope("conversations");
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(result.current.conversations.items).toHaveLength(2);
    expect(search.mock.calls.map(([{ scope, q }]) => [scope, q])).toEqual([
      ["experts", "星图"],
      ["conversations", "星图"],
    ]);
  });

  it("keeps 25 distinct experts, reuses the second page, and stops at the end", async () => {
    search
      .mockResolvedValueOnce(page(experts(20), "e20"))
      .mockResolvedValueOnce(page(experts(6, 19)))
      .mockResolvedValueOnce(page(groups(1)));
    const { result } = hook();
    act(() => {
      result.current.setScope("experts");
    });
    expect(search).not.toHaveBeenCalled();
    act(() => {
      result.current.setQuery("星图");
    });
    await waitFor(() => expect(result.current.experts.items).toHaveLength(20));
    await act(async () => {
      await result.current.loadMoreExperts();
    });
    expect(search.mock.calls[1][0]).toMatchObject({
      q: "星图",
      scope: "experts",
      cursor: "e20",
      limit: 20,
    });
    expect(result.current.experts.items).toEqual(experts(25));
    expect(result.current.experts.nextCursor).toBeNull();
    await act(async () => {
      await result.current.loadMoreExperts();
    });
    await act(async () => {
      result.current.setScope("conversations");
    });
    await act(async () => {
      result.current.setScope("experts");
    });
    expect(result.current.experts.items).toHaveLength(25);
    expect(search).toHaveBeenCalledTimes(3);
  });

  it("retries expert pagination, continues a partial scan, and stops a repeated cursor", async () => {
    search
      .mockResolvedValueOnce(page(experts(20), "e20"))
      .mockRejectedValueOnce(new Error("network"))
      .mockResolvedValueOnce(page(experts(3, 20), "e23", true))
      .mockResolvedValueOnce(page(experts(2, 23), "e23", true));
    const { result } = hook();
    act(() => {
      result.current.setQuery("星图");
    });
    await act(async () => {
      result.current.setScope("experts");
    });
    await act(async () => {
      await result.current.loadMoreExperts();
    });
    expect(result.current.error).toBe("network");
    await act(async () => {
      result.current.retry();
    });
    expect(
      search.mock.calls.slice(1).map(([{ cursor, limit }]) => [cursor, limit]),
    ).toEqual([
      ["e20", 20],
      ["e20", 20],
      ["e23", 17],
    ]);
    expect(result.current.error).toBeNull();
    expect(result.current.experts.items).toHaveLength(25);
    expect(result.current.experts.nextCursor).toBeNull();
    expect(result.current.experts.scanPending).toBe(false);
  });

  it("cancels an incomplete expert scan and ignores its late response", async () => {
    let finish: ((response: SearchResponse) => void) | undefined;
    search
      .mockResolvedValueOnce(page(experts(1), "partial", true))
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      )
      .mockResolvedValueOnce(page(groups(1)))
      .mockResolvedValueOnce(page(experts(20), "complete"));
    const { result } = hook();
    act(() => {
      result.current.setQuery("星图");
    });
    await act(async () => {
      result.current.setScope("experts");
    });
    expect(result.current.experts.loadedQuery).toBeNull();
    await act(async () => {
      result.current.setScope("conversations");
    });
    expect(search.mock.calls[1][0].signal?.aborted).toBe(true);
    await act(async () => {
      result.current.setScope("experts");
    });
    await act(async () => {
      finish?.(page(experts(1, 1)));
    });
    expect(result.current.experts.items).toHaveLength(20);
    expect(result.current.experts.nextCursor).toBe("complete");
    expect(result.current.loading).toBe(false);
  });

  it.each(["cursor", "epoch"])(
    "restarts expert paging after a stale %s",
    async (reason) => {
      const epoch = reason === "epoch" ? 2 : 1;
      search
        .mockResolvedValueOnce(page(experts(20), "e20"))
        .mockResolvedValueOnce({
          ...page(experts(1, 20), null, false, epoch),
          cursor_stale: reason === "cursor",
        })
        .mockResolvedValueOnce(page(experts(1, 30), null, false, epoch));
      const { result } = hook();
      act(() => {
        result.current.setQuery("星图");
      });
      await act(async () => {
        result.current.setScope("experts");
      });
      await act(async () => {
        await result.current.loadMoreExperts();
      });
      expect(search.mock.calls.map(([params]) => params.cursor)).toEqual([
        undefined,
        "e20",
        undefined,
      ]);
      expect(result.current.experts.items).toEqual(experts(1, 30));
      expect(result.current.loadingMore).toBe(false);
    },
  );

  it("aborts expert pagination when returning to a cached tab and keeps the last complete cursor", async () => {
    let finish: ((response: SearchResponse) => void) | undefined;
    search
      .mockResolvedValueOnce(page(groups(1)))
      .mockResolvedValueOnce(page(experts(20), "e20"))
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
      result.current.setScope("experts");
    });
    act(() => {
      void result.current.loadMoreExperts();
    });
    expect(result.current.loadingMore).toBe(true);
    act(() => {
      result.current.setScope("conversations");
    });
    expect(search.mock.calls[2][0].signal?.aborted).toBe(true);
    expect(result.current.loadingMore).toBe(false);
    await act(async () => {
      finish?.(page(experts(5, 20)));
    });
    expect(result.current.experts.items).toHaveLength(20);
    expect(result.current.experts.nextCursor).toBe("e20");
    expect(search).toHaveBeenCalledTimes(3);
  });

  it.each(["experts", "files"] as const)(
    "invalidates cached conversations without refreshing %s when indexing advances",
    async (scope) => {
      vi.useFakeTimers();
      warmup.mockResolvedValue(snapshot({ running: true, ready_threads: 1 }));
      status.mockResolvedValue(snapshot({ running: false, ready_threads: 2 }));
      search
        .mockResolvedValueOnce(page(groups(1)))
        .mockResolvedValueOnce(page([]))
        .mockResolvedValueOnce(page(groups(2)));
      const { result } = hook();
      act(() => {
        result.current.setQuery("星图");
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(500);
      });
      expect(result.current.conversations.items).toHaveLength(1);
      await act(async () => {
        result.current.setScope(scope);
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
        scope,
        "conversations",
      ]);
    },
  );

  it.each(["conversations", "files", "experts"] as const)(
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

  it("uses conversations for unknown snapshot scopes", async () => {
    search.mockResolvedValue(page(groups(2)));
    const { result } = hook();
    await act(async () => {
      result.current.restoreSnapshot({
        ...result.current.takeSnapshot(),
        scope: "obsolete" as never,
        query: "星图",
      });
    });
    expect(result.current.scope).toBe("conversations");
    expect(search.mock.calls[0][0].scope).toBe("conversations");
  });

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
      fire?.(page([group("private-from-user-1")]));
    });
    expect(result.current.conversations.items).toHaveLength(0);
  });

  it("never mixes pages when the build epoch changes mid-load", async () => {
    search
      .mockResolvedValueOnce(page(groups(20), "first"))
      .mockResolvedValueOnce(page([group("new")], null, false, 2))
      .mockResolvedValue(page([group("new")]));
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
    search.mockResolvedValueOnce(page(groups(20), "first"));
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
      ...page([group("epoch-2")]),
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
      .mockResolvedValueOnce(page(groups(20), "first"))
      .mockResolvedValueOnce(page(groups(20, 20), "second"));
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
    search.mockResolvedValue(page(groups(20), "first"));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 2100));
    });
    expect(result.current.conversations.items).toHaveLength(40);
  });

  it.each(["back button", "conversations tab"])(
    "loads missing groups when leaving a restored thread via the %s",
    async (action) => {
      search
        .mockResolvedValueOnce(page([hit("t1", 1)]))
        .mockResolvedValueOnce(page([group("t1")]));
      const { result } = hook();
      await act(async () => {
        result.current.restoreSnapshot({
          ...result.current.takeSnapshot(),
          query: "foo",
          expandedThreadId: "t1",
        });
      });
      expect(result.current.expanded?.threadId).toBe("t1");
      expect(result.current.conversations.loadedQuery).toBeNull();
      await act(async () => {
        if (action === "back button") result.current.collapseThread();
        else result.current.setScope("conversations");
      });
      expect(result.current.expanded).toBeNull();
      expect(result.current.expandedThreadId).toBeNull();
      expect(result.current.conversations.items).toEqual([group("t1")]);
      expect(
        search.mock.calls.map(([{ q, scope, thread_id }]) => [
          q,
          scope,
          thread_id,
        ]),
      ).toEqual([
        ["foo", "conversations", "t1"],
        ["foo", "conversations", null],
      ]);
    },
  );

  it("pages expanded thread hits without loading ordinary conversation groups", async () => {
    search
      .mockResolvedValueOnce(page(groups(1), "first"))
      .mockResolvedValueOnce(page([hit("t0", 1)], "e1", true))
      .mockResolvedValueOnce(page([], "e2", true))
      .mockResolvedValueOnce(page([hit("t0", 2), hit("t0", 3)], "e3"));
    const { result } = hook();
    act(() => {
      result.current.setQuery("find");
    });
    await waitFor(() => {
      expect(result.current.conversations.items).toHaveLength(1);
    });
    await act(async () => {
      await result.current.expandThread("t0");
    });
    await waitFor(() => {
      expect(result.current.expanded?.items).toHaveLength(3);
    });
    expect(
      search.mock.calls.slice(1).every((call) => call[0].thread_id === "t0"),
    ).toBe(true);
    expect(result.current.expanded?.nextCursor).toBe("e3");
    act(() => {
      result.current.setScope("conversations");
    });
    expect(result.current.expanded).toBeNull();
    expect(result.current.conversations.nextCursor).toBe("first");
    expect(search).toHaveBeenCalledTimes(4);
  });

  it("retries the last successful cursor after a load-more failure", async () => {
    search
      .mockResolvedValueOnce(page(groups(20), "first"))
      .mockRejectedValueOnce(new Error("network"))
      .mockResolvedValueOnce(page(groups(20, 20), "second"));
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
      page(params.q === "分批查找" ? [group("batch")] : [group("star")]),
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
