import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AssistantTurnSplit } from "../utils/messageContent";
import type { ChatMessage } from "../hooks/useChat";
import {
  COLLAPSE_THINKING_SOLO_KEY,
  COLLAPSE_THINKING_TEAM_KEY,
} from "../hooks/useCollapseThinking";
import AssistantProcessSummary from "./AssistantProcessSummary";
import ChatTitleBar from "./ChatTitleBar";

vi.mock("@/components/Markdown/LazyMarkdown", () => ({
  default: ({ content }: { content: string }) => <div>{content}</div>,
}));
vi.mock("./MessageBubble", () => ({ ToolDetailsInline: () => null }));
vi.mock("./SessionChannelIcon", () => ({ default: () => null }));

function thinkingSplit(content = "Thinking content"): AssistantTurnSplit {
  const item = { messageId: "thinking", content, isStreaming: true };
  return {
    tools: [],
    thinkings: [item],
    processSteps: [{ kind: "thinking", item }],
    answerMessage: null,
  };
}

function runningToolSplit(name = "read_file"): AssistantTurnSplit {
  const message: ChatMessage = {
    id: "tool-1",
    role: "assistant",
    content: "",
    status: "streaming",
    timestamp: Date.now(),
    toolData: { name, arguments: "{}" },
  };
  return {
    tools: [message],
    thinkings: [],
    processSteps: [{ kind: "tool", message }],
    answerMessage: null,
  };
}

function TitleBar({ isTeam = false }: { isTeam?: boolean }) {
  return (
    <ChatTitleBar
      session={{
        id: "thread",
        threadId: "thread",
        name: "Chat",
        updatedAt: null,
        channelType: "dashboard",
      }}
      title="Chat"
      onRename={vi.fn()}
      onPin={vi.fn()}
      onFork={vi.fn()}
      onDelete={vi.fn()}
      isTeam={isTeam}
    />
  );
}

