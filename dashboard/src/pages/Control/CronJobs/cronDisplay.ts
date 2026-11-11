/** Helpers to map Octop cron rows for dashboard display. */

import { formatServerDateTime } from "../../../utils/formatMessageTime";

/** Form value and API token for "follow the channel's latest conversation". */
export const LATEST_SESSION_TARGET = "latest";

/** Stored ``session_key`` prefix that pins a job to one historical thread. */
export const THREAD_TARGET_PREFIX = "thread:";

export function pinnedThreadId(sessionKey: string): string {
  if (!sessionKey.startsWith(THREAD_TARGET_PREFIX)) return "";
  return sessionKey.slice(THREAD_TARGET_PREFIX.length).trim();
}

export function channelFromSessionKey(sessionKey: string): string {
  if (pinnedThreadId(sessionKey)) return "";
  const parts = sessionKey.split(":");
  return parts.length >= 2 ? parts[1] : "dashboard";
}

/** Guard script stored on a job row (meta.octop_script), normalised for the form. */
export interface GuardScript {
  path: string;
  args: string[];
  timeoutSeconds: number;
  maxTextChars: number;
  /** Variable names only — values are never returned by the API. */
  envKeys: string[];
}

/** Parse a "KEY=VALUE" textarea into an env object, or undefined when empty. */
export function parseEnvLines(
  text: string,
): Record<string, string> | undefined {
  const env: Record<string, string> = {};
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    env[line.slice(0, eq).trim()] = line.slice(eq + 1);
  }
  return Object.keys(env).length > 0 ? env : undefined;
}

export function readGuardScript(meta: Record<string, unknown>): GuardScript {
  const raw = meta.octop_script as
    | {
        path?: unknown;
        args?: unknown;
        timeout_seconds?: unknown;
        max_text_chars?: unknown;
        env_keys?: unknown;
      }
    | null
    | undefined;
  return {
    path: typeof raw?.path === "string" ? raw.path : "",
    args: Array.isArray(raw?.args) ? raw.args.map(String) : [],
    timeoutSeconds:
      typeof raw?.timeout_seconds === "number" ? raw.timeout_seconds : 60,
    maxTextChars:
      typeof raw?.max_text_chars === "number" ? raw.max_text_chars : 200000,
    envKeys: Array.isArray(raw?.env_keys) ? raw.env_keys.map(String) : [],
  };
}

/** Last guard-script run recorded on the job row (meta.octop_script_result). */
export interface GuardResult {
  at: number;
  status: string;
  code: number;
  detail: string;
  stdout: string;
  stderr: string;
}

export function readGuardResult(
  meta: Record<string, unknown>,
): GuardResult | null {
  const raw = meta.octop_script_result as
    | Record<string, unknown>
    | null
    | undefined;
  if (!raw || typeof raw !== "object") return null;
  return {
    at: typeof raw.at === "number" ? raw.at : 0,
    status: typeof raw.status === "string" ? raw.status : "",
    code: typeof raw.code === "number" ? raw.code : 0,
    detail: typeof raw.detail === "string" ? raw.detail : "",
    stdout: typeof raw.stdout === "string" ? raw.stdout : "",
    stderr: typeof raw.stderr === "string" ? raw.stderr : "",
  };
}

export function formatCronTimestamp(
  ts: number | null | undefined,
  timeZone?: string,
): string {
  if (!ts) return "—";
  return formatServerDateTime(ts, timeZone);
}

export function extractPromptFromJob(job: {
  task_type?: string;
  text?: string;
  request?: { input?: unknown };
}): string {
  if (job.task_type === "text" && job.text) return job.text;
  const input = job.request?.input;
  if (Array.isArray(input) && input.length > 0) {
    const last = input[input.length - 1] as
      | { content?: Array<{ type: string; text: string }> }
      | undefined;
    const part = last?.content?.find?.((c) => c.type === "text");
    if (part?.text) return part.text;
  }
  if (typeof input === "string") return input;
  return "";
}

/** Short preview for tables and lists (full text via tooltip elsewhere). */
export function truncatePromptPreview(text: string, maxLen = 48): string {
  const trimmed = text.trim();
  if (trimmed.length <= maxLen) return trimmed;
  return `${trimmed.slice(0, maxLen)}…`;
}
