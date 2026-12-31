import { memo, useEffect, useMemo, useRef, useState } from "react";
import { Brain, ChevronRight, LoaderCircle, Scale } from "lucide-react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import {
  Badge,
  cn,
  CollapsibleTrigger,
  Reasoning,
  ReasoningContent,
  ReasoningTrigger,
  Shimmer,
  Tool,
  ToolContent,
  ToolHeader,
} from "@octop/ui";
import Markdown from "@/components/Markdown/LazyMarkdown";
import type { DecisionNotice } from "../hooks/useChat";
import type {
  AssistantTurnSplit,
  ThinkingProcessItem,
} from "../utils/messageContent";
import { countProcessStats } from "../utils/messageContent";
import { formatElapsedSeconds } from "../utils/formatElapsedSeconds";
import { formatDurationMs } from "../utils/trajectoryModel";
import { ToolDetailsInline } from "./MessageBubble";
import { useCollapseThinking } from "../hooks/useCollapseThinking";

const INLINE_TOOL_SECTION_CLASS = "flex flex-col gap-1";
const SCROLL_HOLD_MS = 280;

/** Keep the clicked row still while its disclosure height animates. */
function holdMessageListScroll(anchor: HTMLElement | null) {
  const scroller = anchor?.closest(".messageList");
  if (!(scroller instanceof HTMLElement)) return;
  const until = Date.now() + SCROLL_HOLD_MS;
  scroller.dataset.holdScroll = String(until);
  window.setTimeout(() => {
    if (Number(scroller.dataset.holdScroll) <= Date.now()) {
      delete scroller.dataset.holdScroll;
    }
  }, SCROLL_HOLD_MS);
}
const INLINE_TOOL_CODE_CLASS =
  "m-0 max-h-45 overflow-x-auto overflow-y-auto rounded-md bg-muted/60 px-2.5 py-1.5 font-mono text-xs leading-relaxed break-all whitespace-pre-wrap text-foreground";

function decisionTitle(notice: DecisionNotice, t: TFunction): string {
  if (notice.error === "request_failed") {
    return notice.model.trim()
      ? t("chat.decisionRequestFailedBadgeNamed", {
          model: notice.model.trim(),
          defaultValue: "决策模型 {{model}} 请求失败",
        })
      : t("chat.decisionRequestFailedBadge", {
          defaultValue: "决策请求失败",
        });
  }
  return notice.model.trim()
    ? t("chat.decisionBadgeNamed", {
        model: notice.model.trim(),
        defaultValue: "决策模型 {{model}} 已介入",
      })
    : t("chat.decisionBadge", { defaultValue: "决策模型已介入" });
}

function decisionPartLabel(
  kind: DecisionNotice["parts"][number]["kind"],
  t: TFunction,
): string {
  return t(
    kind === "skill"
      ? "chat.decisionSkill"
      : kind === "tool"
        ? "chat.decisionTool"
        : kind === "member"
          ? "chat.decisionMember"
          : "chat.decisionResult",
    {
      defaultValue:
        kind === "skill"
          ? "技能"
          : kind === "tool"
            ? "工具"
            : kind === "member"
              ? "成员"
              : "结果评估",
    },
  );
}

function decisionPartBody(
  part: DecisionNotice["parts"][number],
  t: TFunction,
): string {
  if (part.kept == null) {
    return t("chat.decisionPartUnchanged", {
      label: "",
      defaultValue: "保持原样",
    }).trim();
  }
  if (part.kept.length === 0) {
    if (part.kind === "tool") {
      return t("chat.decisionToolsBasic", { defaultValue: "只保留基本工具" });
    }
    if (part.kind === "member") {
      return t("chat.decisionMembersNone", { defaultValue: "不再派工" });
    }
    return t("chat.decisionPartUnchanged", {
      label: "",
      defaultValue: "保持原样",
    }).trim();
  }
  return part.kept
    .map((item) =>
      typeof item.score === "number"
        ? `${item.name}  ${item.score.toFixed(2)}`
        : item.name,
    )
    .join("\n");
}

