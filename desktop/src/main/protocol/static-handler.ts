import { resolve, sep } from "node:path";

/**
 * Pure helpers for the ``octop://app/`` static handler (§5.2). Actual request
 * serving happens in the main process using Electron's ``protocol.handle`` and
 * ``net.fetch``; these functions are dependency-free so they can be unit-tested.
 */

/** Resolve a request path to a file inside ``root``, or ``null`` if it escapes. */
export function resolveStaticPath(root: string, pathname: string): string | null {
  let rel = decodeURIComponent(pathname.replace(/^\/+/, ""));
  if (rel === "" || rel === ".") rel = "index.html";
  if (!rel.includes(".")) rel = rel.replace(/\/?$/, "/index.html");
  const abs = resolve(root, rel);
  const rootWithSep = root.endsWith(sep) ? root : root + sep;
  if (abs !== root && !abs.startsWith(rootWithSep)) return null;
  return abs;
}

/** A navigation such as ``/chat``, not a file like ``/assets/app.js``. */
function isClientRoute(pathname: string): boolean {
  const last = pathname.split("/").filter(Boolean).pop() ?? "";
  return !last.includes(".");
}

/**
 * File to serve for a dashboard URL. A reload of a client route (``/chat``)
 * has no file on disk; serve the SPA shell so the app boots again instead of
 * an empty document. A missing asset stays missing.
 */
export function resolveDashboardFile(
  root: string,
  pathname: string,
  exists: (abs: string) => boolean,
): string | null {
  const resolved = resolveStaticPath(root, pathname);
  if (!resolved) return null;
  if (exists(resolved)) return resolved;
  if (!isClientRoute(pathname)) return null;
  const index = resolveStaticPath(root, "/");
  if (!index || !exists(index)) return null;
  return index;
}

export function isExternalLink(url: string): boolean {
  return /^https?:\/\//i.test(url) && !/^http:\/\/127\.0\.0\.1/i.test(url);
}

const MIME: Record<string, string> = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".map": "application/json",
};

export function contentTypeFor(path: string): string {
  const dot = path.lastIndexOf(".");
  if (dot === -1) return "application/octet-stream";
  return MIME[path.slice(dot).toLowerCase()] ?? "application/octet-stream";
}

const THEME_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

export type ActiveThemeResult =
  | { ok: true; themeId: string; root: string }
  | { ok: false; themeId: string; error: string };

const PEP440_RE =
  /^v?(?:(?<epoch>\d+)!)?(?<release>\d+(?:\.\d+)*)(?:[-._]?(?<pre_l>alpha|a|beta|b|preview|pre|c|rc)[-._]?(?<pre_n>\d+)?)?(?:-(?<post_n1>\d+)|[-._]?(?<post_l>post|rev|r)[-._]?(?<post_n2>\d+)?)?(?:[-._]?(?<dev_l>dev)[-._]?(?<dev_n>\d+)?)?(?:\+(?<local>[a-zA-Z0-9]+(?:[-._][a-zA-Z0-9]+)*))?$/i;

interface ParsedPep440 {
  epoch: number;
  release: number[];
  phase: -2 | -1 | 0 | 1;
  preRank: number;
  preNum: number;
  postNum: number;
  hasDev: boolean;
  devNum: number;
  local: Array<number | string>;
}

