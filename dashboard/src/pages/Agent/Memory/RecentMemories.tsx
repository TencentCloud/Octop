import { Skeleton } from "antd";
import { ArrowRight, History } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { AtomItem } from "../../../api/modules/memoryDashboard";
import { useServerTimezone } from "../../../hooks/useServerTimezone";
import {
  formatServerIsoDateTime,
  formatServerYmd,
} from "../../../utils/formatMessageTime";
import styles from "./Overview.module.less";

interface Props {
  items: AtomItem[] | null;
  covered: boolean;
  loading: boolean;
  onOpen: (item: AtomItem) => void;
  onViewAll?: () => void;
  onRetry: () => void;
}

export default function RecentMemories({
  items,
  covered,
  loading,
  onOpen,
  onViewAll,
  onRetry,
}: Props) {
  const { t } = useTranslation();
  const zone = useServerTimezone();
  const title = t("memory.digest.recent", "最近记住");
  return (
    <section className={styles.digestRow} aria-label={title}>
      <h3>
        <History size={17} aria-hidden />
        {title}
      </h3>
      <div>
        {loading ? (
          <Skeleton active title={false} paragraph={{ rows: 2 }} />
        ) : items === null ? (
          <p>
            {t("memory.digest.failed", "暂时无法读取最近记忆。")}{" "}
            <button type="button" className={styles.moreLink} onClick={onRetry}>
              {t("memory.digest.retry", "重试")}
            </button>
          </p>
        ) : !items.length ? (
          <p>
            {covered
              ? t("memory.summary.alreadyShown", "最近的记录已列在上方。")
              : t(
                  "memory.digest.empty",
                  "还没有在用的长期记忆。首次沉淀后，记住的内容会出现在这里。",
                )}
          </p>
        ) : (
          <ol>
            {items.map((atom) => (
              <li key={atom.id}>
                <button
                  type="button"
                  className={styles.digestRecord}
                  onClick={() => onOpen(atom)}
                >
                  <time
                    dateTime={atom.created_at}
                    title={formatServerIsoDateTime(atom.created_at, zone)}
                  >
                    {formatServerYmd(atom.created_at, zone)
                      .slice(5)
                      .replace("-", "/")}
                  </time>
                  <span>{atom.assertion}</span>
                </button>
              </li>
            ))}
          </ol>
        )}
        {onViewAll && (
          <button
            type="button"
            className={styles.allRecords}
            onClick={onViewAll}
          >
            {t("memory.digest.viewAll", "查看全部记忆")}{" "}
            <ArrowRight size={13} aria-hidden />
          </button>
        )}
      </div>
    </section>
  );
}
