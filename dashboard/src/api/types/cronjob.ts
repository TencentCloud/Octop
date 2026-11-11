export interface CronJobSchedule {
  type: "cron";
  cron: string;
  timezone?: string;
}

export interface CronJobTarget {
  user_id: string;
  session_id: string;
}

export interface CronJobDispatch {
  type: "channel";
  channel?: string | string[];
  target: CronJobTarget;
  mode?: "stream" | "final";
  meta?: Record<string, unknown>;
}

export interface CronJobRuntime {
  max_concurrency?: number;
  timeout_seconds?: number;
  misfire_grace_seconds?: number;
}

export interface CronJobRequest {
  input: unknown;
  session_id?: string | null;
  user_id?: string | null;
  [key: string]: unknown;
}

export interface CronJobSpecInput {
  id: string;
  name: string;
  enabled?: boolean;
  schedule: CronJobSchedule;
  task_type?: "text" | "agent" | "script";
  text?: string;
  request?: CronJobRequest;
  dispatch: CronJobDispatch;
  model?: string | null;
  runtime?: CronJobRuntime;
  meta?: Record<string, unknown>;
}

export type CronJobSpecOutput = CronJobSpecInput;

export interface CronJobView extends CronJobSpecOutput {
  // Extended view with runtime state
  state?: unknown;
  next_run_time?: number;
  last_run_time?: number;
}

export type CronJobSpecInputLegacy = Record<string, unknown>;
export type CronJobSpecOutputLegacy = Record<string, unknown>;
export type CronJobViewLegacy = Record<string, unknown>;

// ---------------------------------------------------------------------------
// Octop-native flat cron row — returned by /api/agents/:id/cron endpoints
// ---------------------------------------------------------------------------

/** Optional guard script: runs before delivery and gates the run. */
export interface OctopCronScript {
  path: string;
  args?: string[];
  timeout_seconds?: number;
  max_text_chars?: number;
  /** Write-only: the API never returns these values. */
  env?: Record<string, string> | null;
  /** Read-only: names of the configured variables. */
  env_keys?: string[];
}

/**
 * Wire-shape returned by octop's per-agent cron endpoints.
 * Matches the Python ``_row_to_dict`` serializer in ``api/routers/cron.py``.
 */
/** Bounded snapshot of the last guard-script run (debug aid). */
export interface OctopCronScriptResult {
  at?: number;
  status?: string;
  code?: number | null;
  detail?: string;
  stdout?: string;
  stderr?: string;
}

/** Supervisor knobs for trigger="supervisor" (all optional; server defaults apply). */
export interface OctopCronSupervisor {
  max_queue?: number;
  max_queue_bytes?: number;
  max_batch_events?: number;
  max_batch_chars?: number;
  max_event_chars?: number;
  max_event_age_seconds?: number;
  restart?: { max_restarts?: number; backoff_max?: number };
}

/** Runtime snapshot written by the supervisor process manager. */
export interface OctopCronSupervisorState {
  status?: string;
  pid?: number | null;
  queue?: number;
  queue_bytes?: number;
  runs?: number;
  dropped?: number;
  skipped?: number;
  notified?: number;
  stale?: number;
  restarts?: number;
  last_error?: string;
  stderr_tail?: string;
  last_batch?: string[];
  updated_at?: number;
}

export interface OctopCronRow {
  id: string;
  name: string;
  agent_id: string;
  trigger: string;
  prompt: string;
  session_key: string;
  fresh_thread: boolean;
  enabled: boolean;
  task_type: "text" | "agent" | "script";
  model: string | null;
  mcp_servers?: string[];
  allow_all?: boolean;
  script_lang?: "python" | "bash" | "powershell" | null;
  script_source?: "inline" | "file" | null;
  script_path?: string | null;
  extra_session_keys?: string[];
  script?: OctopCronScript | null;
  script_last_result?: OctopCronScriptResult | null;
  supervisor?: OctopCronSupervisor | null;
  supervisor_state?: OctopCronSupervisorState | null;
  last_run_at: number | null;
  last_status: string | null;
  last_error: string | null;
}

/** Body sent to POST /api/agents/:id/cron */
export interface OctopCronCreateBody {
  name?: string | null;
  trigger: string;
  prompt: string;
  session_key?: string | null;
  fresh_thread?: boolean;
  enabled?: boolean;
  model?: string | null;
  task_type?: "text" | "agent" | "script";
  mcp_servers?: string[];
  allow_all?: boolean;
  script_lang?: "python" | "bash" | "powershell" | null;
  script_source?: "inline" | "file" | null;
  script_path?: string | null;
  extra_session_keys?: string[];
  script?: OctopCronScript | null;
  supervisor?: OctopCronSupervisor | null;
}

/** Body sent to PATCH /api/agents/:id/cron/:cron_id */
export interface OctopCronPatchBody {
  name?: string | null;
  trigger?: string;
  prompt?: string;
  session_key?: string | null;
  fresh_thread?: boolean;
  enabled?: boolean;
  model?: string | null;
  task_type?: "text" | "agent" | "script";
  mcp_servers?: string[];
  allow_all?: boolean;
  script_lang?: "python" | "bash" | "powershell" | null;
  script_source?: "inline" | "file" | null;
  script_path?: string | null;
  extra_session_keys?: string[];
  script?: OctopCronScript | null;
  supervisor?: OctopCronSupervisor | null;
}
