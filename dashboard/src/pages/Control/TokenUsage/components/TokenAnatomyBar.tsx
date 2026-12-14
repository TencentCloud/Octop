import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { UsageTotals } from "../../../../api/types/usage";
import { formatCompactCount, formatExactCount } from "../formatUsageCount";
import styles from "../index.module.less";

interface TokenAnatomyBarProps {
  totals: UsageTotals;
  locale: string;
  isDark: boolean;
}

interface AnatomySegment {
  key:
    | "cacheRead"
    | "uncachedInput"
    | "cacheWrite"
    | "regularOutput"
    | "reasoning";
  label: string;
  value: number;
  percent: number;
  color: string;
}

export function TokenAnatomyBar({
  totals,
  locale,
  isDark,
}: TokenAnatomyBarProps) {
  const { t } = useTranslation();
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);

  const segments = useMemo<AnatomySegment[]>(() => {
    const rawTotal =
      totals.cache_read_tokens +
      totals.uncached_input_tokens +
      totals.cache_write_tokens +
      totals.regular_output_tokens +
      totals.reasoning_tokens;
    const denom = rawTotal > 0 ? rawTotal : Math.max(totals.total_tokens, 1);

    const list: AnatomySegment[] = [
      {
        key: "cacheRead",
        label: t("tokenUsage.studio.anatomy.cacheRead"),
        value: totals.cache_read_tokens,
        percent: (totals.cache_read_tokens / denom) * 100,
        color: isDark ? "#34d399" : "#10b981",
      },
      {
        key: "uncachedInput",
        label: t("tokenUsage.studio.anatomy.uncachedInput"),
        value: totals.uncached_input_tokens,
        percent: (totals.uncached_input_tokens / denom) * 100,
        color: isDark ? "#60a5fa" : "#2563eb",
      },
      {
        key: "cacheWrite",
        label: t("tokenUsage.studio.anatomy.cacheWrite"),
        value: totals.cache_write_tokens,
        percent: (totals.cache_write_tokens / denom) * 100,
        color: isDark ? "#fbbf24" : "#f59e0b",
      },
      {
        key: "regularOutput",
        label: t("tokenUsage.studio.anatomy.regularOutput"),
        value: totals.regular_output_tokens,
        percent: (totals.regular_output_tokens / denom) * 100,
        color: isDark ? "#c084fc" : "#8b5cf6",
      },
      {
        key: "reasoning",
        label: t("tokenUsage.studio.anatomy.reasoning"),
        value: totals.reasoning_tokens,
        percent: (totals.reasoning_tokens / denom) * 100,
        color: isDark ? "#fb7185" : "#e11d48",
      },
    ];
    return list;
  }, [totals, t, isDark]);

  const activeSeg = segments.find((s) => s.key === hoveredKey) ?? null;
  const hasData = totals.total_tokens > 0;

  return (
    <div className={styles.surfaceCard}>
      <div className={styles.cardHeader}>
        <div>
          <h3 className={styles.cardTitle}>
            {t("tokenUsage.studio.anatomy.title")}
          </h3>
          <p className={styles.cardSub}>
            {t("tokenUsage.studio.anatomy.subtitle")}
          </p>
        </div>
        <div className={styles.anatomyHeaderRight}>
          {activeSeg ? (
            <span className={styles.anatomyHoverReadout}>
              <span
                className={styles.legendDot}
                style={{ backgroundColor: activeSeg.color }}
              />
              <span>{activeSeg.label}</span>
              <strong>{formatExactCount(activeSeg.value, locale)}</strong>
              <span className={styles.mutedText}>
                ({activeSeg.percent.toFixed(1)}%)
              </span>
            </span>
          ) : (
            <span className={styles.anatomyTotalBadge}>
              {t("tokenUsage.studio.anatomy.inputOutputRatio", {
                input: formatCompactCount(totals.input_tokens, locale),
                output: formatCompactCount(totals.output_tokens, locale),
              })}
            </span>
          )}
        </div>
      </div>

      <div
        className={styles.anatomyBarTrack}
        onMouseLeave={() => setHoveredKey(null)}
        role="img"
        aria-label={t("tokenUsage.studio.anatomy.title")}
      >
        {hasData ? (
          segments
            .filter((seg) => seg.value > 0)
            .map((seg) => {
              const dimmed = hoveredKey !== null && hoveredKey !== seg.key;
              return (
                <div
                  key={seg.key}
                  className={styles.anatomySegment}
                  style={{
                    width: `${Math.max(seg.percent, 0.8)}%`,
                    backgroundColor: seg.color,
                    opacity: dimmed ? 0.32 : 1,
                  }}
                  onMouseEnter={() => setHoveredKey(seg.key)}
                  title={`${seg.label}: ${formatExactCount(
                    seg.value,
                    locale,
                  )} (${seg.percent.toFixed(1)}%)`}
                />
              );
            })
        ) : (
          <div className={styles.anatomyEmptyBar} />
        )}
      </div>

      <div className={styles.anatomyLegendGrid}>
        {segments.map((seg) => {
          const isHovered = hoveredKey === seg.key;
          return (
            <div
              key={seg.key}
              className={`${styles.anatomyLegendItem} ${
                isHovered ? styles.anatomyLegendActive : ""
              }`}
              onMouseEnter={() => setHoveredKey(seg.key)}
              onMouseLeave={() => setHoveredKey(null)}
            >
              <div className={styles.anatomyLegendTop}>
                <span
                  className={styles.legendDot}
                  style={{ backgroundColor: seg.color }}
                />
                <span className={styles.anatomyLegendLabel}>{seg.label}</span>
              </div>
              <div className={styles.anatomyLegendValRow}>
                <span className={styles.anatomyLegendVal}>
                  {formatCompactCount(seg.value, locale)}
                </span>
                <span className={styles.anatomyLegendPct}>
                  {hasData ? `${seg.percent.toFixed(1)}%` : "0%"}
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
