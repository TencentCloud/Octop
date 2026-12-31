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

/** Decode a ``data:`` URL (base64 or URI-encoded) into a ``Blob`` without ``fetch()``. */
export function dataUrlToBlob(dataUrl: string): Blob {
  const commaIdx = dataUrl.indexOf(",");
  if (commaIdx < 0) {
    throw new Error("Invalid data URL");
  }
  const meta = dataUrl.slice(5, commaIdx);
  const data = dataUrl.slice(commaIdx + 1);
  const isBase64 = meta.toLowerCase().endsWith(";base64");
  const mimePart = isBase64 ? meta.slice(0, -7) : meta;
  const mimeType = mimePart.trim() || "text/plain;charset=US-ASCII";
  if (isBase64) {
    const binary = atob(data);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new Blob([bytes], { type: mimeType });
  }
  return new Blob([decodeURIComponent(data)], { type: mimeType });
}

/** URLs that require Authorization and must be fetched via requestBlob. */
export function needsAuthBlobFetch(url: string): boolean {
  const path = url.startsWith("http")
    ? new URL(url).pathname
    : url.split("?")[0];
  if (path === "/api/workspace/media") return true;
  if (/^\/api\/workspaces\/[^/]+\/chat\/media$/.test(path)) return true;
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
  return `/api/agents/${encodeURIComponent(agentId)}/media/preview?${params.toString()}`;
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
  const inboundPath = workspacePath.replace(/^\/+/, "");
  if (agentId.startsWith("ws_") && inboundPath.startsWith("inbound/")) {
    return `/api/workspaces/${encodeURIComponent(agentId)}/chat/media?path=${encodeURIComponent(inboundPath)}`;
  }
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

export function resolveMediaAgentId(
  chatAgentId: string,
  rawPath: string,
): string {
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
