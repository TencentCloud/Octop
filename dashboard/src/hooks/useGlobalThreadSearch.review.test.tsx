import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  threadSearchApi,
  type ConversationGroupItem,
  type ConversationHitItem,
  type FileHitItem,
  type SearchResponse,
  type SearchStatusSnapshot,
} from "../api/modules/threadSearch";
import { useGlobalThreadSearch } from "./useGlobalThreadSearch";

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

function allPage(
  items: ConversationGroupItem[],
  next_cursor: string | null = null,
  files: FileHitItem[] = [],
  filesPending = false,
  filesCursor: string | null = null,
): SearchResponse {
  return {
    ...page([]),
    conversations: {
      items,
      next_cursor,
      scan_pending: false,
      truncated: false,
      single_char_title_only: false,
      cursor_stale: false,
    },
    files: {
      items: files,
      next_cursor: filesCursor,
      scan_pending: filesPending,
      truncated: false,
      cursor_stale: false,
    },
    experts: [],
  };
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
      .mockResolvedValueOnce(allPage(groups(20), "first"))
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

  it("does not re-run page 1 when switching a populated All to Conversations", async () => {
    search
      .mockResolvedValueOnce(allPage(groups(20), "first"))
      .mockResolvedValueOnce(page(groups(1)));
    const { result } = hook();
    act(() => {
      result.current.setQuery("find");
    });
    await waitFor(() => {
      expect(result.current.conversations.items).toHaveLength(20);
    });
    act(() => {
      result.current.setScope("conversations");
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 360));
    });
    expect(result.current.conversations.items).toHaveLength(20);
    expect(search.mock.calls).toHaveLength(1);
    expect(result.current.conversations.nextCursor).toBe("first");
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
      fire?.(allPage([group("private-from-user-1")]));
    });
    expect(result.current.conversations.items).toHaveLength(0);
  });

  it("never mixes pages when the build epoch changes mid-load", async () => {
    search
      .mockResolvedValueOnce(allPage(groups(20), "first"))
      .mockResolvedValueOnce(page([group("new")], null, false, 2))
      .mockResolvedValue(allPage([group("new")]));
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
    search.mockResolvedValueOnce(allPage(groups(20), "first"));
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
      ...allPage([group("epoch-2")]),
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

  it("fills All files only up to the first-screen limit of 5", async () => {
    search
      .mockResolvedValueOnce(
        allPage(
          groups(1),
          null,
          [fileHit("a.md"), fileHit("b.md")],
          true,
          "f1",
        ),
      )
      .mockResolvedValueOnce(
        page([fileHit("c.md"), fileHit("d.md"), fileHit("e.md")], "f2"),
      );
    const { result } = hook();
    act(() => {
      result.current.setQuery("find");
    });
    await waitFor(() => {
      expect(result.current.files.items).toHaveLength(5);
    });
    expect(search.mock.calls[1]?.[0].limit).toBe(3);
    expect(search.mock.calls[1]?.[0].scope).toBe("files");
  });

  it("does not let progress polling collapse an in-progress second page", async () => {
    warmup.mockResolvedValue(snapshot({ running: true, ready_threads: 1 }));
    status.mockResolvedValue(
      snapshot({ running: true, ready_threads: 1, build_epoch: 1 }),
    );
    search
      .mockResolvedValueOnce(allPage(groups(20), "first"))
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
    search.mockResolvedValue(allPage(groups(20), "first"));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 2100));
    });
    expect(result.current.conversations.items).toHaveLength(40);
  });

  it("pages expanded thread hits without loading ordinary conversation groups", async () => {
    search
      .mockResolvedValueOnce(allPage(groups(1), "first"))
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
  });

  it("retries the last successful cursor after a load-more failure", async () => {
    search
      .mockResolvedValueOnce(allPage(groups(20), "first"))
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
      allPage(params.q === "分批查找" ? [group("batch")] : [group("star")]),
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
