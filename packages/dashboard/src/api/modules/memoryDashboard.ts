/**
 * memoryDashboard — talks to the per-agent octop-memory dashboard
 * surface mounted at ``/api/agents/{aid}/memory/*`` (octop router).
 *
 * Each function maps one-to-one to a backend endpoint. Type defs
 * mirror the wire shape the octop-memory bridge handlers emit
 * (see ``harness_memory.application.dashboard_data``); we deliberately
 * keep the shapes loose / partial and rely on the BE to never break
 * field names, so this client doesn't need to round-trip every CI run.
 */

import { request } from "../request";

export interface StrongMemoryFile {
  content: string;
  exists: boolean;
}

export interface ManualMemoryReview {
  status: string;
  conflicts: number;
  duplicates: number;
  checked: number;
  remaining: number;
  candidate_ids: string[];
}

// ---------------------------------------------------------------------------
// Wire types
// ---------------------------------------------------------------------------

export type AtomKind =
  | "Fact"
  | "Decision"
  | "Task"
  | "Preference"
  | "ConflictCandidate";

export type Importance = "low" | "medium" | "high";
export type Confidence = "low" | "medium" | "high";

export interface AtomItem {
  raw_event_ids?: string[];
  id: string;
  entity_id: string;
  candidate_id: string;
  assertion: string;
  verbatim_quote: string;
  search_terms?: string[];
  occurred_at?: string | null;
  importance: Importance;
  confidence: Confidence;
  /**
   * Backend AtomCard has no status field. Deprecation is represented by deprecated_at:
   * null = active; timestamp = deprecated by a newer atom or manual action.
   * Use isAtomDeprecated() instead of comparing against the removed status field.
   */
  deprecated_at?: string | null;
  superseded_by?: string | null;
  created_at: string;
  /** Filled by the dashboard handler from the linked Candidate. */
  kind: AtomKind | null;
}

/** Whether an atom is deprecated. Active atoms have deprecated_at = null. */
export function isAtomDeprecated(
  atom: Pick<AtomItem, "deprecated_at">,
): boolean {
  return atom.deprecated_at != null;
}

export interface ListAtomsResponse {
  items: AtomItem[];
  total: number;
  has_more: boolean;
}

export interface RawEventItem {
  id: string;
  host: string;
  session_id: string | null;
  thread_id: string | null;
  user: string | null;
  timestamp: string;
  event_type: string;
  content: string;
  payload?: Record<string, unknown>;
}

export interface ListRawEventsResponse {
  items: RawEventItem[];
  total: number;
  has_more: boolean;
}

export interface ListRawEventsBody {
  session_id?: string;
  thread_id?: string;
  event_type?: string;
  query?: string;
  offset?: number;
  limit?: number;
}

export type ExtractTriggerMode = "idle" | "interval";
export type MemoryOverrideMode = "inherit" | "custom";

export interface GlobalMemoryDefaults {
  aux_model: string | null;
  aux_model_usable?: boolean;
  extract_keep_rules: string;
  extract_skip_rules: string;
  supported_call_options?: string[];
  affected_agent_count?: number;
}

export interface EffectiveMemoryExtractConfig {
  aux_model: string | null;
  aux_model_configured?: string | null;
  aux_model_usable?: boolean;
  extract_keep_rules: string;
  extract_skip_rules: string;
}

