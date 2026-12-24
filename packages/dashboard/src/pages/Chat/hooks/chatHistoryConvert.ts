import type { TokenUsage, CallEntry } from "@/api/types";
import type { ThreadArtifact, TurnOutcome } from "@/api/modules/octopThreads";
import * as chatStore from "./chatStore";
import {
  extractToolBlocks,
  extractContentBlocks,
  extractText,
  mergeAttachments,
} from "@/utils/messageParser";
import { normalizeComposerContext } from "../utils/chatMessages";
import {
  isPlaceholderToolName,
  preferToolName,
} from "@/hooks/useToolDisplayNames";
import { parseToolExecutionFeedback } from "@/utils/toolMediaBlocks";
import { injectPendingHitlMessage } from "@/utils/injectPendingHitlMessage";
import {
  preferLocalTranscript,
  restoreUnpersistedTurn,
  serverCaughtUp,
} from "../utils/mergeHistoryTail";
import {
  clearInflightTail,
  readInflightTail,
} from "../utils/inflightTranscriptCache";
import { promoteAskUserToolMessage } from "../utils/pendingHitl";
import { rewritePeerSpeakerId } from "@/utils/remoteExpert";
import { parseDecisionNotice, type ChatMessage } from "./sseHelpers";
import {
  type InternalChatMessage,
  attachmentsFromInboundMeta,
  enrichAttachmentPreviewUrls,
  extractAttachments,
  messageAuthor,
  normalizeMessageMetadata,
  normalizeTokenUsage,
  resolveEntryTimestamp,
  stripInlineImageMarkdown,
} from "./chatHistoryNormalize";

