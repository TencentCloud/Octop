import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import ChatDockPanels from "./ChatDockPanels";

vi.mock("./ChatDockPanel", () => ({
  default: () => <div data-testid="chat-dock-panel">dock-panel</div>,
}));

const baseProps = {
  isMobile: false,
  dockMode: "right" as const,
  agentId: "agent-a",
  filePaths: [] as string[],
  openTabs: [{ id: "terminal" as const, kind: "terminal" as const }],
  activeTabId: "terminal" as const,
  onSelectTab: vi.fn(),
  onCloseTab: vi.fn(),
  onOpenFile: vi.fn(),
  browserEnvironment: "host" as const,
  onModeChange: vi.fn(),
  onClose: vi.fn(),
};

describe("ChatDockPanels keep-alive", () => {
  it("keeps the dock panel mounted when closed so terminal state survives", () => {
    const { rerender } = render(
      <ChatDockPanels {...baseProps} dockOpen={true} />,
    );
    expect(screen.getByTestId("chat-dock-panel")).toBeTruthy();

    rerender(<ChatDockPanels {...baseProps} dockOpen={false} />);
    expect(screen.getByTestId("chat-dock-panel")).toBeTruthy();
  });

  it("does not remount when switching layout mode", () => {
    const { rerender } = render(
      <ChatDockPanels {...baseProps} dockOpen={true} dockMode="right" />,
    );
    const first = screen.getByTestId("chat-dock-panel");

    rerender(
      <ChatDockPanels {...baseProps} dockOpen={true} dockMode="bottom" />,
    );
    expect(screen.getByTestId("chat-dock-panel")).toBe(first);
  });

  it("does not mount an empty dock when there are no tabs", () => {
    render(
      <ChatDockPanels
        {...baseProps}
        dockOpen={false}
        openTabs={[]}
        activeTabId={null}
      />,
    );
    expect(screen.queryByTestId("chat-dock-panel")).toBeNull();
  });

  it("keeps emptyContent mounted while closing when allowEmptyOpen is true", () => {
    const { rerender } = render(
      <ChatDockPanels
        {...baseProps}
        dockOpen={true}
        closing={false}
        openTabs={[]}
        activeTabId={null}
        allowEmptyOpen
        emptyContent={<div data-testid="empty-dock">empty</div>}
      />,
    );
    expect(screen.getByTestId("empty-dock")).toBeTruthy();

    rerender(
      <ChatDockPanels
        {...baseProps}
        dockOpen={false}
        closing={true}
        openTabs={[]}
        activeTabId={null}
        allowEmptyOpen
        emptyContent={<div data-testid="empty-dock">empty</div>}
      />,
    );
    expect(screen.getByTestId("empty-dock")).toBeTruthy();

    rerender(
      <ChatDockPanels
        {...baseProps}
        dockOpen={false}
        closing={false}
        openTabs={[]}
        activeTabId={null}
        allowEmptyOpen
        emptyContent={<div data-testid="empty-dock">empty</div>}
      />,
    );
    expect(screen.queryByTestId("empty-dock")).toBeNull();
  });

  it("keeps open-tab panel visible during closing animation and hides it after settling", () => {
    const { rerender } = render(
      <ChatDockPanels {...baseProps} dockOpen={false} closing={true} />,
    );
    const panelWrapper = screen.getByTestId("chat-dock-panel").parentElement;
    expect(panelWrapper?.style.display).not.toBe("none");

    rerender(
      <ChatDockPanels {...baseProps} dockOpen={false} closing={false} />,
    );
    const settledWrapper = screen.getByTestId("chat-dock-panel").parentElement;
    expect(settledWrapper?.style.display).toBe("none");
  });
});
