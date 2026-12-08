import { Fragment, useEffect, useLayoutEffect, useRef } from "react";
import { cn } from "@octop/ui";
import type { TrajectoryEvent } from "../../../api/modules/trajectory";
import { laneForKind, toLedgerRow } from "../utils/trajectoryModel";

const KIND_ICON_CLASS = "block flex-none";
const CONTENT_TEXT_CLASS =
  "block min-w-0 overflow-hidden text-ellipsis whitespace-nowrap";
const TOOL_LINE_CLASS =
  "flex min-w-0 items-center overflow-hidden font-mono text-xs leading-[18px]";
const TOOL_RESULT_CLASS =
  "min-w-0 overflow-hidden text-ellipsis whitespace-nowrap text-muted-foreground";
const CELL_BASE_CLASS =
  "box-border h-[30px] overflow-hidden border-b border-border px-2 py-0 align-middle text-ellipsis whitespace-nowrap";

const KIND_USER_CLASS =
  "bg-[color-mix(in_srgb,var(--success)_14%,transparent)] text-[color-mix(in_srgb,var(--success)_72%,var(--muted-foreground))]";
const KIND_CONTEXT_CLASS =
  "bg-[color-mix(in_srgb,#0891b2_14%,transparent)] text-[color-mix(in_srgb,#0891b2_78%,var(--muted-foreground))]";
const KIND_ASSISTANT_CLASS =
  "bg-[color-mix(in_srgb,color-mix(in_srgb,#a855f7_55%,#e11d48)_15%,var(--popover))] text-[color-mix(in_srgb,#a855f7_55%,#e11d48)]";
const KIND_TOOL_CLASS =
  "bg-[color-mix(in_srgb,var(--warning)_16%,transparent)] text-warning";
const KIND_SYSTEM_CLASS =
  "bg-muted text-muted-foreground";

/** px from bottom — stay pinned to the live tail while the user is near it */
const FOLLOW_TAIL_THRESHOLD_PX = 80;

export interface TrajectoryLedgerProps {
  events: TrajectoryEvent[];
  selectedEventId: string | null;
  onSelect: (eventId: string) => void;
  /** Expand a folded assistant/turn summary row (DSH click-to-expand). */
  onExpandCollapsed?: (
    parentEventId: string,
    kind: "assistant" | "turn",
  ) => void;
  focusEventIds: ReadonlySet<string> | null;
  searchMatchIds: ReadonlySet<string> | null;
}

function distanceFromBottom(el: HTMLElement): number {
  return el.scrollHeight - el.scrollTop - el.clientHeight;
}

function matchAttr(
  ids: ReadonlySet<string> | null,
  eventId: string,
): "true" | "false" | undefined {
  if (ids == null) return undefined;
  return ids.has(eventId) ? "true" : "false";
}

function KindIcon({ kind }: { kind: string }) {
  if (kind === "tool") {
    return (
      <svg
        className={KIND_ICON_CLASS}
        width="13"
        height="13"
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        aria-hidden
      >
        <path d="M10.5 2.5a2.5 2.5 0 0 1 3 3L9 10l-3 1 1-3 4.5-5.5Z" />
        <path d="M2 14l4-1" />
      </svg>
    );
  }
  if (kind === "assistant" || kind === "compacted") {
    return (
      <svg
        className={KIND_ICON_CLASS}
        width="13"
        height="13"
        viewBox="0 0 16 16"
        fill="currentColor"
        aria-hidden
      >
        <path d="M8 1.6 9.7 6l4.5.4-3.4 3.1.9 4.4L8 11.7 4.3 13.9l.9-4.4L1.8 6.4 6.3 6 8 1.6Z" />
      </svg>
    );
  }
  return (
    <svg
      className={KIND_ICON_CLASS}
      width="13"
      height="13"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      aria-hidden
    >
      <circle cx="8" cy="8" r="5.25" />
    </svg>
  );
}

function kindTagClass(kind: string): string {
  const lane = laneForKind(kind);
  if (lane === "tools") return KIND_TOOL_CLASS;
  if (lane === "model") return KIND_ASSISTANT_CLASS;
  if (kind === "context") return KIND_CONTEXT_CLASS;
  if (kind === "system" || kind === "compacted") return KIND_SYSTEM_CLASS;
  return KIND_USER_CLASS;
}

