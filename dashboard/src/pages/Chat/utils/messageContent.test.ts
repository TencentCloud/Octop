import { describe, expect, it } from "vitest";
import type { ChatMessage } from "../hooks/useChat";
import { splitAssistantTurn } from "./messageContent";

function assistant(
  id: string,
  content: string,
  extra: Partial<ChatMessage> = {},
): ChatMessage {
  return {
    id,
    role: "assistant",
    content,
    timestamp: 1,
    status: "done",
    ...extra,
  };
}

function toolCall(id: string): ChatMessage {
  return {
    id,
    role: "tool",
    content: "",
    timestamp: 2,
    status: "done",
    toolData: { name: "memory_save", output: "saved" },
  };
}

/** text → tool → text: the shape a 1:1 ReAct turn produces. */
function reactTurn(): ChatMessage[] {
  return [
    assistant("m-text-1", "执行清单：5 项交付 + 验证结果"),
    toolCall("m-tool"),
    assistant("m-text-2", "记档完毕。"),
  ];
}

describe("splitAssistantTurn intermediate text (#3402)", () => {
  it("keeps the earlier report in the process fold once the turn settles", () => {
    const split = splitAssistantTurn(reactTurn());

    expect(split.answerMessage?.content).toBe("记档完毕。");
    const textSteps = split.processSteps.filter((step) => step.kind === "text");
    expect(textSteps).toHaveLength(1);
    expect(textSteps[0].kind === "text" && textSteps[0].message.id).toBe(
      "m-text-1",
    );
    expect(split.tools).toHaveLength(1);
  });

  it("orders the folded text before the tool it preceded", () => {
    const split = splitAssistantTurn(reactTurn());

    const ids = split.processSteps.map((step) =>
      step.kind === "text" || step.kind === "tool"
        ? step.message.id
        : step.kind,
    );
    expect(ids).toEqual(["m-text-1", "m-tool"]);
  });

  it("joins every fragment into the answer while the turn is streaming", () => {
    const split = splitAssistantTurn(reactTurn(), {
      joinAnswerFragments: true,
    });

    expect(split.answerMessage?.content).toContain("执行清单");
    expect(split.answerMessage?.content).toContain("记档完毕。");
    expect(
      split.processSteps.filter((step) => step.kind === "text"),
    ).toHaveLength(0);
  });

  it("keeps no text step when there is no tool between the texts", () => {
    const split = splitAssistantTurn([
      assistant("m-a", "前半段"),
      assistant("m-b", "后半段"),
    ]);

    expect(split.answerMessage?.content).toContain("前半段");
    expect(split.answerMessage?.content).toContain("后半段");
    expect(
      split.processSteps.filter((step) => step.kind === "text"),
    ).toHaveLength(0);
  });

  it("leaves a single-text turn untouched", () => {
    const split = splitAssistantTurn([
      assistant("m-only", "只有一段回答"),
      toolCall("m-tool"),
    ]);

    expect(split.answerMessage?.content).toBe("只有一段回答");
    expect(
      split.processSteps.filter((step) => step.kind === "text"),
    ).toHaveLength(0);
  });
});
