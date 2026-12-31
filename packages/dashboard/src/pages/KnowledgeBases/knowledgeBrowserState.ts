import { ApiResponseError } from "../../api/responseError";
import type {
  KnowledgeCapability,
  KnowledgeDocument,
  KnowledgeDocumentExcerptRow,
  KnowledgeDocumentStatusRow,
} from "../../api/modules/knowledgeBases";
import { parseApiError } from "../../utils/apiError";
import {
  joinKnowledgePath,
  knowledgeBasename,
  knowledgePathParent,
  normalizeKnowledgePath,
} from "./knowledgeFolder";

export const KB_PAGE_SIZE = 40;
export const KB_EXCERPT_BATCH_SIZE = 20;
export const KB_STATUS_POLL_BATCH_SIZE = 100;
export const KB_STATUS_POLL_DELAY_MS = 2500;
export const KB_STATUS_POLL_BACKOFF_MS = [5000, 10000, 20000] as const;

export type KnowledgeCapabilityStatus = "idle" | "loading" | "ready" | "error";
export type KnowledgeBrowsingMode = "unknown" | "v2" | "legacy" | "failed";

export interface FolderPageState {
  items: KnowledgeDocument[];
  hasMore: boolean;
  nextAfterId: string | null;
  loading: boolean;
  loadingMore: boolean;
  loaded: boolean;
  stale: boolean;
  /** True after a whole-base reindex until visible/scrolled rows are calibrated once. */
  reindexPendingCalibration?: boolean;
  error: string | null;
}

export interface TreeFolderPageState {
  folders: KnowledgeDocument[];
  hasMore: boolean;
  nextAfterId: string | null;
  loading: boolean;
  loadingMore: boolean;
  loaded: boolean;
}

export interface ExcerptCacheEntry {
  excerpt: string;
  updatedAt: number;
  epoch: number;
}

export function createEmptyFolderPageState(): FolderPageState {
  return {
    items: [],
    hasMore: false,
    nextAfterId: null,
    loading: false,
    loadingMore: false,
    loaded: false,
    stale: false,
    reindexPendingCalibration: false,
    error: null,
  };
}

/**
 * Resolve document browsing mode strictly from a settled capability response.
 * Only an explicit ``document_browsing_v2: true`` activates v2; only a
 * successful response without it activates legacy compatibility. Failures or
 * unsettled capability must never fall back to full-base listing.
 */
export function resolveBrowsingMode(
  capability: KnowledgeCapability | null,
  status: KnowledgeCapabilityStatus,
): KnowledgeBrowsingMode {
  if (status === "error") return "failed";
  if (status !== "ready" || !capability) return "unknown";
  return capability.document_browsing_v2 === true ? "v2" : "legacy";
}

/**
 * Scope key isolating capability and document caches per user, server instance,
 * and optional bridge agent hop.
 */
export function buildKnowledgeScopeKey(
  userId: number | null | undefined,
  apiBaseUrl: string,
  agentId?: string | null,
): string {
  const userPart = userId == null ? "anonymous" : String(userId);
  const instancePart = apiBaseUrl.trim() || "same-origin";
  const agentPart = (agentId ?? "").trim();
  return `${userPart}\u0000${instancePart}\u0000${agentPart}`;
}

export function isAbortError(error: unknown): boolean {
  if (!error) return false;
  if (error instanceof DOMException && error.name === "AbortError") return true;
  if (error instanceof Error && error.name === "AbortError") return true;
  return false;
}

const FORBIDDEN_ERROR_CODES = new Set([
  "FORBIDDEN",
  "PERMISSION_DENIED",
  "UNAUTHORIZED",
  "AUTH_FAILED",
  "TOKEN_EXPIRED",
  "MISSING_CREDENTIALS",
]);

export function isForbiddenApiError(error: unknown): boolean {
  if (
    error instanceof ApiResponseError &&
    (error.status === 401 || error.status === 403)
  ) {
    return true;
  }
  const parsed = parseApiError(error);
  return Boolean(parsed?.code && FORBIDDEN_ERROR_CODES.has(parsed.code));
}

export function isCursorInvalidApiError(error: unknown): boolean {
  if (error instanceof ApiResponseError && error.status === 409) {
    return true;
  }
  const parsed = parseApiError(error);
  return parsed?.code === "INVALID_CURSOR" || parsed?.code === "CURSOR_EXPIRED";
}

export function entryCanonicalPath(
  doc: Pick<KnowledgeDocument, "path" | "filename">,
): string {
  try {
    return normalizeKnowledgePath(doc.path || doc.filename);
  } catch {
    return doc.path || doc.filename || "";
  }
}

/**
 * Match backend ordering: directories first, then code-point ascending path.
 * Avoids browser localeCompare reordering across paginated server slices.
 */