function convertCallEntries(entries: CallEntry[]): ChatMessage[] {
  const raw: InternalChatMessage[] = entries.map((entry, index) => {
    const tool = Array.isArray(entry.content)
      ? extractToolBlocks(entry.content)[0]
      : undefined;
    const toolFeedback = parseToolExecutionFeedback(tool?.data.output);
    const toolErrorCode = toolFeedback?.code || tool?.data.errorCode;
    const fromMeta =
      entry.role === "user"
        ? attachmentsFromInboundMeta(
            entry.metadata as Record<string, unknown> | null | undefined,
          )
        : [];
    const attachments =
      mergeAttachments(
        fromMeta.length > 0 ? fromMeta : undefined,
        extractAttachments(entry.content),
      ) ?? undefined;
    const contentBlocks = extractContentBlocks(entry.content);
    const textContent =
      contentBlocks
        ?.filter((block) => block.type === "text")
        .map((block) => block.content)
        .join("") || extractText(entry.content);

    // Strip Markdown image references from text when the same images
    // are already available as structured attachments.
    const cleanedText =
      attachments && attachments.length > 0
        ? stripInlineImageMarkdown(textContent, attachments)
        : textContent;

    return {
      id: entry.message_id || entry.entry_index || `call-${index}`,
      role:
        entry.role === "user"
          ? "user"
          : entry.role === "tool"
            ? "tool"
            : entry.role === "system"
              ? "system"
              : "assistant",
      content: cleanedText,
      contentBlocks:
        cleanedText !== textContent && contentBlocks
          ? contentBlocks.map((b) =>
              b.type === "text"
                ? {
                    ...b,
                    content: stripInlineImageMarkdown(
                      b.content,
                      attachments ?? [],
                    ),
                  }
                : b,
            )
          : contentBlocks,
      attachments:
        attachments && attachments.length > 0 ? attachments : undefined,
      composerContext:
        entry.role === "user"
          ? normalizeComposerContext(
              (entry.metadata as Record<string, unknown> | null | undefined)
                ?.composer_context,
            )
          : undefined,
      toolData: tool?.data,
      usage: normalizeTokenUsage(entry.usage ?? undefined) ?? undefined,
      durationMs:
        typeof entry.duration_ms === "number" &&
        Number.isFinite(entry.duration_ms) &&
        entry.duration_ms >= 0
          ? Math.round(entry.duration_ms)
          : undefined,
      metadata: normalizeMessageMetadata(entry.metadata ?? undefined),
      errorInfo:
        tool?.kind === "result" && (toolFeedback?.isError || toolErrorCode)
          ? {
              message: toolFeedback?.message || tool?.data.output,
              code: toolErrorCode || "tool_error",
              source: "tool_result",
              retryable: toolFeedback?.retryable,
            }
          : entry.status === "error"
            ? {
                code:
                  typeof entry.error_code === "string" && entry.error_code
                    ? entry.error_code
                    : "stream_error",
                source: "history",
              }
            : undefined,
      _toolKind: tool?.kind,
      status:
        tool?.kind === "result" && (toolFeedback?.isError || toolErrorCode)
          ? "error"
          : entry.status === "error"
            ? "error"
            : "done",
      timestamp: resolveEntryTimestamp(entry),
      speakerAgentId:
        typeof entry.speaker_agent_id === "string" &&
        entry.speaker_agent_id.trim()
          ? entry.speaker_agent_id.trim()
          : undefined,
      teamWrapup: Boolean(entry.team_wrapup),
      author: messageAuthor(entry.author),
      decision: parseDecisionNotice(entry.decision) ?? undefined,
      editedFiles: Array.isArray(entry.edited_files)
        ? entry.edited_files
            .filter(
              (p): p is string => typeof p === "string" && p.trim().length > 0,
            )
            .map((p) => p.trim())
        : undefined,
    };
  });

  const merged: ChatMessage[] = [];
  const callIdToMergedIndex: Record<string, number> = {};
  for (const cur of raw) {
    const { _toolKind, ...current } = cur;
    if (_toolKind === "call") {
      const callId = current.toolData?.callId;
      const existingIdx = callId ? callIdToMergedIndex[callId] : undefined;
      if (existingIdx !== undefined) {
        const existing = merged[existingIdx];
        const name = preferToolName(
          current.toolData?.name,
          existing.toolData?.name,
        );
        const existingArgs = existing.toolData?.arguments?.trim() ?? "";
        const incomingArgs = current.toolData?.arguments?.trim() ?? "";
        const argumentsJson =
          !existingArgs || existingArgs === "{}"
            ? incomingArgs || existing.toolData?.arguments
            : existing.toolData?.arguments;
        if (
          (name && name !== existing.toolData?.name) ||
          argumentsJson !== existing.toolData?.arguments
        ) {
          merged[existingIdx] = {
            ...existing,
            toolData: {
              ...existing.toolData,
              name: name || existing.toolData?.name,
              arguments: argumentsJson,
              displayName: isPlaceholderToolName(current.toolData?.name)
                ? existing.toolData?.displayName
                : current.toolData?.displayName ||
                  existing.toolData?.displayName,
            },
          };
        }
        continue;
      }
      merged.push(current);
      if (callId) callIdToMergedIndex[callId] = merged.length - 1;
      continue;
    }
    if (_toolKind === "result") {
      const callId = current.toolData?.callId;
      const targetIdx = callId ? callIdToMergedIndex[callId] : undefined;
      if (targetIdx !== undefined) {
        const existing = merged[targetIdx];
        const incomingAttachments = current.attachments;
        const attachments =
          incomingAttachments && incomingAttachments.length > 0
            ? mergeAttachments(existing.attachments, incomingAttachments)
            : existing.attachments;
        merged[targetIdx] = {
          ...existing,
          attachments:
            attachments && attachments.length > 0 ? attachments : undefined,
          toolData: {
            ...existing.toolData,
            output: current.toolData?.output || existing.toolData?.output,
            errorCode: current.toolData?.errorCode,
            returnCode: current.toolData?.returnCode,
            ...(current.toolData?.artifact != null
              ? { artifact: current.toolData.artifact }
              : {}),
          },
          status: current.status,
          errorInfo: current.errorInfo,
        };
        continue;
      }
      // Unmatched tool results still belong to the assistant turn — keep them
      // as assistant so history grouping does not split process summaries.
      merged.push({ ...current, role: "assistant" });
      continue;
    }
    if (current.role === "tool" && current.toolData) {
      merged.push({ ...current, role: "assistant" });
      continue;
    }
    merged.push(current);
  }

  // Roll up usage across a Turn so the UI reflects Turn-level totals.
  //
  // Context: inside a single Turn (one user -> agent round-trip), a ReAct
  // loop may invoke the LLM multiple times. Each provider response carries
  // its own usage_metadata, which would otherwise show as separate numbers
  // on intermediate tool-call bubbles and on the final reply bubble. That
  // makes the final bubble display ONLY the last model-call's usage, which
  // is misleading (users expect "how many tokens did this Turn cost").
  //
  // Strategy:
  //   1. Walk messages in order; every user message starts a new Turn.
  //   2. Sum every AI message's usage into a per-Turn accumulator and
  //      clear the individual AI usage so intermediate bubbles stay clean.
  //   3. When the Turn ends (next user message, or end of list), attach
  //      the accumulated usage to the Turn's final AI message. Preference
  //      is the last plain AI text (no toolData); otherwise fall back to
  //      the last AI message we saw.
  //   4. Also stash ``last_input_tokens`` = the *latest* call's input size
  //      (not the sum). Context-window ring must use that — summing N
  //      model calls easily exceeds the context limit and shows 100%.
  //
  // Net effect: the usage shown under the final reply equals the Turn's
  // run_usage (matches `[Token][Turn Summary]` server logs and
  // chat.meta.total_usage accumulation in turn_finalization.py).
  const emptyUsage = (): TokenUsage => ({
    input_tokens: 0,
    uncached_input_tokens: 0,
    cache_read_tokens: 0,
    cache_write_tokens: 0,
    output_tokens: 0,
    reasoning_tokens: 0,
    total_tokens: 0,
    model_calls: 0,
    decision_saved: 0,
  });
  let turnAcc: TokenUsage | null = null;
  let turnLastInputTokens = 0;
  let turnLastAiIdx: number | null = null;
  let turnLastPlainAiIdx: number | null = null;

  const flushTurn = () => {
    if (!turnAcc) return;
    const hasAny =
      (turnAcc.input_tokens || 0) > 0 ||
      (turnAcc.output_tokens || 0) > 0 ||
      (turnAcc.total_tokens || 0) > 0;
    if (hasAny) {
      const target = turnLastPlainAiIdx ?? turnLastAiIdx;
      if (target !== null) {
        merged[target] = {
          ...merged[target],
          usage: {
            ...turnAcc,
            ...(turnLastInputTokens > 0
              ? { last_input_tokens: turnLastInputTokens }
              : {}),
          },
        };
      }
    }
    turnAcc = null;
    turnLastInputTokens = 0;
    turnLastAiIdx = null;
    turnLastPlainAiIdx = null;
  };

  for (let i = 0; i < merged.length; i++) {
    const m = merged[i];
    if (m.role === "user") {
      flushTurn();
      turnAcc = emptyUsage();
      turnLastInputTokens = 0;
      continue;
    }
    if (m.role !== "assistant") continue;

    // Outside of any Turn (shouldn't happen for normal flows, but guard
    // against leading assistant messages from a proactive run).
    turnAcc ??= emptyUsage();

    const u = m.usage;
    if (u) {
      const callIn =
        typeof u.input_tokens === "number" && u.input_tokens > 0
          ? u.input_tokens
          : 0;
      if (callIn > 0) turnLastInputTokens = callIn;
      turnAcc.input_tokens =
        (turnAcc.input_tokens || 0) + (u.input_tokens || 0);
      turnAcc.uncached_input_tokens =
        (turnAcc.uncached_input_tokens || 0) + (u.uncached_input_tokens || 0);
      turnAcc.cache_read_tokens =
        (turnAcc.cache_read_tokens || 0) + (u.cache_read_tokens || 0);
      turnAcc.cache_write_tokens =
        (turnAcc.cache_write_tokens || 0) + (u.cache_write_tokens || 0);
      turnAcc.output_tokens =
        (turnAcc.output_tokens || 0) + (u.output_tokens || 0);
      turnAcc.reasoning_tokens =
        (turnAcc.reasoning_tokens || 0) + (u.reasoning_tokens || 0);
      turnAcc.total_tokens =
        (turnAcc.total_tokens || 0) + (u.total_tokens || 0);
      turnAcc.model_calls = (turnAcc.model_calls || 0) + (u.model_calls || 1);
      const saved = typeof u.decision_saved === "number" ? u.decision_saved : 0;
      turnAcc.decision_saved = (turnAcc.decision_saved || 0) + saved;
      const model = typeof u.model === "string" ? u.model.trim() : "";
      if (model) turnAcc.model = model;
      // Strip the per-call usage so only the Turn's final bubble shows a total.
      merged[i] = { ...m, usage: undefined };
    }
    turnLastAiIdx = i;
    // A "plain" AI message is the final textual reply (no tool call).
    if (!m.toolData) {
      turnLastPlainAiIdx = i;
    }
  }
  flushTurn();

  return merged.map(promoteAskUserToolMessage);
}

