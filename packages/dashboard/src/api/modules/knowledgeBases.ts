import {
  bridgeAgentHeaders,
  request,
  requestBlob,
  requestUpload,
} from "../request";
import type {
  KnowledgeAdvancedSettings,
  KnowledgeBase,
  KnowledgeBaseConfig,
  KnowledgeCapability,
  KnowledgeDocument,
  KnowledgeDocumentBatchRowMap,
  KnowledgeDocumentBatchView,
  KnowledgeDocumentChunks,
  KnowledgeDocumentNavigationItem,
  KnowledgeEmbeddingOptions,
  KnowledgeGraph,
  KnowledgeGraphEntityDetail,
  KnowledgeGraphOptions,
  KnowledgeHitTestRequest,
  KnowledgeHitTestResponse,
  KnowledgeOcrOptions,
  KnowledgeOnnxDownloadState,
  KnowledgeRequestOptions,
  KnowledgeRerankOptions,
  ListKnowledgeDocumentsOptions,
  OnnxDepsInstallState,
} from "./knowledgeBasesTypes";

export * from "./knowledgeBasesTypes";

function buildKnowledgeRequestInit(
  options?: KnowledgeRequestOptions,
): RequestInit | undefined {
  if (!options) return undefined;
  const headers = bridgeAgentHeaders(options.agentId);
  if (!options.signal && !headers) return undefined;
  return {
    ...(options.signal ? { signal: options.signal } : {}),
    ...(headers ? { headers } : {}),
  };
}

