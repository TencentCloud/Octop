import { forwardRef, useState } from "react";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  closeGlobalSearch,
  openGlobalSearch,
} from "../../../components/GlobalSearch/globalSearchSession";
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
  default: () => <div data-testid="timeline" />,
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
      onClick,
    }: {
      data: Array<{ messages: ChatMessage[] }>;
      itemContent: (
        index: number,
        group: { messages: ChatMessage[] },
      ) => unknown;
      context?: { footer?: unknown };
      scrollerRef: (node: HTMLDivElement | null) => void;
      initialTopMostItemIndex?: number;
      onClick?: () => void;
    },
    _ref,
  ) {
    return (
      <div
        data-testid="virtuoso"
        data-start={initialTopMostItemIndex}
        ref={scrollerRef}
        onClick={onClick}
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

const hit = message("read this needle", "assistant", "msg:hit");
const hitMessages = [hit];

function SearchWindow({ hasNewer = false }: { hasNewer?: boolean }) {
  const [active, setActive] = useState(true);
  const showNav = active || hasNewer;
  return (
    <>
      <button onClick={() => setActive(true)}>jump</button>
      <MessageList
        messages={hitMessages}
        targetAnchorKey={active ? hit.anchorKey : null}
        highlightQuery={active ? "needle" : null}
        pauseAutoScroll
        historyHasNewer={hasNewer}
        onDismissHighlight={active ? () => setActive(false) : undefined}
        onBackToSearch={showNav ? openGlobalSearch : undefined}
        onBackToLatest={showNav ? vi.fn() : undefined}
      />
    </>
  );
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
    cleanup();
    closeGlobalSearch();
    window.getSelection()?.removeAllRanges();
    vi.unstubAllGlobals();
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

  it("clears the ranges and accent in place on click and centers the same hit again", () => {
    const highlights = new Map<string, Highlight>();
    vi.stubGlobal("CSS", { highlights });
    vi.stubGlobal("Highlight", class {});
    Object.defineProperty(Range.prototype, "getBoundingClientRect", {
      configurable: true,
      value: () => ({ top: 800, height: 20 }),
    });
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
      top: 100,
      height: 400,
    } as DOMRect);
    const { container } = render(<SearchWindow />);
    const target = container.querySelector<HTMLElement>(
      '[data-search-anchor="true"]',
    )!;
    const viewport = target.closest(
      '[class*="messageListInner"]',
    )!.parentElement!;
    expect(viewport.scrollTop).toBe(510);
    expect(highlights.has("octop-search-hit")).toBe(true);
    viewport.scrollTop = 120;
    expect(fireEvent.click(target)).toBe(true);
    expect(viewport.scrollTop).toBe(120);
    expect(target).toBeInTheDocument();
    expect(target).not.toHaveAttribute("data-search-anchor");
    expect(target).not.toHaveAttribute("data-search-highlight-count");
    expect(highlights.has("octop-search-hit")).toBe(false);
    fireEvent.click(screen.getByText("jump"));
    expect(target).toHaveAttribute("data-search-anchor", "true");
    expect(target).toHaveAttribute("data-search-highlight-count", "1");
    expect(highlights.has("octop-search-hit")).toBe(true);
    expect(viewport.scrollTop).toBe(630);
  });

  it("preserves text selection and excludes the timeline and navigation buttons", () => {
    const dismiss = vi.fn();
    const back = vi.fn();
    const latest = vi.fn();
    render(
      <MessageList
        messages={hitMessages}
        targetAnchorKey={hit.anchorKey}
        onDismissHighlight={dismiss}
        onBackToSearch={back}
        onBackToLatest={latest}
      />,
    );
    const text = screen.getByText(hit.content);
    const selection = window.getSelection()!;
    selection.selectAllChildren(text);
    fireEvent.click(text);
    expect(selection.toString()).toBe(hit.content);
    selection.removeAllRanges();
    fireEvent.click(screen.getByTestId("timeline"));
    fireEvent.click(screen.getByText("回到搜索"));
    fireEvent.click(screen.getByText("回到最新消息"));
    expect(back).toHaveBeenCalledOnce();
    expect(latest).toHaveBeenCalledOnce();
    expect(dismiss).not.toHaveBeenCalled();
    fireEvent.click(text);
    expect(dismiss).toHaveBeenCalledOnce();
  });

  it("reserves Escape for search, visible dialogs and handlers that already consumed it", () => {
    const { container } = render(<SearchWindow />);
    const escape = () => fireEvent.keyDown(window, { key: "Escape" });
    openGlobalSearch();
    escape();
    closeGlobalSearch();
    const dialog = document.createElement("div");
    container.append(dialog);
    dialog.setAttribute("role", "dialog");
    escape();
    dialog.removeAttribute("role");
    dialog.className = "ant-modal-wrap";
    escape();
    dialog.style.display = "none";
    dialog.innerHTML = '<div role="dialog"></div>';
    const consumed = new KeyboardEvent("keydown", {
      key: "Escape",
      cancelable: true,
    });
    consumed.preventDefault();
    fireEvent(window, consumed);
    expect(screen.getByText("定位到「needle」")).toBeInTheDocument();
    escape();
    expect(screen.queryByText("定位到「needle」")).not.toBeInTheDocument();
    expect(container.querySelector("[data-search-anchor]")).toBeNull();
  });

  it.each([false, true])(
    "keeps navigation after closing only with newer history (hasNewer=%s)",
    (hasNewer) => {
      render(<SearchWindow hasNewer={hasNewer} />);
      const close = screen.getByRole("button", { name: "清除高亮" });
      const banner = close.parentElement!;
      expect(close).toHaveAttribute("title", "清除高亮");
      fireEvent.click(close);
      expect(close).not.toBeInTheDocument();
      expect(screen.queryByText("定位到「needle」")).not.toBeInTheDocument();
      expect(banner.isConnected).toBe(hasNewer);
      expect(Boolean(screen.queryByText("回到搜索"))).toBe(hasNewer);
      expect(Boolean(screen.queryByText("回到最新消息"))).toBe(hasNewer);
    },
  );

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
    const viewport = target.closest(
      '[class*="messageListInner"]',
    )!.parentElement!;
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

  it("mounts long search windows and highlights a reused virtual row", async () => {
    const dismiss = vi.fn();
    const messages = Array.from({ length: 44 }, (_, i) =>
      message(`m${i}`, i % 2 ? "assistant" : "user", `msg:${i}`),
    );
    render(
      <MessageList
        messages={messages}
        targetAnchorKey="msg:22"
        highlightQuery="m22"
        onDismissHighlight={dismiss}
        pauseAutoScroll
      />,
    );
    const list = screen.getByTestId("virtuoso");
    expect(list).toHaveAttribute("data-start", "22");
    const row = list.querySelector<HTMLElement>('[data-anchor-key="msg:22"]')!;
    expect(row).toHaveAttribute("data-search-highlight-count", "1");
    // Virtuoso may change the anchor attribute without replacing any text.
    row.removeAttribute("data-search-anchor");
    await waitFor(() =>
      expect(row).not.toHaveAttribute("data-search-highlight-count"),
    );
    row.dataset.searchAnchor = "true";
    await waitFor(() =>
      expect(row).toHaveAttribute("data-search-highlight-count", "1"),
    );
    fireEvent.click(screen.getByText("m22"));
    expect(dismiss).toHaveBeenCalledOnce();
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
