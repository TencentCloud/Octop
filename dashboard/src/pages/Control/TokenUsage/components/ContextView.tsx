import { useMemo, useState } from "react";
import { Empty } from "antd";
import { Layers } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { UsageContextResponse } from "../../../../api/types/usage";
import { useServerTimezone } from "../../../../hooks/useServerTimezone";
import { formatServerDateTimeSeconds } from "../../../../utils/formatMessageTime";
import { formatCompactCount } from "../formatUsageCount";
import { shortThreadTag } from "../utils/chartMath";
import { formatExpertLabel } from "../utils/expertLabel";
import { ContextSparkline } from "./ContextSparkline";
import { HealthScoreRing } from "./HealthScoreRing";
import styles from "../index.module.less";

interface ContextViewProps {
  data: UsageContextResponse;
  brandColor: string;
  isDark: boolean;
  locale: string;
}

const COMP_COLORS: Record<string, string> = {
  system: "#6366f1",
  tools: "#f59e0b",
  memory: "#10b981",
  tool_results: "#ec4899",
  conversation: "#3b82f6",
};

export function ContextView({
  data,
  brandColor,
  isDark,
  locale,
}: ContextViewProps) {
  const { t } = useTranslation();
  const serverTimezone = useServerTimezone();
  const [selectedExpertId, setSelectedExpertId] = useState<string>("all");

  const filteredSessions = useMemo(() => {
    if (selectedExpertId === "all") return data.sessions;
    return data.sessions.filter((s) => s.agent_id === selectedExpertId);
  }, [data.sessions, selectedExpertId]);

  if (data.experts.length === 0 && data.sessions.length === 0) {
    return (
      <div className={styles.surfaceCard}>
        <div className={styles.emptyTableBox}>
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={t("tokenUsage.noRecordsInRange")}
          />
        </div>
      </div>
    );
  }

  return (
    <div className={styles.viewStack}>
      {/* Auto diagnostic insight banner — clean per-row amber dot layout, scales cleanly to multiple lines */}
      {data.insights.length > 0 && (
        <div className={styles.contextInsightBanner} role="status">
          <div className={styles.insightBannerList}>
            {data.insights.map((ins) => (
              <div
                key={`${ins.agent_id}-${ins.kind}`}
                className={styles.insightBannerItem}
              >
                <span className={styles.insightWarnDot} aria-hidden="true" />
                <span className={styles.insightBannerText}>
                  <span className={styles.insightAgentBadge}>
                    {formatExpertLabel(ins.agent_name, ins.agent_id)}
                  </span>{" "}
                  {ins.kind === "heavy_start"
                    ? t("tokenUsage.studio.context.insightHeavyStart", {
                        start: formatCompactCount(ins.start_input, locale),
                        window: formatCompactCount(ins.context_window, locale),
                      })
                    : t("tokenUsage.studio.context.insightLowCache", {
                        hit: ins.cache_hit_percent.toFixed(1),
                        score: ins.score,
                      })}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Expert Context Health Grid */}
      <div className={styles.surfaceCard}>
        <div className={styles.cardHeader}>
          <div>
            <h3 className={styles.cardTitle}>
              <Layers size={14} className={styles.inlineIcon} />
              {t("tokenUsage.studio.context.expertsTitle")}
            </h3>
            <p className={styles.cardSub}>
              {t("tokenUsage.studio.context.expertsSub")}
            </p>
          </div>
        </div>

        <div className={styles.expertHealthGrid}>
          {data.experts.map((exp) => (
            <div key={exp.agent_id} className={styles.expertHealthCard}>
              <div className={styles.expertHealthHead}>
                <div className={styles.expertHealthTitleWrap}>
                  <div className={styles.expertNameRow}>
                    <span className={styles.expertNameStrong}>
                      {formatExpertLabel(exp.agent_name, exp.agent_id)}
                    </span>
                    {exp.deleted && (
                      <span className={styles.deletedTag}>
                        {t("tokenUsage.studio.deletedBadge")}
                      </span>
                    )}
                  </div>
                  <div className={styles.expertModelSub}>
                    {exp.primary_model} ·{" "}
                    {t("tokenUsage.turnsCount", { count: exp.turns })}
                  </div>
                </div>
                <HealthScoreRing score={exp.score} grade={exp.grade} />
              </div>

              {/* 4 Sub-score bars */}
              <div className={styles.subScoreGrid}>
                {(
                  [
                    { key: "cache", val: exp.sub_scores.cache, max: 35 },
                    {
                      key: "lean_start",
                      val: exp.sub_scores.lean_start,
                      max: 25,
                    },
                    { key: "growth", val: exp.sub_scores.growth, max: 20 },
                    { key: "headroom", val: exp.sub_scores.headroom, max: 20 },
                  ] as const
                ).map((sub) => (
                  <div key={sub.key} className={styles.subScoreItem}>
                    <div className={styles.subScoreLabelRow}>
                      <span>
                        {t(`tokenUsage.studio.context.sub.${sub.key}`)}
                      </span>
                      <span className={styles.monoNum}>
                        {sub.val}/{sub.max}
                      </span>
                    </div>
                    <div className={styles.subScoreTrack}>
                      <div
                        className={styles.subScoreFill}
                        style={{
                          width: `${Math.min(100, (sub.val / sub.max) * 100)}%`,
                        }}
                      />
                    </div>
                  </div>
                ))}
              </div>

              {/* 6-metric grid */}
              <div className={styles.contextMetricGrid}>
                <div>
                  <span className={styles.metricMiniLabel}>
                    {t("tokenUsage.studio.context.typicalInput")}
                  </span>
                  <div className={styles.metricMiniVal}>
                    {formatCompactCount(exp.typical_input, locale)}
                  </div>
                </div>
                <div>
                  <span className={styles.metricMiniLabel}>
                    {t("tokenUsage.studio.context.peakInput")}
                  </span>
                  <div className={styles.metricMiniVal}>
                    {formatCompactCount(exp.peak_input, locale)}
                  </div>
                </div>
                <div>
                  <span className={styles.metricMiniLabel}>
                    {t("tokenUsage.studio.context.startInput")}
                  </span>
                  <div className={styles.metricMiniVal}>
                    {formatCompactCount(exp.start_input, locale)}
                  </div>
                </div>
                <div>
                  <span className={styles.metricMiniLabel}>
                    {t("tokenUsage.studio.context.avgGrowth")}
                  </span>
                  <div className={styles.metricMiniVal}>
                    +{formatCompactCount(exp.avg_growth, locale)}
                  </div>
                </div>
                <div>
                  <span className={styles.metricMiniLabel}>
                    {t("tokenUsage.cacheHit")}
                  </span>
                  <div className={styles.metricMiniVal}>
                    {exp.cache_hit_percent.toFixed(1)}%
                  </div>
                </div>
                <div>
                  <span className={styles.metricMiniLabel}>
                    {t("tokenUsage.studio.context.windowLimit")}
                  </span>
                  <div className={styles.metricMiniVal}>
                    {formatCompactCount(exp.context_window, locale)}
                    {exp.window_estimated ? "*" : ""}
                  </div>
                </div>
              </div>

              {/* Context composition bar (grounded in trajectory_events, gracefully omitted if no samples) */}
              {exp.composition.length > 0 && (
                <div className={styles.compositionBox}>
                  <div className={styles.compositionBar}>
                    {exp.composition.map((part) => (
                      <div
                        key={part.key}
                        style={{
                          width: `${Math.max(part.percent, 1)}%`,
                          backgroundColor: COMP_COLORS[part.key] || "#64748b",
                        }}
                        title={`${t(
                          `tokenUsage.studio.context.comp.${part.key}`,
                        )}: ${part.percent.toFixed(1)}%`}
                      />
                    ))}
                  </div>
                  <div className={styles.compositionLegend}>
                    {exp.composition.map((part) => (
                      <span
                        key={part.key}
                        className={styles.compositionLegendItem}
                      >
                        <span
                          className={styles.legendDot}
                          style={{
                            backgroundColor: COMP_COLORS[part.key] || "#64748b",
                          }}
                        />
                        {t(`tokenUsage.studio.context.comp.${part.key}`)}{" "}
                        {part.percent.toFixed(0)}%
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {/* Diagnostic tags */}
              {exp.tags.length > 0 && (
                <div className={styles.contextTagRow}>
                  {exp.tags.map((tag) => (
                    <span
                      key={tag.key}
                      className={
                        tag.tone === "good"
                          ? styles.ctxTagGood
                          : tag.tone === "warn"
                          ? styles.ctxTagWarn
                          : styles.ctxTagNeutral
                      }
                    >
                      {t(`tokenUsage.studio.context.tag.${tag.key}`, {
                        value: tag.value,
                      })}
                    </span>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Session Context Watermark & Sawtooth Compaction Sparklines */}
      <div className={styles.surfaceCard}>
        <div className={styles.cardHeader}>
          <div>
            <h3 className={styles.cardTitle}>
              {t("tokenUsage.studio.context.watermarksTitle")}
            </h3>
            <p className={styles.cardSub}>
              {t("tokenUsage.studio.context.watermarksSub")}
            </p>
          </div>
          {data.experts.length > 1 && (
            <div className={styles.expertFilterPills}>
              <button
                type="button"
                className={`${styles.filterPill} ${
                  selectedExpertId === "all" ? styles.filterPillActive : ""
                }`}
                onClick={() => setSelectedExpertId("all")}
              >
                {t("tokenUsage.allExperts")}
              </button>
              {data.experts.slice(0, 6).map((exp) => (
                <button
                  key={exp.agent_id}
                  type="button"
                  className={`${styles.filterPill} ${
                    selectedExpertId === exp.agent_id
                      ? styles.filterPillActive
                      : ""
                  }`}
                  onClick={() => setSelectedExpertId(exp.agent_id)}
                >
                  {formatExpertLabel(exp.agent_name, exp.agent_id)}
                </button>
              ))}
            </div>
          )}
        </div>

        {filteredSessions.length === 0 ? (
          <div className={styles.emptyTableBox}>
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description={t("tokenUsage.noRecordsInRange")}
            />
          </div>
        ) : (
          <div className={styles.watermarkGrid}>
            {filteredSessions.map((sess) => (
              <div key={sess.thread_id} className={styles.watermarkCard}>
                <div className={styles.watermarkCardTop}>
                  <div className={styles.watermarkTitleWrap}>
                    {sess.title ? (
                      <div className={styles.watermarkTitle} title={sess.title}>
                        {sess.title}
                      </div>
                    ) : (
                      <div
                        className={styles.cellFlex}
                        title={`${
                          sess.thread_deleted
                            ? t("tokenUsage.studio.sessions.deletedSession")
                            : t("tokenUsage.studio.sessions.untitledSession")
                        } (${sess.thread_id})`}
                      >
                        <span
                          className={`${styles.watermarkTitle} ${styles.sessionFallbackTitle}`}
                        >
                          {sess.thread_deleted
                            ? t("tokenUsage.studio.sessions.deletedSession")
                            : t("tokenUsage.studio.sessions.untitledSession")}
                        </span>
                        <span className={styles.threadShortTag}>
                          {shortThreadTag(sess.thread_id)}
                        </span>
                      </div>
                    )}
                    <div className={styles.watermarkMeta}>
                      <span>
                        {formatExpertLabel(sess.agent_name, sess.agent_id)}
                      </span>
                      <span>·</span>
                      <span>
                        {t("tokenUsage.turnsCount", { count: sess.turns })}
                      </span>
                      {sess.compactions > 0 && (
                        <>
                          <span>·</span>
                          <span className={styles.toneGood}>
                            {t("tokenUsage.studio.context.compactionCount", {
                              count: sess.compactions,
                            })}
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                  <div className={styles.watermarkPeakBox}>
                    <span
                      className={
                        sess.peak_percent >= 80
                          ? styles.peakWarn
                          : styles.peakNormal
                      }
                    >
                      {sess.peak_percent.toFixed(0)}%
                    </span>
                    <span className={styles.mutedTiny}>
                      {t("tokenUsage.studio.context.peakLabel")}
                    </span>
                  </div>
                </div>

                <ContextSparkline
                  points={sess.points}
                  compactionIndices={sess.compaction_indices}
                  brandColor={brandColor}
                  isDark={isDark}
                />

                <div className={styles.watermarkFoot}>
                  <span className={styles.monoMuted}>{sess.model}</span>
                  <span className={styles.monoMuted}>
                    {formatServerDateTimeSeconds(
                      sess.last_active * 1000,
                      serverTimezone,
                    )}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
