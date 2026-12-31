import { describe, expect, it } from "vitest";
import {
  aggregateSessionUsage,
  formatCompactTokens,
  formatExactTokens,
} from "./formatTokens";

describe("formatCompactTokens", () => {
  it("formats millions, hundreds of thousands, thousands, and small counts", () => {
    expect(formatCompactTokens(4_015_319)).toBe("4M");
    expect(formatCompactTokens(1_000_000)).toBe("1M");
    expect(formatCompactTokens(1_250_000)).toBe("1.3M");
    expect(formatCompactTokens(190_000)).toBe("190K");
    expect(formatCompactTokens(6_500)).toBe("6.5K");
    expect(formatCompactTokens(60_800)).toBe("60.8K");
    expect(formatCompactTokens(13_000)).toBe("13K");
    expect(formatCompactTokens(850)).toBe("850");
    expect(formatCompactTokens(0)).toBe("0");
    expect(formatCompactTokens(Number.NaN)).toBe("0");
  });
});

describe("formatExactTokens", () => {
  it("formats with thousands separators and unit", () => {
    expect(formatExactTokens(4_015_319, "tok")).toBe("4,015,319 tok");
  });
});

describe("aggregateSessionUsage", () => {
  it("returns null when messages have no usage", () => {
    expect(aggregateSessionUsage([{}, { usage: undefined }])).toBeNull();
    expect(aggregateSessionUsage([{ usage: {} }])).toBeNull();
  });

  it("sums usage fields, derives uncached when missing, and clamps over-reported uncached", () => {
    const result = aggregateSessionUsage([
      {
        usage: {
          input_tokens: 1_000,
          cache_read_tokens: 700,
          output_tokens: 100,
          total_tokens: 1_100,
          decision_saved: 50,
        },
      },
      {
        usage: {
          input_tokens: 2_000,
          uncached_input_tokens: 2_000,
          cache_read_tokens: 1_500,
          output_tokens: 200,
        },
      },
    ]);

    expect(result).toEqual({
      input_tokens: 3_000,
      uncached_input_tokens: 800,
      cache_read_tokens: 2_200,
      output_tokens: 300,
      total_tokens: 3_300,
      decision_saved: 50,
    });
  });
});
