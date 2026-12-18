import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  octopThreadsApi,
  type CronThreadItem,
} from "../../../api/modules/octopThreads";
import styles from "../index.module.less";

const POLL_MS = 30_000;

function formatRunTime(ts: number): string {
  if (!ts) return "";
  const d = new Date(ts * 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(
    d.getHours(),
  )}:${pad(d.getMinutes())}`;
}

/** Cron execution conversations, newest first (the "Tasks" chat-nav tab). */
export default function CronSessionList({
  activeId,
  searchQuery = "",
  refreshKey = 0,
  onSelect,
}: {
  activeId: string | null;
  searchQuery?: string;
  refreshKey?: number;
  onSelect: (threadId: string, agentId: string) => void;
}) {
  const { t } = useTranslation();
  const [rows, setRows] = useState<CronThreadItem[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async (signal?: { cancelled: boolean }) => {
    try {
      const data = await octopThreadsApi.listCron(100);
      if (!signal?.cancelled) setRows(Array.isArray(data) ? data : []);
    } catch {
      /* keep the last snapshot on transient errors */
    } finally {
      if (!signal?.cancelled) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const signal = { cancelled: false };
    void load(signal);
    const timer = window.setInterval(() => void load(signal), POLL_MS);
    return () => {
      signal.cancelled = true;
      window.clearInterval(timer);
    };
  }, [load, refreshKey]);

  const query = searchQuery.trim().toLowerCase();
  const visible = query
    ? rows.filter((item) =>
        `${item.title ?? ""} ${item.cron_name ?? ""}`
          .toLowerCase()
          .includes(query),
      )
    : rows;

  if (loading && rows.length === 0) {
    return (
      <div className={styles.agentCardSessionsEmpty}>{t("common.loading")}</div>
    );
  }
  if (visible.length === 0) {
    return (
      <div className={styles.agentCardSessionsEmpty}>
        {query
          ? t("chat.noSearchResults", "没有匹配的会话")
          : t("chat.navScopeEmptyCron", "还没有定时任务")}
      </div>
    );
  }
  return (
    <div className={styles.sessionItems}>
      {visible.map((item) => {
        const dotClass =
          item.status === "error"
            ? styles.cronStatusError
            : item.status === "ok"
            ? styles.cronStatusOk
            : styles.cronStatusIdle;
        const ts = item.last_active > 0 ? item.last_active : item.created_at;
        return (
          <div
            key={item.thread_id}
            role="button"
            tabIndex={0}
            className={`${styles.sessionRow} ${
              item.thread_id === activeId ? styles.sessionRowActive : ""
            }`}
            title={item.last_error || item.title || item.cron_name || ""}
            onClick={() => onSelect(item.thread_id, item.agent_id)}
            onKeyDown={(e) => {
              if (e.key === "Enter") onSelect(item.thread_id, item.agent_id);
            }}
          >
            <span className={styles.sessionRowLead}>
              <span
                className={`${styles.cronStatusDot} ${dotClass}`}
                aria-hidden
              />
            </span>
            <span className={styles.sessionRowTitle}>
              {item.title || item.cron_name || t("chat.navScopeCron", "任务")}
            </span>
            <span className={styles.cronRowTime}>{formatRunTime(ts)}</span>
          </div>
        );
      })}
    </div>
  );
}