describe("thinking display preference", () => {
  beforeEach(() => localStorage.clear());

  it("keeps the existing default: expand while streaming, collapse on completion", () => {
    const split = thinkingSplit();
    const { rerender } = render(
      <AssistantProcessSummary split={split} isStreaming />,
    );
    expect(screen.getByText("Thinking content")).toBeInTheDocument();
    rerender(<AssistantProcessSummary split={split} isStreaming={false} />);
    expect(screen.queryByText("Thinking content")).not.toBeInTheDocument();
  });

  it("collapses by default while streaming in team chats", () => {
    render(
      <AssistantProcessSummary split={thinkingSplit()} isStreaming isTeam />,
    );
    expect(screen.queryByText("Thinking content")).not.toBeInTheDocument();
    expect(screen.getByRole("button")).toHaveAttribute(
      "aria-expanded",
      "false",
    );
  });

  it("replaces the thinking summary with elapsed time once the reply is done", () => {
    const { container } = render(
      <AssistantProcessSummary
        split={thinkingSplit()}
        isStreaming={false}
        durationMs={8_400}
      />,
    );
    expect(screen.getByText("耗时 8.4 秒")).toBeInTheDocument();
    expect(screen.queryByText(/深度思考/)).not.toBeInTheDocument();
    expect(container.querySelector('[data-slot="trace-icon"]')).toBeNull();
  });

  it("shows tool count and elapsed time once the reply is done when tools were called", () => {
    const tool = runningToolSplit();
    const thinking = thinkingSplit();
    const split: AssistantTurnSplit = {
      tools: tool.tools,
      thinkings: thinking.thinkings,
      processSteps: [...thinking.processSteps, ...tool.processSteps],
      answerMessage: null,
    };
    render(
      <AssistantProcessSummary
        split={split}
        isStreaming={false}
        durationMs={8_400}
      />,
    );
    expect(
      screen.getByText("已调用 1 次工具，耗时 8.4 秒"),
    ).toBeInTheDocument();
    expect(screen.queryByText(/深度思考/)).not.toBeInTheDocument();
  });

  it("shows tool count and elapsed time for tool-only replies once done", () => {
    render(
      <AssistantProcessSummary
        split={runningToolSplit()}
        isStreaming={false}
        durationMs={8_400}
      />,
    );
    expect(
      screen.getByText("已调用 1 次工具，耗时 8.4 秒"),
    ).toBeInTheDocument();
  });

  it("uses shimmer on the summary line instead of showing the live thinking hint while streaming", () => {
    const { container } = render(
      <AssistantProcessSummary
        split={thinkingSplit()}
        isStreaming
        durationMs={8_400}
      />,
    );
    expect(screen.queryByText("深度思考中")).not.toBeInTheDocument();
    expect(
      screen.queryByText(/整理结果中|Organizing results/),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/耗时/)).not.toBeInTheDocument();
    expect(container.querySelector('[data-slot="trace-icon"]')).toBeNull();
    const shimmer = container.querySelector('[data-slot="ai-shimmer"]');
    expect(shimmer).toBeInTheDocument();
    expect(shimmer?.className).toContain("shimmer");
  });

  it("shows a live hint while a tool is running", () => {
    render(<AssistantProcessSummary split={runningToolSplit()} isStreaming />);
    expect(screen.getByText(/正在调用工具|Calling tools/)).toBeInTheDocument();
    expect(screen.getByRole("button")).toHaveAttribute("aria-busy", "true");
  });

  it("shows an organizing hint between tool rounds", () => {
    const message: ChatMessage = {
      id: "tool-done",
      role: "assistant",
      content: "",
      status: "done",
      timestamp: Date.now(),
      toolData: { name: "read_file", arguments: "{}", output: "ok" },
    };
    const split: AssistantTurnSplit = {
      tools: [message],
      thinkings: [],
      processSteps: [{ kind: "tool", message }],
      answerMessage: null,
    };
    render(<AssistantProcessSummary split={split} isStreaming />);
    const label = screen.getByText(/整理结果中|Organizing results/);
    expect(label.closest("[data-slot='trace-line']")).toHaveAttribute(
      "data-status",
      "running",
    );
  });

  it("drops the organizing hint once the answer text is visible", () => {
    const message: ChatMessage = {
      id: "tool-done",
      role: "assistant",
      content: "",
      status: "done",
      timestamp: Date.now(),
      toolData: { name: "read_file", arguments: "{}", output: "ok" },
    };
    const split: AssistantTurnSplit = {
      tools: [message],
      thinkings: [],
      processSteps: [{ kind: "tool", message }],
      answerMessage: {
        id: "answer",
        role: "assistant",
        content: "共有 47 条。",
        status: "done",
        timestamp: Date.now(),
      },
    };
    render(<AssistantProcessSummary split={split} isStreaming />);
    expect(
      screen.queryByText(/整理结果中|Organizing results/),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText(/已调用 1 次工具|Called 1 tools/),
    ).toBeInTheDocument();
  });

  it("saves the menu choice and applies it to mounted panels and later visits", async () => {
    const { unmount } = render(
      <>
        <TitleBar />
        <AssistantProcessSummary split={thinkingSplit()} isStreaming />
      </>,
    );
    fireEvent.click(screen.getByRole("button", { name: "更多" }));
    const preference = await screen.findByRole("switch", {
      name: "chat.collapseThinking",
    });
    expect(preference).not.toBeChecked();
    fireEvent.click(
      screen.getByRole("menuitem", { name: /chat.collapseThinking/ }),
    );
    expect(localStorage.getItem(COLLAPSE_THINKING_SOLO_KEY)).toBe("true");
    expect(screen.queryByText("Thinking content")).not.toBeInTheDocument();
    unmount();
    render(
      <>
        <TitleBar />
        <AssistantProcessSummary split={thinkingSplit()} isStreaming />
      </>,
    );
    expect(screen.queryByText("Thinking content")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "更多" }));
    expect(
      await screen.findByRole("switch", { name: "chat.collapseThinking" }),
    ).toBeChecked();
  });

  it("defaults team menu switch on and stores team preference separately", async () => {
    render(
      <>
        <TitleBar isTeam />
        <AssistantProcessSummary split={thinkingSplit()} isStreaming isTeam />
      </>,
    );
    expect(screen.queryByText("Thinking content")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "更多" }));
    const preference = await screen.findByRole("switch", {
      name: "chat.collapseThinking",
    });
    expect(preference).toBeChecked();
    fireEvent.click(preference);
    expect(localStorage.getItem(COLLAPSE_THINKING_TEAM_KEY)).toBe("false");
    expect(localStorage.getItem(COLLAPSE_THINKING_SOLO_KEY)).toBeNull();
    expect(screen.getByText("Thinking content")).toBeInTheDocument();
  });

  it("allows manual expansion during streaming without resetting on content updates", () => {
    localStorage.setItem(COLLAPSE_THINKING_SOLO_KEY, "true");
    const { rerender } = render(
      <AssistantProcessSummary split={thinkingSplit()} isStreaming />,
    );
    expect(screen.queryByText("Thinking content")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button"));
    rerender(
      <AssistantProcessSummary
        split={thinkingSplit("More thinking")}
        isStreaming
      />,
    );
    expect(screen.getByText("More thinking")).toBeInTheDocument();
    rerender(
      <AssistantProcessSummary split={thinkingSplit()} isStreaming={false} />,
    );
    rerender(<AssistantProcessSummary split={thinkingSplit()} isStreaming />);
    expect(screen.getByRole("button")).toHaveAttribute(
      "aria-expanded",
      "false",
    );
  });

  it("holds a lone decision row until the reply settles", () => {
    const split: AssistantTurnSplit = {
      tools: [],
      thinkings: [],
      processSteps: [
        {
          kind: "decision",
          notice: {
            model: "laya",
            empty: true,
            parts: [],
          },
        },
      ],
      answerMessage: null,
    };
    const { rerender } = render(
      <AssistantProcessSummary split={split} isStreaming />,
    );
    expect(
      screen.queryByText(/决策模型|Decision model/),
    ).not.toBeInTheDocument();
    rerender(<AssistantProcessSummary split={split} isStreaming={false} />);
    expect(screen.getByText(/决策模型|Decision model/)).toBeInTheDocument();
  });

  it("keeps a streaming decision inside the tool summary", () => {
    const tool = runningToolSplit();
    const split: AssistantTurnSplit = {
      ...tool,
      processSteps: [
        {
          kind: "decision",
          notice: {
            model: "laya",
            empty: true,
            parts: [],
          },
        },
        ...tool.processSteps,
      ],
    };
    render(<AssistantProcessSummary split={split} isStreaming />);
    expect(screen.getByText(/正在调用工具|Calling tools/)).toBeInTheDocument();
    expect(screen.getByText(/决策模型|Decision model/)).toBeInTheDocument();
    expect(screen.getAllByRole("button")).toHaveLength(2);
  });

  it("keeps a decision row collapsed like other tools", () => {
    const split: AssistantTurnSplit = {
      tools: [],
      thinkings: [],
      processSteps: [
        {
          kind: "decision",
          notice: {
            model: "laya",
            empty: false,
            parts: [
              { kind: "result", kept: [{ name: "可以收工", score: 0.9 }] },
            ],
          },
        },
      ],
      answerMessage: null,
    };
    render(<AssistantProcessSummary split={split} />);
    expect(screen.getByRole("button")).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    expect(screen.queryByText(/可以收工/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button"));
    expect(screen.getByRole("button")).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText(/可以收工/)).toBeInTheDocument();
  });

  it("can restore automatic expansion from the menu", async () => {
    localStorage.setItem(COLLAPSE_THINKING_SOLO_KEY, "true");
    render(
      <>
        <TitleBar />
        <AssistantProcessSummary split={thinkingSplit()} isStreaming />
      </>,
    );
    fireEvent.click(screen.getByRole("button", { name: "更多" }));
    const preference = await screen.findByRole("switch", {
      name: "chat.collapseThinking",
    });
    expect(preference).toBeChecked();
    fireEvent.click(preference);
    expect(localStorage.getItem(COLLAPSE_THINKING_SOLO_KEY)).toBe("false");
    expect(screen.getByText("Thinking content")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "更多" }));
    expect(
      await screen.findByRole("switch", { name: "chat.collapseThinking" }),
    ).not.toBeChecked();
  });

  it("omits the rail above the first step and keeps rail segments outside dots", () => {
    const tool = runningToolSplit();
    const thinking = thinkingSplit();
    const split: AssistantTurnSplit = {
      tools: tool.tools,
      thinkings: thinking.thinkings,
      processSteps: [...thinking.processSteps, ...tool.processSteps],
      answerMessage: null,
    };
    const { container } = render(
      <AssistantProcessSummary split={split} isStreaming />,
    );
    const tops = container.querySelectorAll('[data-slot="process-rail-top"]');
    const bottoms = container.querySelectorAll(
      '[data-slot="process-rail-bottom"]',
    );
    const dots = container.querySelectorAll('[data-slot="process-rail-dot"]');

    expect(dots).toHaveLength(2);
    expect(tops).toHaveLength(1);
    expect(bottoms).toHaveLength(1);
    expect(bottoms[0]).toHaveStyle({ top: "22.5px" });
    expect(tops[0]).toHaveStyle({ height: "11.5px" });
  });

  it("renders thinking steps collapsed to one line by default with title, desc, duration, and non-sticky header while top trigger is sticky", () => {
    const split: AssistantTurnSplit = {
      tools: [],
      thinkings: [
        {
          messageId: "m1",
          content: "First line thought\nSecond line details",
          durationMs: 1400,
        },
      ],
      processSteps: [
        {
          kind: "thinking",
          item: {
            messageId: "m1",
            content: "First line thought\nSecond line details",
            durationMs: 1400,
          },
        },
      ],
      answerMessage: null,
    };

    const { container } = render(
      <AssistantProcessSummary split={split} isStreaming />,
    );

    const topTrigger = container.querySelector(
      '[data-slot="ai-reasoning-trigger"]',
    ) as HTMLElement;
    expect(topTrigger.className).toContain("sticky");
    expect(topTrigger.className).toContain("top-0");

    const thinkingHeader = container.querySelector(
      '[data-thinking-step="1"] [data-slot="ai-tool-header"]',
    ) as HTMLElement;
    expect(thinkingHeader).toHaveAttribute("aria-expanded", "false");
    expect(thinkingHeader.className).not.toContain("sticky");
    expect(thinkingHeader).toHaveTextContent("思考");
    expect(thinkingHeader).toHaveTextContent("First line thought");
    expect(thinkingHeader).toHaveTextContent("1.4s");
    expect(screen.queryByText(/Second line details/)).not.toBeInTheDocument();

    fireEvent.click(thinkingHeader);
    expect(thinkingHeader).toHaveAttribute("aria-expanded", "true");
    expect(thinkingHeader.className).not.toContain("sticky");
    expect(screen.getByText(/Second line details/)).toBeInTheDocument();
  });
});
