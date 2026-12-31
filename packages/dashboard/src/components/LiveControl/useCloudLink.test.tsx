import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useCloudLink } from "./useCloudLink";

const connect = vi.hoisted(() => vi.fn());

vi.mock("react-i18next", () => {
  const t = (key: string) => key;
  return { useTranslation: () => ({ t }) };
});
vi.mock("@/api/modules/bridge", () => ({ bridgeApi: { connect } }));

const refresh = vi.fn(() => Promise.resolve());

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
});
afterEach(() => vi.useRealTimers());

describe("useCloudLink", () => {
  it("keeps looking at the link only for an expert on a cloud", () => {
    const { rerender } = renderHook(
      ({ id, active }) => useCloudLink(id, active, refresh),
      { initialProps: { id: "local", active: true } },
    );
    act(() => void vi.advanceTimersByTime(20_000));
    expect(refresh).not.toHaveBeenCalled();

    rerender({ id: "bridge:c1:a1", active: true });
    act(() => void vi.advanceTimersByTime(5000));
    expect(refresh).toHaveBeenCalledWith({ silent: true });

    refresh.mockClear();
    rerender({ id: "bridge:c1:a1", active: false });
    act(() => void vi.advanceTimersByTime(20_000));
    expect(refresh).not.toHaveBeenCalled();
  });

  it("dials the cloud again and says why it could not", async () => {
    connect.mockRejectedValueOnce(new Error("peer down"));
    const { result } = renderHook(() =>
      useCloudLink("bridge:c1:a1", true, refresh),
    );
    await act(() => result.current.reconnect());
    expect(connect).toHaveBeenCalledWith("c1");
    expect(result.current).toMatchObject({ busy: false, error: "peer down" });

    await act(() => result.current.reconnect());
    expect(result.current.error).toBe("");
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});
