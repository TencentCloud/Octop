import {
  ToolMediaItem,
  agentMediaPreviewUrl,
  extractWorkspaceRel,
  workspaceDownloadUrl,
  guessImageMime,
  resolveMediaAgentId,
  canonicalizeMediaApiUrl,
  normalizeStoredMediaUrl,
  resolveToolMediaUrl,
} from "./toolMediaUrls";

export type { ToolMediaItem } from "./toolMediaUrls";
export {
  isFileMediaUrl,
  isDataUrl,
  dataUrlToBlob,
  needsAuthBlobFetch,
  agentMediaPreviewUrl,
  extractWorkspaceRel,
  toMediaPreviewSource,
  workspacePathFromAccessUrl,
  toWorkspaceRel,
  agentIdFromWorkspacePath,
  workspaceDownloadUrl,
  isHostAbsoluteMediaPath,
  agentAttachmentAccessUrl,
  guessImageMime,
  asImageBlob,
  canonicalizeMediaApiUrl,
  normalizeStoredMediaUrl,
  resolveToolMediaUrl,
} from "./toolMediaUrls";

export interface StructuredToolMedia {
  images: ToolMediaItem[];
  videos: ToolMediaItem[];
  files: Array<{ url: string; filename?: string }>;
  textOutput: string;
  feedback?: ToolExecutionFeedback;
}

export interface ToolExecutionFeedback {
  status: string;
  isError: boolean;
  message: string;
  code?: string;
  action?: string;
  retryable?: boolean;
  safeToResubmit?: boolean;
  provider?: string;
  model?: string;
}

/** Parse the stable tool-result envelope used for actionable execution feedback. */
export function parseToolExecutionFeedback(
  rawOutput: string | undefined,
): ToolExecutionFeedback | undefined {
  if (!rawOutput?.trim()) return undefined;
  try {
    const parsed = JSON.parse(rawOutput) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return undefined;
    }
    const obj = parsed as Record<string, unknown>;
    const status = typeof obj.status === "string" ? obj.status : "";
    const isError = obj.is_error === true || status === "failed";
    if (!status && !isError) return undefined;

    const error =
      obj.error && typeof obj.error === "object" && !Array.isArray(obj.error)
        ? (obj.error as Record<string, unknown>)
        : undefined;
    const remediation =
      obj.remediation &&
      typeof obj.remediation === "object" &&
      !Array.isArray(obj.remediation)
        ? (obj.remediation as Record<string, unknown>)
        : undefined;
    const execution =
      obj.execution &&
      typeof obj.execution === "object" &&
      !Array.isArray(obj.execution)
        ? (obj.execution as Record<string, unknown>)
        : undefined;

    return {
      status: status || (isError ? "failed" : "completed"),
      isError,
      message:
        typeof obj.message === "string" && obj.message.trim()
          ? obj.message.trim()
          : isError
            ? "Tool execution failed."
            : "Tool execution completed.",
      code: typeof error?.code === "string" ? error.code : undefined,
      action:
        typeof remediation?.action === "string"
          ? remediation.action
          : undefined,
      retryable:
        typeof error?.retryable === "boolean" ? error.retryable : undefined,
      safeToResubmit:
        typeof error?.safe_to_resubmit === "boolean"
          ? error.safe_to_resubmit
          : undefined,
      provider:
        typeof execution?.provider === "string"
          ? execution.provider
          : typeof obj.provider === "string"
            ? obj.provider
            : undefined,
      model:
        typeof execution?.model === "string"
          ? execution.model
          : typeof obj.model === "string"
            ? obj.model
            : undefined,
    };
  } catch {
    return undefined;
  }
}

function mediaBlocksFromParsed(parsed: unknown): Record<string, unknown>[] {
  if (Array.isArray(parsed)) {
    return parsed.filter(
      (block) => block && typeof block === "object",
    ) as Record<string, unknown>[];
  }
  if (parsed && typeof parsed === "object") {
    const obj = parsed as Record<string, unknown>;
    const resultType = String(obj.type || "");
    const groups: Array<[string, string]> =
      resultType === "image_gen_tool_result"
        ? [["image", "images"]]
        : resultType === "video_gen_tool_result"
          ? [["video", "videos"]]
          : resultType === "3d_gen_tool_result"
            ? [
                ["image", "previews"],
                ["file", "models"],
              ]
            : [];
    if (groups.length > 0) {
      return groups.flatMap(([kind, field]) => {
        const rows = Array.isArray(obj[field]) ? obj[field] : [];
        return rows.flatMap((row) => {
          if (!row || typeof row !== "object") return [];
          const media = row as Record<string, unknown>;
          const path = typeof media.path === "string" ? media.path : "";
          if (!path) return [];
          return [
            {
              type: kind,
              path,
              filename: path.split("/").filter(Boolean).pop(),
              media_type:
                typeof media.mediaType === "string"
                  ? media.mediaType
                  : undefined,
              source: { type: "url", url: path },
            },
          ];
        });
      });
    }
    if (typeof obj.type === "string") {
      return [obj];
    }
  }
  return [];
}

