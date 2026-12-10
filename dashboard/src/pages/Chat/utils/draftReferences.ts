import type { ChatHistoryReference } from "./chatHistoryReference";
import { normalizeWorkspaceRelPath } from "./fileMention";

const draftHistory = new Map<string, ChatHistoryReference[]>();
const workspacePaths = new Map<string, Set<string>>();

export function draftReferenceKey(
  userId?: number,
  agentId?: string | null,
  threadId?: string | null,
) {
  return JSON.stringify([userId ?? null, agentId ?? null, threadId ?? null]);
}

export function getDraftHistoryReferences(
  key: string,
): readonly ChatHistoryReference[] {
  return draftHistory.get(key) ?? [];
}

export function setDraftHistoryReferences(
  key: string,
  references: ChatHistoryReference[],
) {
  if (references.length) draftHistory.set(key, references);
  else draftHistory.delete(key);
}

export function rememberWorkspaceReference(key: string, path: string) {
  const paths = workspacePaths.get(key) ?? new Set<string>();
  paths.add(normalizeWorkspaceRelPath(path));
  workspacePaths.set(key, paths);
}

export function getRememberedWorkspaceReferences(key: string): string[] {
  return [...(workspacePaths.get(key) ?? [])];
}
