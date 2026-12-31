import { fireEvent, render, renderHook, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import LiveControlDock, { useLiveControlConnect } from "./LiveControlDock";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("./useLiveControl", () => ({ useLiveControl: () => ({}) }));
vi.mock("./LiveControlPanel", () => ({
  default: ({ onClose }: { onClose: () => void }) => (
    <button onClick={onClose}>close panel</button>
  ),
}));

const at = (url: string) =>
  function Router({ children }: { children: ReactNode }) {
    return <MemoryRouter initialEntries={[url]}>{children}</MemoryRouter>;
  };

describe("useLiveControlConnect", () => {
  it("connects once when the desktop becomes ready", () => {
    const connect = vi.fn();
    const { rerender } = renderHook(
      ({ ready, streaming }) =>
        useLiveControlConnect(ready, streaming, connect),
      {
        wrapper: at("/remote-desktop/desktop?live=1"),
        initialProps: { ready: false, streaming: false },
      },
    );
    expect(connect).not.toHaveBeenCalled();
    rerender({ ready: true, streaming: false });
    expect(connect).toHaveBeenCalledTimes(1);
    rerender({ ready: true, streaming: true });
    rerender({ ready: true, streaming: false });
    expect(connect).toHaveBeenCalledTimes(1);
  });

  it("does not reconnect a desktop the user disconnected by hand", () => {
    const connect = vi.fn();
    const { rerender } = renderHook(
      ({ streaming }) => useLiveControlConnect(true, streaming, connect),
      {
        wrapper: at("/remote-desktop/desktop?live=1"),
        initialProps: { streaming: true },
      },
    );
    rerender({ streaming: false });
    expect(connect).not.toHaveBeenCalled();
  });

  it("leaves an ordinary visit to the user", () => {
    const connect = vi.fn();
    renderHook(() => useLiveControlConnect(true, false, connect), {
      wrapper: at("/remote-desktop/desktop"),
    });
    expect(connect).not.toHaveBeenCalled();
  });
});

describe("LiveControlDock", () => {
  it("keeps the open capsule in the URL so a reload brings it back", () => {
    let search = "";
    function Url() {
      search = useLocation().search;
      return null;
    }
    render(
      <MemoryRouter initialEntries={["/remote-desktop/desktop?x=1"]}>
        <LiveControlDock />
        <Url />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole("button", { name: "liveControl.title" }));
    expect(search).toBe("?x=1&live=1");
    fireEvent.click(screen.getByRole("button", { name: "close panel" }));
    expect(search).toBe("?x=1");
    expect(
      screen.getByRole("button", { name: "liveControl.title" }),
    ).toBeTruthy();
  });
});
