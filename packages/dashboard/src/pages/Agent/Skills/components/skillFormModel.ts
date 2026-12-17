import type { FormInstance } from "@/ui";

import { splitMarkdownFrontmatter } from "../../../../utils/markdown";
import type { SkillDetail } from "../useSkills";
import { DEFAULT_SKILL_EMOJI } from "../skillMarkdown";

export interface MetadataEntry {
  key: string;
  value: string;
}

/** Form fields for creating or viewing a skill. */
export interface SkillFormValues {
  name: string;
  description: string;
  labelZh?: string;
  labelEn?: string;
  summaryZh?: string;
  summaryEn?: string;
  /** Surfaced as ``metadata.octop.emoji`` in SKILL.md. */
  emoji: string;
  metadata: MetadataEntry[];
  body: string;
  content?: string;
  source?: string;
  path?: string;
}

export const OCTOP_EMOJI_META_KEY = "octop.emoji";
const OCTOP_LABEL_ZH_META_KEY = "octop.label.zh";
const OCTOP_LABEL_EN_META_KEY = "octop.label.en";
const OCTOP_SUMMARY_ZH_META_KEY = "octop.summary.zh";
const OCTOP_SUMMARY_EN_META_KEY = "octop.summary.en";
const PRESENTATION_META_KEYS = new Set([
  OCTOP_LABEL_ZH_META_KEY,
  OCTOP_LABEL_EN_META_KEY,
  OCTOP_SUMMARY_ZH_META_KEY,
  OCTOP_SUMMARY_EN_META_KEY,
]);

/**
 * The skill name doubles as the workspace directory slug, so only
 * filesystem-hostile characters are rejected - CJK and other Unicode
 * letters are allowed.
 */
const SKILL_NAME_PATTERN = /^(?!\.)[^\\/:*?"<>|]{1,64}$/;

export function isValidSkillName(name: string): boolean {
  const trimmed = name.trim();
  return (
    SKILL_NAME_PATTERN.test(trimmed) &&
    !Array.from(trimmed).some((char) => char.charCodeAt(0) <= 0x1f)
  );
}

function yamlQuote(value: string): string {
  if (!value) return '""';
  if (/[:#\n"'{}[\],&*?|>!%@`]/.test(value) || value.trim() !== value) {
    return JSON.stringify(value);
  }
  return value;
}

function setNested(
  obj: Record<string, unknown>,
  path: string,
  value: string,
): void {
  const parts = path.split(".").filter(Boolean);
  if (parts.length === 0) return;
  let cur: Record<string, unknown> = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    const part = parts[i];
    const next = cur[part];
    if (!next || typeof next !== "object" || Array.isArray(next)) {
      cur[part] = {};
    }
    cur = cur[part] as Record<string, unknown>;
  }
  cur[parts[parts.length - 1]!] = value;
}

function metadataToYamlLines(
  meta: Record<string, unknown>,
  indent = 0,
): string[] {
  const pad = "  ".repeat(indent);
  const lines: string[] = [];
  for (const [key, value] of Object.entries(meta)) {
    if (value && typeof value === "object" && !Array.isArray(value)) {
      lines.push(`${pad}${key}:`);
      lines.push(
        ...metadataToYamlLines(value as Record<string, unknown>, indent + 1),
      );
    } else {
      lines.push(`${pad}${key}: ${yamlQuote(String(value ?? ""))}`);
    }
  }
  return lines;
}

/** Split ``octop.emoji`` out of flattened metadata for the dedicated picker. */
export function parseSkillEmojiAndMetadata(
  pairs: MetadataEntry[] | undefined,
  fallback = DEFAULT_SKILL_EMOJI,
): { emoji: string; metadata: MetadataEntry[] } {
  let emoji = fallback;
  const metadata: MetadataEntry[] = [];
  for (const row of pairs ?? []) {
    if (row.key.trim() === OCTOP_EMOJI_META_KEY) {
      const value = row.value.trim();
      if (value) emoji = value;
      continue;
    }
    metadata.push(row);
  }
  return { emoji, metadata };
}

function withEmojiMetadata(
  pairs: MetadataEntry[] | undefined,
  emoji: string,
): MetadataEntry[] {
  const rest = (pairs ?? []).filter(
    (row) => row.key.trim() !== OCTOP_EMOJI_META_KEY,
  );
  const value = emoji.trim();
  if (!value) return rest;
  return [{ key: OCTOP_EMOJI_META_KEY, value }, ...rest];
}

function withPresentationMetadata(
  pairs: MetadataEntry[] | undefined,
  values: SkillFormValues,
): MetadataEntry[] {
  const rest = (pairs ?? []).filter(
    (row) => !PRESENTATION_META_KEYS.has(row.key.trim()),
  );
  const presentation = [
    [OCTOP_LABEL_ZH_META_KEY, values.labelZh],
    [OCTOP_LABEL_EN_META_KEY, values.labelEn],
    [OCTOP_SUMMARY_ZH_META_KEY, values.summaryZh],
    [OCTOP_SUMMARY_EN_META_KEY, values.summaryEn],
  ]
    .filter((entry): entry is [string, string] => Boolean(entry[1]?.trim()))
    .map(([key, value]) => ({ key, value: value.trim() }));
  return [...presentation, ...rest];
}

function buildMetadataObject(
  pairs: MetadataEntry[] | undefined,
): Record<string, unknown> {
  const root: Record<string, unknown> = {};
  for (const row of pairs ?? []) {
    const key = row.key.trim();
    if (!key) continue;
    setNested(root, key, row.value.trim());
  }
  return root;
}

export function buildSkillMarkdown(values: SkillFormValues): string {
  const lines = [
    "---",
    `name: ${yamlQuote(values.name.trim())}`,
    `description: ${yamlQuote(values.description.trim())}`,
  ];
  const meta = buildMetadataObject(
    withEmojiMetadata(
      withPresentationMetadata(values.metadata, values),
      values.emoji ?? "",
    ),
  );
  if (Object.keys(meta).length > 0) {
    lines.push("metadata:");
    lines.push(...metadataToYamlLines(meta, 1));
  }
  lines.push("---");
  const body = values.body.trim();
  return body ? `${lines.join("\n")}\n\n${body}\n` : `${lines.join("\n")}\n`;
}

function flattenMetadata(obj: unknown, prefix = ""): MetadataEntry[] {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return [];
  const out: MetadataEntry[] = [];
  for (const [key, value] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === "object" && !Array.isArray(value)) {
      out.push(...flattenMetadata(value, path));
    } else {
      out.push({ key: path, value: String(value ?? "") });
    }
  }
  return out;
}

