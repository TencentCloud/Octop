import { forwardRef } from "react";
import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
    <div>{message.content}</div>
  ),
}));

vi.mock("./AssistantTurnView", () => ({
  default: ({ messages }: { messages: ChatMessage[] }) => (
    <div
      data-markdown-pending={messages[0]?.status === "streaming" || undefined}
    >
      {messages.map((message) => message.content).join(" ")}
    </div>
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
      scrollerRef,
      initialTopMostItemIndex,
    }: {
      data: Array<{ messages: ChatMessage[] }>;
      itemContent: (
        index: number,
        group: { messages: ChatMessage[] },
      ) => unknown;
      context?: { footer?: unknown };
      scrollerRef: (node: HTMLDivElement | null) => void;
      initialTopMostItemIndex?: number;
    },
    _ref,
  ) {
    return (
      <div
        data-testid="virtuoso"
        data-start={initialTopMostItemIndex}
        ref={scrollerRef}
      >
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
  const originalRangeRect = Object.getOwnPropertyDescriptor(
    Range.prototype,
    "getBoundingClientRect",
  );

  beforeEach(() => {
    Element.prototype.scrollIntoView = scrollIntoView;
  });

  afterEach(() => {
    Element.prototype.scrollIntoView = original;
    scrollIntoView.mockReset();
    if (originalRangeRect)
      Object.defineProperty(
        Range.prototype,
        "getBoundingClientRect",
        originalRangeRect,
      );
    else Reflect.deleteProperty(Range.prototype, "getBoundingClientRect");
    vi.restoreAllMocks();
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

  it("highlights only the target, centers its first range once and clears it on exit", () => {
    const messages = [
      message("needle above", "user", "msg:a"),
      message("a long needle and NEEDLE", "assistant", "msg:b"),
    ];
    const props = {
      messages,
      targetAnchorKey: "msg:b",
      highlightQuery: "needle",
      pauseAutoScroll: true,
      onBackToLatest: vi.fn(),
      onBackToSearch: vi.fn(),
    };
    Object.defineProperty(Range.prototype, "getBoundingClientRect", {
      configurable: true,
      value: () => ({ top: 800, height: 20 }),
    });
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
      top: 100,
      height: 400,
    } as DOMRect);
    const { rerender } = render(<MessageList {...props} />);
    const target = document.querySelector<HTMLElement>(
      '[data-anchor-key="msg:b"]',
    )!;
    expect(target).toHaveAttribute("data-search-highlight-count", "2");
    expect(
      document.querySelector('[data-anchor-key="msg:a"]'),
    ).not.toHaveAttribute("data-search-highlight-count");
    expect(screen.getByText("定位到「needle」")).toBeInTheDocument();
    expect(screen.getByText("回到搜索")).toBeInTheDocument();
    const viewport = target.closest('[class*="messageListInner"]')!
      .parentElement!;
    expect(viewport.scrollTop).toBe(510);
    viewport.scrollTop = 120;
    rerender(<MessageList {...props} messages={[...messages]} />);
    expect(viewport.scrollTop).toBe(120);
    expect(target).toHaveAttribute("data-search-highlight-count", "2");
    rerender(<MessageList {...props} highlightQuery="long" />);
    expect(target).toHaveAttribute("data-search-highlight-count", "1");
    expect(viewport.scrollTop).toBe(630);
    rerender(<MessageList messages={messages} />);
    expect(target).not.toHaveAttribute("data-search-highlight-count");
    expect(screen.queryByText("定位到「long」")).not.toBeInTheDocument();
  });

  it("refreshes the ranges when Markdown renders late and removes them on unmount", async () => {
    const { unmount } = render(
      <MessageList
        messages={[message("a1", "assistant", "msg:a1")]}
        targetAnchorKey="msg:a1"
        highlightQuery="code"
      />,
    );
    const target = document.querySelector<HTMLElement>(
      '[data-anchor-key="msg:a1"]',
    )!;
    expect(target).toHaveAttribute("data-search-highlight-count", "0");
    const block = document.createElement("code");
    block.textContent = "CODE";
    target.append(block);
    await waitFor(() =>
      expect(target).toHaveAttribute("data-search-highlight-count", "1"),
    );
    unmount();
    expect(target).not.toHaveAttribute("data-search-highlight-count");
  });

  it("waits for the final Markdown layout before locating the first hit", async () => {
    const { container } = render(
      <MessageList
        messages={[
          { ...message("needle", "assistant", "msg:a1"), status: "streaming" },
        ]}
        targetAnchorKey="msg:a1"
        highlightQuery="needle"
        pauseAutoScroll
      />,
    );
    const target = container.querySelector<HTMLElement>(
      '[data-anchor-key="msg:a1"]',
    )!;
    expect(target).not.toHaveAttribute("data-search-highlight-count");
    expect(scrollIntoView).not.toHaveBeenCalled();
    const code = document.createElement("code");
    code.textContent = "needle";
    target.querySelector("[data-markdown-pending]")!.replaceWith(code);
    await waitFor(() =>
      expect(target).toHaveAttribute("data-search-highlight-count", "1"),
    );
    expect(scrollIntoView).toHaveBeenCalledOnce();
  });

  it("mounts long search windows at the matching virtual row", () => {
    const messages = Array.from({ length: 44 }, (_, i) =>
      message(`m${i}`, i % 2 ? "assistant" : "user", `msg:${i}`),
    );
    render(
      <MessageList
        messages={messages}
        targetAnchorKey="msg:22"
        highlightQuery="m22"
        pauseAutoScroll
      />,
    );
    const list = screen.getByTestId("virtuoso");
    expect(list).toHaveAttribute("data-start", "22");
    expect(list.querySelector('[data-anchor-key="msg:22"]')).toHaveAttribute(
      "data-search-highlight-count",
      "1",
    );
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
