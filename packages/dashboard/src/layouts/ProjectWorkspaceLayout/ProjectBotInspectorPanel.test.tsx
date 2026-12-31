import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { OctopAgent } from "@/context/AgentContext";
import { memoryPaths } from "@/routes/memoryPaths";
import { ProjectBotInspectorPanel } from "./ProjectBotInspectorPanel";

const mockSetActiveAgent = vi.hoisted(() => vi.fn());
const mockRequest = vi.hoisted(() => vi.fn());
const mockFetchConfigMdFiles = vi.hoisted(() => vi.fn());
const mockListSubagents = vi.hoisted(() => vi.fn());
const mockTeamsGet = vi.hoisted(() => vi.fn());
const mockListAtoms = vi.hoisted(() => vi.fn());
const mockCreateAtom = vi.hoisted(() => vi.fn());

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (
      key: string,
      fallbackOrOpts?: string | Record<string, unknown>,
      opts?: Record<string, unknown>,
    ) => {
      const params =
        typeof fallbackOrOpts === "object" && fallbackOrOpts !== null
          ? fallbackOrOpts
          : opts;
      const fallback =
        typeof fallbackOrOpts === "string"
          ? fallbackOrOpts
          : typeof params?.defaultValue === "string"
            ? params.defaultValue
            : undefined;
      const base = fallback ?? key;
      if (!params) return base;
      return Object.entries(params).reduce(
        (acc, [k, v]) =>
          k === "defaultValue" ? acc : acc.replaceAll(`{{${k}}}`, String(v)),
        base,
      );
    },
  }),
}));

vi.mock("@/api/request", () => ({
  request: mockRequest,
}));

vi.mock("@/pages/Experts/components/expertFileGroups", () => ({
  fetchConfigMdFiles: mockFetchConfigMdFiles,
}));

vi.mock("@/api/modules/subagents", () => ({
  listAgentSubagents: mockListSubagents,
}));

vi.mock("@/api/modules/teams", () => ({
  teamsApi: {
    get: mockTeamsGet,
  },
}));

vi.mock("@/api/modules/memoryDashboard", () => ({
  isAtomDeprecated: (atom: { deprecated_at?: string | null }) =>
    atom.deprecated_at != null,
  memoryDashboardApi: {
    listAtoms: mockListAtoms,
    createAtom: mockCreateAtom,
  },
}));

vi.mock("@/pages/Agent/Skills/skillDisplayNames", () => ({
  useSkillDisplayName: () => (skill: { name: string }) => skill.name,
}));

vi.mock("@/pages/Experts/components/SkillCatalogDrawer", () => ({
  default: ({ open }: { open: boolean }) =>
    open ? <div data-testid="skill-catalog-drawer" /> : null,
}));

vi.mock("@/pages/Experts/components/SubagentCatalogDrawer", () => ({
  default: ({ open }: { open: boolean }) =>
    open ? <div data-testid="subagent-catalog-drawer" /> : null,
}));

vi.mock("@/pages/Agent/Workspace/components/WorkspaceDrawer", () => ({
  default: ({ open }: { open: boolean }) =>
    open ? <div data-testid="workspace-drawer" /> : null,
}));

