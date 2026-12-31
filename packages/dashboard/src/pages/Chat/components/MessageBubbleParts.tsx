import { MessageImageGallery } from "@/components/ImagePreview/MessageImageGallery";
import { useImagePreview } from "@/components/ImagePreview/ImagePreviewContext";
import { useMemo, useState, useCallback, useRef } from "react";
import { Image, Popover, Tooltip, Button, MessageAction, cn } from "@octop/ui";
import { message as antMessage } from "@/utils/message";
import { Copy, Check, Coins, Info, PanelRight } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { ChatAttachment, ChatMessage } from "../hooks/useChat";
import { formatElapsedSeconds } from "../utils/formatElapsedSeconds";
import { useAuthImageSrc } from "@/hooks/useAuthImageSrc";
import {
  agentAttachmentAccessUrl,
  isDataUrl,
  workspacePathFromAccessUrl,
} from "@/utils/toolMediaBlocks";
import { copyText } from "@/utils/copyText";
import { MESSAGE_IMAGE_DRAG_MIME } from "../utils/droppedFiles";
import { MessageFileCard } from "./MessageFileCard";
import {
  DefaultToolRenderer,
  builtinPluginHost,
  createPluginUiHost,
  parseOctopToolOutput,
  resolvePluginUiData,
  resolveToolRenderer,
  useToolRendererVersion,
  type ToolRenderProps,
  type ToolRenderStatus,
} from "@/plugins/toolRenderers";
import { BuiltinOctopUiFallback } from "@/plugins/toolRenderers/builtin/BuiltinOctopUiFallback";
import { ToolUiErrorBoundary } from "@/plugins/toolRenderers/ToolUiErrorBoundary";
import { remotePluginUiUnavailable } from "@/plugins/toolRenderers/remotePluginUi";
import {
  lookupPluginIdForTool,
  useToolPluginIndexVersion,
} from "@/plugins/toolRenderers/toolPluginIndex";
import { useChatToolDock } from "../ChatToolDockContext";
import { useToolUiDockButtonStyle } from "../hooks/useToolUiDockButtonStyle";
import type { ParsedToolOutput } from "@/plugins/toolRenderers/types";
import type { ToolRendererRegistration } from "@/plugins/toolRenderers/types";

export const MESSAGE_BUBBLE_BASE_CLASS =
  "group/msg-bubble mb-6 grid w-full grid-cols-[var(--chat-msg-avatar-slot,48px)_minmax(0,var(--chat-column-max,960px))_var(--chat-msg-avatar-slot,48px)] items-start justify-center gap-x-(--chat-msg-gutter,0px) max-md:gap-x-(--chat-msg-gutter)";

export const ASSISTANT_BUBBLE_CLASS =
  "max-md:grid-cols-[var(--chat-msg-avatar-slot,44px)_minmax(0,1fr)] max-md:gap-x-(--chat-msg-gutter) max-md:gap-y-0 max-md:has-[>[data-slot=avatar-col]]:gap-y-1.5";

export const ASSISTANT_BUBBLE_CONTENT_CLASS =
  "col-start-2 min-w-0 max-w-full max-md:col-span-full max-md:w-full max-md:min-w-0 max-md:justify-self-stretch max-md:group-has-[>[data-slot=avatar-col]]/msg-bubble:row-start-2";

export const MEDIA_LIST_CLASS = "mb-2 flex max-w-full flex-col gap-2";

const TOOL_UI_RENDERER_WRAP_CLASS =
  "group/tool-wrap relative box-border block w-full min-w-0 max-w-full";

export const ERROR_RETRY_BTN_CLASS =
  "h-7 gap-1.5 border-border/70 bg-background/50 text-xs text-foreground hover:bg-accent hover:text-foreground";

export const ASSISTANT_MSG_ACTION_BTN_CLASS =
  "size-7 rounded-md text-foreground/75 hover:bg-accent hover:text-foreground max-md:size-8 [&_svg]:size-4!";

export const USER_MSG_ACTION_BTN_CLASS =
  "ml-0 size-6 rounded-md text-muted-foreground opacity-100 hover:bg-accent hover:text-foreground max-md:size-7 disabled:opacity-35 [&_svg]:size-[13px]!";

function formatTokenCount(value: number, unit: string): string {
  return `${new Intl.NumberFormat("en-US").format(value)} ${unit}`;
}