export function compareKnowledgeEntries(
  a: Pick<KnowledgeDocument, "id" | "is_dir" | "path" | "filename">,
  b: Pick<KnowledgeDocument, "id" | "is_dir" | "path" | "filename">,
): number {
  const dirDelta = Number(Boolean(b.is_dir)) - Number(Boolean(a.is_dir));
  if (dirDelta !== 0) return dirDelta;
  const pathA = entryCanonicalPath(a);
  const pathB = entryCanonicalPath(b);
  if (pathA < pathB) return -1;
  if (pathA > pathB) return 1;
  if (a.id < b.id) return -1;
  if (a.id > b.id) return 1;
  return 0;
}

/**
 * Append a paginated server slice in stable server order while deduplicating
 * by document id.
 */
export function mergePageItems(
  existing: KnowledgeDocument[],
  incoming: KnowledgeDocument[],
): KnowledgeDocument[] {
  if (existing.length === 0) return [...incoming];
  if (incoming.length === 0) return existing;
  const indexById = new Map<string, number>();
  const next = [...existing];
  next.forEach((item, index) => indexById.set(item.id, index));
  for (const row of incoming) {
    const at = indexById.get(row.id);
    if (at !== undefined) {
      next[at] = row;
    } else {
      indexById.set(row.id, next.length);
      next.push(row);
    }
  }
  return next;
}

/**
 * Insert or update a single returned document (e.g. from upload/create/edit)
 * while maintaining server ordering.
 */
export function upsertDocumentInItems(
  items: KnowledgeDocument[],
  doc: KnowledgeDocument,
): KnowledgeDocument[] {
  const existingIndex = items.findIndex((item) => item.id === doc.id);
  if (existingIndex >= 0) {
    const prev = items[existingIndex];
    const sameOrderKey =
      Boolean(prev.is_dir) === Boolean(doc.is_dir) &&
      entryCanonicalPath(prev) === entryCanonicalPath(doc);
    const next = [...items];
    next[existingIndex] = doc;
    if (sameOrderKey) return next;
    return next.sort(compareKnowledgeEntries);
  }
  const next = [...items, doc];
  next.sort(compareKnowledgeEntries);
  return next;
}

export function removeDocumentFromItems(
  items: KnowledgeDocument[],
  docId: string,
): KnowledgeDocument[] {
  if (!items.some((item) => item.id === docId)) return items;
  return items.filter((item) => item.id !== docId);
}

/**
 * Apply a batch status response onto a folder's rows in place.
 * Tracks rows that transitioned from non-ready to ready so card excerpts can
 * be requested immediately when visible.
 */
export function applyStatusRowsToItems(
  items: KnowledgeDocument[],
  statusById: Map<string, KnowledgeDocumentStatusRow>,
): {
  items: KnowledgeDocument[];
  changed: boolean;
  newlyReadyIds: string[];
} {
  let changed = false;
  const newlyReadyIds: string[] = [];
  const next = items.map((item) => {
    const row = statusById.get(item.id);
    if (!row) return item;
    if (row.updated_at < item.updated_at && row.status === item.status) {
      return item;
    }
    const unchanged =
      item.status === row.status &&
      item.chunk_count === row.chunk_count &&
      item.error_message === row.error_message &&
      item.updated_at === row.updated_at;
    if (unchanged) return item;
    changed = true;
    if (item.status !== "ready" && row.status === "ready") {
      newlyReadyIds.push(item.id);
    }
    return {
      ...item,
      status: row.status,
      chunk_count: row.chunk_count,
      error_message: row.error_message,
      updated_at: row.updated_at,
    };
  });
  return { items: changed ? next : items, changed, newlyReadyIds };
}

/**
 * Reuse an already-loaded ``kind=all`` folder page for the sidebar tree or move
 * modal. Because the server orders directories first (``is_dir DESC``), seeing
 * either ``!hasMore`` or any file guarantees all direct subfolders are present.
 */
export function extractTreeFoldersFromAllPage(
  page: FolderPageState | undefined,
): {
  folders: KnowledgeDocument[];
  hasMore: boolean;
  nextAfterId: string | null;
} | null {
  if (!page || !page.loaded) return null;
  const folders = page.items.filter((item) => Boolean(item.is_dir));
  const sawFile = page.items.some((item) => !item.is_dir);
  if (!page.hasMore || sawFile) {
    return { folders, hasMore: false, nextAfterId: null };
  }
  const lastFolder = folders[folders.length - 1];
  return {
    folders,
    hasMore: Boolean(lastFolder),
    nextAfterId: lastFolder ? lastFolder.id : null,
  };
}

/**
 * Remove affected folder keys and any cached descendant keys from a folder map.
 */
