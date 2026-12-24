import type { TurnOutcome } from "../../../api/modules/octopThreads";
import {
  useState,
  useCallback,
  useRef,
  useSyncExternalStore,
  useEffect,
} from "react";
import { useCurrentUser } from "../../../hooks/useCurrentUser";
import type {
  MessageMetadata,
  TokenUsage,
  CallEntry,
} from "../../../api/types";
import type { HitlSessionPolicy } from "../../../api/types/hitl";
import type { ThreadArtifact } from "../../../api/modules/octopThreads";
import * as chatStore from "./chatStore";
import { shouldBlockHistoryRefresh } from "./wsResumeGate";
import {
  generateId,
  extractToolData,
  extractContentBlocks,
  extractText,
  mergeAttachments,
  type ContentBlock,
} from "../../../utils/messageParser";
import { normalizeComposerContext } from "../utils/chatMessages";
import { isPlaceholderToolName, preferToolName } from "./toolDisplayNames";
import { resolveMessageTimestampMs } from "../../../utils/formatMessageTime";
import { inferKindFromNameAndMime } from "../utils/chatAttachments";
import {
  agentAttachmentAccessUrl,
  parseToolExecutionFeedback,
} from "../../../utils/toolMediaBlocks";
import { injectPendingHitlMessage } from "../../../utils/injectPendingHitlMessage";
import {
  mergeHistoryWithLocalTail,
  preserveLocalComposerContext,
  preferLocalTranscript,
  restoreUnpersistedTurn,
  serverCaughtUp,
  retainedHistoryPrefix,
} from "../utils/mergeHistoryTail";
import {
  clearInflightTail,
  readInflightTail,
} from "../utils/inflightTranscriptCache";
import { promoteAskUserToolMessage } from "../utils/pendingHitl";
import { rewritePeerSpeakerId } from "../../../utils/remoteExpert";
import { threadSearchApi } from "../../../api/modules/threadSearch";
import {
  convertAroundMessages,
  mergeAroundPages,
  type AnchoredChatMessage,
} from "../utils/aroundHistory";
import {
  parseDecisionNotice,
  type ChatAttachment,
  type ChatMessage,
  type UserComposerContext,
} from "./sseHelpers";

export type {
  ToolCallData,
  HitlActionRequest,
  HitlRequestData,
  ChatAttachment,
  UserComposerContext,
  ChatMessage,
  DecisionNotice,
} from "./sseHelpers";

export type { ContentBlockItem } from "../../../utils/messageParser";
export {
  extractContentBlocks,
  extractText,
} from "../../../utils/messageParser";

interface InternalChatMessage extends ChatMessage {
  _toolKind?: "call" | "result";
}

function normalizeTokenUsage(value: unknown): TokenUsage | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }
  const raw = value as TokenUsage;
  const count = (candidate: unknown): number =>
    typeof candidate === "number" && Number.isFinite(candidate) && candidate > 0
      ? Math.floor(candidate)
      : 0;
  const detailCount = (details: unknown, names: readonly string[]): number => {
    if (!details || typeof details !== "object" || Array.isArray(details)) {
      return 0;
    }
    return Object.entries(details as Record<string, unknown>).reduce(
      (total, [key, candidate]) =>
        names.some((name) => key === name || key.endsWith(`_${name}`))
          ? total + count(candidate)
          : total,
      0,
    );
  };

  let input = count(raw.input_tokens ?? raw.prompt_tokens);
  const cacheRead =
    count(raw.cache_read_tokens) ||
    count(raw.prompt_cache_hit_tokens) ||
    detailCount(raw.input_token_details ?? raw.prompt_tokens_details, [
      "cache_read",
      "cached_tokens",
    ]);
  const cacheWrite =
    count(raw.cache_write_tokens) ||
    detailCount(raw.input_token_details ?? raw.prompt_tokens_details, [
      "cache_creation",
      "cache_write",
    ]);
  const explicitUncached = raw.uncached_input_tokens;
  const uncached =
    typeof explicitUncached === "number"
      ? count(explicitUncached)
      : Math.max(0, input - cacheRead - cacheWrite);
  if (input === 0) input = uncached + cacheRead + cacheWrite;
  const output = count(raw.output_tokens ?? raw.completion_tokens);
  const reasoning =
    count(raw.reasoning_tokens) ||
    detailCount(raw.output_token_details ?? raw.completion_tokens_details, [
      "reasoning",
      "reasoning_tokens",
    ]);
  const hasUsage = input > 0 || output > 0;

  return {
    ...raw,
    input_tokens: input,
    uncached_input_tokens: uncached,
    cache_read_tokens: cacheRead,
    cache_write_tokens: cacheWrite,
    output_tokens: output,
    reasoning_tokens: reasoning,
    total_tokens: input + output,
    model_calls: count(raw.model_calls) || (hasUsage ? 1 : 0),
  };
}

function normalizeMessageMetadata(value: unknown): MessageMetadata | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }
  return { ...(value as MessageMetadata) };
}

