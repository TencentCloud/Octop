import type { TFunction } from "i18next";
import {
  calendarDaysAgo,
  formatServerClock,
  formatServerYmd,
} from "./formatMessageTime";

/** Search timestamps are Unix seconds. Day boundaries follow the server. */
export function formatRelativeTime(
  lastActive: number,
  timeZone: string,
  t: TFunction,
  now = new Date(),
): string {
  const date = new Date(lastActive * 1000);
  if (lastActive <= 0 || !Number.isFinite(date.getTime())) return "";
  const minutes = Math.floor((now.getTime() - date.getTime()) / 60000);
  if (minutes < 1) return t("chat.globalSearch.time.justNow", "刚刚");
  if (minutes < 60) {
    return t("chat.globalSearch.time.minutesAgo", "{{count}}分钟前", {
      count: minutes,
    });
  }
  const days = calendarDaysAgo(date, timeZone, now);
  if (days === 0 || days === 1) {
    const time = formatServerClock(date, timeZone);
    return days === 0
      ? t("chat.globalSearch.time.today", "今天 {{time}}", { time })
      : t("chat.globalSearch.time.yesterday", "昨天 {{time}}", { time });
  }
  const ymd = formatServerYmd(date, timeZone);
  return ymd.slice(0, 4) === formatServerYmd(now, timeZone).slice(0, 4)
    ? ymd.slice(5)
    : ymd;
}
