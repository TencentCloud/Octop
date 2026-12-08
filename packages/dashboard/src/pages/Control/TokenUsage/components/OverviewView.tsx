import { useMemo } from "react";
import { cn } from "@octop/ui";
import { useTranslation } from "react-i18next";
import type {
  UsageOverviewResponse,
  UsageSourceFilter,
} from "../../../../api/types/usage";
import { formatCompactCount, formatExactCount } from "../formatUsageCount";
import {
  CARD_HEADER_CLASS,
  CARD_SUB_CLASS,
  CARD_TITLE_CLASS,
  CHANNEL_CHIP_CLASS,
  KPI_LABEL_CLASS,
  KPI_SUB_CLASS,
  LEGEND_DOT_CLASS,
  MODEL_DIST_LIST_CLASS,
  MODEL_DIST_ROW_CLASS,
  MODEL_PREFIX_MUTED_CLASS,
  MONO_NUM_CLASS,
  RANK_BAR_FILL_CLASS,
  RANK_BAR_TRACK_CLASS,
  RANK_EMPTY_CLASS,
  RANK_LABEL_WRAP_CLASS,
  RANK_NAME_TEXT_CLASS,
  RANK_PCT_CLASS,
  RANK_ROW_TOP_CLASS,
  RANK_VALUE_GROUP_CLASS,
  SURFACE_CARD_CLASS,
  TWO_COL_GRID_CLASS,
  VIEW_STACK_CLASS,
} from "../tokenUsageStyles";
import {
  buildSeriesPalette,
  formatDurationMs,
  otherBucketColor,
} from "../utils/chartMath";
import { ActivityCalendar } from "./ActivityCalendar";
import { SourceScopeStrip } from "./SourceScopeStrip";
import { TokenAnatomyBar } from "./TokenAnatomyBar";

const INSIGHT_TILE_CLASS =
  "flex flex-col gap-[3px] rounded-[9px] bg-muted px-[13px] py-[11px]";
const INSIGHT_TILE_LABEL_CLASS =
  "text-[11.5px] text-muted-foreground";
const INSIGHT_TILE_VAL_CLASS =
  "text-[19px] font-bold text-foreground tabular-nums";
