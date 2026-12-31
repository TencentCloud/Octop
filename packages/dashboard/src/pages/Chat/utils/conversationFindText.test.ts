import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { describe, expect, it } from "vitest";
import { findTextRanges } from "@/utils/domSearchHighlight";
import type { ChatMessage } from "../hooks/useChat";
import {
  conversationFindText,
  createConversationCounter,
} from "./conversationFindText";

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
  it.each([
    ["A _test_ client", "A test client"],
    ["Use foo\\_bar", "foo_bar"],
    ["foo &amp; bar", "foo & bar"],
    ["见~~旧~~[文档](https://example.org)", "见旧文档"],
    ["| 项目 | 进度 |\n|---|---|\n| A | B |", "AB", 0],
  ] as const)(
    "counts %s equally before and after mounting",
    (content, query, expected = 1) => {
      const group = {
        isGroup: true,
        messages: [
          { role: "assistant" as const, content, id: "a", timestamp: 0 },
        ],
      };
      const count = createConversationCounter();
      const root = document.createElement("article");
      root.innerHTML = renderToStaticMarkup(
        createElement(ReactMarkdown, {
          remarkPlugins: [remarkGfm],
          children: content,
        }),
      );
      expect(findTextRanges(root, query)).toHaveLength(expected);
      expect(count(group, query)).toBe(expected);
    },
  );

  it("defers cold parsing but reuses text across queries until a message changes", () => {
    const first = {
      role: "assistant" as const,
      content: "**one**",
      id: "a",
      timestamp: 0,
    };
    const second = { ...first, id: "b", content: "two" };
    const group = { isGroup: true, messages: [first, second] };
    const count = createConversationCounter();
    const yieldNow = () => true;
    expect(count(group, "one", undefined, yieldNow)).toBeUndefined();
    expect(count(group, "one")).toBe(1);
    expect(
      count(
        { ...group, messages: [...group.messages] },
        "two",
        undefined,
        yieldNow,
      ),
    ).toBe(1);
    expect(
      count(
        { ...group, messages: [first, { ...second, content: "three" }] },
        "two",
      ),
    ).toBe(0);
  });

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
