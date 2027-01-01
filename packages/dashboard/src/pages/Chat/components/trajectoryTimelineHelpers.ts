import {
  clamp,
  orderedRange,
  type SwimlaneSpan,
  type TrajectoryTimeRange,
} from "../utils/trajectoryTimeline";

export const LABEL_CLASS =
  "absolute right-0.75 flex h-2 items-center justify-end text-right";

export const SPAN_BASE_CLASS =
  "absolute top-[calc(var(--trajectory-span-lane)*14px)] left-[calc(var(--trajectory-span-left)+var(--trajectory-span-gap))] m-0 h-2 w-[max(2px,calc(var(--trajectory-span-width)-var(--trajectory-span-gap)-var(--trajectory-span-gap)))] min-w-0.5 cursor-pointer rounded-[1px] border-0 p-0 focus-visible:outline-1 focus-visible:outline-ring focus-visible:outline-offset-1";

export const LANE_INDEX = { input: 0, model: 1, tools: 2 } as const;
export const MINIMUM_DRAG_PX = 3;
export const MINIMUM_ZOOM_OPERATIONS = 4;
export const DURATION_MIN_DOMAIN = 20;
export const EDGE_PAN_ZONE_FRACTION = 0.08;
export const EDGE_PAN_STEP_FRACTION = 0.025;
export const MAXIMUM_EDGE_PAN_PX = 32;
export const TIMELINE_TOOLTIP_DELAY_S = 0.5;

export type TrajectoryTimelineMode = "sequence" | "duration";

export interface HoverPoint {
  fraction: number;
  eventId: string | null;
}

export interface DragGesture {
  pointerId: number;
  anchorTime: number;
  anchorClientX: number;
  eventId: string | null;
}

export interface PanGesture {
  anchorClientX: number;
  anchorStart: number;
  moved: boolean;
  pannable: boolean;
  pointerId: number;
}

export function spanBgClass(kindAttr: string, isError: boolean): string {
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

export function spanKindAttr(kind: string): string {
  if (kind === "assistant") return "message";
  return kind;
}

export function spanPrimaryId(span: SwimlaneSpan): string {
  return span.eventIds[0] ?? span.id;
}

export function spanIntersects(
  span: SwimlaneSpan,
  range: TrajectoryTimeRange,
): boolean {
  return span.start <= range.end && span.end >= range.start;
}

export function rangeFraction(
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

export function centeredRange(
  center: number,
  width: number,
  minimum: number,
  maximum: number,
): TrajectoryTimeRange {
  const clampedWidth = clamp(width, 0, Math.max(0, maximum - minimum));
  const start = Math.min(
    Math.max(center - clampedWidth / 2, minimum),
    maximum - clampedWidth,
  );
  return { start, end: start + clampedWidth };
}

export function eventIdAt(target: EventTarget | null): string | null {
  const el = target instanceof HTMLElement ? target : null;
  const value = el?.closest("[data-event-ids]")?.getAttribute("data-event-ids");
  if (value == null || value === "") return null;
  return value.split(",")[0] ?? null;
}

export function nearestSpan(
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
