import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { octopThreadsApi } from "../../../api/modules/octopThreads";
import {
  latestTodoPlan,
  countCompletedTodos,
} from "../../../utils/parseWriteTodos";
import { clearInflightTail } from "../utils/inflightTranscriptCache";
import { summarizeTurnFileChanges } from "../utils/turnFileChanges";
import * as chatStore from "./chatStore";
import { convertHistoryMessages, useChat } from "./useChat";

function call(id: string, name: string, input: object) {
  return { type: "tool_use", id, name, input };
}

function result(id: string, output: string) {
  return { type: "tool_result", id, output };
}

describe("multi-tool history", () => {
  const thread = "multi-tool-history";

  afterEach(() => {
    vi.restoreAllMocks();
    chatStore.removeSession(thread);
    clearInflightTail(thread);
  });

  it("keeps 3/3 after refreshing a turn whose final write_todos was the second call", async () => {
    const todos = [1, 2, 3].map((n) => ({
      content: "Image " + n,
      status: "completed",
    }));
    const early = call("plan", "write_todos", {
      todos: todos.map((item, i) =>
        i ? { ...item, status: "pending" } : item,
      ),
    });
    const check = call("check", "ls", { path: "images" });
    const final = call("final", "write_todos", { todos });
    const user = { role: "user", id: "user", content: "Generate three images" };
    const output = "Updated todo list to [...]";
    chatStore.setMessages(thread, convertHistoryMessages([user]));
    for (const batch of [[early], [check, final]]) {
      batch.forEach(({ id, name, input }, index) => {
        chatStore.ingestHarnessChunk(thread, {
          type: "tool_call_chunk",
          id,
          name,
          index,
          args: JSON.stringify(input),
        });
      });
      for (const { id } of batch) {
        chatStore.ingestHarnessChunk(thread, {
          type: "tool_result",
          messages: [
            { tool_call_id: id, content: id === "check" ? "ok" : output },
          ],
        });
      }
    }
    chatStore.ingestHarnessChunk(thread, { type: "done" });
    const history = vi.spyOn(octopThreadsApi, "history").mockResolvedValue({
      thread_id: thread,
      has_more: false,
      messages: [
        user,
        { role: "assistant", id: "early", content: [early] },
        { role: "tool", content: [result("plan", output)] },
        { role: "assistant", id: "last", content: [check, final] },
        { role: "tool", content: [result("final", output)] },
        { role: "tool", content: [result("check", "ok")] },
      ],
    });
    const hook = renderHook(() => useChat(thread, "agent"));
    const live = latestTodoPlan(hook.result.current.messages);
    expect(countCompletedTodos(live?.items ?? [])).toBe(3);
    await act(async () => {
      await hook.result.current.refreshHistory();
    });
    expect(history).toHaveBeenCalledOnce();
    expect(hook.result.current.historyError).toBe(false);
    expect(latestTodoPlan(hook.result.current.messages)).toEqual(live);
  });

  it("pairs out-of-order results with both writes and counts the parent message only once", () => {
    const writes = ["a", "b"].map((id) =>
      call(id, "write_file", {
        file_path: id + ".txt",
        content: "one\ntwo\n",
      }),
    );
    const rows = [
      {
        id: "batch",
        role: "assistant",
        agent_id: "writer",
        timestamp: 1700000000000,
        content: [
          { type: "thinking", thinking: "plan" },
          { type: "text", text: "writing" },
          ...writes,
          { type: "file", workspace_path: "draft.txt", filename: "draft.txt" },
        ],
        usage: { input_tokens: 10, output_tokens: 4 },
        duration_ms: 300,
      },
      { role: "tool", content: [result("b", "second"), result("a", "first")] },
      { role: "assistant", id: "end", content: "done" },
    ];
    const messages = convertHistoryMessages(rows);
    const tools = messages.filter((m) => m.toolData);
    expect(tools.map((m) => [m.toolData?.callId, m.toolData?.output])).toEqual([
      ["a", "first"],
      ["b", "second"],
    ]);
    expect(summarizeTurnFileChanges(messages)).toMatchObject({
      additions: 4,
      files: [{ displayPath: "a.txt" }, { displayPath: "b.txt" }],
    });
    expect(tools[0].id).toBe("batch");
    expect(tools[1].id).not.toBe("batch");
    expect(convertHistoryMessages(rows)[1].id).toBe(tools[1].id);
    expect(tools[1]).toMatchObject({
      speakerAgentId: "writer",
      timestamp: tools[0].timestamp,
      content: "",
    });
    expect(
      tools.flatMap((m) => m.contentBlocks ?? []).map((b) => b.content),
    ).toEqual(["plan", "writing"]);
    expect(tools.flatMap((m) => m.attachments ?? [])).toHaveLength(1);
    expect(tools.map((m) => m.durationMs)).toEqual([300, undefined]);
    expect(messages.at(-1)?.usage).toMatchObject({
      total_tokens: 14,
      model_calls: 1,
    });
  });

  it("deduplicates mirrored call IDs without shifting the next public speaker", () => {
    const read = call("read", "read_file", { path: "a" });
    const list = call("list", "ls", { path: "." });
    const messages = convertHistoryMessages([
      {
        role: "assistant",
        speakerFace: { name: "Alice" },
        content: [read, list, read, list],
      },
      { role: "assistant", speakerFace: { name: "Bob" }, content: "Done" },
    ]);
    expect(
      messages.map((m) => [m.speakerFace?.name, m.toolData?.callId]),
    ).toEqual([
      ["Alice", "read"],
      ["Alice", "list"],
      ["Bob", undefined],
    ]);
  });

  it("keeps legacy calls and matches errors and artifacts by call ID", () => {
    const messages = convertHistoryMessages([
      {
        role: "assistant",
        content: [
          {
            type: "data",
            data: {
              name: "read_file",
              call_id: "a",
              arguments: '{"path":"a"}',
            },
          },
          call("b", "read_file", { path: "b" }),
        ],
      },
      {
        role: "tool",
        content: [
          {
            ...result("b", "failed"),
            error_code: "not_found",
            artifact: { path: "b" },
          },
        ],
      },
      {
        role: "tool",
        content: [{ type: "data", data: { call_id: "a", output: "ok" } }],
      },
    ]);
    expect(messages).toMatchObject([
      { status: "done", toolData: { callId: "a", output: "ok" } },
      {
        status: "error",
        toolData: {
          callId: "b",
          arguments: '{"path":"b"}',
          artifact: { path: "b" },
        },
        errorInfo: { code: "not_found" },
      },
    ]);
  });
});