function usageModelName(message: ChatMessage): string {
  const fromUsage = message.usage?.model;
  if (typeof fromUsage === "string" && fromUsage.trim())
    return fromUsage.trim();
  const response = message.metadata?.response_metadata;
  if (response && typeof response === "object") {
    const raw = response.model_name ?? response.model;
    if (typeof raw === "string" && raw.trim()) return raw.trim();
  }
  return "";
}

export function hasTurnUsage(message: ChatMessage): boolean {
  if (formatElapsedSeconds(message.durationMs)) return true;
  const usage = message.usage;
  if (!usage) return false;
  return (
    typeof usage.input_tokens === "number" ||
    typeof usage.output_tokens === "number" ||
    typeof usage.total_tokens === "number"
  );
}

export function formatErrorDebugTags(
  errorInfo: ChatMessage["errorInfo"],
): string[] {
  if (!errorInfo) return [];

  const parts: string[] = [];
  if (errorInfo.code) {
    parts.push(`code: ${errorInfo.code}`);
  }
  if (errorInfo.source) {
    parts.push(`source: ${errorInfo.source}`);
  }
  if (typeof errorInfo.status_code === "number") {
    parts.push(`HTTP ${errorInfo.status_code}`);
  }
  if (errorInfo.retryable) {
    parts.push("retryable");
  }
  return parts;
}

function resolveAttachmentImage(
  {
    url,
    workspacePath,
    mediaType,
  }: { url: string; workspacePath?: string; mediaType?: string },
  agentId?: string | null,
) {
  if (url && !url.startsWith("workspace://")) return url;
  const path =
    workspacePath ||
    (url.startsWith("workspace://")
      ? url.slice("workspace://".length).replace(/^\/+/, "")
      : workspacePathFromAccessUrl(url));
  return path && agentId
    ? agentAttachmentAccessUrl(agentId, path, mediaType)
    : url;
}

/**
 * A single image that:
 * - For authenticated API URLs: fetches with auth header and converts to blob URL.
 * - For data URLs: converts to blob URL so preview/download works reliably.
 * - For signed agent file URLs: auto-refreshes on load failure.
 */
function RefreshableImage({
  url,
  filename,
  workspacePath,
  mediaType,
  idx,
  agentId,
}: {
  url: string;
  filename?: string;
  workspacePath?: string;
  mediaType?: string;
  idx: number;
  agentId?: string | null;
}) {
  const { t } = useTranslation();
  const resolvedUrl = useMemo(
    () => resolveAttachmentImage({ url, workspacePath, mediaType }, agentId),
    [url, workspacePath, mediaType, agentId],
  );
  const { src, loadState, setSrc } = useAuthImageSrc(resolvedUrl, filename);
  const retried = useRef(false);

  const handleError = useCallback(() => {
    if (retried.current) return;
    retried.current = true;

    if (isDataUrl(resolvedUrl)) return;

    const path = workspacePath || workspacePathFromAccessUrl(resolvedUrl);
    if (!path || !agentId) return;

    setSrc(agentAttachmentAccessUrl(agentId, path, mediaType));
  }, [resolvedUrl, agentId, workspacePath, mediaType, setSrc]);

  if (loadState === "loading") {
    return (
      <div
        aria-hidden
        style={{
          width: 300,
          height: 300,
          backgroundColor: "#f0f0f0",
          borderRadius: 8,
        }}
      />
    );
  }

  if (loadState === "error" || !src) {
    return (
      <div
        style={{
          width: 300,
          height: 300,
          backgroundColor: "#fff1f0",
          borderRadius: 8,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          color: "#cf1322",
          fontSize: 12,
        }}
      >
        {t("chat.imageLoadFailed")}
      </div>
    );
  }

  return (
    <div
      draggable
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = "copy";
        e.dataTransfer.setData(
          MESSAGE_IMAGE_DRAG_MIME,
          JSON.stringify({
            url: resolvedUrl,
            filename,
            workspacePath,
            mediaType,
          }),
        );
      }}
      className="inline-block"
    >
      <Image
        key={`${src}-${idx}`}
        src={src}
        alt={filename || `image-${idx}`}
        className="max-h-40 max-w-[min(300px,80vw)] cursor-pointer rounded-[12px] object-contain shadow-[0_14px_28px_rgba(15,23,42,0.08)]"
        width="auto"
        style={{
          maxWidth: 300,
          maxHeight: 160,
          borderRadius: 8,
          objectFit: "contain",
        }}
        onError={handleError}
      />
    </div>
  );
}

