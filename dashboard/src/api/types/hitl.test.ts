import { describe, expect, it } from "vitest";
import {
  extractAskQuestions,
  normalizeHitlRequest,
  questionsFromUnknown,
} from "./hitl";

describe("hitl ask payload", () => {
  it("unwraps a LangGraph interrupt envelope", () => {
    const raw = normalizeHitlRequest({
      id: "int-1",
      value: {
        action_requests: [
          {
            name: "ask_user_question",
            args: { questions: [{ question: "Which DB?" }] },
          },
        ],
      },
    });
    expect(extractAskQuestions(raw.action_requests as never)).toEqual([
      {
        question: "Which DB?",
        header: undefined,
        multi_select: false,
        options: [],
      },
    ]);
  });

  it("parses questions from a JSON argument string", () => {
    expect(
      questionsFromUnknown(
        JSON.stringify({
          questions: [{ question: "Ship it?", options: [{ label: "Yes" }] }],
        }),
      ),
    ).toEqual([
      {
        question: "Ship it?",
        header: undefined,
        multi_select: false,
        options: [{ label: "Yes", description: undefined }],
      },
    ]);
  });

  it("repairs unescaped inner double quotes in stringified questions", () => {
    const malformed =
      '[{"question": "这个专家叫什么名字？", "options": [{"label": "就叫"新闻猎手"", "description": "简洁直接"}, {"label": "就叫"舆情监控专家"", "description": "偏专业感"}]}, {"question": "是否需要定时自动推送功能？", "options": [{"label": "需要"}, {"label": "不需要"}]}]';
    const parsed = extractAskQuestions([
      { name: "ask_user_question", args: { questions: malformed } },
    ]);
    expect(parsed).toEqual([
      {
        question: "这个专家叫什么名字？",
        header: undefined,
        multi_select: false,
        options: [
          { label: '就叫"新闻猎手"', description: "简洁直接" },
          { label: '就叫"舆情监控专家"', description: "偏专业感" },
        ],
      },
      {
        question: "是否需要定时自动推送功能？",
        header: undefined,
        multi_select: false,
        options: [
          { label: "需要", description: undefined },
          { label: "不需要", description: undefined },
        ],
      },
    ]);
  });
});
