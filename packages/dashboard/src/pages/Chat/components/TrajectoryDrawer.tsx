import { clamp } from "es-toolkit";
import {
  Button,
  Empty,
  Space,
  Spin,
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  cn,
} from "@octop/ui";
import { Download, RefreshCw, X } from "lucide-react";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import { message } from "@/utils/message";
import { trajectoryApi } from "@/api/modules/trajectory";
import { saveBlobAsFile } from "@/utils/saveBlobAsFile";
import { useIsMobile } from "@/hooks/useIsMobile";
import { useTrajectorySession } from "../hooks/useTrajectorySession";
import {
  collapseCallRows,
  collapseTurnRows,
  collapsibleAssistantIds,
  ensureToolCallParents,
  filterRows,
  toLedgerRow,
} from "../utils/trajectoryModel";
import {
  deriveSwimlaneSpans,
  trajectoryFocusEventIds,
  type TrajectoryTimeRange,
} from "../utils/trajectoryTimeline";
import TrajectoryInspector from "./TrajectoryInspector";
import TrajectoryLedger from "./TrajectoryLedger";
import TrajectoryMetricsBar from "./TrajectoryMetricsBar";
import TrajectoryTimeline from "./TrajectoryTimeline";
import TrajectoryToolbar from "./TrajectoryToolbar";

const BODY_CLASS =
  "@container/trajectory box-border flex min-h-0 min-w-0 flex-1 flex-col gap-1.5 overflow-hidden bg-background px-4 pt-2 pb-2.5 max-md:px-3 max-md:py-2.5";
const STATUS_CLASS =
  "flex min-h-0 flex-1 flex-col items-center justify-center gap-2 p-6";

export interface TrajectoryDrawerProps {
  agentId: string;
  threadId: string | null;
  open: boolean;
  onClose: () => void;
  /** Chat dock tab: fill the shared panel instead of a separate drawer. */
  embedded?: boolean;
}

const EMPTY_IDS = new Set<string>();
const INSPECTOR_RATIO_DEFAULT = 38;
const INSPECTOR_RATIO_MIN = 22;
const INSPECTOR_RATIO_MAX = 72;

