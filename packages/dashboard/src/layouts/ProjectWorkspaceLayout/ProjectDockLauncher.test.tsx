import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ProjectDockLauncher } from "./ProjectDockLauncher";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (_key: string, fallback?: string) => fallback ?? _key,
  }),
}));

vi.mock("./useWorkspaceGitStatus", () => ({
  useWorkspaceGitStatus: (workspaceId: string | null) => ({
    data: workspaceId ? { branch: "feat/kettu-dock" } : null,
  }),
  countGitChanges: (data: { branch?: string } | null) => (data ? 3 : 0),
}));

describe("ProjectDockLauncher", () => {
  it("renders Kettu-style top chrome and all tool cards in one grid", async () => {
    const user = userEvent.setup();
    const onOpenWorkspace = vi.fn();
    const onOpenGit = vi.fn();
    const onOpenTerminal = vi.fn();
    const onOpenBrowser = vi.fn();
    const onOpenFiles = vi.fn();
    const onOpenTrajectory = vi.fn();
    const onToggleMaximize = vi.fn();
    const onClose = vi.fn();

    render(
      <ProjectDockLauncher
        workspaceId="ws-1"
        workspaceTitle="Octop"
        onToggleMaximize={onToggleMaximize}
        onClose={onClose}
        addTab={{
          onOpenWorkspace,
          onOpenGit,
          onOpenTerminal,
          onOpenBrowser,
          onOpenFiles,
          onOpenTrajectory,
        }}
      />,
    );

    expect(screen.getByTestId("project-dock-launcher")).toBeInTheDocument();
    expect(screen.queryByText("工具面板")).toBeNull();
    expect(
      screen.getByRole("button", { name: "添加面板" }),
    ).toBeInTheDocument();
    expect(screen.getByText("feat/kettu-dock")).toBeInTheDocument();

    const maxBtn = screen.getByRole("button", { name: "最大化" });
    await user.click(maxBtn);
    expect(onToggleMaximize).toHaveBeenCalledTimes(1);

    const terminalBtn = screen.getByRole("button", { name: "终端" });
    const browserBtn = screen.getByRole("button", { name: "浏览器" });
    const workspaceBtn = screen.getByRole("button", { name: "文件" });
    const gitBtn = screen.getByRole("button", { name: "Git" });
    const filesBtn = screen.getByRole("button", { name: "制品" });
    const trajectoryBtn = screen.getByRole("button", { name: "运行轨迹" });

    expect(trajectoryBtn.parentElement).toBe(terminalBtn.parentElement);
    expect(terminalBtn.parentElement?.children).toHaveLength(6);
    expect(
      Array.from(terminalBtn.parentElement?.children ?? []).map(
        (el) => el.textContent,
      ),
    ).toEqual([
      expect.stringContaining("浏览器"),
      expect.stringContaining("文件"),
      expect.stringContaining("Git"),
      expect.stringContaining("终端"),
      expect.stringContaining("制品"),
      expect.stringContaining("运行轨迹"),
    ]);

    await user.click(terminalBtn);
    expect(onOpenTerminal).toHaveBeenCalledTimes(1);

    await user.click(browserBtn);
    expect(onOpenBrowser).toHaveBeenCalledTimes(1);

    await user.click(workspaceBtn);
    expect(onOpenWorkspace).toHaveBeenCalledTimes(1);

    await user.click(gitBtn);
    expect(onOpenGit).toHaveBeenCalledTimes(1);

    await user.click(filesBtn);
    expect(onOpenFiles).toHaveBeenCalledTimes(1);

    await user.click(trajectoryBtn);
    expect(onOpenTrajectory).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: "收起侧栏" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("disables trajectory card with hint when trajectoryDisabled is true", () => {
    render(
      <ProjectDockLauncher
        onClose={vi.fn()}
        addTab={{
          onOpenTrajectory: vi.fn(),
          trajectoryDisabled: true,
          trajectoryDisabledHint: "暂无运行轨迹",
        }}
      />,
    );

    const trajectoryBtn = screen.getByRole("button", { name: /运行轨迹/ });
    expect(trajectoryBtn).toBeDisabled();
    expect(trajectoryBtn).toHaveAttribute("title", "暂无运行轨迹");
    expect(trajectoryBtn).toHaveTextContent("暂无运行轨迹");
  });

  it("does not render shortcut badges or open cards on single-key presses", async () => {
    const user = userEvent.setup();
    const onOpenTerminal = vi.fn();
    const onOpenBrowser = vi.fn();
    const onOpenWorkspace = vi.fn();
    const onOpenGit = vi.fn();
    const onOpenFiles = vi.fn();
    const onOpenTrajectory = vi.fn();

    const { container } = render(
      <ProjectDockLauncher
        workspaceTitle="Octop"
        onClose={vi.fn()}
        addTab={{
          onOpenTerminal,
          onOpenBrowser,
          onOpenWorkspace,
          onOpenGit,
          onOpenFiles,
          onOpenTrajectory,
        }}
      />,
    );

    expect(container.querySelectorAll("kbd")).toHaveLength(0);

    await user.keyboard("tbfgar");
    expect(onOpenTerminal).not.toHaveBeenCalled();
    expect(onOpenBrowser).not.toHaveBeenCalled();
    expect(onOpenWorkspace).not.toHaveBeenCalled();
    expect(onOpenGit).not.toHaveBeenCalled();
    expect(onOpenFiles).not.toHaveBeenCalled();
    expect(onOpenTrajectory).not.toHaveBeenCalled();
  });
});
