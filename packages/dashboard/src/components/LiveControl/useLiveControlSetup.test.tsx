import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useLiveControlSetup } from "./useLiveControlSetup";

const mocks = vi.hoisted(() => ({
  status: vi.fn(),
  need: null as string | null,
}));

vi.mock("react-i18next", () => {
  const t = (key: string) => key;
  return { useTranslation: () => ({ t }) };
});
vi.mock("@/api/modules/computerUse", () => ({
  computerUseApi: { status: mocks.status },
}));
vi.mock("@/api/modules/connectors", () => ({
  connectorsApi: { listInstances: () => Promise.resolve([]) },
}));
vi.mock("./liveControlModel", () => ({
  COMPUTER_USE_KIND: "open-computer-use",
  setupNeed: (status: { need?: string | null }) => status?.need ?? mocks.need,
  turnConnectors: () => [],
}));

const focus = () =>
  act(async () => void window.dispatchEvent(new Event("focus")));

beforeEach(() => {
  mocks.status.mockReset().mockResolvedValue({});
  mocks.need = null;
});

describe("useLiveControlSetup", () => {
  it("does not check again on focus once everything is ready", async () => {
    const { result } = renderHook(() => useLiveControlSetup("a1", true));
    await waitFor(() => expect(result.current.loading).toBe(false));
    await focus();
    expect(mocks.status).toHaveBeenCalledTimes(1);
  });

  it("checks on focus until what was missing is there", async () => {
    mocks.need = "macPermissions";
    const { result } = renderHook(() => useLiveControlSetup("a1", true));
    await waitFor(() => expect(result.current.need).toBe("macPermissions"));
    mocks.need = null;
    await focus();
    await waitFor(() => expect(result.current.need).toBeNull());
    await focus();
    expect(mocks.status).toHaveBeenCalledTimes(2);
  });

  it("checks on focus after a failed check", async () => {
    mocks.status.mockRejectedValueOnce(new Error("offline"));
    const { result } = renderHook(() => useLiveControlSetup("a1", true));
    await waitFor(() => expect(result.current.error).toBe("offline"));
    await focus();
    await waitFor(() => expect(result.current.error).toBe(""));
  });

  it("drops the previous expert's verdict while the new one loads", async () => {
    mocks.need = "macPermissions";
    const { result, rerender } = renderHook(
      ({ id }) => useLiveControlSetup(id, true),
      { initialProps: { id: "a1" } },
    );
    await waitFor(() => expect(result.current.need).toBe("macPermissions"));

    mocks.status.mockImplementationOnce(() => new Promise(() => {}));
    rerender({ id: "a2" });
    expect(result.current).toMatchObject({ loading: true, need: null });
  });

  it("ignores a slow answer for the previous expert", async () => {
    let resolveFirst: (status: { need: string }) => void = () => {};
    mocks.status.mockImplementationOnce(
      () =>
        new Promise<{ need: string }>((resolve) => {
          resolveFirst = resolve;
        }),
    );
    const { result, rerender } = renderHook(
      ({ id }) => useLiveControlSetup(id, true),
      { initialProps: { id: "a1" } },
    );

    rerender({ id: "a2" });
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.need).toBeNull();

    await act(async () => resolveFirst({ need: "macPermissions" }));
    expect(result.current.need).toBeNull();
  });
});
