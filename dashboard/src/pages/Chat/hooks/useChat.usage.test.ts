import { describe, expect, it } from "vitest";
import { convertHistoryMessages } from "./useChat";
import { collectTurnToolMedia } from "../../../utils/collectTurnToolMedia";
import { splitAssistantTurn } from "../utils/messageContent";

describe("history token usage", () => {
  it("normalizes provider cache details and rolls up every model call", () => {
    const messages = convertHistoryMessages([
      { role: "user", content: "hello", id: "u1" },
      {
        role: "assistant",
        content: "working",
        id: "a1",
        usage: {
          input_tokens: 100,
          output_tokens: 5,
          input_token_details: { cache_read: 70 },
        },
      },
      {
        role: "assistant",
        content: "done",
        id: "a2",
        usage: {
          input_tokens: 120,
          output_tokens: 6,
          input_token_details: { cache_read: 90 },
          output_token_details: { reasoning: 2 },
        },
      },
    ]);

    expect(messages[1]?.usage).toBeUndefined();
    expect(messages[2]?.usage).toMatchObject({
      input_tokens: 220,
      uncached_input_tokens: 60,
      cache_read_tokens: 160,
      cache_write_tokens: 0,
      output_tokens: 11,
      reasoning_tokens: 2,
      total_tokens: 231,
      model_calls: 2,
      last_input_tokens: 120,
    });
  });

  it("maps inbound_attachments from the history API into gallery attachments", () => {
    const messages = convertHistoryMessages(
      [
        {
          role: "user",
          content: [{ type: "text", text: "这图是啥" }],
          id: "u1",
          inbound_attachments: [
            {
              filename: "1787277960_baidu_map.png",
              media_type: "image/png",
              kind: "image",
              workspace_path: "inbound/1787277960_baidu_map.png",
            },
          ],
        },
      ],
      "agent_1",
    );
    expect(messages).toHaveLength(1);
    expect(messages[0]?.content).toBe("这图是啥");
    expect(messages[0]?.attachments?.[0]).toMatchObject({
      workspacePath: "inbound/1787277960_baidu_map.png",
      kind: "image",
    });
    expect(messages[0]?.attachments?.[0]?.url).toContain(
      "/api/agents/agent_1/",
    );
  });

  it("restores a sent file on the assistant message after refresh", () => {
    const messages = convertHistoryMessages(
      [
        {
          role: "assistant",
          id: "a1",
          team_wrapup: true,
          content: [
            { type: "text", text: "PPT文件已发给你" },
            {
              type: "file",
              filename: "deck.pptx",
              media_type:
                "application/vnd.openxmlformats-officedocument.presentationml.presentation",
              workspace_path: "/agents/50VTYY/deck.pptx",
            },
          ],
        },
      ],
      "50VTYY",
    );
    expect(messages[0]?.content).toContain("PPT文件已发给你");
    expect(messages[0]?.attachments?.[0]).toMatchObject({
      filename: "deck.pptx",
      workspacePath: "/agents/50VTYY/deck.pptx",
      kind: "file",
    });
    expect(messages[0]?.attachments?.[0]?.url).toContain(
      "/api/agents/50VTYY/workspace/download?path=",
    );
    expect(messages[0]?.attachments?.[0]?.url).toContain("deck.pptx");
  });

  it("restores a send_file tool result as a file card", () => {
    const messages = convertHistoryMessages(
      [
        {
          role: "tool",
          id: "t1",
          content: [
            {
              type: "tool_result",
              id: "call-send",
              name: "send_file_to_user",
              output: '{"type":"file"}',
            },
            {
              type: "file",
              filename: "deck.pptx",
              workspace_path: "/agents/50VTYY/deck.pptx",
            },
          ],
        },
      ],
      "50VTYY",
    );
    expect(messages[0]?.toolData?.name).toBe("send_file_to_user");
    expect(messages[0]?.attachments?.[0]).toMatchObject({
      filename: "deck.pptx",
      workspacePath: "/agents/50VTYY/deck.pptx",
      kind: "file",
    });
  });

  it("keeps a team member speaker on the history bubble", () => {
    const messages = convertHistoryMessages([
      { role: "user", content: "ask the doctor", id: "u1" },
      { role: "assistant", content: "I will ask", id: "h1" },
      {
        role: "assistant",
        content: "please rest",
        id: "m1",
        agent_id: "doctor",
      },
      {
        role: "assistant",
        content: "that is the wrap-up",
        id: "w1",
        agent_id: "host",
        team_wrapup: true,
      },
    ]);
    expect(messages[1]?.speakerAgentId).toBeUndefined();
    expect(messages[2]?.speakerAgentId).toBe("doctor");
    expect(messages[3]?.teamWrapup).toBe(true);
    expect(messages[3]?.speakerAgentId).toBe("host");
  });

  it("rewrites peer team speakers onto local Bridge shadow ids", () => {
    const room = "bridge:cid:host";
    const messages = convertHistoryMessages(
      [
        { role: "user", content: "ask the doctor", id: "u1" },
        {
          role: "assistant",
          content: "please rest",
          id: "m1",
          agent_id: "doctor",
        },
        {
          role: "assistant",
          content: "wrap",
          id: "w1",
          agent_id: "host",
        },
      ],
      room,
    );
    expect(messages[1]?.speakerAgentId).toBe("bridge:cid:doctor");
    expect(messages[2]?.speakerAgentId).toBe("bridge:cid:host");
  });

  it("maps stamped edited_files onto history bubbles for the edit card", () => {
    const messages = convertHistoryMessages([
      { role: "user", content: "write a plan", id: "u1" },
      {
        role: "assistant",
        content: "done",
        id: "m1",
        agent_id: "doctor",
        edited_files: ["notes/plan.md", ""],
      },
    ]);
    expect(messages[1]?.editedFiles).toEqual(["notes/plan.md"]);
    expect(messages[1]?.speakerAgentId).toBe("doctor");
  });

  it("maps persisted stream errors to assistant error bubbles", () => {
    const messages = convertHistoryMessages([
      { role: "user", content: "continue this", id: "u1" },
      { role: "assistant", content: "partial answer", id: "a1" },
      {
        role: "assistant",
        content: "模型服务返回余额或额度不足。",
        id: "a2",
        status: "error",
        error_code: "TOKEN_QUOTA_EXCEEDED",
      },
    ]);

    expect(messages).toHaveLength(3);
    expect(messages[1]?.content).toBe("partial answer");
    expect(messages[1]?.status).toBe("done");
    expect(messages[2]?.status).toBe("error");
    expect(messages[2]?.errorInfo).toMatchObject({
      code: "TOKEN_QUOTA_EXCEEDED",
      source: "history",
    });
  });

  it("promotes an unanswered ask_user_question tool call into a pending card", () => {
    const messages = convertHistoryMessages([
      { role: "user", content: "help me choose", id: "u1" },
      {
        role: "assistant",
        id: "a1",
        content: [
          {
            type: "tool_use",
            name: "ask_user_question",
            id: "call-1",
            input: {
              questions: [{ question: "Which database?", header: "Storage" }],
            },
          },
        ],
      },
    ]);
    expect(messages[1]?.hitlData?.status).toBe("pending");
    expect(messages[1]?.hitlData?.action_requests?.[0]?.name).toBe(
      "ask_user_question",
    );
    expect(messages[1]?.status).toBe("done");
  });

  it("keeps a decision notice on the tool turn so history can fold it", () => {
    const messages = convertHistoryMessages([
      { role: "user", content: "读一下 pdf", id: "u1" },
      {
        role: "assistant",
        id: "a1",
        content: [
          {
            type: "tool_use",
            name: "read_file",
            id: "call-1",
            input: { path: "notes.pdf" },
          },
        ],
        decision: {
          kind: "decision",
          model: "typesafe/jev-1.13",
          empty: false,
          parts: [{ kind: "skill", kept: [{ name: "pdf", score: 0.9 }] }],
        },
      },
      {
        role: "tool",
        id: "t1",
        content: [
          {
            type: "tool_result",
            id: "call-1",
            name: "read_file",
            output: "ok",
          },
        ],
      },
      { role: "assistant", content: "读完了", id: "a2" },
    ]);
    const split = splitAssistantTurn(messages.slice(1));
    expect(split.processSteps[0]).toMatchObject({
      kind: "decision",
      notice: { model: "typesafe/jev-1.13" },
    });
    expect(split.tools).toHaveLength(1);
  });

  it("keeps a decision-only history row", () => {
    const messages = convertHistoryMessages([
      { role: "user", content: "直接回答", id: "u1" },
      {
        role: "assistant",
        content: "",
        id: "a1",
        decision: {
          kind: "decision",
          model: "laya",
          empty: true,
          parts: [],
        },
      },
    ]);
    expect(messages).toHaveLength(2);
    expect(messages[1]?.decision?.model).toBe("laya");
  });

  it("sums decision savings across the model calls in one turn", () => {
    const messages = convertHistoryMessages([
      { role: "user", content: "读一下", id: "u1" },
      {
        role: "assistant",
        content: "先看",
        id: "a1",
        usage: { input_tokens: 100, output_tokens: 5, decision_saved: 4000 },
      },
      {
        role: "assistant",
        content: "看完了",
        id: "a2",
        usage: { input_tokens: 120, output_tokens: 6, decision_saved: 4000 },
      },
    ]);
    expect(messages[1]?.usage).toBeUndefined();
    expect(messages[2]?.usage?.decision_saved).toBe(8000);
  });

  it("keeps a sent-file card on a managed delivery tool", () => {
    const messages = convertHistoryMessages(
      [
        { role: "user", content: "把文件发我", id: "u1" },
        {
          role: "assistant",
          id: "a1",
          content: [
            {
              type: "tool_use",
              name: "send_file_to_user",
              id: "call-send",
              input: { file_path: "hello.txt" },
            },
          ],
        },
        {
          role: "tool",
          id: "t1",
          content: [
            {
              type: "tool_result",
              id: "call-send",
              name: "send_file_to_user",
              output: JSON.stringify({
                type: "file",
                path: "/home/wally/.octop/agents/CF6VW5/hello.txt",
                filename: "hello.txt",
                media_type: "text/plain",
                octop_delivery: "send_file_to_user",
              }),
            },
            {
              type: "file",
              workspace_path: "/home/wally/.octop/agents/CF6VW5/hello.txt",
              filename: "hello.txt",
              media_type: "text/plain",
            },
          ],
        },
      ],
      "CF6VW5",
    );
    const tool = messages.find((message) => message.toolData);
    expect(tool?.toolData?.name).toBe("send_file_to_user");
    expect(tool?.attachments?.[0]?.filename).toBe("hello.txt");
    const media = collectTurnToolMedia(
      splitAssistantTurn(messages.filter((message) => message.role !== "user")),
      "CF6VW5",
    );
    expect(media.files.map((file) => file.filename)).toContain("hello.txt");
  });
});
