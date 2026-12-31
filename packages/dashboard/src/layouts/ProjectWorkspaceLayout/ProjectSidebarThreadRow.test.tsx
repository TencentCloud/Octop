import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@octop/ui";
import type { WorkspaceThreadItem } from "../../api/modules/workspaces";
import { ProjectSidebarThreadRow } from "./ProjectSidebarThreadRow";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, fallback?: string, opts?: Record<string, unknown>) => {
      const tpl = fallback ?? key;
      if (!opts) return tpl;
      return tpl.replace(/\{\{(\w+)\}\}/g, (_m, k: string) =>
        String(opts[k] ?? ""),
      );
    },
  }),
}));

vi.mock("../../hooks/useServerTimezone", () => ({
  useServerTimezone: () => "UTC",
}));

function makeThread(
  partial: Partial<WorkspaceThreadItem>,
): WorkspaceThreadItem {
  return {
    thread_id: "thr-1",
    agent_id: "coder",
    title: "Refactor auth",
    channel_type: "dashboard",
    session_key: "sk1",
    last_active: Math.floor(Date.now() / 1000) - 120,
    created_at: 100,
    workspace_id: "ws-1",
    ...partial,
  };
}

describe("ProjectSidebarThreadRow", () => {
  it("shows a running indicator and a hover card with location and status", async () => {
    const user = userEvent.setup();
    render(
      <TooltipProvider delay={0}>
        <ProjectSidebarThreadRow
          thread={makeThread({ turn_active: true })}
          active={false}
          expertName="Coder"
          locationLabel="/Users/ada/work/api"
          onSelectThread={vi.fn()}
        />
      </TooltipProvider>,
    );

    expect(screen.getByLabelText("运行中")).toBeInTheDocument();
    expect(screen.getByTestId("thread-row-thr-1").className).toContain("h-8");

    await user.hover(screen.getByText("Refactor auth"));
    expect(await screen.findByRole("tooltip")).toHaveTextContent(
      "/Users/ada/work/api",
    );
    expect(screen.getByRole("tooltip")).toHaveTextContent("Coder");
  });

  it("puts pin toggle inside the overflow menu", async () => {
    const user = userEvent.setup();
    const onPinThread = vi.fn();
    render(
      <TooltipProvider delay={0}>
        <ProjectSidebarThreadRow
          thread={makeThread({ pinned: false })}
          active={false}
          expertName="Coder"
          onSelectThread={vi.fn()}
          onPinThread={onPinThread}
        />
      </TooltipProvider>,
    );

    expect(
      screen.queryByRole("button", { name: "置顶对话" }),
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "更多" }));
    await user.click(await screen.findByRole("menuitem", { name: "置顶对话" }));
    expect(onPinThread).toHaveBeenCalledWith(
      expect.objectContaining({ thread_id: "thr-1" }),
      true,
    );
  });

  it("hides expert name from tooltip and menu when expertName is null", async () => {
    const user = userEvent.setup();
    render(
      <TooltipProvider delay={0}>
        <ProjectSidebarThreadRow
          thread={makeThread({ agent_id: "ws_1" })}
          active={false}
          expertName={null}
          locationLabel="/Users/ada/work/api"
          onSelectThread={vi.fn()}
          onRenameThread={vi.fn()}
        />
      </TooltipProvider>,
    );

    await user.hover(screen.getByText("Refactor auth"));
    const tooltip = await screen.findByRole("tooltip");
    expect(tooltip).toHaveTextContent("/Users/ada/work/api");
    expect(tooltip).not.toHaveTextContent("ws_1");

    await user.click(screen.getByRole("button", { name: "更多" }));
    expect(await screen.findByText("重命名")).toBeInTheDocument();
    expect(screen.queryByText("ws_1")).not.toBeInTheDocument();
  });

  it("calls onArchiveThread from the overflow menu when idle", async () => {
    const user = userEvent.setup();
    const onArchiveThread = vi.fn();
    render(
      <TooltipProvider delay={0}>
        <ProjectSidebarThreadRow
          thread={makeThread({ turn_active: false })}
          active={false}
          expertName="Coder"
          onSelectThread={vi.fn()}
          onArchiveThread={onArchiveThread}
        />
      </TooltipProvider>,
    );

    await user.click(screen.getByRole("button", { name: "更多" }));
    const item = await screen.findByRole("menuitem", { name: "归档" });
    expect(item).not.toHaveAttribute("aria-disabled", "true");
    await user.click(item);
    expect(onArchiveThread).toHaveBeenCalledWith(
      expect.objectContaining({ thread_id: "thr-1" }),
    );
  });

  it("disables archive in the overflow menu while a turn is active", async () => {
    const user = userEvent.setup();
    const onArchiveThread = vi.fn();
    render(
      <TooltipProvider delay={0}>
        <ProjectSidebarThreadRow
          thread={makeThread({ turn_active: true })}
          active={false}
          expertName="Coder"
          onSelectThread={vi.fn()}
          onArchiveThread={onArchiveThread}
        />
      </TooltipProvider>,
    );

    await user.click(screen.getByRole("button", { name: "更多" }));
    const item = await screen.findByRole("menuitem", { name: "归档" });
    expect(item).toHaveAttribute("aria-disabled", "true");
  });
});
