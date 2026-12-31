import {
  createContext,
  memo,
  useEffect,
  useId,
  useRef,
  useState,
  useCallback,
  useContext,
  useMemo,
  type CSSProperties,
  type ReactNode,
  type AnchorHTMLAttributes,
  type TableHTMLAttributes,
  type ImgHTMLAttributes,
} from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { Check, Copy } from "lucide-react";
import { useTranslation } from "react-i18next";
import { cn } from "@octop/ui";
import {
  AuthFileDownloadLink,
  isAuthDownloadHref,
} from "../AuthFileDownloadLink";
import { useTheme } from "@/context/ThemeContext";
import { isShellLanguage } from "@/utils/shellCodeBlock";
import { copyText } from "@/utils/copyText";
import { loadMermaid } from "./mermaidLoader";
import { HighlightedCode } from "./syntaxHighlight";
import { useMathPlugins } from "./mathPlugins";
import { splitMarkdownBlocks } from "./splitMarkdownBlocks";
import { stabilizeStreamingMarkdown } from "./stabilizeStreamingMarkdown";
import { publicUrl } from "@/utils/publicUrl";

const CODE_BLOCK_WRAPPER_CLASS =
  "octop-markdown-codeblock-wrapper my-[0.75em] rounded-lg overflow-hidden border border-border";
const CODE_BLOCK_HEADER_CLASS =
  "relative flex items-center justify-between py-1 pr-0 pl-3 bg-muted/70 border-b border-border text-xs";
const CODE_BLOCK_LANG_CLASS = "text-muted-foreground font-mono lowercase";
const CODE_BLOCK_ACTIONS_CLASS = "inline-flex items-center gap-1";

// Tracks streamed reply IDs so thread switches / virtualized remounts never replay enter fades.
const MAX_SEEN_STREAM_IDS = 500;
const seenStreamIds = new Set<string>();

function rememberStreamId(id: string): void {
  if (seenStreamIds.has(id)) {
    seenStreamIds.delete(id);
  } else if (seenStreamIds.size >= MAX_SEEN_STREAM_IDS) {
    const oldest = seenStreamIds.values().next().value;
    if (oldest !== undefined) seenStreamIds.delete(oldest);
  }
  seenStreamIds.add(id);
}

// Theme lives in context so toggling dark/light re-colors code blocks in place
// without rebuilding ReactMarkdown's `components` map or remounting trees.
const MarkdownThemeContext = createContext<boolean>(false);

function ThemeAwareHighlightedCode(props: {
  language: string;
  code: string;
  isStreaming: boolean;
  streamKey?: string;
}) {
  const isDark = useContext(MarkdownThemeContext);
  return (
    <HighlightedCode
      language={props.language}
      code={props.code}
      isDark={isDark}
      isStreaming={props.isStreaming}
      streamKey={props.streamKey}
    />
  );
}

