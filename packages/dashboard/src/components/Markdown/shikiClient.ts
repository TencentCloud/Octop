/**
 * Main-thread singleton client for the Shiki incremental highlight Web Worker.
 * Falls back gracefully to returning `null` (plain `<pre>`) when Web Workers
 * are unavailable (e.g. jsdom unit tests or restricted environments).
 */

import {
  createHighlightCache,
  makeHighlightCacheKey,
  type ShikiHighlightResult,
  type ShikiThemeName,
  type ShikiTokenLine,
  type ShikiWorkerResponse,
} from "./shikiProtocol";

export interface CachedHighlight {
  readonly lines: readonly ShikiTokenLine[];
  readonly fg: string | null;
}

const completedCache = createHighlightCache<CachedHighlight>(300);

interface PendingRequest {
  resolve: (result: ShikiHighlightResult | null) => void;
}

let worker: Worker | null = null;
let workerUnavailable = false;
let nextRequestId = 1;
const pending = new Map<number, PendingRequest>();

function ensureWorker(): Worker | null {
  if (workerUnavailable) return null;
  if (worker) return worker;
  if (typeof Worker === "undefined") {
    workerUnavailable = true;
    return null;
  }
  try {
    const instance = new Worker(new URL("./shiki.worker.ts", import.meta.url), {
      type: "module",
    });
    instance.onmessage = (event: MessageEvent<ShikiWorkerResponse>) => {
      const msg = event.data;
      const entry = pending.get(msg.id);
      if (!entry) return;
      pending.delete(msg.id);
      if (msg.type === "result") {
        entry.resolve({
          key: msg.key,
          language: msg.language,
          theme: msg.theme,
          reset: msg.reset,
          stableLines: msg.stableLines,
          tailLines: msg.tailLines,
          fg: msg.fg,
        });
      } else {
        entry.resolve(null);
      }
    };
    instance.onerror = () => {
      for (const entry of pending.values()) {
        entry.resolve(null);
      }
      pending.clear();
      try {
        instance.terminate();
      } catch {
        // Ignore termination failures.
      }
      worker = null;
      workerUnavailable = true;
    };
    worker = instance;
    return instance;
  } catch {
    workerUnavailable = true;
    return null;
  }
}

export function getCachedHighlight(
  theme: ShikiThemeName,
  language: string,
  code: string,
): CachedHighlight | undefined {
  return completedCache.get(makeHighlightCacheKey(theme, language, code));
}

export function setCachedHighlight(
  theme: ShikiThemeName,
  language: string,
  code: string,
  value: CachedHighlight,
): void {
  completedCache.set(makeHighlightCacheKey(theme, language, code), value);
}

export function requestHighlight(params: {
  key: string;
  code: string;
  language: string;
  theme: ShikiThemeName;
  streaming: boolean;
}): Promise<ShikiHighlightResult | null> {
  const instance = ensureWorker();
  if (!instance) return Promise.resolve(null);
  const id = nextRequestId++;
  return new Promise<ShikiHighlightResult | null>((resolve) => {
    pending.set(id, { resolve });
    instance.postMessage({
      type: "highlight",
      id,
      key: params.key,
      code: params.code,
      language: params.language,
      theme: params.theme,
      streaming: params.streaming,
    });
  });
}

export function disposeHighlightStream(key: string): void {
  if (!worker) return;
  try {
    worker.postMessage({ type: "dispose", key });
  } catch {
    // Worker may already be terminating.
  }
}
