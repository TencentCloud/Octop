import { renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { useLiveControlConnect } from "./LiveControlDock";

const at = (url: string) =>
  function Router({ children }: { children: ReactNode }) {
    return <MemoryRouter initialEntries={[url]}>{children}</MemoryRouter>;
  };

describe("useLiveControlConnect", () => {
  it("connects once when the desktop becomes ready", () => {
    const connect = vi.fn();
    const { rerender } = renderHook(
      ({ ready }) => useLiveControlConnect(ready, connect),
      {
        wrapper: at("/remote-desktop/desktop?live=1"),
        initialProps: { ready: false },
      },
    );
    expect(connect).not.toHaveBeenCalled();
    rerender({ ready: true });
    rerender({ ready: false });
    rerender({ ready: true });
    expect(connect).toHaveBeenCalledTimes(1);
  });

  it("leaves an ordinary visit to the user", () => {
    const connect = vi.fn();
    renderHook(() => useLiveControlConnect(true, connect), {
      wrapper: at("/remote-desktop/desktop"),
    });
    expect(connect).not.toHaveBeenCalled();
  });
});
