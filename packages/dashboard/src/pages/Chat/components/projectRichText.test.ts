import { describe, expect, it } from "vitest";
import type { SlashCommandSpec } from "@/api/modules/slash";
import type { AgentSubagentSummary } from "@/api/modules/subagents";
import type { SkillSpec } from "../../Agent/Skills/useSkills";
import type { ChatAgentOption } from "./ExpertAgentAvatar";
import {
  parseProjectRichText,
  type ProjectRichTextLookups,
} from "./projectRichText";

function reconstruct(
  segments: ReturnType<typeof parseProjectRichText>,
): string {
  return segments.map((s) => (s.kind === "text" ? s.text : s.raw)).join("");
}

const SKILLS = [
  {
    slug: "docker-ops",
    name: "Docker 管理",
    emoji: "📦",
    description: "Docker helper",
    enabled: true,
  },
] as unknown as SkillSpec[];

const COMMANDS: SlashCommandSpec[] = [
  {
    name: "plan",
    command: "/plan",
    aliases: ["p"],
    label_en: "Plan",
    label_zh: "计划",
    description_en: "Plan task",
    description_zh: "制定计划",
    usage: "/plan <goal>",
    icon: "List",
    tone: "blue",
    category: "workflow",
    origins: ["ui"],
    client_action: "none",
  },
];

const AGENTS = [
  {
    agent_id: "exp-arch",
    name: "架构师",
    color: "#f59e0b",
  },
] as ChatAgentOption[];

const SUBAGENTS = [
  {
    slug: "reviewer",
    name: "代码审查",
    description: "Review diffs",
  },
] as AgentSubagentSummary[];

const LOOKUPS: ProjectRichTextLookups = {
  skills: SKILLS,
  commands: COMMANDS,
  agents: AGENTS,
  subagents: SUBAGENTS,
};

describe("parseProjectRichText", () => {
  it("handles empty string and plain text losslessly", () => {
    expect(parseProjectRichText("", LOOKUPS)).toEqual([]);
    const plain = "Just a normal message without tokens.";
    const segments = parseProjectRichText(plain, LOOKUPS);
    expect(segments).toEqual([{ kind: "text", text: plain }]);
    expect(reconstruct(segments)).toBe(plain);
  });

  it("parses friendly skill tokens and /slug tokens", () => {
    const input = "请用 📦 Docker 管理 检查，或者 /docker-ops 查看";
    const segments = parseProjectRichText(input, LOOKUPS);
    expect(reconstruct(segments)).toBe(input);

    const chips = segments.filter((s) => s.kind === "chip");
    expect(chips).toHaveLength(2);
    expect(chips[0]).toMatchObject({
      chipKind: "skill",
      value: "docker-ops",
      label: "Docker 管理",
      emoji: "📦",
    });
    expect(chips[1]).toMatchObject({
      chipKind: "skill",
      value: "docker-ops",
      raw: "/docker-ops",
    });
  });

  it("matches /command only at the very start of the message", () => {
    const leading = "/plan 优化 composer";
    const leadSegs = parseProjectRichText(leading, LOOKUPS);
    expect(reconstruct(leadSegs)).toBe(leading);
    expect(leadSegs[0]).toMatchObject({
      kind: "chip",
      chipKind: "command",
      raw: "/plan",
      value: "plan",
    });

    const nonLeading = "帮我看看 /plan 这个路径";
    const midSegs = parseProjectRichText(nonLeading, LOOKUPS);
    expect(reconstruct(midSegs)).toBe(nonLeading);
    expect(midSegs.filter((s) => s.kind === "chip")).toHaveLength(0);
  });

  it("parses @expert and @subagent chips", () => {
    const input = "让 @架构师 和 @reviewer 一起看一下";
    const segments = parseProjectRichText(input, LOOKUPS);
    expect(reconstruct(segments)).toBe(input);

    const chips = segments.filter((s) => s.kind === "chip");
    expect(chips).toEqual([
      expect.objectContaining({
        chipKind: "expert",
        value: "exp-arch",
        label: "架构师",
        raw: "@架构师",
      }),
      expect.objectContaining({
        chipKind: "subagent",
        value: "reviewer",
        label: "代码审查",
        raw: "@reviewer",
      }),
    ]);
  });

  it("parses @file chips while preserving trailing punctuation and ignoring emails", () => {
    const input =
      "对比 @src/app.ts, @README.md 以及联系 user@example.com 获取帮助";
    const segments = parseProjectRichText(input, LOOKUPS);
    expect(reconstruct(segments)).toBe(input);

    const chips = segments.filter((s) => s.kind === "chip");
    expect(chips).toEqual([
      expect.objectContaining({
        chipKind: "file",
        raw: "@src/app.ts",
        value: "src/app.ts",
        label: "app.ts",
      }),
      expect.objectContaining({
        chipKind: "file",
        raw: "@README.md",
        value: "README.md",
        label: "README.md",
      }),
    ]);
  });
});