export function ImageGallery({
  images,
  agentId,
}: {
  images: Array<{
    url: string;
    filename?: string;
    workspacePath?: string;
    mediaType?: string;
    size?: number;
  }>;
  agentId?: string | null;
}) {
  const preview = useImagePreview();
  if (!images?.length) return null;

  if (preview) {
    return (
      <MessageImageGallery
        sent
        images={images.map((image) => {
          const src = resolveAttachmentImage(image, agentId);
          return { ...image, src };
        })}
      />
    );
  }

  return (
    <div className="mb-2 flex flex-wrap gap-2">
      <Image.PreviewGroup>
        {images.map((img, idx) => (
          <RefreshableImage
            key={`${img.url}-${idx}`}
            url={img.url}
            filename={img.filename}
            workspacePath={img.workspacePath}
            mediaType={img.mediaType}
            idx={idx}
            agentId={agentId}
          />
        ))}
      </Image.PreviewGroup>
    </div>
  );
}

export function FileAttachmentList({
  files,
  agentId,
}: {
  files: ChatAttachment[];
  agentId?: string | null;
}) {
  if (!files || files.length === 0) return null;

  return (
    <div className="mb-2 flex flex-col gap-2">
      {files.map((file, idx) => (
        <MessageFileCard
          key={`${file.url}-${idx}`}
          url={file.url}
          filename={file.filename}
          agentId={agentId}
          workspacePath={file.workspacePath}
        />
      ))}
    </div>
  );
}

export function TurnUsageInfo({ message }: { message: ChatMessage }) {
  const { t } = useTranslation();
  const usage = message.usage;
  const unit = t("chatUsage.tokenUnit");
  const input = usage?.input_tokens;
  const cacheRead =
    typeof usage?.cache_read_tokens === "number" ? usage.cache_read_tokens : 0;
  const cacheWrite =
    typeof usage?.cache_write_tokens === "number"
      ? usage.cache_write_tokens
      : 0;
  let uncached =
    typeof usage?.uncached_input_tokens === "number"
      ? usage.uncached_input_tokens
      : typeof input === "number"
        ? Math.max(0, input - cacheRead - cacheWrite)
        : undefined;
  // Some samples store the full prompt as uncached and also report cache
  // reads. The card's uncached row is the remainder, matching the cache hit.
  if (
    typeof input === "number" &&
    typeof uncached === "number" &&
    uncached + cacheRead + cacheWrite > input
  ) {
    uncached = Math.max(0, input - cacheRead - cacheWrite);
  }
  const output = usage?.output_tokens;
  const total =
    typeof usage?.total_tokens === "number"
      ? usage.total_tokens
      : typeof input === "number" || typeof output === "number"
        ? (input ?? 0) + (output ?? 0)
        : undefined;
  const elapsed = formatElapsedSeconds(message.durationMs);
  const model = usageModelName(message);
  const rows: Array<{ label: string; value: string }> = [];
  if (model) {
    rows.push({ label: t("chatUsage.providerModel"), value: model });
  }
  if (typeof input === "number" && input > 0) {
    rows.push({
      label: t("chatUsage.cacheHit"),
      value: `${((cacheRead / input) * 100).toFixed(1)}%`,
    });
  }
  if (typeof uncached === "number") {
    rows.push({
      label: t("chatUsage.uncachedInput"),
      value: formatTokenCount(uncached, unit),
    });
  }
  if (typeof usage?.cache_read_tokens === "number") {
    rows.push({
      label: t("chatUsage.cacheRead"),
      value: formatTokenCount(cacheRead, unit),
    });
  }
  if (typeof output === "number") {
    rows.push({
      label: t("chatUsage.output"),
      value: formatTokenCount(output, unit),
    });
  }
  if (typeof usage?.decision_saved === "number" && usage.decision_saved > 0) {
    rows.push({
      label: t("chatUsage.decisionSaved"),
      value: formatTokenCount(usage.decision_saved, unit),
    });
  }
  if (elapsed) {
    rows.push({
      label: t("chatUsage.duration"),
      value: t("chatUsage.elapsed", { seconds: elapsed }),
    });
  }
  const title = t("chatUsage.turnDetails");
  const summary = [
    typeof total === "number" ? formatTokenCount(total, unit) : "",
    ...rows.map((row) => `${row.label} ${row.value}`),
  ]
    .filter(Boolean)
    .join(", ");

  return (
    <Popover
      trigger="click"
      placement="top"
      overlayPadding="none"
      overlayClassName="w-[17rem] max-w-[calc(100vw-2rem)]"
      content={
        <div className="px-3 py-2.5">
          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-1.5 text-xs font-medium text-popover-foreground">
              <Coins className="size-3 shrink-0" aria-hidden />
              <span>{title}</span>
            </div>
            {typeof total === "number" ? (
              <div className="shrink-0 text-xs font-medium tabular-nums text-popover-foreground">
                {formatTokenCount(total, unit)}
              </div>
            ) : null}
          </div>
          {rows.length > 0 ? (
            <dl className="mt-2 mb-0 grid grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-1 border-t border-border pt-2 text-xs leading-4">
              {rows.map((row) => (
                <div key={row.label} className="contents">
                  <dt className="text-muted-foreground">{row.label}</dt>
                  <dd className="text-right break-all text-popover-foreground tabular-nums">
                    {row.value}
                  </dd>
                </div>
              ))}
            </dl>
          ) : null}
        </div>
      }
    >
      <button
        type="button"
        className={cn(
          "inline-flex shrink-0 cursor-pointer items-center justify-center border-0 bg-transparent p-0",
          ASSISTANT_MSG_ACTION_BTN_CLASS,
        )}
        aria-label={`${title}: ${summary}`}
      >
        <Info className="size-3.5" aria-hidden />
      </button>
    </Popover>
  );
}