/**
 * Only these tools may push media into the reply area or infer image paths from
 * plain-text output / call arguments. Mirrors backend ``MEDIA_PUSH_TOOL_BASES``.
 */
export const MEDIA_PUSH_TOOL_BASES = new Set([
  "send_file",
  "send_file_to_user",
  "desktop_screenshot",
  "mobile_screenshot",
  "generate_image",
  "generate_video",
]);

export function toolNameBase(name: string | undefined | null): string {
  const trimmed = (name || "").trim();
  const slash = trimmed.lastIndexOf("/");
  return slash >= 0 ? trimmed.slice(slash + 1) : trimmed;
}

/** True when this tool is allowed to push files/images to the user. */
export function isMediaPushTool(name: string | undefined | null): boolean {
  return MEDIA_PUSH_TOOL_BASES.has(toolNameBase(name).toLowerCase());
}

function hasOctopDeliveryMarker(rawOutput: string | undefined): boolean {
  if (!rawOutput?.trim()) return false;
  const trimmed = rawOutput.trim();
  if (trimmed[0] !== "{" && trimmed[0] !== "[") return false;
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    return mediaBlocksFromParsed(parsed).some(
      (block) => block.octop_delivery === "send_file_to_user",
    );
  } catch {
    return false;
  }
}

/**
 * True when a tool call is allowed to surface media in the assistant reply area.
 * Matches allowlisted delivery tools or the managed ``octop_delivery`` marker.
 */
export function toolDeliversMedia(
  toolData: { name?: string; output?: string } | undefined,
): boolean {
  if (!toolData) return false;
  if (isMediaPushTool(toolData.name)) return true;
  return hasOctopDeliveryMarker(toolData.output);
}

