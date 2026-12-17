import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { memoryDashboardApi } from "../../../api/modules/memoryDashboard";
import { makeAtom } from "../../../test/memoryFixtures";
import { useAtlasDetails } from "./useAtlasDetails";

vi.mock("../../../api/modules/memoryDashboard", () => ({
  memoryDashboardApi: { getAtom: vi.fn(), getCandidate: vi.fn() },
}));

const getAtom = vi.mocked(memoryDashboardApi.getAtom);

async function settleView() {
  await act(() => vi.advanceTimersByTimeAsync(150));
}

beforeEach(() => {
  vi.useFakeTimers();
  getAtom.mockReset();
});
afterEach(() => vi.useRealTimers());

it("aborts offscreen details, ignores late responses, and reuses visible cards", async () => {
  const record = makeAtom({ id: "visible" });
  let finishOffscreen!: (value: typeof record) => void;
  getAtom
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishOffscreen = resolve;
        }),
    )
    .mockResolvedValue(record);
  const { result, rerender } = renderHook(
    (keys: string[]) => useAtlasDetails("main", keys),
    {
      initialProps: [] as string[],
    },
  );
  await settleView();
  expect(getAtom).not.toHaveBeenCalled();
  rerender(["atom:offscreen"]);
  await settleView();
  const signal = getAtom.mock.calls[0][2];
  rerender(["atom:visible"]);
  expect(signal?.aborted).toBe(true);
  await act(async () => finishOffscreen(makeAtom({ id: "offscreen" })));
  await settleView();
  expect(result.current.details.has("atom:offscreen")).toBe(false);
  expect(result.current.details.get("atom:visible")).toEqual(record);
  rerender([]);
  rerender(["atom:visible"]);
  await settleView();
  expect(getAtom).toHaveBeenCalledTimes(2);
});

it("retries a failed card without fetching already loaded neighbors", async () => {
  getAtom
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValue(makeAtom());
  const { result } = renderHook(() =>
    useAtlasDetails("main", ["atom:1", "atom:2"]),
  );
  await settleView();
  expect(result.current.details.get("atom:1")).toBeNull();
  act(() => result.current.retry("atom:1"));
  await settleView();
  expect(result.current.details.get("atom:1")).toEqual(makeAtom());
  expect(getAtom.mock.calls.map(([, id]) => id)).toEqual(["1", "2", "1"]);
});
