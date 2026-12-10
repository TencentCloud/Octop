import { describe, expect, it } from "vitest";
import {
  makeChatHistoryReference,
  splitChatHistoryReference,
  withChatHistoryReferences,
} from "./chatHistoryReference";

describe("chat history references", () => {
  it("attaches the selected dialogue to the current request and excludes tools", () => {
    const reference = makeChatHistoryReference("prior", "Design notes", [
      { role: "user", content: "Use the blue palette." },
      { role: "tool", content: "Unrelated tool output" },
      { role: "assistant", content: "Blue palette confirmed." },
    ]);
    const message = withChatHistoryReferences("Summarize the decision", [
      reference,
    ]);
    expect(message.startsWith("Summarize the decision\n")).toBe(true);
    expect(message).toContain("Design notes");
    expect(message).toContain("Use the blue palette.");
    expect(message).toContain("Blue palette confirmed.");
    expect(message).not.toContain("Unrelated tool output");
    expect(withChatHistoryReferences("Same prompt")).toBe("Same prompt");
  });

  it("keeps recent excerpts in chronological order within the character budget", () => {
    const reference = makeChatHistoryReference("prior", "Long thread", [
      { role: "user", content: "older" },
      ...Array.from({ length: 5 }, () => ({
        role: "assistant",
        content: "a".repeat(3100),
      })),
      { role: "user", content: "latest" },
    ]);
    expect(reference.excerpts.at(-1)?.text).toBe("latest");
    expect(reference.excerpts.some((message) => message.text === "older")).toBe(
      false,
    );
    expect(
      reference.excerpts.reduce((n, message) => n + message.text.length, 0),
    ).toBeLessThan(12010);
  });
});

it("shows only the draft and title while retaining the exact context for editing", () => {
  const reference = makeChatHistoryReference("prior", "测试12月10日", [
    { role: "assistant", content: "Long quoted history." },
  ]);
  const stored = withChatHistoryReferences("简单概述下", [reference]);
  const presentation = splitChatHistoryReference(stored);
  expect(presentation.text).toBe("简单概述下");
  expect(presentation.titles).toEqual(["测试12月10日"]);
  expect(presentation.text + presentation.suffix).toBe(stored);
  expect(splitChatHistoryReference(stored + " trailing text").text).toBe(
    stored + " trailing text",
  );
});

it("includes multiple conversations and continues to display old single-reference messages", () => {
  const first = makeChatHistoryReference("first", "First conversation", [
    { role: "user", content: "First fact" },
  ]);
  const second = makeChatHistoryReference("second", "Second conversation", [
    { role: "assistant", content: "Second fact" },
  ]);
  const stored = withChatHistoryReferences("Compare both", [first, second]);
  expect(stored).toContain("First fact");
  expect(stored).toContain("Second fact");
  expect(splitChatHistoryReference(stored).titles).toEqual([
    "First conversation",
    "Second conversation",
  ]);
  const legacy = stored.replace(
    /\{"conversations":.*\}/,
    JSON.stringify({ title: first.title, messages: first.excerpts }),
  );
  expect(splitChatHistoryReference(legacy).titles).toEqual([
    "First conversation",
  ]);
});
