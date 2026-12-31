import { useLayoutEffect, useMemo, useState } from "react";
import {
  Button,
  CollapsibleTrigger,
  Image,
  Tool,
  ToolContent,
  ToolInput,
  ToolOutput,
  cn,
} from "@octop/ui";
import { ChevronRight } from "lucide-react";
import { useTranslation } from "react-i18next";
import { requestBlob } from "@/api/request";
import { builtinToolIcon } from "@/utils/builtinToolIcons";
import {
  collectToolMediaFromToolData,
  needsAuthBlobFetch,
  parseStructuredToolOutput,
} from "@/utils/toolMediaBlocks";
import { formatToolArguments } from "@/utils/formatToolArguments";
import {
  useToolDisplayNames,
  deferredCallTargetName,
  resolveDeferredToolLabel,
  resolveToolLabel,
} from "@/hooks/useToolDisplayNames";
import {
  buildAcpPermissionRespondMessage,
  parseAcpPermissionPrompt,
} from "@/utils/parseAcpPermission";
import { MessageFileCard } from "@/pages/Chat/components/MessageFileCard";
import { formatDurationMs } from "@/pages/Chat/utils/trajectoryModel";
import { useAuthImageSrc } from "@/hooks/useAuthImageSrc";
import { parseKnowledgeCitations } from "@/utils/parseKnowledgeCitations";
import type { ToolRenderProps } from "../types";

const THINKING_DOT_CLASS =
  "size-1.25 rounded-full bg-primary opacity-60 animate-[chatThinkingPulse_1.4s_ease-in-out_infinite] [&:nth-child(2)]:[animation-delay:0.2s] [&:nth-child(3)]:[animation-delay:0.4s]";
const INLINE_TOOL_SECTION_CLASS = "flex flex-col gap-1";
const GALLERY_FALLBACK_CLASS = "text-[12px] text-muted-foreground";

const TOOL_DESC_KEYS = [
  "command",
  "cmd",
  "file_path",
  "path",
  "target_file",
  "filename",
  "notebook_path",
  "pattern",
  "query",
  "q",
  "glob",
  "regex",
  "search_term",
  "url",
  "uri",
  "prompt",
  "task",
  "description",
  "message",
  "text",
  "title",
  "name",
] as const;

function parseArgsObject(raw: unknown): Record<string, unknown> | null {
  let value = raw;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return null;
    try {
      value = JSON.parse(trimmed);
    } catch {
      return null;
    }
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
}

function collapseSingleLine(value: string): string | null {
  const collapsed = value.replace(/\s+/g, " ").trim();
  return collapsed || null;
}

export function extractToolDescription(
  toolName: string | undefined,
  args: unknown,
): string | null {
  let obj = parseArgsObject(args);
  if (!obj) return null;
  if (toolName === "call_deferred_tool" || toolName === "DeferExecuteTool") {
    const inner = parseArgsObject(obj.arguments);
    if (inner) obj = inner;
  }
  for (const key of TOOL_DESC_KEYS) {
    const value = obj[key];
    if (typeof value === "string") {
      const text = collapseSingleLine(value);
      if (text) return text;
    }
  }
  for (const value of Object.values(obj)) {
    if (typeof value === "string") {
      const text = collapseSingleLine(value);
      if (text) return text;
    }
  }
  return null;
}

function AuthGalleryImage({
  url,
  filename,
}: {
  url: string;
  filename?: string;
}) {
  const { t } = useTranslation();
  const { src, loadState } = useAuthImageSrc(url, filename);

  if (loadState === "error") {
    return (
      <span className={GALLERY_FALLBACK_CLASS}>
        {filename || t("chat.imageLoadFailed")}
      </span>
    );
  }
  if (loadState === "loading" || !src) {
    return <span className={GALLERY_FALLBACK_CLASS}>…</span>;
  }

  return (
    <Image
      src={src}
      alt={filename || "image"}
      style={{ maxWidth: 200, maxHeight: 160, objectFit: "cover" }}
    />
  );
}

