import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { get, patch } = vi.hoisted(() => ({ get: vi.fn(), patch: vi.fn() }));

vi.mock("../api/modules/preferences", () => ({
  preferencesApi: { get, patch },
}));

import { saveSendKeyMode, useSendKeyMode } from "./useSendKeyMode";

describe("useSendKeyMode", () => {
  beforeEach(() => {
    get.mockReset();
    patch.mockReset();
  });

  it("stays on Enter while the stored preference is loading", () => {
    get.mockReturnValue(new Promise(() => {}));
    const { result } = renderHook(() => useSendKeyMode());
    expect(result.current).toBe("enter");
  });

  it("uses the stored shortcut and ignores unknown values", async () => {
    get.mockResolvedValue({ send_key: "meta" });
    const { result } = renderHook(() => useSendKeyMode());
    await waitFor(() => expect(get).toHaveBeenCalled());
    expect(result.current).toBe("enter");
  });

  it("follows changes made in the account settings drawer", async () => {
    get.mockResolvedValue({ send_key: "ctrl_enter" });
    const { result } = renderHook(() => useSendKeyMode());
    await waitFor(() => expect(result.current).toBe("ctrl_enter"));

    act(() => {
      window.dispatchEvent(
        new CustomEvent("octop:send-key-mode", { detail: "enter" }),
      );
    });
    await waitFor(() => expect(result.current).toBe("enter"));
  });

  it("persists the shortcut and notifies open composers", async () => {
    patch.mockResolvedValue({ send_key: "ctrl_enter" });
    const listener = vi.fn();
    window.addEventListener("octop:send-key-mode", listener);

    await expect(saveSendKeyMode("ctrl_enter")).resolves.toBe("ctrl_enter");
    expect(patch).toHaveBeenCalledWith({ send_key: "ctrl_enter" });
    expect(listener).toHaveBeenCalledTimes(1);

    window.removeEventListener("octop:send-key-mode", listener);
  });
});
