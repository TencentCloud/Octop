import { useMemo, type ReactNode } from "react";
import { ChevronRight, Globe } from "lucide-react";
import { useTranslation } from "react-i18next";
import { cn } from "@octop/ui";
import type { HitlDecisionHandler } from "@/api/types/hitl";
import type { ChatMessage } from "../hooks/useChat";
import {
  splitAssistantTurn,
  toAnswerOnlyMessage,
  turnUsedBrowserTool,
} from "../utils/messageContent";
import { layoutAssistantTurnHitl } from "../utils/layoutAssistantTurnHitl";
import { useAgent } from "@/context/AgentContext";
import MessageBubble from "./MessageBubble";
import { ToolMediaStrip } from "./ToolMediaStrip";
import {
  TurnProcessBlocks,
  turnHasProcessSummary,
  turnHasVisibleProcess,
} from "./TurnProcessBlocks";
import { collectTurnToolMedia } from "@/utils/collectTurnToolMedia";
import { collectTurnKnowledgeCitations } from "@/utils/collectTurnKnowledgeCitations";
import { KnowledgeCitationsStrip } from "./KnowledgeCitationsStrip";
import { messageSpeakerId } from "../utils/messageGrouping";
import { isAssistantProcessLive } from "./liveAssistantTurn";
import TurnFileChangeCard from "./TurnFileChangeCard";

const TURN_INSET_CLASS =
  "grid w-full justify-center grid-cols-[var(--chat-msg-avatar-slot,48px)_minmax(0,var(--chat-column-max,960px))_var(--chat-msg-avatar-slot,48px)] gap-x-(--chat-msg-gutter,0px) max-w-full min-w-0 box-border empty:hidden *:col-start-2 *:min-w-0 max-md:grid-cols-[var(--chat-msg-avatar-slot,44px)_minmax(0,1fr)] max-md:gap-x-(--chat-msg-gutter) max-md:*:col-[2/-1]";
const ASSISTANT_TURN_ANSWER_CLASS = "min-w-0";

interface AssistantTurnViewProps {
  messages: ChatMessage[];
  agentId?: string | null;
  isStreaming?: boolean;
  /** True while this assistant turn is still being generated (incl. between tool calls). */
  isTurnInProgress?: boolean;
  /** This group sits after the latest user message, even if the session flag is idle. */
  afterLatestUser?: boolean;
  /**
   * Speakers still generating in the session store (survives tool gaps after
   * the composer unlocks). Empty string = unlabeled host.
   */
  liveSpeakers?: ReadonlyArray<string>;
  onRegenerate?: (messageId: string) => void;
  onDisableStreamUsage?: () => Promise<boolean>;
  onEditUserMessage?: (messageId: string, newText: string) => void;
  onForkAssistantMessage?: (messageId: string) => void;
  forkDisabled?: boolean;
  forkDisabledHint?: string;
  onAcpPermissionSelect?: (message: string) => void;
  onHitlDecision?: HitlDecisionHandler;
  onAskDismiss?: (actions: unknown[], pendingId?: string) => void;
  onOpenBrowser?: () => void;
  onEditFile?: () => void;
  onRunShellCommand?: (code: string) => void;
  shellCommandDisabled?: boolean;
  shellCommandDisabledTitle?: string;
  compactProcess?: boolean;
  /** Public transcripts hide read-aloud. It calls the signed-in voice API. */
  readAloud?: boolean;
  /** Turn outcome line (「已停止」etc.) placed above the action row. */
  turnNotice?: ReactNode;
  hideAvatar?: boolean;
}

function hasProcessContent(
  split: ReturnType<typeof splitAssistantTurn>,
  deferLoneDecision = false,
): boolean {
  return turnHasVisibleProcess(split, { deferLoneDecision });
}