export function CopyButton({
  text,
  className,
  iconClassName = "size-3.5",
}: {
  text: string;
  className?: string;
  iconClassName?: string;
}) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);

  const handleCopy = useCallback(async () => {
    if (!text) return;
    const ok = await copyText(text);
    if (!ok) {
      antMessage.error(t("common.copyFailed"));
      return;
    }
    setCopied(true);
    antMessage.success(t("common.copied"));
    setTimeout(() => setCopied(false), 2000);
  }, [text, t]);

  return (
    <MessageAction
      className={className ?? USER_MSG_ACTION_BTN_CLASS}
      onClick={handleCopy}
      tooltip={t("common.copy", "复制")}
      label={t("common.copy", "复制")}
    >
      {copied ? (
        <Check className={iconClassName} />
      ) : (
        <Copy className={iconClassName} />
      )}
    </MessageAction>
  );
}

function canDockToolUi(
  registration: ToolRendererRegistration | null,
  parsed: ParsedToolOutput,
): boolean {
  if (parsed.octopUi) return true;
  return (
    registration != null &&
    registration.id !== "default" &&
    registration.pluginId !== "builtin"
  );
}

function toolUiDockLabel(
  toolData: NonNullable<ChatMessage["toolData"]>,
): string {
  return toolData.displayName?.trim() || toolData.name?.trim() || "Tool";
}