/**
 * Strip Markdown image references from text when the same images are
 * already available as structured attachments.  This prevents the
 * Markdown renderer from showing a duplicate (and potentially broken
 * on page reload) image alongside the ImageGallery preview.
 */
export function stripInlineImageMarkdown(
  text: string,
  attachments: ChatAttachment[],
): string {
  if (!text || attachments.length === 0) return text;

  const attachmentUrls = new Set(attachments.map((a) => a.url));
  const attachmentFilenames = new Set(
    attachments.map((a) => a.filename).filter(Boolean) as string[],
  );

  let cleaned = text.replace(
    /!\[([^\]]*)\]\(([^)]+)\)/g,
    (match, alt: string, url: string) => {
      const trimmedUrl = url.trim();
      if (attachmentUrls.has(trimmedUrl)) return "";
      if (alt && attachmentFilenames.has(alt)) return "";
      // Workspace/file URLs are always served via attachments
      if (
        trimmedUrl.startsWith("/api/workspace/") ||
        (trimmedUrl.startsWith("/api/agents/") &&
          (trimmedUrl.includes("/media/preview") ||
            trimmedUrl.includes("/workspace/download")))
      ) {
        return "";
      }
      return match;
    },
  );
  cleaned = cleaned.replace(/\n{3,}/g, "\n\n").trim();
  return cleaned;
}

function isRenderableAttachmentUrl(url: string | undefined): boolean {
  const trimmed = (url || "").trim();
  if (!trimmed) return false;
  if (trimmed.startsWith("workspace://")) return false;
  if (trimmed.startsWith("data:")) return true;
  if (trimmed.startsWith("blob:")) return true;
  if (trimmed.startsWith("/api/")) return true;
  if (trimmed.startsWith("http://") || trimmed.startsWith("https://"))
    return true;
  return false;
}

function normalizeExtractedAttachmentUrl(
  url: string,
  workspacePath?: string,
): { url: string; workspacePath?: string } {
  const trimmed = url.trim();
  if (trimmed.startsWith("workspace://")) {
    const fromScheme = trimmed.slice("workspace://".length).replace(/^\/+/, "");
    return {
      url: "",
      workspacePath: workspacePath || fromScheme || undefined,
    };
  }
  return { url: trimmed, workspacePath };
}

export function extractAttachments(content: unknown): ChatAttachment[] {
  if (!Array.isArray(content)) return [];
  return (content as ContentBlock[])
    .map((c) => {
      const anyBlock = c as Record<string, unknown>;
      const type = String(c.type || "");
      const filename =
        (anyBlock.filename as string | undefined) ||
        (anyBlock.name as string | undefined) ||
        "";
      let workspacePath =
        (anyBlock.workspace_path as string | undefined) ||
        (anyBlock.workspacePath as string | undefined);

      if (type === "image_url") {
        const imageUrlField = anyBlock.image_url;
        const rawUrl =
          typeof imageUrlField === "string"
            ? imageUrlField
            : typeof imageUrlField === "object" && imageUrlField !== null
            ? String((imageUrlField as { url?: string }).url || "")
            : "";
        const normalized = normalizeExtractedAttachmentUrl(
          rawUrl,
          workspacePath,
        );
        workspacePath = normalized.workspacePath;
        if (!normalized.url && !workspacePath) return null;
        const mediaType =
          (anyBlock.mime_type as string | undefined) ||
          (anyBlock.media_type as string | undefined) ||
          (normalized.url.startsWith("data:")
            ? normalized.url.slice(5).split(";")[0]
            : undefined);
        return {
          url: normalized.url,
          filename: filename || "image",
          mediaType,
          workspacePath,
          kind: "image",
        };
      }

      if (
        type !== "image" &&
        type !== "file" &&
        type !== "video" &&
        type !== "audio"
      )
        return null;

      const previewUrl = anyBlock.preview_url as string | undefined;
      const source = anyBlock.source as
        | string
        | { type?: string; url?: string; media_type?: string; data?: string }
        | undefined;
      const sourceUrl =
        typeof source === "string"
          ? source
          : source?.type === "url"
          ? source.url
          : undefined;
      const mediaType =
        (typeof source === "string" ? undefined : source?.media_type) ||
        (anyBlock.media_type as string | undefined);

      if (
        source &&
        typeof source !== "string" &&
        source.type === "base64" &&
        source.data
      ) {
        return {
          url: `data:${
            source.media_type || "application/octet-stream"
          };base64,${source.data}`,
          filename,
          mediaType: source.media_type,
          workspacePath,
          kind: inferKindFromNameAndMime(
            mediaType,
            filename,
            type === "image" || type === "video" || type === "audio"
              ? type
              : "file",
          ),
        };
      }

      const finalUrl =
        previewUrl ||
        (typeof anyBlock.image_url === "string"
          ? (anyBlock.image_url as string)
          : undefined) ||
        (anyBlock.file_url as string | undefined) ||
        (anyBlock.url as string | undefined) ||
        sourceUrl;
      const normalized = normalizeExtractedAttachmentUrl(
        finalUrl || "",
        workspacePath,
      );
      workspacePath = normalized.workspacePath;
      if (!normalized.url && !workspacePath) return null;

      return {
        url: normalized.url,
        filename,
        mediaType,
        workspacePath,
        kind: inferKindFromNameAndMime(
          mediaType,
          filename,
          type === "image" || type === "video" || type === "audio"
            ? type
            : "file",
        ),
      };
    })
    .filter(Boolean) as ChatAttachment[];
}