function toHistoryContentBlocks(content: unknown): unknown[] {
  if (Array.isArray(content)) return content;
  if (typeof content === "string" && content.trim()) {
    return [{ type: "text", text: content }];
  }
  return [];
}

function isDisplayableHistoryMessage(message: ChatMessage): boolean {
  if (message.hitlData) return true;
  if (message.toolData) return true;
  if (message.decision) return true;
  if (message.attachments && message.attachments.length > 0) return true;
  if (message.contentBlocks?.some((block) => block.content.trim())) return true;
  return message.content.trim().length > 0;
}

export function convertHistoryMessages(
  messages: Array<{
    role: string;
    content: unknown;
    id?: string;
    usage?: unknown;
    duration_ms?: number;
    timestamp?: number;
    composer_context?: unknown;
    inbound_attachments?: unknown;
    status?: string;
    error_code?: string;
    agent_id?: string;
    team_wrapup?: boolean;
    edited_files?: string[];
    decision?: unknown;
    author?: {
      user_id?: number;
      display_name?: string | null;
      username?: string | null;
      avatar_url?: string | null;
      avatar_icon?: string | null;
    };
  }>,
  agentId?: string,
): ChatMessage[] {
  const entries: CallEntry[] = messages.map((message, index) => {
    const meta: Record<string, unknown> = {};
    if (message.composer_context) {
      meta.composer_context = message.composer_context;
    }
    if (message.inbound_attachments) {
      meta.inbound_attachments = message.inbound_attachments;
    }
    return {
      message_id: message.id,
      entry_index: `hist-${index}`,
      role: message.role,
      content: toHistoryContentBlocks(message.content),
      usage: normalizeTokenUsage(message.usage ?? undefined),
      duration_ms:
        typeof message.duration_ms === "number"
          ? message.duration_ms
          : undefined,
      timestamp:
        typeof message.timestamp === "number" ? message.timestamp : undefined,
      metadata: Object.keys(meta).length > 0 ? meta : undefined,
      status: message.status,
      error_code: message.error_code,
      speaker_agent_id:
        typeof message.agent_id === "string" && message.agent_id.trim()
          ? message.agent_id.trim()
          : undefined,
      author: message.author,
      team_wrapup: message.team_wrapup === true,
      decision: message.decision,
      edited_files: Array.isArray(message.edited_files)
        ? message.edited_files.filter(
            (p): p is string => typeof p === "string" && p.trim().length > 0,
          )
        : undefined,
    };
  });
  const converted = convertCallEntries(entries).filter(
    isDisplayableHistoryMessage,
  );
  const rewritten = agentId
    ? converted.map((message) => {
        const speaker = rewritePeerSpeakerId(agentId, message.speakerAgentId);
        return speaker && speaker !== message.speakerAgentId
          ? { ...message, speakerAgentId: speaker }
          : message;
      })
    : converted;
  return agentId ? enrichAttachmentPreviewUrls(rewritten, agentId) : rewritten;
}

