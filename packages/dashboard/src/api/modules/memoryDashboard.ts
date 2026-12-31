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

import type {
  StrongMemoryFile,
  ManualMemoryReview,
  AtomKind,
  Importance,
  Confidence,
  AtomItem,
  ListAtomsResponse,
  ListRawEventsResponse,
  ListRawEventsBody,
  GlobalMemoryDefaults,
  ExtractConfig,
  EntityDetail,
  ListEntitiesResponse,
  EpisodeItem,
  ListEpisodesResponse,
  ListJournalResponse,
  CandidateItem,
  AtlasAtomIndex,
  AtlasDraftIndex,
  AtlasIndexPage,
  AtlasIndexQuery,
  ListCandidatesResponse,
  PromoteCandidateResponse,
  RejectCandidateResponse,
  CreateAtomResponse,
  ReplaceAtomResponse,
  StatsCounts,
  StatsAtomKindsResponse,
  StatsGrowthResponse,
  RecentJournalResponse,
  TerminalAtomResponse,
  TerminalEpisodeResponse,
  TerminalEntityResponse,
  ListAtomsBody,
  ListEntitiesBody,
  ListEpisodesBody,
  ListJournalBody,
  ListCandidatesBody,
  MemoryStorageInspection,
  MemoryStorageStatus,
  SqliteBackup,
} from "./memoryDashboardTypes";
export * from "./memoryDashboardTypes";

// ---------------------------------------------------------------------------
// Client
// ---------------------------------------------------------------------------

const base = (aid: string) => `/agents/${aid}/memory`;

const post = <T>(path: string, body?: unknown) =>
  request<T>(path, {
    method: "POST",
    body: JSON.stringify(body ?? {}),
  });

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
