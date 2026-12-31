import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import i18n from "../i18n";
import type { OctopAgent } from "../context/AgentContext";

vi.mock("../api/request", () => ({
  request: vi.fn(async (path: string) => {
    if (path.endsWith("/skills")) {
      return [
        {
          slug: "demo-skill",
          name: "Demo skill",
          description: "A demo skill",
          kind: "workspace",
          emoji: "🎯",
          enabled: true,
        },
        {
          slug: "hub-skill",
          name: "Hub skill",
          kind: "workspace",
          icon_url: "https://cdn.example/skill.png",
          enabled: false,
        },
      ];
    }
    return { name: "Demo agent", description: "Description" };
  }),
}));

vi.mock("../api/modules/teams", () => ({
  teamsApi: {
    get: vi.fn(async () => ({
      team_id: "team-1",
      agent_id: "team-1",
      name: "Research crew",
      description: "Team description",
      kind: "team",
      member_ids: ["writer-1", "analyst-1"],
      members: [
        {
          agent_id: "writer-1",
          name: "Writer",
          color: "#f43f5e",
          state: "running",
        },
        {
          agent_id: "analyst-1",
          name: "Analyst",
          color: "#0d9488",
          state: "stopped",
        },
      ],
    })),
  },
}));

vi.mock("../api/modules/subagents", () => ({
  listAgentSubagents: vi.fn(async () => [
    {
      slug: "demo-subagent",
      name: "Demo subagent",
      description: "Subagent description",
      emoji: "🤖",
    },
  ]),
}));

vi.mock("../pages/Experts/components/expertFileGroups", () => ({
  fetchConfigMdFiles: vi.fn(async () => ["SOUL.md"]),
}));

vi.mock("../pages/Agent/Skills/skillDisplayNames", () => ({
  useSkillDisplayName: () => (skill: { name: string }) => skill.name,
}));

vi.mock("../pages/Experts/components/SkillCatalogDrawer", () => ({
  default: () => null,
}));

vi.mock("../pages/Experts/components/SubagentCatalogDrawer", () => ({
  default: () => null,
}));

vi.mock("../pages/Agent/Workspace/components/WorkspaceDrawer", () => ({
  default: () => null,
}));

vi.mock("../context/AgentContext", () => ({
  useAgent: () => ({
    agents: [],
    activeAgent: null,
    activeAgentId: null,
    loading: false,
    error: null,
    setActiveAgent: () => undefined,
    refresh: async () => undefined,
  }),
}));

import AgentProfileDrawer from "./AgentProfileDrawer";

function sectionHeader(label: string): HTMLElement {
  const header = screen
    .getAllByText(label)
    .map((node) => node.closest('[data-slot="profile-section-header"]'))
    .find(Boolean);
  expect(header).toBeTruthy();
  return header as HTMLElement;
}

const agent = {
  agent_id: "agent-1",
  name: "Demo agent",
  state: "running",
} as OctopAgent;

