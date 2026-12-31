import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { OctopAgent } from "../../../context/AgentContext";
import ProjectExpertPicker from "./ProjectExpertPicker";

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

describe("ProjectExpertPicker", () => {
  it("lists portable docker expert as selectable and disables external_runtime expert", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();

    const dockerPortable = makeAgent({
      agent_id: "docker-exp",
      name: "Docker Reviewer",
      workspace_capability: {
        mode: "sandbox_isolated",
        supports_host_workspace: false,
        backend_kind: "docker",
        allowed_root_dir: null,
        reason_code: "sandbox_backend",
      },
      portability: {
        portability: "portable",
        supports_project_overlay: true,
        reason_code: null,
      },
    });
    const managedExt = makeAgent({
      agent_id: "managed-exp",
      name: "Managed CLI",
      kind: "managed",
      portability: {
        portability: "external_runtime",
        supports_project_overlay: false,
        reason_code: "managed_acp",
      },
    });

    render(
      <ProjectExpertPicker
        agents={[dockerPortable, managedExt]}
        selectedExpertId={null}
        onSelectExpert={onSelect}
      />,
    );

    expect(
      screen.getByTestId("project-expert-picker-trigger"),
    ).toHaveTextContent("无专家");

    await user.click(screen.getByTestId("project-expert-picker-trigger"));

    const dockerBtn = screen.getByRole("button", { name: /Docker Reviewer/ });
    const managedBtn = screen.getByRole("button", { name: /Managed CLI/ });
    expect(dockerBtn).not.toBeDisabled();
    expect(managedBtn).toBeDisabled();

    await user.click(dockerBtn);
    expect(onSelect).toHaveBeenCalledWith("docker-exp");
  });
});
