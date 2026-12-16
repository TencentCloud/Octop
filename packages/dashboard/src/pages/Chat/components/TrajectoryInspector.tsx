import { Tabs } from "@/ui";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  trajectoryApi,
  type TrajectoryEvent,
} from "../../../api/modules/trajectory";
import Markdown from "../../../components/Markdown/LazyMarkdown";
import { useServerTimezone } from "../../../hooks/useServerTimezone";
import { formatServerDateTime } from "../../../utils/formatMessageTime";
import { splitMarkdownFrontmatter } from "../../../utils/markdown";
import {
  kindLabelFor,
  formatDurationMs,
  coerceToolResultText,
  coerceToolArgsText,
} from "../utils/trajectoryModel";
import { cn } from "@octop/ui";

const FIELD_CLASS =
  "m-0 grid min-w-0 grid-cols-[minmax(4.5em,34%)_minmax(0,1fr)] items-baseline gap-2";
const DT_CLASS = "m-0 [overflow-wrap:anywhere] text-xs text-muted-foreground";
const DD_CLASS = "m-0 [overflow-wrap:anywhere] text-[13px] text-foreground";
const PREVIEW_PLAIN_CLASS =
  "m-0 box-border min-h-0 flex-1 overflow-auto rounded-[6px] border border-border bg-card px-3 py-2.5 font-mono text-xs leading-[1.5] break-words whitespace-pre-wrap text-foreground";
const SUMMARY_DL_CLASS = "m-0 flex flex-col gap-2 pt-1 pr-1 pb-0 pl-0";

const HEADER_KIND_COLOR: Record<string, string> = {
  tool: "text-warning",
  assistant: "text-[color-mix(in_srgb,#a855f7_55%,#e11d48)]",
  compacted: "text-[color-mix(in_srgb,#a855f7_55%,#e11d48)]",
  user: "text-[color-mix(in_srgb,var(--success)_72%,var(--muted-foreground))]",
  context: "text-[color-mix(in_srgb,#0891b2_78%,var(--muted-foreground))]",
};

export interface TrajectoryInspectorProps {
  agentId: string;
  threadId: string;
  event: TrajectoryEvent | null;
  /** All loaded events — used to resolve Source → Request # jumps. */
  events?: TrajectoryEvent[];
  onSelectEvent?: (eventId: string) => void;
}

function payloadNumber(
  payload: Record<string, unknown>,
  key: string,
): number | null {
  const value = payload[key];
  return typeof value === "number" ? value : null;
}

function payloadString(
  payload: Record<string, unknown>,
  key: string,
): string | null {
  const value = payload[key];
  return typeof value === "string" && value.trim() ? value : null;
}

/** Prefer the assistant row for a request; fall back to any matching event. */
export function findSourceEventId(
  events: readonly TrajectoryEvent[],
  requestSeq: number,
  currentEventId?: string,
): string | null {
  let fallback: string | null = null;
  for (const event of events) {
    if (event.request_seq !== requestSeq) continue;
    if (event.event_id === currentEventId) continue;
    if (event.kind === "assistant") return event.event_id;
    if (fallback == null) fallback = event.event_id;
  }
  return fallback;
}

function formatStartedAt(ts: number, timeZone?: string): string {
  // Trajectory timestamps are unix seconds (float); tolerate ms.
  if (!Number.isFinite(ts) || ts <= 0) return "—";
  const epochSec = ts > 1e12 ? ts / 1000 : ts;
  return formatServerDateTime(epochSec, timeZone);
}

