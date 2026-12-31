import { latestTodoPlan } from "../../../utils/parseWriteTodos";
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

  it("keeps positive evidence of a user stop for an unfinished todo plan", () => {
    ingestHarnessChunk(SESSION, {
      type: "tool_call_chunk",
      name: "write_todos",
      id: "todo-call",
      args: '{"todos":[{"id":"1","content":"Step","status":"pending"}]}',
    });

    cancelStream(SESSION, { threadId: SESSION });

    expect(latestTodoPlan(getSnapshot(SESSION).messages)?.interrupted).toBe(
      true,
    );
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