function ContentCell({
  kind,
  title,
  content,
  toolArgs,
  toolResult,
  toolCallOnly,
  collapsedSummary,
}: {
  kind: string;
  title: string;
  content: string;
  toolArgs: string | null;
  toolResult: string | null;
  toolCallOnly?: boolean;
  collapsedSummary?: boolean;
}) {
  if (collapsedSummary) {
    return (
      <span className="block min-w-0 overflow-hidden text-ellipsis whitespace-nowrap text-muted-foreground">
        <span className="mr-1" aria-hidden>
          …
        </span>
        <span>{content || title}</span>
      </span>
    );
  }
  if (kind === "tool") {
    // List API often keeps only `name` in payload; summary already has
    // `name {args} → result` (DSH-style). Prefer structured fields when present.
    if (!toolArgs && !toolResult) {
      return (
        <span className={TOOL_LINE_CLASS}>
          <span className={TOOL_RESULT_CLASS}>{content || title}</span>
        </span>
      );
    }
    return (
      <span className={TOOL_LINE_CLASS}>
        <span className="flex-none text-foreground">{title}</span>
        {toolArgs ? (
          <span className="ml-1.5 overflow-hidden text-ellipsis whitespace-nowrap text-muted-foreground">
            {toolArgs}
          </span>
        ) : null}
        {toolResult ? (
          <>
            <span
              className="mx-2 flex-none text-muted-foreground"
              aria-hidden
            >
              →
            </span>
            <span className={TOOL_RESULT_CLASS}>{toolResult}</span>
          </>
        ) : null}
      </span>
    );
  }
  if (toolCallOnly) {
    return (
      <span className={CONTENT_TEXT_CLASS}>
        <span className="text-muted-foreground">{title}</span>
        {content && content !== title ? (
          <span className="ml-1.5 text-muted-foreground">
            {content}
          </span>
        ) : null}
      </span>
    );
  }
  return <span className={CONTENT_TEXT_CLASS}>{content || title}</span>;
}