// ── Helpers ───────────────────────────────────────────────────────────────

export async function loadThreadHistory(
  agentId: string,
  threadId: string,
  params: { limit?: number; offset?: number; cursor?: string | null } = {},
): Promise<{
  messages: ChatMessage[];
  hasMore: boolean;
  nextOffset: number;
  nextCursor: string | null;
  lastTurn?: TurnOutcome | null;
  turnActive: boolean;
  artifacts: ThreadArtifact[];
  projectionLoading: boolean;
  retryAfterMs: number;
}> {
  const { octopThreadsApi, CHAT_HISTORY_PAGE_SIZE, normalizeThreadArtifacts } =
    await import("@/api/modules/octopThreads");
  const {
    syncSessionArtifacts,
    syncSessionConversationMode,
    syncSessionHitlPolicy,
    syncSessionMode,
  } = await import("./useSessions");
  const limit = params.limit ?? CHAT_HISTORY_PAGE_SIZE;
  const offset = params.offset ?? 0;
  const history = await octopThreadsApi.history(agentId, threadId, {
    limit,
    offset,
    cursor: params.cursor,
  });
  if (history.thread_id !== threadId)
    throw new Error("History response belongs to another thread");
  const artifacts = normalizeThreadArtifacts(
    history.artifacts,
    agentId,
    history.artifact_refs,
  );
  if (offset === 0) {
    syncSessionArtifacts(threadId, artifacts);
    syncSessionConversationMode(
      threadId,
      history.conversation_mode,
      history.pending_plan_path,
    );
    syncSessionHitlPolicy(threadId, history.hitl_policy);
    syncSessionMode(threadId, history.session_mode);
    chatStore.setPendingPlanPath(threadId, history.pending_plan_path);
  }
  const converted = convertHistoryMessages(
    history.messages.filter(
      (message) =>
        message.role === "user" ||
        message.role === "assistant" ||
        message.role === "tool",
    ),
    agentId,
  );
  // The pending pause belongs to the latest page. Injecting it into an older
  // page would hand its pending id to an older orphan ask card.
  const messages =
    offset === 0
      ? injectPendingHitlMessage(converted, history.hitl_pending)
      : converted;
  return {
    messages,
    hasMore: Boolean(history.has_more),
    nextOffset: offset + limit,
    nextCursor: history.next_cursor ?? null,
    lastTurn: history.last_turn,
    turnActive: Boolean(history.turn_active),
    artifacts,
    projectionLoading: Boolean(history.history_loading),
    retryAfterMs:
      typeof history.history_retry_after_ms === "number"
        ? history.history_retry_after_ms
        : 1500,
  };
}

export function messagesWithInflightCache(
  sessionId: string,
  messages: ChatMessage[],
  loaded: ChatMessage[],
  turnActive = false,
): ChatMessage[] {
  const cached = readInflightTail(sessionId);
  // A reloaded cache's streaming flag cannot establish that a turn is active.
  const tail = turnActive
    ? cached
    : cached?.map((message) =>
        message.status === "streaming"
          ? { ...message, status: "done" as const }
          : message,
      );
  const base = messages.length ? messages : loaded;
  return restoreUnpersistedTurn(
    preferLocalTranscript(base, tail),
    tail,
    turnActive,
  );
}

export function dropInflightCacheIfCaughtUp(
  sessionId: string,
  loaded: ChatMessage[],
): void {
  const cached = readInflightTail(sessionId);
  if (!cached || cached.length === 0) return;
  const snap = chatStore.getSnapshot(sessionId);
  if (
    snap.isStreaming ||
    snap.messages.some((message) => message.status === "streaming")
  ) {
    return;
  }
  if (serverCaughtUp(loaded, cached)) clearInflightTail(sessionId);
}