export function yamlTopLevel(block: string, key: string): string {
  const re = new RegExp(`^${key}:\\s*(.+?)\\s*$`, "m");
  const match = block.match(re);
  if (!match) return "";
  return (match[1] || "").trim().replace(/^["']|["']$/g, "");
}

/** Apply full SKILL.md source back into structured form fields. */
export function applySourceToFormFields(
  form: FormInstance<SkillFormValues>,
  content: string,
): void {
  const { raw, body } = splitMarkdownFrontmatter(content);
  const fm = raw ?? "";
  form.setFieldsValue({
    content,
    name: yamlTopLevel(fm, "name") || form.getFieldValue("name") || "",
    description:
      yamlTopLevel(fm, "description") ||
      form.getFieldValue("description") ||
      "",
    body,
  });
}

export function parseSkillFormFromDetail(detail: SkillDetail): SkillFormValues {
  const fm = detail.frontmatter ?? {};
  const displayName =
    typeof fm.name === "string" && fm.name.trim() ? fm.name : detail.slug;
  const description =
    typeof fm.description === "string" ? fm.description : detail.description;
  const { emoji, metadata } = parseSkillEmojiAndMetadata(
    flattenMetadata(fm.metadata),
    detail.emoji?.trim() || DEFAULT_SKILL_EMOJI,
  );
  const presentationValue = (key: string) =>
    metadata.find((entry) => entry.key === key)?.value ?? "";
  return {
    name: displayName,
    description,
    labelZh: presentationValue(OCTOP_LABEL_ZH_META_KEY),
    labelEn: presentationValue(OCTOP_LABEL_EN_META_KEY),
    summaryZh: presentationValue(OCTOP_SUMMARY_ZH_META_KEY),
    summaryEn: presentationValue(OCTOP_SUMMARY_EN_META_KEY),
    emoji,
    metadata: metadata.filter(
      (entry) => !PRESENTATION_META_KEYS.has(entry.key),
    ),
    body: detail.body || "",
    content: detail.raw,
    source:
      detail.kind === "builtin"
        ? "builtin"
        : detail.kind === "package"
          ? "package"
          : "workspace",
    path:
      detail.kind === "builtin"
        ? `/_builtin_skills/${detail.slug}/SKILL.md`
        : `/skills/${detail.slug}/SKILL.md`,
  };
}