function parsePep440(version: string): ParsedPep440 | null {
  const match = PEP440_RE.exec(version.trim());
  if (!match?.groups) return null;
  const g = match.groups;
  const epoch = g.epoch ? Number.parseInt(g.epoch, 10) : 0;
  const release = (g.release ?? "").split(".").map((p) => Number.parseInt(p, 10));
  while (release.length > 1 && release[release.length - 1] === 0) {
    release.pop();
  }
  let preRank = 0;
  let preNum = 0;
  let hasPre = false;
  if (g.pre_l) {
    hasPre = true;
    const label = g.pre_l.toLowerCase();
    preRank = label === "a" || label === "alpha" ? 0 : label === "b" || label === "beta" ? 1 : 2;
    preNum = g.pre_n ? Number.parseInt(g.pre_n, 10) : 0;
  }
  let postNum = 0;
  let hasPost = false;
  if (g.post_n1 !== undefined) {
    hasPost = true;
    postNum = Number.parseInt(g.post_n1, 10);
  } else if (g.post_l) {
    hasPost = true;
    postNum = g.post_n2 ? Number.parseInt(g.post_n2, 10) : 0;
  }
  const hasDev = Boolean(g.dev_l);
  const devNum = g.dev_n ? Number.parseInt(g.dev_n, 10) : 0;
  let phase: -2 | -1 | 0 | 1 = 0;
  if (hasPost) {
    phase = 1;
  } else if (hasPre) {
    phase = -1;
  } else if (hasDev) {
    phase = -2;
  }
  const local = g.local
    ? g.local
        .split(/[-._]/)
        .map((part) => (/^\d+$/.test(part) ? Number.parseInt(part, 10) : part.toLowerCase()))
    : [];
  return { epoch, release, phase, preRank, preNum, postNum, hasDev, devNum, local };
}

function comparePep440(a: ParsedPep440, b: ParsedPep440): number {
  if (a.epoch !== b.epoch) return a.epoch - b.epoch;
  const rLen = Math.max(a.release.length, b.release.length);
  for (let i = 0; i < rLen; i++) {
    const diff = (a.release[i] ?? 0) - (b.release[i] ?? 0);
    if (diff !== 0) return diff;
  }
  if (a.phase !== b.phase) return a.phase - b.phase;
  if (a.phase === -2) {
    if (a.devNum !== b.devNum) return a.devNum - b.devNum;
  } else if (a.phase === -1) {
    if (a.preRank !== b.preRank) return a.preRank - b.preRank;
    if (a.preNum !== b.preNum) return a.preNum - b.preNum;
    if (a.hasDev !== b.hasDev) return a.hasDev ? -1 : 1;
    if (a.hasDev && a.devNum !== b.devNum) return a.devNum - b.devNum;
  } else if (a.phase === 1) {
    if (a.postNum !== b.postNum) return a.postNum - b.postNum;
    if (a.hasDev !== b.hasDev) return a.hasDev ? -1 : 1;
    if (a.hasDev && a.devNum !== b.devNum) return a.devNum - b.devNum;
  }
  const lLen = Math.max(a.local.length, b.local.length);
  for (let i = 0; i < lLen; i++) {
    if (i >= a.local.length) return -1;
    if (i >= b.local.length) return 1;
    const la = a.local[i];
    const lb = b.local[i];
    if (la === undefined || lb === undefined) return la === undefined ? -1 : 1;
    if (typeof la === "number" && typeof lb === "number") {
      if (la !== lb) return la - lb;
    } else if (typeof la === "number") {
      return 1;
    } else if (typeof lb === "number") {
      return -1;
    } else if (la !== lb) {
      return la < lb ? -1 : 1;
    }
  }
  return 0;
}

export function isOctopVersionCompatible(minVersion: string, currentVersion: string): boolean {
  const req = minVersion.trim();
  if (!req) return true;
  const reqVer = parsePep440(req);
  const curVer = parsePep440(currentVersion);
  if (!reqVer || !curVer) return false;
  return comparePep440(curVer, reqVer) >= 0;
}

/**
 * Resolve the active frontend static root for Electron ``octop://app/`` requests.
 * Follows the same contract as the Python backend: ``OCTOP_THEME`` wins over
 * ``config.json``; broken/missing custom themes return an error instead of
 * silently falling back to ``default``.
 */
