import type { ChatAttachment } from "../hooks/sseHelpers";
import { getMediaKind } from "../../Agent/Workspace/utils/mediaKind";

const THINKING_TAG_RE =
  /<(?:think|thinking)>[\s\S]*?<\/(?:think|thinking)>\s*/gi;

export function stripThinkingTags(text: string): string {
  let result = text.replace(THINKING_TAG_RE, "");
  const unclosed = result.search(/<(?:think|thinking)>/i);
  if (unclosed >= 0) {
    result = result.slice(0, unclosed);
  }
  return result.trim();
}

export function isImageMediaType(mime?: string): boolean {
  return Boolean(mime?.startsWith("image/"));
}

export function inferKindFromNameAndMime(
  mediaType?: string,
  filename?: string,
  kind?: ChatAttachment["kind"],
): ChatAttachment["kind"] {
  if (kind === "folder" || kind === "pasted_text") {
    return kind;
  }
  if (kind === "image" || kind === "video" || kind === "audio") {
    return kind;
  }
  const mime = (mediaType || "").toLowerCase();
  if (mime.startsWith("image/")) return "image";
  if (mime.startsWith("video/")) return "video";
  if (mime.startsWith("audio/")) return "audio";
  const fromName = filename
    ? getMediaKind(filename.split("?")[0] || filename)
    : null;
  return fromName ?? "file";
}

/** Vision model input — not a workspace path hint for tools. */
export function isImageAttachment(attachment: {
  kind?: ChatAttachment["kind"];
  mediaType?: string;
  filename?: string;
  isAnimatedGif?: boolean;
  deliveryMode?: ChatAttachment["deliveryMode"];
}): boolean {
  if (
    attachment.kind === "folder" ||
    attachment.kind === "pasted_text" ||
    attachment.isAnimatedGif ||
    attachment.deliveryMode === "image_fallback_file" ||
    attachment.deliveryMode === "file_link"
  ) {
    return false;
  }
  return (
    inferKindFromNameAndMime(
      attachment.mediaType,
      attachment.filename,
      attachment.kind,
    ) === "image"
  );
}

export function inferAttachmentKind(
  file: File,
  serverMediaType: string,
): ChatAttachment["kind"] {
  return inferKindFromNameAndMime(serverMediaType || file.type, file.name);
}

/** Vision block — backend materializes to ``image_url`` base64 for the LLM. */
export function toImageContentBlock(
  attachment: ChatAttachment,
): Record<string, unknown> {
  return {
    type: "image",
    source: {
      type: "url",
      url: attachment.url,
      ...(attachment.mediaType ? { media_type: attachment.mediaType } : {}),
    },
    preview_url: attachment.url,
    ...(attachment.workspacePath
      ? { workspace_path: attachment.workspacePath }
      : {}),
    ...(attachment.filename ? { filename: attachment.filename } : {}),
  };
}

/** Non-image block — backend converts to a workspace path hint / inline content for agent tools. */
export function toFileContentBlock(
  attachment: ChatAttachment,
): Record<string, unknown> {
  const forceFileLink =
    Boolean(attachment.isAnimatedGif) ||
    attachment.deliveryMode === "image_fallback_file" ||
    attachment.deliveryMode === "file_link";
  return {
    type: "file",
    filename: attachment.filename || "attachment",
    ...(attachment.kind === "folder" || attachment.kind === "pasted_text"
      ? { kind: attachment.kind }
      : {}),
    ...(attachment.mediaType ? { media_type: attachment.mediaType } : {}),
    ...(attachment.workspacePath
      ? { workspace_path: attachment.workspacePath }
      : {}),
    ...(attachment.deliveryMode === "inline_text" && attachment.inlineContent
      ? { inline_content: attachment.inlineContent }
      : {}),
    ...(attachment.kind === "folder" && attachment.folderSummary
      ? { folder_summary: attachment.folderSummary }
      : {}),
    ...(attachment.kind === "folder" && attachment.folderPath
      ? { folder_path: attachment.folderPath }
      : {}),
    ...(forceFileLink ? { force_file_link: true } : {}),
  };
}

/**
 * Build OpenAI-style user content for a dashboard turn.
 * Images → vision blocks; other files → ``type: file`` (path hints / inline content applied server-side).
 */
export function buildUserMessageContent(
  text: string,
  attachments?: ChatAttachment[],
): string | Array<Record<string, unknown>> {
  const blocks: Array<Record<string, unknown>> = [];
  const textParts: string[] = [];
  const trimmed = text.trim();
  if (trimmed) textParts.push(trimmed);

  const nonAppended: ChatAttachment[] = [];
  for (const attachment of attachments ?? []) {
    if (attachment.status === "error") continue;
    if (
      attachment.kind === "pasted_text" &&
      attachment.deliveryMode !== "file_link" &&
      attachment.pastedText
    ) {
      textParts.push(attachment.pastedText);
      continue;
    }
    nonAppended.push(attachment);
  }

  const combinedText = textParts.join("\n\n").trim();
  if (combinedText) {
    blocks.push({ type: "text", text: combinedText });
  }

  for (const attachment of nonAppended) {
    if (isImageAttachment(attachment)) {
      blocks.push(toImageContentBlock(attachment));
    } else {
      blocks.push(toFileContentBlock(attachment));
    }
  }

  if (blocks.length === 0) return "";
  if (blocks.length === 1 && blocks[0].type === "text") {
    return String(blocks[0].text ?? "");
  }
  return blocks;
}
