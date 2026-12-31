import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { SlashCommandSpec } from "@/api/modules/slash";
import type { AgentSubagentSummary } from "@/api/modules/subagents";
import type { SkillSpec } from "../../Agent/Skills/useSkills";
import { ChatFilePreviewProvider } from "../ChatFilePreviewContext";
import type { ChatMessage } from "../hooks/useChat";
import type { ChatAgentOption } from "./ExpertAgentAvatar";
import ProjectUserMessageBubble from "./ProjectUserMessageBubble";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, fallback?: string) => fallback ?? key,
    i18n: { language: "zh-CN" },
  }),
}));

vi.mock("../../Agent/Skills/skillDisplayNames", () => ({
  useSkillDisplayName: () => (skill: { name?: string; slug: string }) =>
    skill.name ?? skill.slug,
}));

vi.mock("@/hooks/useCurrentUser", () => ({
  useCurrentUser: () => ({
    id: 1,
    username: "finnick",
    display_name: "Finnick",
  }),
}));

vi.mock("@/hooks/useServerTimezone", () => ({
  useServerTimezone: () => "Asia/Shanghai",
}));

const SKILLS = [
  {
    slug: "docker-ops",
    name: "Docker 管理",
    emoji: "📦",
    enabled: true,
  },
] as unknown as SkillSpec[];

const COMMANDS: SlashCommandSpec[] = [
  {
    name: "plan",
    command: "/plan",
    aliases: [],
    label_en: "Plan",
    label_zh: "计划",
    description_en: "",
    description_zh: "",
    usage: "/plan <goal>",
    icon: "List",
    tone: "blue",
    category: "workflow",
    origins: ["ui"],
    client_action: "none",
  },
];

const AGENTS = [
  { agent_id: "exp-1", name: "架构师", color: "#f59e0b" },
] as ChatAgentOption[];

const SUBAGENTS = [
  { slug: "reviewer", name: "代码审查", description: "" },
] as AgentSubagentSummary[];

describe("ProjectUserMessageBubble", () => {
  it("renders inline chips for command, skill, expert, subagent, and clickable file preview", async () => {
    const user = userEvent.setup();
    const openFilePreview = vi.fn();

    const msg: ChatMessage = {
      id: "m1",
      role: "user",
      content: "/plan 让 @架构师 和 @reviewer 用 /docker-ops 查看 @src/app.ts",
      timestamp: Date.now(),
      composerContext: {
        model: "gemini-neon",
        skills: ["docker-ops"],
        targetAgents: ["exp-1"],
        connectors: ["github"],
        knowledgeBaseIds: ["kb-1"],
      },
    };

    render(
      <ChatFilePreviewProvider
        openFilePreview={openFilePreview}
        openGitChange={vi.fn()}
        openTurnDiff={vi.fn()}
        openKnowledgeCitation={vi.fn()}
      >
        <ProjectUserMessageBubble
          message={msg}
          agentId="ws_123"
          composerLookups={{
            commands: COMMANDS,
            skills: SKILLS,
            agents: AGENTS,
            subagents: SUBAGENTS,
            connectors: [
              {
                mcp_server_name: "github",
                label: "GitHub",
                kind: "github",
              },
            ],
            knowledgeBases: [
              {
                id: "kb-1",
                name: "架构文档",
              } as never,
            ],
          }}
        />
      </ChatFilePreviewProvider>,
    );

    const bubble = screen.getByTestId("project-user-message-bubble");
    const chips = bubble.querySelectorAll('[data-project-chip="1"]');
    expect(chips).toHaveLength(5);
    expect(chips[0]).toHaveAttribute("data-chip-kind", "command");
    expect(chips[1]).toHaveAttribute("data-chip-kind", "expert");
    expect(chips[2]).toHaveAttribute("data-chip-kind", "subagent");
    expect(chips[3]).toHaveAttribute("data-chip-kind", "skill");
    expect(chips[4]).toHaveAttribute("data-chip-kind", "file");

    // Click @file chip to open right-dock preview
    const fileBtn = screen.getByRole("button", { name: "app.ts" });
    await user.click(fileBtn);
    expect(openFilePreview).toHaveBeenCalledWith("src/app.ts", "ws_123");

    // Rail omits redundant model and inline skill/expert chips, keeps connectors & KBs
    const tags = bubble.querySelector('[data-slot="user-composer-tags"]');
    expect(tags).not.toBeNull();
    expect(tags).toHaveTextContent("GitHub");
    expect(tags).toHaveTextContent("架构文档");
    expect(tags).not.toHaveTextContent("gemini-neon");
    expect(tags).not.toHaveTextContent("Docker 管理");
    expect(tags).not.toHaveTextContent("架构师");
  });

  it("omits avatar column when hideAvatar is true", () => {
    const msg: ChatMessage = {
      id: "m2",
      role: "user",
      content: "你好",
      timestamp: Date.now(),
    };
    const { rerender } = render(
      <ProjectUserMessageBubble message={msg} agentId="ws_123" />,
    );
    expect(
      screen
        .getByTestId("project-user-message-bubble")
        .querySelector('[data-slot="avatar-col"]'),
    ).not.toBeNull();

    rerender(
      <ProjectUserMessageBubble message={msg} agentId="ws_123" hideAvatar />,
    );
    expect(
      screen
        .getByTestId("project-user-message-bubble")
        .querySelector('[data-slot="avatar-col"]'),
    ).toBeNull();
  });
});