const INSIGHT_TILE_META_CLASS =
  "text-[11.5px] text-muted-foreground";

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
    <div className={VIEW_STACK_CLASS}>
      {/* Codex 5-cell hairline KPI bar */}
      <div className="grid grid-cols-5 overflow-hidden rounded-xl border border-border bg-card max-[1080px]:grid-cols-2">
        {kpiCells.map((cell, idx) => (
          <div
            key={cell.label}
            className={cn(
              "flex min-w-0 flex-col gap-1 border-r border-b-0 border-border px-4 py-[15px] last:border-r-0 max-[1080px]:px-[15px] max-[1080px]:py-[13px] max-[480px]:px-3 max-[480px]:py-[11px]",
              idx === 0 &&
                "max-[1080px]:col-span-full max-[1080px]:grid max-[1080px]:grid-cols-[minmax(0,1fr)_auto] max-[1080px]:items-baseline max-[1080px]:gap-x-3 max-[1080px]:gap-y-[3px]",
              idx === 1 || idx === 3
                ? "max-[1080px]:border-r max-[1080px]:border-r-border"
                : "max-[1080px]:border-r-0",
              idx === 3 || idx === 4
                ? "max-[1080px]:border-b-0"
                : "max-[1080px]:border-b max-[1080px]:border-b-border",
            )}
            title={cell.exact}
          >
            <div
              className={cn(
                KPI_LABEL_CLASS,
                idx === 0 && "max-[1080px]:col-span-full",
              )}
            >
              {cell.label}
            </div>
            <div
              className={cn(
                "text-[22px] leading-[1.25] font-bold tracking-[-0.02em] text-foreground tabular-nums",
                idx === 0
                  ? "max-[1080px]:text-2xl max-[480px]:text-[22px]"
                  : "max-[480px]:text-[19px]",
              )}
            >
              {cell.value}
            </div>
            <div
              className={cn(
                KPI_SUB_CLASS,
                "max-[480px]:text-[11.5px]",
                idx === 0 && "max-[1080px]:text-right",
              )}
            >
              {cell.sub}
            </div>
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
      <div className={TWO_COL_GRID_CLASS}>
        <div className={SURFACE_CARD_CLASS}>
          <div className={CARD_HEADER_CLASS}>
            <div>
              <h3 className={CARD_TITLE_CLASS}>
                {t("tokenUsage.studio.overview.topModelsTitle")}
              </h3>
              <p className={CARD_SUB_CLASS}>
                {t("tokenUsage.studio.overview.topModelsSub")}
              </p>
            </div>
          </div>

          {topModels.length === 0 ? (
            <div className={RANK_EMPTY_CLASS}>{t("tokenUsage.noData")}</div>
          ) : (
            <div className={MODEL_DIST_LIST_CLASS}>
              {topModels.map((m, idx) => {
                const color = m.is_other
                  ? mutedOther
                  : palette[idx % palette.length];
                const label = m.is_other
                  ? t("tokenUsage.studio.otherItems", { count: m.other_count })
                  : m.name;
                return (
                  <div key={m.key} className={MODEL_DIST_ROW_CLASS}>
                    <div className={RANK_ROW_TOP_CLASS}>
                      <span className={RANK_LABEL_WRAP_CLASS}>
                        <span
                          className={LEGEND_DOT_CLASS}
                          style={{ backgroundColor: color }}
                        />
                        <span className={RANK_NAME_TEXT_CLASS}>
                          {m.prefix && !m.is_other && (
                            <span className={MODEL_PREFIX_MUTED_CLASS}>
                              {m.prefix}
                            </span>
                          )}
                          <span>{label}</span>
                        </span>
                      </span>
                      <span className={RANK_VALUE_GROUP_CLASS}>
                        <span className={MONO_NUM_CLASS}>
                          {formatCompactCount(m.total_tokens, locale)}
                        </span>
                        <span className={RANK_PCT_CLASS}>
                          {m.share_percent.toFixed(1)}%
                        </span>
                      </span>
                    </div>
                    <div className={RANK_BAR_TRACK_CLASS}>
                      <div
                        className={RANK_BAR_FILL_CLASS}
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

        <div className={SURFACE_CARD_CLASS}>
          <div className={CARD_HEADER_CLASS}>
            <div>
              <h3 className={CARD_TITLE_CLASS}>
                {t("tokenUsage.studio.overview.insightsTitle")}
              </h3>
              <p className={CARD_SUB_CLASS}>
                {t("tokenUsage.studio.overview.insightsSub")}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div className={INSIGHT_TILE_CLASS}>
              <div className={INSIGHT_TILE_LABEL_CLASS}>
                {t("tokenUsage.studio.overview.insightCache")}
              </div>
              <div className={INSIGHT_TILE_VAL_CLASS}>
                {insights.cache_hit_percent.toFixed(1)}%
              </div>
              <div className={INSIGHT_TILE_META_CLASS}>
                {t("tokenUsage.studio.overview.insightActiveScope", {
                  experts: insights.active_experts,
                  models: insights.active_models,
                })}
              </div>
            </div>

            <div className={INSIGHT_TILE_CLASS}>
              <div className={INSIGHT_TILE_LABEL_CLASS}>
                {t("tokenUsage.studio.overview.insightReasoning")}
              </div>
              <div className={INSIGHT_TILE_VAL_CLASS}>
                {insights.reasoning_share_percent.toFixed(1)}%
              </div>
              <div className={INSIGHT_TILE_META_CLASS}>
                {insights.top_reasoning_effort
                  ? `${
                      insights.top_reasoning_effort
                    } (${insights.top_reasoning_effort_percent.toFixed(0)}%)`
                  : formatCompactCount(insights.reasoning_tokens, locale)}
              </div>
            </div>

            <div className={INSIGHT_TILE_CLASS}>
              <div className={INSIGHT_TILE_LABEL_CLASS}>
                {t("tokenUsage.studio.overview.insightTools")}
              </div>
              <div className={INSIGHT_TILE_VAL_CLASS}>
                {formatExactCount(insights.total_tool_calls, locale)}
              </div>
              <div className={INSIGHT_TILE_META_CLASS}>
                {t("tokenUsage.studio.sessions.avgLatency")}{" "}
                {formatDurationMs(insights.avg_tool_duration_ms)}
              </div>
            </div>

            <div className={INSIGHT_TILE_CLASS}>
              <div className={INSIGHT_TILE_LABEL_CLASS}>
                {t("tokenUsage.studio.overview.insightAutoShare")}
              </div>
              <div className={INSIGHT_TILE_VAL_CLASS}>
                {(
                  insights.team_share_percent +
                  insights.cron_share_percent +
                  insights.background_share_percent
                ).toFixed(1)}
                %
              </div>
              <div className={INSIGHT_TILE_META_CLASS}>
                {t("tokenUsage.studio.overview.insightAutoDetail", {
                  team: insights.team_share_percent.toFixed(0),
                  cron: insights.cron_share_percent.toFixed(0),
                  bg: insights.background_share_percent.toFixed(0),
                })}
              </div>
            </div>
          </div>

          {insights.channel_shares.length > 0 && (
            <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-border pt-3">
              <span className="text-[11.5px] text-muted-foreground">
                {t("tokenUsage.studio.overview.channelMix")}
              </span>
              {insights.channel_shares.map((ch) => (
                <span key={ch.channel} className={CHANNEL_CHIP_CLASS}>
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
