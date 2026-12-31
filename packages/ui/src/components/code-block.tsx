import { Check, Copy, WrapText } from "lucide-react";
import {
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { uiText } from "../lib/locale";
import { cn } from "../lib/utils";
import {
  formatCodeLanguageName,
  isCodeBlockLineNumberLanguage,
  normalizeCodeForDisplay,
  tokenizeCodeToLines,
  type CodeBlockStyledLine,
  type CodeBlockStyledToken,
  type CodeBlockToken,
} from "./code-block-tokenize";

export {
  isCodeBlockLineNumberLanguage,
  type CodeBlockStyledLine,
  type CodeBlockStyledToken,
};

const FONT_STYLE_ITALIC = 1;
const FONT_STYLE_BOLD = 2;
const FONT_STYLE_UNDERLINE = 4;

const COPY_RESET_DELAY_MS = 1400;

export interface CodeBlockProps {
  /** Raw source code — copied verbatim by the copy button. */
  code: string;
  /** Language identifier for the header label and built-in colorizer. */
  language?: string;
  /** Optional header label overriding the formatted language name. */
  filename?: string;
  /**
   * Render sticky line numbers excluded from selection and screen readers.
   * Defaults to `true` for code/config languages and `false` for plain text,
   * untagged blocks, shell/terminal sessions, markdown, diffs, and logs.
   */
  showLineNumbers?: boolean;
  /** 1-based line numbers to highlight. */
  highlightLines?: readonly number[];
  /** Wrap long lines instead of scrolling horizontally. */
  wrap?: boolean;
  /** Maximum height of the scrollable code card before vertical scrolling. */
  maxHeight?: number | string;
  /** Show the header copy button. */
  copyable?: boolean;
  /** Called with the raw code after a successful copy. */
  onCopy?: (code: string) => void;
  /** Optional clipboard writer override. */
  copyText?: (code: string) => Promise<boolean>;
  /** Extra actions rendered in the header before the copy button. */
  actions?: ReactNode;
  /** Externally tokenized lines (e.g. from Shiki). Falls back to built-in colorizer when empty. */
  styledLines?: readonly CodeBlockStyledLine[] | null;
  /** Optional default text color paired with `styledLines`. */
  foregroundColor?: string | null;
  /** Accessible label / tooltip for the copy button before copying. */
  copyLabel?: string;
  /** Accessible label / tooltip / status announcement after copying. */
  copiedLabel?: string;
  className?: string;
  style?: CSSProperties;
}

async function writeClipboardText(text: string): Promise<boolean> {
  if (
    typeof navigator !== "undefined" &&
    navigator.clipboard &&
    window.isSecureContext
  ) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to legacy textarea copy.
    }
  }

  try {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.cssText = "position:fixed;opacity:0;pointer-events:none";
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand("copy");
    textarea.remove();
    return ok;
  } catch {
    return false;
  }
}

const BuiltinCodeLine = memo(function BuiltinCodeLine({
  lineNumber,
  showLineNumbers,
  marked,
  tokens,
}: {
  lineNumber: number;
  showLineNumbers: boolean;
  marked: boolean;
  tokens: readonly CodeBlockToken[];
}) {
  return (
    <span
      data-slot="code-block-line"
      className="octop-code__line"
      data-marked={marked || undefined}
    >
      {showLineNumbers && (
        <span className="octop-code__ln" aria-hidden="true">
          {lineNumber}
        </span>
      )}
      <span className="octop-code__text">
        {tokens.map(([kind, text], idx) =>
          kind ? (
            <span key={idx} className={`octop-code__t-${kind}`}>
              {text}
            </span>
          ) : (
            text
          ),
        )}
      </span>
    </span>
  );
});

const StyledCodeLine = memo(function StyledCodeLine({
  lineNumber,
  showLineNumbers,
  marked,
  tokens,
}: {
  lineNumber: number;
  showLineNumbers: boolean;
  marked: boolean;
  tokens: CodeBlockStyledLine;
}) {
  return (
    <span
      data-slot="code-block-line"
      className="octop-code__line"
      data-marked={marked || undefined}
    >
      {showLineNumbers && (
        <span className="octop-code__ln" aria-hidden="true">
          {lineNumber}
        </span>
      )}
      <span className="octop-code__text">
        {tokens.map(([text, color, fontStyle], idx) => {
          const styleBits = fontStyle ?? 0;
          if (color === undefined && styleBits <= 0) {
            return <span key={idx}>{text}</span>;
          }
          return (
            <span
              key={idx}
              style={{
                color: color || undefined,
                fontStyle: styleBits & FONT_STYLE_ITALIC ? "italic" : undefined,
                fontWeight: styleBits & FONT_STYLE_BOLD ? 600 : undefined,
                textDecoration:
                  styleBits & FONT_STYLE_UNDERLINE ? "underline" : undefined,
              }}
            >
              {text}
            </span>
          );
        })}
      </span>
    </span>
  );
});

/**
 * Flat single-panel code block with a hairline header, optional sticky line
 * numbers (enabled automatically for code languages), line highlights,
 * wrapping, accessible overflow scrolling, and a copy button that morphs into
 * a checkmark.
 */
