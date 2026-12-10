import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

// The panel import graph reaches pdfjs, which reads DOMMatrix at load time.
vi.hoisted(() => {
  if (typeof globalThis.DOMMatrix === "undefined") {
    globalThis.DOMMatrix = class DOMMatrix {} as unknown as typeof DOMMatrix;
  }
});

import ChatSidebarPanel from "./ChatSidebarPanel";

vi.mock("./SessionList", () => ({
  default: () => <div data-testid="session-list" />,
}));

const baseProps = {
  isMobile: false,
  sidebarWidth: 248,
  agents: [],
  sessions: [],
  activeThreadId: null,
  resolvedAgentId: null,
  sessionsHasMore: false,
  sessionsLoadingMore: false,
  onLoadMoreSessions: () => undefined,
  onFetchAllSessions: () => undefined,
  onSelectSession: () => undefined,
  onAgentSelect: () => undefined,
  onNewChatWithAgent: () => undefined,
  onDeleteSession: () => undefined,
  onRenameSession: () => undefined,
  onPinSession: () => undefined,
  onForkSession: () => undefined,
  onSidebarOpenChange: () => undefined,
  layoutRail: true,
};

describe("ChatSidebarPanel edge", () => {
  it("拖拽落在展开列表右侧整条竖线上，没有收起按钮", () => {
    const onSidebarResizeStart = vi.fn();
    render(
      <ChatSidebarPanel
        {...baseProps}
        sidebarOpen
        onSidebarResizeStart={onSidebarResizeStart}
      />,
    );

    const grip = screen.getByRole("separator", { name: "调整侧栏宽度" });
    expect(grip.className).toContain("inset-y-0");
    const edge = grip.closest('[data-slot="rail-edge"]');
    expect(edge?.className).toContain("-right-1");
    expect(edge?.className).not.toMatch(/(?:^|\s)-right-2(?:\s|$)/);
    const line = edge?.querySelector('[data-slot="rail-edge-line"]');
    expect(line?.className).toContain("top-2");
    expect(line?.className).toContain("bottom-2");
    expect(line?.className).not.toContain("inset-y-0");
    fireEvent.pointerDown(grip, { button: 0, pointerId: 1, clientX: 40 });
    expect(onSidebarResizeStart).toHaveBeenCalledTimes(1);
    expect(
      screen.queryByRole("button", { name: "收起对话历史" }),
    ).not.toBeInTheDocument();
  });

  it("列表收起时不提供展开按钮", () => {
    render(
      <ChatSidebarPanel
        {...baseProps}
        sidebarOpen={false}
        onSidebarResizeStart={() => undefined}
      />,
    );

    expect(
      screen.queryByRole("button", { name: "展开对话历史" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("separator")).not.toBeInTheDocument();
  });
});
