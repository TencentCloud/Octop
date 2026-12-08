import { useMemo, useState } from "react";
import { Empty } from "@/ui";
import { cn } from "@octop/ui";
import { Layers } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { UsageContextResponse } from "../../../../api/types/usage";
import { useServerTimezone } from "../../../../hooks/useServerTimezone";
import { formatServerDateTimeSeconds } from "../../../../utils/formatMessageTime";
import { formatCompactCount } from "../formatUsageCount";
import {
  CARD_HEADER_CLASS,
  CARD_SUB_CLASS,
  CARD_TITLE_CLASS,
  CELL_FLEX_CLASS,
  DELETED_TAG_CLASS,
  EMPTY_TABLE_BOX_CLASS,
  INLINE_ICON_CLASS,
  LEGEND_DOT_CLASS,
  MONO_MUTED_CLASS,
  MONO_NUM_CLASS,
  MUTED_TINY_CLASS,
  SESSION_FALLBACK_TITLE_CLASS,
  SURFACE_CARD_CLASS,
  THREAD_SHORT_TAG_CLASS,
  VIEW_STACK_CLASS,
} from "../tokenUsageStyles";
import { shortThreadTag } from "../utils/chartMath";
import { ContextSparkline } from "./ContextSparkline";
import { HealthScoreRing } from "./HealthScoreRing";

const METRIC_MINI_LABEL_CLASS = "text-[11px] text-muted-foreground";
const METRIC_MINI_VAL_CLASS =
  "text-[13px] font-semibold text-foreground tabular-nums";
const FILTER_PILL_BASE_CLASS =
  "cursor-pointer rounded-full border px-[9px] py-[3px] text-[11.5px] transition-all duration-[120ms]";
const FILTER_PILL_ACTIVE_CLASS =
  "border-primary bg-primary text-primary-foreground";
