import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { threadSearchApi } from "../api/modules/threadSearch";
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

function group(id: string) {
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

describe("useGlobalThreadSearch", () => {
  beforeEach(() => {
    warmup.mockResolvedValue(snapshot());
    status.mockResolvedValue(snapshot());
    search.mockReset();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("warms up when the panel opens", async () => {
    renderHook(() =>
      useGlobalThreadSearch({
        open: true,
        identity: { userId: 1 },
      }),
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(warmup).toHaveBeenCalled();
  });

  it("fills a short first page while scan_pending stays true", async () => {
    search
      .mockResolvedValueOnce({
        items: [],
        next_cursor: null,
        scan_pending: false,
        index_state: "complete",
        build_epoch: 1,
        truncated: false,
        single_char_title_only: false,
        cursor_stale: false,
        experts: [],
        files: {
          items: [],
          next_cursor: null,
          scan_pending: false,
          truncated: false,
          cursor_stale: false,
        },
        conversations: {
          items: [],
          next_cursor: "c1",
          scan_pending: true,
          truncated: false,
          single_char_title_only: false,
          cursor_stale: false,
        },
      })
      .mockResolvedValueOnce({
        items: [group("t-501")],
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
        result.current.conversations.items.map((item) => item.thread_id),
      ).toEqual(["t-501"]);
    });
    expect(search.mock.calls.length).toBeGreaterThanOrEqual(2);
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
      conversations: {
        items: [],
        next_cursor: "stuck",
        scan_pending: true,
        truncated: false,
        single_char_title_only: false,
        cursor_stale: false,
      },
      files: {
        items: [],
        next_cursor: null,
        scan_pending: false,
        truncated: false,
        cursor_stale: false,
      },
      experts: [],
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
    expect(search.mock.calls.length).toBeLessThan(6);
  });
});