export function resolveActiveThemeRoot(opts: {
  octopHome: string;
  builtinRoot: string;
  envTheme?: string;
  currentVersion?: string;
  readText: (abs: string) => string | null;
  exists: (abs: string) => boolean;
}): ActiveThemeResult {
  let themeId = (opts.envTheme ?? "").trim();
  if (!themeId) {
    const cfgRaw = opts.readText(resolve(opts.octopHome, "config.json"));
    if (cfgRaw !== null) {
      try {
        const parsed = JSON.parse(cfgRaw) as { theme?: unknown };
        if (typeof parsed?.theme === "string" && parsed.theme.trim()) {
          themeId = parsed.theme.trim();
        }
      } catch {
        // Ignore malformed config here; backend startup owns config.json errors.
      }
    }
  }
  if (!themeId) themeId = "default";

  if (!THEME_ID_RE.test(themeId)) {
    return { ok: false, themeId, error: `invalid theme id '${themeId}'` };
  }
  if (themeId === "default") {
    return { ok: true, themeId: "default", root: opts.builtinRoot };
  }

  const themeDir = resolve(opts.octopHome, "themes", themeId);
  const manifestPath = resolve(themeDir, "theme.json");
  const manifestRaw = opts.readText(manifestPath);
  if (manifestRaw === null) {
    return { ok: false, themeId, error: `missing required theme.json in ${themeDir}` };
  }
  let manifest: Record<string, unknown>;
  try {
    const parsed = JSON.parse(manifestRaw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ok: false, themeId, error: "theme.json must contain a JSON object" };
    }
    manifest = parsed as Record<string, unknown>;
  } catch {
    return { ok: false, themeId, error: "theme.json is not valid JSON" };
  }

  for (const key of ["id", "name", "version", "entry"] as const) {
    const val = manifest[key];
    if (typeof val !== "string" || !val.trim()) {
      return { ok: false, themeId, error: `theme.json missing required string field '${key}'` };
    }
  }
  if ((manifest.id as string).trim() !== themeId) {
    return {
      ok: false,
      themeId,
      error: `theme.json id '${String(manifest.id)}' does not match directory name '${themeId}'`,
    };
  }
  const minOctopVersion =
    typeof manifest.min_octop_version === "string" ? manifest.min_octop_version.trim() : "";
  if (
    minOctopVersion &&
    opts.currentVersion &&
    !isOctopVersionCompatible(minOctopVersion, opts.currentVersion)
  ) {
    return {
      ok: false,
      themeId,
      error: `theme requires Octop >= ${minOctopVersion} (current: ${opts.currentVersion})`,
    };
  }

  const entry = (manifest.entry as string).trim();
  if (entry.startsWith("/") || entry.startsWith("\\") || entry.split(/[\\/]/).includes("..")) {
    return { ok: false, themeId, error: "theme.json 'entry' must be a relative path inside the theme directory" };
  }
  const entryDir = resolve(themeDir, entry);
  const themeDirWithSep = themeDir.endsWith(sep) ? themeDir : themeDir + sep;
  if (entryDir !== themeDir && !entryDir.startsWith(themeDirWithSep)) {
    return { ok: false, themeId, error: "theme.json 'entry' escapes the theme directory" };
  }
  if (!opts.exists(resolve(entryDir, "index.html"))) {
    return { ok: false, themeId, error: `theme entry directory '${entry}' is missing index.html` };
  }
  return { ok: true, themeId, root: entryDir };
}

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export const SERVICE_WORKER_RESET_JS = `self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});
self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.map((key) => caches.delete(key)));
    await self.registration.unregister();
  })());
});
`;

export function renderThemeErrorHtml(themeId: string, reason: string, configPath: string): string {
  const safeId = escapeHtml(themeId || "(empty)");
  const safeReason = escapeHtml(reason || "Unknown theme error");
  const safeCfg = escapeHtml(configPath);
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Octop Theme Error</title>
  <style>
    body { margin: 0; padding: 32px 16px; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: #0f172a; color: #e2e8f0; }
    .card { max-width: 680px; margin: 48px auto; padding: 28px 32px; background: #1e293b; border: 1px solid #334155; border-radius: 12px; }
    .reason { padding: 12px 14px; background: rgba(239, 68, 68, 0.12); border: 1px solid rgba(239, 68, 68, 0.35); border-radius: 8px; color: #fecaca; font-family: monospace; font-size: 13px; }
    code { background: #0f172a; padding: 2px 6px; border-radius: 4px; color: #93c5fd; }
  </style>
</head>
<body>
  <main class="card">
    <h1>Configured theme could not be loaded</h1>
    <p>Active theme: <code>${safeId}</code></p>
    <div class="reason">${safeReason}</div>
    <p>Edit <code>${safeCfg}</code> and set <code>"theme": "default"</code>, or start with <code>OCTOP_THEME=default</code>.</p>
  </main>
</body>
</html>`;
}
