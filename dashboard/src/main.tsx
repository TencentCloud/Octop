// Must be the very first import so the beforeinstallprompt listener is
// registered synchronously before Chrome fires the event (which can happen
// before React mounts and useEffect runs).
import "./pwa-prompt";
import { initBranding } from "./context/branding";

import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import { initI18n } from "./i18n";
import {
  clearChunkReloadFlag,
  installChunkLoadRecovery,
  isChunkLoadError,
  tryReloadOnStaleChunk,
} from "./utils/reloadOnStaleChunk";
import { applyDayjsLocale, loadAntdLocale } from "./antdLocale";
import { resolveInitialLocale } from "./utils/localePrefs";
import { bootNativeWindowChrome } from "./utils/nativeWindowChrome";

if (typeof window !== "undefined") {
  // Recover from post-deploy stale hashed chunks (white screen → soft reload).
  installChunkLoadRecovery();

  const originalError = console.error;
  const originalWarn = console.warn;

  console.error = function (...args: unknown[]) {
    const msg = args[0]?.toString() || "";
    if (msg.includes(":first-child") || msg.includes("pseudo class")) {
      return;
    }
    originalError.apply(console, args);
  };

  console.warn = function (...args: unknown[]) {
    const msg = args[0]?.toString() || "";
    if (
      msg.includes(":first-child") ||
      msg.includes("pseudo class") ||
      msg.includes("potentially unsafe")
    ) {
      return;
    }
    originalWarn.apply(console, args);
  };

  // Catch unhandled Promise rejections (e.g. uncaught async errors)
  window.addEventListener("unhandledrejection", (event) => {
    const reason = event.reason;
    // Chunk recovery (installChunkLoadRecovery) already handles these.
    if (isChunkLoadError(reason)) return;
    // Suppress common benign errors
    const msg = reason?.message || String(reason) || "";
    if (
      msg.includes("ResizeObserver") ||
      msg.includes("AbortError") ||
      msg.includes("The operation was aborted")
    ) {
      return;
    }
    console.error("[UnhandledRejection]", reason);
  });

  // Native window buttons are drawn by the OS, so paint them in the stored
  // theme before React mounts (an effect would be one frame too late).
  bootNativeWindowChrome();
}

const bootInChinese = resolveInitialLocale() === "zh";

void Promise.all([initI18n(), loadAntdLocale(bootInChinese), initBranding()])
  .then(() => {
    applyDayjsLocale(bootInChinese);
    createRoot(document.getElementById("root")!).render(<App />);
    // Delay clearing the one-shot reload guard until after first paint / lazy
    // chunks settle. Clearing immediately let Firefox modulepreload noise and
    // aborted dynamic imports re-arm an infinite reload loop.
    window.setTimeout(() => clearChunkReloadFlag(), 4000);
  })
  .catch((err: unknown) => {
    if (tryReloadOnStaleChunk(err)) return;
    console.error("[boot]", err);
  });

// Defer Service Worker registration until after initial load so precaching
// does not compete with critical-path assets on constrained connections.
// beforeinstallprompt is already captured synchronously by ./pwa-prompt above.
// The desktop shell serves its own packaged Dashboard and must never register a
// Service Worker that could cache a stale frontend independently of the shell.
if (typeof window !== "undefined" && !window.octopDesktop) {
  const startSW = () => {
    void import("./sw-register").then(({ registerSW }) => registerSW());
  };
  if (document.readyState === "complete") {
    window.setTimeout(startSW, 0);
  } else {
    window.addEventListener("load", startSW, { once: true });
  }
}
