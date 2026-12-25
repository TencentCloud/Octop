import { useState } from "react";
import { Empty, Input, Pagination, Spin } from "antd";
import { Search } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { UsageLedgerResponse } from "../../../../api/types/usage";
import { useServerTimezone } from "../../../../hooks/useServerTimezone";
import { formatServerDateTimeSeconds } from "../../../../utils/formatMessageTime";
import { formatCompactCount, formatExactCount } from "../formatUsageCount";
import { formatExpertLabel } from "../utils/expertLabel";
import styles from "../index.module.less";

interface LedgerTableProps {
  data: UsageLedgerResponse | null;
  loading: boolean;
  page: number;
  pageSize: number;
  searchQuery: string;
  isAdmin: boolean;
  locale: string;
  onSearchChange: (q: string) => void;
  onPageChange: (page: number, pageSize: number) => void;
}

function sourceBadgeClass(sourceGroup: string): string {
  if (sourceGroup === "chat") return styles.srcPillChat;
  if (sourceGroup === "team") return styles.srcPillTeam;
  if (sourceGroup === "cron") return styles.srcPillCron;
  return styles.srcPillBg;
}

export function LedgerTable({
  data,
  loading,
  page,
  pageSize,
  searchQuery,
  isAdmin,
  locale,
  onSearchChange,
  onPageChange,
}: LedgerTableProps) {
  const { t } = useTranslation();
  const serverTimezone = useServerTimezone();
  const [draft, setDraft] = useState(searchQuery);

  const items = data?.items ?? [];
  const total = data?.total ?? 0;

  return (
    <div className={styles.surfaceCard}>
      <div className={styles.cardHeader}>
        <div>
          <h3 className={styles.cardTitle}>
            {t("tokenUsage.studio.ledger.title")}
          </h3>
          <p className={styles.cardSub}>
            {t("tokenUsage.studio.ledger.subtitle", {
              total: formatExactCount(total, locale),
            })}
          </p>
        </div>
        <div className={styles.ledgerSearchWrap}>
          <Input
            allowClear
            prefix={<Search size={14} className={styles.searchIcon} />}
            value={draft}
            placeholder={t("tokenUsage.studio.ledger.searchPlaceholder")}
            onChange={(e) => {
              const v = e.target.value;
              setDraft(v);
              if (v === "") onSearchChange("");
            }}
            onPressEnter={() => onSearchChange(draft.trim())}
            onBlur={() => {
              if (draft.trim() !== searchQuery) onSearchChange(draft.trim());
            }}
          />
        </div>
      </div>

      <Spin spinning={loading}>
        {items.length === 0 ? (
          <div className={styles.emptyTableBox}>
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description={t("tokenUsage.noRecordsInRange")}
            />
          </div>
        ) : (
          <div className={styles.tableScrollWrap}>
            <table className={styles.studioTable}>
              <thead>
                <tr>
                  <th>{t("tokenUsage.studio.ledger.colTime")}</th>
                  <th>{t("tokenUsage.expert")}</th>
                  {isAdmin && <th>{t("tokenUsage.studio.ledger.colUser")}</th>}
                  <th>{t("tokenUsage.model")}</th>
                  <th>{t("tokenUsage.studio.ledger.colSource")}</th>
                  <th className={styles.numCol}>{t("tokenUsage.input")}</th>
                  <th className={styles.numCol}>{t("tokenUsage.output")}</th>
                  <th className={styles.numCol}>{t("tokenUsage.cacheHit")}</th>
                  <th className={styles.numCol}>{t("tokenUsage.total")}</th>
                </tr>
              </thead>
              <tbody>
                {items.map((row) => (
                  <tr key={row.id}>
                    <td className={styles.monoMuted}>
                      {formatServerDateTimeSeconds(
                        row.ts * 1000,
                        serverTimezone,
                      )}
                    </td>
                    <td>
                      <span className={styles.cellFlex}>
                        <span className={styles.truncateName}>
                          {formatExpertLabel(row.agent_name, row.agent_id)}
                        </span>
                        {row.agent_deleted && (
                          <span className={styles.deletedTag}>
                            {t("tokenUsage.studio.deletedBadge")}
                          </span>
                        )}
                      </span>
                    </td>
                    {isAdmin && (
                      <td>
                        <span className={styles.cellFlex}>
                          <span className={styles.truncateName}>
                            {row.username}
                          </span>
                          {row.user_deleted && (
                            <span className={styles.deletedTag}>
                              {t("tokenUsage.studio.deletedBadge")}
                            </span>
                          )}
                        </span>
                      </td>
                    )}
                    <td>
                      <span className={styles.modelCell} title={row.model}>
                        {row.model_prefix && (
                          <span className={styles.modelPrefixMuted}>
                            {row.model_prefix}
                          </span>
                        )}
                        <span>{row.model_name}</span>
                      </span>
                    </td>
                    <td>
                      <span
                        className={`${styles.srcPill} ${sourceBadgeClass(
                          row.source_group,
                        )}`}
                      >
                        {t(`tokenUsage.studio.sources.${row.source}`, {
                          defaultValue: t(
                            `tokenUsage.studio.sources.${row.source_group}`,
                            {
                              defaultValue: row.source,
                            },
                          ),
                        })}
                      </span>
                    </td>
                    <td
                      className={`${styles.numCol} ${styles.monoNum}`}
                      title={formatExactCount(row.input_tokens, locale)}
                    >
                      {formatCompactCount(row.input_tokens, locale)}
                    </td>
                    <td
                      className={`${styles.numCol} ${styles.monoNum}`}
                      title={formatExactCount(row.output_tokens, locale)}
                    >
                      {formatCompactCount(row.output_tokens, locale)}
                    </td>
                    <td className={`${styles.numCol} ${styles.monoNum}`}>
                      <span
                        className={
                          row.cache_hit_percent >= 65
                            ? styles.toneGood
                            : row.cache_hit_percent >= 30
                            ? styles.toneNeutral
                            : styles.toneMuted
                        }
                      >
                        {row.cache_hit_percent.toFixed(0)}%
                      </span>
                    </td>
                    <td
                      className={`${styles.numCol} ${styles.monoNumStrong}`}
                      title={formatExactCount(row.total_tokens, locale)}
                    >
                      {formatCompactCount(row.total_tokens, locale)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Spin>

      {total > 0 && (
        <div className={styles.ledgerFooter}>
          <Pagination
            current={page}
            pageSize={pageSize}
            total={total}
            showQuickJumper
            showSizeChanger
            pageSizeOptions={[10, 20, 50, 100]}
            showTotal={(count) =>
              t("tokenUsage.studio.recordsCount", {
                count: formatExactCount(count, locale),
              })
            }
            onChange={(nextPage, nextSize) => onPageChange(nextPage, nextSize)}
          />
        </div>
      )}
    </div>
  );
}
