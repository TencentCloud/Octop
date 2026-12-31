import type { AgentSubagentSummary } from "@/api/modules/subagents";
import type { SlashCommandSpec } from "@/api/modules/slash";
import type { SkillSpec } from "../../Agent/Skills/useSkills";
import type { ChatAgentOption } from "./ExpertAgentAvatar";
import { skillComposerToken } from "../utils/skillSlash";
import {
  normalizeWorkspaceRelPath,
  workspaceFileShortName,
} from "../utils/fileMention";

export type ProjectRichChipKind =
  | "command"
  | "skill"
  | "file"
  | "subagent"
  | "expert";

export type ProjectRichChipSegment = {
  kind: "chip";
  chipKind: ProjectRichChipKind;
  /** Exact canonical text preserved when serializing back to the prompt. */
  raw: string;
  /** Short display label shown inside the inline pill. */
  label: string;
  /** Underlying identifier (file rel path, skill slug, command name, etc.). */
  value: string;
  /** Optional emoji prefix for skills. */
  emoji?: string;
};

export type ProjectRichTextSegment = {
  kind: "text";
  text: string;
};

export type ProjectRichSegment =
  | ProjectRichTextSegment
  | ProjectRichChipSegment;

export type ProjectRichTextLookups = {
  skills?: SkillSpec[];
  skillLabelFor?: (skill: SkillSpec) => string;
  commands?: SlashCommandSpec[];
  agents?: ChatAgentOption[];
  subagents?: AgentSubagentSummary[];
};

/**
 * Shared DSH/ZCode-inspired inline chip styling:
 * subtle rounded pill with restrained borderless tint that stays aligned
 * with body text inside both the contentEditable composer and sent bubbles.
 */
export const PROJECT_CHIP_BASE_CLASS =
  "mx-0.5 inline-flex max-w-full items-center gap-1 rounded-[5px] px-1.5 py-px align-baseline font-medium leading-[1.35] transition-colors select-none";

export const PROJECT_CHIP_VARIANT_CLASS: Record<ProjectRichChipKind, string> = {
  command:
    "bg-blue-500/12 text-blue-700 hover:bg-blue-500/18 dark:bg-blue-400/14 dark:text-blue-300 dark:hover:bg-blue-400/22",
  skill:
    "bg-violet-500/12 text-violet-700 hover:bg-violet-500/18 dark:bg-violet-400/14 dark:text-violet-300 dark:hover:bg-violet-400/22",
  file: "bg-sky-500/12 text-sky-700 hover:bg-sky-500/18 dark:bg-sky-400/14 dark:text-sky-300 dark:hover:bg-sky-400/22",
  subagent:
    "bg-teal-500/12 text-teal-700 hover:bg-teal-500/18 dark:bg-teal-400/14 dark:text-teal-300 dark:hover:bg-teal-400/22",
  expert:
    "bg-amber-500/12 text-amber-800 hover:bg-amber-500/18 dark:bg-amber-400/14 dark:text-amber-300 dark:hover:bg-amber-400/22",
};

type TokenCandidate = {
  token: string;
  chipKind: ProjectRichChipKind;
  label: string;
  value: string;
  emoji?: string;
  /** True when the token is only matched at the very start of the message. */
  leadingOnly?: boolean;
};

function isWordBoundaryBefore(text: string, index: number): boolean {
  if (index <= 0) return true;
  return /\s/.test(text[index - 1] ?? "");
}

