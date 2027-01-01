import { describe, expect, it } from "vitest";
import type { TFunction } from "i18next";
import { formatCompactRelativeAge } from "./relativeAge";

const mockT = ((
  _key: string,
  fallback?: string,
  opts?: Record<string, unknown>,
) => {
  if (!fallback) return _key;
  return fallback.replace(/\{\{(\w+)\}\}/g, (_m, k: string) =>
    String(opts?.[k] ?? ""),
  );
}) as unknown as TFunction;

describe("formatCompactRelativeAge", () => {
  const nowMs = Date.UTC(2026, 11, 28, 12, 0, 0);

  it("returns empty string for invalid timestamps", () => {
    expect(formatCompactRelativeAge(null, mockT, "UTC", nowMs)).toBe("");
    expect(formatCompactRelativeAge(undefined, mockT, "UTC", nowMs)).toBe("");
    expect(formatCompactRelativeAge(0, mockT, "UTC", nowMs)).toBe("");
    expect(formatCompactRelativeAge(-10, mockT, "UTC", nowMs)).toBe("");
  });

  it("handles epoch seconds and milliseconds across units", () => {
    // 25s ago (seconds)
    expect(
      formatCompactRelativeAge(nowMs / 1000 - 25, mockT, "UTC", nowMs),
    ).toBe("刚刚");
    // 12m ago (ms)
    expect(
      formatCompactRelativeAge(nowMs - 12 * 60_000, mockT, "UTC", nowMs),
    ).toBe("12分钟");
    // 5h ago (seconds)
    expect(
      formatCompactRelativeAge(nowMs / 1000 - 5 * 3600, mockT, "UTC", nowMs),
    ).toBe("5小时");
    // 16d ago (ms)
    expect(
      formatCompactRelativeAge(nowMs - 16 * 86_400_000, mockT, "UTC", nowMs),
    ).toBe("16天");
  });

  it("falls back to month/day for timestamps older than 365 days", () => {
    const oldMs = Date.UTC(2025, 0, 15, 12, 0, 0);
    expect(formatCompactRelativeAge(oldMs, mockT, "UTC", nowMs)).toBe("1/15");
  });
});