function AuthGalleryVideo({ url }: { url: string }) {
  const [src, setSrc] = useState(() => (needsAuthBlobFetch(url) ? "" : url));

  useLayoutEffect(() => {
    if (!needsAuthBlobFetch(url)) {
      setSrc(url);
      return;
    }
    let cancelled = false;
    let objectUrl: string | undefined;

    const load = async () => {
      try {
        const apiPath = url.replace(/^\/api/, "");
        const blob = await requestBlob(apiPath);
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setSrc(objectUrl);
      } catch {
        if (!cancelled) setSrc("");
      }
    };

    void load();
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [url]);

  if (!src) return null;
  return (
    <video
      className="max-h-50 max-w-[min(280px,85vw)] rounded-lg bg-black"
      src={src}
      controls
      preload="metadata"
      playsInline
    />
  );
}

function ImageGallery({
  images,
}: {
  images: Array<{ url: string; filename?: string }>;
}) {
  return (
    <Image.PreviewGroup>
      {images.map((img, idx) => (
        <AuthGalleryImage
          key={`${img.url}-${idx}`}
          url={img.url}
          filename={img.filename}
        />
      ))}
    </Image.PreviewGroup>
  );
}

/**
 * Built-in fallback: collapsible tool chrome + media / text / ACP permission.
 * Preserves prior ``ToolDetailsInline`` behavior for tools without a plugin UI.
 */
export function DefaultToolRenderer({
  toolName,
  displayName: displayNameProp,
  args,
  output,
  durationMs,
  status,
  isStreaming,
  hideMediaPreview = false,
  onAcpPermissionSelect,
  agentId = null,
  textFallback,
  data,
}: ToolRenderProps) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const displayName = useToolDisplayNames();

  const toolData = useMemo(
    () => ({
      name: toolName,
      arguments:
        typeof args === "string"
          ? args
          : args !== undefined
            ? JSON.stringify(args)
            : undefined,
      output,
    }),
    [toolName, args, output],
  );

  const structuredOutput = useMemo(() => {
    const parsed = parseStructuredToolOutput(toolData.output, agentId);
    const media = collectToolMediaFromToolData(toolData, agentId);
    return {
      images: media.images,
      videos: media.videos,
      files: parsed.files,
      textOutput: parsed.textOutput,
    };
  }, [toolData, agentId]);

  const formattedArgs = useMemo(
    () => formatToolArguments(toolData.arguments || ""),
    [toolData.arguments],
  );

  const toolDesc = useMemo(
    () => extractToolDescription(toolName, args),
    [toolName, args],
  );

  let formattedOutput = structuredOutput.textOutput;
  if (!formattedOutput && textFallback) {
    formattedOutput = textFallback;
  }
  if (!formattedOutput && typeof data === "string") {
    formattedOutput = data;
  }
  if (!formattedOutput && toolData.output) {
    formattedOutput = parseKnowledgeCitations(toolData.output).text;
    try {
      formattedOutput = JSON.stringify(JSON.parse(formattedOutput), null, 2);
    } catch {
      // keep as-is
    }
  } else if (formattedOutput) {
    formattedOutput = parseKnowledgeCitations(formattedOutput).text;
  }

  const hasMediaPreview =
    structuredOutput.images.length > 0 || structuredOutput.videos.length > 0;
  const hasResult = toolData.output !== undefined;
  const stopped = status === "cancelled";
  const completed =
    status === "done" ||
    status === "error" ||
    hasResult ||
    (!isStreaming && hasMediaPreview);
  const running =
    !stopped && !completed && (status === "running" || isStreaming);
  const mediaOnly =
    completed &&
    hasMediaPreview &&
    !structuredOutput.textOutput &&
    structuredOutput.files.length === 0;
  const acpPermission = useMemo(
    () =>
      toolName === "acp_runner"
        ? parseAcpPermissionPrompt(toolData.output, toolData.arguments)
        : null,
    [toolData.arguments, toolName, toolData.output],
  );
  const statusLabel = stopped
    ? t("chat.toolStopped", "Stopped")
    : completed
      ? t("common.done", "Done")
      : running
        ? t("common.running", "Running")
        : t("common.pending", "Pending");
  const statusDisplay =
    completed && durationMs != null
      ? formatDurationMs(durationMs)
      : statusLabel;
  const deferredLabel = resolveDeferredToolLabel(toolName, args, displayName);
  const deferredTarget = deferredCallTargetName(args);
  const ToolIcon = builtinToolIcon(
    deferredLabel && deferredTarget ? deferredTarget : toolName,
  );

  return (
    <div className="mt-2 border-t-0 p-0">
      <Tool
        open={expanded}
        onOpenChange={setExpanded}
        className="rounded-lg border border-border bg-card shadow-xs"
      >
        <CollapsibleTrigger
          render={
            <button
              type="button"
              data-slot="ai-tool-header"
              className={cn(
                "flex w-full cursor-pointer items-center gap-2 rounded-lg border-0 bg-transparent px-2.5 py-1.5 text-left text-inherit transition-[background,border-color] duration-150 ease-[ease] hover:bg-accent",
                running &&
                  "bg-muted animate-[chatInlineToolRunningPulse_1.6s_ease-in-out_infinite]",
                expanded &&
                  "sticky top-(--chat-process-avatar-size,36px) z-10 rounded-b-none bg-card/95 backdrop-blur-xs",
              )}
              aria-busy={running || undefined}
            >
              <span
                className={cn(
                  "inline-flex shrink-0 items-center justify-center leading-none text-muted-foreground",
                  running && "text-foreground",
                )}
                aria-label={t("chatUsage.tool", "Tool")}
              >
                <ToolIcon size={14} strokeWidth={2.2} aria-hidden />
              </span>
              <code className="shrink-0 whitespace-nowrap text-[12px] font-medium text-foreground">
                {deferredLabel ??
                  resolveToolLabel(toolName, displayNameProp, displayName)}
              </code>
              {toolDesc ? (
                <span
                  data-slot="ai-tool-desc"
                  className="min-w-0 flex-1 truncate font-mono text-[12px] font-normal text-muted-foreground/75"
                >
                  {toolDesc}
                </span>
              ) : null}
              {running ? (
                <span
                  data-slot="ai-tool-live-dots"
                  className="inline-flex shrink-0 items-center gap-0.75"
                  aria-hidden
                >
                  <span className={THINKING_DOT_CLASS} />
                  <span className={THINKING_DOT_CLASS} />
                  <span className={THINKING_DOT_CLASS} />
                </span>
              ) : null}
              <span
                data-slot="ai-tool-status"
                className={cn(
                  "ml-auto shrink-0 text-[12px] tabular-nums text-muted-foreground",
                  running && "text-foreground",
                )}
                aria-live="polite"
              >
                {statusDisplay}
              </span>
              <ChevronRight
                size={14}
                className={cn(
                  "shrink-0 text-muted-foreground transition-transform duration-200 ease-[ease]",
                  expanded && "rotate-90",
                )}
              />
            </button>
          }
        />

        <ToolContent className="flex flex-col gap-2 px-2.5 py-2">
          {toolData.arguments !== undefined && (
            <ToolInput
              input={formattedArgs}
              label={t("chatUsage.arguments", "Arguments")}
              className={INLINE_TOOL_SECTION_CLASS}
            />
          )}
          {(hasResult || (!isStreaming && hasMediaPreview)) && !mediaOnly && (
            <ToolOutput
              output={
                formattedOutput ||
                `[${t("chatUsage.mediaOutput", "Media output")}]`
              }
              label={t("chatUsage.result", "Result")}
              className={INLINE_TOOL_SECTION_CLASS}
            />
          )}
          {acpPermission && onAcpPermissionSelect && !isStreaming && (
            <div className={INLINE_TOOL_SECTION_CLASS}>
              <div className="text-[10px] font-semibold tracking-[0.04em] text-muted-foreground uppercase max-md:text-[13px]">
                {t("acp.chatPermissionTitle", "外部 Agent 需要权限确认")}
              </div>
              <p className="mt-0 mr-0 mb-1 ml-0 text-[12px] text-muted-foreground">
                {acpPermission.title}
              </p>
              <div className="mt-1 flex flex-wrap gap-2">
                {acpPermission.options.map((opt) => (
                  <Button
                    key={opt.id}
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      onAcpPermissionSelect(
                        buildAcpPermissionRespondMessage(
                          acpPermission.runner,
                          opt.id,
                        ),
                      )
                    }
                  >
                    {opt.title}
                  </Button>
                ))}
              </div>
            </div>
          )}
        </ToolContent>
      </Tool>

      {!hideMediaPreview && structuredOutput.images.length > 0 && (
        <div className="mt-2">
          <ImageGallery images={structuredOutput.images} />
        </div>
      )}
      {!hideMediaPreview && structuredOutput.videos.length > 0 && (
        <div className="mt-2">
          {structuredOutput.videos.map((video, idx) => (
            <AuthGalleryVideo key={`${video.url}-${idx}`} url={video.url} />
          ))}
        </div>
      )}
      {!hideMediaPreview && structuredOutput.files.length > 0 && (
        <div className="mt-2">
          <div className="mb-2 flex flex-col gap-2">
            {structuredOutput.files.map((file, idx) => (
              <MessageFileCard
                key={`${file.url}-${idx}`}
                url={file.url}
                filename={file.filename}
                agentId={agentId}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