function TurnErrorBubbles({
  messages,
  agentId,
  showAvatar,
  onRegenerate,
  onDisableStreamUsage,
  onEditUserMessage,
  onForkAssistantMessage,
  forkDisabled,
  forkDisabledHint,
  onRunShellCommand,
  shellCommandDisabled,
  shellCommandDisabledTitle,
  readAloud = true,
}: {
  messages: ChatMessage[] | undefined;
  agentId?: string | null;
  showAvatar: boolean;
  onRegenerate?: (messageId: string) => void;
  onDisableStreamUsage?: () => Promise<boolean>;
  onEditUserMessage?: (messageId: string, newText: string) => void;
  onForkAssistantMessage?: (messageId: string) => void;
  forkDisabled?: boolean;
  forkDisabledHint?: string;
  onRunShellCommand?: (code: string) => void;
  shellCommandDisabled?: boolean;
  shellCommandDisabledTitle?: string;
  readAloud?: boolean;
}) {
  if (!messages?.length) return null;
  return (
    <>
      {messages.map((message, index) => (
        <div key={message.id} className={ASSISTANT_TURN_ANSWER_CLASS}>
          <MessageBubble
            message={message}
            agentId={agentId}
            showAvatar={showAvatar && index === 0}
            groupPosition="only"
            onRegenerate={onRegenerate}
            onDisableStreamUsage={onDisableStreamUsage}
            onEditUserMessage={onEditUserMessage}
            onForkAssistantMessage={onForkAssistantMessage}
            forkDisabled={forkDisabled}
            forkDisabledHint={forkDisabledHint}
            onRunShellCommand={onRunShellCommand}
            shellCommandDisabled={shellCommandDisabled}
            shellCommandDisabledTitle={shellCommandDisabledTitle}
            readAloud={readAloud}
          />
        </div>
      ))}
    </>
  );
}

/** True when any message in this turn belongs to a still-live speaker. */
function turnHasLiveSpeaker(
  messages: ChatMessage[],
  liveSpeakers: ReadonlyArray<string>,
): boolean {
  if (liveSpeakers.length === 0) return false;
  const live = new Set(liveSpeakers);
  for (const message of messages) {
    if (live.has(messageSpeakerId(message))) return true;
  }
  return false;
}

