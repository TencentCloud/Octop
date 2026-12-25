import { afterEach, describe, expect, it } from "vitest";
import {
  cancelStream,
  getSnapshot,
  ingestHarnessChunk,
  onStreamEvent,
  removeSession,
  type StreamEvent,
} from "./chatStore";

const SESSION = "thr_cancel_tool";

describe("cancelStream during a tool call", () => {
  afterEach(() => {
    removeSession(SESSION);
  });

  it("seals the open tool and ends the sidebar working badge", () => {
    const events: StreamEvent[] = [];
    const unsubscribe = onStreamEvent((event) => {
      events.push(event);
    });
    ingestHarnessChunk(SESSION, {
      type: "tool_call_chunk",
      name: "read_file",
      id: "call-1",
      args: "{}",
    });

    cancelStream(SESSION, { threadId: SESSION });

    const tool = getSnapshot(SESSION).messages.find(
      (message) => message.toolData,
    );
    expect(tool?.status).toBe("done");
    expect(tool?.toolData?.output).toBeUndefined();
    expect(getSnapshot(SESSION).isStreaming).toBe(false);
    expect(
      events.some((event) => event.kind === "streamEnd" && event.cancelled),
    ).toBe(true);
    unsubscribe();
  });
});
