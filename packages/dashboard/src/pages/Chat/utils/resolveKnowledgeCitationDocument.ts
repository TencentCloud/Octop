import { getApiUrl } from "../../../api/config";
import {
  knowledgeBasesApi,
  type KnowledgeCapability,
  type KnowledgeDocument,
} from "../../../api/modules/knowledgeBases";
import {
  bridgeAgentHeaders,
  getAuthToken,
  request,
} from "../../../api/request";

const CAPABILITY_TTL_MS = 30_000;

type KnowledgeCapabilityWithBrowsingV2 = KnowledgeCapability & {
  document_browsing_v2?: unknown;
};

type KnowledgeBasesApiWithBatch = typeof knowledgeBasesApi & {
  batchDocuments?: (
    kbId: string,
    body: { ids: string[]; view: "metadata" },
    opts?: { signal?: AbortSignal; agentId?: string | null },
  ) => Promise<KnowledgeDocument[]>;
};

export interface ResolveCitationDocumentOptions {
  /** Optional bridge/expert scope forwarded when caller targets a bridged peer. */
  agentId?: string | null;
  /** Caller-known user identity (e.g. ``useCurrentUser()``) to isolate cache across switches. */
  userScope?: string | number | null;
  /** Optional explicit server-instance scope override (primarily for tests). */
  instanceScope?: string;
  /** AbortSignal to cancel in-flight citation metadata lookup on switch/unmount. */
  signal?: AbortSignal;
}

interface CachedCapabilityState {
  scopeKey: string;
  at: number;
  documentBrowsingV2: boolean;
}

interface InFlightCapabilityState {
  id: number;
  scopeKey: string;
  promise: Promise<boolean | null>;
}

let cachedCapability: CachedCapabilityState | null = null;
let inFlightCapability: InFlightCapabilityState | null = null;
let capabilityRequestSeq = 0;

function clearCachedCapabilityForScope(scopeKey: string): void {
  if (cachedCapability?.scopeKey === scopeKey) {
    cachedCapability = null;
  }
}

/** Clear cached capability state (used by tests and explicit resets). */
export function resetCitationDocumentResolverCache(): void {
  cachedCapability = null;
  inFlightCapability = null;
}

/** Type guard for the ``document_browsing_v2`` capability flag on baseline or PR2 types. */
export function hasDocumentBrowsingV2(capability: unknown): boolean {
  if (
    !capability ||
    typeof capability !== "object" ||
    Array.isArray(capability)
  ) {
    return false;
  }
  return (
    (capability as KnowledgeCapabilityWithBrowsingV2).document_browsing_v2 ===
    true
  );
}

function isCapabilityObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isMatchingCitationDocument(
  row: unknown,
  kbId: string,
  docId: string,
): row is KnowledgeDocument {
  if (!row || typeof row !== "object") return false;
  const doc = row as Partial<KnowledgeDocument>;
  if (doc.is_dir) return false;
  return doc.id === docId && doc.kb_id === kbId;
}

function resolveInstanceScope(explicitScope?: string): string {
  if (explicitScope !== undefined) return explicitScope;
  const origin =
    typeof window !== "undefined" && window.location?.origin
      ? window.location.origin
      : "";
  let capabilityUrl = "/api/knowledge-bases/capability";
  try {
    capabilityUrl = getApiUrl("/knowledge-bases/capability");
  } catch {
    // Fallback when Vite's compile-time BASE_URL is absent in a minimal test env.
  }
  return `${origin}|${capabilityUrl}`;
}

function resolveUserScope(explicitUserScope?: string | number | null): string {
  const userPart =
    explicitUserScope === undefined || explicitUserScope === null
      ? ""
      : String(explicitUserScope);
  let tokenPart = "";
  try {
    tokenPart = getAuthToken();
  } catch {
    // Fallback if browser storage is unavailable.
  }
  return `${userPart}|${tokenPart}`;
}

function buildCapabilityScopeKey(
  options?: ResolveCitationDocumentOptions,
): string {
  const instanceScope = resolveInstanceScope(options?.instanceScope);
  const userScope = resolveUserScope(options?.userScope);
  const agentScope = (options?.agentId ?? "").trim();
  return JSON.stringify([instanceScope, userScope, agentScope]);
}

