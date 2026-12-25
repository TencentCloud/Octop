import { createInstance } from "i18next";
import { beforeAll, describe, expect, it } from "vitest";
import en from "../locales/en.json";
import zh from "../locales/zh.json";
import { formatRelativeTime } from "./searchTime";

const i18n = createInstance();
beforeAll(async () => {
  await i18n.init({
    resources: { zh: { translation: zh }, en: { translation: en } },
    lng: "zh",
  });
});

describe("search timestamps in the server timezone", () => {
  const now = new Date("2026-06-16T04:00:00Z");
  it.each([
    ["2026-06-16T03:59:01Z", "刚刚", "Just now"],
    ["2026-06-16T03:59:00Z", "1分钟前", "1m ago"],
    ["2026-06-16T03:01:00Z", "59分钟前", "59m ago"],
    ["2026-06-16T03:00:00Z", "今天 11:00", "Today 11:00"],
    ["2026-06-15T16:03:00Z", "今天 00:03", "Today 00:03"],
    ["2026-06-15T15:59:00Z", "昨天 23:59", "Yesterday 23:59"],
    ["2026-01-01T03:00:00Z", "01-01", "01-01"],
    ["2025-12-30T22:00:00Z", "2025-12-31", "2025-12-31"],
  ])("formats %s in Chinese and English", (input, chinese, english) => {
    const seconds = Date.parse(input) / 1000;
    expect(
      formatRelativeTime(seconds, "Asia/Shanghai", i18n.getFixedT("zh"), now),
    ).toBe(chinese);
    expect(
      formatRelativeTime(seconds, "Asia/Shanghai", i18n.getFixedT("en"), now),
    ).toBe(english);
  });

  it("uses calendar days across the daylight-saving boundary", () => {
    const seconds = Date.parse("2026-03-08T05:30:00Z") / 1000;
    expect(
      formatRelativeTime(
        seconds,
        "America/New_York",
        i18n.getFixedT("en"),
        new Date("2026-03-09T04:10:00Z"),
      ),
    ).toBe("Yesterday 00:30");
  });
});
