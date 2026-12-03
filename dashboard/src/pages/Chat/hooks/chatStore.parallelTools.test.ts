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

it("matches index-only calls to their declared slots in a full history update", () => {
  for (const index of [0, 1]) {
    ingestHarnessChunk(session, {
      type: "tool_call_chunk",
      index,
      name: "read_file",
      args: `video-${index}`,
    });
  }
  ingestHarnessChunk(session, {
    type: "tool_result",
    node: "tools",
    messages: [
      { type: "tool", tool_call_id: "old", content: "previous output" },
      { type: "ai", tool_calls: [{ id: "first" }, { id: "second" }] },
      { type: "tool", tool_call_id: "first", content: "first output" },
      { type: "tool", tool_call_id: "second", content: "second output" },
      { type: "human", additional_kwargs: { read_file_media_result: true } },
    ],
  });
  expect(
    getSnapshot(session).messages.map((m) => [
      m.toolData?.arguments,
      m.toolData?.callId,
      m.toolData?.output,
      m.status,
    ]),
  ).toEqual([
    ["video-0", "first", "first output", "done"],
    ["video-1", "second", "second output", "done"],
  ]);
});

it("keeps an index-only call open when a history update ends with a user message", () => {
  ingestHarnessChunk(session, {
    type: "tool_call_chunk",
    index: 0,
    name: "fetch",
  });
  ingestHarnessChunk(session, {
    type: "tool_result",
    node: "tools",
    messages: [
      { type: "tool", tool_call_id: "old", content: "previous output" },
      { role: "user", content: "new request" },
    ],
  });
  expect(getSnapshot(session).messages[0].status).toBe("streaming");
  ingestHarnessChunk(session, {
    type: "tool_result",
    node: "tools",
    messages: [{ tool_call_id: "current", content: "current output" }],
  });
  expect(getSnapshot(session).messages[0].toolData?.output).toBe(
    "current output",
  );
});
