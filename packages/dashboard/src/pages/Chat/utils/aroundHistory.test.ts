import { describe, expect, it } from "vitest";
import {
  convertAroundMessages,
  mergeAroundPages,
  normalizeAroundRole,
} from "./aroundHistory";

describe("around history conversion", () => {
  it("keeps duplicate bodies distinct by anchor_key when message_id is missing", () => {
    const rows = convertAroundMessages([
      {
        anchor_key: "seq:1:4",
        seq: 4,
        message_id: null,
        role: "assistant",
        message: { role: "assistant", content: "same body" },
        created_at: 1,
      },
      {
        anchor_key: "seq:1:5",
        seq: 5,
        message_id: null,
        role: "assistant",
        message: { role: "assistant", content: "same body" },
        created_at: 2,
      },
    ]);
    expect(rows.map((row) => row.anchorKey)).toEqual(["seq:1:4", "seq:1:5"]);
    expect(rows[0].id).toBe("seq:1:4");
    expect(rows[1].id).toBe("seq:1:5");
  });

  it("dedupes overlapping older pages by anchor_key", () => {
    const first = convertAroundMessages([
      {
        anchor_key: "msg:a",
        seq: 2,
        message_id: "a",
        role: "user",
        message: { role: "user", content: "hello", id: "a" },
        created_at: 1,
      },
    ]);
    const older = convertAroundMessages([
      {
        anchor_key: "msg:a",
        seq: 2,
        message_id: "a",
        role: "user",
        message: { role: "user", content: "hello", id: "a" },
        created_at: 1,
      },
      {
        anchor_key: "msg:b",
        seq: 1,
        message_id: "b",
        role: "user",
        message: { role: "user", content: "earlier", id: "b" },
        created_at: 0,
      },
    ]);
    const merged = mergeAroundPages(first, older, "older");
    expect(merged.map((row) => row.anchorKey)).toEqual(["msg:b", "msg:a"]);
  });

  it("preserves user role from a projected human message", () => {
    const rows = convertAroundMessages([
      {
        anchor_key: "msg:key",
        seq: 1,
        message_id: "key",
        role: "human",
        message: { content: "example", type: "human" },
        created_at: 2222,
      },
    ]);
    expect(rows[0]?.role).toBe("user");
  });

  it("maps LangChain ai rows onto assistant", () => {
    expect(normalizeAroundRole("ai")).toBe("assistant");
    const rows = convertAroundMessages([
      {
        anchor_key: "msg:ai",
        seq: 2,
        message_id: "ai",
        role: "ai",
        message: { content: "reply", type: "ai" },
        created_at: 3,
      },
    ]);
    expect(rows[0]?.role).toBe("assistant");
  });

  it("keeps parallel tool calls and does not resurrect folded tool result rows", () => {
    const rows = convertAroundMessages([
      {
        anchor_key: "msg:call",
        seq: 10,
        message_id: "call",
        role: "assistant",
        message: {
          role: "assistant",
          id: "call",
          content: [
            { type: "tool_use", id: "c1", name: "ls", input: { path: "." } },
            {
              type: "tool_use",
              id: "c2",
              name: "read_file",
              input: { path: "a.txt" },
            },
          ],
        },
        created_at: 1700000000,
      },
      {
        anchor_key: "msg:res1",
        seq: 11,
        message_id: "res1",
        role: "tool",
        message: {
          role: "tool",
          id: "res1",
          content: [
            { type: "tool_result", id: "c1", name: "ls", output: "a.txt" },
          ],
        },
        created_at: 1700000001,
      },
      {
        anchor_key: "msg:res2",
        seq: 12,
        message_id: "res2",
        role: "tool",
        message: {
          role: "tool",
          id: "res2",
          content: [
            {
              type: "tool_result",
              id: "c2",
              name: "read_file",
              output: "hello",
            },
          ],
        },
        created_at: 1700000002,
      },
    ]);
    expect(rows.map((r) => r.toolData?.name)).toEqual(["ls", "read_file"]);
    expect(rows.every((r) => r.anchorKey === "msg:call")).toBe(true);
    expect(rows.map((r) => r.toolData?.output)).toEqual(["a.txt", "hello"]);
    expect(rows.some((r) => r.role === "tool" && !r.toolData)).toBe(false);

    const merged = mergeAroundPages([], rows, "older");
    expect(merged).toHaveLength(2);
  });
});
