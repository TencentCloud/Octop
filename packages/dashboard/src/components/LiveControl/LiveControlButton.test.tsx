import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  LIVE_CONTROL_EXPERT_KEY,
  LIVE_CONTROL_WEB_PATH,
} from "@/utils/liveControl";
import LiveControlButton from "./LiveControlButton";

const navigateMock = vi.fn();
const toggleMock = vi.fn();
let currentUser: { role: string; permissions: string[] } | null = {
  role: "admin",
  permissions: ["desktop:use"],
};
let hasDesktopShell = false;

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (k: string) => k }),
}));
vi.mock("react-router-dom", () => ({
  useNavigate: () => navigateMock,
}));
vi.mock("@/hooks/useCurrentUser", () => ({
  useCurrentUser: () => currentUser,
}));
vi.mock("@/utils/desktopBridge", () => ({
  getDesktopBridge: () =>
    hasDesktopShell ? { liveControl: { toggle: toggleMock } } : null,
}));

describe("LiveControlButton", () => {
  beforeEach(() => {
    localStorage.clear();
    navigateMock.mockReset();
    toggleMock.mockReset();
    currentUser = { role: "admin", permissions: ["desktop:use"] };
    hasDesktopShell = false;
  });

  it("persists the active expert and navigates to remote desktop on web", () => {
    render(<LiveControlButton agentId="ETYE0Z" />);
    fireEvent.click(screen.getByRole("button", { name: "liveControl.title" }));
    expect(localStorage.getItem(LIVE_CONTROL_EXPERT_KEY)).toBe("ETYE0Z");
    expect(navigateMock).toHaveBeenCalledWith(LIVE_CONTROL_WEB_PATH);
  });

  it("does not overwrite stored expert when agentId is absent", () => {
    localStorage.setItem(LIVE_CONTROL_EXPERT_KEY, "PREV01");
    render(<LiveControlButton agentId={null} />);
    fireEvent.click(screen.getByRole("button", { name: "liveControl.title" }));
    expect(localStorage.getItem(LIVE_CONTROL_EXPERT_KEY)).toBe("PREV01");
    expect(navigateMock).toHaveBeenCalledWith(LIVE_CONTROL_WEB_PATH);
  });

  it("renders nothing when the user lacks desktop permission", () => {
    currentUser = { role: "member", permissions: [] };
    const { container } = render(<LiveControlButton agentId="ETYE0Z" />);
    expect(container.firstChild).toBeNull();
  });
});
