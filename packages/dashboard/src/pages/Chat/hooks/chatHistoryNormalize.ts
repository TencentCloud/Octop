import type {
  MessageMetadata,
  TokenUsage,
  CallEntry,
} from "../../../api/types";
import { type ContentBlock } from "../../../utils/messageParser";
import { resolveMessageTimestampMs } from "../../../utils/formatMessageTime";
import { inferKindFromNameAndMime } from "../utils/chatAttachments";
import { agentAttachmentAccessUrl } from "../../../utils/toolMediaBlocks";
import { type ChatAttachment, type ChatMessage } from "./sseHelpers";

export interface InternalChatMessage extends ChatMessage {
  _toolKind?: "call" | "result";
}

export function normalizeTokenUsage(value: unknown): TokenUsage | undefined {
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

export function normalizeMessageMetadata(
  value: unknown,
): MessageMetadata | undefined {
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
          url: `data:${source.media_type || "application/octet-stream"};base64,${source.data}`,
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

export function attachmentsFromInboundMeta(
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

export function resolveEntryTimestamp(entry: CallEntry): number {
  return resolveMessageTimestampMs(entry.timestamp);
}

export function enrichAttachmentPreviewUrls(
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

export function messageAuthor(raw: unknown): ChatMessage["author"] {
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
