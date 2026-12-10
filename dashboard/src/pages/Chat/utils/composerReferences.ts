import { expertMentionToken } from "./expertMention";
import {
  isSkippedWorkspacePath,
  normalizeWorkspaceRelPath,
  workspaceFileShortName,
} from "./fileMention";
import type { ChatHistoryReference } from "./chatHistoryReference";

const historyPattern = /\uE000([^\uE001]+)\uE001/g;

function composerTokenPattern(raw: string): RegExp {
  const escaped = raw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[\\s\\uE001])(${escaped})(?=[\\s\\uE000]|$)`, "g");
}

export const historyReferenceToken = (id: string) => `\uE000${id}\uE001`;

export type InlineReference = {
  start: number;
  raw: string;
  title: string;
  kind: "history" | "expert" | "file";
  tooltip?: string;
  historyId?: string;
};

export function inlineComposerReferences(
  text: string,
  experts: readonly { name: string }[],
  history: readonly ChatHistoryReference[],
  workspaceFiles: readonly string[] = [],
): InlineReference[] {
  const references: InlineReference[] = [];
  for (const file of workspaceFiles
    .map(normalizeWorkspaceRelPath)
    .sort((a, b) => b.length - a.length)) {
    if (!file) continue;
    for (const match of text.matchAll(composerTokenPattern(`@${file}`))) {
      const start = match.index + match[1].length;
      if (
        references.some(
          (item) =>
            start < item.start + item.raw.length &&
            start + match[2].length > item.start,
        )
      )
        continue;
      references.push({
        start,
        raw: match[2],
        title: workspaceFileShortName(file),
        tooltip: file,
        kind: "file",
      });
    }
  }
  for (const expert of experts) {
    const token = expertMentionToken(expert.name);
    if (!token) continue;
    for (const match of text.matchAll(composerTokenPattern(token))) {
      const start = match.index + match[1].length;
      if (
        references.some(
          (item) => start >= item.start && start < item.start + item.raw.length,
        )
      )
        continue;
      references.push({
        start,
        raw: match[2],
        title: expert.name,
        kind: "expert",
      });
    }
  }
  for (const match of text.matchAll(historyPattern)) {
    const entry = history.find((item) => item.id === match[1]);
    references.push({
      start: match.index,
      raw: match[0],
      title: entry?.title ?? "",
      kind: "history",
      historyId: match[1],
    });
  }
  return references.sort((a, b) => a.start - b.start);
}

export function composerWireDraft(text: string) {
  const clean = text
    .replace(historyPattern, (token, _id, offset: number) => {
      const before = text[offset - 1];
      const after = text[offset + token.length];
      return before && after && !/\s/.test(before) && !/\s/.test(after)
        ? " "
        : "";
    })
    .trim();
  return clean;
}

export function activeHistoryReferences(
  text: string,
  references: readonly ChatHistoryReference[],
) {
  const ids = [...text.matchAll(historyPattern)].map((match) => match[1]);
  return ids.flatMap((id) => {
    const reference = references.find((item) => item.id === id);
    return reference ? [reference] : [];
  });
}

/** Reconstruct chips for a persisted user message without changing the stored text. */
export function sentComposerReferences(
  text: string,
  experts: readonly { name: string }[],
  workspaceFiles: readonly string[] = [],
) {
  const paths = new Set(workspaceFiles);
  // Older messages may have been loaded before the file picker populated its index.
  // Only treat unambiguous, workspace-relative path mentions as file references.
  const relativePath =
    /(?:^|\s)@((?:[\p{L}\p{N}_.-]+\/)+[\p{L}\p{N}_.-]+)(?=\s|$)/gu;
  for (const match of text.matchAll(relativePath)) {
    if (!isSkippedWorkspacePath(match[1])) paths.add(match[1]);
  }
  return inlineComposerReferences(text, experts, [], [...paths]);
}
