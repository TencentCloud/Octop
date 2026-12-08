import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ApiResponseError } from "../../../api/responseError";
import * as threads from "../../../api/modules/octopThreads";
import * as store from "./chatStore";
import { useChat } from "./useChat";

const threadId = "diag-history-thread";
const page = { thread_id: threadId, messages: [], has_more: false };
const prefix = "[chat-history] load failed";

function setup() {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(store, "attachThread").mockResolvedValue();
  const history = vi
    .spyOn(threads.octopThreadsApi, "history")
    .mockResolvedValue(page);
  const hook = renderHook(({ id }) => useChat(id, "agent"), {
    initialProps: { id: threadId },
  });
  const load = () =>
    act(async () => {
      await hook.result.current.loadHistory(threadId);
    });
  return { ...hook, warn, history, load };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  store.removeSession(threadId);
  store.removeSession("other");
});

it("skips isolated invalid rows without logging or dropping adjacent messages", async () => {
  const { history, load, warn, result } = setup();
  history.mockResolvedValueOnce({
    ...page,
    messages: [null, { role: "user", content: "kept" }],
  } as unknown as threads.OctopThreadHistory);
  await load();
  expect(result.current.messages.map((m) => m.content)).toEqual(["kept"]);
  expect(warn).not.toHaveBeenCalled();
});

it.each(["initial", "older", "latest"])(
  "logs only safe HTTP details for %s",
  async (operation) => {
    if (operation !== "initial") {
      store.setHistoryPage(
        threadId,
        [{ role: "user", id: "msg", content: "private", timestamp: 1 }],
        { hasMore: true, nextOffset: 25, nextCursor: "secret cursor" },
      );
    }
    const { result, warn, history } = setup();
    const error = new ApiResponseError(
      500,
      { message: "secret body", details: { path: "private path" } },
      "private request",
    );
    error.name = "secret exception";
    history.mockRejectedValueOnce(error);
    await act(async () => {
      if (operation === "initial") await result.current.loadHistory(threadId);
      else if (operation === "older") await result.current.loadMoreHistory();
      else await result.current.refreshHistory();
    });
    expect(result.current.historyError).toBe(true);
    expect(warn.mock.calls).toEqual([
      [
        prefix,
        {
          operation,
          threadId,
          offset: operation === "older" ? 25 : 0,
          limit: threads.CHAT_HISTORY_PAGE_SIZE,
          stage: "request",
          httpStatus: 500,
          errorType: "http_error",
        },
      ],
    ]);
  },
);

it.each([
  [new TypeError("private"), "request", "network_error"],
  [new SyntaxError("private"), "parse_envelope", "json_parse_error"],
  [null, "parse_envelope", "invalid_envelope"],
  [{ ...page, thread_id: "other" }, "parse_envelope", "thread_mismatch"],
  [{ ...page, messages: {} }, "parse_envelope", "invalid_messages"],
] as const)(
  "classifies %s without guessing the response status",
  async (value, stage, errorType) => {
    const { history, warn, load, result } = setup();
    if (value instanceof Error) history.mockRejectedValueOnce(value);
    else
      history.mockResolvedValueOnce(
        value as unknown as threads.OctopThreadHistory,
      );
    await load();
    expect(result.current.historyError).toBe(true);
    expect(warn).toHaveBeenCalledWith(
      prefix,
      expect.objectContaining({ stage, errorType, httpStatus: "unknown" }),
    );
  },
);

it("distinguishes conversion from store application", async () => {
  const { load, warn } = setup();
  const fail = () => {
    throw new RangeError("private");
  };
  vi.spyOn(threads, "normalizeThreadArtifacts").mockImplementationOnce(fail);
  await load();
  vi.spyOn(store, "setHistoryPage").mockImplementationOnce(fail);
  await load();
  expect(warn.mock.calls.map(([, data]) => data.stage)).toEqual([
    "convert",
    "apply",
  ]);
});

it("logs one timeout after all 20 waits", async () => {
  vi.useFakeTimers();
  const { history, warn, result } = setup();
  history.mockResolvedValue({
    ...page,
    history_loading: true,
    history_retry_after_ms: 500,
  });
  await act(async () => {
    const pending = result.current.loadHistory(threadId);
    await vi.dynamicImportSettled();
    await vi.advanceTimersByTimeAsync(10000);
    await pending;
  });
  expect(history).toHaveBeenCalledTimes(21);
  expect(warn).toHaveBeenCalledTimes(1);
  expect(warn).toHaveBeenCalledWith(
    prefix,
    expect.objectContaining({ stage: "projection_timeout" }),
  );
});

it.each([true, false])(
  "ignores stale responses after a switch, success=%s",
  async (success) => {
    const { result, history, warn, rerender } = setup();
    let settle!: () => void;
    history.mockReturnValueOnce(
      new Promise((resolve, reject) => {
        settle = () =>
          success ? resolve(page) : reject(new Error("late failure"));
      }),
    );
    const sync = vi.spyOn(store, "setPendingPlanPath");
    let pending!: Promise<void>;
    await act(async () => {
      pending = result.current.loadHistory(threadId);
      await vi.dynamicImportSettled();
    });
    rerender({ id: "other" });
    await act(async () => {
      settle();
      await pending;
    });
    expect(result.current.historyError).toBe(false);
    expect(sync).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  },
);

it("keeps the actual successful status when response decoding fails", async () => {
  vi.stubGlobal("BASE_URL", "");
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response('{"private":', {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
    ),
  );
  const { warn, history, load } = setup();
  history.mockRestore();
  await load();
  expect(warn).toHaveBeenCalledWith(
    prefix,
    expect.objectContaining({
      stage: "parse_envelope",
      errorType: "json_parse_error",
      httpStatus: 200,
    }),
  );
  expect(JSON.stringify(warn.mock.calls)).not.toContain("private");
});

it("does not reuse the previous poll's status when disconnected", async () => {
  vi.useFakeTimers();
  const { history, warn, result } = setup();
  history
    .mockImplementationOnce(async (_agent, _thread, params) => {
      params?.onResponseStatus?.(200);
      return { ...page, history_loading: true, history_retry_after_ms: 500 };
    })
    .mockRejectedValueOnce(new TypeError("disconnected"));
  await act(async () => {
    const pending = result.current.loadHistory(threadId);
    await vi.dynamicImportSettled();
    await vi.advanceTimersByTimeAsync(500);
    await pending;
  });
  expect(history).toHaveBeenCalledTimes(2);
  expect(warn).toHaveBeenCalledWith(
    prefix,
    expect.objectContaining({
      stage: "request",
      errorType: "network_error",
      httpStatus: "unknown",
    }),
  );
});
