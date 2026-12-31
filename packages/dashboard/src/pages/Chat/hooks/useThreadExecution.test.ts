import { renderHook, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { request } from "@/api/request";
import { EMPTY_CHAT_SESSION_KEY, PENDING_THREAD_ID } from "../constants";
import { useThreadExecution } from "./useThreadExecution";

vi.mock("@/api/request", () => ({ request: vi.fn() }));

it("waits for a persisted thread before polling execution", async () => {
  const agentId = "bridge:device_01:bot";
  const { rerender, unmount } = renderHook(
    (threadId: string) => useThreadExecution(agentId, threadId),
    { initialProps: EMPTY_CHAT_SESSION_KEY },
  );
  rerender(PENDING_THREAD_ID);
  expect(request).not.toHaveBeenCalled();
  rerender("saved");
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith(
      "/agents/bridge%3Adevice_01%3Abot/threads/saved/execution",
    ),
  );
  unmount();
});
