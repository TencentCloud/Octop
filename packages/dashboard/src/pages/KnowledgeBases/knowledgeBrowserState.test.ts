import { describe, expect, it } from "vitest";

import { ApiResponseError } from "../../api/responseError";
import type {
  KnowledgeCapability,
  KnowledgeDocument,
} from "../../api/modules/knowledgeBases";
import {
  applyStatusRowsToItems,
  buildKnowledgeScopeKey,
  compareKnowledgeEntries,
  computeCardGridColumns,
  computeMutationInvalidation,
  createEmptyFolderPageState,
  extractTreeFoldersFromAllPage,
  invalidateFolderCache,
  isCursorInvalidApiError,
  isForbiddenApiError,
  KB_STATUS_POLL_DELAY_MS,
  mergePageItems,
  pollBackoffDelayMs,
  resolveBrowsingMode,
  selectPollBatch,
  shouldAcceptExcerptResponse,
  upsertDocumentInItems,
} from "./knowledgeBrowserState";

function makeDoc(
  overrides: Partial<KnowledgeDocument> & { id: string },
): KnowledgeDocument {
  const filename = overrides.filename ?? `${overrides.id}.md`;
  return {
    kb_id: "kb-1",
    filename,
    path: overrides.path ?? filename,
    is_dir: false,
    content_type: "text/markdown",
    byte_size: 120,
    content_hash: "abc",
    status: "ready",
    error_message: "",
    chunk_count: 2,
    created_at: 1000,
    updated_at: 1000,
    has_original: true,
    ...overrides,
  };
}

function makeCapability(
  overrides: Partial<KnowledgeCapability> = {},
): KnowledgeCapability {
  return {
    feature_enabled: true,
    backend: "onnx",
    selected_model: "bge-small",
    provider_id: "",
    prerequisites_ok: true,
    usable: true,
    checks: {
      model_selected: true,
      model_downloaded: true,
      deps_available: true,
      provider_ready: true,
    },
    ocr: {
      enabled: false,
      backend: "onnx",
      model: "rapidocr",
      provider_id: "",
      prerequisites_ok: true,
      usable: false,
      checks: { deps_available: true, provider_ready: true },
    },
    chunk_size: 1000,
    chunk_overlap: 0,
    retrieval_k: 5,
    context_char_budget: 4000,
    ...overrides,
  };
}