/* ---- Mermaid block component ---- */
function MermaidBlock({ code }: { code: string }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [svg, setSvg] = useState<string>("");
  const [error, setError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const trimmed = code.trim();
    if (!trimmed) return;

    const id = `mermaid-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    const cleanup = () => {
      document.getElementById(id)?.remove();
      document.getElementById("d" + id)?.remove();
      document.querySelectorAll(`[id^="${id}"]`).forEach((el) => {
        if (!containerRef.current?.contains(el)) el.remove();
      });
    };

    (async () => {
      try {
        const mermaid = await loadMermaid();
        await mermaid.parse(trimmed);

        const tempContainer = document.createElement("div");
        tempContainer.id = id;
        tempContainer.style.position = "absolute";
        tempContainer.style.left = "-9999px";
        tempContainer.style.top = "-9999px";
        tempContainer.style.visibility = "hidden";
        document.body.appendChild(tempContainer);

        const { svg: rendered } = await mermaid.render(id, trimmed);
        if (!cancelled) {
          setSvg(rendered);
          setError(false);
        }
      } catch {
        if (!cancelled) {
          setError(true);
          setSvg("");
        }
      } finally {
        cleanup();
      }
    })();

    return () => {
      cancelled = true;
      cleanup();
    };
  }, [code]);

  if (error) {
    return (
      <pre className="octop-markdown-codeblock">
        <code>{code}</code>
      </pre>
    );
  }

  if (!svg) {
    return null;
  }

  return (
    <div
      ref={containerRef}
      className="octop-markdown-mermaid"
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}

/**
 * Convert a file:// URI or absolute path inside the agent workspace
 * to a browser-accessible URL via /api/workspace/media.
 */
function resolveImageSrc(src: string): string {
  if (!src) return src;
  if (
    /^https?:\/\//i.test(src) ||
    src.startsWith("data:") ||
    src.startsWith("/api/")
  ) {
    return src;
  }

  let filePath = src;
  if (src.startsWith("file://")) {
    try {
      filePath = decodeURIComponent(new URL(src).pathname);
    } catch {
      filePath = src.replace(/^file:\/\//, "");
    }
  }

  const workspaceMatch = filePath.match(/[/\\]\.octop[/\\]workspace[/\\](.*)/);
  if (workspaceMatch) {
    const relPath = workspaceMatch[1].replace(/\\/g, "/");
    return `/api/workspace/media?path=${encodeURIComponent(relPath)}`;
  }

  return src;
}

function MarkdownImage({
  src,
  alt,
  ...props
}: { src?: string; alt?: string } & ImgHTMLAttributes<HTMLImageElement>) {
  const resolved = resolveImageSrc(src || "");
  const [imgSrc, setImgSrc] = useState(resolved);
  const failed = useRef(false);

  const handleError = useCallback(() => {
    if (failed.current) return;
    failed.current = true;
    setImgSrc("");
  }, []);

  if (!imgSrc) {
    return (
      <span style={{ color: "var(--muted-foreground)", fontSize: 13 }}>
        [{alt || "image"}]
      </span>
    );
  }

  return (
    <img
      src={imgSrc}
      alt={alt}
      onError={handleError}
      style={{ maxWidth: "100%", borderRadius: 8 }}
      {...props}
    />
  );
}

function ShellRunButton({
  code,
  onRun,
  disabled,
  disabledTitle,
  label,
}: {
  code: string;
  onRun?: (code: string) => void;
  disabled?: boolean;
  disabledTitle?: string;
  label: string;
}) {
  if (!onRun) return null;
  return (
    <button
      type="button"
      className="inline-flex items-center border-0 bg-transparent text-primary cursor-pointer text-[11px] py-0.5 px-1.5 rounded whitespace-nowrap hover:enabled:bg-muted disabled:text-muted-foreground/60 disabled:cursor-not-allowed"
      onClick={() => onRun(code)}
      disabled={disabled}
      title={disabled ? disabledTitle : label}
    >
      {label}
    </button>
  );
}

function CodeCopyButton({ code }: { code: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    const ok = await copyText(code);
    if (!ok) return;
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <button
      type="button"
      className="inline-flex items-center justify-center border-0 bg-transparent text-muted-foreground cursor-pointer py-0.5 px-1.5 rounded transition-colors duration-150 hover:bg-muted hover:text-foreground"
      onClick={handleCopy}
      title="Copy"
    >
      {copied ? (
        <Check size={12} strokeWidth={2} aria-hidden />
      ) : (
        <Copy size={12} strokeWidth={2} aria-hidden />
      )}
    </button>
  );
}

interface MarkdownBlockProps {
  source: string;
  isBlockStreaming: boolean;
  animateEnter: boolean;
  isTail: boolean;
  onRunShellCommand?: (code: string) => void;
  shellCommandDisabled?: boolean;
  shellCommandDisabledTitle?: string;
  runLabel: string;
}

const MarkdownBlock = memo(function MarkdownBlock({
  source,
  isBlockStreaming,
  animateEnter,
  isTail,
  onRunShellCommand,
  shellCommandDisabled,
  shellCommandDisabledTitle,
  runLabel,
}: MarkdownBlockProps) {
  const renderContent = useMemo(
    () => (isBlockStreaming ? stabilizeStreamingMarkdown(source) : source),
    [source, isBlockStreaming],
  );
  const { remarkPlugins: mathRemark, rehypePlugins: mathRehype } =
    useMathPlugins(renderContent);
  const remarkPlugins = useMemo(() => [remarkGfm, ...mathRemark], [mathRemark]);
  const rehypePlugins = useMemo(() => [...mathRehype], [mathRehype]);

  const components = useMemo<Components>(
    () => ({
      code({ className: codeClassName, children, ...props }) {
        const match = /language-([\w+-]+)/.exec(codeClassName || "");
        const codeString = String(children).replace(/\n$/, "");

        if (match && match[1] === "mermaid") {
          if (isBlockStreaming) {
            return (
              <div className={CODE_BLOCK_WRAPPER_CLASS}>
                <div className={CODE_BLOCK_HEADER_CLASS}>
                  <span className={CODE_BLOCK_LANG_CLASS}>mermaid</span>
                  <CodeCopyButton code={codeString} />
                </div>
                <ThemeAwareHighlightedCode
                  language="text"
                  code={codeString}
                  isStreaming
                />
              </div>
            );
          }
          return <MermaidBlock code={codeString} />;
        }

        if (match) {
          const lang = match[1] ?? "text";
          const shellLang = isShellLanguage(lang);
          return (
            <div className={CODE_BLOCK_WRAPPER_CLASS}>
              <div className={CODE_BLOCK_HEADER_CLASS}>
                <span className={CODE_BLOCK_LANG_CLASS}>{lang}</span>
                <div className={CODE_BLOCK_ACTIONS_CLASS}>
                  {shellLang && (
                    <ShellRunButton
                      code={codeString}
                      onRun={onRunShellCommand}
                      disabled={shellCommandDisabled}
                      disabledTitle={shellCommandDisabledTitle}
                      label={runLabel}
                    />
                  )}
                  <CodeCopyButton code={codeString} />
                </div>
              </div>
              <ThemeAwareHighlightedCode
                language={lang}
                code={codeString}
                isStreaming={isBlockStreaming}
              />
            </div>
          );
        }

        if (
          "node" in props &&
          (props as Record<string, unknown>).node &&
          codeString.includes("\n")
        ) {
          return (
            <div className={CODE_BLOCK_WRAPPER_CLASS}>
              <div className={CODE_BLOCK_HEADER_CLASS}>
                <span className={CODE_BLOCK_LANG_CLASS}>text</span>
                <CodeCopyButton code={codeString} />
              </div>
              <ThemeAwareHighlightedCode
                language="text"
                code={codeString}
                isStreaming={isBlockStreaming}
              />
            </div>
          );
        }

        return (
          <code
            className="py-0.5 px-1.5 rounded bg-muted font-mono text-[0.9em] text-muted-foreground whitespace-pre-wrap wrap-break-word"
            {...props}
          >
            {children}
          </code>
        );
      },

      table({
        children,
        ...props
      }: {
        children?: ReactNode;
      } & TableHTMLAttributes<HTMLTableElement>) {
        return (
          <div className="octop-markdown-table-wrap">
            <table {...props}>{children}</table>
          </div>
        );
      },

      a({
        children,
        href,
        ...props
      }: {
        children?: ReactNode;
        href?: string;
      } & AnchorHTMLAttributes<HTMLAnchorElement>) {
        if (href === "#compact-session-model") {
          return (
            <a
              href={href}
              onClick={(event) => {
                event.preventDefault();
                window.dispatchEvent(new Event("octop:open-model-picker"));
              }}
            >
              {children}
            </a>
          );
        }
        if (href?.startsWith("/experts?compactModel=")) {
          return <a href={publicUrl(href)}>{children}</a>;
        }
        if (isAuthDownloadHref(href)) {
          return (
            <AuthFileDownloadLink url={href!} style={{ color: "inherit" }}>
              {children}
            </AuthFileDownloadLink>
          );
        }
        return (
          <a href={href} target="_blank" rel="noreferrer" {...props}>
            {children}
          </a>
        );
      },

      img({
        src,
        alt,
        ...props
      }: {
        src?: string;
        alt?: string;
      } & ImgHTMLAttributes<HTMLImageElement>) {
        return <MarkdownImage src={src} alt={alt} {...props} />;
      },
    }),
    [
      isBlockStreaming,
      onRunShellCommand,
      shellCommandDisabled,
      shellCommandDisabledTitle,
      runLabel,
    ],
  );

  return (
    <div
      className="octop-markdown-block"
      data-enter={animateEnter ? "true" : undefined}
      data-tail={isTail ? "true" : undefined}
    >
      <ReactMarkdown
        remarkPlugins={remarkPlugins}
        rehypePlugins={rehypePlugins}
        components={components}
      >
        {renderContent}
      </ReactMarkdown>
    </div>
  );
});

/* ---- Main Markdown component ---- */
export interface MarkdownProps {
  content: string;
  className?: string;
  style?: CSSProperties;
  /** When true, stream incrementally block-by-block with soft-closed syntax and Shiki streaming. */
  isStreaming?: boolean;
  /** Optional stable reply ID preventing enter-fade replays across thread switches / remounts. */
  streamId?: string;
  /** Run shell code blocks in the active terminal */
  onRunShellCommand?: (code: string) => void;
  shellCommandDisabled?: boolean;
  shellCommandDisabledTitle?: string;
  shellCommandLabel?: string;
}

const Markdown = memo(function Markdown({
  content,
  className,
  style,
  isStreaming = false,
  streamId,
  onRunShellCommand,
  shellCommandDisabled,
  shellCommandDisabledTitle,
  shellCommandLabel,
}: MarkdownProps) {
  const { isDark } = useTheme();
  const { t } = useTranslation();
  const fallbackId = useId();
  const effectiveStreamId = streamId ?? fallbackId;
  const runLabel = shellCommandLabel ?? t("terminal.ai.execBtn");

  // Keep split-block layout after streaming completes so selections & code blocks stay mounted.
  const [hasStreamed, setHasStreamed] = useState(isStreaming);
  if (isStreaming && !hasStreamed) {
    setHasStreamed(true);
  }
  const [remounted] = useState(
    () => streamId !== undefined && seenStreamIds.has(streamId),
  );
  useEffect(() => {
    if (isStreaming && streamId !== undefined) {
      rememberStreamId(streamId);
    }
  }, [isStreaming, streamId]);

  const useBlocks = isStreaming || hasStreamed;
  const split = useMemo(
    () => (useBlocks ? splitMarkdownBlocks(content) : null),
    [content, useBlocks],
  );
  const animateEnter = Boolean(isStreaming && !remounted);

  return (
    <MarkdownThemeContext.Provider value={isDark}>
      <div
        className={cn(
          "octop-markdown",
          isStreaming && "octop-markdown-streaming",
          className,
        )}
        style={style}
      >
        {split === null ? (
          <MarkdownBlock
            key={`${effectiveStreamId}:whole`}
            source={content}
            isBlockStreaming={false}
            animateEnter={false}
            isTail={false}
            onRunShellCommand={onRunShellCommand}
            shellCommandDisabled={shellCommandDisabled}
            shellCommandDisabledTitle={shellCommandDisabledTitle}
            runLabel={runLabel}
          />
        ) : (
          <>
            {split.stable.map((blockSource, index) => (
              <MarkdownBlock
                key={`${effectiveStreamId}:b:${index}`}
                source={blockSource}
                isBlockStreaming={false}
                animateEnter={animateEnter}
                isTail={false}
                onRunShellCommand={onRunShellCommand}
                shellCommandDisabled={shellCommandDisabled}
                shellCommandDisabledTitle={shellCommandDisabledTitle}
                runLabel={runLabel}
              />
            ))}
            <MarkdownBlock
              key={`${effectiveStreamId}:b:${split.stable.length}`}
              source={split.tail}
              isBlockStreaming={isStreaming}
              animateEnter={animateEnter}
              isTail={isStreaming}
              onRunShellCommand={onRunShellCommand}
              shellCommandDisabled={shellCommandDisabled}
              shellCommandDisabledTitle={shellCommandDisabledTitle}
              runLabel={runLabel}
            />
          </>
        )}
      </div>
    </MarkdownThemeContext.Provider>
  );
});

export default Markdown;