function TimingSection({ event }: { event: TrajectoryEvent }) {
  const { t } = useTranslation();
  const timeZone = useServerTimezone();
  const total =
    payloadNumber(event.payload, "llm_duration_ms") ??
    payloadNumber(event.payload, "tool_duration_ms");
  const ttft = payloadNumber(event.payload, "ttft_ms");
  const tokPerS = payloadNumber(event.payload, "tok_per_s");
  const generation =
    total != null && ttft != null && total >= ttft ? total - ttft : null;

  const hasTiming =
    total != null || ttft != null || tokPerS != null || event.ts > 0;
  if (!hasTiming) return null;

  return (
    <details className="group/section m-0 border-t border-border pt-2" open>
      <summary className="mb-2 cursor-pointer list-none text-xs font-semibold text-muted-foreground select-none before:mr-1.5 before:inline-block before:text-muted-foreground before:transition-transform before:duration-[120ms] before:ease-in-out before:content-['▸'] group-open/section:before:rotate-90 [&::-webkit-details-marker]:hidden">
        {t("chat.trajectoryInspectorTiming", "Request Timing")}
      </summary>
      <dl className={SUMMARY_DL_CLASS}>
        <div className={FIELD_CLASS}>
          <dt className={DT_CLASS}>
            {t("chat.trajectoryInspectorStarted", "Started")}
          </dt>
          <dd className={DD_CLASS}>{formatStartedAt(event.ts, timeZone)}</dd>
        </div>
        {total != null ? (
          <div className={FIELD_CLASS}>
            <dt className={DT_CLASS}>
              {t("chat.trajectoryInspectorTotalDuration", "Total duration")}
            </dt>
            <dd className={DD_CLASS}>{formatDurationMs(total)}</dd>
          </div>
        ) : null}
        {ttft != null ? (
          <div className={FIELD_CLASS}>
            <dt className={DT_CLASS}>
              {t("chat.trajectoryInspectorTtft", "TTFT")}
            </dt>
            <dd className={DD_CLASS}>{formatDurationMs(ttft)}</dd>
          </div>
        ) : null}
        {generation != null ? (
          <div className={FIELD_CLASS}>
            <dt className={DT_CLASS}>
              {t("chat.trajectoryInspectorGeneration", "Generation")}
            </dt>
            <dd className={DD_CLASS}>{formatDurationMs(generation)}</dd>
          </div>
        ) : null}
        {tokPerS != null ? (
          <div className={FIELD_CLASS}>
            <dt className={DT_CLASS}>
              {t("chat.trajectoryInspectorThroughput", "Throughput")}
            </dt>
            <dd className={DD_CLASS}>{`${
              Number.isInteger(tokPerS) ? tokPerS : tokPerS.toFixed(1)
            } tok/s`}</dd>
          </div>
        ) : null}
      </dl>
    </details>
  );
}

function SummaryPane({
  event,
  events,
  onSelectEvent,
}: {
  event: TrajectoryEvent;
  events: TrajectoryEvent[];
  onSelectEvent?: (eventId: string) => void;
}) {
  const { t } = useTranslation();
  const model =
    event.kind === "assistant" ? payloadString(event.payload, "model") : null;
  const inputTokens = payloadNumber(event.payload, "input_tokens");
  const outputTokens = payloadNumber(event.payload, "output_tokens");
  const sourceId =
    event.request_seq != null
      ? findSourceEventId(events, event.request_seq, event.event_id)
      : null;
  const canJump =
    sourceId != null &&
    onSelectEvent != null &&
    // Jumping from a tool (or other) to its assistant; or from assistant to
    // another event in the same request is useful. Skip self-only dead ends.
    sourceId !== event.event_id;

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto pr-0.5">
      <dl className={SUMMARY_DL_CLASS}>
        <div className={FIELD_CLASS}>
          <dt className={DT_CLASS}>
            {t("chat.trajectoryInspectorKind", "Kind")}
          </dt>
          <dd className={DD_CLASS}>{kindLabelFor(event.kind)}</dd>
        </div>
        {model != null ? (
          <div className={FIELD_CLASS}>
            <dt className={DT_CLASS}>
              {t("chat.trajectoryInspectorModel", "Model")}
            </dt>
            <dd className={DD_CLASS}>{model}</dd>
          </div>
        ) : null}
        {event.request_seq != null ? (
          <div className={FIELD_CLASS}>
            <dt className={DT_CLASS}>
              {t("chat.trajectoryInspectorSource", "Source")}
            </dt>
            <dd className={DD_CLASS}>
              {canJump ? (
                <button
                  type="button"
                  className="m-0 inline-flex cursor-pointer items-center gap-0.5 border-0 bg-transparent p-0 [font:inherit] text-[13px] text-primary hover:underline focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2"
                  data-testid="trajectory-source-jump"
                  onClick={() => onSelectEvent(sourceId)}
                >
                  {`Request #${event.request_seq}`}
                  <span
                    className="text-sm leading-none text-inherit"
                    aria-hidden
                  >
                    ›
                  </span>
                </button>
              ) : (
                `Request #${event.request_seq}`
              )}
            </dd>
          </div>
        ) : null}
        <div className={FIELD_CLASS}>
          <dt className={DT_CLASS}>
            {t("chat.trajectoryInspectorStatus", "Status")}
          </dt>
          <dd className={DD_CLASS}>
            {event.is_error
              ? t("chat.trajectoryInspectorError", "Error")
              : t("chat.trajectoryInspectorCompleted", "Completed")}
          </dd>
        </div>
        {inputTokens != null || outputTokens != null ? (
          <div className={FIELD_CLASS}>
            <dt className={DT_CLASS}>
              {t("chat.trajectoryInspectorTokens", "Tokens")}
            </dt>
            <dd className={DD_CLASS}>
              {[inputTokens, outputTokens]
                .filter((value): value is number => value != null)
                .map((value) => `${value} tok`)
                .join(" · ")}
            </dd>
          </div>
        ) : null}
      </dl>
      <TimingSection event={event} />
    </div>
  );
}

