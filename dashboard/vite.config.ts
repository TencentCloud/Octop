import { webcrypto } from "node:crypto";
import { defineConfig, loadEnv, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import svgr from "vite-plugin-svgr";
import { VitePWA } from "vite-plugin-pwa";
import path from "path";

import { monacoSameOrigin } from "./vite/monaco.ts";
import { precompressAssets } from "./vite/precompress.ts";
import { suppressViteDisconnectReload } from "./vite/suppress-disconnect-reload.ts";

// serialize-javascript@7 (pulled in by vite-plugin-pwa → @rollup/plugin-terser)
// expects Web Crypto globals during `vite build`. Node <19 does not define them.
if (typeof globalThis.crypto === "undefined") {
  Object.defineProperty(globalThis, "crypto", {
    value: webcrypto,
    configurable: true,
  });
}

function normalizeViteBase(raw: string | undefined): string {
  const value = (raw || "/").trim() || "/";
  if (value === "/") return "/";
  const withLeading = value.startsWith("/") ? value : `/${value}`;
  return withLeading.endsWith("/") ? withLeading : `${withLeading}/`;
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  // Empty = same-origin; frontend and backend served together, no hardcoded host.
  const apiBaseUrl = env.BASE_URL ?? "";
  // Subpath deploy (e.g. reverse-proxy ``/octop/``). Distinct from ``BASE_URL``
  // (optional absolute API origin for local/dev splits).
  const viteBase = normalizeViteBase(
    process.env.VITE_BASE_PATH ?? env.VITE_BASE_PATH,
  );
  // Allow overriding the backend port via VITE_API_PORT env variable (default: 8088)
  const apiPort = process.env.VITE_API_PORT ?? env.VITE_API_PORT ?? "8088";

  const isProd = mode === "production";
  const analyze = env.ANALYZE === "true";
  // BUILD_FAST=1：本地看效果专用。跳过压缩与 PWA 预缓存，并放开 Rollup 并发，
  // 产物功能一致、体积更大，只用于 dev/8088 预览，发布前请跑标准 build。
  const fast = process.env.BUILD_FAST === "1";
  // Dev server defaults to Vite's :5173. Override with VITE_DEV_PORT (e.g. 80
  // for LAN / same-origin setups). Must stay in sync with server.hmr.clientPort.
  const devServerPort = Number(process.env.VITE_DEV_PORT || 5173);

  // Conditionally load the visualizer plugin (sync require to avoid async issues)
  const extraPlugins: Plugin[] = [];
  if (analyze) {
    try {
      const { visualizer } =
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        require("rollup-plugin-visualizer") as typeof import("rollup-plugin-visualizer");
      extraPlugins.push(
        visualizer({
          open: true,
          filename: "dist/bundle-stats.html",
          gzipSize: true,
          brotliSize: true,
        }) as unknown as Plugin,
      );
    } catch {
      console.warn(
        "rollup-plugin-visualizer not installed, skipping bundle analysis",
      );
    }
  }

  return {
    base: viteBase,
    build: {
      outDir: path.resolve(__dirname, "../src/octop/dashboard"),
      emptyOutDir: true,
      chunkSizeWarningLimit: 1600,
      // Limit Rollup worker concurrency to prevent OOM on memory-constrained hosts.
      // Without this, Rollup spawns one worker per CPU core and antd's 7000+ modules
      // exhaust available RAM when there is no swap space.
      rollupOptions: {
        maxParallelFileOps: 3,
        output: {
          entryFileNames: "assets/app-entry.[hash].js",
          chunkFileNames: "assets/[name].[hash].js",
          assetFileNames: "assets/[name].[hash].[ext]",
          manualChunks(id) {
            if (!id.includes("node_modules")) return;
            if (id.includes("react-dom")) return "vendor-react";
            if (id.includes("react-router")) return "vendor-react";
            if (/\/node_modules\/react\//.test(id)) return "vendor-react";
            if (id.includes("@xterm")) return "vendor-xterm";
            // mermaid + deps are dynamically imported — skip manualChunks so
            // Vite generates async chunks automatically.
            if (
              id.includes("mermaid") ||
              id.includes("cytoscape") ||
              id.includes("dagre") ||
              id.includes("elkjs") ||
              id.includes("cose-bilkent")
            )
              return undefined;
            if (
              id.includes("react-markdown") ||
              id.includes("remark-gfm") ||
              id.includes("remark-") ||
              id.includes("rehype-") ||
              id.includes("katex")
            )
              return "vendor-markdown";
            if (
              id.includes("react-syntax-highlighter") ||
              id.includes("refractor") ||
              id.includes("highlight.js")
            )
              return undefined;
            // One language pack is loaded at boot. Leaving both locales in
            // vendor-antd would put the unused pack on the first paint.
            if (id.includes("/antd/locale/") || id.includes("/antd/es/locale/"))
              return undefined;
            // ColorPicker is opened from the account drawer. Keeping it out
            // of the shared antd chunk lets that drawer load it on demand.
            if (
              id.includes("/antd/es/color-picker/") ||
              id.includes("/antd/lib/color-picker/")
            )
              return undefined;
            // antd and rc-* stay in one chunk. Different chunk names cycle
            // and throw "Cannot access 'FastColor' before initialization".
            // Leaving them ungrouped makes Rollup fold route modules (PDF,
            // JSZip, page screens) into the entry.
            if (
              id.includes("rc-") ||
              id.includes("/antd/") ||
              id.includes("antd-style") ||
              id.includes("@ant-design")
            )
              return "vendor-antd";
            // lucide-react, i18next, ahooks, and jszip are not hoisted.
            // A single vendor-icons / vendor-utils chunk pulled route-only
            // icons and JSZip onto the entry.
          },
        },
      },
    },
    esbuild: {
      drop: isProd ? ["debugger"] : [],
      pure: isProd ? ["console.log", "console.debug", "console.info"] : [],
      // Disable identifier mangling to work around @xterm/xterm@6.0.0 crash in
      // production builds: the lib ships as pre-minified ESM with a closure
      // inside `InputHandler.requestMode` that breaks when esbuild renames
      // the outer parameter `i` during re-minification. See
      // https://github.com/xtermjs/xterm.js/issues/5800 — first DCS/CSI mode
      // query from tools like vim / htop / less / opencode triggers
      // "Uncaught ReferenceError: i is not defined" and all further input
      // is dropped. Identifier mangling saves very little vs whitespace /
      // dead-code removal, which remain on.
      minifyIdentifiers: false,
    },
    define: {
      BASE_URL: JSON.stringify(apiBaseUrl),
      MOBILE: false,
    },
    plugins: [
      monacoSameOrigin(__dirname),
      suppressViteDisconnectReload(),
      react(),
      svgr(),
      VitePWA({
        // fast 模式不生成 Service Worker，省掉 workbox 扫描与打包。
        disable: fast,
        // prompt: new SW stays in waiting until the user accepts via
        // PwaUpdatePrompt → applyUpdate() → SKIP_WAITING. Avoid autoUpdate
        // skipWaiting + page reload loops (especially Safari/WebKit).
        registerType: "prompt",
        // SW registration is handled in sw-register.ts for full control.
        injectRegister: false,
        // Use public/manifest.json directly instead of auto-generating one.
        manifest: false,
        // Only the shell is immutable. Even legacy logo URLs can now
        // serve different artwork after an administrator saves or resets.
        includeAssets: ["offline.html"],
        workbox: {
          // Notification clicks are handled here. The production worker must
          // not skipWaiting; notify-sw.js only does that when it is the worker.
          importScripts: ["notify-sw.js"],
          // Precache the entry and the chunks it loads first. Do NOT match
          // `assets/index.*.js`: Rollup names lazy route modules `index`,
          // and Cache-First on index.html pins a stale shell after deploy.
          // ``.br`` / ``.gz`` siblings are not URLs.
          globPatterns: [
            "assets/app-entry.*.js",
            "assets/vendor-react.*.js",
            "assets/vendor-antd.*.js",
            "assets/*.woff2",
          ],
          globIgnores: ["**/*.br", "**/*.gz"],
          // vendor-antd exceeds the 2 MiB workbox default. Raise the limit
          // so it is cached instead of skipped.

          maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
          // FastAPI already serves the SPA fallback. A Workbox NavigationRoute
          // would Cache-First the old shell; use NetworkFirst below instead.
          navigateFallback: null,
          // Take control on first activation so Chrome can fire beforeinstallprompt.
          clientsClaim: true,
          // Do not activate updated workers until the user confirms (SKIP_WAITING).
          skipWaiting: false,
          runtimeCaching: [
            {
              // A bounded copy of public artwork for offline starts. Revalidate
              // online even after a reset, while a stale tab may still be open.
              urlPattern: ({ url, sameOrigin }) =>
                sameOrigin &&
                (url.pathname.endsWith("/api/branding/image") ||
                  (!url.pathname.includes("/api/") &&
                    /\/(?:favico\.svg|logo_(?:mark|vertical_dark|vertical_white)\.svg|logo_horizontal_(?:dark|white)\.png|pwa-(?:192|512)\.png|apple-touch-icon\.png)$/.test(
                      url.pathname,
                    ))),
              handler: "NetworkFirst",
              options: {
                cacheName: "octop-brand-assets",
                expiration: {
                  maxEntries: 16,
                  maxAgeSeconds: 30 * 24 * 60 * 60,
                },
              },
            },
            {
              // Always revalidate the HTML shell so a new deploy is picked up
              // without a hard refresh. Last good copy is kept for offline.
              urlPattern: ({ request }) => request.mode === "navigate",
              handler: "NetworkFirst",
              options: {
                cacheName: "html-shell",
                networkTimeoutSeconds: 3,
                expiration: {
                  maxEntries: 8,
                  maxAgeSeconds: 24 * 60 * 60,
                },
              },
            },
            {
              // Vite emits content-hashed assets (assets/name.[hash].js).
              // CacheFirst is correct: a new deploy uses new URLs.
              // NetworkFirst would prefer a post-deploy 404 over the cache.
              urlPattern: /\/assets\/.*\.(js|css)$/,
              handler: "CacheFirst",
              options: {
                cacheName: "static-chunks",
                expiration: {
                  maxEntries: 200,
                  maxAgeSeconds: 30 * 24 * 60 * 60,
                },
              },
            },
            {
              // 3D model and animation files (GLB / GIF) — large, cache up to 7 days.
              urlPattern: /\.(glb|gltf|gif)$/,
              handler: "CacheFirst",
              options: {
                cacheName: "3d-assets",
                expiration: { maxEntries: 60, maxAgeSeconds: 7 * 24 * 60 * 60 },
              },
            },
            {
              // Read-only API calls (chat history, workspace tree, memory).
              // NetworkFirst ensures fresh data when online; cache used offline.
              urlPattern:
                /^\/api\/(?:chats|agent\/(?:files|memory)|agents\/[^/]+\/(?:chats|threads|workspace\/tree|memory))/,
              handler: "NetworkFirst",
              options: {
                cacheName: "api-readonly",
                networkTimeoutSeconds: 5,
                expiration: { maxEntries: 50, maxAgeSeconds: 5 * 60 },
              },
            },
            {
              // Web fonts (woff2) — essentially permanent.
              urlPattern: /\.woff2?$/,
              handler: "CacheFirst",
              options: {
                cacheName: "fonts",
                expiration: { maxAgeSeconds: 365 * 24 * 60 * 60 },
              },
            },
          ],
        },
      }),
      ...extraPlugins,
      precompressAssets(),
    ],
    css: {
      modules: {
        localsConvention: "camelCase",
        generateScopedName: "[name]__[local]__[hash:base64:5]",
      },
      preprocessorOptions: {
        less: {
          javascriptEnabled: true,
        },
      },
    },
    resolve: {
      alias: {
        "@": path.resolve(__dirname, "./src"),
      },
      dedupe: ["react", "react-dom"],
    },
    server: {
      host: "0.0.0.0",
      port: devServerPort,
      allowedHosts: true,
      // NEVER default to `hmr: false` — Vite still injects @vite/client and a
      // failed WS then triggers location.reload() loops. Pin clientPort so
      // Safari on privileged ports (e.g. :80 via VITE_DEV_PORT) does not build
      // `ws://host:/` when location.port is empty.
      hmr: {
        clientPort: Number(process.env.VITE_HMR_CLIENT_PORT || devServerPort),
      },
      watch: {
        // Exclude large directories that do not need watching to reduce inotify fd usage.
        ignored: [
          "**/node_modules/**",
          "**/.git/**",
          "**/dist/**",
          "**/build/**",
        ],
        usePolling: false,
      },
      proxy: {
        "/api": {
          target: `http://127.0.0.1:${apiPort}`,
          changeOrigin: true,
          // Preserve the browser-facing origin so OAuth callbacks do not point
          // at the proxy target (127.0.0.1:8088).
          xfwd: true,
          // Only proxy API websockets — do not steal Vite's HMR upgrade on `/`.
          ws: true,
        },
      },
    },
    optimizeDeps: {
      // TokenUsage lazy-loads recharts; without pre-bundling the first request
      // often 504s while Vite optimizes on demand.
      include: ["recharts"],
    },
  };
});
