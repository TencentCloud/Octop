/**
 * Resolve tool-result media URLs for dashboard display.
 */

import {
  isHostAbsolutePath,
  stripVirtualWorkspaceRoot,
  toWorkspaceApiPath,
} from "./workspaceIoPath";

export type ToolMediaItem = {
  url: string;
  filename?: string;
  kind: "image" | "video";
  mimeType?: string;
};

export function isFileMediaUrl(url: string): boolean {
  const trimmed = url.trim();
  return trimmed.startsWith("file://") || trimmed.startsWith("/");
}

export function isDataUrl(url: string): boolean {
  return url.startsWith("data:");
}

/** URLs that require Authorization and must be fetched via requestBlob. */
export function needsAuthBlobFetch(url: string): boolean {
  const path = url.startsWith("http")
    ? new URL(url).pathname
    : url.split("?")[0];
  if (path === "/api/workspace/media") return true;
  // Bridge agent ids contain ``:`` (or ``%3A``); ``[^/]+`` still matches.
  if (/^\/api\/agents\/[^/]+\/avatar$/.test(path)) return true;
  if (/^\/api\/users\/\d+\/avatar$/.test(path)) return true;
  if (/^\/api\/users\/roles\/[^/]+\/avatar$/.test(path)) return true;
  if (/^\/api\/user-groups\/[^/]+\/avatar$/.test(path)) return true;
  if (/^\/api\/skill-packages\/[^/]+\/avatar$/.test(path)) return true;
  if (/^\/api\/knowledge-bases\/[^/]+\/avatar$/.test(path)) return true;
  if (/^\/api\/bridge\/connections\/[^/]+\/avatar$/.test(path)) return true;
  if (/^\/api\/connectors\/custom-mcp\/avatars\/[^/]+$/.test(path)) return true;
  if (/^\/api\/experts\/published\/[^/]+\/avatar$/.test(path)) return true;
  if (/^\/api\/agents\/[^/]+\/media\/preview$/.test(path)) return true;
  if (/^\/api\/agents\/[^/]+\/workspace\/download$/.test(path)) return true;
  if (
    /^\/api\/plugins\/(?:market\/)?[^/]+\/ui\/.+\.(svg|png|jpe?g|webp|gif)$/i.test(
      path,
    )
  ) {
    return true;
  }
  return false;
}

export function agentMediaPreviewUrl(
  agentId: string,
  source: string,
  mimeType?: string,
): string {
  const params = new URLSearchParams({
    source: toMediaPreviewSource(source, { agentId, fromWorkspace: false }),
  });
  if (mimeType) params.set("mime_type", mimeType);
  return `/api/agents/${encodeURIComponent(
    agentId,
  )}/media/preview?${params.toString()}`;
}

/** Extract ``inbound/…`` or ``outbound/…`` from a filesystem / API path. */
export function extractWorkspaceRel(path: string): string | null {
  let raw = path.trim();
  if (!raw) return null;
  if (raw.toLowerCase().startsWith("file://")) {
    raw = raw.slice("file://".length);
  }
  const normalized = raw.replace(/\\/g, "/");
  const stripped = normalized.replace(/^\/+/, "");
  if (stripped.startsWith("outbound/") || stripped.startsWith("inbound/")) {
    return stripped;
  }
  for (const marker of ["/outbound/", "/inbound/"] as const) {
    const idx = normalized.indexOf(marker);
    if (idx >= 0) {
      return normalized.slice(idx + 1);
    }
  }
  return null;
}

/**
 * Build the ``source`` query for ``/media/preview``.
 *
 * Workspace tree entries use leading-slash keys (``/octop-logo.png``). Wrapping
 * those as ``file:///octop-logo.png`` makes the backend look on the host root
 * and returns NOT_FOUND. Prefer workspace-relative keys whenever we can.
 */
