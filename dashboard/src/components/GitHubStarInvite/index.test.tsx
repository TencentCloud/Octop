import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { GitHubStarInvite } from "./index";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, vars?: { login: string }) => vars?.login ?? key,
  }),
}));
const star = vi.fn();
vi.mock("../../utils/desktopBridge", () => ({
  getDesktopBridge: () => ({ githubStar: { star } }),
}));
const probe = {
  kind: "can_star",
  login: "octo-example",
  ticket: "one-shot",
} as const;
afterEach(() => {
  cleanup();
  star.mockReset();
});

it("opens the fixed repository without claiming that a star was successful", () => {
  const action = vi.fn();
  render(<GitHubStarInvite probe={{ kind: "web" }} onAction={action} />);
  const link = screen.getByRole("link");
  expect(link.getAttribute("href")).toBe(
    "https://github.com/TencentCloud/Octop",
  );
  expect(link.getAttribute("rel")).toBe("noopener noreferrer");
  expect(link.getAttribute("target")).toBe("_blank");
  fireEvent.click(link);
  expect(action.mock.calls).toEqual([["link_clicked"]]);
  fireEvent.click(screen.getByText("starInvite.already"));
  expect(action).toHaveBeenLastCalledWith("self_reported");
  expect(star).not.toHaveBeenCalled();
});

it("shows the local account, suppresses double submits and confirms success only after approval", async () => {
  const action = vi.fn();
  star.mockResolvedValue("starred");
  render(<GitHubStarInvite probe={probe} onAction={action} />);
  expect(screen.getByText("octo-example")).toBeTruthy();
  expect(star).not.toHaveBeenCalled();
  const primary = screen.getByText("starInvite.direct").closest("button")!;
  fireEvent.click(primary);
  fireEvent.click(primary);
  await waitFor(() => expect(action).toHaveBeenCalledWith("verified"));
  expect(star.mock.calls).toEqual([["one-shot"]]);
});

it.each(["account_changed", "unknown"])(
  "offers explicit web fallback on %s",
  async (result) => {
    const action = vi.fn();
    star.mockResolvedValue(result);
    render(<GitHubStarInvite probe={probe} onAction={action} />);
    fireEvent.click(screen.getByText("starInvite.direct"));
    expect(await screen.findByText("starInvite.verify")).toBeTruthy();
    expect(action.mock.calls).toEqual([["write_unknown"]]);
    expect(screen.queryByText("octo-example")).toBeNull();
  },
);

it("distinguishes opting out from dismissing and respects IME composition", () => {
  const action = vi.fn();
  render(<GitHubStarInvite probe={{ kind: "web" }} onAction={action} />);
  const button = screen.getByText("starInvite.stop");
  fireEvent.keyDown(button, { key: "Escape", isComposing: true });
  expect(action).not.toHaveBeenCalled();
  fireEvent.keyDown(button, { key: "Escape" });
  fireEvent.click(button);
  expect(action.mock.calls).toEqual([["later"], ["opted_out"]]);
});