async function loadDocumentBrowsingV2Capability(
  options?: ResolveCitationDocumentOptions,
): Promise<boolean | null> {
  const scopeKey = buildCapabilityScopeKey(options);
  const now = Date.now();

  if (cachedCapability) {
    if (cachedCapability.scopeKey !== scopeKey) {
      // Drop prior user/instance/bridge capability immediately on scope switch.
      cachedCapability = null;
    } else if (now - cachedCapability.at <= CAPABILITY_TTL_MS) {
      return cachedCapability.documentBrowsingV2;
    } else {
      cachedCapability = null;
    }
  }

  if (inFlightCapability && inFlightCapability.scopeKey === scopeKey) {
    return inFlightCapability.promise;
  }

  const normalizedAgentId = (options?.agentId ?? "").trim();
  const requestId = ++capabilityRequestSeq;
  const promise = (async (): Promise<boolean | null> => {
    const capability = normalizedAgentId
      ? await knowledgeBasesApi.getCapability(normalizedAgentId)
      : await knowledgeBasesApi.getCapability();
    if (!isCapabilityObject(capability)) {
      return null;
    }
    const supported = hasDocumentBrowsingV2(capability);
    if (inFlightCapability?.id === requestId) {
      cachedCapability = {
        scopeKey,
        at: Date.now(),
        documentBrowsingV2: supported,
      };
    }
    return supported;
  })();

  inFlightCapability = { id: requestId, scopeKey, promise };
  try {
    return await promise;
  } catch (error) {
    clearCachedCapabilityForScope(scopeKey);
    throw error;
  } finally {
    if (inFlightCapability?.id === requestId) {
      inFlightCapability = null;
    }
  }
}

/**
 * Single integration point for batch metadata fetch:
 * reuses PR2's ``knowledgeBasesApi.batchDocuments(kbId, { ids, view: "metadata" }, { signal, agentId })``
 * when present, otherwise performs the minimal ``POST /documents/batch`` call
 * via the shared ``request`` wrapper.
 */
async function fetchCitationDocumentMetadataBatch(
  kbId: string,
  docId: string,
  options?: ResolveCitationDocumentOptions,
): Promise<KnowledgeDocument[]> {
  const batchDocuments = (knowledgeBasesApi as KnowledgeBasesApiWithBatch)
    .batchDocuments;
  if (typeof batchDocuments === "function") {
    return batchDocuments(
      kbId,
      { ids: [docId], view: "metadata" },
      { signal: options?.signal, agentId: options?.agentId },
    );
  }
  const headers = bridgeAgentHeaders(options?.agentId);
  return request<KnowledgeDocument[]>(
    `/knowledge-bases/${encodeURIComponent(kbId)}/documents/batch`,
    {
      method: "POST",
      body: JSON.stringify({ ids: [docId], view: "metadata" }),
      ...(headers ? { headers } : {}),
      ...(options?.signal ? { signal: options.signal } : {}),
    },
  );
}

/**
 * Resolve metadata for a single chat knowledge citation.
 *
 * - On servers declaring ``document_browsing_v2: true``, fetches only this
 *   document's metadata via ``POST /knowledge-bases/{kb_id}/documents/batch``.
 * - Only falls back to legacy ``listDocuments`` when ``getCapability`` succeeds
 *   and confirms ``document_browsing_v2`` is absent/false.
 * - Never falls back to ``listDocuments`` on 403/5xx/timeout/missing/moved.
 * - Strictly validates ``id``, ``kb_id``, and non-directory status without a
 *   global kbId-only document list cache.
 */
export async function resolveCitationDocument(
  kbId: string,
  docId: string,
  options?: ResolveCitationDocumentOptions,
): Promise<KnowledgeDocument | null> {
  const cleanKbId = kbId.trim();
  const cleanDocId = docId.trim();
  if (!cleanKbId || !cleanDocId) return null;
  if (options?.signal?.aborted) return null;

  const supportsV2 = await loadDocumentBrowsingV2Capability(options);
  if (options?.signal?.aborted) return null;
  if (supportsV2 === null) return null;

  if (supportsV2) {
    const rows = await fetchCitationDocumentMetadataBatch(
      cleanKbId,
      cleanDocId,
      options,
    );
    if (options?.signal?.aborted || !Array.isArray(rows)) return null;
    return (
      rows.find((row) =>
        isMatchingCitationDocument(row, cleanKbId, cleanDocId),
      ) ?? null
    );
  }

  // Confirmed legacy server without document_browsing_v2: query listDocuments
  // without a shared kbId-only cache so user/instance switches cannot leak.
  const docs = await knowledgeBasesApi.listDocuments(cleanKbId);
  if (options?.signal?.aborted || !Array.isArray(docs)) return null;
  return (
    docs.find((row) =>
      isMatchingCitationDocument(row, cleanKbId, cleanDocId),
    ) ?? null
  );
}
