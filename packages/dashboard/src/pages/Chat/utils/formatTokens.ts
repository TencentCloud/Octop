import type { TokenUsage } from "@/api/types";

function stripTrailingZero(value: string): string {
  return value.endsWith(".0") ? value.slice(0, -2) : value;
}

export function formatCompactTokens(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "0";
  if (n >= 1_000_000) {
    return `${stripTrailingZero((n / 1_000_000).toFixed(1))}M`;
  }
  if (n >= 100_000) {
    return `${Math.round(n / 1_000)}K`;
  }
  if (n >= 1_000) {
    return `${stripTrailingZero((n / 1_000).toFixed(1))}K`;
  }
  return String(Math.round(n));
}

export function formatExactTokens(n: number, unit: string): string {
  return `${new Intl.NumberFormat("en-US").format(n)} ${unit}`;
}

export function aggregateSessionUsage(
  messages: Array<{ usage?: TokenUsage }>,
): TokenUsage | null {
  const acc: TokenUsage = {};
  for (const msg of messages) {
    const u = msg.usage;
    if (!u) continue;
    const cacheRead =
      typeof u.cache_read_tokens === "number" ? u.cache_read_tokens : 0;
    const cacheWrite =
      typeof u.cache_write_tokens === "number" ? u.cache_write_tokens : 0;
    let uncached =
      typeof u.uncached_input_tokens === "number"
        ? u.uncached_input_tokens
        : typeof u.input_tokens === "number"
          ? Math.max(0, u.input_tokens - cacheRead - cacheWrite)
          : undefined;
    if (
      typeof u.input_tokens === "number" &&
      typeof uncached === "number" &&
      uncached + cacheRead + cacheWrite > u.input_tokens
    ) {
      uncached = Math.max(0, u.input_tokens - cacheRead - cacheWrite);
    }

    if (typeof u.input_tokens === "number") {
      acc.input_tokens = (acc.input_tokens || 0) + u.input_tokens;
    }
    if (typeof uncached === "number") {
      acc.uncached_input_tokens = (acc.uncached_input_tokens || 0) + uncached;
    }
    if (typeof u.cache_read_tokens === "number") {
      acc.cache_read_tokens =
        (acc.cache_read_tokens || 0) + u.cache_read_tokens;
    }
    if (typeof u.cache_write_tokens === "number") {
      acc.cache_write_tokens =
        (acc.cache_write_tokens || 0) + u.cache_write_tokens;
    }
    if (typeof u.output_tokens === "number") {
      acc.output_tokens = (acc.output_tokens || 0) + u.output_tokens;
    }
    if (typeof u.total_tokens === "number") {
      acc.total_tokens = (acc.total_tokens || 0) + u.total_tokens;
    } else if (
      typeof u.input_tokens === "number" ||
      typeof u.output_tokens === "number"
    ) {
      acc.total_tokens =
        (acc.total_tokens || 0) +
        (u.input_tokens ?? 0) +
        (u.output_tokens ?? 0);
    }
    if (typeof u.decision_saved === "number") {
      acc.decision_saved = (acc.decision_saved || 0) + u.decision_saved;
    }
  }
  if (
    !acc.input_tokens &&
    !acc.output_tokens &&
    !acc.total_tokens &&
    !acc.decision_saved
  ) {
    return null;
  }
  return acc;
}
