import { forwardRef } from "react";
import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import MessageList from "./MessageList";
import type { ChatMessage } from "../hooks/useChat";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (_key: string, fallback?: string) => fallback ?? _key,
  }),
}));

vi.mock("../../../context/AgentContext", () => ({
  useAgent: () => ({
    activeAgent: { agent_id: "host", name: "助手", icon_name: "bot" },
    agents: [],
  }),
}));

vi.mock("./MessageBubble", () => ({
  default: ({ message }: { message: ChatMessage }) => (
    <div>{message.content}</div>
  ),
}));

vi.mock("./AssistantTurnView", () => ({
  default: ({ messages }: { messages: ChatMessage[] }) => (
    <div>{messages.map((message) => message.content).join(" ")}</div>
  ),
}));

vi.mock("./TurnTimelineRail", () => ({
  default: () => null,
}));

vi.mock("./ScrollToBottomButton", () => ({
  default: () => null,
}));

vi.mock("react-virtuoso", () => ({
  Virtuoso: forwardRef(function Virtuoso(
    {
      data,
      itemContent,
      context,
    }: {
      data: Array<{ messages: ChatMessage[] }>;
      itemContent: (
        index: number,
        group: { messages: ChatMessage[] },
      ) => unknown;
      context?: { footer?: unknown };
    },
    _ref,
  ) {
    return (
      <div data-testid="virtuoso">
        {data.map((group, index) => (
          <div key={group.messages[0]?.id ?? index}>
            {itemContent(index, group) as never}
          </div>
        ))}
        {context?.footer as never}
      </div>
    );
  }),
}));

function message(
  id: string,
  role: ChatMessage["role"],
  anchorKey: string,
): ChatMessage {
  return {
    id,
    role,
    content: id,
    timestamp: 1,
    anchorKey,
  };
}

describe("MessageList search anchors", () => {
  const scrollIntoView = vi.fn();
  const original = Element.prototype.scrollIntoView;

  beforeEach(() => {
    Element.prototype.scrollIntoView = scrollIntoView;
  });

  afterEach(() => {
    Element.prototype.scrollIntoView = original;
    scrollIntoView.mockReset();
  });

  it("locates a grouped assistant target and does not jump back after paging", () => {
    const first = [
      message("u1", "user", "msg:u1"),
      message("a1", "assistant", "msg:a1"),
      message("a2", "assistant", "msg:a2"),
    ];
    const { rerender } = render(
      <MessageList messages={first} targetAnchorKey="msg:a2" />,
    );
    expect(document.querySelector('[data-anchor-key="msg:a2"]')).toBeTruthy();
    expect(scrollIntoView).toHaveBeenCalled();
    const calls = scrollIntoView.mock.calls.length;
    rerender(
      <MessageList
        messages={[message("u0", "user", "msg:u0"), ...first]}
        targetAnchorKey="msg:a2"
      />,
    );
    expect(scrollIntoView.mock.calls.length).toBe(calls);
  });

  it("shows newer loading on long lists and empty-window fallback copy", () => {
    const messages = Array.from({ length: 32 }, (_, index) =>
      message(
        `m${index}`,
        index % 2 === 0 ? "user" : "assistant",
        `msg:${index}`,
      ),
    );
    render(
      <MessageList
        messages={messages}
        historyHasNewer
        onLoadNewerHistory={() => undefined}
        anchorNotice="empty"
      />,
    );
    expect(screen.getByTestId("virtuoso")).toBeInTheDocument();
    expect(screen.getByText("加载更新的消息")).toBeInTheDocument();
    expect(
      screen.getByText("没有找到这条命中附近的消息，已回到最新记录。"),
    ).toBeInTheDocument();
  });
});