export function invalidateFolderCache<T>(
  cache: Record<string, T>,
  exactFolders: Iterable<string>,
  subtreePrefixes: Iterable<string> = [],
): Record<string, T> {
  const exact = new Set<string>();
  for (const folder of exactFolders) {
    exact.add(normalizeKnowledgePath(folder));
  }
  const prefixes: string[] = [];
  for (const prefix of subtreePrefixes) {
    const normalized = normalizeKnowledgePath(prefix);
    if (normalized === "") {
      return {};
    }
    prefixes.push(normalized);
  }
  let changed = false;
  const next: Record<string, T> = {};
  for (const [key, value] of Object.entries(cache)) {
    const matchesExact = exact.has(key);
    const matchesSubtree = prefixes.some(
      (prefix) => key === prefix || key.startsWith(`${prefix}/`),
    );
    if (matchesExact || matchesSubtree) {
      changed = true;
      continue;
    }
    next[key] = value;
  }
  return changed ? next : cache;
}

export function computeMutationInvalidation(params: {
  oldPath: string;
  isDir: boolean;
  targetFolder?: string;
  newName?: string;
  sameBase?: boolean;
}): {
  sourceFolders: string[];
  sourceSubtrees: string[];
  targetFolders: string[];
  targetSubtrees: string[];
} {
  const oldNormalized = normalizeKnowledgePath(params.oldPath);
  const oldParent = knowledgePathParent(oldNormalized);
  const sourceFolders = [oldParent];
  const sourceSubtrees = params.isDir && oldNormalized ? [oldNormalized] : [];

  const targetFolders: string[] = [];
  const targetSubtrees: string[] = [];
  if (params.targetFolder !== undefined) {
    const targetParent = normalizeKnowledgePath(params.targetFolder);
    const leafName = params.newName
      ? knowledgeBasename(params.newName)
      : knowledgeBasename(oldNormalized);
    const newPath = leafName
      ? joinKnowledgePath(targetParent, leafName)
      : targetParent;
    if (params.sameBase !== false) {
      sourceFolders.push(targetParent);
      if (params.isDir && newPath) sourceSubtrees.push(newPath);
    } else {
      targetFolders.push(targetParent);
      if (params.isDir && newPath) targetSubtrees.push(newPath);
    }
  } else if (params.newName !== undefined) {
    const newPath = joinKnowledgePath(oldParent, params.newName);
    if (params.isDir && newPath) sourceSubtrees.push(newPath);
  }

  return { sourceFolders, sourceSubtrees, targetFolders, targetSubtrees };
}

/**
 * Pick up to ``maxBatch`` unique IDs using a rotating cursor so bases with more
 * than 100 pending/processing documents make steady progress across ticks.
 */
export function selectPollBatch(
  candidateIds: string[],
  cursor: number,
  maxBatch: number = KB_STATUS_POLL_BATCH_SIZE,
): { batch: string[]; nextCursor: number } {
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const id of candidateIds) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    unique.push(id);
  }
  if (unique.length === 0) return { batch: [], nextCursor: 0 };
  if (unique.length <= maxBatch) return { batch: unique, nextCursor: 0 };
  const start = ((cursor % unique.length) + unique.length) % unique.length;
  const batch: string[] = [];
  for (let i = 0; i < maxBatch; i += 1) {
    batch.push(unique[(start + i) % unique.length]);
  }
  return {
    batch,
    nextCursor: (start + maxBatch) % unique.length,
  };
}

export function pollBackoffDelayMs(consecutiveFailures: number): number {
  if (consecutiveFailures <= 0) return KB_STATUS_POLL_DELAY_MS;
  const idx = Math.min(
    consecutiveFailures - 1,
    KB_STATUS_POLL_BACKOFF_MS.length - 1,
  );
  return KB_STATUS_POLL_BACKOFF_MS[idx];
}

export function shouldAcceptExcerptResponse(params: {
  requestBaseGeneration: number;
  currentBaseGeneration: number;
  requestKbId: string;
  currentKbId: string | null;
  document: KnowledgeDocument | undefined;
  responseRow: KnowledgeDocumentExcerptRow;
  requestDocEpoch: number;
  currentDocEpoch: number;
}): boolean {
  if (params.requestBaseGeneration !== params.currentBaseGeneration) {
    return false;
  }
  if (!params.currentKbId || params.requestKbId !== params.currentKbId) {
    return false;
  }
  if (!params.document || params.document.is_dir) return false;
  if (params.document.status !== "ready") return false;
  if (params.requestDocEpoch !== params.currentDocEpoch) return false;
  if (params.responseRow.updated_at < params.document.updated_at) return false;
  return true;
}

export function computeCardGridColumns(
  containerWidth: number,
  isMobile: boolean,
): number {
  if (isMobile || containerWidth <= 0) return 1;
  if (containerWidth < 680) return 1;
  const gap = 16;
  const minCardWidth = 340;
  return Math.max(1, Math.floor((containerWidth + gap) / (minCardWidth + gap)));
}
