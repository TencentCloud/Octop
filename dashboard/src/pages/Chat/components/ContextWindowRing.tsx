import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Popover, Spin, Drawer } from "antd";
import cx from "classnames";
import {
  octopThreadsApi,
  type ContextUsageBreakdown,
  type ContextUsageSegmentKey,
} from "../../../api/modules/octopThreads";
import { isPendingThread } from "../hooks/useSessions";
import { contextUsedPercent } from "../hooks/useChatContextWindow";
import styles from "../index.module.less";

const DEFAULT_MAX = 128_000;
const BREAKDOWN_CACHE_TTL_MS = 30_000;
const RING_RADIUS = 14.2;

const SEGMENT_COLORS: Record<ContextUsageSegmentKey, string> = {
  system_prompt: "#9ca3af",
  tool_definitions: "#c4b5fd",
  rules: "#86efac",
  skills: "#fbbf24",
  mcp: "#e879f9",
  subagent_definitions: "#3b82f6",
  conversation: "#22d3ee",
};

const DECISION_SAVED_COLOR = "#fb923c";

function formatTokenK(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${Math.round(n / 1_000)}k`;
  return String(n);
}

interface ContextWindowRingProps {
  usedTokens: number | null;
  /** No provider usage_metadata — ring/breakdown are local estimates. */
  usageEstimated?: boolean;
  maxTokens: number;
  agentId?: string | null;
  threadId?: string | null;
  selectedConnectors?: string[];
  isMobile?: boolean;
  /** Session total omitted by the decision filter. Same figure as 本会话累计. */
  decisionSaved?: number;
  isStreaming: boolean;
}

export default function ContextWindowRing({
  usedTokens,
  usageEstimated = false,
  maxTokens,
  agentId,
  threadId,
  selectedConnectors = [],
  isMobile = false,
  decisionSaved = 0,
  isStreaming,
}: ContextWindowRingProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [snapshot, setSnapshot] = useState<{
    key: string;
    hint: number;
    at: number;
    data: ContextUsageBreakdown;
  } | null>(null);
  const requestSeq = useRef(0);
  const activeTurn = useRef<{ key: string; hint: number } | null>(null);

  const max = maxTokens > 0 ? maxTokens : DEFAULT_MAX;
  const hintUsed = usedTokens ?? 0;
  const cacheKey = useMemo(
    () =>
      [
        agentId ?? "",
        threadId ?? "",
        String(max),
        selectedConnectors.join(","),
      ].join("|"),
    [agentId, threadId, max, selectedConnectors],
  );

  // /compact changes the snapshot without updating the last model call.
  // Compare the hint with its value at request time, not the compacted total.
  const cached =
    snapshot?.key === cacheKey && snapshot.hint === hintUsed ? snapshot : null;
  const breakdown = cached?.data;

  useEffect(() => {
    requestSeq.current += 1;
    setSnapshot(null);
    setLoading(false);
  }, [cacheKey, hintUsed]);

  const loadBreakdown = useCallback(
    async (reason: "open" | "turnEnd") => {
      if (!agentId || !threadId || isPendingThread(threadId)) return;
      if (
        reason === "open" &&
        cached &&
        Date.now() - cached.at < BREAKDOWN_CACHE_TTL_MS
      ) {
        return;
      }

      const seq = ++requestSeq.current;
      if (reason === "open") setLoading(true);
      const data = await octopThreadsApi
        .contextUsage(agentId, threadId, {
          maxTokens: max,
          inputTokens:
            !cached?.data.segments.length && hintUsed > 0
              ? hintUsed
              : undefined,
          mcpServers: selectedConnectors,
        })
        .catch(() => null);
      // Superseded failures must not clear a newer success or its loading state.
      if (seq !== requestSeq.current) return;
      setLoading(false);
      setSnapshot(
        data && data.used_tokens > 0
          ? { key: cacheKey, hint: hintUsed, at: Date.now(), data }
          : null,
      );
    },
    [agentId, threadId, max, selectedConnectors, cacheKey, hintUsed, cached],
  );

  useEffect(() => {
    if (isStreaming) {
      if (activeTurn.current?.key !== cacheKey) {
        activeTurn.current = { key: cacheKey, hint: hintUsed };
      }
      return;
    }
    const turn = activeTurn.current;
    activeTurn.current = null;
    // A normal turn already publishes fresh usage. Only fetch missing usage
    // or refresh the segments of an open panel, never a different thread.
    if (turn?.key === cacheKey && (turn.hint === hintUsed || open)) {
      void loadBreakdown("turnEnd");
    }
  }, [isStreaming, cacheKey, hintUsed, open, loadBreakdown]);

  const ringMax =
    breakdown && breakdown.max_tokens > 0 ? breakdown.max_tokens : max;
  const ringUsed = Math.min(breakdown?.used_tokens ?? hintUsed, ringMax);

  const { usedPct, strokeColor, dashOffset, circumference, isTripleDigit } =
    useMemo(() => {
      const usedRatio = ringMax > 0 ? Math.min(ringUsed / ringMax, 1) : 0;
      const usedPercent = contextUsedPercent(ringUsed, ringMax);
      const circ = 2 * Math.PI * RING_RADIUS;
      let color = "var(--fn-color-success, #22c55e)";
      if (usedRatio >= 0.8) {
        color = "var(--fn-color-danger, #ef4444)";
      } else if (usedRatio >= 0.5) {
        color = "var(--fn-color-warning, #eab308)";
      }
      return {
        usedPct: usedPercent,
        strokeColor: color,
        dashOffset: circ * (1 - usedRatio),
        circumference: circ,
        isTripleDigit: String(usedPercent).length >= 3,
      };
    }, [ringUsed, ringMax]);

  const tooltip = t("chat.contextWindow.tooltip", {
    used: formatTokenK(ringUsed),
    max: formatTokenK(ringMax),
    percent: usedPct,
  });

  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    if (next) {
      void loadBreakdown("open");
    }
  };

  const displayUsed = breakdown?.used_tokens ?? ringUsed;
  const segments: ContextUsageBreakdown["segments"] = breakdown?.segments.length
    ? breakdown.segments
    : displayUsed > 0
    ? [{ key: "conversation", tokens: displayUsed }]
    : [];
  const segmentTotal = segments.reduce((sum, item) => sum + item.tokens, 0);
  // The legend row matches 本会话累计. The snapshot field is only the latest
  // model call, which is much smaller once a turn has called the model again.
  const savedTokens =
    decisionSaved > 0 ? decisionSaved : breakdown?.decision_saved ?? 0;

  const popoverContent = (
    <div className={styles.contextUsagePanel}>
      <div className={styles.contextUsageTitle}>
        {t("chat.contextWindow.breakdownTitle")}
      </div>
      <div className={styles.contextUsageSubtitle}>
        {t("chat.contextWindow.breakdownPercent", { percent: usedPct })}
      </div>
      <div className={styles.contextUsageHint}>
        {usageEstimated
          ? t("chat.contextWindow.estimateHint")
          : t("chat.contextWindow.breakdownHint")}
      </div>
      {loading ? (
        <div className={styles.contextUsageLoading}>
          <Spin size="small" />
        </div>
      ) : (
        <>
          <div
            className={styles.contextUsageBar}
            role="img"
            aria-label={t("chat.contextWindow.breakdownTitle")}
          >
            {segmentTotal > 0 ? (
              segments.map((segment) => (
                <span
                  key={segment.key}
                  className={styles.contextUsageBarSegment}
                  style={{
                    // Provider input usage owns the total bar width. Segment
                    // estimates contribute only their relative composition.
                    flexGrow: (displayUsed * segment.tokens) / segmentTotal,
                    background: SEGMENT_COLORS[segment.key],
                  }}
                />
              ))
            ) : (
              <span
                className={styles.contextUsageBarSegment}
                style={{
                  flexGrow: displayUsed,
                  background: strokeColor,
                }}
              />
            )}
            <span
              className={styles.contextUsageBarRemainder}
              style={{ flexGrow: Math.max(ringMax - displayUsed, 0) }}
            />
          </div>
          <ul className={styles.contextUsageLegend}>
            {segments.map((segment) => (
              <li key={segment.key} className={styles.contextUsageLegendItem}>
                <span
                  className={styles.contextUsageLegendSwatch}
                  style={{ background: SEGMENT_COLORS[segment.key] }}
                />
                <span className={styles.contextUsageLegendLabel}>
                  {t(`chat.contextWindow.segments.${segment.key}`)}
                </span>
                <span className={styles.contextUsageLegendValue}>
                  ~{formatTokenK(segment.tokens)}
                </span>
              </li>
            ))}
            {segments.length === 0 && (
              <li className={styles.contextUsageLegendItem}>
                <span className={styles.contextUsageLegendLabel}>
                  {tooltip}
                </span>
              </li>
            )}
            {savedTokens > 0 ? (
              <li className={styles.contextUsageLegendItem}>
                <span
                  className={styles.contextUsageLegendSwatch}
                  style={{ background: DECISION_SAVED_COLOR }}
                />
                <span className={styles.contextUsageLegendLabel}>
                  {t("chat.contextWindow.decisionSaved")}
                </span>
                <span className={styles.contextUsageLegendValue}>
                  ~{formatTokenK(savedTokens)}
                </span>
              </li>
            ) : null}
          </ul>
        </>
      )}
    </div>
  );

  const ringInner = (
    <>
      <svg className={styles.contextRingSvg} viewBox="0 0 32 32" aria-hidden>
        <circle
          className={styles.contextRingTrack}
          cx="16"
          cy="16"
          r={RING_RADIUS}
          fill="none"
          strokeWidth="2.4"
        />
        <circle
          className={styles.contextRingProgress}
          cx="16"
          cy="16"
          r={RING_RADIUS}
          fill="none"
          strokeWidth="2.4"
          stroke={ringUsed > 0 ? strokeColor : "none"}
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
          strokeLinecap="round"
          transform="rotate(-90 16 16)"
        />
      </svg>
      <span
        className={cx(
          styles.contextRingLabel,
          isTripleDigit && styles.contextRingLabelCompact,
        )}
      >
        {usedPct}
      </span>
    </>
  );

  const ring = (
    <div
      className={styles.contextRingBtn}
      role="progressbar"
      aria-valuenow={usedPct}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={tooltip}
    >
      {ringInner}
    </div>
  );

  if (!agentId || !threadId) {
    return ring;
  }

  if (isMobile) {
    return (
      <>
        <button
          type="button"
          className={styles.contextRingBtn}
          onClick={() => handleOpenChange(true)}
          aria-label={tooltip}
        >
          {ringInner}
        </button>
        <Drawer
          open={open}
          onClose={() => handleOpenChange(false)}
          placement="bottom"
          height="auto"
          title={t("chat.contextWindow.breakdownTitle")}
          className={styles.mobilePickerDrawer}
          styles={{
            body: {
              padding: "12px 16px calc(16px + env(safe-area-inset-bottom))",
            },
          }}
          destroyOnHidden
        >
          {popoverContent}
        </Drawer>
      </>
    );
  }

  return (
    <Popover
      content={popoverContent}
      trigger="click"
      open={open}
      onOpenChange={handleOpenChange}
      placement="topRight"
      overlayClassName={styles.contextUsagePopover}
    >
      {ring}
    </Popover>
  );
}