export function CodeBlock({
  code,
  language,
  filename,
  showLineNumbers,
  highlightLines,
  wrap = false,
  maxHeight,
  copyable = true,
  onCopy,
  copyText,
  actions,
  styledLines,
  foregroundColor,
  copyLabel,
  copiedLabel,
  className,
  style,
}: CodeBlockProps) {
  const source =
    typeof code === "string" ? code : code == null ? "" : String(code);
  const displayCode = useMemo(() => normalizeCodeForDisplay(source), [source]);
  const resolvedShowLineNumbers =
    showLineNumbers ?? isCodeBlockLineNumberLanguage(language);

  const hasStyledLines = Boolean(styledLines && styledLines.length > 0);
  const builtinLines = useMemo(
    () => (hasStyledLines ? null : tokenizeCodeToLines(displayCode, language)),
    [displayCode, hasStyledLines, language],
  );
  const lineCount = hasStyledLines
    ? (styledLines?.length ?? 0)
    : (builtinLines?.length ?? 0);

  const marked = useMemo(
    () => new Set(Array.isArray(highlightLines) ? highlightLines : []),
    [highlightLines],
  );
  const label = filename || formatCodeLanguageName(language);
  const resolvedCopyLabel = copyLabel ?? uiText("复制代码", "Copy code");
  const resolvedCopiedLabel = copiedLabel ?? uiText("已复制", "Copied");

  const scrollerRef = useRef<HTMLDivElement>(null);
  const [scrolls, setScrolls] = useState(false);
  const [copied, setCopied] = useState(false);
  const [isWrapped, setIsWrapped] = useState(wrap);

  useEffect(() => {
    setIsWrapped(wrap);
  }, [wrap]);

  // Make overflowing blocks keyboard-reachable so arrow keys can scroll them.
  useLayoutEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const checkOverflow = () => {
      setScrolls(
        el.scrollWidth > el.clientWidth + 1 ||
          el.scrollHeight > el.clientHeight + 1,
      );
    };
    checkOverflow();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(checkOverflow);
    observer.observe(el);
    if (el.firstElementChild) observer.observe(el.firstElementChild);
    return () => observer.disconnect();
  }, [displayCode, isWrapped, lineCount, maxHeight, resolvedShowLineNumbers]);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(
      () => setCopied(false),
      COPY_RESET_DELAY_MS,
    );
    return () => window.clearTimeout(timer);
  }, [copied]);

  const handleCopy = () => {
    const writer = copyText ?? writeClipboardText;
    void writer(source).then((ok) => {
      if (!ok) return;
      setCopied(true);
      onCopy?.(source);
    });
  };

  const showHeader = Boolean(label || copyable || actions);
  const digits = String(Math.max(lineCount, 1)).length;
  const rootStyle: CSSProperties = {
    ...style,
    ["--octop-code-digits" as string]: digits,
  };
  const preStyle: CSSProperties | undefined =
    hasStyledLines && foregroundColor ? { color: foregroundColor } : undefined;
  const regionLabel = scrolls
    ? `${label || uiText("代码", "Code")}, ${uiText("代码", "code")}`
    : undefined;

  const wrapLabel = isWrapped
    ? uiText("取消自动换行", "Disable word wrap")
    : uiText("自动换行", "Wrap lines");

  return (
    <figure
      data-slot="code-block"
      className={cn("octop-code", className)}
      data-wrap={isWrapped || undefined}
      data-numbers={resolvedShowLineNumbers || undefined}
      data-copied={copied || undefined}
      style={rootStyle}
    >
      {showHeader && (
        <figcaption data-slot="code-block-header" className="octop-code__head">
          <span
            className="octop-code__label"
            dir="auto"
            title={label || undefined}
          >
            {label}
          </span>
          {(actions || copyable) && (
            <div className="octop-code__actions">
              {actions}
              {copyable && (
                <>
                  <button
                    type="button"
                    className="octop-code__btn octop-code__wrap"
                    data-active={isWrapped || undefined}
                    aria-pressed={isWrapped}
                    aria-label={wrapLabel}
                    title={wrapLabel}
                    onClick={() => setIsWrapped((prev) => !prev)}
                  >
                    <WrapText size={14} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="octop-code__btn octop-code__copy"
                    data-copied={copied || undefined}
                    aria-label={
                      copied ? resolvedCopiedLabel : resolvedCopyLabel
                    }
                    title={copied ? resolvedCopiedLabel : resolvedCopyLabel}
                    onClick={handleCopy}
                  >
                    <Copy
                      className="octop-code__copy-icon"
                      size={14}
                      aria-hidden="true"
                    />
                    <Check
                      className="octop-code__copy-done"
                      size={14}
                      aria-hidden="true"
                    />
                  </button>
                </>
              )}
            </div>
          )}
        </figcaption>
      )}
      {copyable && (
        <span
          data-slot="code-block-status"
          className="octop-code__sr"
          role="status"
        >
          {copied ? resolvedCopiedLabel : ""}
        </span>
      )}
      <div
        ref={scrollerRef}
        data-slot="code-block-scroll"
        className="octop-code__scroll"
        style={maxHeight != null ? { maxHeight } : undefined}
        tabIndex={scrolls ? 0 : undefined}
        role={scrolls ? "region" : undefined}
        aria-label={regionLabel}
      >
        <pre className="octop-code__pre" dir="ltr" style={preStyle}>
          <code className="octop-code__code">
            {hasStyledLines
              ? styledLines!.map((tokens, index) => (
                  <StyledCodeLine
                    key={index}
                    lineNumber={index + 1}
                    showLineNumbers={resolvedShowLineNumbers}
                    marked={marked.has(index + 1)}
                    tokens={tokens}
                  />
                ))
              : builtinLines!.map((tokens, index) => (
                  <BuiltinCodeLine
                    key={index}
                    lineNumber={index + 1}
                    showLineNumbers={resolvedShowLineNumbers}
                    marked={marked.has(index + 1)}
                    tokens={tokens}
                  />
                ))}
          </code>
        </pre>
      </div>
    </figure>
  );
}
