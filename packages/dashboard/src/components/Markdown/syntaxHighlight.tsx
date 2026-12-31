import { memo, useEffect, useId, useRef, useState } from "react";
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

// Shiki FontStyle bitmask values (matches @shikijs/types FontStyle).
const FONT_STYLE_ITALIC = 1;
const FONT_STYLE_BOLD = 2;
const FONT_STYLE_UNDERLINE = 4;

interface HighlightedState {
  lines: readonly ShikiTokenLine[];
  fg: string | null;
}

const TokenLine = memo(function TokenLine({
  tokens,
}: {
  tokens: ShikiTokenLine;
}) {
  if (tokens.length === 0) {
    return <span className="octop-code-line">{"\n"}</span>;
  }
  return (
    <span className="octop-code-line">
      {tokens.map((token, idx) => {
        const [text, color, fontStyle] = token;
        const hasStyle = color !== undefined || (fontStyle ?? 0) > 0;
        if (!hasStyle) {
          return <span key={idx}>{text}</span>;
        }
        return (
          <span
            key={idx}
            style={{
              color: color || undefined,
              fontStyle:
                fontStyle && fontStyle & FONT_STYLE_ITALIC
                  ? "italic"
                  : undefined,
              fontWeight:
                fontStyle && fontStyle & FONT_STYLE_BOLD ? 600 : undefined,
              textDecoration:
                fontStyle && fontStyle & FONT_STYLE_UNDERLINE
                  ? "underline"
                  : undefined,
            }}
          >
            {text}
          </span>
        );
      })}
      {"\n"}
    </span>
  );
});

export interface HighlightedCodeProps {
  language: string;
  code: string;
  isDark: boolean;
  /** Keep rendering incrementally via `@shikijs/stream` while streaming. */
  isStreaming?: boolean;
  /** Stable per-code-block identifier for incremental Worker tokenization. */
  streamKey?: string;
}

export function HighlightedCode({
  language,
  code,
  isDark,
  isStreaming = false,
  streamKey,
}: HighlightedCodeProps) {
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

  if (isPlain || !state || state.lines.length === 0) {
    return (
      <pre className="octop-shiki-pre">
        <code>{code}</code>
      </pre>
    );
  }

  return (
    <pre
      className="octop-shiki-pre"
      style={state.fg ? { color: state.fg } : undefined}
    >
      <code>
        {state.lines.map((line, index) => (
          <TokenLine key={index} tokens={line} />
        ))}
      </code>
    </pre>
  );
}
