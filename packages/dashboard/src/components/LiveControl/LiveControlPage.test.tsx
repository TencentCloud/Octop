import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import LiveControlPage from "./LiveControlPage";

const mocks = vi.hoisted(() => ({
  permissions: [] as string[],
  useLiveControl: vi.fn(() => ({})),
  hide: vi.fn(),
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/hooks/useCurrentUser", () => ({
  useCurrentUser: () => ({ role: "user", permissions: mocks.permissions }),
}));
vi.mock("@/utils/desktopBridge", () => ({
  getDesktopBridge: () => ({
    liveControl: {
      hide: mocks.hide,
      resize: vi.fn(),
      onShown: () => undefined,
      onHidden: () => undefined,
    },
  }),
}));
vi.mock("./useLiveControl", () => ({ useLiveControl: mocks.useLiveControl }));
vi.mock("./ShortcutField", () => ({ default: () => null }));
vi.mock("./LiveControlPanel", () => ({ default: () => <div>panel</div> }));

const open = () =>
  render(
    <MemoryRouter initialEntries={["/live-control"]}>
      <LiveControlPage />
    </MemoryRouter>,
  );

beforeEach(() => {
  vi.clearAllMocks();
  mocks.permissions = [];
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
});

describe("LiveControlPage", () => {
  it("says so when the user may not use the desktop, and asks for nothing", () => {
    open();
    expect(screen.getByText("liveControl.noPermission")).toBeTruthy();
    expect(mocks.useLiveControl).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "common.close" }));
    fireEvent.keyDown(window, { key: "Escape" });
    expect(mocks.hide).toHaveBeenCalledTimes(2);
  });

  it("shows the panel to a user with desktop access", () => {
    mocks.permissions = ["desktop"];
    open();
    expect(screen.getByText("panel")).toBeTruthy();
  });
});
