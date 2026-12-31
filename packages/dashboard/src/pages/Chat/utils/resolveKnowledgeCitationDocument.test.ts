import { beforeEach, describe, expect, it, vi } from "vitest";
import type { KnowledgeDocument } from "../../../api/modules/knowledgeBases";
import { ApiResponseError } from "../../../api/responseError";

const {
  requestMock,
  getCapabilityMock,
  listDocumentsMock,
  getAuthTokenMock,
  getApiUrlMock,
} = vi.hoisted(() => ({
  requestMock: vi.fn(),
  getCapabilityMock: vi.fn(),
  listDocumentsMock: vi.fn(),
  getAuthTokenMock: vi.fn(() => "token-user-1"),
  getApiUrlMock: vi.fn(
    (path: string) => `https://instance-a.example/api${path}`,
  ),
}));

vi.mock("../../../api/config", () => ({
  getApiUrl: (...args: [string]) => getApiUrlMock(...args),
}));

vi.mock("../../../api/request", () => ({
  request: (...args: unknown[]) => requestMock(...args),
  getAuthToken: () => getAuthTokenMock(),
  bridgeAgentHeaders: (agentId?: string | null) => {
    const id = (agentId ?? "").trim();
    return id ? { "X-Octop-Agent-Id": id } : undefined;
  },
}));

vi.mock("../../../api/modules/knowledgeBases", () => ({
  knowledgeBasesApi: {
    getCapability: (...args: unknown[]) => getCapabilityMock(...args),
    listDocuments: (...args: unknown[]) => listDocumentsMock(...args),
  },
}));

import { knowledgeBasesApi } from "../../../api/modules/knowledgeBases";
import {
  hasDocumentBrowsingV2,
  resetCitationDocumentResolverCache,
  resolveCitationDocument,
} from "./resolveKnowledgeCitationDocument";

function makeDoc(
  overrides: Partial<KnowledgeDocument> = {},
): KnowledgeDocument {
  return {
    id: "doc-1",
    kb_id: "kb-1",
    path: "guides/doc-1.md",
    filename: "doc-1.md",
    is_dir: false,
    content_type: "text/markdown",
    byte_size: 512,
    content_hash: "hash-1",
    status: "ready",
    error_message: "",
    chunk_count: 3,
    created_at: 1_700_000_000,
    updated_at: 1_700_000_100,
    has_original: true,
    ...overrides,
  };
}

