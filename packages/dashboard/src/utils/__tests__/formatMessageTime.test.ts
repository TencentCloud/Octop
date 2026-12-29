import { describe, expect, it } from "vitest";
import {
  formatServerClock,
  formatServerDate,
  formatServerMonthDay,
  formatServerMonthDayTime,
} from "../formatMessageTime";

describe("formatMessageTime server timezone helpers", () => {
  // 2026-06-15T18:30:45Z -> 2026-06-16 02:30:45 in Asia/Shanghai (+08:00)
  const crossDayUtcMs = Date.UTC(2026, 5, 15, 18, 30, 45);

  it("formats 24h clock in the explicit server timezone", () => {
    expect(formatServerClock(crossDayUtcMs, "UTC", false)).toBe("18:30");
    expect(formatServerClock(crossDayUtcMs, "UTC", true)).toBe("18:30:45");
    expect(formatServerClock(crossDayUtcMs, "Asia/Shanghai", false)).toBe(
      "02:30",
    );
    expect(formatServerClock(crossDayUtcMs, "Asia/Shanghai", true)).toBe(
      "02:30:45",
    );
  });

  it("formats month/day and combined chart timestamp in server timezone", () => {
    expect(formatServerMonthDay(crossDayUtcMs, "UTC")).toBe("6/15");
    expect(formatServerMonthDay(crossDayUtcMs, "Asia/Shanghai")).toBe("6/16");
    expect(formatServerMonthDayTime(crossDayUtcMs, "UTC")).toBe("6/15 18:30");
    expect(formatServerMonthDayTime(crossDayUtcMs, "Asia/Shanghai")).toBe(
      "6/16 02:30",
    );
  });

  it("formats localized date in server timezone and returns empty for invalid input", () => {
    const utcDate = formatServerDate(crossDayUtcMs, "UTC", "en-US");
    const shanghaiDate = formatServerDate(
      crossDayUtcMs,
      "Asia/Shanghai",
      "en-US",
    );
    expect(utcDate).toContain("15");
    expect(shanghaiDate).toContain("16");
    expect(formatServerClock("not-a-date", "UTC")).toBe("");
    expect(formatServerDate("not-a-date", "UTC")).toBe("");
  });
});