export function ToolDetailsInline({
  toolData,
  isStreaming,
  durationMs,
  onAcpPermissionSelect,
  hideMediaPreview = false,
  agentId = null,
  forceInline = false,
}: {
  toolData: NonNullable<ChatMessage["toolData"]>;
  isStreaming: boolean;
  durationMs?: number;
  onAcpPermissionSelect?: (message: string) => void;
  hideMediaPreview?: boolean;
  agentId?: string | null;
  /** When true, skip dock attach / placeholder (full renderer in side panel). */
  forceInline?: boolean;
}) {
  const { t } = useTranslation();
  const toolDock = useChatToolDock();
  // Plugin UIs load async after mount — bump forces resolve() to re-run.
  const rendererVersion = useToolRendererVersion();
  useToolPluginIndexVersion();
  const parsed = useMemo(
    () => parseOctopToolOutput(toolData.output),
    [toolData.output],
  );
  // Offloaded octop_ui payloads: explicit data wins; data_ref → artifact.
  const resolvedData = useMemo(
    () => resolvePluginUiData(parsed, toolData.artifact, toolData.output),
    [parsed, toolData.artifact, toolData.output],
  );
  const pluginId =
    toolData.pluginId ?? lookupPluginIdForTool(toolData.name) ?? "builtin";

  const registration = useMemo(
    () =>
      resolveToolRenderer({
        toolName: toolData.name,
        pluginId: pluginId === "builtin" ? null : pluginId,
        parsed,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- rendererVersion invalidates registry lookups
    [toolData.name, pluginId, parsed, rendererVersion],
  );

  const status: ToolRenderStatus = toolData.errorCode
    ? "error"
    : toolData.output !== undefined
      ? "done"
      : isStreaming
        ? "running"
        : "cancelled";

  let args: unknown = toolData.arguments;
  if (typeof toolData.arguments === "string") {
    try {
      args = JSON.parse(toolData.arguments);
    } catch {
      args = toolData.arguments;
    }
  }

  const props: ToolRenderProps = {
    pluginId: registration?.pluginId ?? pluginId,
    toolName: toolData.name ?? "",
    displayName: toolData.displayName,
    callId: toolData.callId,
    status,
    args,
    data: resolvedData,
    textFallback: parsed.text,
    host:
      registration && registration.pluginId !== "builtin"
        ? createPluginUiHost(registration.pluginId)
        : builtinPluginHost,
    output: toolData.output,
    durationMs,
    isStreaming,
    hideMediaPreview,
    onAcpPermissionSelect,
    agentId,
  };

  const dockable = canDockToolUi(registration ?? null, parsed);
  const callId = toolData.callId;
  const isDocked =
    !forceInline &&
    dockable &&
    !!callId &&
    (toolDock?.isToolUiDocked(callId) ?? false);

  const showDockButton =
    !forceInline && !isDocked && dockable && !!callId && !!toolDock;
  const { wrapRef, buttonStyle } = useToolUiDockButtonStyle(showDockButton, [
    toolData.output,
    registration?.id,
    rendererVersion,
  ]);

  const openInDock = useCallback(() => {
    if (!callId || !toolDock) return;
    toolDock.openToolUiPanel({
      callId,
      title: toolUiDockLabel(toolData),
      toolName: toolData.name,
    });
  }, [callId, toolData, toolDock]);

  const dockActions = showDockButton ? (
    <div
      className="pointer-events-none absolute z-2 opacity-0 transition-opacity duration-150 ease-[ease] group-hover/tool-wrap:pointer-events-auto group-hover/tool-wrap:opacity-100 group-focus-within/tool-wrap:pointer-events-auto group-focus-within/tool-wrap:opacity-100 [@media(hover:none)]:pointer-events-auto [@media(hover:none)]:opacity-100"
      style={buttonStyle}
    >
      <Tooltip title={t("chat.openToolUiInDock", "Open in side panel")}>
        <Button
          type="button"
          variant="outline"
          size="icon"
          className="size-7 bg-background/90 text-muted-foreground shadow-xs backdrop-blur-xs hover:border-primary/40 hover:text-primary"
          onClick={openInDock}
          aria-label={t("chat.openToolUiInDock", "Open in side panel")}
        >
          <PanelRight className="size-3.5" aria-hidden />
        </Button>
      </Tooltip>
    </div>
  ) : null;

  if (isDocked) {
    return (
      <Button
        type="button"
        variant="outline"
        className="h-auto max-w-full justify-start gap-2 rounded-lg border-dashed bg-muted/60 px-3 py-2 text-left text-muted-foreground hover:border-primary/40 hover:text-primary"
        onClick={() => toolDock?.focusToolUiPanel(callId!)}
        title={t("chat.toolUiDockedOpen", "Open side panel")}
      >
        <PanelRight className="size-4 shrink-0" aria-hidden />
        <span className="overflow-hidden text-ellipsis whitespace-nowrap text-sm font-medium text-foreground">
          {toolUiDockLabel(toolData)}
        </span>
        <span className="shrink-0 text-xs text-muted-foreground">
          {t("chat.toolUiDockedHint", "Moved to side panel")}
        </span>
      </Button>
    );
  }

  if (registration && registration.id !== "default") {
    const Comp = registration.component;
    return (
      <div
        ref={wrapRef}
        data-octop-tool-renderer=""
        className={TOOL_UI_RENDERER_WRAP_CLASS}
      >
        <ToolUiErrorBoundary propsForFallback={props}>
          <Comp {...props} />
        </ToolUiErrorBoundary>
        {dockActions}
      </div>
    );
  }

  // Structured plugin envelope without a loaded custom renderer — still show a card.
  if (parsed.octopUi) {
    const annotateMissingPlugin = remotePluginUiUnavailable({
      agentId,
      toolName: toolData.name,
      hasOctopUi: true,
    });
    return (
      <div
        ref={wrapRef}
        data-octop-tool-renderer=""
        className={TOOL_UI_RENDERER_WRAP_CLASS}
      >
        <BuiltinOctopUiFallback
          {...props}
          annotateMissingPlugin={annotateMissingPlugin}
        />
        {dockActions}
      </div>
    );
  }

  return (
    <div data-octop-tool-renderer="">
      <DefaultToolRenderer {...props} />
    </div>
  );
}