function buildSynthetic262Dataset(kbId: string): {
  folders: KnowledgeDocument[];
  files: KnowledgeDocument[];
  target: KnowledgeDocument;
} {
  const folders: KnowledgeDocument[] = [];
  for (let top = 0; top < 10; top += 1) {
    const topName = `dept-${String(top).padStart(2, "0")}`;
    folders.push(
      makeDoc({
        id: `dir-top-${top}`,
        kb_id: kbId,
        path: topName,
        filename: topName,
        is_dir: true,
        content_type: "",
        has_original: false,
      }),
    );
    for (let sub = 0; sub < 2; sub += 1) {
      const subIndex = top * 2 + sub;
      const subPath = `${topName}/sub-${String(subIndex).padStart(2, "0")}`;
      folders.push(
        makeDoc({
          id: `dir-sub-${subIndex}`,
          kb_id: kbId,
          path: subPath,
          filename: `sub-${String(subIndex).padStart(2, "0")}`,
          is_dir: true,
          content_type: "",
          has_original: false,
        }),
      );
    }
  }

  const files: KnowledgeDocument[] = [];
  for (let idx = 0; idx < 262; idx += 1) {
    const id = `doc-${String(idx).padStart(3, "0")}`;
    const filename = idx === 247 ? "deep-target.pdf" : `file-${idx}.md`;
    const path =
      idx < 10
        ? filename
        : `dept-${String(Math.floor((idx - 10) / 26) % 10).padStart(
            2,
            "0",
          )}/sub-${String((idx - 10) % 20).padStart(2, "0")}/${filename}`;
    files.push(
      makeDoc({
        id,
        kb_id: kbId,
        path,
        filename,
        is_dir: false,
        content_type: idx === 247 ? "application/pdf" : "text/markdown",
        has_original: true,
      }),
    );
  }
  const target = files[247]!;
  return { folders, files, target };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("resolveKnowledgeCitationDocument", () => {
  beforeEach(() => {
    resetCitationDocumentResolverCache();
    requestMock.mockReset();
    getCapabilityMock.mockReset();
    listDocumentsMock.mockReset();
    getAuthTokenMock.mockReset();
    getAuthTokenMock.mockReturnValue("token-user-1");
    getApiUrlMock.mockReset();
    getApiUrlMock.mockImplementation(
      (path: string) => `https://instance-a.example/api${path}`,
    );
    delete (knowledgeBasesApi as unknown as { batchDocuments?: unknown })
      .batchDocuments;
  });

  it("guards document_browsing_v2 strictly to boolean true", () => {
    expect(hasDocumentBrowsingV2({ document_browsing_v2: true })).toBe(true);
    expect(hasDocumentBrowsingV2({ document_browsing_v2: false })).toBe(false);
    expect(hasDocumentBrowsingV2({ usable: true })).toBe(false);
    expect(hasDocumentBrowsingV2({ document_browsing_v2: "true" })).toBe(false);
    expect(hasDocumentBrowsingV2({ document_browsing_v2: 1 })).toBe(false);
    expect(hasDocumentBrowsingV2(null)).toBe(false);
    expect(hasDocumentBrowsingV2(undefined)).toBe(false);
    expect(hasDocumentBrowsingV2([])).toBe(false);
  });

  it("requests only single-doc batch metadata on v2 servers and never lists full KB", async () => {
    const target = makeDoc({
      id: "doc-9",
      kb_id: "kb/alpha",
      path: "a/doc-9.md",
    });
    getCapabilityMock.mockResolvedValue({
      usable: true,
      document_browsing_v2: true,
    });
    requestMock.mockResolvedValue([target]);

    const resolved = await resolveCitationDocument("kb/alpha", "doc-9", {
      userScope: "1:alice",
    });

    expect(resolved).toEqual(target);
    expect(getCapabilityMock).toHaveBeenCalledTimes(1);
    expect(getCapabilityMock).toHaveBeenCalledWith();
    expect(requestMock).toHaveBeenCalledTimes(1);
    expect(requestMock).toHaveBeenCalledWith(
      "/knowledge-bases/kb%2Falpha/documents/batch",
      {
        method: "POST",
        body: JSON.stringify({ ids: ["doc-9"], view: "metadata" }),
      },
    );
    expect(listDocumentsMock).not.toHaveBeenCalled();

    // Second citation in same user/instance context reuses capability and only posts batch metadata.
    const second = makeDoc({ id: "doc-10", kb_id: "kb/alpha" });
    requestMock.mockResolvedValueOnce([second]);
    const resolvedSecond = await resolveCitationDocument("kb/alpha", "doc-10", {
      userScope: "1:alice",
    });
    expect(resolvedSecond).toEqual(second);
    expect(getCapabilityMock).toHaveBeenCalledTimes(1);
    expect(requestMock).toHaveBeenCalledTimes(2);
    expect(listDocumentsMock).not.toHaveBeenCalled();
  });

  it("reuses PR2 knowledgeBasesApi.batchDocuments with object body, signal, and bridge agentId when present", async () => {
    const batchDocumentsMock = vi
      .fn()
      .mockResolvedValue([makeDoc({ id: "doc-2", kb_id: "kb-1" })]);
    (
      knowledgeBasesApi as unknown as {
        batchDocuments?: typeof batchDocumentsMock;
      }
    ).batchDocuments = batchDocumentsMock;

    getCapabilityMock.mockResolvedValue({
      usable: true,
      document_browsing_v2: true,
    });

    const controller = new AbortController();
    const doc = await resolveCitationDocument("kb-1", "doc-2", {
      signal: controller.signal,
      agentId: "bridge:conn-9:peer-agent",
    });
    expect(doc?.id).toBe("doc-2");
    expect(getCapabilityMock).toHaveBeenCalledWith("bridge:conn-9:peer-agent");
    expect(batchDocumentsMock).toHaveBeenCalledTimes(1);
    expect(batchDocumentsMock).toHaveBeenCalledWith(
      "kb-1",
      { ids: ["doc-2"], view: "metadata" },
      { signal: controller.signal, agentId: "bridge:conn-9:peer-agent" },
    );
    expect(requestMock).not.toHaveBeenCalled();
    expect(listDocumentsMock).not.toHaveBeenCalled();

    // Verify AbortSignal cancellation is respected when PR2 batchDocuments resolves late.
    const lateBatch = deferred<KnowledgeDocument[]>();
    batchDocumentsMock.mockReturnValueOnce(lateBatch.promise);
    const cancelController = new AbortController();
    const pending = resolveCitationDocument("kb-1", "doc-3", {
      signal: cancelController.signal,
      agentId: "bridge:conn-9:peer-agent",
    });
    await Promise.resolve();
    cancelController.abort();
    lateBatch.resolve([makeDoc({ id: "doc-3", kb_id: "kb-1" })]);
    expect(await pending).toBeNull();
  });

  it("falls back to legacy listDocuments only when capability confirms v2 is absent, without kbId cache", async () => {
    getCapabilityMock.mockResolvedValue({ usable: true });
    listDocumentsMock
      .mockResolvedValueOnce([
        makeDoc({
          id: "doc-1",
          kb_id: "kb-1",
          path: "v1/a.md",
          has_original: true,
        }),
      ])
      .mockResolvedValueOnce([
        makeDoc({
          id: "doc-1",
          kb_id: "kb-1",
          path: "v2/a.md",
          has_original: false,
        }),
      ]);

    const first = await resolveCitationDocument("kb-1", "doc-1");
    const second = await resolveCitationDocument("kb-1", "doc-1");

    expect(first?.path).toBe("v1/a.md");
    expect(second?.path).toBe("v2/a.md");
    expect(second?.has_original).toBe(false);
    expect(listDocumentsMock).toHaveBeenCalledTimes(2);
    expect(requestMock).not.toHaveBeenCalled();
  });

  it("rejects cross-KB same-id rows, directories, wrong IDs, and empty responses without falling back", async () => {
    getCapabilityMock.mockResolvedValue({
      usable: true,
      document_browsing_v2: true,
    });

    // Cross-KB leakage (same doc id, different kb_id)
    requestMock.mockResolvedValueOnce([
      makeDoc({ id: "shared-id", kb_id: "kb-other" }),
    ]);
    expect(await resolveCitationDocument("kb-1", "shared-id")).toBeNull();

    // Directory row with matching id and kb_id
    requestMock.mockResolvedValueOnce([
      makeDoc({ id: "dir-1", kb_id: "kb-1", is_dir: true }),
    ]);
    expect(await resolveCitationDocument("kb-1", "dir-1")).toBeNull();

    // Empty array (missing or moved out of KB)
    requestMock.mockResolvedValueOnce([]);
    expect(await resolveCitationDocument("kb-1", "moved-doc")).toBeNull();

    // Unrelated ID
    requestMock.mockResolvedValueOnce([
      makeDoc({ id: "other-doc", kb_id: "kb-1" }),
    ]);
    expect(await resolveCitationDocument("kb-1", "wanted-doc")).toBeNull();

    expect(listDocumentsMock).not.toHaveBeenCalled();
  });

  it("never falls back to listDocuments on 403, 5xx, or timeout for capability or batch", async () => {
    // 403 on capability
    getCapabilityMock.mockRejectedValueOnce(
      new ApiResponseError(
        403,
        { code: "FORBIDDEN", message: "Forbidden" },
        null,
      ),
    );
    await expect(resolveCitationDocument("kb-1", "doc-1")).rejects.toThrow(
      "Forbidden",
    );
    expect(listDocumentsMock).not.toHaveBeenCalled();

    // 503 on capability (also proves 403 was not cached)
    getCapabilityMock.mockRejectedValueOnce(
      new ApiResponseError(503, { message: "Service Unavailable" }, null),
    );
    await expect(resolveCitationDocument("kb-1", "doc-1")).rejects.toThrow(
      "Service Unavailable",
    );
    expect(listDocumentsMock).not.toHaveBeenCalled();

    // Timeout on capability
    getCapabilityMock.mockRejectedValueOnce(new Error("Request timed out"));
    await expect(resolveCitationDocument("kb-1", "doc-1")).rejects.toThrow(
      "Request timed out",
    );
    expect(listDocumentsMock).not.toHaveBeenCalled();

    // Capability succeeds with v2=true, then batch fails with 403 / 500 / timeout
    getCapabilityMock.mockResolvedValue({
      usable: true,
      document_browsing_v2: true,
    });
    requestMock.mockRejectedValueOnce(
      new ApiResponseError(
        403,
        { code: "FORBIDDEN", message: "No access" },
        null,
      ),
    );
    await expect(resolveCitationDocument("kb-1", "doc-1")).rejects.toThrow(
      "No access",
    );

    requestMock.mockRejectedValueOnce(
      new ApiResponseError(500, { message: "Internal error" }, null),
    );
    await expect(resolveCitationDocument("kb-1", "doc-1")).rejects.toThrow(
      "Internal error",
    );

    requestMock.mockRejectedValueOnce(new Error("Timeout"));
    await expect(resolveCitationDocument("kb-1", "doc-1")).rejects.toThrow(
      "Timeout",
    );

    expect(listDocumentsMock).not.toHaveBeenCalled();
  });

  it("re-evaluates capability when user, auth token, server instance, or bridge agent changes", async () => {
    // User 1 on Instance A (v2)
    getCapabilityMock.mockResolvedValueOnce({
      usable: true,
      document_browsing_v2: true,
    });
    requestMock.mockResolvedValueOnce([
      makeDoc({ id: "doc-1", kb_id: "kb-1" }),
    ]);
    expect(
      (await resolveCitationDocument("kb-1", "doc-1", { userScope: "1:alice" }))
        ?.id,
    ).toBe("doc-1");

    // Switch user (User 2 gets 403 on capability -> must NOT reuse User 1's v2 cache or fall back)
    getAuthTokenMock.mockReturnValue("token-user-2");
    getCapabilityMock.mockRejectedValueOnce(
      new ApiResponseError(403, { code: "FORBIDDEN", message: "Denied" }, null),
    );
    await expect(
      resolveCitationDocument("kb-1", "doc-1", { userScope: "2:bob" }),
    ).rejects.toThrow("Denied");
    expect(getCapabilityMock).toHaveBeenCalledTimes(2);
    expect(listDocumentsMock).not.toHaveBeenCalled();

    // Switch server instance to legacy Instance B
    getApiUrlMock.mockImplementation(
      (path: string) => `https://instance-b.example/api${path}`,
    );
    getCapabilityMock.mockResolvedValueOnce({
      usable: true,
      document_browsing_v2: false,
    });
    listDocumentsMock.mockResolvedValueOnce([
      makeDoc({ id: "doc-1", kb_id: "kb-1", path: "legacy/doc-1.md" }),
    ]);
    const legacyDoc = await resolveCitationDocument("kb-1", "doc-1", {
      userScope: "2:bob",
    });
    expect(legacyDoc?.path).toBe("legacy/doc-1.md");
    expect(getCapabilityMock).toHaveBeenCalledTimes(3);
    expect(listDocumentsMock).toHaveBeenCalledTimes(1);

    // Bridge agent scope forwards X-Octop-Agent-Id to capability and batch and isolates cache
    getCapabilityMock.mockResolvedValueOnce({
      usable: true,
      document_browsing_v2: true,
    });
    requestMock.mockResolvedValueOnce([
      makeDoc({ id: "doc-1", kb_id: "kb-1", path: "peer/doc-1.md" }),
    ]);
    const bridgedDoc = await resolveCitationDocument("kb-1", "doc-1", {
      userScope: "2:bob",
      agentId: "bridge:conn-1:peer-agent",
    });
    expect(bridgedDoc?.path).toBe("peer/doc-1.md");
    expect(getCapabilityMock).toHaveBeenLastCalledWith(
      "bridge:conn-1:peer-agent",
    );
    expect(requestMock).toHaveBeenLastCalledWith(
      "/knowledge-bases/kb-1/documents/batch",
      {
        method: "POST",
        body: JSON.stringify({ ids: ["doc-1"], view: "metadata" }),
        headers: { "X-Octop-Agent-Id": "bridge:conn-1:peer-agent" },
      },
    );
  });

  it("ignores stale capability resolution after instance switch and honors AbortSignal", async () => {
    const slowCapA = deferred<{
      usable: boolean;
      document_browsing_v2: boolean;
    }>();
    const fastCapB = deferred<{
      usable: boolean;
      document_browsing_v2: boolean;
    }>();

    getCapabilityMock
      .mockReturnValueOnce(slowCapA.promise)
      .mockReturnValueOnce(fastCapB.promise);

    const controllerA = new AbortController();
    const pendingA = resolveCitationDocument("kb-1", "doc-a", {
      instanceScope: "https://instance-a",
      signal: controllerA.signal,
    });

    // Switch to Instance B (v2=true) before Instance A resolves.
    controllerA.abort();
    const pendingB = resolveCitationDocument("kb-1", "doc-b", {
      instanceScope: "https://instance-b",
    });

    requestMock.mockResolvedValueOnce([
      makeDoc({ id: "doc-b", kb_id: "kb-1" }),
    ]);
    fastCapB.resolve({ usable: true, document_browsing_v2: true });
    expect((await pendingB)?.id).toBe("doc-b");

    // Slow capability from Instance A finally resolves as legacy (v2=false).
    slowCapA.resolve({ usable: true, document_browsing_v2: false });
    expect(await pendingA).toBeNull();

    // Instance B's cached v2=true must remain intact and NOT be overwritten by Instance A.
    requestMock.mockResolvedValueOnce([
      makeDoc({ id: "doc-c", kb_id: "kb-1" }),
    ]);
    expect(
      (
        await resolveCitationDocument("kb-1", "doc-c", {
          instanceScope: "https://instance-b",
        })
      )?.id,
    ).toBe("doc-c");
    expect(getCapabilityMock).toHaveBeenCalledTimes(2);
    expect(listDocumentsMock).not.toHaveBeenCalled();
  });

  it("resolves a deep non-first-page target in a 262-doc mock KB with 0 full-list, 0 navigation, and 0 excerpt requests", async () => {
    const { folders, files, target } = buildSynthetic262Dataset("kb-262");
    expect(folders).toHaveLength(30);
    expect(files).toHaveLength(262);
    expect(target.id).toBe("doc-247");
    expect(target.path).toContain("/sub-");

    const allRows = [...folders, ...files];
    const requestedUrls: string[] = [];
    const batchViews: string[] = [];

    getCapabilityMock.mockResolvedValue({
      usable: true,
      document_browsing_v2: true,
    });
    requestMock.mockImplementation((url: string, init?: RequestInit) => {
      requestedUrls.push(url);
      if (url === "/knowledge-bases/kb-262/documents/batch") {
        const parsed = JSON.parse(String(init?.body ?? "{}")) as {
          ids: string[];
          view: string;
        };
        batchViews.push(parsed.view);
        const wanted = new Set(parsed.ids);
        return Promise.resolve(
          allRows
            .filter((row) => row.kb_id === "kb-262" && wanted.has(row.id))
            .map((row) => ({ ...row, chunk_excerpt: "" })),
        );
      }
      throw new Error(`Unexpected request: ${url}`);
    });

    const resolved = await resolveCitationDocument("kb-262", target.id);

    expect(resolved).toMatchObject({
      id: "doc-247",
      kb_id: "kb-262",
      path: target.path,
      filename: "deep-target.pdf",
      has_original: true,
      chunk_excerpt: "",
    });
    expect(listDocumentsMock).toHaveBeenCalledTimes(0);
    expect(requestedUrls).toEqual(["/knowledge-bases/kb-262/documents/batch"]);
    expect(
      requestedUrls.filter((u) => u.includes("/documents/navigation")),
    ).toHaveLength(0);
    expect(batchViews).toEqual(["metadata"]);
  });
});