export default function TrajectoryLedger({
  events,
  selectedEventId,
  onSelect,
  onExpandCollapsed,
  focusEventIds,
  searchMatchIds,
}: TrajectoryLedgerProps) {
  const paneRef = useRef<HTMLDivElement>(null);
  const rowRefs = useRef(new Map<string, HTMLTableRowElement>());
  const followTailRef = useRef(true);
  const lastEventId = events[events.length - 1]?.event_id ?? null;
  const turnNumbers = new Map<string, number>();
  for (const event of events) {
    if (event.turn_id == null || turnNumbers.has(event.turn_id)) continue;
    turnNumbers.set(event.turn_id, turnNumbers.size + 1);
  }

  useEffect(() => {
    const pane = paneRef.current;
    if (pane == null) return;
    const onScroll = () => {
      followTailRef.current =
        distanceFromBottom(pane) <= FOLLOW_TAIL_THRESHOLD_PX;
    };
    pane.addEventListener("scroll", onScroll, { passive: true });
    return () => pane.removeEventListener("scroll", onScroll);
  }, []);

  useLayoutEffect(() => {
    if (!followTailRef.current || lastEventId == null) return;
    const pane = paneRef.current;
    if (pane == null) return;
    pane.scrollTop = pane.scrollHeight;
  }, [events.length, lastEventId]);

  useEffect(() => {
    if (selectedEventId == null) return;
    const node = rowRefs.current.get(selectedEventId);
    if (typeof node?.scrollIntoView !== "function") return;
    node.scrollIntoView({
      block: "nearest",
      inline: "nearest",
    });
  }, [selectedEventId]);

  return (
    <div
      ref={paneRef}
      className="min-h-0 min-w-0 flex-1 overflow-auto rounded-none border-0 bg-transparent"
      data-testid="trajectory-ledger-pane"
    >
      <table className="[--trajectory-turn-accent:color-mix(in_srgb,var(--primary)_22%,var(--popover))] w-full min-w-0 table-fixed border-spacing-0 text-xs leading-[18px] text-foreground">
        <tbody>
          {events.map((event, index) => {
            const row = toLedgerRow(event);
            const selected = selectedEventId === row.id;
            const prevTurn = events[index - 1]?.turn_id;
            const turnStart =
              event.turn_id != null && event.turn_id !== prevTurn;
            const turnNumber =
              event.turn_id != null
                ? turnNumbers.get(event.turn_id)
                : undefined;
            const turnLabel =
              turnNumber != null ? `T${turnNumber}` : event.turn_id;
            const showRequest =
              row.kind === "assistant" &&
              row.requestSeq != null &&
              !row.collapsedSummary;
            const accessibleName = row.collapsedSummary
              ? row.content || row.title
              : [
                  showRequest ? `Request #${row.requestSeq}` : null,
                  row.kindLabel,
                  row.kind === "tool"
                    ? [row.title, row.toolArgs, row.toolResult, row.content]
                        .filter(Boolean)
                        .filter(
                          (part, partIndex, all) =>
                            all.indexOf(part) === partIndex,
                        )
                        .join(" ")
                    : row.toolCallOnly
                    ? [row.title, row.content]
                        .filter(Boolean)
                        .filter(
                          (part, partIndex, all) =>
                            all.indexOf(part) === partIndex,
                        )
                        .join(" ")
                    : row.content || row.title,
                ]
                  .filter(Boolean)
                  .join(", ");

            const activate = () => {
              if (
                row.collapsedSummary &&
                row.collapsedParentId &&
                onExpandCollapsed
              ) {
                onExpandCollapsed(
                  row.collapsedParentId,
                  row.collapsedSummaryKind ?? "assistant",
                );
                return;
              }
              onSelect(row.id);
            };

            return (
              <Fragment key={row.id}>
                <tr
                  ref={(node) => {
                    if (node) rowRefs.current.set(row.id, node);
                    else rowRefs.current.delete(row.id);
                  }}
                  className={cn(
                    "cursor-pointer hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring focus-visible:-outline-offset-2 data-[focus-match=false]:opacity-40 data-[search-match=false]:opacity-40",
                    selected &&
                      "bg-[color-mix(in_srgb,var(--primary)_10%,transparent)]",
                    row.isError &&
                      "bg-[color-mix(in_srgb,var(--destructive)_8%,transparent)]",
                    row.collapsedSummary && "[&_td]:py-0.5",
                  )}
                  data-kind={
                    row.collapsedSummary ? "collapsed-summary" : row.kind
                  }
                  data-turn-start={
                    turnStart && !row.collapsedSummary ? "true" : undefined
                  }
                  data-selected={selected ? "true" : "false"}
                  data-focus-match={matchAttr(focusEventIds, row.id)}
                  data-search-match={matchAttr(searchMatchIds, row.id)}
                  tabIndex={0}
                  role="button"
                  aria-selected={selected}
                  aria-label={accessibleName}
                  onClick={activate}
                  onKeyDown={(keyboardEvent) => {
                    if (
                      keyboardEvent.key === "Enter" ||
                      keyboardEvent.key === " "
                    ) {
                      keyboardEvent.preventDefault();
                      activate();
                    }
                  }}
                >
                  <td
                    className={cn(
                      CELL_BASE_CLASS,
                      "relative w-[132px] overflow-visible pr-1 pl-7 @max-[481px]/trajectory:w-[92px] @max-[481px]/trajectory:pl-5 min-[1100px]:w-[168px]",
                    )}
                  >
                    <span
                      className={cn(
                        "pointer-events-none absolute -top-px -bottom-px left-0 z-1 w-0.5 bg-[var(--trajectory-turn-accent)]",
                        turnStart && !row.collapsedSummary && "top-0",
                      )}
                      aria-hidden
                    />
                    {selected && !row.collapsedSummary ? (
                      <span
                        className="pointer-events-none absolute inset-y-0 left-0 z-2 w-[3px] bg-primary"
                        aria-hidden
                      />
                    ) : null}
                    {turnStart && turnLabel && !row.collapsedSummary ? (
                      <span
                        className="pointer-events-none absolute top-0 left-0 z-3 max-w-12 overflow-hidden rounded-br-[2px] bg-muted px-1 py-px font-mono text-[8px] leading-[10px] text-ellipsis whitespace-nowrap text-muted-foreground select-none"
                        data-testid="trajectory-turn-header"
                        title={event.turn_id ?? turnLabel}
                      >
                        {turnLabel}
                      </span>
                    ) : null}
                    {!row.collapsedSummary ? (
                      <span className="flex h-full min-w-0 items-center justify-end gap-1.5">
                        {showRequest ? (
                          <span className="flex-none text-[10px] tracking-[0.01em] text-muted-foreground tabular-nums">
                            {`Request #${row.requestSeq}`}
                          </span>
                        ) : null}
                        <span
                          className={cn(
                            "box-border inline-flex h-[19px] w-[19px] flex-none items-center justify-center gap-0 overflow-hidden rounded-[4px] border border-transparent p-0 text-[10px] leading-4 font-[650] tracking-[0.035em] select-none min-[1100px]:w-auto min-[1100px]:max-w-[92px] min-[1100px]:justify-start min-[1100px]:gap-1 min-[1100px]:px-[5px]",
                            kindTagClass(row.kind),
                          )}
                          title={row.kindLabel}
                        >
                          <KindIcon kind={row.kind} />
                          <span className="hidden min-[1100px]:inline-block min-[1100px]:max-w-[72px] min-[1100px]:overflow-hidden min-[1100px]:text-ellipsis min-[1100px]:whitespace-nowrap">
                            {row.kindLabel}
                          </span>
                        </span>
                      </span>
                    ) : null}
                  </td>
                  <td
                    className={cn(
                      CELL_BASE_CLASS,
                      "w-auto pl-1 text-foreground",
                    )}
                  >
                    <ContentCell
                      kind={row.kind}
                      title={row.title}
                      content={row.content}
                      toolArgs={row.toolArgs}
                      toolResult={row.toolResult}
                      toolCallOnly={row.toolCallOnly}
                      collapsedSummary={row.collapsedSummary}
                    />
                  </td>
                </tr>
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