export function toMediaPreviewSource(
  path: string,
  options?: { agentId?: string | null; fromWorkspace?: boolean },
): string {
  const trimmed = path.trim();
  if (!trimmed) return trimmed;

  let posix = trimmed.replace(/\\/g, "/");
  if (posix.toLowerCase().startsWith("file://")) {
    let host = posix.slice("file://".length);
    if (host.startsWith("//")) host = host.slice(1);
    if (!host.startsWith("/") && !/^[A-Za-z]:/.test(host)) {
      host = `/${host}`;
    }
    posix = host;
  }

  if (/^[A-Za-z]:[^/]/.test(posix)) {
    posix = `${posix.slice(0, 2)}/${posix.slice(2)}`;
  }

  const mediaRel = extractWorkspaceRel(posix);
  if (mediaRel) return mediaRel;

  // Workspace UI: leading ``/`` is workspace-relative.
  if (options?.fromWorkspace) {
    const agentId = options?.agentId?.replace(/\\/g, "/") ?? "";
    const lower = posix.toLowerCase();
    if (agentId) {
      const idLower = agentId.toLowerCase();
      for (const marker of [
        `/.octop/agents/${idLower}/`,
        `.octop/agents/${idLower}/`,
      ]) {
        const idx = lower.lastIndexOf(marker);
        if (idx >= 0) {
          return posix.slice(idx + marker.length);
        }
      }
    }
    const anyAgent = posix.match(/(?:^|\/)\.octop\/agents\/[^/]+\/(.+)$/i);
    if (anyAgent?.[1]) return anyAgent[1];
    const stripped = stripVirtualWorkspaceRoot(posix);
    if (stripped !== posix) return stripped;
    return posix.replace(/^\/+/, "") || ".";
  }

  // Chat / tools: keep host abs so BackendWorkspace virtual failback works.
  const virtualRel = stripVirtualWorkspaceRoot(posix);
  if (virtualRel !== posix) return virtualRel;
  if (isHostAbsolutePath(posix) || /^[A-Za-z]:/.test(posix)) {
    return toWorkspaceApiPath(posix);
  }
  return posix.replace(/^\/+/, "");
}