/** Same chrome as a built-in tool row, for one decision-model pass. */
export function DecisionToolRow({ notice }: { notice: DecisionNotice }) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const title = decisionTitle(notice, t);
  const parts = notice.empty ? [] : notice.parts;
  return (
    <Tool open={expanded} onOpenChange={setExpanded}>
      <ToolHeader
        title={title}
        className={cn(
          expanded &&
            "sticky top-(--chat-process-avatar-size,36px) z-10 bg-card/95 backdrop-blur-xs",
        )}
        icon={
          <Scale
            className="size-3.5 shrink-0 text-muted-foreground"
            aria-hidden
          />
        }
        state={
          notice.error === "request_failed"
            ? "output-error"
            : "output-available"
        }
        stateLabel={
          notice.error === "request_failed"
            ? t("chat.decisionRequestFailedStatus", { defaultValue: "失败" })
            : t("common.done", { defaultValue: "完成" })
        }
      />
      <ToolContent>
        {notice.empty ? (
          <div className={INLINE_TOOL_SECTION_CLASS}>
            <pre className={INLINE_TOOL_CODE_CLASS}>
              {notice.error === "request_failed"
                ? t("chat.decisionRequestFailed", {
                    detail: notice.errorDetail || "unknown error",
                    defaultValue:
                      "决策服务多次请求失败（{{detail}}），本轮保持原样",
                  })
                : t("chat.decisionEmpty", { defaultValue: "本轮保持原样" })}
            </pre>
          </div>
        ) : (
          parts.map((part) => (
            <div key={part.kind} className={INLINE_TOOL_SECTION_CLASS}>
              <Badge
                variant="outline"
                className="w-fit text-[11px] uppercase tracking-wider text-muted-foreground"
              >
                {decisionPartLabel(part.kind, t)}
              </Badge>
              <pre className={INLINE_TOOL_CODE_CLASS}>
                {decisionPartBody(part, t)}
              </pre>
            </div>
          ))
        )}
      </ToolContent>
    </Tool>
  );
}

