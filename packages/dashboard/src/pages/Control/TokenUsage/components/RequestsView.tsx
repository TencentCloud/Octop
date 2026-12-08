import { cn } from "@octop/ui";
import { useTranslation } from "react-i18next";
import type {
  UsageLedgerResponse,
  UsageOverviewResponse,
  UsageSourceFilter,
  UsageSplitBy,
} from "../../../../api/types/usage";
import { formatCompactCount, formatExactCount } from "../formatUsageCount";
import {
  HERO_CARD_CLASS,
  HERO_KPI_GRID_CLASS,
  KPI_LABEL_CLASS,
  KPI_SUB_CLASS,
  KPI_VALUE_HERO_CLASS,
  VIEW_STACK_CLASS,
} from "../tokenUsageStyles";
import { ActivityCalendar } from "./ActivityCalendar";
import { LedgerTable } from "./LedgerTable";
import { SourceScopeStrip } from "./SourceScopeStrip";
import { SplitTrendChart } from "./SplitTrendChart";
import { TokenAnatomyBar } from "./TokenAnatomyBar";

const HERO_CARD_HEAD_CLASS = "flex items-center justify-between gap-2";
const DELTA_BADGE_BASE_CLASS =
  "shrink-0 rounded-full px-[7px] py-px text-[11px] font-semibold whitespace-nowrap tabular-nums";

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
    <div className={VIEW_STACK_CLASS}>
      {/* 4 Hero KPI Cards */}
      <div className={HERO_KPI_GRID_CLASS}>
        <div
          className={HERO_CARD_CLASS}
          title={formatExactCount(totals.total_tokens, locale)}
        >
          <div className={HERO_CARD_HEAD_CLASS}>
            <span className={KPI_LABEL_CLASS}>
              {t("tokenUsage.totalTokens")}
            </span>
            {totals.delta_percent != null && (
              <span
                className={cn(
                  DELTA_BADGE_BASE_CLASS,
                  totals.delta_percent > 0
                    ? "bg-info/10 text-info"
                    : "bg-success/10 text-success",
                )}
              >
                {totals.delta_percent >= 0 ? "+" : ""}
                {totals.delta_percent.toFixed(1)}%
              </span>
            )}
          </div>
          <div className={KPI_VALUE_HERO_CLASS}>
            {formatCompactCount(totals.total_tokens, locale)}
          </div>
          <div className={KPI_SUB_CLASS}>
            {t("tokenUsage.inputOutput", {
              input: formatCompactCount(totals.input_tokens, locale),
              output: formatCompactCount(totals.output_tokens, locale),
            })}
          </div>
        </div>

        <div className={HERO_CARD_CLASS}>
          <div className={HERO_CARD_HEAD_CLASS}>
            <span className={KPI_LABEL_CLASS}>{t("tokenUsage.cacheHit")}</span>
            <span
              className={cn(
                DELTA_BADGE_BASE_CLASS,
                totals.cache_hit_percent >= 65
                  ? "bg-success/10 text-success"
                  : "bg-muted text-muted-foreground",
              )}
            >
              {totals.cache_hit_percent >= 65
                ? t("tokenUsage.studio.health.excellent")
                : t("tokenUsage.studio.health.normal")}
            </span>
          </div>
          <div className={KPI_VALUE_HERO_CLASS}>
            {totals.cache_hit_percent.toFixed(1)}%
          </div>
          <div className={KPI_SUB_CLASS}>
            {t("tokenUsage.cacheRead")}{" "}
            {formatCompactCount(totals.cache_read_tokens, locale)}
          </div>
        </div>

        <div className={HERO_CARD_CLASS}>
          <div className={HERO_CARD_HEAD_CLASS}>
            <span className={KPI_LABEL_CLASS}>
              {t("tokenUsage.modelCalls")}
            </span>
            <span className="shrink-0 rounded-full bg-muted px-[7px] py-px text-[11px] whitespace-nowrap text-muted-foreground">
              {t("tokenUsage.studio.recordsCount", {
                count: totals.ledger_rows,
              })}
            </span>
          </div>
          <div className={KPI_VALUE_HERO_CLASS}>
            {formatExactCount(totals.model_calls, locale)}
          </div>
          <div className={KPI_SUB_CLASS}>
            {t("tokenUsage.studio.avgCallsPerRow", {
              avg:
                totals.ledger_rows > 0
                  ? (totals.model_calls / totals.ledger_rows).toFixed(1)
                  : "0",
            })}
          </div>
        </div>

        <div className={HERO_CARD_CLASS}>
          <div className={HERO_CARD_HEAD_CLASS}>
            <span className={KPI_LABEL_CLASS}>
              {activeSource === "all"
                ? t("tokenUsage.turns")
                : t(`tokenUsage.studio.sources.${activeSource}`)}
            </span>
          </div>
          <div className={KPI_VALUE_HERO_CLASS}>
            {formatExactCount(totals.turns, locale)}
          </div>
          <div className={KPI_SUB_CLASS}>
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
