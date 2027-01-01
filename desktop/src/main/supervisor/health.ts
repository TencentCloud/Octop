import { setTimeout as delay } from "node:timers/promises";

/**
 * Sidecar readiness check (§3.3). Readiness is decided ONLY by a successful
 * ``/api/health`` response matching the Octop contract — never by log text.
 */

export interface HealthResponse {
  ok: boolean;
}

/**
 * Cold import of the bundled Windows runtime has been observed at about 75s
 * before ``/api/health`` answers. A dead process still ends the wait at once.
 */
export const HEALTH_TIMEOUT_MS = 180_000;
const PROBE_TIMEOUT_MS = 2_000;
const POLL_INTERVAL_MS = 250;

export interface HealthProbe {
  (signal: AbortSignal): Promise<{ ok: boolean; body?: unknown }>;
}

/** Validate the shape of an Octop ``/api/health`` JSON body. */
export function isHealthyBody(body: unknown): boolean {
  if (body === null || typeof body !== "object") return false;
  const record = body as Record<string, unknown>;
  return record.ok === true;
}

/** The same deadline covers connecting, response headers AND the JSON body. */
async function checkHealth(
  probe: HealthProbe,
  remainingMs: number,
  stop?: AbortSignal,
): Promise<boolean> {
  if (remainingMs <= 0 || stop?.aborted) return false;
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), Math.min(remainingMs, PROBE_TIMEOUT_MS));
  const signal = stop ? AbortSignal.any([stop, timeout.signal]) : timeout.signal;
  try {
    // Also bound a transport that ignores abort or never settles its body read.
    const aborted = new Promise<undefined>((resolve) => {
      signal.addEventListener("abort", () => resolve(undefined), { once: true });
    });
    const result = await Promise.race([probe(signal), aborted]);
    return !signal.aborted && result?.ok === true && isHealthyBody(result.body);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
    timeout.abort();
  }
}

export async function waitForHealth(
  probe: HealthProbe,
  options: {
    timeoutMs?: number;
    intervalMs?: number;
    signal?: AbortSignal;
  } = {},
): Promise<boolean> {
  const timeoutMs = options.timeoutMs ?? HEALTH_TIMEOUT_MS;
  const intervalMs = options.intervalMs ?? POLL_INTERVAL_MS;
  const deadline = performance.now() + timeoutMs;
  const { signal } = options;
  while (!signal?.aborted && performance.now() < deadline) {
    if (await checkHealth(probe, deadline - performance.now(), signal)) {
      return !signal?.aborted && performance.now() <= deadline;
    }
    const pause = Math.min(intervalMs, deadline - performance.now());
    if (pause > 0) await delay(pause, undefined, { signal }).catch(() => {});
  }
  return false;
}

/** A healthy splash can precede a stalled first agent. Observe only, never kill. */
export async function monitorHealth(
  probe: HealthProbe,
  signal: AbortSignal,
  onSample: (sample: number) => void,
  options: { durationMs?: number; intervalMs?: number } = {},
): Promise<void> {
  const deadline = performance.now() + (options.durationMs ?? HEALTH_TIMEOUT_MS);
  const intervalMs = options.intervalMs ?? 5_000;
  let failures = 0;
  let next = performance.now() + intervalMs;
  while (!signal.aborted && next < deadline) {
    await delay(Math.max(0, next - performance.now()), undefined, { signal }).catch(() => {});
    if (signal.aborted || performance.now() >= deadline) return;
    next = performance.now() + intervalMs;
    const healthy = await checkHealth(probe, deadline - performance.now(), signal);
    if (signal.aborted) return;
    failures = healthy ? 0 : failures + 1;
    if (failures >= 3) onSample(failures - 2);
    if (failures === 5) return;
  }
}
