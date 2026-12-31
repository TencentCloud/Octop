import { request } from "@/api/request";
import {
  isProjectRuntimeId,
  isUngroupedRuntimeId,
} from "@/api/modules/workspaces";
import { withFromWorkspace } from "@/utils/fromWorkspace";

export const WORKSPACE_MENTION_LIMIT = 20;

// Same names as ``MENTION_SKIP_DIRS`` in ``src/octop/infra/backend/mention_index.py``.
// The index already omits them; this filter still applies to the truncated-index glob.
const SKIP_SEGMENTS = new Set([
  ".octop",
  ".octop-auth",
  "_builtin_skills",
  "node_modules",
  ".git",
  ".venv",
  "__pycache__",
  "inbound",
  "outbound",
]);

export type WorkspaceMentionEntry = {
  path: string;
  is_dir?: boolean;
};

export type WorkspaceMentionFile = {
  path: string;
  label: string;
};

export type WorkspaceMentionHint =
  | "searching"
  | "need_agent"
  | "failed"
  | "typeToSearch"
  | "typeMore"
  | "filesEmpty"
  | "filesTruncated";

const WORKSPACE_MENTION_MIN_CHARS = 2;

/** Workspace-relative POSIX path: no leading slash, no `..`. */
export function normalizeWorkspaceRelPath(path: string): string {
  return path.replace(/\\/g, "/").replace(/^\/+/, "").replace(/\/+$/, "");
}

export function workspaceFileShortName(path: string): string {
  const rel = normalizeWorkspaceRelPath(path);
  return rel.split("/").pop() || rel;
}

export function isSkippedWorkspacePath(path: string): boolean {
  const rel = normalizeWorkspaceRelPath(path);
  if (!rel || rel.split("/").includes("..")) return true;
  return rel
    .split("/")
    .some((seg) => seg.startsWith(".") || SKIP_SEGMENTS.has(seg));
}

/** True when the cached file index should be filtered. Empty `@` and one character stay hints by default. */
export function shouldSearchWorkspaceMentions(
  query: string,
  minChars = WORKSPACE_MENTION_MIN_CHARS,
): boolean {
  return query.trim().length >= minChars;
}

/** Path-shaped queries (`docs/a`, `api.md`) should surface files first. */
export function isPathLikeMentionQuery(query: string): boolean {
  const q = query.trim();
  return q.includes("/") || q.includes(".");
}

/** Replace the open ``@query`` with ``@workspace/rel/path`` (Claude Code style). */
export function replaceFileMentionQuery(
  text: string,
  atIndex: number,
  query: string,
  path: string,
): { text: string; cursor: number } {
  const rel = normalizeWorkspaceRelPath(path);
  const token = rel ? `@${rel}` : "";
  const before = text.slice(0, atIndex);
  const after = text.slice(atIndex + 1 + query.length);
  if (!token) {
    const next = `${before}${after}`.replace(/^\s+/, "");
    return { text: next, cursor: before.length };
  }
  const next = `${before}${token} ${after.replace(/^\s*/, "")}`;
  return { text: next, cursor: before.length + token.length + 1 };
}

export function workspaceMentionHintState(input: {
  query: string;
  loading: boolean;
  error: "need_agent" | "failed" | null;
  fileCount: number;
  truncated?: boolean;
  minChars?: number;
}): WorkspaceMentionHint | null {
  const minChars = input.minChars ?? WORKSPACE_MENTION_MIN_CHARS;
  if (input.loading) return "searching";
  if (input.error) return input.error;
  const q = input.query.trim();
  if (!q && minChars > 0) return "typeToSearch";
  if (!shouldSearchWorkspaceMentions(q, minChars)) return "typeMore";
  if (input.truncated) return "filesTruncated";
  if (input.fileCount === 0) return "filesEmpty";
  return null;
}

/** Glob used only when the cached index was truncated and the query is path-shaped. */
export function workspaceGlobPattern(query: string): string {
  const trimmed = query.trim().replace(/\\/g, "/");
  const escaped = trimmed.replace(/[*?[\]{}]/g, "\\$&");
  if (escaped.includes("/")) return `**/${escaped}*`;
  return `**/*${escaped}*`;
}