export default function TrajectoryDrawer({
  agentId,
  threadId,
  open,
  onClose,
  embedded = false,
}: TrajectoryDrawerProps) {
  const { t } = useTranslation();
  const isMobile = useIsMobile();
  const {
    events,
    metrics,
    loading,
    error,
    retry,
    hasMore,
    loadEarlier,
    refresh,
  } = useTrajectorySession({
    agentId,
    threadId,
    visible: open,
  });
  const [durationOn, setDurationOn] = useState(false);
  const [collapseTurn, setCollapseTurn] = useState(false);
  const [collapsedAssistants, setCollapsedAssistants] =
    useState<ReadonlySet<string>>(EMPTY_IDS);
  const [query, setQuery] = useState("");
  const [range, setRange] = useState<TrajectoryTimeRange | null>(null);
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [inspectorRatio, setInspectorRatio] = useState(INSPECTOR_RATIO_DEFAULT);
  const [splitterDragging, setSplitterDragging] = useState(false);
  const splitRef = useRef<HTMLDivElement>(null);
  const splitterDraggingRef = useRef(false);

  const selectRecord = (eventId: string) => {
    setSelectedEventId(eventId);
    setInspectorOpen(true);
  };

  const onSplitterPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (splitRef.current == null) return;
    event.preventDefault();
    splitterDraggingRef.current = true;
    setSplitterDragging(true);
    if (Number.isFinite(event.pointerId)) {
      event.currentTarget.setPointerCapture(event.pointerId);
    }
  };

  const onSplitterPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!splitterDraggingRef.current) return;
    const split = splitRef.current;
    if (split == null) return;
    const rect = split.getBoundingClientRect();
    const clientY = event.clientY;
    if (rect.height <= 0 || !Number.isFinite(clientY)) return;
    const ratio = ((rect.bottom - clientY) / rect.height) * 100;
    setInspectorRatio(clamp(ratio, INSPECTOR_RATIO_MIN, INSPECTOR_RATIO_MAX));
  };

  const onSplitterPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    splitterDraggingRef.current = false;
    setSplitterDragging(false);
    if (
      Number.isFinite(event.pointerId) &&
      event.currentTarget.hasPointerCapture?.(event.pointerId)
    ) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  useEffect(() => {
    setRange(null);
    setSelectedEventId(null);
    setInspectorOpen(false);
    setQuery("");
    setCollapseTurn(false);
    setCollapsedAssistants(EMPTY_IDS);
    setDurationOn(false);
  }, [agentId, threadId]);

  const mode = durationOn ? "duration" : "sequence";
  const toolCallOnlyLabel = t(
    "chat.trajectoryToolCallOnly",
    "(tool call only)",
  );

  const displayEvents = useMemo(
    () => ensureToolCallParents(events, toolCallOnlyLabel),
    [events, toolCallOnlyLabel],
  );
  const assistantIdsWithTools = useMemo(
    () => collapsibleAssistantIds(displayEvents),
    [displayEvents],
  );
  const allCallsCollapsed =
    assistantIdsWithTools.length > 0 &&
    assistantIdsWithTools.every((id) => collapsedAssistants.has(id));

  const ledgerEvents = useMemo(() => {
    const callSummary = (count: number, names: readonly string[]) => {
      const namesJoined = names.join(", ");
      if (count === 1) {
        return t(
          "chat.trajectoryCollapsedToolCallOne",
          "{{count}} tool call · {{names}}",
          {
            count,
            names: namesJoined,
          },
        );
      }
      return t(
        "chat.trajectoryCollapsedToolCallMany",
        "{{count}} tool calls · {{names}}",
        {
          count,
          names: namesJoined,
        },
      );
    };
    const turnSummary = (steps: number, toolCalls: number) =>
      t(
        "chat.trajectoryCollapsedTurn",
        "{{steps}} steps · {{toolCalls}} tool calls",
        {
          steps,
          toolCalls,
        },
      );
    let rows = displayEvents;
    if (collapseTurn) {
      rows = collapseTurnRows(rows, turnSummary);
    }
    if (collapsedAssistants.size > 0) {
      rows = collapseCallRows(rows, callSummary, collapsedAssistants);
    }
    return rows;
  }, [displayEvents, collapseTurn, collapsedAssistants, t]);

  const searchMatchIds = useMemo(() => {
    if (!query.trim()) return null;
    return new Set(
      filterRows(displayEvents.map(toLedgerRow), query).map((row) => row.id),
    );
  }, [displayEvents, query]);
  const focusEventIds = useMemo(() => {
    if (range == null) return null;
    return trajectoryFocusEventIds(
      deriveSwimlaneSpans(displayEvents, mode),
      range,
    );
  }, [displayEvents, mode, range]);
  const selectedEvent =
    displayEvents.find((event) => event.event_id === selectedEventId) ?? null;

  const toggleAllCalls = () => {
    setCollapsedAssistants(() => {
      if (allCallsCollapsed) return EMPTY_IDS;
      return new Set(assistantIdsWithTools);
    });
  };

  const onExpandCollapsed = (
    parentEventId: string,
    kind: "assistant" | "turn",
  ) => {
    if (kind === "turn") {
      setCollapseTurn(false);
      return;
    }
    setCollapsedAssistants((current) => {
      if (!current.has(parentEventId)) return current;
      const next = new Set(current);
      next.delete(parentEventId);
      return next.size === 0 ? EMPTY_IDS : next;
    });
  };

  const onExport = () => {
    if (!threadId) return;
    void (async () => {
      try {
        const blob = await trajectoryApi.export(agentId, threadId);
        await saveBlobAsFile(blob, `trajectory-${threadId}.jsonl`);
      } catch {
        message.error(
          t("chat.trajectoryExportFailed", "Failed to export trajectory"),
        );
      }
    })();
  };

  const titleActions = (
    <Space
      size={isMobile ? 4 : 8}
      className="shrink-0 [&_.octop-btn]:inline-flex [&_.octop-btn]:items-center [&_.octop-btn]:justify-center max-md:[&_.octop-btn]:min-w-8 max-md:[&_.octop-btn]:px-2"
    >
      <Button
        size="small"
        icon={<RefreshCw size={13} />}
        onClick={() => refresh()}
        aria-label={t("common.refresh", "Refresh")}
      >
        {isMobile ? null : t("common.refresh", "Refresh")}
      </Button>
      <Button
        size="small"
        icon={<Download size={13} />}
        disabled={!threadId}
        onClick={() => void onExport()}
        aria-label={t("chat.trajectoryExport", "Export")}
      >
        {isMobile ? null : t("chat.trajectoryExport", "Export")}
      </Button>
    </Space>
  );

  let body: ReactNode;
  if (!threadId) {
    body = (
      <div className={STATUS_CLASS}>
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description={t(
            "chat.trajectorySelectSession",
            "Select a session to view trajectory",
          )}
        />
      </div>
    );
  } else if (loading && events.length === 0) {
    body = (
      <div className={STATUS_CLASS}>
        <Spin size="small" />
      </div>
    );
  } else if (error && events.length === 0) {
    body = (
      <div className={STATUS_CLASS}>
        <p className="m-0 text-center text-[13px] text-muted-foreground">
          {t("chat.trajectoryLoadError", "Failed to load trajectory")}
        </p>
        <button
          type="button"
          className="cursor-pointer border-0 bg-transparent p-0 font-[inherit] text-[13px] text-primary transition-opacity duration-150 hover:opacity-75 focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2"
          onClick={retry}
        >
          {t("chat.retry", "Retry")}
        </button>
      </div>
    );
  } else if (events.length === 0) {
    body = (
      <div className={STATUS_CLASS}>
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description={t("chat.trajectoryEmpty", "No trajectory events yet")}
        />
      </div>
    );
  } else {
    body = (
      <>
        <TrajectoryToolbar
          durationOn={durationOn}
          onDurationOnChange={setDurationOn}
          allTurnsCollapsed={collapseTurn}
          onToggleAllTurns={() => setCollapseTurn((value) => !value)}
          allCallsCollapsed={allCallsCollapsed}
          onToggleAllCalls={toggleAllCalls}
          searchQuery={query}
          onSearchQueryChange={setQuery}
        />
        <TrajectoryTimeline
          events={displayEvents}
          mode={mode}
          range={range}
          onRangeChange={setRange}
          selectedEventId={selectedEventId}
          searchMatchIds={searchMatchIds}
          hasEarlier={hasMore}
          onLoadEarlier={loadEarlier}
          onRecordSelect={selectRecord}
        />
        <div
          ref={splitRef}
          className={cn(
            "flex min-h-0 flex-1 gap-0 border-t border-border @max-[841px]/trajectory:flex-col",
            isMobile && "flex-col",
          )}
          data-inspector-open={inspectorOpen ? "true" : "false"}
        >
          <div
            className={cn(
              "flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden @max-[841px]/trajectory:flex-[1_1_0] @max-[841px]/trajectory:max-w-none",
              isMobile && "flex-[1_1_0]",
            )}
          >
            <TrajectoryLedger
              events={ledgerEvents}
              selectedEventId={selectedEventId}
              onSelect={selectRecord}
              onExpandCollapsed={onExpandCollapsed}
              focusEventIds={focusEventIds}
              searchMatchIds={searchMatchIds}
            />
          </div>
          {inspectorOpen ? (
            <div
              className={cn(
                "group/splitter hidden flex-[0_0_8px] touch-none cursor-row-resize items-center justify-center @max-[841px]/trajectory:flex",
                isMobile && "flex",
              )}
              role="separator"
              aria-orientation="horizontal"
              aria-valuemin={INSPECTOR_RATIO_MIN}
              aria-valuemax={INSPECTOR_RATIO_MAX}
              aria-valuenow={Math.round(inspectorRatio)}
              aria-label={t(
                "chat.trajectoryResizeSplit",
                "Drag to resize the panes",
              )}
              onPointerDown={onSplitterPointerDown}
              onPointerMove={onSplitterPointerMove}
              onPointerUp={onSplitterPointerUp}
              onPointerCancel={onSplitterPointerUp}
            >
              <span
                className={cn(
                  "h-0.5 w-7 rounded-[1px] bg-(--border) group-hover/splitter:h-0.75 group-hover/splitter:bg-primary",
                  splitterDragging && "h-0.75 bg-primary",
                )}
              />
            </div>
          ) : null}
          <div
            className={cn(
              "relative flex min-h-0 min-w-0 flex-[0_0_38%] max-w-[40%] flex-col overflow-hidden border-l border-border pt-2 pr-0 pb-0 pl-3 *:min-h-0 *:flex-1 @max-[841px]/trajectory:max-w-none @max-[841px]/trajectory:flex-[1_1_0] @max-[841px]/trajectory:border-t @max-[841px]/trajectory:border-l-0 @max-[841px]/trajectory:border-border @max-[841px]/trajectory:px-0 @max-[841px]/trajectory:pt-2 @max-[841px]/trajectory:pb-0",
              isMobile &&
                "max-w-none flex-[1_1_0] border-t border-l-0 border-border px-0 pt-2 pb-0",
              !inspectorOpen && "@max-[841px]/trajectory:hidden",
              !inspectorOpen && isMobile && "hidden",
              inspectorOpen &&
                "@max-[841px]/trajectory:border-t-0 @max-[841px]/trajectory:pr-7",
              inspectorOpen && isMobile && "border-t-0 pr-7",
            )}
            data-testid="trajectory-inspector-pane"
            style={
              inspectorOpen ? { flex: `0 0 ${inspectorRatio}%` } : undefined
            }
          >
            <button
              type="button"
              className={cn(
                "absolute top-1.5 right-0 z-2 hidden size-6 flex-none cursor-pointer items-center justify-center rounded-[6px] border-0 bg-transparent p-0 text-muted-foreground hover:bg-muted hover:text-foreground",
                inspectorOpen && "@max-[841px]/trajectory:flex",
                inspectorOpen && isMobile && "flex",
              )}
              data-testid="trajectory-inspector-close"
              aria-label={t("common.close", "Close")}
              onClick={() => setInspectorOpen(false)}
            >
              <X size={14} />
            </button>
            <TrajectoryInspector
              agentId={agentId}
              threadId={threadId}
              event={selectedEvent}
              events={displayEvents}
              onSelectEvent={selectRecord}
            />
          </div>
        </div>
        <TrajectoryMetricsBar
          agentId={agentId}
          threadId={threadId}
          metrics={metrics}
        />
      </>
    );
  }

  if (embedded) {
    return (
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background">
        <div className="flex min-w-0 shrink-0 flex-wrap justify-end px-3 pt-2 pb-0">
          {titleActions}
        </div>
        <div className={BODY_CLASS}>{body}</div>
      </div>
    );
  }

  return (
    <Sheet
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
    >
      <SheetContent
        side="right"
        className="sm:max-w-none"
        style={{ width: isMobile ? "100%" : "80vw", maxWidth: "100vw" }}
      >
        <SheetHeader className="shrink-0 flex-row items-center justify-between gap-3 border-b border-border pr-12">
          <SheetTitle className="min-w-0 truncate text-base leading-6">
            {t("chat.trajectoryTitle", "Trajectory")}
          </SheetTitle>
          {titleActions}
        </SheetHeader>
        <div className={BODY_CLASS}>{body}</div>
      </SheetContent>
    </Sheet>
  );
}