function RawPane({
  agentId,
  threadId,
  eventId,
  contentSource,
}: {
  agentId: string;
  threadId: string;
  eventId: string;
  contentSource?: string | null;
}) {
  const { t } = useTranslation();
  const [text, setText] = useState("");
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setFailed(false);
    void trajectoryApi
      .event(agentId, threadId, eventId)
      .then((detail) => {
        if (!cancelled) {
          setText(JSON.stringify(detail.payload, null, 2));
        }
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [agentId, contentSource, eventId, threadId]);

  return (
    <pre
      className="m-0 box-border min-h-0 flex-1 overflow-auto rounded-[6px] border border-border bg-muted px-2.5 py-2 font-mono text-xs leading-[1.5] break-words whitespace-pre-wrap text-muted-foreground"
      data-testid="trajectory-raw"
    >
      {loading
        ? t("chat.trajectoryDetailLoading", "Loading detail…")
        : failed
        ? t("chat.trajectoryDetailError", "Failed to load event detail")
        : text}
    </pre>
  );
}

function previewTextFromDetail(
  detail: TrajectoryEvent,
  fallback: string,
): string {
  const payload = detail.payload ?? {};
  if (detail.kind === "tool") {
    return (
      coerceToolResultText(payload.result) ??
      coerceToolResultText(payload.output) ??
      coerceToolResultText(payload.content) ??
      (detail.summary || fallback)
    );
  }
  const content = payload.content;
  if (typeof content === "string" && content.trim()) return content;
  const text = payload.text;
  if (typeof text === "string" && text.trim()) return text;
  const result = coerceToolResultText(payload.result);
  if (result) return result;
  return detail.summary || fallback;
}

function PayloadPane({ event }: { event: TrajectoryEvent }) {
  const { t } = useTranslation();
  const args =
    event.payload.args ?? event.payload.arguments ?? event.payload.input;
  const text = coerceToolArgsText(args);
  return (
    <div className={PREVIEW_PLAIN_CLASS} data-testid="trajectory-payload">
      {text || t("chat.trajectoryInspectorEmptyPayload", "No payload")}
    </div>
  );
}

function PreviewPane({
  agentId,
  threadId,
  event,
}: {
  agentId: string;
  threadId: string;
  event: TrajectoryEvent;
}) {
  const { t } = useTranslation();
  const plain =
    event.kind === "tool" || event.payload.source === "model_system";
  const initial = plain
    ? coerceToolResultText(event.payload.result) ||
      coerceToolResultText(event.payload.output) ||
      event.summary ||
      ""
    : event.summary || "";
  const [text, setText] = useState(initial);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    const fallback =
      (plain
        ? coerceToolResultText(event.payload.result) ||
          coerceToolResultText(event.payload.output)
        : null) ||
      event.summary ||
      "";
    setLoading(true);
    setText(fallback);
    void trajectoryApi
      .event(agentId, threadId, event.event_id)
      .then((detail) => {
        if (!cancelled) {
          setText(previewTextFromDetail(detail, fallback));
        }
      })
      .catch(() => {
        /* keep summary fallback */
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [
    agentId,
    event.event_id,
    event.kind,
    event.payload.content_source,
    event.payload.result,
    event.payload.output,
    event.summary,
    plain,
    threadId,
  ]);

  return (
    <div
      className={
        plain
          ? PREVIEW_PLAIN_CLASS
          : "m-0 box-border min-h-0 flex-1 overflow-auto rounded-[6px] border border-border bg-card px-3 py-2.5 text-[13px] leading-[1.55] break-words text-foreground"
      }
      data-testid="trajectory-preview"
    >
      {loading && !text ? (
        t("chat.trajectoryDetailLoading", "Loading detail…")
      ) : text ? (
        plain ? (
          text
        ) : (
          <Markdown content={splitMarkdownFrontmatter(text).body || text} />
        )
      ) : null}
    </div>
  );
}

export default function TrajectoryInspector({
  agentId,
  threadId,
  event,
  events = [],
  onSelectEvent,
}: TrajectoryInspectorProps) {
  const { t } = useTranslation();

  if (event == null) {
    return (
      <div className="flex flex-1 items-center justify-center px-3 py-4 text-center text-[13px] text-muted-foreground">
        {t("chat.trajectoryInspectorPlaceholder", "Select a record")}
      </div>
    );
  }

  const kindLabel = kindLabelFor(event.kind);
  const headerLabel =
    typeof event.payload.label === "string" ? event.payload.label.trim() : "";
  const locationParts = [
    headerLabel || null,
    event.request_seq != null ? `Request #${event.request_seq}` : null,
    `Step ${event.seq}`,
  ].filter(Boolean);

  return (
    <div className="flex h-full min-h-0 w-full min-w-0 flex-1 flex-col overflow-hidden [&_[data-slot=tabs]]:flex [&_[data-slot=tabs]]:h-full [&_[data-slot=tabs]]:min-h-0 [&_[data-slot=tabs]]:flex-1 [&_[data-slot=tabs]]:flex-col [&_[data-slot=tabs-content]]:min-h-0 [&_[data-slot=tabs-content]]:flex-1 [&_[data-slot=tabs-content]]:overflow-hidden [&_[data-slot=tabs-header]]:min-w-0 [&_[data-slot=tabs-header]]:flex-none [&_[data-slot=tabs-list]]:min-w-0 [&_[data-slot=tabs-panel]]:h-full [&_[data-slot=tabs-panel]]:overflow-hidden [&_[data-slot=tabs-panel][data-state=active]]:flex [&_[data-slot=tabs-panel][data-state=active]]:h-full [&_[data-slot=tabs-panel][data-state=active]]:flex-col">
      <header className="mb-1 flex min-w-0 flex-none items-center justify-between gap-2 border-b border-border px-0 pt-0 pb-2">
        <div className="flex min-w-0 items-baseline gap-2">
          <span
            className={cn(
              "flex-none text-xs font-[650] tracking-[0.03em] text-foreground",
              HEADER_KIND_COLOR[event.kind],
            )}
            data-kind={event.kind}
          >
            {kindLabel}
          </span>
          {locationParts.length > 0 ? (
            <span className="min-w-0 overflow-hidden font-mono text-[11px] text-ellipsis whitespace-nowrap text-muted-foreground">
              {locationParts.join(" · ")}
            </span>
          ) : null}
        </div>
      </header>
      <Tabs
        destroyOnHidden
        className="min-h-0 flex-1"
        items={[
          {
            key: "summary",
            label: t("chat.trajectoryInspectorSummary", "Summary"),
            children: (
              <SummaryPane
                event={event}
                events={events}
                onSelectEvent={onSelectEvent}
              />
            ),
          },
          ...(event.kind === "tool"
            ? [
                {
                  key: "payload",
                  label: t("chat.trajectoryInspectorPayload", "Payload"),
                  children: <PayloadPane event={event} />,
                },
              ]
            : []),
          {
            key: "preview",
            label:
              event.kind === "tool"
                ? t("chat.trajectoryInspectorResult", "Result")
                : t("chat.trajectoryInspectorPreview", "Preview"),
            children: (
              <PreviewPane
                agentId={agentId}
                threadId={threadId}
                event={event}
              />
            ),
          },
          {
            key: "raw",
            label: t("chat.trajectoryInspectorRaw", "Raw"),
            children: (
              <RawPane
                agentId={agentId}
                threadId={threadId}
                eventId={event.event_id}
                contentSource={
                  typeof event.payload.content_source === "string"
                    ? event.payload.content_source
                    : null
                }
              />
            ),
          },
        ]}
      />
    </div>
  );
}
