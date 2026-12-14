import { useTranslation } from "react-i18next";
import type {
  UsageLedgerResponse,
  UsageOverviewResponse,
  UsageSourceFilter,
  UsageSplitBy,
} from "../../../../api/types/usage";
import { formatCompactCount, formatExactCount } from "../formatUsageCount";
import { ActivityCalendar } from "./ActivityCalendar";
import { LedgerTable } from "./LedgerTable";
import { SourceScopeStrip } from "./SourceScopeStrip";
import { SplitTrendChart } from "./SplitTrendChart";
import { TokenAnatomyBar } from "./TokenAnatomyBar";
import styles from "../index.module.less";

interface RequestsViewProps {
  data: UsageOverviewResponse;
  ledger: UsageLedgerResponse | null;
  ledgerLoading: boolean;
  ledgerPage: number;
  ledgerPageSize: number;
  ledgerSearch: string;
  splitBy: UsageSplitBy;
  activeSource: UsageSourceFilter;
  isAdmin: boolean;
  brandColor: string;
  isDark: boolean;
  locale: string;
  onSplitByChange: (next: UsageSplitBy) => void;
  onSourceChange: (next: UsageSourceFilter) => void;
  onLedgerSearchChange: (q: string) => void;
  onLedgerPageChange: (page: number, pageSize: number) => void;
}

export function RequestsView({
  data,
  ledger,
  ledgerLoading,
  ledgerPage,
  ledgerPageSize,
  ledgerSearch,
  splitBy,
  activeSource,
  isAdmin,
  brandColor,
  isDark,
  locale,
  onSplitByChange,
  onSourceChange,
  onLedgerSearchChange,
  onLedgerPageChange,
}: RequestsViewProps) {
  const { t } = useTranslation();
  const { totals, sources, trend, calendar } = data;

  return (
    <div className={styles.viewStack}>
      {/* 4 Hero KPI Cards */}
      <div className={styles.heroKpiGrid}>
        <div
          className={styles.heroCard}
          title={formatExactCount(totals.total_tokens, locale)}
        >
          <div className={styles.heroCardHead}>
            <span className={styles.kpiLabel}>
              {t("tokenUsage.totalTokens")}
            </span>
            {totals.delta_percent != null && (
              <span
                className={`${styles.deltaBadge} ${
                  totals.delta_percent > 0 ? styles.deltaUp : styles.deltaDown
                }`}
              >
                {totals.delta_percent >= 0 ? "+" : ""}
                {totals.delta_percent.toFixed(1)}%
              </span>
            )}
          </div>
          <div className={styles.kpiValueHero}>
            {formatCompactCount(totals.total_tokens, locale)}
          </div>
          <div className={styles.kpiSub}>
            {t("tokenUsage.inputOutput", {
              input: formatCompactCount(totals.input_tokens, locale),
              output: formatCompactCount(totals.output_tokens, locale),
            })}
          </div>
        </div>

        <div className={styles.heroCard}>
          <div className={styles.heroCardHead}>
            <span className={styles.kpiLabel}>{t("tokenUsage.cacheHit")}</span>
            <span
              className={`${styles.deltaBadge} ${
                totals.cache_hit_percent >= 65
                  ? styles.deltaGood
                  : styles.deltaNeutral
              }`}
            >
              {totals.cache_hit_percent >= 65
                ? t("tokenUsage.studio.health.excellent")
                : t("tokenUsage.studio.health.normal")}
            </span>
          </div>
          <div className={styles.kpiValueHero}>
            {totals.cache_hit_percent.toFixed(1)}%
          </div>
          <div className={styles.kpiSub}>
            {t("tokenUsage.cacheRead")}{" "}
            {formatCompactCount(totals.cache_read_tokens, locale)}
          </div>
        </div>

        <div className={styles.heroCard}>
          <div className={styles.heroCardHead}>
            <span className={styles.kpiLabel}>
              {t("tokenUsage.modelCalls")}
            </span>
            <span className={styles.kpiMiniTag}>
              {t("tokenUsage.studio.recordsCount", {
                count: totals.ledger_rows,
              })}
            </span>
          </div>
          <div className={styles.kpiValueHero}>
            {formatExactCount(totals.model_calls, locale)}
          </div>
          <div className={styles.kpiSub}>
            {t("tokenUsage.studio.avgCallsPerRow", {
              avg:
                totals.ledger_rows > 0
                  ? (totals.model_calls / totals.ledger_rows).toFixed(1)
                  : "0",
            })}
          </div>
        </div>

        <div className={styles.heroCard}>
          <div className={styles.heroCardHead}>
            <span className={styles.kpiLabel}>
              {activeSource === "all"
                ? t("tokenUsage.turns")
                : t(`tokenUsage.studio.sources.${activeSource}`)}
            </span>
          </div>
          <div className={styles.kpiValueHero}>
            {formatExactCount(totals.turns, locale)}
          </div>
          <div className={styles.kpiSub}>
            {t("tokenUsage.avgPerTurn")}{" "}
            {formatCompactCount(totals.avg_per_turn, locale)}
          </div>
        </div>
      </div>

      {/* 5-segment Token Anatomy Bar */}
      <TokenAnatomyBar totals={totals} locale={locale} isDark={isDark} />

      {/* Dual-mode Precision Trend + Interactive Split Ranking */}
      <SplitTrendChart
        days={trend.days}
        series={trend.series}
        splitBy={splitBy}
        onSplitByChange={onSplitByChange}
        isAdmin={isAdmin}
        brandColor={brandColor}
        isDark={isDark}
        locale={locale}
      />

      {/* 5 Source Quick-Filter Strip */}
      <SourceScopeStrip
        sources={sources}
        activeSource={activeSource}
        onSelect={onSourceChange}
        locale={locale}
      />

      {/* Compact 52-week Activity Calendar */}
      <ActivityCalendar
        calendar={calendar}
        brandColor={brandColor}
        isDark={isDark}
        locale={locale}
        compact
      />

      {/* Searchable Paginated Request Ledger */}
      <LedgerTable
        data={ledger}
        loading={ledgerLoading}
        page={ledgerPage}
        pageSize={ledgerPageSize}
        searchQuery={ledgerSearch}
        isAdmin={isAdmin}
        locale={locale}
        onSearchChange={onLedgerSearchChange}
        onPageChange={onLedgerPageChange}
      />
    </div>
  );
}
