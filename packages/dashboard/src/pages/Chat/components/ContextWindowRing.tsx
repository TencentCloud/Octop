import { sumBy } from "es-toolkit";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Popover,
  Spin,
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  cn,
  useCommittedRef,
} from "@octop/ui";
import { Archive } from "lucide-react";
import {
  octopThreadsApi,
  type ContextUsageBreakdown,
  type ContextUsageSegmentKey,
} from "@/api/modules/octopThreads";
import { isPendingThread } from "../hooks/useSessions";
import { contextUsedPercent } from "../hooks/useChatContextWindow";
import { formatCompactTokens } from "../utils/formatTokens";

const RING_BTN_CLASS =
  "relative inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-[8px] border border-transparent bg-transparent p-0 outline-none hover:bg-accent focus-visible:outline-2 focus-visible:outline-(--focus-accent) focus-visible:outline-offset-2";

const DEFAULT_MAX = 128_000;
const BREAKDOWN_CACHE_TTL_MS = 30_000;
const RING_RADIUS = 14.2;
const INLINE_RING_RADIUS = 6.5;
const INLINE_RING_BTN_CLASS =
  "inline-flex h-6 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border-0 bg-transparent px-1.5 text-xs text-muted-foreground tabular-nums transition-colors hover:bg-background/70 hover:text-foreground focus-visible:outline-2 focus-visible:outline-(--focus-accent) focus-visible:outline-offset-2 @max-[220px]/composer-footer:gap-0 @max-[220px]/composer-footer:px-1";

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
  /** Trigger manual `/compact` from the popover footer. */
  onCompact?: () => void;
  /** Disable the compact button while streaming or composer is disabled. */
  compactDisabled?: boolean;
  /** Render a compact hollow ring with an inline percentage label. */
  showPercentLabel?: boolean;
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
  onCompact,
  compactDisabled = false,
  showPercentLabel = false,
}: ContextWindowRingProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [breakdown, setBreakdown] = useState<ContextUsageBreakdown | null>(
    null,
  );
  const cacheRef = useRef<{
    key: string;
    at: number;
    data: ContextUsageBreakdown;
  } | null>(null);
  // Stream hint — kept in a ref so prefetch does not re-fire on every token tick.
  const hintUsedRef = useCommittedRef(usedTokens ?? 0);
  // Remember the stream hint at the moment the last breakdown was fetched so a
  // post-/compact shrink_snapshot (which emits no stream usage chunk) can lower
  // the ring instead of being masked by the stale pre-compact hintUsed.
  const hintAtFetchRef = useRef<number | null>(null);
  const prevCompactDisabledRef = useRef(compactDisabled);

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

  const loadBreakdown = useCallback(
    async (opts?: { silent?: boolean; force?: boolean }) => {
      if (!agentId || !threadId || isPendingThread(threadId)) return;
      const cached = cacheRef.current;
      const hint = hintUsedRef.current;
      // A new model call moves the live total. The 30s cache would otherwise
      // keep the previous request's decision savings on screen.
      const hintMoved =
        hint > 0 &&
        (cached?.data.used_tokens ?? 0) > 0 &&
        Math.abs(hint - (cached?.data.used_tokens ?? 0)) >= 64;
      if (
        !opts?.force &&
        !hintMoved &&
        cached &&
        cached.key === cacheKey &&
        Date.now() - cached.at < BREAKDOWN_CACHE_TTL_MS
      ) {
        setBreakdown(cached.data);
        return;
      }
      if (!opts?.silent) setLoading(true);
      try {
        // Prefer a pure harness snapshot. Pass stream hint only as a fallback
        // when we do not already have a segmented breakdown cached.
        const haveSegments =
          cached?.key === cacheKey &&
          (cached.data.segments?.length ?? 0) > 0 &&
          cached.data.used_tokens > 0;
        const data = await octopThreadsApi.contextUsage(agentId, threadId, {
          maxTokens: max,
          inputTokens: !haveSegments && hint > 0 ? hint : undefined,
          mcpServers: selectedConnectors,
        });
        if (data.used_tokens > 0) {
          hintAtFetchRef.current = hint;
          cacheRef.current = { key: cacheKey, at: Date.now(), data };
          setBreakdown(data);
        } else {
          // Empty harness snapshot (old threads) must not pin the ring at 0%.
          hintAtFetchRef.current = null;
          cacheRef.current = null;
          setBreakdown(null);
        }
      } catch {
        if (!opts?.silent) setBreakdown(null);
      } finally {
        if (!opts?.silent) setLoading(false);
      }
    },
    [agentId, threadId, max, selectedConnectors, cacheKey, hintUsedRef],
  );

  // Reset detail cache on thread/filter changes. The ring itself keeps growing
  // from the live/persisted token hint and never needs a checkpoint read.
  useEffect(() => {
    setBreakdown(null);
    cacheRef.current = null;
    hintAtFetchRef.current = null;
  }, [cacheKey]);

  // Refresh the server snapshot when a turn finishes (e.g. /compact completes
  // without emitting a stream usage chunk).
  useEffect(() => {
    const wasBusy = prevCompactDisabledRef.current;
    prevCompactDisabledRef.current = compactDisabled;
    if (wasBusy && !compactDisabled) {
      void loadBreakdown({ silent: true, force: true });
    }
  }, [compactDisabled, loadBreakdown]);

  const ringUsed = useMemo(() => {
    if (
      breakdown &&
      breakdown.used_tokens > 0 &&
      (hintUsed === 0 || hintUsed === hintAtFetchRef.current)
    ) {
      return Math.min(breakdown.used_tokens, max);
    }
    if (hintUsed > 0) return Math.min(hintUsed, max);
    if (breakdown && breakdown.used_tokens > 0) {
      return Math.min(breakdown.used_tokens, max);
    }
    // Until prefetch returns, show last-call hint (capped so a stale
    // turn-sum cannot flash a full ring).
    return 0;
  }, [breakdown, hintUsed, max]);

  const ringMax = max;

  const {
    usedPct,
    strokeColor,
    dashOffset,
    circumference,
    inlineDashOffset,
    inlineCircumference,
    isTripleDigit,
  } = useMemo(() => {
    const usedRatio = ringMax > 0 ? Math.min(ringUsed / ringMax, 1) : 0;
    const usedPercent = contextUsedPercent(ringUsed, ringMax);
    const circ = 2 * Math.PI * RING_RADIUS;
    const inlineCirc = 2 * Math.PI * INLINE_RING_RADIUS;
    let color = "var(--success)";
    if (usedRatio >= 0.8) {
      color = "var(--destructive)";
    } else if (usedRatio >= 0.5) {
      color = "var(--warning)";
    }
    return {
      usedPct: usedPercent,
      strokeColor: color,
      dashOffset: circ * (1 - usedRatio),
      circumference: circ,
      inlineDashOffset: inlineCirc * (1 - usedRatio),
      inlineCircumference: inlineCirc,
      isTripleDigit: String(usedPercent).length >= 3,
    };
  }, [ringUsed, ringMax]);

  const tooltip = t("chat.contextWindow.tooltip", {
    used: formatCompactTokens(ringUsed),
    max: formatCompactTokens(ringMax),
    percent: usedPct,
  });

  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    if (next) {
      void loadBreakdown();
    }
  };

  const display = breakdown ?? {
    max_tokens: ringMax,
    used_tokens: ringUsed,
    segments: [] as ContextUsageBreakdown["segments"],
  };
  const displayUsed = display.used_tokens > 0 ? display.used_tokens : ringUsed;
  const displayMax = ringMax;
  const displayPct = contextUsedPercent(displayUsed, displayMax);
  const segments =
    display.segments.length > 0
      ? display.segments
      : displayUsed > 0
        ? ([
            { key: "conversation", tokens: displayUsed },
          ] as ContextUsageBreakdown["segments"])
        : display.segments;
  const segmentTotal = sumBy(segments, (item) => item.tokens);
  // The legend row matches 本会话累计. The snapshot field is only the latest
  // model call, which is much smaller once a turn has called the model again.
  const savedTokens =
    decisionSaved > 0 ? decisionSaved : (breakdown?.decision_saved ?? 0);

  const displayRatio =
    displayMax > 0 ? Math.min(displayUsed / displayMax, 1) : 0;
  const headerRingDashOffset = inlineCircumference * (1 - displayRatio);

  const popoverContent = (
    <div className="w-70 px-4 py-3.5 max-md:w-full max-md:p-0">
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-1.5 text-[13px] font-semibold text-foreground">
          <svg
            className="block size-3.5 shrink-0"
            viewBox="0 0 18 18"
            aria-hidden
          >
            <circle
              cx="9"
              cy="9"
              r={INLINE_RING_RADIUS}
              fill="none"
              stroke="currentColor"
              strokeOpacity="0.22"
              strokeWidth="2"
            />
            <circle
              cx="9"
              cy="9"
              r={INLINE_RING_RADIUS}
              fill="none"
              stroke={displayUsed > 0 ? strokeColor : "none"}
              strokeWidth="2"
              strokeDasharray={inlineCircumference}
              strokeDashoffset={headerRingDashOffset}
              strokeLinecap="round"
              transform="rotate(-90 9 9)"
            />
          </svg>
          <span>{t("chat.contextWindow.breakdownTitle")}</span>
        </div>
        <div className="shrink-0 text-[13px] font-semibold tabular-nums text-foreground">
          ~{formatCompactTokens(displayUsed)} /{" "}
          {formatCompactTokens(displayMax)}
        </div>
      </div>
      <div className="mt-2.5 border-t border-border pt-2.5">
        {loading ? (
          <div className="flex justify-center px-0 py-4">
            <Spin size="small" />
          </div>
        ) : (
          <>
            <div className="mb-2 flex items-center justify-between gap-4 text-[12px] leading-4">
              <span className="text-muted-foreground">
                {t("chat.contextWindow.breakdownPercent", {
                  percent: displayPct,
                })}
              </span>
            </div>
            <div
              className="mb-2.5 flex h-1.5 w-full overflow-hidden rounded-full bg-(--border)"
              role="img"
              aria-label={t("chat.contextWindow.breakdownTitle")}
            >
              {segmentTotal > 0 ? (
                segments.map((segment) => (
                  <span
                    key={segment.key}
                    className="h-full min-w-0.5"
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
                  className="h-full min-w-0.5"
                  style={{
                    flexGrow: displayUsed,
                    background: strokeColor,
                  }}
                />
              )}
              <span
                className="h-full bg-transparent"
                style={{ flexGrow: Math.max(displayMax - displayUsed, 0) }}
              />
            </div>
            <dl className="m-0 grid grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-2 text-[12px] leading-4">
              {segments.map((segment) => (
                <div key={segment.key} className="contents">
                  <dt className="flex min-w-0 items-center gap-2 text-muted-foreground">
                    <span
                      className="size-2 shrink-0 rounded-[2px]"
                      style={{ background: SEGMENT_COLORS[segment.key] }}
                    />
                    <span>
                      {t(`chat.contextWindow.segments.${segment.key}`)}
                    </span>
                  </dt>
                  <dd className="text-right tabular-nums text-foreground">
                    ~{formatCompactTokens(segment.tokens)}
                  </dd>
                </div>
              ))}
              {segments.length === 0 ? (
                <div className="contents">
                  <dt className="col-span-full text-muted-foreground">
                    {tooltip}
                  </dt>
                </div>
              ) : null}
              {savedTokens > 0 ? (
                <div className="contents">
                  <dt className="flex min-w-0 items-center gap-2 text-muted-foreground">
                    <span
                      className="size-2 shrink-0 rounded-[2px]"
                      style={{ background: DECISION_SAVED_COLOR }}
                    />
                    <span>{t("chat.contextWindow.decisionSaved")}</span>
                  </dt>
                  <dd className="text-right tabular-nums text-foreground">
                    ~{formatCompactTokens(savedTokens)}
                  </dd>
                </div>
              ) : null}
            </dl>
            {!showPercentLabel || usageEstimated ? (
              <div className="mt-2.5 text-[11px] leading-4 text-muted-foreground">
                {usageEstimated
                  ? t("chat.contextWindow.estimateHint")
                  : t("chat.contextWindow.breakdownHint")}
              </div>
            ) : null}
          </>
        )}
      </div>
      {onCompact ? (
        <div className="mt-2.5 border-t border-border pt-2.5">
          <button
            type="button"
            className="flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-md border border-border bg-transparent px-2.5 py-1.5 text-[12px] font-medium text-foreground transition-colors hover:bg-accent disabled:cursor-not-allowed disabled:opacity-45"
            disabled={compactDisabled || !threadId || isPendingThread(threadId)}
            onClick={() => {
              cacheRef.current = null;
              setOpen(false);
              onCompact();
            }}
          >
            <Archive
              className="size-3.5 shrink-0"
              strokeWidth={1.7}
              aria-hidden
            />
            <span>{t("chat.contextWindow.compactAction")}</span>
          </button>
        </div>
      ) : null}
    </div>
  );

  const inlineRingInner = (
    <>
      <svg className="block size-3.5 shrink-0" viewBox="0 0 18 18" aria-hidden>
        <circle
          cx="9"
          cy="9"
          r={INLINE_RING_RADIUS}
          fill="none"
          stroke="currentColor"
          strokeOpacity="0.25"
          strokeWidth="2"
        />
        <circle
          className="transition-[stroke-dashoffset,stroke] duration-250 ease-[ease]"
          cx="9"
          cy="9"
          r={INLINE_RING_RADIUS}
          fill="none"
          stroke={ringUsed > 0 ? strokeColor : "none"}
          strokeWidth="2"
          strokeDasharray={inlineCircumference}
          strokeDashoffset={inlineDashOffset}
          strokeLinecap="round"
          transform="rotate(-90 9 9)"
        />
      </svg>
      <span className="@max-[220px]/composer-footer:hidden">{usedPct}%</span>
    </>
  );

  const ringInner = showPercentLabel ? (
    inlineRingInner
  ) : (
    <>
      <svg className="block size-5.5" viewBox="0 0 32 32" aria-hidden>
        <circle
          className="stroke-[color-mix(in_srgb,var(--foreground)_14%,transparent)]"
          cx="16"
          cy="16"
          r={RING_RADIUS}
          fill="none"
          strokeWidth="2.4"
        />
        <circle
          className="transition-[stroke-dashoffset,stroke] duration-250 ease-[ease]"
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
        className={`pointer-events-none absolute inset-0 flex items-center justify-center leading-none font-semibold tabular-nums text-foreground/80 ${
          isTripleDigit ? "text-[8px]" : "text-[9.5px]"
        }`}
      >
        {usedPct}
      </span>
    </>
  );

  const triggerClass = showPercentLabel
    ? cn(INLINE_RING_BTN_CLASS, open && "bg-background/80 text-foreground")
    : RING_BTN_CLASS;

  const ring = (
    <div
      className={triggerClass}
      data-testid={
        showPercentLabel ? "project-composer-context-pct" : undefined
      }
      role="progressbar"
      aria-valuenow={usedPct}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={tooltip}
      title={tooltip}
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
          className={triggerClass}
          data-testid={
            showPercentLabel ? "project-composer-context-pct" : undefined
          }
          onClick={() => handleOpenChange(true)}
          aria-label={tooltip}
          title={tooltip}
        >
          {ringInner}
        </button>
        <Sheet
          open={open}
          onOpenChange={(nextOpen) => {
            if (!nextOpen) handleOpenChange(false);
          }}
        >
          <SheetContent
            side="bottom"
            className="chat-mobile-picker-drawer"
            style={{ height: "auto" }}
          >
            <SheetHeader className="shrink-0 border-b border-border pr-12">
              <SheetTitle className="min-w-0 truncate text-base leading-6">
                {t("chat.contextWindow.breakdownTitle")}
              </SheetTitle>
            </SheetHeader>
            <div className="min-h-0 flex-1 overflow-y-auto px-4 pt-4 pb-[calc(1rem+env(safe-area-inset-bottom))] text-sm">
              {popoverContent}
            </div>
          </SheetContent>
        </Sheet>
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
      overlayPadding="none"
      overlayClassName="chat-context-usage-popover"
    >
      {ring}
    </Popover>
  );
}
