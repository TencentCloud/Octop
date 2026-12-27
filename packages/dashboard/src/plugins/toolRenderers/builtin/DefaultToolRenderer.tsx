import { useMemo, useState } from "react";
import { Image, Button, ToolInput, ToolOutput, cn } from "@octop/ui";
import { ChevronRight } from "lucide-react";
import { useTranslation } from "react-i18next";
import { builtinToolIcon } from "@/utils/builtinToolIcons";
import {
  collectToolMediaFromToolData,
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
import { parseKnowledgeCitations } from "@/utils/parseKnowledgeCitations";
import type { ToolRenderProps } from "../types";
import { extractExecuteCommandSummary } from "./executeCommandSummary";

const THINKING_DOT_CLASS =
  "size-1.25 rounded-full bg-primary opacity-60 animate-[chatThinkingPulse_1.4s_ease-in-out_infinite] [&:nth-child(2)]:[animation-delay:0.2s] [&:nth-child(3)]:[animation-delay:0.4s]";
const INLINE_TOOL_SECTION_CLASS = "flex flex-col gap-1";

function ImageGallery({
  images,
}: {
  images: Array<{ url: string; filename?: string }>;
}) {
  return (
    <Image.PreviewGroup>
      {images.map((img, idx) => (
        <Image
          key={`${img.url}-${idx}`}
          src={img.url}
          alt={img.filename || "image"}
          style={{ maxWidth: 200, maxHeight: 160, objectFit: "cover" }}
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
  const deferredLabel = resolveDeferredToolLabel(toolName, args, displayName);
  const deferredTarget = deferredCallTargetName(args);
  const commandSummary = useMemo(
    () => extractExecuteCommandSummary(toolName, args),
    [toolName, args],
  );
  const ToolIcon = builtinToolIcon(
    deferredLabel && deferredTarget ? deferredTarget : toolName,
  );

  return (
    <div
      data-slot="ai-tool"
      data-open={expanded ? "" : undefined}
      className="mt-2 border-t-0 p-0"
    >
      <button
        type="button"
        data-slot="ai-tool-header"
        title={commandSummary?.fullCommand}
        className={cn(
          "flex w-full cursor-pointer items-center gap-2 rounded-lg border border-border bg-card px-2.5 py-1.5 text-left text-inherit shadow-xs transition-[background,border-color] duration-150 ease-[ease] hover:border-[color-mix(in_srgb,var(--foreground)_18%,var(--border))] hover:bg-accent",
          running &&
            "border-[color-mix(in_srgb,var(--foreground)_20%,var(--border))] bg-muted animate-[chatInlineToolRunningPulse_1.6s_ease-in-out_infinite]",
        )}
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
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
        <code
          className={cn(
            "min-w-0 overflow-hidden text-ellipsis whitespace-nowrap text-[12px] text-foreground",
            commandSummary && "shrink-0",
          )}
        >
          {deferredLabel ??
            resolveToolLabel(toolName, displayNameProp, displayName)}
        </code>
        {commandSummary ? (
          <span
            data-slot="ai-tool-command"
            className="min-w-0 flex-1 truncate font-mono text-[12px] text-muted-foreground"
            title={commandSummary.fullCommand}
          >
            {commandSummary.summary}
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
            "ml-auto shrink-0 text-[12px] text-muted-foreground",
            running && "text-foreground",
          )}
          aria-live="polite"
        >
          {statusLabel}
        </span>
        <ChevronRight
          size={14}
          className={cn(
            "shrink-0 text-muted-foreground transition-transform duration-200 ease-[ease]",
            expanded && "rotate-90",
          )}
        />
      </button>

      {!hideMediaPreview && structuredOutput.images.length > 0 && (
        <div className="mt-2">
          <ImageGallery images={structuredOutput.images} />
        </div>
      )}
      {!hideMediaPreview && structuredOutput.videos.length > 0 && (
        <div className="mt-2">
          {structuredOutput.videos.map((video, idx) => (
            <video
              key={`${video.url}-${idx}`}
              className="max-h-50 max-w-[min(280px,85vw)] rounded-lg bg-black"
              src={video.url}
              controls
              preload="metadata"
              playsInline
            />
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

      {expanded && (
        <div
          data-slot="ai-tool-content"
          className="mt-2 flex flex-col gap-2 rounded-lg border border-border bg-[color-mix(in_srgb,var(--muted)_40%,transparent)] px-2.5 py-2"
        >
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
        </div>
      )}
    </div>
  );
}
