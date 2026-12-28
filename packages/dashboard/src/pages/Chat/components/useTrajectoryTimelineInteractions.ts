import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import {
  clamp,
  orderedRange,
  panDomain,
  zoomDomain,
  type SwimlaneSpan,
  type TrajectoryTimeRange,
} from "../utils/trajectoryTimeline";
import {
  DURATION_MIN_DOMAIN,
  EDGE_PAN_STEP_FRACTION,
  EDGE_PAN_ZONE_FRACTION,
  MAXIMUM_EDGE_PAN_PX,
  MINIMUM_DRAG_PX,
  MINIMUM_ZOOM_OPERATIONS,
  centeredRange,
  eventIdAt,
  nearestSpan,
  rangeFraction,
  spanPrimaryId,
  type DragGesture,
  type HoverPoint,
  type PanGesture,
  type TrajectoryTimelineMode,
} from "./trajectoryTimelineHelpers";

interface UseTrajectoryTimelineInteractionsParams {
  spans: SwimlaneSpan[];
  mode: TrajectoryTimelineMode;
  range: TrajectoryTimeRange | null;
  onRangeChange: (range: TrajectoryTimeRange | null) => void;
  selectedEventId: string | null;
  onLoadEarlier?: () => void | Promise<void>;
  onRecordSelect: (eventId: string) => void;
  onRecordFocus?: (eventId: string) => void;
}

export function useTrajectoryTimelineInteractions({
  spans,
  mode,
  range,
  onRangeChange,
  selectedEventId,
  onLoadEarlier,
  onRecordSelect,
  onRecordFocus,
}: UseTrajectoryTimelineInteractionsParams) {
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

  const loadEarlier =
    onLoadEarlier === undefined || loadingEarlier
      ? undefined
      : () => {
          setLoadingEarlier(true);
          void Promise.resolve(onLoadEarlier()).finally(() => {
            setLoadingEarlier(false);
          });
        };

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

  const onPointerLeave = () => {
    if (dragRef.current === null && panRef.current === null) {
      setHover(null);
    }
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

  return {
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
  };
}
