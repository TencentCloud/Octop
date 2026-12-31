import { Tooltip, cn } from "@octop/ui";
import { useMemo, type CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import type { TrajectoryEvent } from "@/api/modules/trajectory";
import {
  deriveSwimlaneSpans,
  type TrajectoryTimeRange,
} from "../utils/trajectoryTimeline";
import {
  LABEL_CLASS,
  LANE_INDEX,
  SPAN_BASE_CLASS,
  TIMELINE_TOOLTIP_DELAY_S,
  spanBgClass,
  spanIntersects,
  spanKindAttr,
  spanPrimaryId,
  type TrajectoryTimelineMode,
} from "./trajectoryTimelineHelpers";
import { useTrajectoryTimelineInteractions } from "./useTrajectoryTimelineInteractions";

export type { TrajectoryTimelineMode } from "./trajectoryTimelineHelpers";

export interface TrajectoryTimelineProps {
  events: TrajectoryEvent[];
  mode: TrajectoryTimelineMode;
  range: TrajectoryTimeRange | null;
  onRangeChange: (range: TrajectoryTimeRange | null) => void;
  selectedEventId: string | null;
  searchMatchIds: ReadonlySet<string> | null;
  hasEarlier?: boolean;
  onLoadEarlier?: () => void | Promise<void>;
  onRecordSelect: (eventId: string) => void;
  onRecordFocus?: (eventId: string) => void;
}

function EarlierHistoryBoundary({
  loading,
  onHover,
  onLoad,
  label,
}: {
  loading: boolean;
  onHover: () => void;
  onLoad: (() => void) | undefined;
  label: string;
}) {
  return (
    <button
      type="button"
      className="box-border flex h-full w-7 cursor-pointer appearance-none items-center justify-start border-0 [background:linear-gradient(to_right,var(--muted)_0,var(--muted)_38%,transparent_100%)] pl-0.75 text-[13px] leading-none text-muted-foreground opacity-72 outline-none hover:opacity-100 focus-visible:shadow-[inset_0_0_0_1px_var(--border)] disabled:cursor-default aria-disabled:cursor-default absolute inset-y-0 left-0 z-5"
      aria-label={label}
      aria-disabled={onLoad === undefined}
      disabled={loading || onLoad === undefined}
      onClick={(event) => {
        event.stopPropagation();
        onLoad?.();
      }}
      onPointerEnter={onHover}
      onPointerMove={(event) => {
        event.stopPropagation();
      }}
      onPointerDown={(event) => {
        event.stopPropagation();
      }}
    >
      …
    </button>
  );
}

export default function TrajectoryTimeline({
  events,
  mode,
  range,
  onRangeChange,
  selectedEventId,
  searchMatchIds,
  hasEarlier = false,
  onLoadEarlier,
  onRecordSelect,
  onRecordFocus,
}: TrajectoryTimelineProps) {
  const { t } = useTranslation();
  const spans = useMemo(
    () => deriveSwimlaneSpans(events, mode),
    [events, mode],
  );
  const {
    activeRange,
    animateViewport,
    domainDuration,
    domainStart,
    draft,
    fullDuration,
    hover,
    loadEarlier,
    loadingEarlier,
    modelStart,
    onKeyDown,
    onPointerCancel,
    onPointerDown,
    onPointerEnd,
    onPointerLeave,
    onPointerMove,
    onSpanClick,
    panning,
    rootRef,
    setHover,
    trackRef,
    visibleRange,
  } = useTrajectoryTimelineInteractions({
    spans,
    mode,
    range,
    onRangeChange,
    selectedEventId,
    onLoadEarlier,
    onRecordSelect,
    onRecordFocus,
  });

  const showsEarlierBoundary =
    hasEarlier && (spans.length === 0 || domainStart === modelStart);
  const projectedDomainStyle = {
    "--trajectory-domain-left": `${(-(domainStart - modelStart) / domainDuration) * 100}%`,
    "--trajectory-domain-width": `${(fullDuration / domainDuration) * 100}%`,
  } as CSSProperties;

  const laneName = {
    input: t("chat.trajectoryLaneInput", "Input"),
    model: t("chat.trajectoryLaneModel", "Model"),
    tools: t("chat.trajectoryLaneTools", "Tools"),
  };
  const earlierLabel = t("chat.trajectoryLoadEarlier", "Load earlier history");
  const empty = spans.length === 0;
  const selectionStyle =
    visibleRange === null
      ? undefined
      : ({
          "--trajectory-selection-left": `${visibleRange.start * 100}%`,
          "--trajectory-selection-width": `${(visibleRange.end - visibleRange.start) * 100}%`,
        } as CSSProperties);
  const hoverStyle =
    hover === null
      ? undefined
      : ({
          "--trajectory-hover-left": `${hover.fraction * 100}%`,
        } as CSSProperties);

  return (
    <section
      ref={rootRef}
      className="relative z-1 isolate flex-none border-b border-border select-none"
      aria-label={t("chat.trajectoryTimeline", "Trajectory timeline")}
    >
      <div className="grid h-12.5 grid-cols-[44px_minmax(0,1fr)] overflow-hidden bg-muted">
        <div
          className="relative border-r border-border text-[10px] leading-none text-muted-foreground"
          aria-hidden="true"
        >
          <span className={cn(LABEL_CLASS, "top-1.75")}>{laneName.input}</span>
          <span className={cn(LABEL_CLASS, "top-5.25")}>{laneName.model}</span>
          <span className={cn(LABEL_CLASS, "top-8.75")}>{laneName.tools}</span>
        </div>
        <div
          ref={trackRef}
          className="relative touch-none overflow-hidden cursor-crosshair focus-visible:outline-1 focus-visible:outline-ring focus-visible:-outline-offset-1 data-[panning=true]:cursor-grabbing"
          role="group"
          tabIndex={0}
          data-panning={panning || undefined}
          aria-label={t("chat.trajectoryTimeline", "Trajectory timeline")}
          style={hoverStyle}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerEnd}
          onPointerCancel={onPointerCancel}
          onKeyDown={onKeyDown}
          onPointerLeave={onPointerLeave}
          onDoubleClick={(event) => {
            event.preventDefault();
            onRangeChange(null);
          }}
          onContextMenu={(event) => {
            event.preventDefault();
          }}
        >
          {showsEarlierBoundary ? (
            <EarlierHistoryBoundary
              loading={loadingEarlier}
              onHover={() => setHover(null)}
              onLoad={loadEarlier}
              label={earlierLabel}
            />
          ) : null}
          {hover !== null && hover.eventId === null && draft === null ? (
            <div
              className="pointer-events-none absolute inset-y-0 left-[clamp(0px,calc(var(--trajectory-hover-left)-1px),calc(100%-2px))] z-4 w-0.5 bg-primary"
              aria-hidden="true"
            />
          ) : null}
          {visibleRange !== null && selectionStyle !== undefined ? (
            <>
              <div
                className="pointer-events-none absolute inset-y-0 left-(--trajectory-selection-left) z-1 w-(--trajectory-selection-width) min-w-px bg-[color-mix(in_srgb,var(--primary)_12%,transparent)] shadow-[-100vw_0_0_100vw_color-mix(in_srgb,var(--background)_58%,transparent),100vw_0_0_100vw_color-mix(in_srgb,var(--background)_58%,transparent)] data-[dragging=true]:bg-[color-mix(in_srgb,var(--primary)_18%,transparent)]"
                data-dragging={draft !== null || undefined}
                style={selectionStyle}
                aria-hidden="true"
              />
              <div
                className="pointer-events-none absolute inset-y-0 left-(--trajectory-selection-left) z-4 w-(--trajectory-selection-width) min-w-px before:absolute before:inset-y-0 before:left-0 before:w-0.75 before:bg-primary before:content-[''] after:absolute after:inset-y-0 after:right-0 after:w-0.75 after:bg-primary after:content-[''] data-[dragging=true]:before:w-0.5 data-[dragging=true]:after:w-0.5"
                data-dragging={draft !== null || undefined}
                style={selectionStyle}
                aria-hidden="true"
              />
            </>
          ) : null}
          {empty ? (
            <span className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 text-xs text-muted-foreground">
              {t("chat.trajectoryEmpty", "No trajectory events yet")}
            </span>
          ) : (
            <div
              className="absolute inset-y-1.75 left-(--trajectory-domain-left,0%) z-2 w-(--trajectory-domain-width,100%) motion-safe:data-[animate-viewport=true]:transition-[left] motion-safe:data-[animate-viewport=true]:duration-180 motion-safe:data-[animate-viewport=true]:ease-out"
              data-animate-viewport={animateViewport || undefined}
              style={projectedDomainStyle}
            >
              {spans
                .filter(
                  (span) =>
                    span.eventIds.includes(selectedEventId ?? "") ||
                    (span.end >= domainStart &&
                      span.start <= domainStart + domainDuration),
                )
                .map((span) => {
                  const eventId = spanPrimaryId(span);
                  const current =
                    selectedEventId !== null &&
                    span.eventIds.includes(selectedEventId);
                  const kindAttr = spanKindAttr(span.kind);
                  const isSearchMiss =
                    searchMatchIds !== null &&
                    !span.eventIds.some((id) => searchMatchIds.has(id));
                  const isRangeUnselected =
                    activeRange !== null && !spanIntersects(span, activeRange);
                  const isHoveredNotCurrent =
                    hover?.eventId === eventId && !current;
                  const isOpaqueKind =
                    kindAttr === "message" ||
                    kindAttr === "assistant" ||
                    kindAttr === "compacted" ||
                    kindAttr === "tool";
                  const opacityClass = isSearchMiss
                    ? "opacity-14"
                    : current || isHoveredNotCurrent
                      ? "opacity-100"
                      : isRangeUnselected
                        ? "opacity-20"
                        : isOpaqueKind
                          ? "opacity-100"
                          : "opacity-78";
                  const left = ((span.start - modelStart) / fullDuration) * 100;
                  const width = ((span.end - span.start) / fullDuration) * 100;
                  const label = `${laneName[span.lane]}: ${span.kind}`;
                  return (
                    <Tooltip
                      key={span.id}
                      title={label}
                      mouseEnterDelay={TIMELINE_TOOLTIP_DELAY_S}
                    >
                      <button
                        type="button"
                        className={cn(
                          SPAN_BASE_CLASS,
                          spanBgClass(kindAttr, span.isError),
                          opacityClass,
                          isHoveredNotCurrent &&
                            "z-1 shadow-[0_0_0_1px_var(--muted),0_0_0_2px_color-mix(in_srgb,var(--primary)_80%,transparent)]",
                          current &&
                            "z-1 shadow-[0_0_0_1px_var(--muted),0_0_0_2px_var(--primary)]",
                        )}
                        data-timeline-span={kindAttr}
                        data-lane={span.lane}
                        data-start={span.start}
                        data-end={span.end}
                        data-event-ids={span.eventIds.join(",")}
                        data-error={span.isError || undefined}
                        data-current={current || undefined}
                        data-selected={
                          activeRange === null
                            ? undefined
                            : spanIntersects(span, activeRange)
                              ? "true"
                              : "false"
                        }
                        data-search-match={
                          searchMatchIds === null
                            ? undefined
                            : span.eventIds.some((id) => searchMatchIds.has(id))
                              ? "true"
                              : "false"
                        }
                        data-hovered={
                          hover?.eventId === eventId ? "true" : undefined
                        }
                        aria-pressed={current}
                        aria-label={label}
                        style={
                          {
                            "--trajectory-span-left": `${left}%`,
                            "--trajectory-span-width": `${width}%`,
                            "--trajectory-span-gap": `min(${width * 0.08}%, 1px)`,
                            "--trajectory-span-lane": LANE_INDEX[span.lane],
                          } as CSSProperties
                        }
                        onClick={() => onSpanClick(eventId)}
                      />
                    </Tooltip>
                  );
                })}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