export function parseStructuredToolOutput(
  rawOutput: string | undefined,
  agentId?: string | null,
  options?: { inferPlainTextImage?: boolean },
): StructuredToolMedia {
  if (!rawOutput) {
    return { images: [], videos: [], files: [], textOutput: "" };
  }
  const inferPlainTextImage = options?.inferPlainTextImage === true;

  try {
    const parsed = JSON.parse(rawOutput);
    const feedback = parseToolExecutionFeedback(rawOutput);
    const blocks = mediaBlocksFromParsed(parsed);
    if (blocks.length === 0) {
      if (feedback) {
        return {
          images: [],
          videos: [],
          files: [],
          textOutput: feedback.message,
          feedback,
        };
      }
      return fallbackTextToolMedia(rawOutput, agentId, inferPlainTextImage);
    }

    const images: ToolMediaItem[] = [];
    const videos: ToolMediaItem[] = [];
    const files: Array<{ url: string; filename?: string }> = [];
    const textParts: string[] = [];

    for (const typedBlock of blocks) {
      const type = String(typedBlock.type || "");
      const source = typedBlock.source as
        | { type?: string; url?: string; media_type?: string; data?: string }
        | undefined;
      const previewUrl =
        typeof typedBlock.preview_url === "string"
          ? typedBlock.preview_url
          : undefined;
      const filename =
        typeof typedBlock.filename === "string"
          ? typedBlock.filename
          : undefined;
      const workspacePath =
        typeof typedBlock.path === "string"
          ? typedBlock.path
          : typeof typedBlock.workspace_path === "string"
            ? typedBlock.workspace_path
            : undefined;
      const mimeType =
        (typeof source?.media_type === "string"
          ? source.media_type
          : undefined) ||
        (typeof typedBlock.media_type === "string"
          ? typedBlock.media_type
          : undefined) ||
        (typeof typedBlock.mime_type === "string"
          ? typedBlock.mime_type
          : undefined);

      if (
        type === "text" &&
        typeof typedBlock.text === "string" &&
        typedBlock.text
      ) {
        textParts.push(typedBlock.text);
        continue;
      }

      if (type === "image") {
        // MCP images arrive as LangChain blocks with top-level ``base64``.
        const inline =
          source?.type === "base64" && source.data
            ? source.data
            : typeof typedBlock.base64 === "string"
              ? typedBlock.base64
              : "";
        if (inline) {
          images.push({
            url: `data:${mimeType || "image/png"};base64,${inline}`,
            filename,
            kind: "image",
            mimeType,
          });
          continue;
        }
        const raw = source?.type === "url" && source.url ? source.url : "";
        const resolved = resolveToolMediaUrl(agentId, raw, {
          previewUrl,
          mimeType,
        });
        if (resolved) {
          images.push({ url: resolved, filename, kind: "image", mimeType });
        }
        continue;
      }

      if (type === "video") {
        const raw = source?.type === "url" && source.url ? source.url : "";
        const resolved = resolveToolMediaUrl(agentId, raw, {
          previewUrl,
          mimeType,
        });
        if (resolved) {
          videos.push({ url: resolved, filename, kind: "video", mimeType });
        }
        continue;
      }

      if (type === "audio" || type === "file") {
        const rel =
          (workspacePath && extractWorkspaceRel(workspacePath)) ||
          workspacePath ||
          null;
        if (type === "file" && agentId && rel) {
          files.push({
            url: workspaceDownloadUrl(agentId, rel),
            filename,
          });
          continue;
        }
        const raw = source?.type === "url" && source.url ? source.url : "";
        const resolved = resolveToolMediaUrl(agentId, raw, {
          previewUrl,
          mimeType,
        });
        if (resolved) {
          files.push({ url: resolved, filename });
        }
      }
    }

    const textOutput = textParts.join("\n").trim();
    if (inferPlainTextImage && images.length === 0 && agentId && textOutput) {
      const path = extractImagePathFromText(textOutput);
      if (path) {
        images.push(imageItemFromPath(agentId, path));
      }
    }

    return {
      images,
      videos,
      files,
      textOutput: textOutput || (feedback?.isError ? feedback.message : ""),
      feedback,
    };
  } catch {
    return fallbackTextToolMedia(rawOutput, agentId, inferPlainTextImage);
  }
}

const IMAGE_EXT = "(?:png|jpe?g|gif|webp|bmp|svg)";

/** Pull a filesystem image path from plain tool output (browser screenshot, send_file). */
export function extractImagePathFromText(text: string): string | null {
  const trimmed = text.trim();
  if (!trimmed) return null;

  const patterns = [
    new RegExp(
      `(?:saved to|written to|file(?:\\s+path)?[:\\s]+)\\s*([^\\s(]+\\.${IMAGE_EXT})`,
      "i",
    ),
    new RegExp(`(file://[^\\s"'()]+\\.${IMAGE_EXT})`, "i"),
    new RegExp(`(/[^\\s"'()]+/outbound/[^\\s"'()]+\\.${IMAGE_EXT})`, "i"),
    new RegExp(`(/Users/[^\\s"'()]+\\.${IMAGE_EXT})`, "i"),
    new RegExp(`(/tmp/[^\\s"'()]+\\.${IMAGE_EXT})`, "i"),
  ];

  for (const re of patterns) {
    const match = trimmed.match(re);
    if (match?.[1]) return match[1];
  }
  return null;
}

/** Read ``file_path`` / ``path`` from tool-call JSON arguments. */
export function extractImagePathFromToolArgs(
  argumentsJson: string | undefined,
): string | null {
  if (!argumentsJson?.trim()) return null;
  try {
    const args = JSON.parse(argumentsJson) as Record<string, unknown>;
    const candidates = [args.file_path, args.path, args.filepath, args.source];
    for (const raw of candidates) {
      if (typeof raw !== "string" || !raw.trim()) continue;
      if (new RegExp(`\\.${IMAGE_EXT}$`, "i").test(raw.trim())) {
        return raw.trim();
      }
    }
  } catch {
    const match = argumentsJson.match(
      /"(?:file_path|path|filepath)"\s*:\s*"([^"]+\.(?:png|jpe?g|gif|webp|bmp|svg))"/i,
    );
    if (match?.[1]) return match[1];
  }
  return null;
}

