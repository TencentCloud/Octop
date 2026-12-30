import { ShikiStreamTokenizer } from "@shikijs/stream";
import {
  bundledLanguages,
  bundledLanguagesInfo,
  createHighlighter,
  type BundledLanguage,
  type HighlighterGeneric,
} from "shiki";
import {
  appendStreamTokens,
  buildTailLines,
  isPlainCodeLanguage,
  tokenMatrixToLines,
  type ShikiThemeName,
  type ShikiToken,
  type ShikiWorkerRequest,
  type ShikiWorkerResponse,
} from "./shikiProtocol";

interface WorkerScope {
  onmessage: ((event: MessageEvent<ShikiWorkerRequest>) => void) | null;
  postMessage: (message: ShikiWorkerResponse) => void;
}

const workerScope = globalThis as unknown as WorkerScope;

type HighlightRequest = Extract<ShikiWorkerRequest, { type: "highlight" }>;

interface ActiveStream {
  language: string;
  theme: ShikiThemeName;
  source: string;
  tokenizer: ShikiStreamTokenizer;
  stableCarry: ShikiToken[];
  fg: string | null;
}

const MAX_ACTIVE_STREAMS = 64;
const activeStreams = new Map<string, ActiveStream>();

const languageAliasMap = new Map<string, string>(
  bundledLanguagesInfo.flatMap((info) => [
    [info.id.toLowerCase(), info.id] as const,
    ...(info.aliases ?? []).map(
      (alias) => [alias.toLowerCase(), info.id] as const,
    ),
  ]),
);

let highlighterPromise: Promise<
  HighlighterGeneric<BundledLanguage, ShikiThemeName>
> | null = null;

function getHighlighter() {
  if (!highlighterPromise) {
    highlighterPromise = createHighlighter({
      themes: ["github-light", "github-dark"],
      langs: [],
    });
  }
  return highlighterPromise;
}

function resolveBundledLanguage(raw: string): BundledLanguage | null {
  const normalized = raw.trim().toLowerCase();
  if (!normalized || isPlainCodeLanguage(normalized)) return null;
  const canonical = languageAliasMap.get(normalized) ?? normalized;
  if (canonical in bundledLanguages) {
    return canonical as BundledLanguage;
  }
  return null;
}

function evictStreamIfFull(): void {
  while (activeStreams.size >= MAX_ACTIVE_STREAMS) {
    const oldestKey = activeStreams.keys().next().value;
    if (oldestKey === undefined) break;
    const old = activeStreams.get(oldestKey);
    old?.tokenizer.clear();
    activeStreams.delete(oldestKey);
  }
}

function touchStream(key: string, stream: ActiveStream): void {
  activeStreams.delete(key);
  activeStreams.set(key, stream);
}

function disposeStream(key: string): void {
  const existing = activeStreams.get(key);
  if (!existing) return;
  existing.tokenizer.clear();
  activeStreams.delete(key);
}

function post(response: ShikiWorkerResponse): void {
  workerScope.postMessage(response);
}

// Per-key latest-only queue: rapid streaming updates supersede older pending work.
const pendingByKey = new Map<string, HighlightRequest>();
const queuedOrder: Array<
  { kind: "highlight"; key: string } | { kind: "dispose"; key: string }
> = [];
let draining = false;

function scheduleDrain(): void {
  if (draining) return;
  draining = true;
  void (async () => {
    try {
      while (queuedOrder.length > 0) {
        const job = queuedOrder.shift()!;
        if (job.kind === "dispose") {
          disposeStream(job.key);
          continue;
        }
        const request = pendingByKey.get(job.key);
        if (!request) continue;
        pendingByKey.delete(job.key);
        await processHighlight(request);
      }
    } finally {
      draining = false;
      if (queuedOrder.length > 0) scheduleDrain();
    }
  })();
}

function enqueueHighlight(request: HighlightRequest): void {
  const prev = pendingByKey.get(request.key);
  if (prev) {
    post({ type: "superseded", id: prev.id, key: prev.key });
    pendingByKey.set(request.key, request);
    return;
  }
  pendingByKey.set(request.key, request);
  queuedOrder.push({ kind: "highlight", key: request.key });
  scheduleDrain();
}

function enqueueDispose(key: string): void {
  const prev = pendingByKey.get(key);
  if (prev) {
    post({ type: "superseded", id: prev.id, key: prev.key });
    pendingByKey.delete(key);
  }
  queuedOrder.push({ kind: "dispose", key });
  scheduleDrain();
}

async function processHighlight(request: HighlightRequest): Promise<void> {
  try {
    const lang = resolveBundledLanguage(request.language);
    if (!lang) {
      disposeStream(request.key);
      post({
        type: "result",
        id: request.id,
        key: request.key,
        language: request.language,
        theme: request.theme,
        reset: true,
        stableLines: request.code
          .split("\n")
          .map((line) => (line ? [[line]] : [])),
        tailLines: [],
        fg: null,
      });
      return;
    }

    const highlighter = await getHighlighter();
    if (!highlighter.getLoadedLanguages().includes(lang)) {
      await highlighter.loadLanguage(bundledLanguages[lang]);
    }

    if (!request.streaming) {
      disposeStream(request.key);
      const result = highlighter.codeToTokens(request.code, {
        lang,
        theme: request.theme,
      });
      post({
        type: "result",
        id: request.id,
        key: request.key,
        language: lang,
        theme: request.theme,
        reset: true,
        stableLines: tokenMatrixToLines(result.tokens),
        tailLines: [],
        fg: result.fg ?? null,
      });
      return;
    }

    const existing = activeStreams.get(request.key);
    const canContinue =
      existing !== undefined &&
      existing.language === lang &&
      existing.theme === request.theme &&
      request.code.startsWith(existing.source);

    let stream: ActiveStream;
    let reset: boolean;
    if (canContinue) {
      stream = existing;
      reset = false;
      touchStream(request.key, stream);
    } else {
      disposeStream(request.key);
      evictStreamIfFull();
      const baseTokens = highlighter.codeToTokens("", {
        lang,
        theme: request.theme,
      });
      stream = {
        language: lang,
        theme: request.theme,
        source: "",
        tokenizer: new ShikiStreamTokenizer({
          highlighter,
          lang,
          theme: request.theme,
        }),
        stableCarry: [],
        fg: baseTokens.fg ?? null,
      };
      activeStreams.set(request.key, stream);
      reset = true;
    }

    const delta = request.code.slice(stream.source.length);
    if (!reset && delta.length === 0) {
      return;
    }

    const update = await stream.tokenizer.enqueue(delta);
    stream.source = request.code;
    const { completed, open } = appendStreamTokens(
      stream.stableCarry,
      update.stable,
    );
    stream.stableCarry = open;

    post({
      type: "result",
      id: request.id,
      key: request.key,
      language: lang,
      theme: request.theme,
      reset,
      stableLines: completed,
      tailLines: buildTailLines(stream.stableCarry, update.unstable),
      fg: stream.fg,
    });
  } catch (err) {
    disposeStream(request.key);
    post({
      type: "error",
      id: request.id,
      key: request.key,
      message: err instanceof Error ? err.message : String(err),
    });
  }
}

workerScope.onmessage = (event: MessageEvent<ShikiWorkerRequest>) => {
  const data = event.data;
  if (data.type === "dispose") {
    enqueueDispose(data.key);
    return;
  }
  enqueueHighlight(data);
};
