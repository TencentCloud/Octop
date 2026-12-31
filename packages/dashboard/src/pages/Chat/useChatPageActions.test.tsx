import { renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { useChatPageActions } from "./useChatPageActions";

vi.mock("./components/ChatSidebarPanel", () => ({ default: () => null }));
vi.mock("./components/ChatTitleBar", () => ({
  ChatSidePanelToggle: () => null,
}));
vi.mock("@/api/modules/browser", () => ({
  browserApi: { recordReplayStatus: async () => ({ ok: true, active: null }) },
}));

it("keeps search history read-only without disabling a whole-session fork", () => {
  const editAndResend = vi.fn();
  const outer = {
    t: (key: string) => key,
    activeThreadId: "thread",
    resolvedAgentId: "agent",
    agentChatReady: true,
    editAndResend,
    sessions: [{ id: "thread", name: "Session" }],
    dockPanelSizes: { rightWidth: 560, bottomHeight: 380 },
    setBrowserRecording: vi.fn(),
    setBrowserRecordingId: vi.fn(),
  };
  const { result, rerender } = renderHook(
    (anchorWindowActive: boolean) =>
      useChatPageActions({
        ...outer,
        anchorWindowActive,
        messages: [
          {
            id: anchorWindowActive ? "msg:u1" : "u1",
            role: "user",
            content: "ask",
          },
          {
            id: anchorWindowActive ? "msg:a1" : "a1",
            role: "assistant",
            content: "reply",
          },
        ],
        isStreaming: false,
        hasPendingHitlPause: false,
      }),
    { initialProps: true },
  );
  expect(result.current.messageActions.onEditUserMessage).toBeUndefined();
  expect(result.current.messageActions.onForkAssistantMessage).toBeUndefined();
  expect(result.current.messageActions.onRegenerate).toBeUndefined();
  expect(result.current.sessionForkDisabled).toBe(false);
  expect(result.current.handleForkSession).toBeTypeOf("function");

  rerender(false);
  expect(result.current.messageActions.onForkAssistantMessage).toBeTypeOf(
    "function",
  );
  result.current.messageActions.onEditUserMessage?.("u1", "updated");
  expect(editAndResend).toHaveBeenCalledWith("u1", "updated", "", "agent");
});
