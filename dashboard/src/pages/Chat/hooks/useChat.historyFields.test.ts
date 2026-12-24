import { expect, it } from "vitest";
import { convertHistoryMessages, extractAttachments } from "./useChat";

const url = "https://example.invalid/cover.png";

it("falls back to usable attachment fields and drops only unreadable attachments", () => {
  const attachments = extractAttachments([
    null,
    7,
    [],
    { type: "image", url: { url } },
    {
      type: "image",
      url: { url },
      source: { type: "url", url },
      filename: [],
      name: "cover.png",
    },
    {
      type: "file",
      source: { type: "url", url: { href: url } },
      filename: {},
      media_type: 42,
      workspace_path: "inbound/doc.pdf",
    },
  ]);
  expect(attachments).toMatchObject([
    { kind: "image", url, filename: "cover.png" },
    { kind: "file", url: "", workspacePath: "inbound/doc.pdf" },
  ]);
  expect(JSON.stringify(attachments)).not.toContain("[object Object]");
});

it("preserves image_url objects, base64, workspace and preview URLs", () => {
  expect(
    extractAttachments([
      { type: "image_url", image_url: { url } },
      {
        type: "image",
        source: { type: "base64", media_type: "image/png", data: "AQID" },
      },
      { type: "file", url: "workspace://inbound/doc.pdf" },
      { type: "video", preview_url: "/api/preview", url },
    ]),
  ).toMatchObject([
    { kind: "image", url },
    { kind: "image", url: "data:image/png;base64,AQID" },
    { kind: "file", workspacePath: "inbound/doc.pdf" },
    { kind: "video", url: "/api/preview" },
  ]);
});

it("keeps valid text, attachment metadata and neighboring messages", () => {
  const messages = convertHistoryMessages([
    { role: "user", content: "before" },
    {
      role: "user",
      content: [
        null,
        { type: "text", text: [] },
        { type: "text", text: "keep" },
        { type: "image_url", image_url: { url: {} } },
      ],
      inbound_attachments: [
        { workspace_path: {} },
        { workspace_path: "inbound/doc.pdf", filename: {}, media_type: 42 },
      ],
    },
    { role: "assistant", content: "after", agent_id: "writer" },
  ]);
  expect(messages.map((m) => m.content)).toEqual(["before", "keep", "after"]);
  expect(messages[1].attachments).toMatchObject([
    { workspacePath: "inbound/doc.pdf", filename: "attachment" },
  ]);
  expect(messages[2].speakerAgentId).toBe("writer");
  expect(JSON.stringify(messages)).not.toContain("[object Object]");
});

it.each(["call", "toString"])(
  "pairs tool %s without coercing an invalid id",
  (id) => {
    const messages = convertHistoryMessages([
      {
        role: "assistant",
        content: [{ type: "tool_use", name: "ls", id, input: {} }],
      },
      {
        role: "tool",
        content: [{ type: "tool_result", id: [id], output: "wrong" }],
      },
      {
        role: "tool",
        content: [{ type: "tool_result", id, output: { ok: true } }],
      },
    ]);
    expect(messages[0].toolData).toMatchObject({
      callId: id,
      name: "ls",
      output: '{"ok":true}',
    });
    expect(messages[1].toolData?.output).toBe("wrong");
  },
);

it("ignores invalid tool blocks but retains valid data outputs and approval cards", () => {
  const messages = convertHistoryMessages([
    {
      role: "assistant",
      content: [
        { type: "data", data: { name: "search", arguments: {} } },
        { type: "tool_use", name: [], id: {} },
        { type: "text", text: "keep" },
      ],
    },
    {
      role: "tool",
      content: [{ type: "data", data: { name: "ls", output: { count: 2 } } }],
    },
    {
      role: "assistant",
      content: [
        {
          type: "tool_use",
          id: "ask",
          name: "ask_user_question",
          input: { questions: [{ question: "继续吗？" }] },
        },
      ],
    },
  ]);
  expect(messages[0].content).toBe("keep");
  expect(messages[0].toolData).toBeUndefined();
  expect(messages[1].toolData?.output).toBe('{"count":2}');
  expect(messages[2].hitlData?.status).toBe("pending");
});

it("preserves steer and pairs all valid tools around malformed blocks", () => {
  const speakerFace = { name: "Alice" };
  const messages = convertHistoryMessages([
    { role: "user", steer: true, content: "continue" },
    {
      role: "assistant",
      speakerFace,
      content: [
        { type: "tool_use", id: "a", name: "ls" },
        null,
        { type: "data", data: { name: "bad", arguments: {} } },
        { type: "tool_use", id: "b", name: "read_file" },
      ],
    },
    {
      role: "tool",
      content: [
        { type: "tool_result", id: "b", output: "second" },
        { type: "image", url: { href: url } },
        { type: "tool_result", id: "a", output: "first" },
      ],
    },
  ]);
  expect(messages).toMatchObject([
    { role: "user", steer: true },
    { speakerFace, toolData: { callId: "a", output: "first" } },
    { speakerFace, toolData: { callId: "b", output: "second" } },
  ]);
});