export interface ExtractConfig {
  /** Missing on older Octop API processes; absence keeps the historical enabled default. */
  memory_enabled?: boolean;
  extract_on_session_end: boolean;
  extract_trigger_mode: ExtractTriggerMode;
  extract_idle_seconds: number;
  extract_interval_seconds: number;
  /** Whether extraction model inherits global defaults or uses an expert override. */
  aux_model_mode?: MemoryOverrideMode;
  /**
   * "provider/model" ref used for extraction / promotion. null/absent = AUTO
   * (follow the chat model); send "" to reset back to AUTO.
   */
  aux_model?: string | null;
  /** Whether memory keep/skip rules inherit global defaults or use an expert override. */
  extract_rules_mode?: MemoryOverrideMode;
  extract_keep_rules?: string;
  extract_skip_rules?: string;
  /** Read-only global default summary for display in the expert settings UI. */
  global_defaults?: GlobalMemoryDefaults;
  /** Read-only effective values resolved from expert override + global defaults. */
  effective?: EffectiveMemoryExtractConfig;
  /**
   * Read timeout (seconds) for light memory calls (extraction). null/absent =
   * harness default (120s); send 0 to reset back to the default.
   */
  extract_light_timeout_s?: number | null;
  /**
   * Read timeout (seconds) for heavy memory calls (promotion / page regen).
   * null/absent = harness default (300s); send 0 to reset.
   */
  extract_heavy_timeout_s?: number | null;
  /**
   * Output budget for candidate/episode extraction. null/absent = 2048;
   * send 0 to reset. Positive values are clamped to 128..65536.
   */
  extract_max_tokens?: number | null;
  /**
   * Vendor-specific request extras for OpenAI-compatible endpoints (thinking
   * controls). null/absent = unset; send {} to reset.
   */
  extract_extra_body?: Record<string, unknown> | null;
  /** Read-only capability list from the installed memory runtime. */
  supported_call_options?: string[];
  extract_thinking?: "auto" | "off" | "on";
  extract_max_retries?: number;
  extract_retry_backoff_s?: number;
}

export interface EntityItem {
  id: string;
  entity_type: string;
  canonical_name: string;
  aliases: string[];
  atom_count: number;
  created_at: string;
  page_dirty?: boolean;
}

/** L3 entity page — the long-form, LLM-regenerated summary for a topic. */
export interface EntityPage {
  id: string;
  entity_id: string;
  summary_markdown: string;
  headline: string;
  topics: string[];
  dirty: boolean;
  summary_version: number;
  created_at: string;
  updated_at: string;
}

export type EntityDetail = EntityItem & { page: EntityPage | null };

export interface ListEntitiesResponse {
  items: EntityItem[];
  total: number;
  has_more: boolean;
}

export interface EpisodeItem {
  id: string;
  occurred_at: string;
  summary: string;
  verbatim_quote: string;
  emotion: string;
  intensity: number;
  people: string[];
  topics: string[];
  created_at: string;
}

export interface ListEpisodesResponse {
  items: EpisodeItem[];
  total: number;
  has_more: boolean;
}

/** Structured run stats attached to an ``extract_run`` journal entry. */
export interface ExtractRunStats {
  events_considered?: number;
  events_extracted?: number;
  candidates?: number;
  promoted?: number;
  merged?: number;
  conflicts?: number;
  needs_review?: number;
  dropped?: number;
  llm_calls?: number;
  failure_reason?: string | null;
}

export interface JournalItem {
  id: string;
  timestamp: string;
  action: string;
  actor: string;
  target_entity_id?: string | null;
  target_atom_id?: string | null;
  target_candidate_id?: string | null;
  note?: string | null;
  before?: Record<string, unknown> | null;
  /** Short target memory/topic text enriched by the backend for specific action display. */
  target_summary?: string | null;
  /** Present on ``extract_run`` rows: structured stats for this extraction pass. */
  after?: ExtractRunStats | Record<string, unknown> | null;
}

export interface ListJournalResponse {
  items: JournalItem[];
  total: number;
  has_more: boolean;
}

export type CandidateStatus =
  | "pending"
  | "needs_review"
  | "conflict"
  | "promoted"
  | "rejected";

export interface CandidateItem {
  payload?: { evidence_quotes?: Record<string, string> };
  id: string;
  raw_event_ids: string[];
  candidate_type: AtomKind;
  status: CandidateStatus;
  title: string;
  assertion: string;
  verbatim_quote: string;
  quote_event_id: string;
  subject_name: string;
  subject_entity_type: string;
  target_entity_id: string | null;
  confidence: Confidence;
  importance: Importance;
  recommended_action: string;
  promotion_reason: string;
  extractor_version: string;
  created_at: string;
  decided_at?: string | null;
  decided_by?: string | null;
  session_id?: string | null;
}

