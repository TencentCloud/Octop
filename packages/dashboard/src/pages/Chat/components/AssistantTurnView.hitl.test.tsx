import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ChatMessage } from "../hooks/useChat";
import { COLLAPSE_THINKING_TEAM_KEY } from "../hooks/useCollapseThinking";
import AssistantTurnView from "./AssistantTurnView";
import TurnOutcomeNotice from "./TurnOutcomeNotice";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, opts?: string | { defaultValue?: string }) => {
      if (typeof opts === "string") return opts;
      return opts?.defaultValue ?? key;
    },
    i18n: { exists: () => false },
  }),
}));

vi.mock("react-router-dom", () => ({
  useNavigate: () => vi.fn(),
}));

vi.mock("@/hooks/useServerTimezone", () => ({
  useServerTimezone: () => "UTC",
}));

vi.mock("@/hooks/useCurrentUser", () => ({
  useCurrentUser: () => ({ username: "ada", display_name: "Ada" }),
}));

vi.mock("@/context/VoiceOutputContext", () => ({
  useVoiceOutputContext: () => ({ speakingId: null, speak: vi.fn() }),
}));

vi.mock("@/context/AgentContext", () => ({
  useAgent: () => ({
    activeAgentId: "host",
    activeAgent: {
      agent_id: "host",
      name: "主持团队",
      kind: "team",
      icon_name: "bot",
    },
    agents: [
      {
        agent_id: "host",
        name: "主持团队",
        kind: "team",
        icon_name: "bot",
      },
    ],
  }),
}));

function message(
  extra: Partial<ChatMessage> & Pick<ChatMessage, "id">,
): ChatMessage {
  return {
    role: "assistant",
    content: "",
    status: "done",
    timestamp: 1,
    ...extra,
  };
}

