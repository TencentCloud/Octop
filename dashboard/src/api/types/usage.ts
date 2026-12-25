export type UsageViewTab = "overview" | "requests" | "sessions" | "context";
export type UsageSourceFilter = "all" | "chat" | "team" | "cron" | "background";
export type UsageSplitBy = "model" | "provider" | "agent" | "source" | "user";
export type UsageTrendMetric = "tokens" | "calls" | "cache_read" | "reasoning";
export type UsageSessionSort = "tokens" | "turns" | "tool_duration";

export interface UsageUserOption {
  id: number;
  username: string;
  display_name: string | null;
}

export interface UsageFilterAgentOption {
  id: string;
  name: string;
  deleted: boolean;
}

export interface UsageTotals {
  input_tokens: number;
  uncached_input_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  output_tokens: number;
  reasoning_tokens: number;
  regular_output_tokens: number;
  total_tokens: number;
  model_calls: number;
  ledger_rows: number;
  chat_turns: number;
  chat_total_tokens: number;
  turns: number;
  avg_per_turn: number;
  cache_hit_percent: number;
  delta_percent: number | null;
}

export interface UsageSourceCard {
  key: UsageSourceFilter;
  tokens: number;
  rows: number;
  turns: number;
  share_percent: number;
}

export interface UsageTrendSeries {
  key: string;
  prefix: string;
  name: string;
  deleted: boolean;
  is_other: boolean;
  other_count: number;
  owner_user_id?: number | null;
  owner_username?: string | null;
  owner_display_name?: string | null;
  total_tokens: number;
  calls: number;
  turns: number;
  rows: number;
  cache_hit_percent: number;
  share_percent: number;
  values_tokens: number[];
  values_calls: number[];
  values_cache_read: number[];
  values_reasoning: number[];
}

export interface UsageTopModel {
  key: string;
  prefix: string;
  name: string;
  is_other: boolean;
  other_count: number;
  total_tokens: number;
  share_percent: number;
}

export interface UsageCalendarDay {
  date: string;
  tokens: number;
  turns: number;
  calls: number;
}

export interface UsageCalendar {
  days: UsageCalendarDay[];
  longest_streak: number;
  current_streak: number;
  active_days: number;
  total_days: number;
  peak_day: string;
  peak_tokens: number;
  lifetime_tokens: number;
}

export interface UsageChannelShare {
  channel: string;
  count: number;
  share_percent: number;
}

export interface UsageOverviewInsights {
  cache_hit_percent: number;
  reasoning_tokens: number;
  reasoning_share_percent: number;
  top_reasoning_effort: string | null;
  top_reasoning_effort_percent: number;
  channel_shares: UsageChannelShare[];
  total_tool_calls: number;
  avg_tool_duration_ms: number | null;
  active_experts: number;
  active_models: number;
  team_share_percent: number;
  cron_share_percent: number;
  background_share_percent: number;
}

export interface UsageOverviewResponse {
  window: string;
  timezone: string;
  source: UsageSourceFilter;
  split_by: UsageSplitBy;
  range_start: number;
  range_end: number;
  totals: UsageTotals;
  sources: UsageSourceCard[];
  trend: {
    days: string[];
    series: UsageTrendSeries[];
  };
  top_models: UsageTopModel[];
  calendar: UsageCalendar;
  insights: UsageOverviewInsights;
  filter_options: {
    agents: UsageFilterAgentOption[];
    models: string[];
  };
}

export interface UsageLedgerItem {
  id: number;
  ts: number;
  agent_id: string;
  agent_name: string;
  agent_deleted: boolean;
  user_id: number;
  username: string;
  user_deleted: boolean;
  thread_id: string;
  model: string;
  model_prefix: string;
  model_name: string;
  source: string;
  source_group: UsageSourceFilter;
  input_tokens: number;
  uncached_input_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  output_tokens: number;
  reasoning_tokens: number;
  total_tokens: number;
  cache_hit_percent: number;
  model_calls: number;
}

export interface UsageLedgerResponse {
  total: number;
  limit: number;
  offset: number;
  items: UsageLedgerItem[];
}

export interface UsageSessionBucket {
  key: string;
  label: string;
  deleted?: boolean;
  tokens: number;
  sessions: number;
  turns: number;
  share_percent: number;
}

export interface UsageSessionItem {
  thread_id: string;
  title: string;
  thread_deleted?: boolean;
  agent_id: string;
  agent_name: string;
  agent_deleted: boolean;
  channel_type: string;
  model: string;
  reasoning_effort: string | null;
  last_active: number;
  turns: number;
  total_tokens: number;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_hit_percent: number;
  tool_calls: number;
  avg_tool_duration_ms: number | null;
  total_tool_duration_ms: number;
}

export interface UsageToolStat {
  name: string;
  calls: number;
  sessions: number;
  share_percent: number;
  avg_duration_ms: number | null;
  p50_duration_ms: number | null;
}

export interface UsageSessionsResponse {
  window: string;
  kpis: {
    total_sessions: number;
    median_tokens: number;
    p90_tokens: number;
    total_tokens: number;
    chat_tokens: number;
    team_tokens: number;
    total_tool_calls: number;
    avg_tool_duration_ms: number | null;
    active_experts: number;
    active_channels: number;
    channels: string[];
  };
  by_expert: UsageSessionBucket[];
  by_channel: UsageSessionBucket[];
  top_sessions: UsageSessionItem[];
  tools: UsageToolStat[];
  recent_sessions: UsageSessionItem[];
  recent_total: number;
}

export interface UsageContextInsight {
  agent_id: string;
  agent_name: string;
  kind: "heavy_start" | "low_cache";
  score: number;
  cache_hit_percent: number;
  start_input: number;
  context_window: number;
}

export interface UsageContextTag {
  key: string;
  tone: "good" | "warn" | "neutral";
  value?: string;
}

export interface UsageContextCompositionPart {
  key: "system" | "tools" | "memory" | "tool_results" | "conversation";
  percent: number;
}

export interface UsageContextExpert {
  agent_id: string;
  agent_name: string;
  deleted: boolean;
  turns: number;
  sessions: number;
  primary_model: string;
  models: string[];
  score: number;
  grade: "excellent" | "good" | "attention";
  sub_scores: {
    cache: number;
    lean_start: number;
    growth: number;
    headroom: number;
  };
  tags: UsageContextTag[];
  typical_input: number;
  peak_input: number;
  start_input: number;
  avg_growth: number;
  cache_hit_percent: number;
  context_window: number;
  window_estimated: boolean;
  compactions: number;
  composition: UsageContextCompositionPart[];
}

export interface UsageContextSession {
  thread_id: string;
  title: string;
  thread_deleted?: boolean;
  agent_id: string;
  agent_name: string;
  agent_deleted: boolean;
  model: string;
  channel_type: string;
  last_active: number;
  turns: number;
  compactions: number;
  peak_percent: number;
  latest_percent: number;
  context_window: number;
  points: number[];
  compaction_indices: number[];
}

export interface UsageContextResponse {
  window: string;
  insights: UsageContextInsight[];
  experts: UsageContextExpert[];
  sessions: UsageContextSession[];
}

export interface UsageExportResult {
  blob: Blob;
  truncated: boolean;
  exportedRows: number;
  totalRows: number;
}
