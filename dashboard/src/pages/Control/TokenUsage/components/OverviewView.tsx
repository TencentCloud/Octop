import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import type {
  UsageOverviewResponse,
  UsageSourceFilter,
} from "../../../../api/types/usage";
import { formatCompactCount, formatExactCount } from "../formatUsageCount";
import {
  buildSeriesPalette,
  formatDurationMs,
  otherBucketColor,
} from "../utils/chartMath";
import { ActivityCalendar } from "./ActivityCalendar";
import { SourceScopeStrip } from "./SourceScopeStrip";
import { TokenAnatomyBar } from "./TokenAnatomyBar";
import styles from "../index.module.less";

interface OverviewViewProps {
  data: UsageOverviewResponse;
  activeSource: UsageSourceFilter;
  onSourceChange: (next: UsageSourceFilter) => void;
  brandColor: string;
  isDark: boolean;
  locale: string;
}

export function OverviewView({
  data,
  activeSource,
  onSourceChange,
  brandColor,
  isDark,
  locale,
}: OverviewViewProps) {
  const { t } = useTranslation();
  const { totals, sources, calendar, top_models: topModels, insights } = data;
  const palette = useMemo(
    () => buildSeriesPalette(brandColor, isDark),
    [brandColor, isDark],
  );
  const mutedOther = useMemo(() => otherBucketColor(isDark), [isDark]);

  const kpiCells = [
    {
      label: t("tokenUsage.totalTokens"),
      value: formatCompactCount(totals.total_tokens, locale),
      sub:
        totals.delta_percent != null
          ? `${
              totals.delta_percent >= 0 ? "+" : ""
            }${totals.delta_percent.toFixed(1)}% ${t(
              "tokenUsage.studio.vsPrevPeriod",
            )}`
          : t("tokenUsage.inputOutput", {
              input: formatCompactCount(totals.input_tokens, locale),
              output: formatCompactCount(totals.output_tokens, locale),
            }),
      exact: formatExactCount(totals.total_tokens, locale),
    },
    {
      label: t("tokenUsage.cacheHit"),
      value: `${totals.cache_hit_percent.toFixed(1)}%`,
      sub: `${t("tokenUsage.cacheRead")} ${formatCompactCount(
        totals.cache_read_tokens,
        locale,
      )}`,
    },
    {
      label: t("tokenUsage.turns"),
      value: formatExactCount(totals.turns, locale),
      sub: `${t("tokenUsage.avgPerTurn")} ${formatCompactCount(
        totals.avg_per_turn,
        locale,
      )}`,
    },
    {
      label: t("tokenUsage.modelCalls"),
      value: formatExactCount(totals.model_calls, locale),
      sub: t("tokenUsage.studio.recordsCount", { count: totals.ledger_rows }),
    },
    {
      label: t("tokenUsage.studio.calendar.currentStreak"),
      value: t("tokenUsage.studio.calendar.daysUnit", {
        count: calendar.current_streak,
      }),
      sub: `${t("tokenUsage.studio.calendar.activeDays")} ${
        calendar.active_days
      }/${calendar.total_days}`,
    },
  ];

  return (
    <div className={styles.viewStack}>
      {/* Codex 5-cell hairline KPI bar */}
      <div className={styles.hairlineKpiBar}>
        {kpiCells.map((cell) => (
          <div
            key={cell.label}
            className={styles.hairlineKpiCell}
            title={cell.exact}
          >
            <div className={styles.kpiLabel}>{cell.label}</div>
            <div className={styles.kpiValueCompact}>{cell.value}</div>
            <div className={styles.kpiSub}>{cell.sub}</div>
          </div>
        ))}
      </div>

      {/* 5-segment interactive Token Anatomy Bar */}
      <TokenAnatomyBar totals={totals} locale={locale} isDark={isDark} />

      {/* 52-week 3-mode activity calendar */}
      <ActivityCalendar
        calendar={calendar}
        brandColor={brandColor}
        isDark={isDark}
        locale={locale}
      />

      {/* 2-column Top Models + Structured Usage Insights */}
      <div className={styles.twoColGrid}>
        <div className={styles.surfaceCard}>
          <div className={styles.cardHeader}>
            <div>
              <h3 className={styles.cardTitle}>
                {t("tokenUsage.studio.overview.topModelsTitle")}
              </h3>
              <p className={styles.cardSub}>
                {t("tokenUsage.studio.overview.topModelsSub")}
              </p>
            </div>
          </div>

          {topModels.length === 0 ? (
            <div className={styles.rankEmpty}>{t("tokenUsage.noData")}</div>
          ) : (
            <div className={styles.modelDistList}>
              {topModels.map((m, idx) => {
                const color = m.is_other
                  ? mutedOther
                  : palette[idx % palette.length];
                const label = m.is_other
                  ? t("tokenUsage.studio.otherItems", { count: m.other_count })
                  : m.name;
                return (
                  <div key={m.key} className={styles.modelDistRow}>
                    <div className={styles.rankRowTop}>
                      <span className={styles.rankLabelWrap}>
                        <span
                          className={styles.legendDot}
                          style={{ backgroundColor: color }}
                        />
                        <span className={styles.rankNameText}>
                          {m.prefix && !m.is_other && (
                            <span className={styles.modelPrefixMuted}>
                              {m.prefix}
                            </span>
                          )}
                          <span>{label}</span>
                        </span>
                      </span>
                      <span className={styles.rankValueGroup}>
                        <span className={styles.monoNum}>
                          {formatCompactCount(m.total_tokens, locale)}
                        </span>
                        <span className={styles.rankPct}>
                          {m.share_percent.toFixed(1)}%
                        </span>
                      </span>
                    </div>
                    <div className={styles.rankBarTrack}>
                      <div
                        className={styles.rankBarFill}
                        style={{
                          width: `${Math.min(
                            100,
                            Math.max(
                              m.share_percent,
                              m.total_tokens > 0 ? 1.5 : 0,
                            ),
                          )}%`,
                          backgroundColor: color,
                        }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className={styles.surfaceCard}>
          <div className={styles.cardHeader}>
            <div>
              <h3 className={styles.cardTitle}>
                {t("tokenUsage.studio.overview.insightsTitle")}
              </h3>
              <p className={styles.cardSub}>
                {t("tokenUsage.studio.overview.insightsSub")}
              </p>
            </div>
          </div>

          <div className={styles.insightGrid}>
            <div className={styles.insightTile}>
              <div className={styles.insightTileLabel}>
                {t("tokenUsage.studio.overview.insightCache")}
              </div>
              <div className={styles.insightTileVal}>
                {insights.cache_hit_percent.toFixed(1)}%
              </div>
              <div className={styles.insightTileMeta}>
                {t("tokenUsage.studio.overview.insightActiveScope", {
                  experts: insights.active_experts,
                  models: insights.active_models,
                })}
              </div>
            </div>

            <div className={styles.insightTile}>
              <div className={styles.insightTileLabel}>
                {t("tokenUsage.studio.overview.insightReasoning")}
              </div>
              <div className={styles.insightTileVal}>
                {insights.reasoning_share_percent.toFixed(1)}%
              </div>
              <div className={styles.insightTileMeta}>
                {insights.top_reasoning_effort
                  ? `${
                      insights.top_reasoning_effort
                    } (${insights.top_reasoning_effort_percent.toFixed(0)}%)`
                  : formatCompactCount(insights.reasoning_tokens, locale)}
              </div>
            </div>

            <div className={styles.insightTile}>
              <div className={styles.insightTileLabel}>
                {t("tokenUsage.studio.overview.insightTools")}
              </div>
              <div className={styles.insightTileVal}>
                {formatExactCount(insights.total_tool_calls, locale)}
              </div>
              <div className={styles.insightTileMeta}>
                {t("tokenUsage.studio.sessions.avgLatency")}{" "}
                {formatDurationMs(insights.avg_tool_duration_ms)}
              </div>
            </div>

            <div className={styles.insightTile}>
              <div className={styles.insightTileLabel}>
                {t("tokenUsage.studio.overview.insightAutoShare")}
              </div>
              <div className={styles.insightTileVal}>
                {(
                  insights.team_share_percent +
                  insights.cron_share_percent +
                  insights.background_share_percent
                ).toFixed(1)}
                %
              </div>
              <div className={styles.insightTileMeta}>
                {t("tokenUsage.studio.overview.insightAutoDetail", {
                  team: insights.team_share_percent.toFixed(0),
                  cron: insights.cron_share_percent.toFixed(0),
                  bg: insights.background_share_percent.toFixed(0),
                })}
              </div>
            </div>
          </div>

          {insights.channel_shares.length > 0 && (
            <div className={styles.channelChipBar}>
              <span className={styles.channelChipLabel}>
                {t("tokenUsage.studio.overview.channelMix")}
              </span>
              {insights.channel_shares.map((ch) => (
                <span key={ch.channel} className={styles.channelChip}>
                  {ch.channel} · {ch.share_percent.toFixed(0)}%
                </span>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* 5 Clickable Source Scope Cards */}
      <SourceScopeStrip
        sources={sources}
        activeSource={activeSource}
        onSelect={onSourceChange}
        locale={locale}
      />
    </div>
  );
}
