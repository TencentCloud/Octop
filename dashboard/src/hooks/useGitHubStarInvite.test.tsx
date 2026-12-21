import { cleanup, fireEvent, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { InviteRecord } from "../utils/githubStarInvite";
import { useGitHubStarInvite } from "./useGitHubStarInvite";

const notification = { open: vi.fn(), destroy: vi.fn() };
const message = { success: vi.fn() };
const check = vi.fn();
const t = (s: string) => s;
let complete: (session: string, user: number) => void;
let record: InviteRecord;
let focused: string;
let pendingApproval: boolean;

vi.mock("antd", () => ({
  message: { config: vi.fn() },
  notification: { config: vi.fn() },
  App: { useApp: () => ({ notification, message }) },
}));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t }) }));
vi.mock("./useCurrentUser", () => ({ useCurrentUser: () => ({ id: 12 }) }));
vi.mock("../utils/desktopBridge", () => ({
  getDesktopBridge: () => ({ githubStar: { check } }),
}));
vi.mock("../pages/Chat/hooks/chatStore", () => ({
  getFocusedChatSession: () => focused,
  getSnapshot: () => ({
    isStreaming: false,
    liveSpeakers: [],
    messages: pendingApproval
      ? [{ hitlData: { action_requests: [], pending_id: "1" } }]
      : [],
  }),
  onStreamEvent: () => () => {},
}));
vi.mock("../pages/Chat/hooks/completedLocalTurn", () => ({
  onCompletedLocalTurn: (listener: typeof complete) => {
    complete = listener;
    return () => {};
  },
}));
vi.mock("../utils/githubStarInvite", async (load) => {
  const real = await load<typeof import("../utils/githubStarInvite")>();
  return {
    ...real,
    updateInvite: async (
      _: number,
      action: Parameters<typeof real.transition>[1],
    ) => {
      const next = real.transition(record, action, Date.now());
      if (next) record = next;
      return next;
    },
  };
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  const composer = document.createElement("div");
  composer.id = "octop-chat-file-drop";
  composer.getBoundingClientRect = () => new DOMRect(0, 600, 600, 100);
  document.body.append(composer);
  record = {
    firstSeenAt: 1,
    completedTurns: 2,
    shownCount: 0,
    turnsAtLastShow: 0,
    nextEligibleAt: 0,
  };
  focused = "chat";
  pendingApproval = false;
  check.mockResolvedValue({ kind: "web" });
});

afterEach(() => {
  cleanup();
  document.getElementById("octop-chat-file-drop")?.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

it("counts only owned completions and waits for a new one after onboarding", async () => {
  const view = renderHook(
    (guide: number | null) => useGitHubStarInvite("/chat", guide, true),
    { initialProps: null as number | null },
  );
  complete("chat", 99);
  complete("chat", 12);
  view.rerender(12);
  await vi.advanceTimersByTimeAsync(5000);
  expect(record.completedTurns).toBe(3);
  expect(check).not.toHaveBeenCalled();
  complete("chat", 12);
  await vi.advanceTimersByTimeAsync(1999);
  expect(notification.open).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(notification.open).toHaveBeenCalledOnce();
  view.unmount();
  expect(notification.destroy).toHaveBeenCalledOnce();
});

it("respects IME and fresh input during the probe without probing twice", async () => {
  renderHook(() => useGitHubStarInvite("/chat", 12, true));
  complete("chat", 12);
  fireEvent.compositionStart(document);
  await vi.advanceTimersByTimeAsync(3000);
  expect(check).not.toHaveBeenCalled();
  fireEvent.compositionEnd(document);
  check.mockImplementationOnce(async () => {
    fireEvent.input(document);
    return { kind: "web" };
  });
  await vi.advanceTimersByTimeAsync(2000);
  expect(notification.open).not.toHaveBeenCalled();
  expect(record.reservation).toBeUndefined();
  await vi.advanceTimersByTimeAsync(2000);
  expect(check).toHaveBeenCalledOnce();
  expect(notification.open).toHaveBeenCalledOnce();
});

it("expires while awaiting approval and drops the candidate on session switch", async () => {
  renderHook(() => useGitHubStarInvite("/chat", 12, true));
  pendingApproval = true;
  complete("chat", 12);
  await vi.advanceTimersByTimeAsync(60_000);
  pendingApproval = false;
  await vi.advanceTimersByTimeAsync(3000);
  complete("chat", 12);
  focused = "other";
  await vi.advanceTimersByTimeAsync(3000);
  expect(check).not.toHaveBeenCalled();
  expect(record.shownCount).toBe(0);
});

it("discards a late result when the layout unmounts", async () => {
  const view = renderHook(() => useGitHubStarInvite("/chat", 12, true));
  check.mockImplementationOnce(async () => {
    view.unmount();
    return { kind: "already_starred" };
  });
  complete("chat", 12);
  await vi.advanceTimersByTimeAsync(3000);
  expect(check).toHaveBeenCalledOnce();
  expect(record.stopReason).toBeUndefined();
  expect(record.reservation).toBeUndefined();
  expect(notification.open).not.toHaveBeenCalled();
});
