import { describe, expect, it } from "vitest";
import type { ChatMessage } from "../hooks/useChat";
import { conversationFindText } from "./conversationFindText";

function findText(...parts: Partial<ChatMessage>[]) {
  const messages = parts.map(
    (part, i): ChatMessage => ({
      id: String(i),
      timestamp: 0,
      role: "assistant",
      content: "",
      ...part,
    }),
  );
  return conversationFindText({ messages, isGroup: true });
}

describe("conversationFindText", () => {
  it("keeps user input literal and ignores system and raw tool rows", () => {
    const content = "**搜索** `foo_bar`";
    expect(findText({ role: "user", content })).toBe(content);
    expect(findText({ role: "system", content })).toBe("");
    expect(findText({ role: "tool", content })).toBe("");
  });

  it("projects only the final answer of a completed tool turn", () => {
    expect(
      findText(
        { content: "准备查询" },
        { role: "tool", toolData: { name: "run", output: "internal output" } },
        { type: "reasoning", content: "hidden" },
        {
          contentBlocks: [
            { type: "thinking", content: "secret" },
            { type: "text", content: "<think>hidden</think>已完成" },
          ],
        },
      ),
    ).toBe("已完成");
  });

  it("preserves both answers around an approval without the card text", () => {
    expect(
      findText(
        { content: "需要批准" },
        { content: "approve", hitlData: { action_requests: [] } },
        { content: "已批准" },
      ),
    ).toBe("需要批准\n已批准");
  });

  it("keeps link labels and code, including Markdown literals in fenced code", () => {
    const content =
      "## **搜索**[项目](https://example.org) `foo_bar`\n```ts\nconst link = '[x](y)'\n```";
    expect(findText({ content }).trim()).toBe(
      "搜索项目 foo_bar\nconst link = '[x](y)'",
    );
  });
});
