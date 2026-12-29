import {
  bridgeAgentHeaders,
  request,
  requestBlob,
  requestUpload,
} from "../request";

export interface KnowledgeDocumentChunks {
  id: string;
  filename: string;
  chunks: { ordinal: number; text: string }[];
  groups?: {
    ordinal: number;
    text: string;
    members: number[];
    reason: "document" | "section" | "item" | "topic" | "limit" | null;
    section: string | null;
  }[];
}

export interface KnowledgeLimits {
  max_bases_per_owner: number;
  max_docs_per_kb: number;
  max_document_bytes: number;
}

export interface KnowledgeAdvancedSettings {
  chunk_size: number;
  chunk_overlap: number;
  retrieval_k: number;
  context_char_budget: number;
}

export interface KnowledgeCapabilityHealth {
  status: "ready" | "disabled" | "unavailable";
  code:
    | ""
    | "feature_disabled"
    | "model_unselected"
    | "local_deps_missing"
    | "local_model_not_downloaded"
    | "remote_provider_missing"
    | "remote_provider_disabled"
    | "remote_model_disabled"
    | "remote_model_missing"
    | "prerequisites_failed";
  detail: string;
  provider_name: string;
  in_container: boolean;
  full_image_hint: string;
}

export interface KnowledgeCapability extends KnowledgeAdvancedSettings {
  feature_enabled: boolean;
  intent?: { enabled: boolean };
  health?: KnowledgeCapabilityHealth;
  backend: "onnx" | "remote";
  selected_model: string;
  provider_id: string;
  prerequisites_ok: boolean;
  usable: boolean;
  checks: {
    model_selected: boolean;
    model_downloaded: boolean;
    deps_available: boolean;
    provider_ready: boolean;
  };
  stale_reason?: "provider_not_found";
  ocr: {
    enabled: boolean;
    backend: "onnx" | "remote";
    model: string;
    provider_id: string;
    prerequisites_ok: boolean;
    usable: boolean;
    checks: {
      deps_available: boolean;
      provider_ready: boolean;
    };
    stale_reason?: "provider_not_found";
  };
  /** Second-stage ranking of retrieved chunks; absent on servers without it. */
  rerank?: {
    enabled: boolean;
    provider_id: string;
    model: string;
    ready: boolean;
    usable: boolean;
    stale_reason?: "provider_not_found";
  };
  /** Absent on servers older than the knowledge-graph feature. */
  graph?: {
    enabled: boolean;
    provider_id: string;
    model: string;
    ready: boolean;
    usable: boolean;
    stale_reason?: "provider_not_found";
  };
  /** True when the server supports directory pagination, batch views, and preview navigation. */
  document_browsing_v2?: boolean;
  limits?: KnowledgeLimits;
}

export type KnowledgePdfParseMode = "auto_per_page" | "text_only" | "force_ocr";
export type KnowledgeRetrievalMode = "vector" | "keyword" | "hybrid";
export type KnowledgeBaseConfigPreset =
  | "general"
  | "strict_qa"
  | "scanned_docs"
  | "custom";

export type KnowledgeHitSource = "vector" | "keyword" | "hybrid" | "graph";
export type KnowledgeHitStatus =
  | "kept"
  | "filtered_score"
  | "filtered_rerank"
  | "over_budget"
  | "deduplicated";

export interface KnowledgeDiagnosticHit {
  kb_id: string;
  kb_name: string;
  doc_id: string;
  filename: string;
  chunk_id: string;
  ordinal: number;
  text: string;
  source: KnowledgeHitSource;
  vector_score: number | null;
  keyword_score: number | null;
  rerank_score: number | null;
  status: KnowledgeHitStatus;
}

export interface KnowledgeHitTestTimings {
  embed_ms: number;
  search_ms: number;
  graph_ms: number;
  rerank_ms: number;
  total_ms: number;
}