vi.mock("@/context/AgentContext", () => ({
  useAgent: () => ({
    agents: [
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
    setActiveAgent: mockSetActiveAgent,
  }),
}));

vi.mock("@/hooks/useCurrentUser", () => ({
  useCurrentUser: () => ({ id: 1 }),
}));

const BOT_AGENT: OctopAgent = {
  agent_id: "ops-bot",
  name: "运维工程师 Ops",
  state: "running",
  icon_name: "Bot",
  color: "#0d9488",
  description: "负责服务监控与故障排查",
  persona_mbti: "ISTJ",
  default_model: "claude-sonnet-4",
} as OctopAgent;

const TEAM_AGENT: OctopAgent = {
  agent_id: "team-1",
  name: "Research crew",
  state: "running",
  kind: "team",
  member_ids: ["writer-1", "analyst-1"],
} as OctopAgent;

describe("ProjectBotInspectorPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRequest.mockImplementation(async (path: string) => {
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
            description: "Remote skill",
            kind: "workspace",
            icon_url: "https://cdn.example/skill.png",
            enabled: false,
          },
          {
            slug: "builtin-skill",
            name: "Hidden builtin",
            kind: "builtin",
            enabled: true,
          },
        ];
      }
      return {
        name: "运维工程师 Ops",
        description: "负责服务监控与故障排查",
      };
    });
    mockFetchConfigMdFiles.mockResolvedValue(["/SOUL.md", "/AGENTS.md"]);
    mockListSubagents.mockResolvedValue([
      {
        slug: "log-reader",
        name: "Log Reader",
        description: "Inspects runtime logs",
        emoji: "🤖",
      },
    ]);
    mockTeamsGet.mockResolvedValue({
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
    });
    mockListAtoms.mockResolvedValue({ items: [] });
    mockCreateAtom.mockImplementation(
      async (_aid: string, body: { assertion: string }) => ({
        atom: {
          id: "atom-1",
          entity_id: "ent-1",
          candidate_id: "cand-1",
          assertion: body.assertion,
          verbatim_quote: body.assertion,
          importance: "medium",
          confidence: "high",
          deprecated_at: null,
          created_at: "2026-12-29T00:00:00Z",
          kind: "Preference",
        },
      }),
    );
  });

  it("renders regular expert identity, four feature tabs, companion drawers, and memory actions", async () => {
    const user = userEvent.setup();
    const onOpenSettings = vi.fn();
    const onClose = vi.fn();
    const onOpenFile = vi.fn();
    const onOpenWorkspace = vi.fn();
    const onNavigate = vi.fn();

    render(
      <ProjectBotInspectorPanel
        agent={BOT_AGENT}
        threads={[]}
        onClose={onClose}
        onOpenSettings={onOpenSettings}
        onOpenFile={onOpenFile}
        onOpenWorkspace={onOpenWorkspace}
        onNavigate={onNavigate}
      />,
    );

    expect(screen.getByTestId("project-bot-inspector")).toBeInTheDocument();
    expect(await screen.findByText("SOUL.md")).toBeInTheDocument();
    expect(screen.getByText("运维工程师 Ops")).toBeInTheDocument();
    expect(screen.getByText("ops-bot")).toBeInTheDocument();
    expect(screen.getByText("running")).toBeInTheDocument();
    expect(screen.getByText("负责服务监控与故障排查")).toBeInTheDocument();
    expect(screen.getByText("ISTJ")).toBeInTheDocument();
    expect(screen.getByText("claude-sonnet-4")).toBeInTheDocument();

    const tablist = screen.getByRole("tablist");
    expect(tablist).toHaveClass("@container");
    expect(tablist).not.toHaveClass("overflow-x-auto");
    expect(within(tablist).getAllByRole("tab")).toHaveLength(4);
    const configTab = within(tablist).getByRole("tab", { name: /配置/ });
    expect(configTab).toHaveTextContent("2");
    expect(configTab).toHaveAttribute("title", "配置 (2)");
    expect(within(configTab).getByText("配置")).toHaveClass(
      "hidden",
      "@[360px]:inline",
    );
    expect(within(configTab).getByText("2")).toHaveClass(
      "hidden",
      "@[460px]:inline",
    );
    expect(
      within(tablist).getByRole("tab", { name: /技能/ }),
    ).toHaveTextContent("2");
    expect(
      within(tablist).getByRole("tab", { name: /子智能体/ }),
    ).toHaveTextContent("1");
    expect(within(tablist).getByRole("tab", { name: /记忆/ })).toBeVisible();

    // Settings & close
    await user.click(screen.getByRole("button", { name: "设置" }));
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole("button", { name: "收起侧栏" }));
    expect(onClose).toHaveBeenCalledTimes(1);

    // Config tab interactions
    await user.click(screen.getByText("SOUL.md"));
    expect(onOpenFile).toHaveBeenCalledWith("/SOUL.md");
    await user.click(screen.getByRole("button", { name: "打开工作区" }));
    expect(onOpenWorkspace).toHaveBeenCalledTimes(1);

    // Skills tab
    await user.click(screen.getByRole("tab", { name: /技能/ }));
    expect(screen.getByText("Demo skill")).toBeInTheDocument();
    expect(screen.getByText("A demo skill")).toBeInTheDocument();
    expect(screen.getByText("🎯")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Hub skill" })).toHaveAttribute(
      "src",
      "https://cdn.example/skill.png",
    );
    expect(screen.getByText("common.enabled")).toBeInTheDocument();
    expect(screen.getByText("common.disabled")).toBeInTheDocument();
    expect(screen.queryByText("Hidden builtin")).not.toBeInTheDocument();
    expect(screen.getByText("1 / 2 已启用")).toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: "chat.agentProfile.viewAll" }),
    );
    expect(screen.getByTestId("skill-catalog-drawer")).toBeInTheDocument();

    // Subagents tab
    await user.click(screen.getByRole("tab", { name: /子智能体/ }));
    expect(screen.getByText("Log Reader")).toBeInTheDocument();
    expect(screen.getByText("log-reader")).toBeInTheDocument();
    expect(screen.getByText("Inspects runtime logs")).toBeInTheDocument();
    expect(screen.getByText("1 个子智能体")).toBeInTheDocument();

    // Memory tab
    await user.click(screen.getByRole("tab", { name: /记忆/ }));
    expect(await screen.findByText("还没有记忆")).toBeInTheDocument();
    expect(
      screen.queryByPlaceholderText("搜 运维工程师 Ops 的记忆"),
    ).not.toBeInTheDocument();
    expect(screen.getByText("本专家下对话共用")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "记下第一条" }));
    await user.type(
      screen.getByPlaceholderText("写下一条偏好或约定…"),
      "回复尽量简洁",
    );
    await user.click(screen.getByRole("button", { name: "保存" }));

    await waitFor(() => {
      expect(mockCreateAtom).toHaveBeenCalledWith("ops-bot", {
        assertion: "回复尽量简洁",
        entity_name: "偏好与约定",
        entity_type: "Fact",
        kind: "Preference",
      });
    });
    expect(await screen.findByText("回复尽量简洁")).toBeInTheDocument();
    expect(
      screen.getByPlaceholderText("搜 运维工程师 Ops 的记忆"),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "记忆管理" }));
    expect(mockSetActiveAgent).toHaveBeenCalledWith("ops-bot");
    expect(onNavigate).toHaveBeenCalledWith(memoryPaths.library);
  });

  it("renders team host note and three tabs without skills or subagents", async () => {
    render(
      <ProjectBotInspectorPanel
        agent={TEAM_AGENT}
        onClose={vi.fn()}
        onOpenSettings={vi.fn()}
      />,
    );

    expect(await screen.findByText("Writer")).toBeInTheDocument();
    expect(screen.getByText("Analyst")).toBeInTheDocument();
    expect(screen.getByText("chat.teamProfile.hostNote")).toBeInTheDocument();
    expect(screen.queryByText("ISTJ")).not.toBeInTheDocument();
    expect(screen.queryByText("claude-sonnet-4")).not.toBeInTheDocument();

    const tablist = screen.getByRole("tablist");
    expect(within(tablist).getAllByRole("tab")).toHaveLength(3);
    expect(
      within(tablist).getByRole("tab", { name: /成员/ }),
    ).toHaveTextContent("2");
    expect(within(tablist).getByRole("tab", { name: /配置/ })).toBeVisible();
    expect(within(tablist).getByRole("tab", { name: /记忆/ })).toBeVisible();
    expect(
      within(tablist).queryByRole("tab", { name: /技能/ }),
    ).not.toBeInTheDocument();
    expect(
      within(tablist).queryByRole("tab", { name: /子智能体/ }),
    ).not.toBeInTheDocument();
  });
});
