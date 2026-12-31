import { MessageImageGallery } from "../ImagePreview/MessageImageGallery";
import { useImagePreview } from "../ImagePreview/ImagePreviewContext";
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
import ReactMarkdown, {
  defaultUrlTransform,
  type Components,
} from "react-markdown";
import remarkGfm from "remark-gfm";
import { useTranslation } from "react-i18next";
import { CodeBlock, cn } from "@octop/ui";
import {
  AuthFileDownloadLink,
  isAuthDownloadHref,
} from "../AuthFileDownloadLink";
import { useTheme } from "@/context/ThemeContext";
import { isShellLanguage } from "@/utils/shellCodeBlock";
import { copyText } from "@/utils/copyText";
import { loadMermaid } from "./mermaidLoader";
import { useShikiHighlight } from "./syntaxHighlight";
import { useMathPlugins } from "./mathPlugins";
import { splitMarkdownBlocks } from "./splitMarkdownBlocks";
import { stabilizeStreamingMarkdown } from "./stabilizeStreamingMarkdown";

const MARKDOWN_CODE_BLOCK_CLASS =
  "octop-markdown-codeblock-wrapper my-[0.75em]";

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

function MarkdownCodeBlock({
  language,
  code,
  isStreaming,
  streamKey,
  actions,
}: {
  language: string;
  code: string;
  isStreaming: boolean;
  streamKey?: string;
  actions?: ReactNode;
}) {
  const isDark = useContext(MarkdownThemeContext);
  const { t } = useTranslation();
  const normalizedCode = useMemo(
    () => code.replace(/\r\n?/g, "\n").replace(/\n$/, ""),
    [code],
  );
  const highlighted = useShikiHighlight({
    language,
    code: normalizedCode,
    isDark,
    isStreaming,
    streamKey,
  });

  return (
    <CodeBlock
      className={MARKDOWN_CODE_BLOCK_CLASS}
      code={code}
      language={language || undefined}
      styledLines={highlighted?.lines ?? null}
      foregroundColor={highlighted?.fg ?? null}
      actions={actions}
      copyText={copyText}
      copyLabel={t("common.copy")}
      copiedLabel={t("common.copied")}
    />
  );
}

/* ---- Mermaid block component ---- */
function MermaidBlock({ code }: { code: string }) {
  const { t } = useTranslation();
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
      <CodeBlock
        className={MARKDOWN_CODE_BLOCK_CLASS}
        code={code}
        language="mermaid"
        copyText={copyText}
        copyLabel={t("common.copy")}
        copiedLabel={t("common.copied")}
      />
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

const MarkdownImageLinkContext = createContext(false);

function MarkdownImage({
  src,
  alt,
  ...props
}: { src?: string; alt?: string } & ImgHTMLAttributes<HTMLImageElement>) {
  const resolved = resolveImageSrc(src || "");
  const preview = useImagePreview();
  const linked = useContext(MarkdownImageLinkContext);
  const [imgSrc, setImgSrc] = useState(resolved);
  const failed = useRef(false);

  const handleError = useCallback(() => {
    if (failed.current) return;
    failed.current = true;
    setImgSrc("");
  }, []);

  if (preview && !linked && resolved) {
    return (
      <MessageImageGallery inline images={[{ src: resolved, name: alt }]} />
    );
  }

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
      className="inline-flex h-6 items-center rounded-[6px] border-0 bg-transparent px-2 text-[11.5px] font-medium whitespace-nowrap text-primary cursor-pointer transition-colors hover:enabled:bg-(--octop-code-wash) disabled:cursor-not-allowed disabled:text-muted-foreground/60"
      onClick={() => onRun(code)}
      disabled={disabled}
      title={disabled ? disabledTitle : label}
    >
      {label}
    </button>
  );
}

interface HastNodeLike {
  type?: string;
  tagName?: string;
  value?: string;
  properties?: { className?: unknown };
  children?: readonly HastNodeLike[];
}

function readHastText(node: HastNodeLike): string {
  if (node.type === "text" && typeof node.value === "string") {
    return node.value;
  }
  if (!Array.isArray(node.children)) return "";
  return node.children.map(readHastText).join("");
}

function extractFencedCode(node: unknown): {
  code: string;
  language: string;
} | null {
  if (!node || typeof node !== "object") return null;
  const children = (node as HastNodeLike).children;
  if (!Array.isArray(children) || children.length !== 1) return null;
  const codeNode = children[0];
  if (!codeNode || codeNode.type !== "element" || codeNode.tagName !== "code") {
    return null;
  }
  const rawClasses = codeNode.properties?.className;
  const classNames = Array.isArray(rawClasses)
    ? rawClasses.join(" ")
    : typeof rawClasses === "string"
      ? rawClasses
      : "";
  const match = /language-([\w+-]+)/.exec(classNames);
  const code = readHastText(codeNode).replace(/\n$/, "");
  return { code, language: match?.[1] ?? "" };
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
  const previewImages = Boolean(useImagePreview());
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
      pre({ node, children, ...props }) {
        const fenced = extractFencedCode(node);
        if (!fenced) {
          return <pre {...props}>{children}</pre>;
        }
        const { code: codeString, language: lang } = fenced;
        if (lang === "mermaid") {
          if (isBlockStreaming) {
            return (
              <MarkdownCodeBlock
                language="mermaid"
                code={codeString}
                isStreaming
              />
            );
          }
          return <MermaidBlock code={codeString} />;
        }
        const shellLang = lang ? isShellLanguage(lang) : false;
        return (
          <MarkdownCodeBlock
            language={lang}
            code={codeString}
            isStreaming={isBlockStreaming}
            actions={
              shellLang ? (
                <ShellRunButton
                  code={codeString}
                  onRun={onRunShellCommand}
                  disabled={shellCommandDisabled}
                  disabledTitle={shellCommandDisabledTitle}
                  label={runLabel}
                />
              ) : undefined
            }
          />
        );
      },

      code({ children, ...props }) {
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
        if (isAuthDownloadHref(href)) {
          return (
            <AuthFileDownloadLink url={href!} style={{ color: "inherit" }}>
              <MarkdownImageLinkContext.Provider value>
                {children}
              </MarkdownImageLinkContext.Provider>
            </AuthFileDownloadLink>
          );
        }
        return (
          <a href={href} target="_blank" rel="noreferrer" {...props}>
            <MarkdownImageLinkContext.Provider value>
              {children}
            </MarkdownImageLinkContext.Provider>
          </a>
        );
      },

      p({ node, children, ...props }) {
        if (previewImages && node) {
          const content = node.children
            .filter((child) => child.type !== "text" || child.value.trim())
            .filter(
              (child) => child.type !== "element" || child.tagName !== "br",
            );
          const images = content.flatMap((child) => {
            if (child.type !== "element" || child.tagName !== "img") return [];
            const { src, alt } = child.properties;
            const safeSrc =
              typeof src === "string" ? defaultUrlTransform(src) : "";
            return safeSrc
              ? [
                  {
                    src: resolveImageSrc(safeSrc),
                    name: typeof alt === "string" ? alt : undefined,
                  },
                ]
              : [];
          });
          if (images.length && images.length === content.length) {
            return (
              <div {...props}>
                <MessageImageGallery images={images} />
              </div>
            );
          }
        }
        return <p {...props}>{children}</p>;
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
      previewImages,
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