describe("AssistantTurnView approval", () => {
  it("keeps the answer that arrived before the approval card", () => {
    render(
      <AssistantTurnView
        messages={[
          message({ id: "text", content: "磁盘还剩 8G" }),
          message({
            id: "tool",
            toolData: { name: "execute", arguments: "{}" },
          }),
          message({
            id: "card",
            hitlData: {
              action_requests: [{ name: "execute", args: { command: "df" } }],
              status: "pending",
            },
          }),
        ]}
      />,
    );

    expect(screen.getByText("磁盘还剩 8G")).toBeInTheDocument();
    expect(screen.getByText("Confirm this action")).toBeInTheDocument();
  });

  it("keeps host wrap-up below the divider and leaves the decision collapsed", () => {
    render(
      <AssistantTurnView
        messages={[
          message({
            id: "wrap",
            content: "今天就到这里",
            teamWrapup: true,
            speakerAgentId: "host",
            decision: {
              model: "laya",
              empty: false,
              parts: [
                { kind: "result", kept: [{ name: "结果充分", score: 0.91 }] },
              ],
            },
          }),
        ]}
      />,
    );

    const badge = screen.getByText("主持人总结");
    const answer = screen.getByText("今天就到这里");
    expect(
      badge.compareDocumentPosition(answer) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(screen.getByText(/决策模型/)).toBeInTheDocument();
    expect(screen.queryByText(/结果充分/)).not.toBeInTheDocument();
  });

  it("does not flash a lone decision row before tools arrive", () => {
    localStorage.setItem(COLLAPSE_THINKING_TEAM_KEY, "true");
    const decision = {
      model: "laya",
      empty: true,
      parts: [],
    };
    const { rerender } = render(
      <AssistantTurnView
        isTurnInProgress
        messages={[
          message({
            id: "pending",
            status: "streaming",
            decision,
          }),
        ]}
      />,
    );
    expect(screen.queryByText(/决策模型/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();

    rerender(
      <AssistantTurnView
        isTurnInProgress
        messages={[
          message({
            id: "pending",
            status: "done",
            decision,
          }),
          message({
            id: "tool",
            status: "streaming",
            toolData: { name: "execute", arguments: "{}" },
          }),
        ]}
      />,
    );
    const summary = screen.getByRole("button", { name: /正在调用工具/ });
    expect(screen.queryByText(/决策模型/)).not.toBeInTheDocument();
    fireEvent.click(summary);
    expect(screen.getByText(/决策模型/)).toBeInTheDocument();
  });
});

describe("AssistantTurnView elapsed", () => {
  it("hides the duration when the finished reply has no thinking", () => {
    const { container } = render(
      <AssistantTurnView
        messages={[
          message({
            id: "answer",
            content: "磁盘还剩 8G",
            durationMs: 8_400,
          }),
        ]}
      />,
    );
    expect(container.querySelector("[data-slot='reply-elapsed']")).toBeNull();
    expect(screen.queryByText(/耗时/)).not.toBeInTheDocument();
    expect(screen.getByText("磁盘还剩 8G")).toBeInTheDocument();
  });

  it("shows the duration on the thinking row", () => {
    const { container } = render(
      <AssistantTurnView
        messages={[
          message({
            id: "answer",
            content: "磁盘还剩 8G",
            durationMs: 8_400,
            contentBlocks: [
              { type: "thinking", content: "先看磁盘" },
              { type: "text", content: "磁盘还剩 8G" },
            ],
          }),
        ]}
      />,
    );
    expect(container.querySelector("[data-slot='reply-elapsed']")).toBeNull();
    expect(
      screen.getByRole("button", { name: "耗时 {{seconds}} 秒" }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/深度思考/)).not.toBeInTheDocument();
  });

  it("shows the duration only once across a HITL segment and trailing process", () => {
    render(
      <AssistantTurnView
        messages={[
          message({
            id: "pre-thinking",
            durationMs: 15_000,
            contentBlocks: [{ type: "thinking", content: "先分析问题" }],
          }),
          message({
            id: "card",
            hitlData: {
              action_requests: [{ name: "ask_user", args: { q: "哪一类？" } }],
              status: "rejected",
            },
          }),
          message({
            id: "post-thinking",
            durationMs: 15_000,
            contentBlocks: [{ type: "thinking", content: "继续处理" }],
          }),
          message({
            id: "post-err",
            status: "error",
            content: "模型调用失败",
          }),
        ]}
      />,
    );
    expect(
      screen.getAllByRole("button", { name: "耗时 {{seconds}} 秒" }),
    ).toHaveLength(1);
  });
});

describe("AssistantTurnView turnNotice", () => {
  it("renders the stopped notice between the reply body and the action row", () => {
    const { container } = render(
      <AssistantTurnView
        messages={[message({ id: "answer", content: "部分回复内容" })]}
        onRegenerate={vi.fn()}
        turnNotice={
          <TurnOutcomeNotice
            variant="inline"
            lastTurn={{
              id: "t1",
              status: "aborted",
              phase: "ended",
              resume_count: 0,
            }}
            canResume={false}
            isStreaming={false}
            onResume={vi.fn()}
          />
        }
      />,
    );

    const body = screen.getByText("部分回复内容");
    const noticeSlot = container.querySelector(
      "[data-slot='turn-status-notice']",
    );
    const regenBtn = screen.getByRole("button", { name: "重新生成" });

    expect(noticeSlot).not.toBeNull();
    expect(noticeSlot).toHaveTextContent("chat.turn.aborted");
    expect(
      body.compareDocumentPosition(noticeSlot!) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      noticeSlot!.compareDocumentPosition(regenBtn) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("still renders the stopped notice when stopped after a HITL segment with no trailing answer", () => {
    render(
      <AssistantTurnView
        messages={[
          message({ id: "pre-text", content: "准备执行命令" }),
          message({
            id: "tool",
            toolData: { name: "execute", arguments: "{}" },
          }),
          message({
            id: "card",
            hitlData: {
              action_requests: [{ name: "execute", args: { command: "ls" } }],
              status: "rejected",
            },
          }),
        ]}
        turnNotice={
          <TurnOutcomeNotice
            variant="inline"
            lastTurn={{
              id: "t2",
              status: "aborted",
              phase: "ended",
              resume_count: 0,
            }}
            canResume={false}
            isStreaming={false}
            onResume={vi.fn()}
          />
        }
      />,
    );

    expect(screen.getByText("准备执行命令")).toBeInTheDocument();
    const notice = screen
      .getByText("chat.turn.aborted")
      .closest("[role='status']");
    expect(notice).not.toBeNull();
    expect(notice?.className).toContain("turnOutcome_aborted");
  });
});
