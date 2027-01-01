/** Helpers to map Octop cron rows for dashboard display. */

import { formatServerDateTime } from "@/utils/formatMessageTime";

/** Form value and API token for "follow the channel's latest conversation". */
export const LATEST_SESSION_TARGET = "latest";

/** Stored ``session_key`` prefix that pins a job to one historical thread. */
export const THREAD_TARGET_PREFIX = "thread:";

export function pinnedThreadId(sessionKey: string): string {
  if (sessionKey.startsWith("artifact:")) return sessionKey.split(":")[2] || "";
  if (!sessionKey.startsWith(THREAD_TARGET_PREFIX)) return "";
  return sessionKey.slice(THREAD_TARGET_PREFIX.length).trim();
}

export function channelFromSessionKey(sessionKey: string): string {
  if (pinnedThreadId(sessionKey)) return "";
  const parts = sessionKey.split(":");
  return parts.length >= 2 ? parts[1] : "dashboard";
}

/**
 * Channel shown for a task. A pinned ``thread:`` target keeps that
 * conversation, so the icon comes from the thread's channel when known.
 */
export function cronDisplayChannel(
  sessionKey: string,
  threadChannels?: ReadonlyMap<string, string>,
): string {
  const pinned = pinnedThreadId(sessionKey);
  if (pinned) return threadChannels?.get(pinned) || "";
  return channelFromSessionKey(sessionKey);
}

/** Channel already resolved onto a mapped cron job. */
export function jobDisplayChannel(job: {
  dispatch?: { channel?: string | string[] | null };
  meta?: unknown;
}): string {
  const raw = job.dispatch?.channel;
  const dispatchChannel = Array.isArray(raw) ? raw[0] || "" : raw || "";
  if (dispatchChannel) return dispatchChannel;
  const meta = (job.meta as Record<string, unknown> | undefined) ?? {};
  const sessionKey =
    typeof meta.octop_session_key === "string" ? meta.octop_session_key : "";
  if (!sessionKey) return "dashboard";
  return channelFromSessionKey(sessionKey);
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