export function rankWorkspaceMentionFiles(
  entries: WorkspaceMentionEntry[],
  query: string,
): WorkspaceMentionFile[] {
  const q = query.trim().toLowerCase();
  const hits: WorkspaceMentionFile[] = [];
  const seen = new Set<string>();
  for (const entry of entries) {
    if (entry.is_dir) continue;
    const path = normalizeWorkspaceRelPath(String(entry.path || ""));
    if (!path || isSkippedWorkspacePath(path) || seen.has(path)) continue;
    const label = workspaceFileShortName(path);
    if (!label) continue;
    const pathLower = path.toLowerCase();
    const labelLower = label.toLowerCase();
    if (q && !pathLower.includes(q) && !labelLower.includes(q)) continue;
    seen.add(path);
    hits.push({ path, label });
  }
  hits.sort((a, b) => {
    const score = (item: WorkspaceMentionFile) => {
      const name = item.label.toLowerCase();
      const stem = name.includes(".")
        ? name.slice(0, name.lastIndexOf("."))
        : name;
      if (name === q || stem === q) return 0;
      if (name.startsWith(q) || stem.startsWith(q)) return 1;
      if (name.includes(q)) return 2;
      if (item.path.toLowerCase().includes(q)) return 3;
      return 4;
    };
    const diff = score(a) - score(b);
    if (diff !== 0) return diff;
    const depth = a.path.split("/").length - b.path.split("/").length;
    if (depth !== 0) return depth;
    return a.path.localeCompare(b.path);
  });
  return hits.slice(0, WORKSPACE_MENTION_LIMIT);
}

const MENTION_INDEX_TTL_MS = 30_000;

export type WorkspaceMentionIndex = {
  paths: WorkspaceMentionEntry[];
  truncated: boolean;
};

type MentionIndexCacheEntry = WorkspaceMentionIndex & {
  at: number;
};

const mentionIndexCache = new Map<string, MentionIndexCacheEntry>();

export function clearWorkspaceMentionIndexCache(): void {
  mentionIndexCache.clear();
}

export function cachedWorkspaceMentionIndex(
  agentId: string,
): WorkspaceMentionIndex | null {
  const hit = mentionIndexCache.get(agentId);
  if (!hit) return null;
  if (Date.now() - hit.at >= MENTION_INDEX_TTL_MS) {
    mentionIndexCache.delete(agentId);
    return null;
  }
  return { paths: hit.paths, truncated: hit.truncated };
}

/** One pruned listing per agent. Callers filter it locally. */
export async function loadWorkspaceMentionIndex(
  agentId: string,
  signal?: AbortSignal,
): Promise<WorkspaceMentionIndex> {
  if (isUngroupedRuntimeId(agentId)) {
    return { paths: [], truncated: false };
  }
  const cached = cachedWorkspaceMentionIndex(agentId);
  if (cached) return cached;
  const url = isProjectRuntimeId(agentId)
    ? `/workspaces/${encodeURIComponent(agentId)}/mention-index`
    : `/agents/${encodeURIComponent(agentId)}/workspace/mention-index`;
  const body = await request<{ paths?: string[]; truncated?: boolean }>(
    url,
    signal ? { signal } : {},
  );
  const index: WorkspaceMentionIndex = {
    paths: (body?.paths ?? [])
      .map((path) => ({ path: String(path || "") }))
      .filter((entry) => entry.path),
    truncated: Boolean(body?.truncated),
  };
  mentionIndexCache.set(agentId, { ...index, at: Date.now() });
  return index;
}

/** One bounded glob for a path-shaped query that the capped index may have missed. */
export async function searchWorkspaceMentionFiles(
  agentId: string,
  query: string,
  signal?: AbortSignal,
): Promise<WorkspaceMentionEntry[]> {
  if (
    isUngroupedRuntimeId(agentId) ||
    !shouldSearchWorkspaceMentions(query) ||
    !isPathLikeMentionQuery(query)
  ) {
    return [];
  }
  const pattern = workspaceGlobPattern(query);
  const entries = await request<WorkspaceMentionEntry[]>(
    withFromWorkspace(
      `/agents/${encodeURIComponent(
        agentId,
      )}/workspace/glob?pattern=${encodeURIComponent(pattern)}&path=/`,
    ),
    signal ? { signal } : {},
  );
  return entries ?? [];
}