describe("knowledgeBrowserState", () => {
  it("gates v2 strictly on explicit capability=true and never falls back on error", () => {
    expect(resolveBrowsingMode(null, "idle")).toBe("unknown");
    expect(resolveBrowsingMode(null, "loading")).toBe("unknown");
    expect(resolveBrowsingMode(null, "error")).toBe("failed");
    expect(
      resolveBrowsingMode(
        makeCapability({ document_browsing_v2: true }),
        "ready",
      ),
    ).toBe("v2");
    expect(resolveBrowsingMode(makeCapability(), "ready")).toBe("legacy");
    expect(
      resolveBrowsingMode(
        makeCapability({ document_browsing_v2: false }),
        "ready",
      ),
    ).toBe("legacy");
  });

  it("isolates scope keys by user, instance URL, and bridge agent", () => {
    const a = buildKnowledgeScopeKey(1, "https://host-a/api");
    const b = buildKnowledgeScopeKey(2, "https://host-a/api");
    const c = buildKnowledgeScopeKey(1, "https://host-b/api");
    const d = buildKnowledgeScopeKey(1, "https://host-a/api", "agent-remote");
    expect(new Set([a, b, c, d]).size).toBe(4);
  });

  it("classifies 403/401 and 409 API errors accurately", () => {
    expect(isForbiddenApiError(new ApiResponseError(403, null, null))).toBe(
      true,
    );
    expect(isForbiddenApiError(new ApiResponseError(401, null, null))).toBe(
      true,
    );
    expect(isForbiddenApiError(new ApiResponseError(500, null, null))).toBe(
      false,
    );
    expect(isCursorInvalidApiError(new ApiResponseError(409, null, null))).toBe(
      true,
    );
    expect(isCursorInvalidApiError(new ApiResponseError(404, null, null))).toBe(
      false,
    );
  });

  it("sorts directories before files in code-point path order and merges pages cleanly", () => {
    const items = [
      makeDoc({ id: "f2", filename: "b.md", path: "b.md" }),
      makeDoc({ id: "d2", filename: "z", path: "z", is_dir: true }),
      makeDoc({ id: "f1", filename: "A.md", path: "A.md" }),
      makeDoc({ id: "d1", filename: "a", path: "a", is_dir: true }),
    ];
    items.sort(compareKnowledgeEntries);
    expect(items.map((d) => d.id)).toEqual(["d1", "d2", "f1", "f2"]);

    const merged = mergePageItems(
      [makeDoc({ id: "d1", is_dir: true }), makeDoc({ id: "f1" })],
      [
        makeDoc({ id: "f1", chunk_count: 9 }),
        makeDoc({ id: "f2", filename: "b.md" }),
      ],
    );
    expect(merged.map((d) => [d.id, d.chunk_count])).toEqual([
      ["d1", 2],
      ["f1", 9],
      ["f2", 2],
    ]);

    const upserted = upsertDocumentInItems(
      [makeDoc({ id: "f2", path: "c.md" })],
      makeDoc({ id: "f1", path: "a.md" }),
    );
    expect(upserted.map((d) => d.id)).toEqual(["f1", "f2"]);
  });

  it("reuses loaded kind=all pages for tree folders without over-fetching", () => {
    const partialFoldersOnly = {
      ...createEmptyFolderPageState(),
      loaded: true,
      hasMore: true,
      nextAfterId: "d40",
      items: [
        makeDoc({ id: "d1", path: "a", is_dir: true }),
        makeDoc({ id: "d40", path: "b", is_dir: true }),
      ],
    };
    expect(extractTreeFoldersFromAllPage(partialFoldersOnly)).toEqual({
      folders: partialFoldersOnly.items,
      hasMore: true,
      nextAfterId: "d40",
    });

    const mixedWithFile = {
      ...createEmptyFolderPageState(),
      loaded: true,
      hasMore: true,
      nextAfterId: "f39",
      items: [
        makeDoc({ id: "d1", path: "a", is_dir: true }),
        makeDoc({ id: "f39", path: "doc.md", is_dir: false }),
      ],
    };
    expect(extractTreeFoldersFromAllPage(mixedWithFile)).toEqual({
      folders: [mixedWithFile.items[0]],
      hasMore: false,
      nextAfterId: null,
    });
  });

  it("invalidates affected parent folders and descendant subtrees on rename/move", () => {
    const cache = {
      "": 1,
      docs: 2,
      "docs/sub": 3,
      "docs/sub/deep": 4,
      "docs-other": 5,
      archive: 6,
    };
    const inv = computeMutationInvalidation({
      oldPath: "docs/sub",
      isDir: true,
      targetFolder: "archive",
      sameBase: true,
    });
    const next = invalidateFolderCache(
      cache,
      inv.sourceFolders,
      inv.sourceSubtrees,
    );
    expect(Object.keys(next).sort()).toEqual(["", "docs-other"]);
  });

  it("rotates status polling batches of 100 and applies 5/10/20s backoff", () => {
    const ids = Array.from({ length: 130 }, (_, i) => `doc-${i}`);
    const first = selectPollBatch(ids, 0, 100);
    expect(first.batch).toHaveLength(100);
    expect(first.batch[0]).toBe("doc-0");
    expect(first.nextCursor).toBe(100);

    const second = selectPollBatch(ids, first.nextCursor, 100);
    expect(second.batch).toHaveLength(100);
    expect(second.batch[0]).toBe("doc-100");
    expect(second.batch[29]).toBe("doc-129");
    expect(second.batch[30]).toBe("doc-0");

    expect(pollBackoffDelayMs(0)).toBe(KB_STATUS_POLL_DELAY_MS);
    expect(pollBackoffDelayMs(1)).toBe(5000);
    expect(pollBackoffDelayMs(2)).toBe(10000);
    expect(pollBackoffDelayMs(3)).toBe(20000);
    expect(pollBackoffDelayMs(9)).toBe(20000);
  });

  it("rejects stale or same-second invalidated excerpt responses", () => {
    const doc = makeDoc({ id: "d1", updated_at: 2000, status: "ready" });
    const row = { id: "d1", updated_at: 2000, chunk_excerpt: "fresh" };

    expect(
      shouldAcceptExcerptResponse({
        requestBaseGeneration: 3,
        currentBaseGeneration: 3,
        requestKbId: "kb-1",
        currentKbId: "kb-1",
        document: doc,
        responseRow: row,
        requestDocEpoch: 1,
        currentDocEpoch: 1,
      }),
    ).toBe(true);

    // Same-second invalidation bumped doc epoch -> reject stale excerpt!
    expect(
      shouldAcceptExcerptResponse({
        requestBaseGeneration: 3,
        currentBaseGeneration: 3,
        requestKbId: "kb-1",
        currentKbId: "kb-1",
        document: doc,
        responseRow: row,
        requestDocEpoch: 1,
        currentDocEpoch: 2,
      }),
    ).toBe(false);

    // Older updated_at -> reject!
    expect(
      shouldAcceptExcerptResponse({
        requestBaseGeneration: 3,
        currentBaseGeneration: 3,
        requestKbId: "kb-1",
        currentKbId: "kb-1",
        document: doc,
        responseRow: { ...row, updated_at: 1999 },
        requestDocEpoch: 1,
        currentDocEpoch: 1,
      }),
    ).toBe(false);
  });

  it("updates status rows in place and reports newly ready IDs", () => {
    const items = [
      makeDoc({ id: "d1", status: "processing", updated_at: 10 }),
      makeDoc({ id: "d2", status: "ready", updated_at: 10 }),
    ];
    const result = applyStatusRowsToItems(
      items,
      new Map([
        [
          "d1",
          {
            id: "d1",
            status: "ready",
            chunk_count: 12,
            error_message: "",
            updated_at: 20,
          },
        ],
      ]),
    );
    expect(result.changed).toBe(true);
    expect(result.newlyReadyIds).toEqual(["d1"]);
    expect(result.items[0].chunk_count).toBe(12);
    expect(result.items[1]).toBe(items[1]);
  });

  it("computes responsive card grid column counts", () => {
    expect(computeCardGridColumns(390, true)).toBe(1);
    expect(computeCardGridColumns(500, false)).toBe(1);
    expect(computeCardGridColumns(720, false)).toBe(2);
    expect(computeCardGridColumns(1100, false)).toBe(3);
  });
});
