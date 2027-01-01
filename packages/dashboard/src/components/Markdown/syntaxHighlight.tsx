import { useEffect, useId, useRef, useState } from "react";
import { CodeBlock } from "@octop/ui";
import {
  disposeHighlightStream,
  getCachedHighlight,
  requestHighlight,
  setCachedHighlight,
} from "./shikiClient";
import {
  isPlainCodeLanguage,
  type ShikiThemeName,
  type ShikiTokenLine,
} from "./shikiProtocol";

export interface HighlightedState {
  lines: readonly ShikiTokenLine[];
  fg: string | null;
}

export interface UseShikiHighlightOptions {
  language: string;
  code: string;
  isDark: boolean;
  /** Keep rendering incrementally via `@shikijs/stream` while streaming. */
  isStreaming?: boolean;
  /** Stable per-code-block identifier for incremental Worker tokenization. */
  streamKey?: string;
}

export function useShikiHighlight({
  language,
  code,
  isDark,
  isStreaming = false,
  streamKey,
}: UseShikiHighlightOptions): HighlightedState | null {
  const fallbackId = useId();
  const effectiveKey = streamKey ?? `code:${fallbackId}`;
  const theme: ShikiThemeName = isDark ? "github-dark" : "github-light";
  const isPlain = isPlainCodeLanguage(language);

  const stableLinesRef = useRef<ShikiTokenLine[]>([]);
  const wasStreamingRef = useRef(false);

  const [state, setState] = useState<HighlightedState | null>(() => {
    if (isPlain || isStreaming) return null;
    const cached = getCachedHighlight(theme, language, code);
    return cached ? { lines: cached.lines, fg: cached.fg } : null;
  });

  useEffect(() => {
    if (isPlain) {
      stableLinesRef.current = [];
      setState(null);
      return;
    }

    if (!isStreaming) {
      const cached = getCachedHighlight(theme, language, code);
      if (cached) {
        stableLinesRef.current = [...cached.lines];
        setState({ lines: cached.lines, fg: cached.fg });
        if (wasStreamingRef.current) {
          disposeHighlightStream(effectiveKey);
          wasStreamingRef.current = false;
        }
        return;
      }
    }

    wasStreamingRef.current = isStreaming;
    let cancelled = false;

    void requestHighlight({
      key: effectiveKey,
      code,
      language,
      theme,
      streaming: isStreaming,
    }).then((result) => {
      if (cancelled || !result) return;
      if (!isStreaming) {
        const finalLines = result.stableLines;
        stableLinesRef.current = [...finalLines];
        setCachedHighlight(theme, language, code, {
          lines: finalLines,
          fg: result.fg,
        });
        setState({ lines: finalLines, fg: result.fg });
        return;
      }
      const base = result.reset ? [] : stableLinesRef.current;
      const nextStable =
        result.stableLines.length > 0 ? [...base, ...result.stableLines] : base;
      stableLinesRef.current = nextStable;
      const merged =
        result.tailLines.length > 0
          ? [...nextStable, ...result.tailLines]
          : nextStable;
      setState({ lines: merged, fg: result.fg });
    });

    return () => {
      cancelled = true;
    };
  }, [code, effectiveKey, isPlain, isStreaming, language, theme]);

  useEffect(() => {
    return () => {
      if (wasStreamingRef.current) {
        disposeHighlightStream(effectiveKey);
        wasStreamingRef.current = false;
      }
    };
  }, [effectiveKey]);

  return isPlain ? null : state;
}

export interface HighlightedCodeProps extends UseShikiHighlightOptions {
  className?: string;
  showLineNumbers?: boolean;
}

export function HighlightedCode({
  language,
  code,
  isDark,
  isStreaming = false,
  streamKey,
  className,
  showLineNumbers,
}: HighlightedCodeProps) {
  const highlighted = useShikiHighlight({
    language,
    code,
    isDark,
    isStreaming,
    streamKey,
  });

  return (
    <CodeBlock
      className={className}
      code={code}
      language={language || undefined}
      showLineNumbers={showLineNumbers}
      styledLines={highlighted?.lines ?? null}
      foregroundColor={highlighted?.fg ?? null}
    />
  );
}