/** Extract path from dashboard media/download API URLs (preserve absolute). */
export function workspacePathFromAccessUrl(url: string): string | undefined {
  try {
    const parsed = url.startsWith("http")
      ? new URL(url)
      : new URL(url, "http://octop.local");
    for (const key of ["source", "path"] as const) {
      const raw = parsed.searchParams.get(key);
      if (!raw) continue;
      if (raw.startsWith("file://")) {
        let abs = raw.slice("file://".length);
        if (abs.startsWith("//")) abs = abs.slice(1);
        return abs.startsWith("/") || /^[A-Za-z]:/.test(abs) ? abs : `/${abs}`;
      }
      if (raw.startsWith("/")) {
        return raw;
      }
      const mediaRel = extractWorkspaceRel(raw);
      if (mediaRel) return mediaRel;
      const collapsed = toWorkspaceRel(raw);
      if (collapsed) return collapsed;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

/**
 * Normalize an arbitrary harness-reported file path into a workspace-relative
 * fragment when it uses the virtual ``/workspace/…`` root.
 *
 * Only strips a leading ``/workspace/`` prefix — never a host path that merely
 * contains a ``workspace`` directory segment.
 */
export function toWorkspaceRel(rawPath: string): string {
  let p = rawPath.trim();
  if (!p) return "";
  if (p.startsWith("file://")) p = p.slice("file://".length);
  p = p.replace(/\\/g, "/");
  return stripVirtualWorkspaceRoot(p).replace(/^\/+/, "");
}

/** Read agent id embedded in ``…/agents/{id}/…`` workspace paths. */
export function agentIdFromWorkspacePath(path: string): string | null {
  const match = path.match(/\/agents\/([A-Z0-9]+)\//i);
  return match?.[1] ?? null;
}

/**
 * Build a workspace download URL.
 *
 * Absolute / ``file://`` paths are passed through (API default treats leading
 * ``/`` as host-absolute). Legacy ``/outbound|inbound/…`` keys are rewritten to
 * relative workspace paths. Other relative keys omit the leading slash.
 */
export function workspaceDownloadUrl(
  agentId: string,
  workspacePath: string,
): string {
  const raw = workspacePath.trim();
  let pathParam: string;
  if (raw.toLowerCase().startsWith("file://")) {
    pathParam = raw;
  } else {
    const mediaRel = extractWorkspaceRel(raw);
    if (mediaRel) {
      pathParam = mediaRel;
    } else if (
      raw.startsWith("/") ||
      /^[A-Za-z]:[\\/]/.test(raw) ||
      raw.startsWith("\\\\")
    ) {
      pathParam = raw;
    } else {
      pathParam = toWorkspaceRel(raw) || "";
    }
  }
  return `/api/agents/${encodeURIComponent(
    agentId,
  )}/workspace/download?path=${encodeURIComponent(pathParam)}`;
}

/** True when *path* looks like a host filesystem absolute (or ``file://``). */
export const isHostAbsoluteMediaPath = isHostAbsolutePath;

/**
 * Dashboard access URL for an attachment: images/videos use media preview;
 * everything else uses workspace download (JWT blob fetch).
 */
export function agentAttachmentAccessUrl(
  agentId: string,
  workspacePath: string,
  mimeType?: string,
): string {
  const mime = (mimeType || "").toLowerCase();
  if (
    mime.startsWith("image/") ||
    mime.startsWith("video/") ||
    mime.startsWith("audio/")
  ) {
    return agentMediaPreviewUrl(agentId, workspacePath, mimeType);
  }
  return workspaceDownloadUrl(agentId, workspacePath);
}

export function guessImageMime(
  filename?: string,
  fallback = "image/png",
): string {
  const ext = (filename || "").split(".").pop()?.toLowerCase();
  if (ext === "jpg" || ext === "jpeg") return "image/jpeg";
  if (ext === "gif") return "image/gif";
  if (ext === "webp") return "image/webp";
  if (ext === "svg") return "image/svg+xml";
  if (ext === "bmp") return "image/bmp";
  return fallback;
}

export function asImageBlob(blob: Blob, filename?: string): Blob {
  if (blob.type && blob.type !== "application/octet-stream") return blob;
  return new Blob([blob], { type: guessImageMime(filename) });
}

function resolveMediaAgentId(chatAgentId: string, rawPath: string): string {
  return agentIdFromWorkspacePath(rawPath) || chatAgentId;
}

/** Rewrite mistaken ``workspace/download?path=/abs/…`` or cross-agent ``media/preview`` links. */
export function canonicalizeMediaApiUrl(
  url: string,
  chatAgentId?: string | null,
): string {
  try {
    const parsed = url.startsWith("http")
      ? new URL(url)
      : new URL(url, "http://octop.local");
    const pathMatch = parsed.pathname.match(
      /^\/api\/agents\/([^/]+)\/(media\/preview|workspace\/download)$/,
    );
    if (!pathMatch) return url;

    const urlAgent = pathMatch[1];
    const endpoint = pathMatch[2];

    if (endpoint === "workspace/download") {
      const pathParam = parsed.searchParams.get("path") || "";
      const rel = extractWorkspaceRel(pathParam);
      if (rel) {
        const mediaAgent = agentIdFromWorkspacePath(pathParam) || urlAgent;
        return workspaceDownloadUrl(mediaAgent, rel);
      }
      // Rebuild so workspaceDownloadUrl can normalize other shapes.
      return workspaceDownloadUrl(urlAgent, pathParam);
    }

    const source = parsed.searchParams.get("source") || "";
    if (!source) return url;
    const rel = extractWorkspaceRel(source);
    const mediaAgent =
      agentIdFromWorkspacePath(source) || chatAgentId || urlAgent;
    const mimeType = parsed.searchParams.get("mime_type") || undefined;
    if (rel) {
      return workspaceDownloadUrl(mediaAgent, rel);
    }
    if (mediaAgent !== urlAgent && source.startsWith("file://")) {
      return agentMediaPreviewUrl(mediaAgent, source, mimeType);
    }
  } catch {
    return url;
  }
  return url;
}

export function normalizeStoredMediaUrl(
  agentId: string | null | undefined,
  url: string,
): string {
  if (!url.includes("/api/agents/")) return url;
  const canonical = canonicalizeMediaApiUrl(url, agentId);
  if (canonical !== url) return canonical;

  if (!agentId || !url.includes("/workspace/download?")) return url;
  try {
    const parsed = url.startsWith("http")
      ? new URL(url)
      : new URL(url, "http://octop.local");
    const pathParam = parsed.searchParams.get("path") || "";
    if (!pathParam) return url;
    const rel = extractWorkspaceRel(pathParam);
    if (rel) {
      const mediaAgent = agentIdFromWorkspacePath(pathParam) || agentId;
      return workspaceDownloadUrl(mediaAgent, rel);
    }
  } catch {
    return url;
  }
  return url;
}

/**
 * Turn harness tool-result media references into browser-loadable URLs.
 */
export function resolveToolMediaUrl(
  agentId: string | null | undefined,
  rawUrl: string,
  options?: { previewUrl?: string; mimeType?: string },
): string {
  const preview = options?.previewUrl?.trim();
  if (preview) {
    const normalized = agentId
      ? canonicalizeMediaApiUrl(
          normalizeStoredMediaUrl(agentId, preview),
          agentId,
        )
      : canonicalizeMediaApiUrl(preview);
    if (
      normalized.startsWith("/api/") ||
      normalized.startsWith("http") ||
      isDataUrl(normalized)
    ) {
      return normalized;
    }
  }

  const url = rawUrl.trim();
  if (!url) return preview || "";

  if (
    isDataUrl(url) ||
    url.startsWith("http://") ||
    url.startsWith("https://")
  ) {
    return url;
  }

  if (url.startsWith("/api/agents/")) {
    return url;
  }

  if (
    agentId &&
    (isFileMediaUrl(url) ||
      url.startsWith("outbound/") ||
      url.startsWith("/outbound/"))
  ) {
    const rel = extractWorkspaceRel(url);
    const mediaAgent = resolveMediaAgentId(agentId, url);
    if (rel) {
      return workspaceDownloadUrl(mediaAgent, rel);
    }
    const source =
      url.startsWith("outbound/") || url.startsWith("inbound/")
        ? `file://${url}`
        : url;
    return agentMediaPreviewUrl(mediaAgent, source, options?.mimeType);
  }

  if (agentId && !url.startsWith("/") && !url.includes("://")) {
    return agentMediaPreviewUrl(agentId, url, options?.mimeType);
  }

  return preview || url;
}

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