const FILTER_PILL_INACTIVE_CLASS =
  "border-border bg-muted text-muted-foreground hover:text-foreground";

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
      <div className={SURFACE_CARD_CLASS}>
        <div className={EMPTY_TABLE_BOX_CLASS}>
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={t("tokenUsage.noRecordsInRange")}
          />
        </div>
      </div>
    );
  }

  return (
    <div className={VIEW_STACK_CLASS}>
      {/* Auto diagnostic insight banner — clean per-row amber dot layout, scales cleanly to multiple lines */}
      {data.insights.length > 0 && (
        <div
          className="rounded-[10px] border border-warning/35 border-l-[3px] border-l-warning bg-warning/10 px-3.5 py-2.5 text-foreground"
          role="status"
        >
          <div className="flex flex-col text-[12.5px]">
            {data.insights.map((ins) => (
              <div
                key={`${ins.agent_id}-${ins.kind}`}
                className="flex items-baseline gap-2 py-1 leading-[1.55] [&+&]:mt-0.5 [&+&]:border-t [&+&]:border-t-[color:color-mix(in_srgb,var(--warning)_20%,transparent)] [&+&]:pt-1.5"
              >
                <span
                  className="size-1.5 shrink-0 -translate-y-px rounded-full bg-warning"
                  aria-hidden="true"
                />
                <span className="min-w-0">
                  <span className="font-semibold text-foreground">
                    {ins.agent_name}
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
      <div className={SURFACE_CARD_CLASS}>
        <div className={CARD_HEADER_CLASS}>
          <div>
            <h3 className={CARD_TITLE_CLASS}>
              <Layers size={14} className={INLINE_ICON_CLASS} />
              {t("tokenUsage.studio.context.expertsTitle")}
            </h3>
            <p className={CARD_SUB_CLASS}>
              {t("tokenUsage.studio.context.expertsSub")}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3.5 min-[1680px]:grid-cols-3 max-[840px]:grid-cols-1">
          {data.experts.map((exp) => (
            <div
              key={exp.agent_id}
              className="flex flex-col gap-3 rounded-[10px] border border-border bg-muted px-4 py-3.5"
            >
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-sm font-semibold text-foreground">
                      {exp.agent_name}
                    </span>
                    {exp.deleted && (
                      <span className={DELETED_TAG_CLASS}>
                        {t("tokenUsage.studio.deletedBadge")}
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 truncate text-[11.5px] text-muted-foreground">
                    {exp.primary_model} ·{" "}
                    {t("tokenUsage.turnsCount", { count: exp.turns })}
                  </div>
                </div>
                <HealthScoreRing score={exp.score} grade={exp.grade} />
              </div>

              {/* 4 Sub-score bars */}
              <div className="grid grid-cols-2 gap-x-3.5 gap-y-2">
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
                  <div key={sub.key} className="flex flex-col gap-1">
                    <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                      <span>
                        {t(`tokenUsage.studio.context.sub.${sub.key}`)}
                      </span>
                      <span className={MONO_NUM_CLASS}>
                        {sub.val}/{sub.max}
                      </span>
                    </div>
                    <div className="h-1 overflow-hidden rounded-full bg-card">
                      <div
                        className="h-full rounded-full bg-primary"
                        style={{
                          width: `${Math.min(100, (sub.val / sub.max) * 100)}%`,
                        }}
                      />
                    </div>
                  </div>
                ))}
              </div>

              {/* 6-metric grid */}
              <div className="grid grid-cols-3 gap-2 border-t border-border pt-2">
                <div>
                  <span className={METRIC_MINI_LABEL_CLASS}>
                    {t("tokenUsage.studio.context.typicalInput")}
                  </span>
                  <div className={METRIC_MINI_VAL_CLASS}>
                    {formatCompactCount(exp.typical_input, locale)}
                  </div>
                </div>
                <div>
                  <span className={METRIC_MINI_LABEL_CLASS}>
                    {t("tokenUsage.studio.context.peakInput")}
                  </span>
                  <div className={METRIC_MINI_VAL_CLASS}>
                    {formatCompactCount(exp.peak_input, locale)}
                  </div>
                </div>
                <div>
                  <span className={METRIC_MINI_LABEL_CLASS}>
                    {t("tokenUsage.studio.context.startInput")}
                  </span>
                  <div className={METRIC_MINI_VAL_CLASS}>
                    {formatCompactCount(exp.start_input, locale)}
                  </div>
                </div>
                <div>
                  <span className={METRIC_MINI_LABEL_CLASS}>
                    {t("tokenUsage.studio.context.avgGrowth")}
                  </span>
                  <div className={METRIC_MINI_VAL_CLASS}>
                    +{formatCompactCount(exp.avg_growth, locale)}
                  </div>
                </div>
                <div>
                  <span className={METRIC_MINI_LABEL_CLASS}>
                    {t("tokenUsage.cacheHit")}
                  </span>
                  <div className={METRIC_MINI_VAL_CLASS}>
                    {exp.cache_hit_percent.toFixed(1)}%
                  </div>
                </div>
                <div>
                  <span className={METRIC_MINI_LABEL_CLASS}>
                    {t("tokenUsage.studio.context.windowLimit")}
                  </span>
                  <div className={METRIC_MINI_VAL_CLASS}>
                    {formatCompactCount(exp.context_window, locale)}
                    {exp.window_estimated ? "*" : ""}
                  </div>
                </div>
              </div>

              {/* Context composition bar (grounded in trajectory_events, gracefully omitted if no samples) */}
              {exp.composition.length > 0 && (
                <div className="flex flex-col gap-1.5">
                  <div className="flex h-[7px] gap-px overflow-hidden rounded-full bg-card">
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
                  <div className="flex flex-wrap gap-x-2.5 gap-y-1 text-[11px] text-muted-foreground">
                    {exp.composition.map((part) => (
                      <span
                        key={part.key}
                        className="inline-flex items-center gap-1 whitespace-nowrap"
                      >
                        <span
                          className={LEGEND_DOT_CLASS}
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
                <div className="flex flex-wrap gap-1.5">
                  {exp.tags.map((tag) => (
                    <span
                      key={tag.key}
                      className={cn(
                        "rounded-full px-2 py-0.5 text-[11px] font-medium",
                        tag.tone === "good"
                          ? "bg-success/10 text-success"
                          : tag.tone === "warn"
                          ? "bg-warning/10 text-warning"
                          : "border border-border bg-card text-muted-foreground",
                      )}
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
      <div className={SURFACE_CARD_CLASS}>
        <div className={CARD_HEADER_CLASS}>
          <div>
            <h3 className={CARD_TITLE_CLASS}>
              {t("tokenUsage.studio.context.watermarksTitle")}
            </h3>
            <p className={CARD_SUB_CLASS}>
              {t("tokenUsage.studio.context.watermarksSub")}
            </p>
          </div>
          {data.experts.length > 1 && (
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                className={cn(
                  FILTER_PILL_BASE_CLASS,
                  selectedExpertId === "all"
                    ? FILTER_PILL_ACTIVE_CLASS
                    : FILTER_PILL_INACTIVE_CLASS,
                )}
                onClick={() => setSelectedExpertId("all")}
              >
                {t("tokenUsage.allExperts")}
              </button>
              {data.experts.slice(0, 6).map((exp) => (
                <button
                  key={exp.agent_id}
                  type="button"
                  className={cn(
                    FILTER_PILL_BASE_CLASS,
                    selectedExpertId === exp.agent_id
                      ? FILTER_PILL_ACTIVE_CLASS
                      : FILTER_PILL_INACTIVE_CLASS,
                  )}
                  onClick={() => setSelectedExpertId(exp.agent_id)}
                >
                  {exp.agent_name}
                </button>
              ))}
            </div>
          )}
        </div>

        {filteredSessions.length === 0 ? (
          <div className={EMPTY_TABLE_BOX_CLASS}>
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description={t("tokenUsage.noRecordsInRange")}
            />
          </div>
        ) : (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,290px),1fr))] gap-3">
            {filteredSessions.map((sess) => (
              <div
                key={sess.thread_id}
                className="flex flex-col gap-2 rounded-[10px] border border-border bg-muted px-[13px] py-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    {sess.title ? (
                      <div
                        className="truncate text-[12.5px] font-semibold text-foreground"
                        title={sess.title}
                      >
                        {sess.title}
                      </div>
                    ) : (
                      <div
                        className={CELL_FLEX_CLASS}
                        title={`${
                          sess.thread_deleted
                            ? t("tokenUsage.studio.sessions.deletedSession")
                            : t("tokenUsage.studio.sessions.untitledSession")
                        } (${sess.thread_id})`}
                      >
                        <span
                          className={cn(
                            "truncate text-[12.5px] font-semibold",
                            SESSION_FALLBACK_TITLE_CLASS,
                          )}
                        >
                          {sess.thread_deleted
                            ? t("tokenUsage.studio.sessions.deletedSession")
                            : t("tokenUsage.studio.sessions.untitledSession")}
                        </span>
                        <span className={THREAD_SHORT_TAG_CLASS}>
                          {shortThreadTag(sess.thread_id)}
                        </span>
                      </div>
                    )}
                    <div className="mt-0.5 flex flex-wrap gap-1 text-[11px] text-muted-foreground">
                      <span>{sess.agent_name}</span>
                      <span>·</span>
                      <span>
                        {t("tokenUsage.turnsCount", { count: sess.turns })}
                      </span>
                      {sess.compactions > 0 && (
                        <>
                          <span>·</span>
                          <span className="font-semibold text-success">
                            {t("tokenUsage.studio.context.compactionCount", {
                              count: sess.compactions,
                            })}
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-col items-end">
                    <span
                      className={cn(
                        "text-sm font-bold tabular-nums",
                        sess.peak_percent >= 80
                          ? "text-warning"
                          : "text-foreground",
                      )}
                    >
                      {sess.peak_percent.toFixed(0)}%
                    </span>
                    <span className={MUTED_TINY_CLASS}>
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

                <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                  <span className={MONO_MUTED_CLASS}>{sess.model}</span>
                  <span className={MONO_MUTED_CLASS}>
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
