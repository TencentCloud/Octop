import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { octopThreadsApi } from "../../../api/modules/octopThreads";
import {
  latestTodoPlan,
  countCompletedTodos,
} from "../../../utils/parseWriteTodos";
import { parseHarnessChunk } from "@/utils/parseHarnessChunk";
import {
  clearInflightTail,
  readInflightTail,
} from "../utils/inflightTranscriptCache";
import { summarizeTurnFileChanges } from "../utils/turnFileChanges";
import * as chatStore from "./chatStore";
import { convertHistoryMessages, useChat, type ChatMessage } from "./useChat";

function toolRows(messages: ChatMessage[]) {
  return messages
    .filter((m) => m.toolData)
    .map(({ toolData, status, errorInfo }) => ({
      toolData,
      status,
      errorInfo,
    }));
}

function call(id: string, name: string, input: object) {
  return { type: "tool_use", id, name, input };
}

function result(id: string, output: string) {
  return { type: "tool_result", id, output };
}

describe("live and historical tool messages", () => {
  const thread = "multi-tool-history";

  afterEach(() => {
    vi.restoreAllMocks();
    act(() => chatStore.removeSession(thread));
    clearInflightTail(thread);
  });

  function reloadDuringTool(name: string, returned: boolean) {
    chatStore.appendUserMessage(thread, {
      id: "question",
      role: "user",
      content: "Check this",
      timestamp: 1,
    });
    chatStore.ingestHarnessChunk(thread, {
      type: "token",
      node: "agent",
      turn_id: "live",
      content: "Checking",
    });
    const call = parseHarnessChunk(
      "data: " +
        JSON.stringify({
          type: "tool_call_chunk",
          turn_id: "live",
          name,
          id: "call",
          args: "{}",
        }),
    );
    if (!call) throw new Error("tool frame was not parsed");
    chatStore.ingestHarnessChunk(thread, call);
    if (returned) {
      chatStore.ingestHarnessChunk(thread, {
        type: "tool_result",
        node: "tools",
        messages: [{ tool_call_id: "call", content: "found it" }],
      });
    }
    // Persist through the real pagehide handler and discard the live store.
    window.dispatchEvent(new Event("pagehide"));
    chatStore.detachSessionKey(thread);
    expect(readInflightTail(thread)?.map((row) => row.status)).toEqual([
      undefined,
      "done",
      returned ? "done" : "streaming",
    ]);
  }

  const running = {
    id: "live",
    status: "running",
    phase: "started",
    resume_count: 0,
  } as const;

  it.each([
    { name: "read_file", returned: true },
    { name: "task", returned: true },
    { name: "task", returned: false },
  ])(
    "restores $name after reload with returned=$returned",
    async ({ name, returned }) => {
      reloadDuringTool(name, returned);
      const previous = { id: "old", role: "assistant", content: "Earlier" };
      vi.spyOn(octopThreadsApi, "history").mockResolvedValue({
        thread_id: thread,
        turn_active: true,
        last_turn: running,
        messages: name === "task" ? [] : [previous],
      });
      const { result } = renderHook(() => useChat(thread, "agent"));
      await act(async () => {
        if (name === "task") await result.current.loadHistory(thread);
        else await result.current.refreshHistory();
      });
      expect(result.current.messages).toMatchObject([
        ...(name === "task" ? [] : [previous]),
        { id: "question", localPending: true, content: "Check this" },
        { content: "Checking", status: "done" },
        {
          turnId: "live",
          status: returned ? "done" : "streaming",
          toolData: {
            name,
            callId: "call",
            ...(returned ? { output: "found it" } : {}),
          },
        },
      ]);
      if (!returned) {
        act(() =>
          chatStore.ingestHarnessChunk(thread, {
            type: "tool_result",
            node: "tools",
            messages: [{ tool_call_id: "call", content: "finished" }],
          }),
        );
        expect(toolRows(result.current.messages)).toMatchObject([
          { status: "done", toolData: { output: "finished" } },
        ]);
      }
    },
  );

  it.each([
    { active: false, last: running, returned: true },
    {
      active: true,
      last: { ...running, status: "done" as const },
      returned: true,
    },
    { active: true, last: { ...running, id: "next" }, returned: true },
    { active: true, last: { ...running, id: "next" }, returned: false },
    { active: true, last: null, returned: true },
    { active: true, last: null, returned: false },
  ])(
    "rejects unconfirmed tool progress with active=$active last=$last returned=$returned",
    async ({ active, last, returned }) => {
      reloadDuringTool("task", returned);
      vi.spyOn(octopThreadsApi, "history").mockResolvedValue({
        thread_id: thread,
        turn_active: active,
        last_turn: last,
        messages: [],
      });
      const { result } = renderHook(() => useChat(thread, "agent"));
      await act(async () => {
        await result.current.loadHistory(thread);
      });
      expect(result.current.historyError).toBe(false);
      expect(result.current.messages).toEqual([]);
    },
  );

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
          node: "tools",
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
    const liveTools = toolRows(hook.result.current.messages);
    const live = latestTodoPlan(hook.result.current.messages);
    expect(countCompletedTodos(live?.items ?? [])).toBe(3);
    await act(async () => {
      await hook.result.current.refreshHistory();
    });
    expect(history).toHaveBeenCalledOnce();
    expect(hook.result.current.historyError).toBe(false);
    expect(latestTodoPlan(hook.result.current.messages)).toEqual(live);
    expect(toolRows(hook.result.current.messages)).toEqual(liveTools);
  });

  it("matches interleaved argument chunks and batched results to the same tools as history", () => {
    // The first tool gets its real ID after the arguments have started.
    for (const chunk of [
      { index: 0, name: "read_file", args: '{"path":' },
      { index: 1, id: "b", name: "ls", args: '{"path":' },
      { index: 0, id: "a", name: "unknown", args: '"a"}' },
      { index: 1, args: '"b"}' },
    ]) {
      chatStore.ingestHarnessChunk(thread, {
        type: "tool_call_chunk",
        ...chunk,
      });
    }
    const artifact = { path: "b" };
    const failure = JSON.stringify({
      status: "failed",
      error: { code: "missing", retryable: true },
      message: "no file",
    });
    chatStore.ingestHarnessChunk(thread, {
      type: "tool_result",
      node: "tools",
      messages: [
        { type: "ai", content: "non-tool update" },
        { tool_call_id: "b", content: "ok", artifact },
        { tool_call_id: "a", content: failure, status: "error" },
      ],
    });
    const live = toolRows(chatStore.getSnapshot(thread).messages);
    const history = convertHistoryMessages([
      {
        role: "assistant",
        content: [
          call("a", "read_file", { path: "a" }),
          call("b", "ls", { path: "b" }),
        ],
      },
      {
        role: "tool",
        content: [
          { ...result("b", "ok"), artifact },
          { ...result("a", failure), error_code: "tool_error" },
        ],
      },
    ]);
    expect(live).toMatchObject([
      {
        status: "error",
        toolData: {
          callId: "a",
          name: "read_file",
          arguments: '{"path":"a"}',
          output: failure,
          errorCode: "missing",
        },
        errorInfo: { code: "missing", retryable: true },
      },
      {
        status: "done",
        toolData: {
          callId: "b",
          name: "ls",
          arguments: '{"path":"b"}',
          output: "ok",
          artifact,
        },
      },
    ]);
    expect(toolRows(history)).toEqual(live);
  });

  it("does not let an unrelated result close a named call, but still accepts an ID-less result", () => {
    chatStore.ingestHarnessChunk(thread, {
      type: "tool_call_chunk",
      id: "a",
      name: "read_file",
      args: "{}",
    });
    chatStore.ingestHarnessChunk(thread, {
      type: "tool_result",
      node: "tools",
      messages: [{ tool_call_id: "other", content: "unrelated" }],
    });
    expect(chatStore.getSnapshot(thread).messages[0].status).toBe("streaming");
    chatStore.ingestHarnessChunk(thread, {
      type: "tool_result",
      node: "tools",
      messages: [{ content: "ok" }],
    });
    expect(chatStore.getSnapshot(thread).messages).toMatchObject([
      { status: "done", toolData: { callId: "a", output: "ok" } },
    ]);
  });

  it("keeps the same call ID separate for two speakers across a refresh", () => {
    chatStore.setSessionTeamRoom(thread, true);
    const speakers = ["writer", "reviewer"];
    const calls = speakers.map((agent_id) => {
      chatStore.ingestHarnessChunk(thread, {
        type: "tool_call_chunk",
        id: "shared",
        name: "ls",
        args: "{}",
        agent_id,
      });
      return {
        role: "assistant",
        agent_id,
        content: [call("shared", "ls", {})],
      };
    });
    const results = [...speakers].reverse().map((agent_id) => {
      chatStore.ingestHarnessChunk(thread, {
        type: "tool_result",
        node: "tools",
        agent_id,
        messages: [{ tool_call_id: "shared", content: agent_id }],
      });
      return { role: "tool", agent_id, content: [result("shared", agent_id)] };
    });
    // A result missing its speaker cannot identify one of two equal IDs.
    chatStore.ingestHarnessChunk(thread, {
      type: "tool_result",
      node: "tools",
      messages: [{ tool_call_id: "shared", content: "ambiguous" }],
    });
    const live = chatStore.getSnapshot(thread).messages;
    const history = convertHistoryMessages([...calls, ...results]);
    expect(live.map((m) => [m.speakerAgentId, m.toolData?.output])).toEqual([
      ["writer", "writer"],
      ["reviewer", "reviewer"],
    ]);
    expect(toolRows(history)).toEqual(toolRows(live));
  });

  it("preserves media and empty results and emits completion only on the live path", () => {
    const media = [
      { type: "text", text: "preview" },
      { type: "image", url: "sample.png" },
    ];
    const calls = [call("a", "render", {}), call("b", "save", {})];
    const done: string[] = [];
    const unsubscribe = chatStore.onToolEvent((event) => {
      if (event.sessionId === thread && event.kind === "toolDone")
        done.push(event.toolId);
    });
    try {
      for (const { id, name } of calls) {
        chatStore.ingestHarnessChunk(thread, {
          type: "tool_call_chunk",
          id,
          name,
          args: "{}",
        });
      }
      chatStore.ingestHarnessChunk(thread, {
        type: "tool_result",
        node: "tools",
        messages: [
          { tool_call_id: "a", content: media },
          { tool_call_id: "b", content: "" },
        ],
      });
      const history = convertHistoryMessages([
        { role: "assistant", content: calls },
        {
          role: "tool",
          content: [result("a", JSON.stringify(media)), result("b", "")],
        },
      ]);
      const live = chatStore.getSnapshot(thread).messages;
      expect(live.map((m) => m.toolData?.output)).toEqual([
        JSON.stringify(media),
        "",
      ]);
      expect(toolRows(history)).toEqual(toolRows(live));
      expect(done).toEqual(["a", "b"]);
    } finally {
      unsubscribe();
    }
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