function imageItemFromPath(
  chatAgentId: string,
  rawPath: string,
): ToolMediaItem {
  const agentId = resolveMediaAgentId(chatAgentId, rawPath);
  // Absolute → file:// absolute; relative → relative. No path rewriting.
  const source = rawPath.startsWith("file://")
    ? rawPath
    : rawPath.startsWith("/")
      ? `file://${rawPath}`
      : rawPath;
  return {
    url: agentMediaPreviewUrl(agentId, source, guessImageMime(rawPath)),
    filename: rawPath.split("/").filter(Boolean).pop(),
    kind: "image",
  };
}

function withCanonicalUrls(
  items: ToolMediaItem[],
  chatAgentId?: string | null,
): ToolMediaItem[] {
  if (!chatAgentId) return items;
  return items.map((item) => ({
    ...item,
    url: canonicalizeMediaApiUrl(item.url, chatAgentId),
  }));
}

export function dedupeByUrl<T extends { url: string }>(items: T[]): T[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    if (seen.has(item.url)) return false;
    seen.add(item.url);
    return true;
  });
}

/** When tool output is plain text (e.g. screenshot summary), infer image path if allowed. */
function fallbackTextToolMedia(
  rawOutput: string,
  agentId?: string | null,
  inferPlainTextImage = false,
): StructuredToolMedia {
  const images: ToolMediaItem[] = [];
  if (inferPlainTextImage && agentId) {
    const path = extractImagePathFromText(rawOutput);
    if (path) {
      images.push(imageItemFromPath(agentId, path));
    }
  }
  return { images, videos: [], files: [], textOutput: rawOutput };
}

export function collectToolMediaFromOutput(
  output: string | undefined,
  agentId?: string | null,
  options?: { inferPlainTextImage?: boolean },
): {
  images: ToolMediaItem[];
  videos: ToolMediaItem[];
  files: Array<{ url: string; filename?: string }>;
} {
  const structured = parseStructuredToolOutput(output, agentId, options);
  return {
    images: structured.images,
    videos: structured.videos,
    files: structured.files,
  };
}

/** Collect images/videos/files from tool output, call arguments, and streamed attachments. */
export function collectToolMediaFromToolData(
  toolData: { output?: string; arguments?: string; name?: string } | undefined,
  agentId?: string | null,
  attachments?: Array<{
    url?: string;
    kind?: string;
    filename?: string;
    mediaType?: string;
  }>,
): {
  images: ToolMediaItem[];
  videos: ToolMediaItem[];
  files: Array<{ url: string; filename?: string }>;
} {
  const allowPlainTextInference = isMediaPushTool(toolData?.name);
  const fromOutput = collectToolMediaFromOutput(toolData?.output, agentId, {
    inferPlainTextImage: allowPlainTextInference,
  });
  const images = [...fromOutput.images];
  const videos = [...fromOutput.videos];
  const files = [...fromOutput.files];

  if (allowPlainTextInference && agentId && toolData) {
    const argPath = extractImagePathFromToolArgs(toolData.arguments);
    if (argPath) {
      const already = images.some(
        (img) => img.filename === argPath.split("/").pop(),
      );
      if (!already) {
        images.push(imageItemFromPath(agentId, argPath));
      }
    }
    if (
      images.length === 0 &&
      toolData.output &&
      /send[_-]?file/i.test(toolData.name || "")
    ) {
      const outPath = extractImagePathFromText(toolData.output);
      if (outPath) images.push(imageItemFromPath(agentId, outPath));
    }
  }

  for (const att of attachments || []) {
    if (!att.url) continue;
    if (att.kind === "image") {
      images.push({
        url: agentId ? normalizeStoredMediaUrl(agentId, att.url) : att.url,
        filename: att.filename,
        kind: "image",
        mimeType: att.mediaType,
      });
      continue;
    }
    if (att.kind === "file") {
      files.push({
        url: agentId ? normalizeStoredMediaUrl(agentId, att.url) : att.url,
        filename: att.filename,
      });
    }
  }

  return {
    images: withCanonicalUrls(dedupeByUrl(images), agentId),
    videos: withCanonicalUrls(dedupeByUrl(videos), agentId),
    files: dedupeByUrl(
      files.map((file) => ({
        ...file,
        url: agentId ? canonicalizeMediaApiUrl(file.url, agentId) : file.url,
      })),
    ),
  };
}