function isWordBoundaryAfter(text: string, endIndex: number): boolean {
  if (endIndex >= text.length) return true;
  const ch = text[endIndex] ?? "";
  return /[\s,.;:!?()[\]{}"'`，。！？；：、（）【】]/.test(ch);
}

function isPathLikeFileToken(body: string): boolean {
  if (!body) return false;
  if (body.includes("/")) return true;
  if (/^\.?[A-Za-z0-9_-]+\.[A-Za-z0-9]{1,12}$/.test(body)) return true;
  return /\.[A-Za-z0-9]{1,12}$/.test(body) && !body.startsWith("@");
}

function buildCandidates(lookups: ProjectRichTextLookups): TokenCandidate[] {
  const candidates: TokenCandidate[] = [];
  const seen = new Set<string>();

  const push = (candidate: TokenCandidate) => {
    const key = `${candidate.leadingOnly ? "L" : "A"}:${candidate.token.toLowerCase()}`;
    if (!candidate.token || seen.has(key)) return;
    seen.add(key);
    candidates.push(candidate);
  };

  for (const skill of lookups.skills ?? []) {
    const slug = skill.slug.trim().toLowerCase();
    if (!slug) continue;
    const label =
      (lookups.skillLabelFor
        ? lookups.skillLabelFor(skill)
        : skill.name
      )?.trim() || skill.slug;
    const emoji = skill.emoji?.trim() || undefined;
    const friendly = skillComposerToken({ slug, label, emoji });
    if (friendly && !friendly.startsWith("/")) {
      push({
        token: friendly,
        chipKind: "skill",
        label,
        value: slug,
        emoji: emoji || "✦",
      });
    }
    push({
      token: `/${slug}`,
      chipKind: "skill",
      label,
      value: slug,
      emoji,
    });
  }

  for (const cmd of lookups.commands ?? []) {
    const names = new Set([cmd.name, ...(cmd.aliases ?? [])]);
    for (const rawName of names) {
      const name = rawName.trim();
      if (!name) continue;
      push({
        token: `/${name}`,
        chipKind: "command",
        label: `/${name}`,
        value: name,
        leadingOnly: true,
      });
    }
  }

  for (const sub of lookups.subagents ?? []) {
    const slug = sub.slug.trim();
    const label = (sub.name || sub.slug).trim();
    if (slug) {
      push({
        token: `@${slug}`,
        chipKind: "subagent",
        label,
        value: slug,
      });
    }
    if (label && label.toLowerCase() !== slug.toLowerCase()) {
      push({
        token: `@${label}`,
        chipKind: "subagent",
        label,
        value: slug,
      });
    }
  }

  for (const agent of lookups.agents ?? []) {
    const name = agent.name.trim();
    if (name) {
      push({
        token: `@${name}`,
        chipKind: "expert",
        label: name,
        value: agent.agent_id,
      });
    }
    const id = agent.agent_id.trim();
    if (id) {
      push({
        token: `@${id}`,
        chipKind: "expert",
        label: name || id,
        value: id,
      });
    }
  }

  candidates.sort((a, b) => b.token.length - a.token.length);
  return candidates;
}

const FILE_TOKEN_RE = /@([^\s@]+)/y;

/**
 * Lossless tokenizer for Project Mode rich text.
 * Concatenating every segment's `text` / `raw` is guaranteed to equal `text`.
 */
export function parseProjectRichText(
  text: string,
  lookups: ProjectRichTextLookups = {},
): ProjectRichSegment[] {
  if (!text) return [];
  const candidates = buildCandidates(lookups);
  const lower = text.toLowerCase();
  const segments: ProjectRichSegment[] = [];
  let plainStart = 0;
  let i = 0;

  const flushPlain = (end: number) => {
    if (end > plainStart) {
      segments.push({ kind: "text", text: text.slice(plainStart, end) });
    }
  };

  while (i < text.length) {
    const ch = text[i];
    const atBoundary = isWordBoundaryBefore(text, i);

    if (atBoundary && (ch === "/" || ch === "@" || candidates.length > 0)) {
      let matched: ProjectRichChipSegment | null = null;

      for (const candidate of candidates) {
        if (candidate.leadingOnly && i !== 0) continue;
        const len = candidate.token.length;
        if (i + len > text.length) continue;
        if (lower.slice(i, i + len) !== candidate.token.toLowerCase()) continue;
        if (!isWordBoundaryAfter(text, i + len)) continue;
        matched = {
          kind: "chip",
          chipKind: candidate.chipKind,
          raw: text.slice(i, i + len),
          label: candidate.label,
          value: candidate.value,
          emoji: candidate.emoji,
        };
        break;
      }

      if (!matched && ch === "@") {
        FILE_TOKEN_RE.lastIndex = i;
        const fileMatch = FILE_TOKEN_RE.exec(text);
        if (fileMatch) {
          const rawBody = fileMatch[1].replace(
            /[.,;:!?)'"，。！？；：、）]+$/,
            "",
          );
          if (rawBody && isPathLikeFileToken(rawBody)) {
            const normalized = normalizeWorkspaceRelPath(rawBody);
            if (normalized) {
              const raw = `@${rawBody}`;
              matched = {
                kind: "chip",
                chipKind: "file",
                raw,
                label: workspaceFileShortName(normalized),
                value: normalized,
              };
            }
          }
        }
      }

      if (matched) {
        flushPlain(i);
        segments.push(matched);
        i += matched.raw.length;
        plainStart = i;
        continue;
      }
    }

    i += 1;
  }

  flushPlain(text.length);
  return segments;
}

export function chipTooltip(segment: ProjectRichChipSegment): string {
  if (segment.chipKind === "file") return segment.value;
  if (segment.chipKind === "skill") return `/${segment.value}`;
  return segment.raw;
}
