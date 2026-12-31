import type { ReactNode } from "react";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import MessageList from "./MessageList";
import type { ChatMessage } from "../hooks/useChat";

vi.mock("../../../context/AgentContext", () => ({
  useAgent: () => ({
    activeAgent: { agent_id: "host", name: "助手", icon_name: "bot" },
    agents: [],
  }),
}));

vi.mock("./MessageBubble", () => ({
  default: ({ message }: { message: ChatMessage }) => (
    <div data-testid={`user-${message.id}`}>{message.content}</div>
  ),
}));

vi.mock("./AssistantTurnView", () => ({
  default: ({
    messages,
    turnNotice,
  }: {
    messages: ChatMessage[];
    turnNotice?: ReactNode;
  }) => (
    <div data-testid={`assistant-${messages[0]?.id}`}>
      {messages.map((message) => (
        <div key={message.id}>{message.content}</div>
      ))}
      {turnNotice ? (
        <div data-testid={`attached-notice-${messages[0]?.id}`}>
          {turnNotice}
        </div>
      ) : null}
    </div>
  ),
}));

vi.mock("./TurnTimelineRail", () => ({
  default: () => null,
}));

function msg(id: string, role: ChatMessage["role"]): ChatMessage {
  return {
    id,
    role,
    content: id,
    timestamp: 1,
  };
}

describe("MessageList turnNotice placement", () => {
  it("attaches turnNotice to the last assistant turn when it follows the latest user message", () => {
    render(
      <MessageList
        messages={[msg("u1", "user"), msg("a1", "assistant")]}
        turnNotice={<div role="status">已停止</div>}
      />,
    );

    expect(screen.getByTestId("attached-notice-a1")).toHaveTextContent(
      "已停止",
    );
  });

  it("renders turnNotice in the footer instead of attaching to an earlier turn when a newer user message exists", () => {
    render(
      <MessageList
        messages={[
          msg("u1", "user"),
          msg("a1", "assistant"),
          msg("u2", "user"),
        ]}
        turnNotice={<div role="status">已停止</div>}
      />,
    );

    expect(screen.queryByTestId("attached-notice-a1")).toBeNull();
    const user2 = screen.getByTestId("user-u2");
    const notice = screen.getByRole("status");
    expect(notice).toHaveTextContent("已停止");
    expect(
      user2.compareDocumentPosition(notice) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });
});