function extractThinkingPreview(content: string): string {
  for (const rawLine of content.split(/\r?\n/)) {
    const cleaned = rawLine
      .replace(/^\s*(?:>+|#+|[-*+]|\d+\.)\s+/, "")
      .replace(/\*\*/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (cleaned) return cleaned;
  }
  return "";
}

function ThinkingStepRow({
  item,
  isStreaming,
  streamId,
}: {
  item: ThinkingProcessItem;
  isStreaming: boolean;
  streamId: string;
}) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const desc = useMemo(
    () => extractThinkingPreview(item.content),
    [item.content],
  );
  const stepStreaming = Boolean(item.isStreaming && isStreaming);
  const durationLabel =
    !stepStreaming && item.durationMs != null
      ? formatDurationMs(item.durationMs)
      : null;

  return (
    <Tool
      open={expanded}
      onOpenChange={(open) => {
        const anchor = document.activeElement;
        if (anchor instanceof HTMLElement) holdMessageListScroll(anchor);
        setExpanded(open);
      }}
      data-thinking-step="1"
      className="rounded-lg border border-transparent bg-transparent shadow-none"
    >
      <CollapsibleTrigger
        render={
          <button
            type="button"
            data-slot="ai-tool-header"
            onPointerDown={(event) =>
              holdMessageListScroll(event.currentTarget)
            }
            className="flex min-h-8 w-full cursor-pointer items-center gap-2 rounded-lg border-0 bg-transparent px-1.5 py-1 text-left text-[13px] leading-normal font-normal text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground"
          >
            <Brain
              className="size-3.5 shrink-0 text-muted-foreground"
              aria-hidden
            />
            <span className="shrink-0 font-medium text-foreground">
              {t("chat.thinkingStepTitle", { defaultValue: "思考" })}
            </span>
            {desc ? (
              <span
                data-slot="ai-thinking-desc"
                className="min-w-0 flex-1 truncate text-[12px] font-normal text-muted-foreground/75"
              >
                {desc}
              </span>
            ) : null}
            {stepStreaming ? (
              <LoaderCircle
                className="ml-auto size-3.5 shrink-0 animate-spin text-muted-foreground"
                aria-hidden
              />
            ) : durationLabel ? (
              <span
                data-slot="ai-thinking-duration"
                className="ml-auto shrink-0 text-[12px] tabular-nums text-muted-foreground"
              >
                {durationLabel}
              </span>
            ) : null}
            <ChevronRight
              size={14}
              aria-hidden
              className={cn(
                "shrink-0 text-muted-foreground transition-transform duration-200",
                !stepStreaming && !durationLabel && "ml-auto",
                expanded && "rotate-90",
              )}
            />
          </button>
        }
      />
      <ToolContent className="px-2.5 py-2">
        <Markdown
          content={item.content}
          isStreaming={stepStreaming}
          streamId={streamId}
          className="!text-[13px] !leading-[1.6] !text-muted-foreground"
        />
      </ToolContent>
    </Tool>
  );
}

interface AssistantProcessSummaryProps {
  /** Fold body: thinking + plain tools (pinned rich-UI tools excluded). */
  split: AssistantTurnSplit;
  /**
   * Full turn used for the summary counts. Pinned plugin UIs are siblings of
   * this fold, but they still count as tool calls in the headline.
   */
  statsSplit?: AssistantTurnSplit;
  isStreaming?: boolean;
  /** Wall-clock time of the finished reply. Shown once the reply is done. */
  durationMs?: number;
  /** Team rooms default to collapsed thinking; solo stays expanded. */
  isTeam?: boolean;
  onAcpPermissionSelect?: (message: string) => void;
  hideToolMedia?: boolean;
  agentId?: string | null;
}

function resolveLiveProcessHint(
  split: AssistantTurnSplit,
  isStreaming: boolean,
  t: (key: string, opts?: Record<string, unknown>) => string,
): string | null {
  if (!isStreaming) return null;

  const runningTool = split.processSteps.find(
    (step) =>
      step.kind === "tool" &&
      step.message.status === "streaming" &&
      !step.message.toolData?.output,
  );
  if (runningTool && runningTool.kind === "tool") {
    return t("chat.processRunningTools", {
      defaultValue: "正在调用工具",
    });
  }

  const thinkingLive = split.processSteps.some(
    (step) => step.kind === "thinking" && step.item.isStreaming,
  );
  if (thinkingLive) {
    return null;
  }

  // Tool finished, next tokens not yet — keep the fold "alive" so it does
  // not look stuck on a static count between ReAct rounds. Once the answer
  // text is on screen, the count is the status; don't keep saying we're
  // still organizing.
  const hasProcess =
    split.tools.length > 0 ||
    split.thinkings.length > 0 ||
    split.processSteps.length > 0;
  const answerText = (split.answerMessage?.content || "").trim();
  if (hasProcess && !answerText) {
    return t("chat.processOrganizing", { defaultValue: "整理结果中" });
  }

  return null;
}

/** Foldable thinking + plain tools only (no rich plugin UI). */
function AssistantProcessSummary({
  split,
  statsSplit,
  isStreaming = false,
  durationMs,
  isTeam = false,
  onAcpPermissionSelect,
  hideToolMedia = false,
  agentId = null,
}: AssistantProcessSummaryProps) {
  const { t } = useTranslation();
  const [collapseThinking] = useCollapseThinking(isTeam);
  const [expanded, setExpanded] = useState(isStreaming && !collapseThinking);
  const prevStreaming = useRef(isStreaming);
  const prevCollapseThinking = useRef(collapseThinking);
  const { toolCount, thinkingCount } = useMemo(
    () => countProcessStats(statsSplit ?? split),
    [statsSplit, split],
  );
  const thinkingLive =
    isStreaming &&
    split.processSteps.some(
      (step) => step.kind === "thinking" && step.item.isStreaming,
    );
  const liveHint = useMemo(
    () => resolveLiveProcessHint(split, isStreaming, t),
    [split, isStreaming, t],
  );
  const decisionOnly =
    toolCount === 0 && thinkingCount === 0
      ? split.processSteps.find((step) => step.kind === "decision")
      : undefined;

  // Manual toggles hold until streaming or the display preference changes.
  // History stays collapsed, and generation respects the saved preference.
  // Only collapse when streaming ends — never flicker closed between tool rounds.
  useEffect(() => {
    if (
      prevStreaming.current === isStreaming &&
      prevCollapseThinking.current === collapseThinking
    )
      return;
    const wasStreaming = prevStreaming.current;
    prevStreaming.current = isStreaming;
    prevCollapseThinking.current = collapseThinking;
    if (isStreaming) {
      setExpanded(!collapseThinking);
      return;
    }
    if (wasStreaming) {
      setExpanded(false);
    } else if (collapseThinking) {
      setExpanded(false);
    }
  }, [isStreaming, collapseThinking]);

  if (toolCount === 0 && thinkingCount === 0) {
    // While the reply is still coming in, a lone decision would paint its own
    // line and then jump into the tool fold. Wait until the turn settles.
    if (isStreaming) return null;
    return decisionOnly?.kind === "decision" ? (
      <DecisionToolRow notice={decisionOnly.notice} />
    ) : null;
  }

  const elapsedSeconds = !isStreaming ? formatElapsedSeconds(durationMs) : null;
  const summaryText = elapsedSeconds
    ? toolCount > 0
      ? t("chat.processSummaryToolsElapsed", {
          tools: toolCount,
          seconds: elapsedSeconds,
          defaultValue: "已调用 {{tools}} 次工具，耗时 {{seconds}} 秒",
        })
      : t("chat.replyElapsed", {
          seconds: elapsedSeconds,
          defaultValue: "耗时 {{seconds}} 秒",
        })
    : toolCount > 0 && thinkingCount > 0
      ? t("chat.processSummary", {
          tools: toolCount,
          thinking: thinkingCount,
          defaultValue: "已调用 {{tools}} 次工具，{{thinking}} 次深度思考",
        })
      : toolCount > 0
        ? t("chat.processSummaryToolsOnly", {
            tools: toolCount,
            defaultValue: "已调用 {{tools}} 次工具",
          })
        : t("chat.processSummaryThinkingOnly", {
            thinking: thinkingCount,
            defaultValue: "{{thinking}} 次深度思考",
          });

  return (
    <Reasoning
      open={expanded}
      onOpenChange={(open) => {
        const anchor = document.activeElement;
        if (anchor instanceof HTMLElement) holdMessageListScroll(anchor);
        setExpanded(open);
      }}
      isStreaming={isStreaming}
      className="col-start-2 box-border flex w-full min-w-0 max-w-full flex-col items-stretch self-start justify-self-center max-md:col-[2/-1] max-md:w-full max-md:min-w-0 max-md:justify-self-stretch"
    >
      <ReasoningTrigger
        onPointerDown={(event) => holdMessageListScroll(event.currentTarget)}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            holdMessageListScroll(event.currentTarget);
          }
        }}
        isStreaming={Boolean(liveHint)}
        className={cn(
          "h-(--chat-process-avatar-size,36px) items-center gap-1 px-0 py-0 font-normal hover:bg-transparent",
          liveHint && "text-foreground hover:text-foreground",
          expanded &&
            "sticky top-0 z-20 w-full bg-background/95 backdrop-blur-xs",
        )}
        aria-busy={liveHint ? true : undefined}
      >
        <span
          data-slot="trace-line"
          data-status={liveHint ? "running" : undefined}
          className="flex w-fit max-w-full min-w-0 items-center gap-1 text-sm leading-5"
        >
          {liveHint ? (
            <span
              data-slot="trace-icon"
              aria-hidden="true"
              className="me-1 flex size-4 shrink-0 items-center justify-center"
            >
              <LoaderCircle className="size-4 animate-spin" />
            </span>
          ) : null}
          <span data-slot="trace-title" className="min-w-0 truncate">
            {liveHint ? (
              <Shimmer className="max-w-full overflow-hidden text-ellipsis whitespace-nowrap">
                {liveHint}
              </Shimmer>
            ) : thinkingLive ? (
              <Shimmer className="max-w-full overflow-hidden text-ellipsis whitespace-nowrap">
                {summaryText}
              </Shimmer>
            ) : (
              summaryText
            )}
          </span>
          <ChevronRight
            size={16}
            aria-hidden
            className="size-4 shrink-0 transition-transform group-data-open/reasoning:rotate-90"
          />
        </span>
      </ReasoningTrigger>
      <ReasoningContent className="flex flex-col gap-0.5">
        {split.processSteps.map((step, idx) => {
          const isFirst = idx === 0;
          const isLast = idx === split.processSteps.length - 1;
          const dotY = 17;
          const dotClearance = 5.5;
          const rail = (
            <>
              {!isFirst ? (
                <span
                  aria-hidden="true"
                  data-slot="process-rail-top"
                  className="pointer-events-none absolute top-0 left-[7.5px] w-px bg-border/80"
                  style={{ height: Math.max(0, dotY - dotClearance) }}
                />
              ) : null}
              {!isLast ? (
                <span
                  aria-hidden="true"
                  data-slot="process-rail-bottom"
                  className="pointer-events-none absolute -bottom-0.5 left-[7.5px] w-px bg-border/80"
                  style={{ top: dotY + dotClearance }}
                />
              ) : null}
              <span
                aria-hidden="true"
                data-slot="process-rail-dot"
                className="pointer-events-none absolute left-[5.5px] z-1 size-[5px] -translate-y-1/2 rounded-full bg-muted-foreground/50 ring-[3px] ring-background"
                style={{ top: dotY }}
              />
            </>
          );
          if (step.kind === "decision") {
            return (
              <div key="decision" className="relative min-w-0 pl-6">
                {rail}
                <DecisionToolRow notice={step.notice} />
              </div>
            );
          }
          if (step.kind === "thinking") {
            return (
              <div
                key={`${step.item.messageId}-thinking-${idx}`}
                className="relative min-w-0 max-w-full pl-6"
              >
                {rail}
                <ThinkingStepRow
                  item={step.item}
                  isStreaming={isStreaming}
                  streamId={`${step.item.messageId}:thinking:${idx}`}
                />
              </div>
            );
          }
          return (
            <div key={step.message.id} className="relative min-w-0 pl-6">
              {rail}
              {step.message.toolData && (
                <ToolDetailsInline
                  toolData={step.message.toolData}
                  isStreaming={
                    step.message.status === "streaming" && isStreaming
                  }
                  durationMs={step.message.durationMs}
                  onAcpPermissionSelect={onAcpPermissionSelect}
                  hideMediaPreview={hideToolMedia}
                  agentId={agentId}
                />
              )}
            </div>
          );
        })}
      </ReasoningContent>
    </Reasoning>
  );
}

export default memo(AssistantProcessSummary);