export type AtlasAtomIndex = Pick<
  AtomItem,
  "id" | "importance" | "confidence" | "entity_id" | "candidate_id" | "kind"
>;
export type AtlasDraftIndex = Pick<
  CandidateItem,
  | "id"
  | "importance"
  | "confidence"
  | "target_entity_id"
  | "candidate_type"
  | "status"
  | "subject_name"
  | "subject_entity_type"
>;
type AtlasIndexPage<T> = { items: T[]; total: number; has_more: boolean };
type AtlasIndexQuery = { offset: number; limit: number; query?: string };

export interface ListCandidatesResponse {
  items: CandidateItem[];
  total: number;
  has_more: boolean;
}

export interface PromoteCandidateResponse {
  promoted: number;
  merged: number;
  conflicts: number;
  needs_review: number;
  dropped: number;
  llm_calls: number;
}

export interface RejectCandidateResponse {
  candidate_id: string;
  status: "rejected";
}

export interface CreateAtomResponse {
  atom: AtomItem;
  entity: EntityItem;
  created_entity: boolean;
  status: "created";
}

export interface ReplaceAtomResponse {
  old_atom_id: string;
  atom: AtomItem;
  status: "replaced" | "unchanged";
}

export interface LastExtractRun {
  timestamp?: string;
  session_id?: string | null;
  quiet?: boolean;
  note?: string;
  events_extracted?: number;
  candidates?: number;
  failure_reason?: string | null;
}

export interface CodexReviewRun {
  timestamp: string;
  status: "captured" | "finished_without_proposal" | "proposed";
  model?: string | null;
  proposals: number;
}

export interface StatsCounts {
  raw_events: number;
  atoms: number;
  entities: number;
  dirty_pages: number;
  episodes: number;
  candidates_pending: number;
  atoms_delta_7d: number;
  entities_delta_7d: number;
  episodes_delta_7d: number;
  last_extract_run?: LastExtractRun | null;
  last_codex_review?: CodexReviewRun | null;
}

export interface StatsAtomKindsResponse {
  series: Array<{ kind: string; count: number }>;
}

export interface StatsGrowthBucket {
  date: string; // YYYY-MM-DD
  atoms: number;
  entities: number;
  episodes: number;
  /** Daily count of user_message raw events (one user utterance per turn). */
  turns: number;
}

export interface StatsGrowthResponse {
  series: StatsGrowthBucket[];
}

export interface RecentJournalResponse {
  items: JournalItem[];
}

export interface TerminalAtomResponse {
  items: AtomItem[];
}

export interface TerminalEpisodeResponse {
  items: EpisodeItem[];
}

export interface TerminalEntityResponse {
  items: EntityItem[];
}

// ---------------------------------------------------------------------------
// Request bodies
// ---------------------------------------------------------------------------

export interface ListAtomsBody {
  entity_id?: string;
  candidate_type?: AtomKind;
  importance_min?: Importance;
  include_deprecated?: boolean;
  query?: string;
  order_by?: "created_at" | "occurred_at" | "importance";
  order?: "asc" | "desc";
  offset?: number;
  limit?: number;
}

export interface ListEntitiesBody {
  entity_type?: string;
  query?: string;
  order_by?: "created_at" | "atom_count";
  order?: "asc" | "desc";
  offset?: number;
  limit?: number;
}

export interface ListEpisodesBody {
  emotion?: string;
  intensity_min?: number;
  date_from?: string;
  date_to?: string;
  topic?: string;
  query?: string;
  offset?: number;
  limit?: number;
}

export interface ListJournalBody {
  action?: string;
  target_type?: "atom" | "entity" | "candidate";
  actor?: string;
  time_from?: string;
  time_to?: string;
  target_entity_id?: string;
  target_atom_id?: string;
  target_candidate_id?: string;
  offset?: number;
  limit?: number;
}

export interface ListCandidatesBody {
  status?: CandidateStatus;
  candidate_type?: AtomKind;
  session_id?: string;
  target_entity_id?: string;
  time_from?: string;
  time_to?: string;
  query?: string;
  offset?: number;
  limit?: number;
}

// ---------------------------------------------------------------------------
// Client
// ---------------------------------------------------------------------------