describe("AgentProfileDrawer sections", () => {
  const getComputedStyle = window.getComputedStyle;

  beforeAll(() => {
    vi.spyOn(window, "getComputedStyle").mockImplementation((element) =>
      getComputedStyle(element),
    );
  });

  afterAll(() => {
    vi.restoreAllMocks();
  });

  it("allows config, skill, and subagent sections to collapse independently", async () => {
    render(
      <I18nextProvider i18n={i18n}>
        <AgentProfileDrawer open agent={agent} onClose={vi.fn()} />
      </I18nextProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText("SOUL.md")).toBeInTheDocument();
      expect(screen.getByText("Demo skill")).toBeInTheDocument();
      expect(screen.getByText("Demo subagent")).toBeInTheDocument();
      expect(screen.getByText("agent-1")).toBeInTheDocument();
    });

    expect(
      screen.queryByRole("button", { name: /工作区|Workspace/i }),
    ).not.toBeInTheDocument();

    const configHeader = sectionHeader(
      "chat.agentProfile.sections.configFiles",
    );
    const skillHeader = sectionHeader("chat.agentProfile.sections.skills");
    const subagentHeader = sectionHeader(
      "chat.agentProfile.sections.subagents",
    );

    fireEvent.click(configHeader);
    expect(configHeader).toHaveAttribute("aria-expanded", "false");
    expect(skillHeader).toHaveAttribute("aria-expanded", "true");
    expect(subagentHeader).toHaveAttribute("aria-expanded", "true");
    expect(screen.queryByText("SOUL.md")).not.toBeInTheDocument();
    expect(screen.getByText("Demo skill")).toBeInTheDocument();
  });

  it("summarises counts and re-opens a collapsed section from the stats strip", async () => {
    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <AgentProfileDrawer open agent={agent} onClose={vi.fn()} />
      </I18nextProvider>,
    );

    await screen.findByText("Demo subagent");
    const stats = container.ownerDocument.querySelector(
      '[data-slot="profile-stats"]',
    ) as HTMLElement;
    expect(stats).not.toBeNull();
    const statButtons = within(stats).getAllByRole("button");
    expect(statButtons.map((b) => b.textContent)).toEqual([
      "1chat.agentProfile.sections.configFiles",
      "2chat.agentProfile.sections.skills",
      "1chat.agentProfile.sections.subagents",
    ]);

    const skillHeader = sectionHeader("chat.agentProfile.sections.skills");
    fireEvent.click(skillHeader);
    expect(skillHeader).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(statButtons[1]);
    expect(skillHeader).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Demo skill")).toBeInTheDocument();
  });

  it("shows skill icons the same way the subagent list does", async () => {
    render(
      <I18nextProvider i18n={i18n}>
        <AgentProfileDrawer open agent={agent} onClose={vi.fn()} />
      </I18nextProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText("🎯")).toBeInTheDocument();
      expect(screen.getByText("🤖")).toBeInTheDocument();
    });

    const hubIcon = screen.getByRole("img", { name: "Hub skill" });
    expect(hubIcon).toHaveAttribute("src", "https://cdn.example/skill.png");
  });

  it("puts skill status and subagent id on the title row above the description", async () => {
    render(
      <I18nextProvider i18n={i18n}>
        <AgentProfileDrawer open agent={agent} onClose={vi.fn()} />
      </I18nextProvider>,
    );

    const skillTitle = await screen.findByText("Demo skill");
    const skillStatus = screen.getAllByText("common.enabled")[0];
    const skillDesc = screen.getByText("A demo skill");
    const skillIcon = screen.getByText("🎯");
    const skillHeader = skillTitle.closest('[data-slot="profile-row-title"]');
    expect(skillHeader).not.toBeNull();
    expect(skillHeader).toContainElement(skillStatus);
    expect(skillHeader).not.toContainElement(skillDesc);
    expect(skillHeader?.nextElementSibling).toBe(skillDesc);
    expect(skillHeader?.parentElement?.parentElement).toContainElement(
      skillIcon,
    );

    const subTitle = screen.getByText("Demo subagent");
    const subId = screen.getByText("demo-subagent");
    const subDesc = screen.getByText("Subagent description");
    const subIcon = screen.getByText("🤖");
    const subHeader = subTitle.closest('[data-slot="profile-row-title"]');
    expect(subHeader).not.toBeNull();
    expect(subHeader).toContainElement(subId);
    expect(subHeader).not.toContainElement(subDesc);
    expect(subHeader?.nextElementSibling).toBe(subDesc);
    expect(subHeader?.parentElement?.parentElement).toContainElement(subIcon);
  });

  it("shows team members instead of host persona and skills", async () => {
    const team = {
      agent_id: "team-1",
      name: "Research crew",
      state: "running",
      kind: "team",
      member_ids: ["writer-1", "analyst-1"],
    } as OctopAgent;

    render(
      <I18nextProvider i18n={i18n}>
        <AgentProfileDrawer open agent={team} onClose={vi.fn()} />
      </I18nextProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText("Writer")).toBeInTheDocument();
      expect(screen.getByText("Analyst")).toBeInTheDocument();
      expect(screen.getByText("SOUL.md")).toBeInTheDocument();
    });

    expect(screen.getByText("chat.agentProfile.titleTeam")).toBeInTheDocument();
    expect(screen.getByText("chat.teamProfile.hostNote")).toBeInTheDocument();
    expect(screen.queryByText("experts.table.persona")).not.toBeInTheDocument();
    expect(screen.queryByText("Demo skill")).not.toBeInTheDocument();
    expect(screen.queryByText("Demo subagent")).not.toBeInTheDocument();
  });

  it("groups profile into two blocks separated by a full-width divider and inset inner dividers", async () => {
    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <AgentProfileDrawer open agent={agent} onClose={vi.fn()} />
      </I18nextProvider>,
    );

    await screen.findByText("Demo subagent");
    const body = container.ownerDocument.querySelector(
      '[data-slot="profile-body"]',
    ) as HTMLElement;
    const overview = container.ownerDocument.querySelector(
      '[data-slot="profile-overview"]',
    ) as HTMLElement;
    const sections = container.ownerDocument.querySelector(
      '[data-slot="profile-sections"]',
    ) as HTMLElement;
    const hero = container.ownerDocument.querySelector(
      '[data-slot="profile-hero"]',
    ) as HTMLElement;
    const stats = container.ownerDocument.querySelector(
      '[data-slot="profile-stats"]',
    ) as HTMLElement;
    const configSection = sectionHeader(
      "chat.agentProfile.sections.configFiles",
    ).closest("section") as HTMLElement;

    expect(body).not.toBeNull();
    expect(body.className).toContain("divide-y");
    expect(body.className).toContain("divide-border");
    expect(body.children).toHaveLength(2);
    expect(body.children[0]).toBe(overview);
    expect(body.children[1]).toBe(sections);

    expect(hero.className).not.toContain("rounded-xl");
    expect(hero.className).not.toContain("border-border");

    expect(stats.className).toContain("divide-x");
    for (const button of within(stats).getAllByRole("button")) {
      expect(button.className).not.toContain("rounded-xl");
      expect(button.className).not.toContain("border-border");
    }

    expect(configSection.className).not.toContain("rounded-xl");
    expect(configSection.className).not.toContain("border-border");
    expect(sections.className).not.toContain("divide-y");
    const sectionDividers = sections.querySelectorAll(
      '[data-slot="profile-section-divider"]',
    );
    expect(sectionDividers.length).toBeGreaterThan(1);
    for (const divider of sectionDividers) {
      expect(divider.className).toContain("mx-4");
      expect(divider.className).toContain("group-first/section:hidden");
    }
  });
});
