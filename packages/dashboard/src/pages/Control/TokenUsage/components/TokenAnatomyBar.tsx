import { useMemo, useState } from "react";
import { cn } from "@octop/ui";
import { useTranslation } from "react-i18next";
import type { UsageTotals } from "../../../../api/types/usage";
import { formatCompactCount, formatExactCount } from "../formatUsageCount";
import {
  CARD_HEADER_CLASS,
  CARD_SUB_CLASS,
  CARD_TITLE_CLASS,
  LEGEND_DOT_CLASS,
  SURFACE_CARD_CLASS,
} from "../tokenUsageStyles";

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
    <div className={SURFACE_CARD_CLASS}>
      <div className={CARD_HEADER_CLASS}>
        <div>
          <h3 className={CARD_TITLE_CLASS}>
            {t("tokenUsage.studio.anatomy.title")}
          </h3>
          <p className={CARD_SUB_CLASS}>
            {t("tokenUsage.studio.anatomy.subtitle")}
          </p>
        </div>
        <div className="flex items-center">
          {activeSeg ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-muted px-2.5 py-[3px] text-xs text-foreground tabular-nums">
              <span
                className={LEGEND_DOT_CLASS}
                style={{ backgroundColor: activeSeg.color }}
              />
              <span>{activeSeg.label}</span>
              <strong>{formatExactCount(activeSeg.value, locale)}</strong>
              <span className="text-muted-foreground">
                ({activeSeg.percent.toFixed(1)}%)
              </span>
            </span>
          ) : (
            <span className="rounded-full bg-muted px-2.5 py-[3px] text-xs text-muted-foreground tabular-nums">
              {t("tokenUsage.studio.anatomy.inputOutputRatio", {
                input: formatCompactCount(totals.input_tokens, locale),
                output: formatCompactCount(totals.output_tokens, locale),
              })}
            </span>
          )}
        </div>
      </div>

      <div
        className="mb-3.5 flex h-2.5 gap-0.5 overflow-hidden rounded-full bg-muted"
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
                  className="h-full cursor-pointer transition-opacity duration-[120ms]"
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
          <div className="size-full bg-muted" />
        )}
      </div>

      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,155px),1fr))] gap-2.5">
        {segments.map((seg) => {
          const isHovered = hoveredKey === seg.key;
          return (
            <div
              key={seg.key}
              className={cn(
                "cursor-default rounded-lg border px-2.5 py-2 transition-[border-color,background] duration-[120ms]",
                isHovered
                  ? "border-border bg-card"
                  : "border-transparent bg-muted",
              )}
              onMouseEnter={() => setHoveredKey(seg.key)}
              onMouseLeave={() => setHoveredKey(null)}
            >
              <div className="mb-1 flex items-center gap-1.5">
                <span
                  className={LEGEND_DOT_CLASS}
                  style={{ backgroundColor: seg.color }}
                />
                <span className="truncate text-[11px] text-muted-foreground">
                  {seg.label}
                </span>
              </div>
              <div className="flex items-baseline justify-between gap-1.5">
                <span className="text-sm font-semibold text-foreground tabular-nums">
                  {formatCompactCount(seg.value, locale)}
                </span>
                <span className="text-[11px] text-muted-foreground tabular-nums">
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