const base = (aid: string) => `/agents/${aid}/memory`;

const post = <T>(path: string, body?: unknown) =>
  request<T>(path, {
    method: "POST",
    body: JSON.stringify(body ?? {}),
  });

export interface SqliteCountCheck {
  table: string;
  rows: number | null;
  status: "ok" | "missing" | "timed_out";
  elapsed_ms: number;
}

export interface MemoryStorageInspection {
  backend: string;
  scope: "agent" | "shared_database";
  maintenance_supported: boolean;
  blocked_reason:
    | "postgres"
    | "shared_sqlite"
    | "shared_namespace"
    | "incompatible"
    | null;
  checked_at: number;
  elapsed_ms?: number | null;
  file_check_ms?: number | null;
  checkpoints_available?: boolean | null;
  memory_counts?: SqliteCountCheck[];
  checkpoint_counts?: SqliteCountCheck[];
  namespace?: string | null;
  namespace_tables?: { table: string; rows: number; row_bytes: number }[];
  cleanup_preview?: {
    candidates: number;
    journal: number;
    total: number;
    limit_per_table: number;
    candidate_days: number;
    journal_days: number;
  } | null;
  file_size: number | null;
  wal_size: number | null;
  reclaimable_bytes: number | null;
  auto_vacuum_enabled: boolean | null;
  checkpoint_retention_enabled?: boolean | null;
  checkpoint_keep_last?: number | null;
  checkpoint_keep_days?: number | null;
  checkpoint_backup_before_prune?: "first" | "always" | "off" | null;
  checkpoint_backup_keep_days?: number | null;
  checkpoint_vacuum_recommended?: boolean | null;
  tables: {
    table: string;
    exists: boolean;
    live_tuples: number | null;
    dead_tuples: number | null;
  }[];
}

export interface PostgresStorageReport {
  backend: "postgres";
  operation: "namespace_cleanup";
  namespace: string;
  candidates_deleted: number;
  journal_deleted: number;
  total_deleted: number;
  limit_per_table: number;
  backup_path: string | null;
  backup_bytes: number;
  physical_space_reclaimed: false;
}

export interface MemoryStorageJob {
  job_id: string;
  backend?: string | null;
  operation?: string | null;
  restored_backup_id?: string | null;
  scope: "agent";
  phase: string;
  started_at: number;
  updated_at: number;
  backup_path?: string | null;
  scanned?: number | null;
  total?: number | null;
  error?: string | null;
  report?:
    | PostgresStorageReport
    | {
        backend: "sqlite";
        operation: "restore";
        restored_backup_id: string;
        backup_path: string;
        backup_bytes: number;
        elapsed_ms: number;
      }
    | {
        backend?: "sqlite";
        before: { file_bytes: number; wal_bytes: number };
        after: { file_bytes: number; wal_bytes: number };
        backup_path: string;
        backup_bytes: number;
        stats: { scanned: number; rewritten: number };
        inspection_before?: MemoryStorageInspection;
        inspection_after?: MemoryStorageInspection;
      }
    | null;
}

export interface MemoryStorageStatus {
  busy: boolean;
  job: MemoryStorageJob | null;
}

export interface SqliteBackup {
  backup_id: string;
  created_at: number;
  size_bytes: number;
  kind: "before_restore" | "before_maintenance";
}