export interface KnowledgeHitTestRequest {
  query: string;
  include_filtered?: boolean;
  config_override?: KnowledgeBaseQueryConfig | null;
}

export interface KnowledgeHitTestEffectiveConfig {
  retrieval_mode: KnowledgeRetrievalMode;
  retrieval_k: number;
  context_char_budget: number;
  score_threshold: number;
  rerank_enabled: boolean;
  rerank_score_threshold: number;
  rerank_candidate_k: number | null;
  graph_enabled: boolean;
  graph_max_facts: number;
}

export interface KnowledgeHitTestResponse {
  kb_id: string;
  query: string;
  effective_config: KnowledgeHitTestEffectiveConfig;
  timings_ms: KnowledgeHitTestTimings;
  hits: KnowledgeDiagnosticHit[];
  facts: string[];
  formatted_context_chars: number;
}

export interface KnowledgeBaseIndexConfig {
  pdf_parse_mode?: KnowledgePdfParseMode;
  chunk_size?: number | null;
  chunk_overlap?: number | null;
}

export interface KnowledgeBaseQueryConfig {
  retrieval_mode?: KnowledgeRetrievalMode;
  retrieval_k?: number | null;
  context_char_budget?: number | null;
  score_threshold?: number | null;
  rerank_enabled?: boolean | null;
  rerank_score_threshold?: number | null;
  rerank_candidate_k?: number | null;
  graph_enabled?: boolean | null;
  graph_max_facts?: number | null;
}

export interface KnowledgeBaseConfig {
  preset?: KnowledgeBaseConfigPreset;
  index?: KnowledgeBaseIndexConfig;
  query?: KnowledgeBaseQueryConfig;
}

export interface KnowledgeBaseEffectiveConfig {
  preset: KnowledgeBaseConfigPreset;
  index: {
    pdf_parse_mode: KnowledgePdfParseMode;
    chunk_size: number;
    chunk_overlap: number;
  };
  query: {
    retrieval_mode: KnowledgeRetrievalMode;
    retrieval_k: number;
    context_char_budget: number;
    score_threshold: number;
    rerank_enabled: boolean | null;
    rerank_score_threshold: number;
    rerank_candidate_k: number | null;
    graph_enabled: boolean | null;
    graph_max_facts: number;
  };
}

export interface KnowledgeBase {
  id: string;
  knowledge_base_id?: string;
  pk?: number;
  owner_user_id: number;
  owner_username?: string | null;
  owner_display_name?: string | null;
  name: string;
  description: string;
  default_open: boolean;
  shared: boolean;
  visibility?: "all" | "groups" | "owner";
  group_ids?: string[];
  icon_name: string;
  icon_url?: string;
  embedding_model: string;
  embedding_dim: number;
  doc_count: number;
  max_documents: number;
  config?: KnowledgeBaseConfig;
  effective_config?: KnowledgeBaseEffectiveConfig;
  created_at: number;
  updated_at: number;
}

export interface KnowledgeDocument {
  id: string;
  document_id?: string;
  kb_id: string;
  path?: string;
  filename: string;
  is_dir?: boolean;
  content_type: string;
  byte_size: number;
  content_hash: string;
  status: "pending" | "processing" | "ready" | "failed";
  error_message: string;
  chunk_count: number;
  /** First indexed slice, shortened for catalog cards. */
  chunk_excerpt?: string;
  created_at: number;
  updated_at: number;
  /** True when the uploaded original still exists on disk. */
  has_original?: boolean;
  source_url?: string;
}

export type KnowledgeDocumentsKind = "all" | "folders";

export interface ListKnowledgeDocumentsOptions {
  limit?: number;
  afterId?: string;
  kind?: KnowledgeDocumentsKind;
  q?: string;
  status?: KnowledgeDocument["status"];
  includeExcerpt?: boolean;
  signal?: AbortSignal;
  agentId?: string | null;
}

