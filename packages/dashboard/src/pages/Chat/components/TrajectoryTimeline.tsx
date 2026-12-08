import { Tooltip } from "@/ui";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import { useTranslation } from "react-i18next";
import { cn } from "@octop/ui";
import type { TrajectoryEvent } from "../../../api/modules/trajectory";
import {
  clamp,
  deriveSwimlaneSpans,
  orderedRange,
  panDomain,
  zoomDomain,
  type SwimlaneSpan,
  type TrajectoryTimeRange,
} from "../utils/trajectoryTimeline";

const LABEL_CLASS =
  "absolute right-[3px] flex h-2 items-center justify-end text-right";

const SPAN_BASE_CLASS =
  "absolute top-[calc(var(--trajectory-span-lane)*14px)] left-[calc(var(--trajectory-span-left)+var(--trajectory-span-gap))] m-0 h-2 w-[max(2px,calc(var(--trajectory-span-width)-var(--trajectory-span-gap)-var(--trajectory-span-gap)))] min-w-0.5 cursor-pointer rounded-[1px] border-0 p-0 focus-visible:outline-1 focus-visible:outline-ring focus-visible:outline-offset-1";

function spanBgClass(kindAttr: string, isError: boolean): string {
  if (isError) return "bg-destructive";
  if (kindAttr === "user") {
    return "bg-[color-mix(in_srgb,var(--success)_78%,var(--muted-foreground))]";
  }
  if (kindAttr === "context") {
    return "bg-[color-mix(in_srgb,#0891b2_82%,var(--muted-foreground))]";
  }
  if (
    kindAttr === "message" ||
    kindAttr === "assistant" ||
    kindAttr === "compacted"
  ) {
    return "bg-[color-mix(in_srgb,#a855f7_55%,#e11d48)]";
  }
  if (kindAttr === "tool") return "bg-warning";
  return "bg-[var(--muted-foreground)]";
}

const LANE_INDEX = { input: 0, model: 1, tools: 2 } as const;
const MINIMUM_DRAG_PX = 3;
const MINIMUM_ZOOM_OPERATIONS = 4;
const DURATION_MIN_DOMAIN = 20;
const EDGE_PAN_ZONE_FRACTION = 0.08;
const EDGE_PAN_STEP_FRACTION = 0.025;
const MAXIMUM_EDGE_PAN_PX = 32;
const TIMELINE_TOOLTIP_DELAY_S = 0.5;

export type TrajectoryTimelineMode = "sequence" | "duration";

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

interface HoverPoint {
  fraction: number;
  eventId: string | null;
}

interface DragGesture {
  pointerId: number;
  anchorTime: number;
  anchorClientX: number;
  eventId: string | null;
}

interface PanGesture {
  anchorClientX: number;
  anchorStart: number;
  moved: boolean;
  pannable: boolean;
  pointerId: number;
}

function spanKindAttr(kind: string): string {
  if (kind === "assistant") return "message";
  return kind;
}

function spanPrimaryId(span: SwimlaneSpan): string {
  return span.eventIds[0] ?? span.id;
}

function spanIntersects(
  span: SwimlaneSpan,
  range: TrajectoryTimeRange,
): boolean {
  return span.start <= range.end && span.end >= range.start;
}

function rangeFraction(
  range: TrajectoryTimeRange,
  start: number,
  duration: number,
  minimum: number,
  maximum: number,
): { start: number; end: number } {
  const bounded = orderedRange(
    clamp(range.start, minimum, maximum),
    clamp(range.end, minimum, maximum),
  );
  return {
    start: (bounded.start - start) / duration,
    end: (bounded.end - start) / duration,
  };
}

function centeredRange(
  center: number,
  width: number,
  minimum: number,
  maximum: number,
): TrajectoryTimeRange {
  const clampedWidth = Math.min(maximum - minimum, Math.max(0, width));
  const start = Math.min(
    Math.max(center - clampedWidth / 2, minimum),
    maximum - clampedWidth,
  );
  return { start, end: start + clampedWidth };
}

function eventIdAt(target: EventTarget | null): string | null {
  const el = target instanceof HTMLElement ? target : null;
  const value = el?.closest("[data-event-ids]")?.getAttribute("data-event-ids");
  if (value == null || value === "") return null;
  return value.split(",")[0] ?? null;
}

