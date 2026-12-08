import { useState } from "react";
import { Empty, Input, Pagination, Spin } from "@/ui";
import { cn } from "@octop/ui";
import { Search } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { UsageLedgerResponse } from "../../../../api/types/usage";
import { useServerTimezone } from "../../../../hooks/useServerTimezone";
import { formatServerDateTimeSeconds } from "../../../../utils/formatMessageTime";
import { formatCompactCount, formatExactCount } from "../formatUsageCount";
import {
  CARD_HEADER_CLASS,
  CARD_SUB_CLASS,
  CARD_TITLE_CLASS,
  CELL_FLEX_CLASS,
  DELETED_TAG_CLASS,
  EMPTY_TABLE_BOX_CLASS,
  LEDGER_FOOTER_CLASS,
  LEDGER_SEARCH_WRAP_CLASS,
  MODEL_PREFIX_MUTED_CLASS,
  MONO_MUTED_CLASS,
  MONO_NUM_CLASS,
  MONO_NUM_STRONG_CLASS,
  NUM_COL_CLASS,
  SEARCH_ICON_CLASS,
  STUDIO_TABLE_CLASS,
  SURFACE_CARD_CLASS,
  TABLE_SCROLL_WRAP_CLASS,
  TRUNCATE_NAME_CLASS,
} from "../tokenUsageStyles";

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
  if (sourceGroup === "chat") {
    return "bg-info/10 text-info";
  }
  if (sourceGroup === "team") {
    return "bg-[rgba(124,58,237,0.12)] text-[#8b5cf6]";
  }
  if (sourceGroup === "cron") {
    return "bg-warning/10 text-warning";
  }
  return "bg-success/10 text-success";
}

const NUM_CELL_CLASS = cn(NUM_COL_CLASS, MONO_NUM_CLASS);
const NUM_CELL_STRONG_CLASS = cn(NUM_COL_CLASS, MONO_NUM_STRONG_CLASS);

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
    <div className={SURFACE_CARD_CLASS}>
      <div className={CARD_HEADER_CLASS}>
        <div>
          <h3 className={CARD_TITLE_CLASS}>
            {t("tokenUsage.studio.ledger.title")}
          </h3>
          <p className={CARD_SUB_CLASS}>
            {t("tokenUsage.studio.ledger.subtitle", {
              total: formatExactCount(total, locale),
            })}
          </p>
        </div>
        <div className={LEDGER_SEARCH_WRAP_CLASS}>
          <Input
            allowClear
            prefix={<Search size={14} className={SEARCH_ICON_CLASS} />}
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
          <div className={EMPTY_TABLE_BOX_CLASS}>
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description={t("tokenUsage.noRecordsInRange")}
            />
          </div>
        ) : (
          <div className={TABLE_SCROLL_WRAP_CLASS}>
            <table className={STUDIO_TABLE_CLASS}>
              <thead>
                <tr>
                  <th>{t("tokenUsage.studio.ledger.colTime")}</th>
                  <th>{t("tokenUsage.expert")}</th>
                  {isAdmin && <th>{t("tokenUsage.studio.ledger.colUser")}</th>}
                  <th>{t("tokenUsage.model")}</th>
                  <th>{t("tokenUsage.studio.ledger.colSource")}</th>
                  <th className={NUM_COL_CLASS}>{t("tokenUsage.input")}</th>
                  <th className={NUM_COL_CLASS}>{t("tokenUsage.output")}</th>
                  <th className={NUM_COL_CLASS}>{t("tokenUsage.cacheHit")}</th>
                  <th className={NUM_COL_CLASS}>{t("tokenUsage.total")}</th>
                </tr>
              </thead>
              <tbody>
                {items.map((row) => (
                  <tr key={row.id}>
                    <td className={MONO_MUTED_CLASS}>
                      {formatServerDateTimeSeconds(
                        row.ts * 1000,
                        serverTimezone,
                      )}
                    </td>
                    <td>
                      <span className={CELL_FLEX_CLASS}>
                        <span className={TRUNCATE_NAME_CLASS}>
                          {row.agent_name}
                        </span>
                        {row.agent_deleted && (
                          <span className={DELETED_TAG_CLASS}>
                            {t("tokenUsage.studio.deletedBadge")}
                          </span>
                        )}
                      </span>
                    </td>
                    {isAdmin && (
                      <td>
                        <span className={CELL_FLEX_CLASS}>
                          <span className={TRUNCATE_NAME_CLASS}>
                            {row.username}
                          </span>
                          {row.user_deleted && (
                            <span className={DELETED_TAG_CLASS}>
                              {t("tokenUsage.studio.deletedBadge")}
                            </span>
                          )}
                        </span>
                      </td>
                    )}
                    <td>
                      <span
                        className="font-mono text-xs"
                        title={row.model}
                      >
                        {row.model_prefix && (
                          <span className={MODEL_PREFIX_MUTED_CLASS}>
                            {row.model_prefix}
                          </span>
                        )}
                        <span>{row.model_name}</span>
                      </span>
                    </td>
                    <td>
                      <span
                        className={cn(
                          "inline-block rounded-full px-[7px] py-px text-[11px] font-medium",
                          sourceBadgeClass(row.source_group),
                        )}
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
                      className={NUM_CELL_CLASS}
                      title={formatExactCount(row.input_tokens, locale)}
                    >
                      {formatCompactCount(row.input_tokens, locale)}
                    </td>
                    <td
                      className={NUM_CELL_CLASS}
                      title={formatExactCount(row.output_tokens, locale)}
                    >
                      {formatCompactCount(row.output_tokens, locale)}
                    </td>
                    <td className={NUM_CELL_CLASS}>
                      <span
                        className={
                          row.cache_hit_percent >= 65
                            ? "font-semibold text-success"
                            : row.cache_hit_percent >= 30
                            ? "text-foreground"
                            : "text-muted-foreground"
                        }
                      >
                        {row.cache_hit_percent.toFixed(0)}%
                      </span>
                    </td>
                    <td
                      className={NUM_CELL_STRONG_CLASS}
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
        <div className={LEDGER_FOOTER_CLASS}>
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
