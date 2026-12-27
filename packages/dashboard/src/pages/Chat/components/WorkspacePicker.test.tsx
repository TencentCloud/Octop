import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { WorkspaceRecord } from "../../../api/modules/workspaces";
import type { OctopAgent } from "../../../context/AgentContext";
import WorkspacePicker from "./WorkspacePicker";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (_key: string, fallback?: string) => fallback ?? _key,
  }),
}));

function makeAgent(
  partial: Partial<OctopAgent> & { agent_id: string; name: string },
): OctopAgent {
  return {
    id: 1,
    description: null,
    persona_mbti: null,
    default_model: null,
    system_prompt: null,
    template_name: null,
    state: "running",
    last_error: null,
    icon: null,
    icon_name: null,
    icon_url: null,
    color: null,
    config: {},
    ...partial,
  };
}

const workspaces: WorkspaceRecord[] = [
  {
    workspace_id: "ws-allowed",
    path: "/Users/ada/work/repo-a",
    title: "repo-a",
    description: "",
    default_agent_id: null,
    pinned: false,
    position: 0,
    path_status: "ok",
    is_git_repo: true,
    created_at: 100,
    updated_at: 100,
  },
  {
    workspace_id: "ws-outside",
    path: "/Users/ada/other/repo-b",
    title: "repo-b",
    description: "",
    default_agent_id: null,
    pinned: false,
    position: 1,
    path_status: "ok",
    is_git_repo: false,
    created_at: 101,
    updated_at: 101,
  },
];

describe("WorkspacePicker", () => {
  it("shows locked sandbox indicator for docker/sandbox experts", () => {
    const dockerExpert = makeAgent({
      agent_id: "docker-bot",
      name: "Docker Bot",
      workspace_capability: {
        mode: "sandbox_isolated",
        supports_host_workspace: false,
        backend_kind: "docker",
        allowed_root_dir: null,
        reason_code: "SANDBOX_ISOLATED_BACKEND",
      },
    });

    render(
      <WorkspacePicker
        workspaces={workspaces}
        selectedWorkspaceId="ws-allowed"
        activeAgent={dockerExpert}
        onSelectWorkspace={vi.fn()}
      />,
    );

    expect(screen.getByTestId("workspace-picker-sandbox")).toHaveTextContent(
      "沙箱独立目录（Docker/远端）",
    );
    expect(
      screen.queryByTestId("workspace-picker-trigger"),
    ).not.toBeInTheDocument();
  });

  it("lets local experts pick allowed workspaces and disables out-of-root workspaces", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    const scopedExpert = makeAgent({
      agent_id: "scoped-bot",
      name: "Scoped Bot",
      workspace_capability: {
        mode: "scoped_local",
        supports_host_workspace: true,
        backend_kind: "filesystem",
        allowed_root_dir: "/Users/ada/work",
        reason_code: null,
      },
    });

    render(
      <WorkspacePicker
        workspaces={workspaces}
        selectedWorkspaceId={null}
        activeAgent={scopedExpert}
        onSelectWorkspace={onSelect}
      />,
    );

    await user.click(screen.getByTestId("workspace-picker-trigger"));

    const allowedBtn = screen.getByRole("button", { name: /repo-a/ });
    const outsideBtn = screen.getByRole("button", { name: /repo-b/ });
    expect(outsideBtn).toBeDisabled();
    expect(allowedBtn).not.toBeDisabled();

    await user.click(allowedBtn);
    expect(onSelect).toHaveBeenCalledWith("ws-allowed");
  });
});