export const memoryDashboardApi = {
  checkStorage: (aid: string) =>
    request<MemoryStorageInspection>(`/agents/${aid}/memory/storage/check`),
  storageBackups: (aid: string) =>
    request<SqliteBackup[]>(`/agents/${aid}/memory/storage/backups`),
  deleteStorageBackup: (aid: string, backupId: string) =>
    request<void>(`/agents/${aid}/memory/storage/backups`, {
      method: "DELETE",
      body: JSON.stringify({ confirmed: true, backup_id: backupId }),
    }),
  restoreStorage: (aid: string, backupId: string) =>
    request<MemoryStorageStatus>(`/agents/${aid}/memory/storage/restore`, {
      method: "POST",
      body: JSON.stringify({ confirmed: true, backup_id: backupId }),
    }),
  storageMaintenanceStatus: (aid: string) =>
    request<MemoryStorageStatus>(`/agents/${aid}/memory/storage/maintenance`),
  startStorageMaintenance: (aid: string) =>
    request<MemoryStorageStatus>(`/agents/${aid}/memory/storage/maintenance`, {
      method: "POST",
      body: JSON.stringify({ confirmed: true }),
    }),

  getStrongMemory: (agentId: string) =>
    request<StrongMemoryFile>(
      `/agents/${encodeURIComponent(agentId)}/memory/strong`,
    ),

  putStrongMemory: (agentId: string, content: string) =>
    request<StrongMemoryFile>(
      `/agents/${encodeURIComponent(agentId)}/memory/strong`,
      {
        method: "PUT",
        body: JSON.stringify({ content }),
      },
    ),

  getUserProfile: (agentId: string) =>
    request<StrongMemoryFile>(
      `/agents/${encodeURIComponent(agentId)}/memory/user`,
    ),

  putUserProfile: (agentId: string, content: string) =>
    request<StrongMemoryFile>(
      `/agents/${encodeURIComponent(agentId)}/memory/user`,
      {
        method: "PUT",
        body: JSON.stringify({ content }),
      },
    ),

  getManualMemoryReview: (agentId: string) =>
    request<ManualMemoryReview>(
      `/agents/${encodeURIComponent(agentId)}/memory/manual-review`,
    ),

  reviewManualMemory: (agentId: string) =>
    post<ManualMemoryReview>(
      `/agents/${encodeURIComponent(agentId)}/memory/manual-review`,
      {},
    ),

  // listings
  atlasAtoms: (aid: string, body: AtlasIndexQuery) =>
    post<AtlasIndexPage<AtlasAtomIndex>>(
      `${base(aid)}/atlas/atoms/index`,
      body,
    ),
  atlasDrafts: (aid: string, body: AtlasIndexQuery) =>
    post<AtlasIndexPage<AtlasDraftIndex>>(
      `${base(aid)}/atlas/candidates/index`,
      body,
    ),
  listAtoms: (aid: string, body?: ListAtomsBody) =>
    post<ListAtomsResponse>(`${base(aid)}/atoms/list`, body),

  listEntities: (aid: string, body?: ListEntitiesBody) =>
    post<ListEntitiesResponse>(`${base(aid)}/entities/list`, body),

  listEpisodes: (aid: string, body?: ListEpisodesBody) =>
    post<ListEpisodesResponse>(`${base(aid)}/episodes/list`, body),

  listJournal: (aid: string, body?: ListJournalBody) =>
    post<ListJournalResponse>(`${base(aid)}/journal/list`, body),

  listCandidates: (aid: string, body?: ListCandidatesBody) =>
    post<ListCandidatesResponse>(`${base(aid)}/candidates/list`, body),

  listRawEvents: (aid: string, body?: ListRawEventsBody) =>
    post<ListRawEventsResponse>(`${base(aid)}/raw_events/list`, body),

  // single fetches
  getAtom: (aid: string, atomId: string, signal?: AbortSignal) =>
    request<AtomItem>(`${base(aid)}/atoms/${encodeURIComponent(atomId)}`, {
      signal,
    }),

  getEntity: (aid: string, entityId: string) =>
    request<EntityDetail>(
      `${base(aid)}/entities/${encodeURIComponent(entityId)}`,
    ),

  getEpisode: (aid: string, episodeId: string) =>
    request<EpisodeItem>(
      `${base(aid)}/episodes/${encodeURIComponent(episodeId)}`,
    ),

  getRawEvent: (aid: string, eventId: string) =>
    request<unknown>(`${base(aid)}/raw_events/${encodeURIComponent(eventId)}`),

  getCandidate: (aid: string, candidateId: string, signal?: AbortSignal) =>
    request<CandidateItem>(
      `${base(aid)}/candidates/${encodeURIComponent(candidateId)}`,
      {
        signal,
      },
    ),

  // stats / overview
  statsCounts: (aid: string) =>
    request<StatsCounts>(`${base(aid)}/stats/counts`),

  statsGrowth: (aid: string, days = 7) =>
    request<StatsGrowthResponse>(`${base(aid)}/stats/growth?days=${days}`),

  statsAtomKinds: (aid: string) =>
    request<StatsAtomKindsResponse>(`${base(aid)}/stats/atom_kinds`),

  recentJournal: (aid: string, limit = 5) =>
    request<RecentJournalResponse>(
      `${base(aid)}/journal/recent?limit=${limit}`,
    ),

  // write actions
  promoteCandidate: (aid: string, candidateId: string) =>
    request<PromoteCandidateResponse>(
      `${base(aid)}/candidates/${encodeURIComponent(candidateId)}:promote`,
      { method: "POST" },
    ),

  rejectCandidate: (
    aid: string,
    candidateId: string,
    body?: { reason?: string; actor?: string },
  ) =>
    request<RejectCandidateResponse>(
      `${base(aid)}/candidates/${encodeURIComponent(candidateId)}:reject`,
      { method: "POST", body: JSON.stringify(body ?? {}) },
    ),

  deprecateAtom: (
    aid: string,
    atomId: string,
    body?: { reason?: string; actor?: string },
  ) =>
    request<unknown>(
      `${base(aid)}/atoms/${encodeURIComponent(atomId)}:deprecate`,
      {
        method: "POST",
        body: JSON.stringify(body ?? {}),
      },
    ),

  createAtom: (
    aid: string,
    body: {
      assertion: string;
      entity_id?: string;
      entity_name?: string;
      entity_type?: string;
      kind?: AtomKind;
      importance?: Importance;
      confidence?: Confidence;
      reason?: string;
    },
  ) =>
    request<CreateAtomResponse>(`${base(aid)}/atoms`, {
      method: "POST",
      body: JSON.stringify(body),
    }),

  replaceAtom: (
    aid: string,
    atomId: string,
    body: { assertion: string; reason?: string },
  ) =>
    request<ReplaceAtomResponse>(
      `${base(aid)}/atoms/${encodeURIComponent(atomId)}:replace`,
      {
        method: "POST",
        body: JSON.stringify(body),
      },
    ),

  // terminal aggregator (5 cards)
  terminalAboutMe: (aid: string, limit = 5) =>
    request<TerminalAtomResponse>(
      `${base(aid)}/terminal/about_me?limit=${limit}`,
    ),

  terminalCurrentFocus: (aid: string, limit = 5) =>
    request<TerminalAtomResponse>(
      `${base(aid)}/terminal/current_focus?limit=${limit}`,
    ),

  terminalThingsYouToldMe: (aid: string, limit = 5) =>
    request<TerminalAtomResponse>(
      `${base(aid)}/terminal/things_you_told_me?limit=${limit}`,
    ),

  terminalRecentStories: (aid: string, limit = 5) =>
    request<TerminalEpisodeResponse>(
      `${base(aid)}/terminal/recent_stories?limit=${limit}`,
    ),

  terminalEntities: (aid: string, limit = 5) =>
    request<TerminalEntityResponse>(
      `${base(aid)}/terminal/entities?limit=${limit}`,
    ),

  // extraction-trigger config
  getExtractConfig: (aid: string) =>
    request<ExtractConfig>(`${base(aid)}/extract-config`),

  putExtractConfig: (aid: string, body: Partial<ExtractConfig>) =>
    request<ExtractConfig>(`${base(aid)}/extract-config`, {
      method: "PUT",
      body: JSON.stringify(body),
    }),

  // global default memory settings (Admin → Memory)
  getGlobalMemoryDefaults: () =>
    request<GlobalMemoryDefaults>("/settings/memory-defaults"),

  putGlobalMemoryDefaults: (
    body: Partial<
      Pick<
        GlobalMemoryDefaults,
        "aux_model" | "extract_keep_rules" | "extract_skip_rules"
      >
    >,
  ) =>
    request<GlobalMemoryDefaults>("/settings/memory-defaults", {
      method: "PUT",
      body: JSON.stringify(body),
    }),
};

export default memoryDashboardApi;
