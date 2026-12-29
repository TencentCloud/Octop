import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ProjectWelcomeStage } from "./ProjectWelcomeStage";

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

vi.mock("../../hooks/useCurrentUser", () => ({
  useCurrentUser: () => ({
    id: 1,
    username: "ada",
    display_name: "Ada",
    role: "admin",
  }),
}));

vi.mock("../../hooks/useServerTimezone", () => ({
  useServerTimezone: () => "UTC",
}));

describe("ProjectWelcomeStage", () => {
  it("renders ambient glow toggle and recent threads list", async () => {
    const user = userEvent.setup();
    const onToggleAmbientGlow = vi.fn();
    const onSelectThread = vi.fn();

    render(
      <ProjectWelcomeStage
        workspaceTitle="Octop"
        ambientGlow
        onToggleAmbientGlow={onToggleAmbientGlow}
        recentThreads={[
          {
            workspaceTitle: "Octop",
            thread: {
              thread_id: "thr-1",
              agent_id: "coder",
              title: "Refine project layout",
              channel_type: "dashboard",
              session_key: "sk-1",
              last_active: Math.floor(Date.now() / 1000) - 180,
              created_at: 100,
              workspace_id: "ws-1",
            },
          },
        ]}
        onSelectThread={onSelectThread}
        quickCards={[]}
        onPromptClick={vi.fn()}
        composer={<div data-testid="mock-composer" />}
      />,
    );

    expect(
      screen.getByTestId("project-welcome-ambient-glow"),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "切换背景动效" }));
    expect(onToggleAmbientGlow).toHaveBeenCalledTimes(1);

    expect(screen.getByTestId("project-welcome-recent")).toBeInTheDocument();
    await user.click(screen.getByText("Refine project layout"));
    expect(onSelectThread).toHaveBeenCalledWith(
      expect.objectContaining({ thread_id: "thr-1" }),
    );
  });
});