export const knowledgeBasesApi = {
  getCapability: (agentId?: string | null, includeProbes?: boolean) =>
    request<KnowledgeCapability>(
      includeProbes
        ? "/knowledge-bases/capability?include_probes=true"
        : "/knowledge-bases/capability",
      { headers: bridgeAgentHeaders(agentId) },
    ),

  setAdvancedSettings: (body: KnowledgeAdvancedSettings) =>
    request<KnowledgeAdvancedSettings>("/knowledge-bases/advanced-settings", {
      method: "PUT",
      body: JSON.stringify(body),
    }),

  setFeature: (body: {
    enabled: boolean;
    backend?: "onnx" | "remote";
    model?: string;
    provider_id?: string;
    ocr_enabled?: boolean;
    ocr_backend?: "onnx" | "remote";
    ocr_model?: string;
    ocr_provider_id?: string;
    rerank_enabled?: boolean;
    rerank_provider_id?: string;
    rerank_model?: string;
    graph_enabled?: boolean;
    graph_provider_id?: string;
    graph_model?: string;
  }) =>
    request<KnowledgeCapability>("/knowledge-bases/feature", {
      method: "PUT",
      body: JSON.stringify(body),
    }),

  list: (agentId?: string | null) =>
    request<KnowledgeBase[]>("/knowledge-bases", {
      headers: bridgeAgentHeaders(agentId),
    }),

  getEmbeddingOptions: (opts?: { allOnnx?: boolean }) =>
    request<KnowledgeEmbeddingOptions>(
      opts?.allOnnx
        ? "/knowledge-bases/embedding-options?all_onnx=true"
        : "/knowledge-bases/embedding-options",
    ),

  getOcrOptions: () =>
    request<KnowledgeOcrOptions>("/knowledge-bases/ocr-options"),

  getRerankOptions: () =>
    request<KnowledgeRerankOptions>("/knowledge-bases/rerank-options"),

  getGraphOptions: () =>
    request<KnowledgeGraphOptions>("/knowledge-bases/graph-options"),

  getGraph: (id: string, opts?: { q?: string; limit?: number }) => {
    const params = new URLSearchParams();
    if (opts?.q) params.set("q", opts.q);
    if (opts?.limit) params.set("limit", String(opts.limit));
    const query = params.toString();
    return request<KnowledgeGraph>(
      `/knowledge-bases/${encodeURIComponent(id)}/graph${
        query ? `?${query}` : ""
      }`,
    );
  },

  getGraphEntity: (id: string, name: string) =>
    request<KnowledgeGraphEntityDetail>(
      `/knowledge-bases/${encodeURIComponent(
        id,
      )}/graph/entity?name=${encodeURIComponent(name)}`,
    ),

  buildGraph: (id: string) =>
    request<{ enqueued: number }>(
      `/knowledge-bases/${encodeURIComponent(id)}/graph/build`,
      { method: "POST" },
    ),

  deleteGraph: (id: string) =>
    request<void>(`/knowledge-bases/${encodeURIComponent(id)}/graph`, {
      method: "DELETE",
    }),

  installOnnxDeps: () =>
    request<OnnxDepsInstallState>("/knowledge-bases/onnx-deps-install", {
      method: "POST",
    }),

  getOnnxDepsInstallStatus: () =>
    request<OnnxDepsInstallState>("/knowledge-bases/onnx-deps-install-status"),

  downloadOnnx: (model: string) =>
    request<KnowledgeOnnxDownloadState>("/knowledge-bases/onnx-download", {
      method: "POST",
      body: JSON.stringify({ model }),
    }),

  getOnnxDownloadStatus: () =>
    request<KnowledgeOnnxDownloadState>(
      "/knowledge-bases/onnx-download-status",
    ),

  testOnnx: (model: string) =>
    request<{
      ok: boolean;
      latency_ms?: number | null;
      dim?: number | null;
      error?: string | null;
    }>("/knowledge-bases/onnx-test", {
      method: "POST",
      body: JSON.stringify({ model }),
    }),

  activateOnnx: (model: string) =>
    request<{ enabled: boolean; model: string; ready: boolean }>(
      "/knowledge-bases/onnx-activate",
      {
        method: "POST",
        body: JSON.stringify({ model }),
      },
    ),

  get: (id: string, options?: KnowledgeRequestOptions) => {
    const init = buildKnowledgeRequestInit(options);
    const path = `/knowledge-bases/${encodeURIComponent(id)}`;
    return init
      ? request<KnowledgeBase>(path, init)
      : request<KnowledgeBase>(path);
  },

  create: (body: {
    name: string;
    description?: string;
    default_open?: boolean;
    shared?: boolean;
    visibility?: "all" | "groups" | "owner";
    group_ids?: string[];
    icon_name?: string;
    icon_url?: string;
    max_documents?: number;
    config?: KnowledgeBaseConfig;
  }) =>
    request<KnowledgeBase>("/knowledge-bases", {
      method: "POST",
      body: JSON.stringify(body),
    }),

  update: (
    id: string,
    body: {
      name?: string;
      description?: string;
      default_open?: boolean;
      shared?: boolean;
      visibility?: "all" | "groups" | "owner";
      group_ids?: string[];
      icon_name?: string;
      icon_url?: string;
      max_documents?: number;
      config?: KnowledgeBaseConfig;
    },
  ) =>
    request<KnowledgeBase>(`/knowledge-bases/${id}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),

  delete: (id: string) =>
    request<void>(`/knowledge-bases/${id}`, { method: "DELETE" }),

  uploadAvatar: (id: string, file: File) => {
    const body = new FormData();
    body.append("file", file);
    return requestUpload<{ icon_url: string }>(
      `/knowledge-bases/${encodeURIComponent(id)}/avatar`,
      body,
    );
  },

  deleteAvatar: (id: string) =>
    request<void>(`/knowledge-bases/${encodeURIComponent(id)}/avatar`, {
      method: "DELETE",
    }),

  /** ``prefix`` "" lists the base root; omit it for every node in the base. */
  listDocuments: (
    id: string,
    prefix?: string,
    options?: ListKnowledgeDocumentsOptions,
  ) => {
    const queryParts: string[] = [];
    if (prefix !== undefined) {
      queryParts.push(`prefix=${encodeURIComponent(prefix)}`);
      if (options?.limit !== undefined) {
        queryParts.push(`limit=${encodeURIComponent(String(options.limit))}`);
        if (options.afterId) {
          queryParts.push(`after_id=${encodeURIComponent(options.afterId)}`);
        }
      }
      if (options?.kind !== undefined) {
        queryParts.push(`kind=${encodeURIComponent(options.kind)}`);
      }
      if (options?.q?.trim()) {
        queryParts.push(`q=${encodeURIComponent(options.q.trim())}`);
      }
      if (options?.status) {
        queryParts.push(`status=${options.status}`);
      }
    }
    if (options?.includeExcerpt !== undefined) {
      queryParts.push(
        `include_excerpt=${options.includeExcerpt ? "true" : "false"}`,
      );
    }
    const query = queryParts.length ? `?${queryParts.join("&")}` : "";
    const path = `/knowledge-bases/${encodeURIComponent(id)}/documents${query}`;
    const init = buildKnowledgeRequestInit(options);
    return init
      ? request<KnowledgeDocument[]>(path, init)
      : request<KnowledgeDocument[]>(path);
  },

  /** Batch read up to 100 documents in metadata, status, or excerpt view. */
  batchDocuments: <V extends KnowledgeDocumentBatchView>(
    id: string,
    body: { ids: string[]; view: V },
    options?: KnowledgeRequestOptions,
  ) => {
    const headers = bridgeAgentHeaders(options?.agentId);
    return request<KnowledgeDocumentBatchRowMap[V][]>(
      `/knowledge-bases/${encodeURIComponent(id)}/documents/batch`,
      {
        method: "POST",
        body: JSON.stringify(body),
        ...(options?.signal ? { signal: options.signal } : {}),
        ...(headers ? { headers } : {}),
      },
    );
  },

  /** Lightweight whole-base file list for preview prev/next navigation only. */
  listDocumentNavigation: (id: string, options?: KnowledgeRequestOptions) => {
    const init = buildKnowledgeRequestInit(options);
    const path = `/knowledge-bases/${encodeURIComponent(
      id,
    )}/documents/navigation`;
    return init
      ? request<KnowledgeDocumentNavigationItem[]>(path, init)
      : request<KnowledgeDocumentNavigationItem[]>(path);
  },

  createFolder: (id: string, path: string) =>
    request<KnowledgeDocument>(`/knowledge-bases/${id}/folders`, {
      method: "POST",
      body: JSON.stringify({ path }),
    }),

  createTextDocument: (
    id: string,
    body: {
      name: string;
      format: "md" | "txt";
      content?: string;
      path?: string;
    },
  ) =>
    request<KnowledgeDocument>(`/knowledge-bases/${id}/documents/text`, {
      method: "POST",
      body: JSON.stringify(body),
    }),

  previewWebPage: (id: string, url: string) =>
    request<{ filename: string; excerpt: string; preview_hash: string }>(
      `/knowledge-bases/${id}/documents/web/preview`,
      { method: "POST", body: JSON.stringify({ url }) },
    ),

  addWebPage: (
    id: string,
    body: { url: string; path?: string; preview_hash?: string },
  ) =>
    request<KnowledgeDocument>(`/knowledge-bases/${id}/documents/web`, {
      method: "POST",
      body: JSON.stringify(body),
    }),

  refetchWebPage: (id: string, documentId: string) =>
    request<KnowledgeDocument & { changed: boolean }>(
      `/knowledge-bases/${id}/documents/${documentId}/refetch`,
      { method: "POST" },
    ),

  getTextDocument: (id: string, documentId: string) =>
    request<{
      id: string;
      filename: string;
      content_type: string;
      text: string;
    }>(`/knowledge-bases/${id}/documents/${documentId}/content`),

  updateTextDocument: (id: string, documentId: string, content: string) =>
    request<KnowledgeDocument>(
      `/knowledge-bases/${id}/documents/${documentId}/content`,
      {
        method: "PUT",
        body: JSON.stringify({ content }),
      },
    ),

  uploadDocument: (
    id: string,
    file: File,
    relativePath?: string,
    onProgress?: (percent: number) => void,
  ) => {
    const body = new FormData();
    body.append("upload", file);
    if (relativePath) body.append("path", relativePath);
    return requestUpload<KnowledgeDocument>(
      `/knowledge-bases/${id}/documents`,
      body,
      { method: "POST" },
      onProgress,
    );
  },

  deleteDocument: (id: string, documentId: string) =>
    request<void>(`/knowledge-bases/${id}/documents/${documentId}`, {
      method: "DELETE",
    }),

  reindexDocument: (id: string, documentId: string) =>
    request<KnowledgeDocument>(
      `/knowledge-bases/${id}/documents/${documentId}/reindex`,
      { method: "POST" },
    ),

  previewDocument: (id: string, documentId: string) =>
    request<{ id: string; filename: string; text: string }>(
      `/knowledge-bases/${id}/documents/${documentId}/preview`,
    ),

  listDocumentChunks: (id: string, documentId: string) =>
    request<KnowledgeDocumentChunks>(
      `/knowledge-bases/${id}/documents/${documentId}/chunks`,
    ),

  /** Authenticated original-file bytes (download or preview). */
  fetchDocumentFile: (
    id: string,
    documentId: string,
    disposition: "attachment" | "inline" = "attachment",
    onProgress?: (loaded: number, total: number) => void,
    signal?: AbortSignal,
  ) =>
    requestBlob(
      `/knowledge-bases/${id}/documents/${documentId}/file?disposition=${disposition}`,
      { signal },
      onProgress,
    ),

  reindex: (id: string) =>
    request<{ enqueued: number }>(`/knowledge-bases/${id}/reindex`, {
      method: "POST",
    }),

  hitTest: (id: string, body: KnowledgeHitTestRequest, signal?: AbortSignal) =>
    request<KnowledgeHitTestResponse>(`/knowledge-bases/${id}/hit-test`, {
      method: "POST",
      body: JSON.stringify(body),
      signal,
    }),

  renameDocument: (id: string, documentId: string, newName: string) =>
    request<KnowledgeDocument>(
      `/knowledge-bases/${id}/documents/${documentId}/rename`,
      {
        method: "POST",
        body: JSON.stringify({ new_name: newName }),
      },
    ),

  /** Move a file or folder into another folder of the same base ("" is the root). */
  moveDocument: (
    id: string,
    documentId: string,
    targetFolder: string,
    targetKbId?: string,
  ) =>
    request<KnowledgeDocument>(
      `/knowledge-bases/${id}/documents/${documentId}/move`,
      {
        method: "POST",
        body: JSON.stringify(
          targetKbId && targetKbId !== id
            ? { target_folder: targetFolder, target_kb_id: targetKbId }
            : { target_folder: targetFolder },
        ),
      },
    ),
};