export default function AssistantTurnView({
  messages,
  agentId: agentIdProp,
  isTurnInProgress = false,
  afterLatestUser = false,
  liveSpeakers = [],
  onRegenerate,
  onDisableStreamUsage,
  onEditUserMessage,
  onForkAssistantMessage,
  forkDisabled,
  forkDisabledHint,
  onAcpPermissionSelect,
  onHitlDecision,
  onAskDismiss,
  onOpenBrowser,
  onEditFile,
  onRunShellCommand,
  shellCommandDisabled,
  shellCommandDisabledTitle,
  compactProcess = false,
  readAloud = true,
  turnNotice,
  hideAvatar = false,
}: AssistantTurnViewProps) {
  const { t } = useTranslation();
  const { activeAgentId } = useAgent((state) => ({
    activeAgentId: state.activeAgentId,
  }));
  const agentId = agentIdProp ?? activeAgentId;
  const speakerAgentId =
    messages.map((item) => messageSpeakerId(item)).find(Boolean) || agentId;

  const speakerLive = turnHasLiveSpeaker(messages, liveSpeakers);
  const hasStreamingMsg = messages.some((m) => m.status === "streaming");
  const turnStreaming = isAssistantProcessLive({
    isTurnInProgress,
    afterLatestUser,
    hasStreamingMessage: hasStreamingMsg,
    speakerLive,
  });

  const hitlLayout = useMemo(
    () => layoutAssistantTurnHitl(messages),
    [messages],
  );
  const hasPendingHitl = messages.some((m) => m.hitlData?.status === "pending");

  const splitOpts = useMemo(
    () => ({ joinAnswerFragments: turnStreaming }),
    [turnStreaming],
  );

  const segmentProcess = useMemo(
    () =>
      hitlLayout.segments.map((seg) => ({
        split: splitAssistantTurn(seg.processMessages, splitOpts),
        hitl: seg.hitlMessage,
      })),
    [hitlLayout, splitOpts],
  );
  const trailingSplit = useMemo(
    () => splitAssistantTurn(hitlLayout.trailingMessages, splitOpts),
    [hitlLayout, splitOpts],
  );

  const fullSplit = useMemo(
    () => splitAssistantTurn(messages, splitOpts),
    [messages, splitOpts],
  );

  const toolMedia = useMemo(
    () => collectTurnToolMedia(fullSplit, speakerAgentId),
    [fullSplit, speakerAgentId],
  );
  const knowledgeCitations = useMemo(
    () => collectTurnKnowledgeCitations(fullSplit),
    [fullSplit],
  );

  const usedBrowser = turnUsedBrowserTool(fullSplit);
  const showOpenBrowser = usedBrowser && !!onOpenBrowser;
  // The change card mounts whenever the dock handler exists — turns whose
  // files were written by a subagent are invisible to the client-side tool
  // scan, and only the server summary knows about them. The card itself
  // renders nothing when neither source has files. Turn *visibility* keeps
  // the cheap client gate so empty placeholder turns stay unrendered.
  const showEditFile = !!onEditFile;
  // The card alone makes a turn visible: server-only file changes
  // (subagent writes) must keep an otherwise quiet turn rendered, and a
  // streaming write-tool turn stays visible in compact-process mode.
  // Empty placeholders collapse via the .turnInset:empty rule.
  const editFileVisible = showEditFile;
  const hasToolMedia =
    toolMedia.images.length > 0 ||
    toolMedia.videos.length > 0 ||
    toolMedia.files.length > 0;

  // A decision stamp often lands before the first tool. Showing it on its
  // own, then folding it in, flashes a one-line row. Hold that row until the
  // reply has tools or the turn settles.
  const finishedDurationMs = turnStreaming
    ? undefined
    : [...messages].reverse().find((item) => item.durationMs != null)
        ?.durationMs;

  const deferLoneDecision = turnStreaming && !hasPendingHitl;
  const firstProcessSegmentIdx = compactProcess
    ? -1
    : segmentProcess.findIndex(({ split }) =>
        hasProcessContent(split, deferLoneDecision),
      );
  const firstSummaryIdx = compactProcess
    ? -1
    : segmentProcess.findIndex(({ split }) =>
        turnHasProcessSummary(split, { deferLoneDecision }),
      );
  const showTrailingProcess =
    !compactProcess && hasProcessContent(trailingSplit, deferLoneDecision);
  const trailingHasSummary =
    !compactProcess &&
    turnHasProcessSummary(trailingSplit, { deferLoneDecision });
  const anyProcessShown = firstProcessSegmentIdx >= 0 || showTrailingProcess;

  const isWrapupTurn = messages.some((item) => item.teamWrapup);
  const hasVisibleTurn =
    anyProcessShown ||
    segmentProcess.some(
      ({ split }) =>
        split.answerMessage || (split.errorMessages?.length ?? 0) > 0,
    ) ||
    hitlLayout.segments.length > 0 ||
    Boolean(trailingSplit.answerMessage) ||
    (trailingSplit.errorMessages?.length ?? 0) > 0 ||
    hasToolMedia ||
    knowledgeCitations.length > 0 ||
    showOpenBrowser ||
    editFileVisible ||
    Boolean(turnNotice);
  // A decision-only placeholder has no row yet. Rendering an empty turn
  // would shift the layout before the avatar and the first status settle.
  if (!hasVisibleTurn) return null;

  // The notice rides inside the trailing answer bubble. Turns stopped before
  // any trailing answer text exists (including after a HITL segment) still
  // need the line, so it falls back to its own row above turn action buttons.
  const noticeInAnswerBubble = Boolean(trailingSplit.answerMessage);

  const trailingBody = (
    <>
      {showTrailingProcess ? (
        <>
          <TurnProcessBlocks
            split={trailingSplit}
            isStreaming={turnStreaming && !hasPendingHitl}
            durationMs={firstSummaryIdx < 0 ? finishedDurationMs : undefined}
            onAcpPermissionSelect={onAcpPermissionSelect}
            hideToolMedia={hasToolMedia}
            agentId={speakerAgentId}
            showAvatar={
              !hideAvatar && firstSummaryIdx < 0 && trailingHasSummary
            }
          />
        </>
      ) : null}
      {hasToolMedia && (
        <div data-slot="turn-inset" className={TURN_INSET_CLASS}>
          <ToolMediaStrip
            images={toolMedia.images}
            videos={toolMedia.videos}
            files={toolMedia.files}
            agentId={speakerAgentId}
          />
        </div>
      )}
      {trailingSplit.answerMessage ? (
        <div className={ASSISTANT_TURN_ANSWER_CLASS}>
          <MessageBubble
            message={toAnswerOnlyMessage(trailingSplit.answerMessage)}
            statusNotice={turnNotice}
            agentId={agentId}
            showAvatar={
              !hideAvatar && firstSummaryIdx < 0 && !trailingHasSummary
            }
            onRegenerate={onRegenerate}
            onDisableStreamUsage={onDisableStreamUsage}
            onEditUserMessage={onEditUserMessage}
            onForkAssistantMessage={onForkAssistantMessage}
            forkDisabled={forkDisabled}
            forkDisabledHint={forkDisabledHint}
            groupPosition="only"
            onRunShellCommand={onRunShellCommand}
            shellCommandDisabled={shellCommandDisabled}
            shellCommandDisabledTitle={shellCommandDisabledTitle}
            readAloud={readAloud}
          />
        </div>
      ) : null}
      <TurnErrorBubbles
        messages={trailingSplit.errorMessages}
        agentId={agentId}
        showAvatar={
          !hideAvatar &&
          firstSummaryIdx < 0 &&
          !trailingHasSummary &&
          !trailingSplit.answerMessage
        }
        onRegenerate={onRegenerate}
        onDisableStreamUsage={onDisableStreamUsage}
        onEditUserMessage={onEditUserMessage}
        onForkAssistantMessage={onForkAssistantMessage}
        forkDisabled={forkDisabled}
        forkDisabledHint={forkDisabledHint}
        onRunShellCommand={onRunShellCommand}
        shellCommandDisabled={shellCommandDisabled}
        shellCommandDisabledTitle={shellCommandDisabledTitle}
        readAloud={readAloud}
      />
      {knowledgeCitations.length > 0 ? (
        <div data-slot="turn-inset" className={TURN_INSET_CLASS}>
          <KnowledgeCitationsStrip citations={knowledgeCitations} />
        </div>
      ) : null}
      {turnNotice && !noticeInAnswerBubble ? (
        <div data-slot="turn-inset" className={TURN_INSET_CLASS}>
          <div className="mt-1.5">{turnNotice}</div>
        </div>
      ) : null}
      {showOpenBrowser && (
        <div data-slot="turn-inset" className={TURN_INSET_CLASS}>
          <button
            type="button"
            className={cn(
              "group/open-browser mt-1.5 inline-flex w-fit max-w-full cursor-pointer items-center gap-2 justify-self-start rounded-lg border border-border bg-card px-3.5 py-2 text-[13px] font-medium leading-[1.4] text-foreground shadow-xs transition-[color,background,border-color] duration-150 ease-[ease] hover:border-[color-mix(in_srgb,var(--foreground)_20%,var(--border))] hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2",
              turnStreaming &&
                "border-[color-mix(in_srgb,var(--primary)_42%,transparent)] bg-[color-mix(in_srgb,var(--primary)_8%,var(--background))]",
            )}
            onClick={onOpenBrowser}
            aria-label={t("chat.openBrowser")}
          >
            <Globe
              size={16}
              strokeWidth={2}
              className="shrink-0 text-primary"
              aria-hidden="true"
            />
            <span>{t("chat.openBrowser")}</span>
            <ChevronRight
              size={14}
              className="shrink-0 text-muted-foreground transition-[transform,color] duration-150 ease-[ease] group-hover/open-browser:translate-x-0.5 group-hover/open-browser:text-foreground"
              aria-hidden="true"
            />
          </button>
        </div>
      )}
      {showEditFile && (
        <div data-slot="turn-inset" className={TURN_INSET_CLASS}>
          <TurnFileChangeCard
            messages={messages}
            // Team dispatch writes into the room host workspace, so open I/O
            // with the host id — not the speaking member.
            agentId={agentId}
            streaming={turnStreaming}
            isLatestTurn={afterLatestUser}
            onOpenList={onEditFile}
          />
        </div>
      )}
    </>
  );

  return (
    <div className="group/assistant-turn mb-4 flex flex-col gap-1 has-[>[data-slot=turn-inset]:empty:only-child]:hidden **:data-[slot=ai-message]:mb-0">
      {segmentProcess.map(({ split, hitl }, idx) => {
        const showProcess =
          !compactProcess && hasProcessContent(split, deferLoneDecision);
        // Freeze process spinner while a pending approval card is open.
        const processStreaming =
          turnStreaming &&
          !hasPendingHitl &&
          idx === segmentProcess.length - 1 &&
          hitlLayout.trailingMessages.length === 0;
        return (
          <div key={hitl.id} className="flex flex-col gap-1">
            {showProcess ? (
              <>
                <TurnProcessBlocks
                  split={split}
                  isStreaming={processStreaming}
                  durationMs={
                    idx === firstSummaryIdx ? finishedDurationMs : undefined
                  }
                  onAcpPermissionSelect={onAcpPermissionSelect}
                  hideToolMedia={hasToolMedia}
                  agentId={speakerAgentId}
                  showAvatar={!hideAvatar && idx === firstSummaryIdx}
                />
              </>
            ) : null}
            {split.answerMessage ? (
              <div className={ASSISTANT_TURN_ANSWER_CLASS}>
                <MessageBubble
                  message={toAnswerOnlyMessage(split.answerMessage)}
                  agentId={agentId}
                  showAvatar={!hideAvatar && !showProcess}
                  groupPosition="only"
                  onRegenerate={onRegenerate}
                  onDisableStreamUsage={onDisableStreamUsage}
                  onEditUserMessage={onEditUserMessage}
                  onForkAssistantMessage={onForkAssistantMessage}
                  forkDisabled={forkDisabled}
                  forkDisabledHint={forkDisabledHint}
                  onRunShellCommand={onRunShellCommand}
                  shellCommandDisabled={shellCommandDisabled}
                  shellCommandDisabledTitle={shellCommandDisabledTitle}
                  readAloud={readAloud}
                />
              </div>
            ) : null}
            <TurnErrorBubbles
              messages={split.errorMessages}
              agentId={agentId}
              showAvatar={!hideAvatar && !showProcess && !split.answerMessage}
              onRegenerate={onRegenerate}
              onDisableStreamUsage={onDisableStreamUsage}
              onEditUserMessage={onEditUserMessage}
              onForkAssistantMessage={onForkAssistantMessage}
              forkDisabled={forkDisabled}
              forkDisabledHint={forkDisabledHint}
              onRunShellCommand={onRunShellCommand}
              shellCommandDisabled={shellCommandDisabled}
              shellCommandDisabledTitle={shellCommandDisabledTitle}
              readAloud={readAloud}
            />
            <MessageBubble
              message={hitl}
              agentId={agentId}
              onHitlDecision={onHitlDecision}
              onAskDismiss={onAskDismiss}
              groupPosition="only"
              readAloud={readAloud}
            />
          </div>
        );
      })}
      {isWrapupTurn ? (
        <div className="mt-1.5 grid w-full justify-center grid-cols-[var(--chat-msg-avatar-slot,48px)_minmax(0,var(--chat-column-max,960px))_var(--chat-msg-avatar-slot,48px)] gap-x-(--chat-msg-gutter,0px) gap-y-0 border-t border-dashed border-border pt-2.5 *:col-span-full *:min-w-0 max-md:grid-cols-[var(--chat-msg-avatar-slot,44px)_minmax(0,1fr)] max-md:gap-x-(--chat-msg-gutter)">
          <span className="m-0 mb-1.5 inline-flex w-max max-w-full col-start-1 col-end-3 items-center justify-self-start rounded-full border border-border bg-muted px-2 py-px text-[11px] leading-[1.6] text-muted-foreground ms-[calc((var(--chat-msg-avatar-slot,48px)-36px)/2)]">
            {t("chat.teamWrapupBadge", { defaultValue: "主持人总结" })}
          </span>
          {trailingBody}
        </div>
      ) : (
        trailingBody
      )}
    </div>
  );
}