export type KnowledgeDocumentBatchView = "metadata" | "status" | "excerpt";

export interface KnowledgeDocumentStatusRow {
  id: string;
  status: KnowledgeDocument["status"];
  chunk_count: number;
  error_message: string;
  updated_at: number;
}

export interface KnowledgeDocumentExcerptRow {
  id: string;
  updated_at: number;
  chunk_excerpt: string;
}

export interface KnowledgeDocumentBatchRowMap {
  metadata: KnowledgeDocument;
  status: KnowledgeDocumentStatusRow;
  excerpt: KnowledgeDocumentExcerptRow;
}

export interface KnowledgeDocumentNavigationItem {
  id: string;
  path: string;
  filename: string;
  content_type: string;
  source_url?: string;
}

export interface KnowledgeRequestOptions {
  signal?: AbortSignal;
  agentId?: string | null;
}

export interface KnowledgeOnnxModel {
  id: string;
  name: string;
  downloaded: boolean;
  recommended?: boolean;
  size_gb?: number | null;
}

export interface KnowledgeEmbeddingOptions {
  onnx: KnowledgeOnnxModel[];
  remote: {
    provider_id: string;
    provider_name: string;
    provider_display_name?: string | null;
    models: { id: string; name: string }[];
  }[];
}

export interface KnowledgeOcrOptions {
  local: { id: "rapidocr"; name: string };
  remote: {
    provider_id: string;
    provider_name: string;
    provider_display_name?: string | null;
    models: { id: string; name: string }[];
  }[];
}

export interface KnowledgeRerankOptions {
  providers: {
    provider_id: string;
    provider_name: string;
    provider_display_name?: string | null;
    models: { id: string; name: string }[];
  }[];
}

export interface KnowledgeGraphOptions {
  remote: {
    provider_id: string;
    provider_name: string;
    provider_display_name?: string | null;
    models: { id: string; name: string }[];
  }[];
}

export interface KnowledgeGraphStats {
  built: boolean;
  entities: number;
  relations: number;
  documents_total: number;
  documents_ready: number;
  documents_partial: number;
  documents_pending: number;
  documents_failed: number;
  /** Absent on servers that do not keep extracted passages. */
  passages_total?: number;
  /** Passages whose extraction is stored; building again skips them. */
  passages_extracted?: number;
  /** Passages the last finished attempt on their document could not extract. */
  passages_failed?: number;
}

export interface KnowledgeGraphNode {
  id: string;
  name: string;
  type: string;
  mentions: number;
  degree: number;
}

export interface KnowledgeGraphEdge {
  source: string;
  target: string;
  labels: string[];
  weight: number;
}

export interface KnowledgeGraph {
  stats: KnowledgeGraphStats;
  nodes: KnowledgeGraphNode[];
  edges: KnowledgeGraphEdge[];
}

export interface KnowledgeGraphEntityDetail {
  entity: {
    id: string;
    name: string;
    type: string;
    description: string;
    mentions: number;
  };
  relations: {
    source: { id: string; name: string };
    target: { id: string; name: string };
    label: string;
    description: string;
    weight: number;
  }[];
  passages: {
    doc_id: string;
    filename: string;
    path: string;
    ordinal: number;
    text: string;
  }[];
}

export interface OnnxDepsInstallState {
  status: "idle" | "preparing" | "installing" | "verifying" | "done" | "failed";
  progress: number;
  stage: string;
  detail: string;
  error: string | null;
  task_id: string;
  updated_at: number;
}

export interface KnowledgeOnnxDownloadState {
  status: "idle" | "downloading" | "loading" | "done" | "failed";
  progress: number;
  error?: string | null;
  model_name: string;
  task_id?: string;
}

export const DEFAULT_KNOWLEDGE_LIMITS: KnowledgeLimits = {
  max_bases_per_owner: 20,
  max_docs_per_kb: 100,
  max_document_bytes: 100 * 1024 * 1024,
};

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