function attachmentsFromInboundMeta(
  metadata: Record<string, unknown> | null | undefined,
): ChatAttachment[] {
  const raw = metadata?.inbound_attachments;
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item) => {
      if (!item || typeof item !== "object") return null;
      const row = item as Record<string, unknown>;
      const workspacePath = String(
        row.workspace_path || row.workspacePath || "",
      ).trim();
      const filename = String(row.filename || "attachment");
      const mediaType = String(row.media_type || row.mediaType || "");
      const kindRaw = String(row.kind || "");
      const kind = inferKindFromNameAndMime(
        mediaType,
        filename,
        kindRaw === "image" || kindRaw === "video" || kindRaw === "audio"
          ? kindRaw
          : "file",
      );
      if (!workspacePath) return null;
      return {
        url: "",
        filename,
        mediaType: mediaType || undefined,
        workspacePath,
        kind,
      } satisfies ChatAttachment;
    })
    .filter(Boolean) as ChatAttachment[];
}

function resolveEntryTimestamp(entry: CallEntry): number {
  return resolveMessageTimestampMs(entry.timestamp);
}

function enrichAttachmentPreviewUrls(
  messages: ChatMessage[],
  agentId: string,
): ChatMessage[] {
  return messages.map((message) => {
    if (!message.attachments?.length) return message;
    const attachments = message.attachments.map((attachment) => {
      const url = isRenderableAttachmentUrl(attachment.url)
        ? attachment.url
        : "";
      if (url || !attachment.workspacePath) {
        return url === attachment.url ? attachment : { ...attachment, url };
      }
      return {
        ...attachment,
        url: agentAttachmentAccessUrl(
          agentId,
          attachment.workspacePath,
          attachment.mediaType,
        ),
      };
    });
    return { ...message, attachments };
  });
}

function messageAuthor(raw: unknown): ChatMessage["author"] {
  if (!raw || typeof raw !== "object") return undefined;
  const row = raw as {
    user_id?: unknown;
    display_name?: unknown;
    username?: unknown;
    avatar_url?: unknown;
    avatar_icon?: unknown;
  };
  if (typeof row.user_id !== "number" || row.user_id <= 0) return undefined;
  return {
    userId: row.user_id,
    displayName: typeof row.display_name === "string" ? row.display_name : "",
    username: typeof row.username === "string" ? row.username : "",
    avatarUrl: typeof row.avatar_url === "string" ? row.avatar_url : null,
    avatarIcon: typeof row.avatar_icon === "string" ? row.avatar_icon : null,
  };
}

