import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { threadSearchApi } from "../api/modules/threadSearch";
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
const recent = vi.mocked(threadSearchApi.recent);
const status = vi.mocked(threadSearchApi.status);

function snapshot(
  partial: Partial<Awaited<ReturnType<typeof threadSearchApi.warmup>>> = {},
) {
  return {
    activated: true,
    state: "complete" as const,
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

function hit(id: string) {
  return {
    thread_id: id,
    agent_id: "agt",
    title: id,
    snippet: id,
    highlights: [],
    msg_seq: 1,
    anchor_key: `msg:${id}`,
    last_active: 1,
    generation: 1,
  };
}

describe("useGlobalThreadSearch", () => {
  beforeEach(() => {
    warmup.mockResolvedValue(snapshot());
    status.mockResolvedValue(snapshot());
    search.mockReset();
  });

  afterEach(() => {
    vi.clearAllMocks();
    vi.useRealTimers();
  });

  it("opens on conversations and warms up without searching an empty keyword", async () => {
    const { result } = renderHook(() =>
      useGlobalThreadSearch({
        open: true,
        identity: { userId: 1 },
      }),
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(warmup).toHaveBeenCalled();
    expect(recent).toHaveBeenCalledTimes(1);
    expect(result.current.scope).toBe("conversations");
    expect(search).not.toHaveBeenCalled();
  });

  it("waits a full interval after slow status requests and discards polls on switch or close", async () => {
    vi.useFakeTimers();
    const interval = SEARCH_STATUS_POLL_MS;
    const advance = (ms: number) =>
      act(async () => {
        await vi.advanceTimersByTimeAsync(ms);
      });
    warmup.mockResolvedValue(snapshot({ running: true, ready_threads: 0 }));
    status.mockImplementation(async () => {
      // The transport may still resolve after cancellation.
      await new Promise((resolve) => setTimeout(resolve, interval + 100));
      return snapshot({ running: true, ready_threads: 1 });
    });
    const { result, rerender } = renderHook(
      ({ open, userId }) =>
        useGlobalThreadSearch({ open, identity: { userId } }),
      { initialProps: { open: true, userId: 1 } },
    );
    await advance(0);
    await advance(interval * 2);
    expect(status).toHaveBeenCalledTimes(1);
    expect(status.mock.calls[0][0]?.signal?.aborted).toBe(false);
    await advance(100);
    expect(result.current.progress).toBe(50);
    await advance(interval - 1);
    expect(status).toHaveBeenCalledTimes(1);
    await advance(1);
    expect(status).toHaveBeenCalledTimes(2);

    rerender({ open: true, userId: 2 });
    expect(status.mock.calls[1][0]?.signal?.aborted).toBe(true);
    await advance(0);
    await advance(interval + 100);
    expect(result.current.progress).toBe(0);
    expect(status).toHaveBeenCalledTimes(3);
    rerender({ open: false, userId: 2 });
    expect(status.mock.calls[2][0]?.signal?.aborted).toBe(true);
    await advance(interval * 3);
    expect(status).toHaveBeenCalledTimes(3);
  });

  it("loads recent conversations only while open and aborts on close or identity change", async () => {
    let resolveOld!: (value: { items: ReturnType<typeof hit>[] }) => void;
    recent
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveOld = resolve;
          }),
      )
      .mockResolvedValueOnce({ items: [hit("new")] });
    const { result, rerender } = renderHook(
      ({ open, userId }) =>
        useGlobalThreadSearch({
          open,
          identity: { userId, agentId: "agent", asUser: 99 },
        }),
      { initialProps: { open: false, userId: 1 } },
    );
    expect(recent).not.toHaveBeenCalled();
    rerender({ open: true, userId: 1 });
    expect(recent).toHaveBeenCalledWith(
      expect.objectContaining({ agent_id: "agent", as_user: 99 }),
    );
    rerender({ open: true, userId: 2 });
    expect(recent.mock.calls[0][0]?.signal?.aborted).toBe(true);
    await waitFor(() => expect(result.current.recent).toEqual([hit("new")]));
    await act(async () => {
      resolveOld({ items: [hit("old")] });
    });
    expect(result.current.recent).toEqual([hit("new")]);
    rerender({ open: false, userId: 2 });
    expect(recent.mock.calls[1][0]?.signal?.aborted).toBe(true);
    expect(result.current.recent).toEqual([]);
    expect(recent).toHaveBeenCalledTimes(2);
  });

  it("never renders another identity's recent titles while switching users", async () => {
    recent.mockResolvedValueOnce({ items: [hit("private")] });
    const seen: string[] = [];
    const { result, rerender } = renderHook(
      (userId: number) => {
        const api = useGlobalThreadSearch({ open: true, identity: { userId } });
        if (userId === 2)
          seen.push(...api.recent.map((item) => item.thread_id));
        return api;
      },
      { initialProps: 1 },
    );
    await waitFor(() =>
      expect(result.current.recent).toEqual([hit("private")]),
    );
    await act(async () => rerender(2));
    expect(seen).toEqual([]);
  });

  it("fills a short first page while scan_pending stays true", async () => {
    search
      .mockResolvedValueOnce({
        items: [],
        next_cursor: "c1",
        scan_pending: true,
        index_state: "complete",
        build_epoch: 1,
        truncated: false,
        single_char_title_only: false,
        cursor_stale: false,
      })
      .mockResolvedValueOnce({
        items: [hit("t-501")],
        next_cursor: null,
        scan_pending: false,
        index_state: "complete",
        build_epoch: 1,
        truncated: false,
        single_char_title_only: false,
        cursor_stale: false,
      });

    const { result } = renderHook(() =>
      useGlobalThreadSearch({
        open: true,
        identity: { userId: 1 },
      }),
    );
    act(() => {
      result.current.setQuery("灰度回滚");
    });
    await waitFor(() => {
      expect(
        result.current.conversations.items.map((item) => item.anchor_key),
      ).toEqual(["msg:t-501"]);
    });
    expect(result.current.scope).toBe("conversations");
    expect(search.mock.calls.map(([params]) => params.scope)).toEqual([
      "conversations",
      "conversations",
    ]);
    expect(search.mock.calls[1][0].limit).toBe(20);
  });

  it("stops auto-fill when the cursor does not advance", async () => {
    search.mockResolvedValue({
      items: [],
      next_cursor: "stuck",
      scan_pending: true,
      index_state: "complete",
      build_epoch: 1,
      truncated: false,
      single_char_title_only: false,
      cursor_stale: false,
    });
    const { result } = renderHook(() =>
      useGlobalThreadSearch({
        open: true,
        identity: { userId: 1 },
      }),
    );
    act(() => {
      result.current.setQuery("灰度");
    });
    await waitFor(() => {
      expect(search.mock.calls.length).toBeGreaterThan(0);
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(search).toHaveBeenCalledTimes(2);
    expect(result.current.conversations.nextCursor).toBeNull();
  });
});
