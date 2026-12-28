import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ProjectDockLauncher } from "./ProjectDockLauncher";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (_key: string, fallback?: string) => fallback ?? _key,
  }),
}));

describe("ProjectDockLauncher", () => {
  it("renders tool cards and dispatches open handlers", async () => {
    const user = userEvent.setup();
    const onOpenWorkspace = vi.fn();
    const onOpenGit = vi.fn();
    const onOpenTerminal = vi.fn();
    const onOpenBrowser = vi.fn();
    const onClose = vi.fn();

    render(
      <ProjectDockLauncher
        onClose={onClose}
        addTab={{
          onOpenWorkspace,
          onOpenGit,
          onOpenTerminal,
          onOpenBrowser,
        }}
      />,
    );

    expect(screen.getByTestId("project-dock-launcher")).toBeInTheDocument();
    expect(screen.getByText("打开标签页")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /工作区文件/ }));
    expect(onOpenWorkspace).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: /Git 变更审查/ }));
    expect(onOpenGit).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: /终端/ }));
    expect(onOpenTerminal).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: /浏览器/ }));
    expect(onOpenBrowser).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: "收起侧栏" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