function nearestSpan(
  spans: readonly SwimlaneSpan[],
  timelinePoint: number,
): SwimlaneSpan | undefined {
  if (spans.length === 0) return undefined;
  const distance = (span: SwimlaneSpan): number => {
    if (timelinePoint < span.start) return span.start - timelinePoint;
    if (timelinePoint > span.end) return timelinePoint - span.end;
    return 0;
  };
  return spans.reduce((candidate, span) =>
    distance(span) < distance(candidate) ? span : candidate,
  );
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
      className="box-border flex h-full w-7 cursor-pointer appearance-none items-center justify-start border-0 [background:linear-gradient(to_right,var(--muted)_0,var(--muted)_38%,transparent_100%)] pl-[3px] text-[13px] leading-none text-muted-foreground opacity-72 outline-none hover:opacity-100 focus-visible:shadow-[inset_0_0_0_1px_var(--border)] disabled:cursor-default aria-[disabled=true]:cursor-default absolute inset-y-0 left-0 z-5"
      aria-label={label}
      aria-disabled={onLoad === undefined}
      disabled={loading || onLoad === undefined}
      onClick={(event) => {
        event.stopPropagation();
        onLoad?.();
      }}
      onPointerEnter={() => {
        onHover();
      }}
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
  const modelStart = spans.reduce(
    (min, span) => Math.min(min, span.start),
    spans[0]?.start ?? 0,
  );
  const modelEnd = spans.reduce(
    (max, span) => Math.max(max, span.end),
    modelStart + 1,
  );
  const dragRef = useRef<DragGesture | null>(null);
  const panRef = useRef<PanGesture | null>(null);
  const suppressClickRef = useRef(false);
  const rootRef = useRef<HTMLElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [draft, setDraft] = useState<TrajectoryTimeRange | null>(null);
  const [hover, setHover] = useState<HoverPoint | null>(null);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const [panning, setPanning] = useState(false);
  const [viewport, setViewport] = useState<TrajectoryTimeRange | null>(null);
  const [animateViewport, setAnimateViewport] = useState(false);

  useEffect(() => {
    if (range !== null && (range.end < modelStart || range.start > modelEnd)) {
      onRangeChange(null);
    }
  }, [modelEnd, modelStart, onRangeChange, range]);

  useEffect(() => {
    setAnimateViewport(false);
    setViewport((current) =>
      current !== null && (current.end < modelStart || current.start > modelEnd)
        ? null
        : current,
    );
  }, [modelEnd, modelStart]);

  useEffect(() => {
    if (selectedEventId === null) return;
    const selectedSpan = spans.find((span) =>
      span.eventIds.includes(selectedEventId),
    );
    if (selectedSpan === undefined) return;
    setAnimateViewport(true);
    setViewport((current) => {
      if (current === null) return current;
      if (
        selectedSpan.end > current.start &&
        selectedSpan.start < current.end
      ) {
        return current;
      }
      const duration = Math.max(1, current.end - current.start);
      const desiredStart =
        selectedSpan.end <= current.start
          ? selectedSpan.start
          : selectedSpan.end - duration;
      const nextStart = Math.min(
        Math.max(desiredStart, modelStart),
        Math.max(modelStart, modelEnd - duration),
      );
      if (nextStart === current.start) return current;
      return { start: nextStart, end: nextStart + duration };
    });
  }, [modelEnd, modelStart, selectedEventId, spans]);

  const fullDuration = Math.max(1, modelEnd - modelStart);
  const viewportDuration = Math.min(
    fullDuration,
    Math.max(1, (viewport?.end ?? 0) - (viewport?.start ?? 0)),
  );
  const viewportStart =
    viewport === null
      ? modelStart
      : Math.min(
          Math.max(viewport.start, modelStart),
          modelEnd - viewportDuration,
        );
  const domainDuration = viewport === null ? fullDuration : viewportDuration;
  const domainStart = viewport === null ? modelStart : viewportStart;
  const showsEarlierBoundary =
    hasEarlier && (spans.length === 0 || domainStart === modelStart);
  const loadEarlier =
    onLoadEarlier === undefined || loadingEarlier
      ? undefined
      : () => {
          setLoadingEarlier(true);
          void Promise.resolve(onLoadEarlier()).finally(() => {
            setLoadingEarlier(false);
          });
        };

  const projectedDomainStyle = {
    "--trajectory-domain-left": `${
      (-(domainStart - modelStart) / domainDuration) * 100
    }%`,
    "--trajectory-domain-width": `${(fullDuration / domainDuration) * 100}%`,
  } as CSSProperties;
  const committed =
    range === null
      ? null
      : rangeFraction(range, domainStart, domainDuration, modelStart, modelEnd);
  const draftFraction =
    draft === null
      ? null
      : rangeFraction(draft, domainStart, domainDuration, modelStart, modelEnd);
  const visibleRange = draftFraction ?? committed;
  const activeRange = draft ?? range;

  useEffect(() => {
    const root = rootRef.current;
    if (root === null) return;
    const onWheel = (event: WheelEvent): void => {
      event.preventDefault();
      const track = trackRef.current;
      if (track === null || spans.length === 0) return;
      setAnimateViewport(false);
      const rect = track.getBoundingClientRect();
      const anchorFraction = clamp(
        (event.clientX - rect.left) / Math.max(1, rect.width),
        0,
        1,
      );
      const next = zoomDomain({
        fullStart: modelStart,
        fullEnd: modelEnd,
        domainStart,
        domainEnd: domainStart + domainDuration,
        anchorFraction,
        zoomFactor: Math.exp(event.deltaY * 0.0015),
        minDomain: Math.min(
          mode === "sequence" ? MINIMUM_ZOOM_OPERATIONS : DURATION_MIN_DOMAIN,
          fullDuration,
        ),
      });
      if (next.end - next.start >= fullDuration * 0.999) {
        setViewport(null);
        return;
      }
      setViewport(next);
    };
    root.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      root.removeEventListener("wheel", onWheel);
    };
  }, [
    domainDuration,
    domainStart,
    fullDuration,
    mode,
    modelEnd,
    modelStart,
    spans.length,
  ]);

  const laneName = {
    input: t("chat.trajectoryLaneInput", "Input"),
    model: t("chat.trajectoryLaneModel", "Model"),
    tools: t("chat.trajectoryLaneTools", "Tools"),
  };
  const earlierLabel = t("chat.trajectoryLoadEarlier", "Load earlier history");

  const fractionAt = (event: PointerEvent<HTMLDivElement>): number => {
    const rect = event.currentTarget.getBoundingClientRect();
    return clamp((event.clientX - rect.left) / Math.max(1, rect.width), 0, 1);
  };

  const capturePointer = (event: PointerEvent<HTMLDivElement>) => {
    if (typeof event.currentTarget.setPointerCapture === "function") {
      event.currentTarget.setPointerCapture(event.pointerId);
    }
  };

  const armSuppressTrailingClick = () => {
    suppressClickRef.current = true;
    queueMicrotask(() => {
      suppressClickRef.current = false;
    });
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    suppressClickRef.current = false;
    if (event.button === 2) {
      panRef.current = {
        anchorClientX: event.clientX,
        anchorStart: domainStart,
        moved: false,
        pannable: viewport !== null,
        pointerId: event.pointerId,
      };
      if (viewport !== null) setAnimateViewport(false);
      setPanning(true);
      capturePointer(event);
      return;
    }
    if (event.button !== 0 || spans.length === 0) return;
    const anchor = fractionAt(event);
    const anchorTime = domainStart + anchor * domainDuration;
    const eventId = eventIdAt(event.target);
    setHover({ fraction: anchor, eventId });
    dragRef.current = {
      pointerId: event.pointerId,
      anchorTime,
      anchorClientX: event.clientX,
      eventId,
    };
    capturePointer(event);
    setDraft({ start: anchorTime, end: anchorTime });
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const fraction = fractionAt(event);
    setHover({ fraction, eventId: eventIdAt(event.target) });
    const pan = panRef.current;
    if (pan !== null && pan.pointerId === event.pointerId) {
      if (Math.abs(event.clientX - pan.anchorClientX) >= MINIMUM_DRAG_PX) {
        pan.moved = true;
      }
      if (!pan.pannable) return;
      setViewport(
        panDomain({
          fullStart: modelStart,
          fullEnd: modelEnd,
          domainStart: pan.anchorStart,
          domainEnd: pan.anchorStart + domainDuration,
          deltaFraction:
            -(event.clientX - pan.anchorClientX) / Math.max(1, rect.width),
        }),
      );
      return;
    }
    const drag = dragRef.current;
    if (drag === null || drag.pointerId !== event.pointerId) return;
    let nextDomainStart = domainStart;
    if (viewport !== null) {
      const localX = event.clientX - rect.left;
      const edgeWidth = Math.min(
        MAXIMUM_EDGE_PAN_PX,
        Math.max(1, rect.width * EDGE_PAN_ZONE_FRACTION),
      );
      const direction =
        localX < edgeWidth ? -1 : localX > rect.width - edgeWidth ? 1 : 0;
      if (direction !== 0) {
        const edgeDistance =
          direction < 0
            ? edgeWidth - localX
            : localX - (rect.width - edgeWidth);
        const strength = clamp(edgeDistance / edgeWidth, 0, 1);
        const desiredStart =
          domainStart +
          direction *
            domainDuration *
            EDGE_PAN_STEP_FRACTION *
            Math.max(0.2, strength);
        nextDomainStart = Math.min(
          Math.max(desiredStart, modelStart),
          modelEnd - domainDuration,
        );
        if (nextDomainStart !== domainStart) {
          setAnimateViewport(false);
          setViewport({
            start: nextDomainStart,
            end: nextDomainStart + domainDuration,
          });
        }
      }
    }
    const pointTime = nextDomainStart + fraction * domainDuration;
    setDraft(orderedRange(drag.anchorTime, pointTime));
  };

  const onPointerEnd = (event: PointerEvent<HTMLDivElement>) => {
    const pan = panRef.current;
    if (pan !== null && pan.pointerId === event.pointerId) {
      const moved =
        pan.moved ||
        Math.abs(event.clientX - pan.anchorClientX) >= MINIMUM_DRAG_PX;
      panRef.current = null;
      setPanning(false);
      if (!moved) onRangeChange(null);
      return;
    }
    const drag = dragRef.current;
    if (drag === null || drag.pointerId !== event.pointerId) return;
    const pointFraction = fractionAt(event);
    const pointTime = domainStart + pointFraction * domainDuration;
    const selected = orderedRange(drag.anchorTime, pointTime);
    setHover({ fraction: pointFraction, eventId: eventIdAt(event.target) });
    dragRef.current = null;
    setDraft(null);
    const click =
      Math.abs(event.clientX - drag.anchorClientX) < MINIMUM_DRAG_PX;
    if (click && drag.eventId !== null) {
      return;
    }
    const minimumSelectionDuration = Math.min(
      domainDuration,
      fullDuration / Math.max(1, spans.length),
    );
    const committedRange =
      selected.end - selected.start < minimumSelectionDuration
        ? centeredRange(
            click ? selected.start : (selected.start + selected.end) / 2,
            minimumSelectionDuration,
            modelStart,
            modelEnd,
          )
        : selected;
    armSuppressTrailingClick();
    onRangeChange(committedRange);
    if (click) {
      const nearest = nearestSpan(spans, selected.start);
      if (nearest !== undefined) onRecordFocus?.(spanPrimaryId(nearest));
    }
  };

  const onPointerCancel = () => {
    dragRef.current = null;
    panRef.current = null;
    suppressClickRef.current = false;
    setDraft(null);
    setHover(null);
    setPanning(false);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Escape" || range === null) return;
    event.preventDefault();
    onRangeChange(null);
  };

  const onSpanClick = (eventId: string) => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    onRangeChange(null);
    onRecordSelect(eventId);
  };

  const empty = spans.length === 0;
  const selectionStyle =
    visibleRange === null
      ? undefined
      : ({
          "--trajectory-selection-left": `${visibleRange.start * 100}%`,
          "--trajectory-selection-width": `${
            (visibleRange.end - visibleRange.start) * 100
          }%`,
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
      <div className="grid h-[50px] grid-cols-[44px_minmax(0,1fr)] overflow-hidden bg-muted">
        <div
          className="relative border-r border-border text-[10px] leading-none text-muted-foreground"
          aria-hidden="true"
        >
          <span className={cn(LABEL_CLASS, "top-[7px]")}>
            {laneName.input}
          </span>
          <span className={cn(LABEL_CLASS, "top-[21px]")}>
            {laneName.model}
          </span>
          <span className={cn(LABEL_CLASS, "top-[35px]")}>
            {laneName.tools}
          </span>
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
          onPointerLeave={() => {
            if (dragRef.current === null && panRef.current === null) {
              setHover(null);
            }
          }}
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
              onHover={() => {
                setHover(null);
              }}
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
                className="pointer-events-none absolute inset-y-0 left-[var(--trajectory-selection-left)] z-1 w-[var(--trajectory-selection-width)] min-w-px bg-[color-mix(in_srgb,var(--primary)_12%,transparent)] shadow-[-100vw_0_0_100vw_color-mix(in_srgb,var(--background)_58%,transparent),100vw_0_0_100vw_color-mix(in_srgb,var(--background)_58%,transparent)] data-[dragging=true]:bg-[color-mix(in_srgb,var(--primary)_18%,transparent)]"
                data-dragging={draft !== null || undefined}
                style={selectionStyle}
                aria-hidden="true"
              />
              <div
                className="pointer-events-none absolute inset-y-0 left-[var(--trajectory-selection-left)] z-4 w-[var(--trajectory-selection-width)] min-w-px before:absolute before:inset-y-0 before:left-0 before:w-[3px] before:bg-primary before:content-[''] after:absolute after:inset-y-0 after:right-0 after:w-[3px] after:bg-primary after:content-[''] data-[dragging=true]:before:w-0.5 data-[dragging=true]:after:w-0.5"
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
              className="absolute inset-y-[7px] left-[var(--trajectory-domain-left,0%)] z-2 w-[var(--trajectory-domain-width,100%)] motion-safe:data-[animate-viewport=true]:transition-[left] motion-safe:data-[animate-viewport=true]:duration-[180ms] motion-safe:data-[animate-viewport=true]:ease-out"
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
                            "--trajectory-span-gap": `min(${
                              width * 0.08
                            }%, 1px)`,
                            "--trajectory-span-lane": LANE_INDEX[span.lane],
                          } as CSSProperties
                        }
                        onClick={() => {
                          onSpanClick(eventId);
                        }}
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