function convertCallEntries(entries: CallEntry[]): ChatMessage[] {
  const raw: InternalChatMessage[] = entries.map((entry, index) => {
    const tool = extractToolData(entry.content);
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

async function loadThreadHistory(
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
    await import("../../../api/modules/octopThreads");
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

function messagesWithInflightCache(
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

function dropInflightCacheIfCaughtUp(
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

// ── The hook ──────────────────────────────────────────────────────────────

/**
 * useChat delegates WebSocket streaming and message storage to the module-level
 * chatStore. This means messages and in-flight streams survive component
 * unmount/remount cycles (e.g. navigating away and back).
 */
export function useChat(
  sessionId: string | null,
  agentId: string | null = null,
  isTeamRoom = false,
) {
  const stableSessionId = sessionId || "__empty__";
  const currentUser = useCurrentUser();
  useEffect(() => {
    chatStore.setSessionTeamRoom(stableSessionId, isTeamRoom);
  }, [stableSessionId, isTeamRoom]);
  const [historyError, setHistoryError] = useState(false);
  const failedHistoryOperation = useRef<"initial" | "older" | "latest">(
    "initial",
  );
  useEffect(() => {
    setHistoryError(false);
  }, [stableSessionId]);

  // Resume reconnect only for the thread the user is looking at.
  useEffect(() => {
    chatStore.setFocusedChatSession(stableSessionId);
    return () => {
      // Clear only if we still own focus (avoids racing a remount that already
      // focused another thread).
      if (chatStore.getFocusedChatSession() === stableSessionId) {
        chatStore.setFocusedChatSession(null);
      }
    };
  }, [stableSessionId]);

  // Subscribe to the external store for this session
  const subscribeStore = useCallback(
    (cb: () => void) => chatStore.subscribe(stableSessionId, cb),
    [stableSessionId],
  );
  const getStoreSnapshot = useCallback(
    () => chatStore.getSnapshot(stableSessionId),
    [stableSessionId],
  );
  const {
    messages,
    isStreaming,
    thinkingStartedAt,
    runUsage,
    contextUsage,
    historyHasMore,
    historyLoadingMore,
    historyHydrated,
    pendingPlanPath,
    liveSpeakers,
    activeTurnId,
    lastTurn,
  } = useSyncExternalStore(subscribeStore, getStoreSnapshot);

  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyRefreshing, setHistoryRefreshing] = useState(false);
  const [anchorWindow, setAnchorWindow] = useState<{
    messages: AnchoredChatMessage[];
    targetAnchorKey: string | null;
    highlightQuery: string | null;
    anchorStale: boolean;
    hasOlder: boolean;
    hasNewer: boolean;
    olderCursor: string | null;
    newerCursor: string | null;
    generation: number;
  } | null>(null);
  const [anchorNotice, setAnchorNotice] = useState<
    "stale" | "empty" | "generation" | null
  >(null);
  const [anchorLoading, setAnchorLoading] = useState(false);
  const loadGenRef = useRef(0);
  const aroundGenRef = useRef(0);
  const aroundPageInFlightRef = useRef(false);
  const loadMoreInFlightRef = useRef<number | null>(null);
  const refreshInFlightRef = useRef<number | null>(null);
  useEffect(() => {
    const generation = loadGenRef;
    const aroundGeneration = aroundGenRef;
    ++generation.current;
    ++aroundGeneration.current;
    loadMoreInFlightRef.current = null;
    refreshInFlightRef.current = null;
    aroundPageInFlightRef.current = false;
    setHistoryLoading(false);
    setHistoryRefreshing(false);
    setAnchorWindow(null);
    setAnchorNotice(null);
    setAnchorLoading(false);
    return () => {
      ++generation.current;
      ++aroundGeneration.current;
      loadMoreInFlightRef.current = null;
      refreshInFlightRef.current = null;
      aroundPageInFlightRef.current = false;
    };
  }, [stableSessionId, agentId]);

  const attachAfterHistory = useCallback(
    (key: string, targetThreadId: string) => {
      if (!agentId || !targetThreadId) return;
      // No post-stream refreshHistory here: full replace can wipe prepended
      // older pages and fight “load earlier / jump to bottom” UX. Seal via
      // stream chunks / done; user overscroll refresh remains available.
      void chatStore.attachThread(key, agentId, targetThreadId);
    },
    [agentId],
  );

  const resetAnchorWindow = useCallback(() => {
    ++aroundGenRef.current;
    aroundPageInFlightRef.current = false;
    setAnchorWindow(null);
    setAnchorNotice(null);
    setAnchorLoading(false);
  }, []);

  const sendMessage = useCallback(
    (
      text: string,
      _sessionKey: string,
      agentId: string,
      attachments?: ChatAttachment[],
      storeKey?: string,
      modelRef?: string | null,
      mcpServers?: string[] | null,
      knowledgeBaseIds?: string[] | null,
      targetAgentIds?: string[] | null,
      composerContext?: UserComposerContext,
      reasoningMode?: "auto" | "enabled" | "disabled",
      reasoningEffort?: string | null,
      conversationMode?: "ask" | "plan" | "craft" | null,
      hitlPolicy?: HitlSessionPolicy | null,
      sessionMode?: string | null,
    ) => {
      const key = storeKey || stableSessionId;
      if (key === stableSessionId) resetAnchorWindow();

      const userMsg: ChatMessage = {
        id: generateId(),
        role: "user",
        content: text,
        attachments:
          attachments && attachments.length > 0 ? attachments : undefined,
        composerContext,
        author:
          currentUser && currentUser.id > 0
            ? {
                userId: currentUser.id,
                displayName: currentUser.display_name ?? "",
                username: currentUser.username ?? "",
                avatarUrl: currentUser.avatar_url,
                avatarIcon: currentUser.avatar_icon,
              }
            : undefined,
        status: "done",
        timestamp: Date.now(),
      };
      chatStore.appendUserMessage(key, userMsg);

      const threadIdForApi =
        storeKey ||
        (stableSessionId !== "__empty__" ? stableSessionId : undefined);
      chatStore.sendTurn(
        key,
        text,
        agentId,
        "",
        attachments,
        undefined,
        modelRef,
        threadIdForApi,
        mcpServers,
        knowledgeBaseIds,
        targetAgentIds,
        reasoningMode,
        reasoningEffort,
        conversationMode,
        hitlPolicy,
        userMsg.id,
        sessionMode,
      );
    },
    [currentUser, resetAnchorWindow, stableSessionId],
  );

  const cancelStream = useCallback(() => {
    chatStore.cancelStream(stableSessionId, {
      agentId,
      threadId: stableSessionId,
    });
  }, [stableSessionId, agentId]);

  const loadHistory = useCallback(
    async (targetThreadId: string) => {
      const key = targetThreadId || "__empty__";
      const snap = chatStore.getSnapshot(key);

      if (!targetThreadId || !agentId) {
        chatStore.clearMessages(key);
        return;
      }

      // Already have local history: only re-probe when we still expect a stream.
      // A server push (cron, IM) marks history stale and forces a refetch.
      // An empty cached page is never trusted: a background turn (cron, IM,
      // another tab) may have written the first messages since we hydrated,
      // and nothing would refetch them before a page reload.
      const liveTurn =
        snap.isStreaming || (isTeamRoom && chatStore.hasLiveSocket(key));
      const cachedTail = readInflightTail(key);
      if (
        (snap.messages.length > 0 || liveTurn) &&
        !chatStore.isHistoryStale(key)
      ) {
        if (cachedTail && snap.messages.length > 0 && snap.isStreaming) {
          chatStore.restoreInflightTail(key, cachedTail);
        }
        // Always listen after hydrate so late team / inbox replies land here.
        // An empty live view still fetches history so the cached tail can be
        // spliced onto the persisted prefix instead of replacing it.
        attachAfterHistory(key, targetThreadId);
        if (snap.messages.length > 0) return;
      }

      // Never cancelStream here — load/hydrate must not stop a live server turn.
      // (Weak resume: only the Stop control / cancelStream may send `cancel`.)

      const epoch = chatStore.beginHistoryRead(key);
      const gen = ++loadGenRef.current;
      setHistoryLoading(true);

      try {
        let loaded = await loadThreadHistory(agentId, targetThreadId, {
          offset: 0,
        });
        // Bounded: a stalled projection worker must not keep this loop polling
        // forever. 20 attempts ≈ 30s worst case, then we surface the state.
        let projectionAttempts = 0;
        while (
          loaded.projectionLoading &&
          loadGenRef.current === gen &&
          chatStore.isHistoryReadCurrent(key, epoch) &&
          projectionAttempts < 20
        ) {
          projectionAttempts += 1;
          await new Promise((resolve) =>
            window.setTimeout(
              resolve,
              Math.max(500, Math.min(loaded.retryAfterMs, 5000)),
            ),
          );
          if (
            loadGenRef.current !== gen ||
            !chatStore.isHistoryReadCurrent(key, epoch)
          )
            return;
          loaded = await loadThreadHistory(agentId, targetThreadId, {
            offset: 0,
          });
        }
        if (
          loadGenRef.current !== gen ||
          !chatStore.isHistoryReadCurrent(key, epoch)
        )
          return;
        chatStore.hydrateTurn(key, loaded.lastTurn, loaded.turnActive);
        // Re-read after the await. A send during this fetch appends a local
        // turn the server page does not have yet; replacing the list drops
        // that bubble while the websocket turn keeps running. A browser cache
        // covers the same gap when this tab discarded the in-memory tail.
        const current = chatStore.getSnapshot(key);
        const local = messagesWithInflightCache(
          key,
          current.messages,
          loaded.messages,
          loaded.turnActive,
        );
        const keptOlder =
          retainedHistoryPrefix(loaded.messages, current.messages).length > 0;
        chatStore.setHistoryPage(
          key,
          preserveLocalComposerContext(
            mergeHistoryWithLocalTail(
              loaded.messages,
              local,
              current.isStreaming,
            ),
            local,
          ),
          {
            hasMore: keptOlder ? current.historyHasMore : loaded.hasMore,
            nextOffset: keptOlder
              ? current.historyNextOffset
              : loaded.nextOffset,
            nextCursor: keptOlder
              ? current.historyNextCursor
              : loaded.nextCursor,
          },
        );
        dropInflightCacheIfCaughtUp(key, loaded.messages);
        setHistoryError(false);
        attachAfterHistory(key, targetThreadId);
        // Projection never became ready within the bounded window: keep whatever
        // page arrived (it may be empty) but show it as an error so the user gets
        // a visible "retry" affordance instead of an endless blank panel.
        if (
          loaded.projectionLoading &&
          loadGenRef.current === gen &&
          chatStore.isHistoryReadCurrent(key, epoch)
        ) {
          failedHistoryOperation.current = "initial";
          setHistoryError(true);
        }
      } catch {
        if (
          loadGenRef.current === gen &&
          chatStore.isHistoryReadCurrent(key, epoch)
        ) {
          failedHistoryOperation.current = "initial";
          setHistoryError(true);
        }
      } finally {
        if (loadGenRef.current === gen) {
          setHistoryLoading(false);
        }
      }
    },
    [agentId, attachAfterHistory, isTeamRoom],
  );

  const loadMoreHistory = useCallback(async (): Promise<boolean> => {
    const key = stableSessionId;
    const snap = chatStore.getSnapshot(key);
    if (
      loadMoreInFlightRef.current !== null ||
      snap.historyLoadingMore ||
      !snap.historyHasMore ||
      !agentId ||
      stableSessionId === "__empty__"
    ) {
      return false;
    }

    chatStore.setHistoryLoadingMore(key, true);
    const offset = snap.historyNextOffset;
    const gen = loadGenRef.current;
    const epoch = chatStore.beginHistoryRead(key);
    loadMoreInFlightRef.current = gen;

    try {
      const {
        messages: older,
        hasMore,
        nextOffset,
        nextCursor,
      } = await loadThreadHistory(agentId, stableSessionId, {
        offset,
        cursor: snap.historyNextCursor,
      });
      if (
        loadGenRef.current !== gen ||
        !chatStore.isHistoryReadCurrent(key, epoch)
      )
        return false;
      chatStore.prependHistoryMessages(key, older, {
        hasMore,
        nextOffset,
        nextCursor,
      });
      if (loadGenRef.current === gen) setHistoryError(false);
      return true;
    } catch {
      if (
        loadGenRef.current === gen &&
        chatStore.isHistoryReadCurrent(key, epoch)
      ) {
        failedHistoryOperation.current = "older";
        setHistoryError(true);
      }
      return false;
    } finally {
      if (loadMoreInFlightRef.current === gen) {
        loadMoreInFlightRef.current = null;
        if (chatStore.isHistoryReadCurrent(key, epoch))
          chatStore.setHistoryLoadingMore(key, false);
      }
    }
  }, [agentId, stableSessionId]);

  /**
   * Force-reload the latest history page from the API.
   *
   * Used when the user overscrolls at the bottom to recover from a dropped WS
   * stream that left the last assistant turn incomplete in memory.
   */
  const refreshHistory = useCallback(
    async (targetSessionId?: string) => {
      const key = targetSessionId || stableSessionId;
      const snap = chatStore.getSnapshot(key);
      if (
        refreshInFlightRef.current !== null ||
        historyRefreshing ||
        historyLoading ||
        shouldBlockHistoryRefresh({
          isStreaming: snap.isStreaming,
          hasLiveSocket: chatStore.hasLiveSocket(key),
          liveSpeakerCount: snap.liveSpeakers.length,
          hasStreamingMessage: snap.messages.some(
            (message) => message.status === "streaming",
          ),
        }) ||
        !agentId ||
        key === "__empty__"
      ) {
        return;
      }

      // Separate from loadGenRef: loadHistory may bump loadGen while we fetch.
      // Always clear the refreshing flag in finally so the footer cannot stick.
      const gen = ++loadGenRef.current;
      const epoch = chatStore.beginHistoryRead(key);
      refreshInFlightRef.current = gen;
      setHistoryRefreshing(true);

      try {
        const {
          lastTurn,
          messages: latest,
          hasMore,
          nextOffset,
          nextCursor,
          turnActive,
        } = await loadThreadHistory(agentId, key, { offset: 0 });
        // Stale after a concurrent loadHistory / newer refresh — drop apply only.
        if (
          loadGenRef.current !== gen ||
          !chatStore.isHistoryReadCurrent(key, epoch)
        )
          return;

        chatStore.hydrateTurn(key, lastTurn, turnActive);
        // Keep older pages and any local turn sent while this refresh was
        // in flight. `snap` is from before the await and must not be the
        // message source — a send during the fetch lives only on the store.
        const current = chatStore.getSnapshot(key);
        const local = messagesWithInflightCache(
          key,
          current.messages,
          latest,
          turnActive,
        );
        const keptOlder =
          retainedHistoryPrefix(latest, current.messages).length > 0;
        chatStore.setHistoryPage(
          key,
          preserveLocalComposerContext(
            mergeHistoryWithLocalTail(latest, local, current.isStreaming),
            local,
          ),
          {
            hasMore: keptOlder ? current.historyHasMore : hasMore,
            nextOffset: keptOlder ? current.historyNextOffset : nextOffset,
            nextCursor: keptOlder ? current.historyNextCursor : nextCursor,
          },
        );
        dropInflightCacheIfCaughtUp(key, latest);
        setHistoryError(false);
      } catch {
        if (
          loadGenRef.current === gen &&
          chatStore.isHistoryReadCurrent(key, epoch)
        ) {
          failedHistoryOperation.current = "latest";
          setHistoryError(true);
        }
      } finally {
        if (refreshInFlightRef.current === gen) {
          refreshInFlightRef.current = null;
          setHistoryRefreshing(false);
        }
      }
    },
    [agentId, stableSessionId, historyRefreshing, historyLoading],
  );

  const retryHistory = useCallback(async () => {
    if (failedHistoryOperation.current === "older") await loadMoreHistory();
    else if (failedHistoryOperation.current === "latest")
      await refreshHistory();
    else await loadHistory(stableSessionId);
  }, [loadMoreHistory, refreshHistory, loadHistory, stableSessionId]);

  const openAnchorWindow = useCallback(
    async (
      targetThreadId: string,
      anchor: string,
      highlightQuery?: string | null,
    ) => {
      if (!agentId || !targetThreadId || !anchor) return;
      const gen = ++aroundGenRef.current;
      aroundPageInFlightRef.current = false;
      setAnchorLoading(true);
      try {
        const around = await threadSearchApi.historyAround(
          agentId,
          targetThreadId,
          { anchor, direction: "around" },
        );
        if (aroundGenRef.current !== gen) return;
        const converted = convertAroundMessages(around.messages, agentId);
        if (converted.length === 0) {
          setAnchorWindow(null);
          setAnchorNotice("empty");
          setAnchorLoading(false);
          chatStore.invalidateHistory(targetThreadId);
          await loadHistory(targetThreadId);
          return;
        }
        setAnchorWindow({
          messages: converted,
          targetAnchorKey: around.target_anchor_key,
          highlightQuery: around.target_anchor_key
            ? highlightQuery?.trim() || null
            : null,
          anchorStale: around.anchor_stale,
          hasOlder: around.has_older,
          hasNewer: around.has_newer,
          olderCursor: around.older_cursor,
          newerCursor: around.newer_cursor,
          generation: around.generation,
        });
        setAnchorNotice(
          around.anchor_stale && converted.length > 0 ? "stale" : null,
        );
        setHistoryError(false);
      } catch {
        if (aroundGenRef.current === gen) {
          setAnchorWindow(null);
          failedHistoryOperation.current = "initial";
          setHistoryError(true);
          setAnchorNotice("empty");
          setAnchorLoading(false);
          chatStore.invalidateHistory(targetThreadId);
          await loadHistory(targetThreadId);
        }
      } finally {
        if (aroundGenRef.current === gen) setAnchorLoading(false);
      }
    },
    [agentId, loadHistory],
  );

  const loadOlderAround = useCallback(async (): Promise<boolean> => {
    if (!agentId || !anchorWindow?.hasOlder || !anchorWindow.olderCursor) {
      return false;
    }
    if (aroundPageInFlightRef.current) return false;
    const gen = aroundGenRef.current;
    aroundPageInFlightRef.current = true;
    setAnchorLoading(true);
    try {
      const around = await threadSearchApi.historyAround(
        agentId,
        stableSessionId,
        {
          direction: "older",
          cursor: anchorWindow.olderCursor,
        },
      );
      if (aroundGenRef.current !== gen) return false;
      if (around.generation !== anchorWindow.generation) {
        setAnchorWindow(null);
        setAnchorNotice("generation");
        setAnchorLoading(false);
        chatStore.invalidateHistory(stableSessionId);
        await loadHistory(stableSessionId);
        return false;
      }
      const incoming = convertAroundMessages(around.messages, agentId);
      if (around.anchor_stale) {
        setAnchorNotice(
          incoming.length > 0 || anchorWindow.messages.length > 0
            ? "stale"
            : "empty",
        );
      }
      if (incoming.length === 0 && anchorWindow.messages.length === 0) {
        setAnchorWindow(null);
        setAnchorNotice("empty");
        chatStore.invalidateHistory(stableSessionId);
        await loadHistory(stableSessionId);
        return false;
      }
      setAnchorWindow((current) => {
        if (!current) return current;
        if (current.generation !== around.generation) return current;
        return {
          ...current,
          messages: mergeAroundPages(current.messages, incoming, "older"),
          hasOlder: around.has_older,
          olderCursor: around.older_cursor,
          anchorStale: current.anchorStale || around.anchor_stale,
          generation: current.generation,
        };
      });
      return true;
    } catch {
      if (aroundGenRef.current === gen) {
        failedHistoryOperation.current = "older";
        setHistoryError(true);
      }
      return false;
    } finally {
      if (aroundGenRef.current === gen) {
        aroundPageInFlightRef.current = false;
        setAnchorLoading(false);
      }
    }
  }, [agentId, anchorWindow, loadHistory, stableSessionId]);

  const loadNewerAround = useCallback(async (): Promise<boolean> => {
    if (!agentId || !anchorWindow?.hasNewer || !anchorWindow.newerCursor) {
      return false;
    }
    if (aroundPageInFlightRef.current) return false;
    const gen = aroundGenRef.current;
    aroundPageInFlightRef.current = true;
    setAnchorLoading(true);
    try {
      const around = await threadSearchApi.historyAround(
        agentId,
        stableSessionId,
        {
          direction: "newer",
          cursor: anchorWindow.newerCursor,
        },
      );
      if (aroundGenRef.current !== gen) return false;
      if (around.generation !== anchorWindow.generation) {
        setAnchorWindow(null);
        setAnchorNotice("generation");
        setAnchorLoading(false);
        chatStore.invalidateHistory(stableSessionId);
        await loadHistory(stableSessionId);
        return false;
      }
      const incoming = convertAroundMessages(around.messages, agentId);
      if (around.anchor_stale) {
        setAnchorNotice(
          incoming.length > 0 || anchorWindow.messages.length > 0
            ? "stale"
            : "empty",
        );
      }
      if (incoming.length === 0 && anchorWindow.messages.length === 0) {
        setAnchorWindow(null);
        setAnchorNotice("empty");
        chatStore.invalidateHistory(stableSessionId);
        await loadHistory(stableSessionId);
        return false;
      }
      setAnchorWindow((current) => {
        if (!current) return current;
        if (current.generation !== around.generation) return current;
        return {
          ...current,
          messages: mergeAroundPages(current.messages, incoming, "newer"),
          hasNewer: around.has_newer,
          newerCursor: around.newer_cursor,
          anchorStale: current.anchorStale || around.anchor_stale,
          generation: current.generation,
        };
      });
      return true;
    } catch {
      if (aroundGenRef.current === gen) {
        failedHistoryOperation.current = "latest";
        setHistoryError(true);
      }
      return false;
    } finally {
      if (aroundGenRef.current === gen) {
        aroundPageInFlightRef.current = false;
        setAnchorLoading(false);
      }
    }
  }, [agentId, anchorWindow, loadHistory, stableSessionId]);

  const dismissAnchorHighlight = useCallback(() => {
    setAnchorWindow((current) => {
      if (!current || (!current.targetAnchorKey && !current.highlightQuery)) {
        return current;
      }
      return { ...current, targetAnchorKey: null, highlightQuery: null };
    });
  }, []);

  const exitAnchorWindow = useCallback(async () => {
    resetAnchorWindow();
    chatStore.invalidateHistory(stableSessionId);
    await loadHistory(stableSessionId);
  }, [loadHistory, resetAnchorWindow, stableSessionId]);

  /**
   * Edit a historical user message: truncate everything from that message
   * onwards, replace its content, then re-send to the backend.
   * Mirrors the behaviour of Claude / ChatGPT "edit message".
   */
  const editAndResend = useCallback(
    (
      messageId: string,
      newText: string,
      _sessionKey: string,
      agentId: string,
    ) => {
      const clientId = chatStore.truncateAndReplaceUserMessage(
        stableSessionId,
        messageId,
        newText,
      );
      if (!clientId) return;
      resetAnchorWindow();

      // Re-send without appending a new user message — it is already in the store
      chatStore.sendTurn(
        stableSessionId,
        newText,
        agentId,
        "",
        undefined,
        undefined,
        undefined,
        stableSessionId !== "__empty__" ? stableSessionId : undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        clientId,
      );
    },
    [resetAnchorWindow, stableSessionId],
  );

  const clearMessages = useCallback(() => {
    resetAnchorWindow();
    chatStore.clearMessages(stableSessionId);
  }, [resetAnchorWindow, stableSessionId]);

  const resumeHitl = useCallback(
    (
      decisions: Array<{ type: string; message?: string }>,
      storeKey?: string,
      dismissed?: boolean,
      hitlPolicy?: HitlSessionPolicy,
      pendingId?: string,
    ) => {
      if (!agentId) return;
      const key = storeKey || stableSessionId;
      const threadId =
        storeKey || (stableSessionId !== "__empty__" ? stableSessionId : "");
      if (!threadId || threadId === "__empty__") return;
      void chatStore.resumeHitl(
        key,
        agentId,
        threadId,
        decisions,
        () => {
          void refreshHistory(threadId);
        },
        dismissed,
        hitlPolicy,
        pendingId,
      );
    },
    [agentId, stableSessionId, refreshHistory],
  );

  return {
    messages: anchorWindow ? anchorWindow.messages : messages,
    liveTailActive: Boolean(
      anchorWindow && (isStreaming || messages.length > 0),
    ),
    anchorWindowActive: Boolean(anchorWindow),
    targetAnchorKey: anchorWindow?.targetAnchorKey ?? null,
    anchorHighlightQuery: anchorWindow?.highlightQuery ?? null,
    anchorStale: Boolean(anchorWindow?.anchorStale) || anchorNotice === "stale",
    anchorNotice,
    historyHasNewer: Boolean(anchorWindow?.hasNewer),
    anchorLoading,
    isStreaming,
    thinkingStartedAt,
    runUsage,
    contextUsage,
    historyLoading,
    historyError,
    historyHasMore: anchorWindow ? anchorWindow.hasOlder : historyHasMore,
    historyLoadingMore: anchorWindow ? anchorLoading : historyLoadingMore,
    historyRefreshing,
    historyHydrated: anchorWindow ? true : historyHydrated,
    pendingPlanPath,
    liveSpeakers,
    activeTurnId,
    lastTurn,
    sendMessage,
    editAndResend,
    cancelStream,
    loadHistory,
    loadMoreHistory: anchorWindow ? loadOlderAround : loadMoreHistory,
    loadNewerHistory: loadNewerAround,
    refreshHistory,
    retryHistory,
    clearMessages,
    resumeHitl,
    openAnchorWindow,
    dismissAnchorHighlight,
    exitAnchorWindow,
  };
}
