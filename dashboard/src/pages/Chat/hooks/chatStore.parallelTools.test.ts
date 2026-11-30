import { afterEach, expect, it } from "vitest";
import { getSnapshot, ingestHarnessChunk, removeSession } from "./chatStore";

const session = "parallel-tool-results";
afterEach(() => removeSession(session));

it("keeps each execution and attaches a batched result to the matching call", () => {
  for (const [index, id] of ["first", "second"].entries()) {
    ingestHarnessChunk(session, {
      type: "tool_call_chunk",
      index,
      id,
      name: "fetch",
      args: id,
    });
  }
  ingestHarnessChunk(session, {
    type: "tool_result",
    node: "tools",
    messages: [
      { tool_call_id: "old", content: "already completed" },
      { tool_call_id: "second", content: "second result" },
      { tool_call_id: "first", content: "first result" },
    ],
  });
  expect(
    getSnapshot(session)
      .messages.filter((m) => m.toolData)
      .map((m) => [m.toolData?.callId, m.toolData?.output, m.status]),
  ).toEqual([
    ["first", "first result", "done"],
    ["second", "second result", "done"],
  ]);
});
