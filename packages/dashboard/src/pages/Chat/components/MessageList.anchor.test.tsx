import { forwardRef } from "react";
import {
  act,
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
import { CHAT_HISTORY_RAIL_ID } from "../../../layouts/chatHistoryRail";
import type { ChatMessage } from "../hooks/useChat";

vi.mock("../../../context/AgentContext", () => ({
  useAgent: () => ({
    activeAgent: { agent_id: "host", name: "助手", icon_name: "bot" },
    agents: [],
  }),
}));

vi.mock("./MessageBubble", () => ({
  default: ({ message }: { message: ChatMessage }) => (
    <div data-find-content>{message.content}</div>
  ),
}));

vi.mock("./AssistantTurnView", () => ({
  default: ({ messages }: { messages: ChatMessage[] }) => (
    <>
      {messages.map((message) => (
        <div key={message.id} data-find-content>
          {message.content}
        </div>
      ))}
    </>
  ),
}));

vi.mock("./TurnTimelineRail", () => ({
  default: () => <div data-testid="timeline" />,
}));

vi.mock("react-virtuoso", () => ({
  Virtuoso: forwardRef(function Virtuoso(
    {
      data,
      itemContent,
      context,
      scrollerRef,
      startReached,
      initialTopMostItemIndex,
    }: {
      data: Array<{ messages: ChatMessage[] }>;
      itemContent: (
        index: number,
        group: { messages: ChatMessage[] },
      ) => unknown;
      context?: { footer?: unknown };
      scrollerRef: (node: HTMLDivElement | null) => void;
      startReached: (index: number) => void;
      initialTopMostItemIndex?: number;
    },
    _ref,
  ) {
    return (
      <div
        data-testid="virtuoso"
        data-start={initialTopMostItemIndex}
        onScroll={() => startReached(0)}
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

const hit = message("read this needle", "assistant", "msg:hit");
const hitMessages = [hit];

const scrollIntoView = vi.fn();
const originalScroll = Element.prototype.scrollIntoView;
const originalRect = Object.getOwnPropertyDescriptor(
  Range.prototype,
  "getBoundingClientRect",
);
const highlights = new Map<string, Set<Range>>();
const findHost = document.createElement("header");

beforeEach(() => {
  document.body.append(findHost);
  Element.prototype.scrollIntoView = scrollIntoView;
  Range.prototype.getBoundingClientRect = () => new DOMRect(0, 0, 40, 16);
  vi.stubGlobal("CSS", { ...globalThis.CSS, highlights });
  vi.stubGlobal(
    "Highlight",
    class extends Set<Range> {
      constructor(...ranges: Range[]) {
        super(ranges);
      }
    },
  );
});

afterEach(() => {
  cleanup();
  findHost.remove();
  closeGlobalSearch();
  window.getSelection()?.removeAllRanges();
  highlights.clear();
  vi.unstubAllGlobals();
  Element.prototype.scrollIntoView = originalScroll;
  if (originalRect)
    Object.defineProperty(
      Range.prototype,
      "getBoundingClientRect",
      originalRect,
    );
  else Reflect.deleteProperty(Range.prototype, "getBoundingClientRect");
  scrollIntoView.mockReset();
  vi.restoreAllMocks();
});

it("pins a newly submitted swarm goal even when no chat stream starts", () => {
  vi.spyOn(Element.prototype, "scrollHeight", "get").mockReturnValue(2000);
  const { container, rerender } = render(
    <MessageList messages={hitMessages} />,
  );
  const scroller = container.querySelector(".messageList")!;
  scroller.scrollTop = 12;
  const goal = message(
    "swarm:" + "a".repeat(32) + ":human",
    "user",
    "msg:goal",
  );
  rerender(<MessageList messages={[hit, goal]} />);
  expect(scroller.scrollTop).toBe(2000);
});

describe("MessageList global search anchors", () => {
  it("locates a grouped answer only once without highlighting or adding a toolbar", () => {
    const first = [
      message("u1", "user", "msg:u1"),
      message("a1", "assistant", "msg:a1"),
      message("a2", "assistant", "msg:a2"),
    ];
    const props = {
      targetAnchorKey: "msg:a2",
      pauseAutoScroll: true,
      findHost,
    };
    const { container, rerender } = render(
      <MessageList messages={first} {...props} />,
    );
    const row = container.querySelector('[data-search-anchor="true"]');
    expect(row).toHaveAttribute("data-anchor-key", "msg:a2");
    expect(row).not.toHaveAttribute("data-search-highlight-count");
    expect(highlights.size).toBe(0);
    expect(screen.queryByRole("searchbox")).toBeNull();
    expect(screen.queryByText("回到搜索")).toBeNull();
    expect(screen.queryByText("回到最新消息")).toBeNull();
    expect(scrollIntoView).toHaveBeenCalledOnce();
    rerender(
      <MessageList
        messages={[message("u0", "user", "msg:u0"), ...first]}
        {...props}
      />,
    );
    expect(scrollIntoView).toHaveBeenCalledOnce();
    // Reopening the same result replaces the window, unlike an older page.
    rerender(
      <MessageList messages={first.map((m) => ({ ...m }))} {...props} />,
    );
    expect(scrollIntoView).toHaveBeenCalledTimes(2);
  });

  it("keeps the return-to-latest action and reports stale results", () => {
    const latest = vi.fn();
    render(
      <MessageList
        messages={hitMessages}
        anchorStale
        pauseAutoScroll
        historyHasNewer
        onBackToLatest={latest}
      />,
    );
    expect(
      screen.getByText("这条命中已过期，已定位到附近消息。"),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "chat.scrollToBottom" }),
    );
    expect(latest).toHaveBeenCalledOnce();
  });

  const longList = Array.from({ length: 44 }, (_, i) =>
    message(`m${i}`, i % 2 ? "assistant" : "user", `msg:${i}`),
  );

  it("starts long histories at the target group", () => {
    render(
      <MessageList
        messages={longList}
        targetAnchorKey="msg:22"
        pauseAutoScroll
      />,
    );
    const list = screen.getByTestId("virtuoso");
    expect(list).toHaveAttribute("data-start", "22");
    expect(list.querySelector("[data-search-anchor]")).toHaveTextContent("m22");
  });

  it("shows newer loading on long lists and empty-window fallback copy", () => {
    render(
      <MessageList
        messages={longList}
        historyHasNewer
        onLoadNewerHistory={() => undefined}
        anchorNotice="empty"
      />,
    );
    expect(screen.getByText("加载更新的消息")).toBeInTheDocument();
    expect(
      screen.getByText("没有找到这条命中附近的消息，已回到最新记录。"),
    ).toBeInTheDocument();
  });
});

describe("MessageList conversation find", () => {
  const props = { findHost, sessionKey: "one", messages: hitMessages };

  function find(query: string) {
    fireEvent.keyDown(window, { key: "f", metaKey: true });
    const input = screen.getByRole("searchbox");
    fireEvent.change(input, { target: { value: query } });
    return input;
  }

  it("prefills a selection in the conversation and selects the query again on repeat", () => {
    render(<MessageList {...props} />);
    const text = screen.getByText("read this needle").firstChild!;
    const selection = window.getSelection()!;
    selection.setBaseAndExtent(text, 10, text, 16);
    fireEvent.keyDown(window, { key: "f", metaKey: true });
    const input = screen.getByRole("searchbox") as HTMLInputElement;
    expect(input).toHaveValue("needle");
    expect(input).toHaveFocus();
    selection.removeAllRanges();
    input.setSelectionRange(1, 1);
    fireEvent.keyDown(input, { key: "f", metaKey: true });
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, 6]);
  });

  it("accepts find on a selected history row but not in a dock or sidebar input", () => {
    render(
      <>
        <div id={CHAT_HISTORY_RAIL_ID}>
          <div role="button" tabIndex={0}>
            Current session
          </div>
          <input aria-label="Rename" />
        </div>
        <div className="chat-main">
          <MessageList {...props} />
        </div>
        <textarea aria-label="Terminal" />
      </>,
    );
    const shortcut = { key: "f", metaKey: true };
    expect(fireEvent.keyDown(screen.getByLabelText("Rename"), shortcut)).toBe(
      true,
    );
    expect(fireEvent.keyDown(screen.getByLabelText("Terminal"), shortcut)).toBe(
      true,
    );
    expect(screen.queryByRole("searchbox")).toBeNull();
    fireEvent.keyDown(screen.getByText("Current session"), shortcut);
    expect(screen.getByRole("searchbox")).toHaveFocus();
  });

  it("leaves find to a dialog and ignores shortcuts during composition", () => {
    const { rerender } = render(
      <>
        <MessageList {...props} />
        <div role="dialog" />
      </>,
    );
    fireEvent.keyDown(window, { key: "f", metaKey: true });
    expect(screen.queryByRole("searchbox")).toBeNull();
    rerender(<MessageList {...props} />);
    fireEvent.keyDown(window, { key: "f", ctrlKey: true, isComposing: true });
    expect(screen.queryByRole("searchbox")).toBeNull();
  });

  it("opens in the title, navigates occurrences in both directions and clears on Escape", async () => {
    const messages = [
      message("needle", "user", "msg:one"),
      message("Needle and needle", "assistant", "msg:two"),
    ];
    render(<MessageList {...props} messages={messages} />);
    expect(screen.queryByRole("button", { name: "在对话中查找" })).toBeNull();
    fireEvent.keyDown(window, { key: "f", ctrlKey: true });
    const input = screen.getByRole("searchbox");
    expect(findHost).toContainElement(input);
    expect(highlights.size).toBe(0);
    fireEvent.change(input, { target: { value: "needle" } });
    await waitFor(() =>
      expect(highlights.get("octop-search-current")?.size).toBe(1),
    );
    expect(highlights.get("octop-search-hit")?.size).toBe(2);
    const position = () => screen.getByRole("status").textContent;
    await waitFor(() => expect(position()).toMatch(/^[1-3] \/ 3$/));
    const start = position();
    fireEvent.keyDown(window, { key: "g", metaKey: true });
    await waitFor(() => expect(position()).not.toBe(start));
    const next = position();
    fireEvent.keyDown(window, { key: "g", metaKey: true, shiftKey: true });
    await waitFor(() => expect(position()).toBe(start));
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(position()).toBe(next));
    fireEvent.keyDown(input, { key: "ArrowUp" });
    await waitFor(() => expect(position()).toBe(start));
    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByRole("searchbox")).toBeNull();
    expect(highlights.size).toBe(0);
  });

  it("resets on session switches and yields to global search", async () => {
    const { rerender } = render(<MessageList {...props} />);
    find("needle");
    await waitFor(() =>
      expect(highlights.has("octop-search-current")).toBe(true),
    );
    rerender(<MessageList {...props} sessionKey="two" />);
    expect(screen.queryByRole("searchbox")).toBeNull();
    expect(highlights.size).toBe(0);
    find("needle");
    act(() => openGlobalSearch());
    expect(screen.queryByRole("searchbox")).toBeNull();
    fireEvent.keyDown(window, { key: "f", metaKey: true });
    expect(screen.queryByRole("searchbox")).toBeNull();
  });

  it("searches older and newer history and counts the newly loaded matches", async () => {
    // A short, non-scrolling chat would auto-load history even without a query.
    vi.spyOn(Element.prototype, "scrollHeight", "get").mockReturnValue(2000);
    const older = vi.fn(async () => true);
    const newer = vi.fn(async () => true);
    const { rerender } = render(
      <MessageList {...props} historyHasMore onLoadMoreHistory={older} />,
    );
    expect(older).not.toHaveBeenCalled();
    find("needle");
    await waitFor(() => expect(older).toHaveBeenCalledWith(200));
    const messages = [message("old needle", "user", "msg:old"), hit];
    rerender(
      <MessageList
        {...props}
        messages={messages}
        pauseAutoScroll
        historyHasNewer
        onLoadNewerHistory={newer}
      />,
    );
    await waitFor(() => expect(newer).toHaveBeenCalledWith(100));
    rerender(
      <MessageList
        {...props}
        messages={[...messages, message("new needle", "user", "msg:new")]}
      />,
    );
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent(/\/ 3$/),
    );
  });

  it("keeps find page sizes when Virtuoso mounts and restores normal scrolling on Escape", async () => {
    vi.spyOn(Element.prototype, "scrollHeight", "get").mockReturnValue(2000);
    const older = vi.fn(async () => true);
    const history = {
      ...props,
      historyHasMore: true,
      onLoadMoreHistory: older,
    };
    const { rerender } = render(<MessageList {...history} />);
    const box = find("needle");
    await waitFor(() => expect(older).toHaveBeenCalledWith(200));
    rerender(<MessageList {...history} historyLoadingMore />);
    const messages = Array.from({ length: 44 }, (_, i) =>
      message(String(i), i % 2 ? "assistant" : "user", `msg:${i}`),
    );
    rerender(<MessageList {...history} messages={messages} />);
    fireEvent.scroll(screen.getByTestId("virtuoso"));
    await waitFor(() => expect(older).toHaveBeenCalledTimes(2));
    expect(older).toHaveBeenLastCalledWith(200);
    rerender(
      <MessageList {...history} messages={messages} historyLoadingMore />,
    );
    fireEvent.keyDown(box, { key: "Escape" });
    rerender(<MessageList {...history} messages={messages} />);
    fireEvent.scroll(screen.getByTestId("virtuoso"));
    expect(older).toHaveBeenLastCalledWith(undefined);
  });

  it("stops paging on Escape while an earlier request finishes", async () => {
    const load = vi.fn(async () => true);
    const pending = {
      ...props,
      historyHasNewer: true,
      onLoadNewerHistory: load,
    };
    const { rerender } = render(<MessageList {...pending} />);
    const box = find("needle");
    await waitFor(() => expect(load).toHaveBeenCalledOnce());
    rerender(<MessageList {...pending} historyLoadingMore />);
    fireEvent.keyDown(box, { key: "Escape" });
    rerender(<MessageList {...pending} />);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(load).toHaveBeenCalledOnce();
    expect(highlights.size).toBe(0);
  });

  it("reports partial results when loading history fails", async () => {
    const load = vi.fn(async () => false);
    const { rerender } = render(
      <MessageList {...props} historyHasNewer onLoadNewerHistory={load} />,
    );
    find("needle");
    await waitFor(() => expect(load).toHaveBeenCalled());
    rerender(
      <MessageList
        {...props}
        historyHasNewer
        historyError
        onLoadNewerHistory={load}
      />,
    );
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent("仅已加载"),
    );
  });
});
