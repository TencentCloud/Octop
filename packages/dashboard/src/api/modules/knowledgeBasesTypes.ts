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
