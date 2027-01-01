import { app, nativeImage, net, protocol, type NativeImage } from "electron";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { isStarDashboard } from "../github-star";
import { desktopLog } from "../log/desktop-log";
import { syncStartupBranding } from "../storage/branding";
import {
  contentTypeFor,
  renderThemeErrorHtml,
  resolveActiveThemeRoot,
  resolveDashboardFile,
  resolveStaticPath,
  SERVICE_WORKER_RESET_JS,
} from "./static-handler";
import { isApiPath, sanitizeForwardHeaders, toBackendUrl } from "./stream-proxy";

export interface RegisterProtocolOptions {
  staticRootDir: string;
  octopHome: string;
  appVersion: string;
  resourcesRoot: () => string;
  getBackendPort: () => number;
  isApiAdmissionClosed: () => boolean;
  onTrayIconChange?: (icon: NativeImage | null) => void;
}

export interface RegisterProtocolHandle {
  allowLocalStar: (url: string) => boolean;
}

export function registerProtocol(options: RegisterProtocolOptions): RegisterProtocolHandle {
  const {
    staticRootDir,
    octopHome,
    appVersion,
    resourcesRoot,
    getBackendPort,
    isApiAdmissionClosed,
    onTrayIconChange,
  } = options;

  let brandingQueue = Promise.resolve();
  let dockCustomized = false;

  let cachedStamp = "";
  let cachedTheme: ReturnType<typeof resolveActiveThemeRoot> | null = null;

  const fileMtime = (path: string): string => {
    try {
      return String(statSync(path).mtimeMs);
    } catch {
      return "";
    }
  };

  const resolveTheme = (): ReturnType<typeof resolveActiveThemeRoot> => {
    const envTheme = (process.env.OCTOP_THEME ?? "").trim();
    const configMtime = fileMtime(join(octopHome, "config.json"));
    const configUnchanged =
      cachedTheme !== null && cachedStamp.startsWith(`${envTheme}\0${configMtime}\0`);
    const probeId = envTheme || (configUnchanged ? cachedTheme?.themeId ?? "" : "");
    let manifestMtime = "";
    let indexMtime = "";
    if (probeId && probeId !== "default" && cachedTheme?.ok && cachedTheme.themeId === probeId) {
      manifestMtime = fileMtime(join(octopHome, "themes", probeId, "theme.json"));
      indexMtime = fileMtime(join(cachedTheme.root, "index.html"));
    }
    const stamp = [envTheme, configMtime, probeId, manifestMtime, indexMtime].join("\0");
    if (cachedTheme && cachedStamp === stamp && probeId) {
      return cachedTheme;
    }
    const resolved = resolveActiveThemeRoot({
      octopHome,
      builtinRoot: staticRootDir,
      envTheme: process.env.OCTOP_THEME,
      currentVersion: appVersion,
      readText: (abs) => {
        try {
          return readFileSync(abs, "utf8");
        } catch {
          return null;
        }
      },
      exists: existsSync,
    });
    let resolvedManifest = "";
    let resolvedIndex = "";
    if (resolved.ok && resolved.themeId !== "default") {
      resolvedManifest = fileMtime(join(octopHome, "themes", resolved.themeId, "theme.json"));
      resolvedIndex = fileMtime(join(resolved.root, "index.html"));
    }
    cachedTheme = resolved;
    cachedStamp = [envTheme, configMtime, resolved.themeId, resolvedManifest, resolvedIndex].join(
      "\0",
    );
    return resolved;
  };

  // Custom themes share octop://app with the bundled UI. Once a different
  // root has served code, a switch back must not elevate that document.
  let builtinOnly =
    app.isPackaged &&
    process.env.OCTOP_DESKTOP_GITHUB_STAR === "1" &&
    !process.env.OCTOP_DASHBOARD_DIR &&
    !process.env.OCTOP_PORTABLE_DIR;
  const allowLocalStar = (url: string): boolean => {
    if (!builtinOnly || isApiAdmissionClosed()) return false;
    const theme = resolveTheme();
    return (
      theme.ok &&
      theme.themeId === "default" &&
      theme.root === staticRootDir &&
      isStarDashboard(url, staticRootDir)
    );
  };

  protocol.handle("octop", async (request) => {
    const url = new URL(request.url);
    const pathname = url.pathname;

    if (isApiPath(pathname)) {
      if (isApiAdmissionClosed()) return new Response("update in progress", { status: 503 });
      const port = getBackendPort();
      const target = toBackendUrl(port, pathname, url.search);
      const headers = sanitizeForwardHeaders(request.headers);
      headers["x-octop-proxy"] = "1";
      const response = await net.fetch(target, {
        method: request.method,
        headers,
        body: ["GET", "HEAD"].includes(request.method) ? undefined : request.body,
        // @ts-expect-error duplex is required for streaming request bodies in undici
        duplex: "half",
      });
      if (
        response.ok &&
        ((pathname === "/api/branding" && request.method === "GET") ||
          (pathname === "/api/admin/app-config/branding" && request.method === "PUT"))
      ) {
        const copy = response.clone();
        brandingQueue = brandingQueue
          .then(async () => {
            const snapshot = await syncStartupBranding(octopHome, copy, (slot) =>
              net.fetch(toBackendUrl(port, "/api/branding/image", "?slot=" + slot), {
                cache: "no-store",
              }),
            );
            const icon = snapshot.mark ? nativeImage.createFromDataURL(snapshot.mark) : null;
            if (app.dock && (icon || dockCustomized)) {
              app.dock.setIcon(icon ?? join(resourcesRoot(), "icon.png"));
              dockCustomized = Boolean(icon);
            }
            onTrayIconChange?.(icon);
          })
          .catch(() => desktopLog().warn("Could not refresh startup branding"));
      }
      return response;
    }

    // Re-read config.json only when it, the manifest, or index.html changes.
    const theme = resolveTheme();
    if (!theme.ok || theme.themeId !== "default") builtinOnly = false;
    const swRequest = pathname === "/sw.js" || pathname === "sw.js";
    if (swRequest && theme.themeId !== "default") {
      const customSw = theme.ok ? join(theme.root, "sw.js") : "";
      if (!customSw || !existsSync(customSw)) {
        return new Response(SERVICE_WORKER_RESET_JS, {
          headers: {
            "content-type": "application/javascript",
            "cache-control": "no-store",
            "service-worker-allowed": "/",
          },
        });
      }
    }
    if (!theme.ok) {
      return new Response(
        renderThemeErrorHtml(theme.themeId, theme.error, join(octopHome, "config.json")),
        {
          status: 503,
          headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
        },
      );
    }

    // Escape stays forbidden. A client route with no file falls back to
    // index.html; otherwise View → Reload of /chat returns an empty page.
    if (!resolveStaticPath(theme.root, pathname)) {
      return new Response("forbidden", { status: 403 });
    }
    const filePath = resolveDashboardFile(theme.root, pathname, existsSync);
    if (!filePath) return new Response("not found", { status: 404 });
    // Serve via file URL so large assets stream instead of buffering in memory.
    return net.fetch(pathToFileURL(filePath).toString()).then((res) => {
      const out = new Response(res.body, { status: res.status, headers: res.headers });
      if (!out.headers.get("content-type")) out.headers.set("content-type", contentTypeFor(filePath));
      return out;
    });
  });

  return { allowLocalStar };
}
