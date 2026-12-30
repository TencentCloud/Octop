import type { TFunction } from "i18next";
import {
  calendarDaysAgo,
  formatServerMonthDay,
} from "../../utils/formatMessageTime";

/**
 * Format a compact relative age label for sidebar thread rows.
 * Accepts epoch seconds or milliseconds; uses server timezone helpers for
 * calendar-day and older date rendering.
 */
export function formatCompactRelativeAge(
  rawTimestamp: number | null | undefined,
  t: TFunction,
  timeZone?: string,
  nowMs: number = Date.now(),
): string {
  if (
    typeof rawTimestamp !== "number" ||
    !Number.isFinite(rawTimestamp) ||
    rawTimestamp <= 0
  ) {
    return "";
  }

  const tsMs = rawTimestamp < 1e12 ? rawTimestamp * 1000 : rawTimestamp;
  const diffSec = Math.max(0, Math.floor((nowMs - tsMs) / 1000));

  if (diffSec < 60) {
    return t("project.time.justNow", "刚刚");
  }
  if (diffSec < 3600) {
    const count = Math.floor(diffSec / 60);
    return t("project.time.minutesAgo", "{{count}}分钟", { count });
  }
  if (diffSec < 86_400) {
    const count = Math.floor(diffSec / 3600);
    return t("project.time.hoursAgo", "{{count}}小时", { count });
  }

  const days = calendarDaysAgo(tsMs, timeZone, new Date(nowMs));
  if (!Number.isFinite(days) || days <= 0) {
    const count = Math.floor(diffSec / 3600);
    return t("project.time.hoursAgo", "{{count}}小时", { count });
  }
  if (days <= 365) {
    return t("project.time.daysAgo", "{{count}}天", { count: days });
  }

  return formatServerMonthDay(tsMs, timeZone);
}
