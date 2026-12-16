import { memo, useMemo, useState, useCallback, useRef, useEffect } from "react";
import { Image, Popover, Tooltip } from "@/ui";
import {
  Badge,
  Button,
  Message,
  MessageAction,
  MessageActions,
  MessageContent,
  MessageResponse,
  Textarea,
} from "@octop/ui";
import { message as antMessage } from "@/utils/message";

import Markdown from "../../../components/Markdown/LazyMarkdown";
import {
  Copy,
  Check,
  RotateCcw,
  Pencil,
  Undo2,
  Volume2,
  Settings,
  Coins,
  GitFork,
  Info,
  PanelRight,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { cn } from "@octop/ui";
import type { ChatAttachment, ChatMessage } from "../hooks/useChat";
import UserMessageComposerTags, {
  hasUserComposerTags,
  type ComposerTagLookups,
} from "./UserMessageComposerTags";
import { deriveMessageContent } from "../utils/messageContent";
import { formatElapsedSeconds } from "../utils/formatElapsedSeconds";
import { inferKindFromNameAndMime } from "../utils/chatAttachments";
import { ChatMediaPlayer } from "./ChatMediaPlayer";
import { useAuthImageSrc } from "../../../hooks/useAuthImageSrc";
import {
  agentAttachmentAccessUrl,
  isDataUrl,
  workspacePathFromAccessUrl,
} from "../../../utils/toolMediaBlocks";
import { isImeComposing } from "../../../utils/ime";
import { formatMessageTime } from "../../../utils/formatMessageTime";
import { copyText } from "../../../utils/copyText";
import { useServerTimezone } from "../../../hooks/useServerTimezone";
import { useVoiceOutputContext } from "../../../context/VoiceOutputContext";
import { prepareSpeechText } from "../../../utils/plainTextForSpeech";
import {
  chatStreamErrorAction,
  formatChatStreamError,
  isChatStreamError,
} from "../../../utils/chatStreamError";
import { MessageFileCard } from "./MessageFileCard";
import AskQuestionCard from "./AskQuestionCard";
import {
  ConnectorAuthAction,
  isConnectorAuthError,
} from "./ConnectorAuthAction";
import HitlApprovalCard from "./HitlApprovalCard";
import { managedRunnerId } from "../../Experts/components/ManagedAvatarMark";
import { incomingShareProps } from "../../../components/SharedResourceBadge";
import MessageSender, { ExpertMessageAvatar } from "./MessageSender";
import { useCurrentUser } from "../../../hooks/useCurrentUser";
import { useAgent } from "../../../context/AgentContext";
import {
  isTeamAgent,
  isTeamHostSpeaker as isTeamHostSpeakerId,
  resolveSpeakerFace,
} from "../../../utils/teamAgent";
import { rewritePeerSpeakerId } from "../../../utils/remoteExpert";
import { accountDisplayName } from "../utils/accountDisplayName";
import { ProfileAvatar } from "../../Admin/Users/ProfileAvatar";
import {
  extractAskQuestions,
  isAskHitl,
  type HitlDecisionHandler,
} from "../../../api/types/hitl";

const MESSAGE_BUBBLE_BASE_CLASS =
  "group/msg-bubble mb-6 grid w-full grid-cols-[var(--chat-msg-avatar-slot,48px)_minmax(0,var(--chat-column-max,960px))_var(--chat-msg-avatar-slot,48px)] items-start justify-center gap-x-[var(--chat-msg-gutter,0px)] group-[]/assistant-turn:mb-0 max-md:gap-x-[var(--chat-msg-gutter)]";
const ASSISTANT_BUBBLE_CLASS =
  "max-md:grid-cols-[var(--chat-msg-avatar-slot,44px)_minmax(0,1fr)] max-md:gap-x-[var(--chat-msg-gutter)] max-md:gap-y-0 max-md:has-[>[data-slot=avatar-col]]:gap-y-1.5";
const ASSISTANT_BUBBLE_CONTENT_CLASS =
  "col-start-2 min-w-0 max-w-full max-md:col-span-full max-md:w-full max-md:min-w-0 max-md:justify-self-stretch max-md:group-has-[>[data-slot=avatar-col]]/msg-bubble:row-start-2";
const MEDIA_LIST_CLASS = "mb-2 flex max-w-full flex-col gap-2";
const TOOL_UI_RENDERER_WRAP_CLASS =
  "group/tool-wrap relative box-border block w-full min-w-0 max-w-full";
const ERROR_RETRY_BTN_CLASS =
  "h-7 gap-1.5 border-primary/35 text-xs text-primary hover:bg-primary/10 hover:text-primary";
const ASSISTANT_MSG_ACTION_BTN_CLASS =
  "size-6 rounded-md text-muted-foreground opacity-100 hover:bg-accent hover:text-foreground max-md:size-7 [&_svg]:!size-[13px]";
const USER_MSG_ACTION_BTN_CLASS =
  "ml-0 size-6 rounded-md text-muted-foreground opacity-100 hover:bg-accent hover:text-foreground max-md:size-7 disabled:opacity-35 [&_svg]:!size-[13px]";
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
} from "../../../plugins/toolRenderers";
import { BuiltinOctopUiFallback } from "../../../plugins/toolRenderers/builtin/BuiltinOctopUiFallback";
import { ToolUiErrorBoundary } from "../../../plugins/toolRenderers/ToolUiErrorBoundary";
import { remotePluginUiUnavailable } from "../../../plugins/toolRenderers/remotePluginUi";
import {
  lookupPluginIdForTool,
  useToolPluginIndexVersion,
} from "../../../plugins/toolRenderers/toolPluginIndex";
import { useChatToolDock } from "../ChatToolDockContext";
import { useToolUiDockButtonStyle } from "../hooks/useToolUiDockButtonStyle";
import type { ParsedToolOutput } from "../../../plugins/toolRenderers/types";
import type { ToolRendererRegistration } from "../../../plugins/toolRenderers/types";

interface MessageBubbleProps {
  message: ChatMessage;
  agentId?: string | null;
  composerLookups?: ComposerTagLookups;
  onRegenerate?: (messageId: string) => void;
  /** Turn off streamed token usage then retry (invalid_request / MindIE). */
  onDisableStreamUsage?: () => Promise<boolean>;
  onEditUserMessage?: (messageId: string, newText: string) => void;
  onWithdrawSteer?: (messageId: string) => void;
  onForkAssistantMessage?: (messageId: string) => void;
  forkDisabled?: boolean;
  forkDisabledHint?: string;
  onHitlDecision?: HitlDecisionHandler;

  /** When true, the outer bubble uses reduced spacing (part of a group). */
  compact?: boolean;
  /** Position within an assistant group — controls border-radius & meta visibility. */
  groupPosition?: "first" | "middle" | "last" | "only";
  /** Assistant avatar. Hide when the turn already shows one on the process row. */
  showAvatar?: boolean;
  onRunShellCommand?: (code: string) => void;
  shellCommandDisabled?: boolean;
  shellCommandDisabledTitle?: string;
  /** Public transcripts hide this. It calls the signed-in voice API. */
  readAloud?: boolean;
}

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

function hasTurnUsage(message: ChatMessage): boolean {
  if (formatElapsedSeconds(message.durationMs)) return true;
  const usage = message.usage;
  if (!usage) return false;
  return (
    typeof usage.input_tokens === "number" ||
    typeof usage.output_tokens === "number" ||
    typeof usage.total_tokens === "number"
  );
}

function formatErrorDebugTags(errorInfo: ChatMessage["errorInfo"]): string[] {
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
  const resolvedUrl = useMemo(() => {
    if (url && !url.startsWith("workspace://")) return url;
    const path =
      workspacePath ||
      (url.startsWith("workspace://")
        ? url.slice("workspace://".length).replace(/^\/+/, "")
        : "") ||
      workspacePathFromAccessUrl(url);
    if (path && agentId) {
      return agentAttachmentAccessUrl(agentId, path, mediaType);
    }
    return url;
  }, [url, workspacePath, agentId, mediaType]);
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
    <Image
      key={`${src}-${idx}`}
      src={src}
      alt={filename || `image-${idx}`}
      className="max-h-[300px] max-w-[min(300px,80vw)] cursor-pointer rounded-[18px] object-contain shadow-[0_14px_28px_rgba(15,23,42,0.08)]"
      width="auto"
      style={{
        maxWidth: 300,
        maxHeight: 300,
        borderRadius: 8,
        objectFit: "contain",
      }}
      onError={handleError}
    />
  );
}

function ImageGallery({
  images,
  agentId,
}: {
  images: Array<{
    url: string;
    filename?: string;
    workspacePath?: string;
    mediaType?: string;
  }>;
  agentId?: string | null;
}) {
  if (!images || images.length === 0) return null;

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

function FileAttachmentList({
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

function TurnUsageInfo({ message }: { message: ChatMessage }) {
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

function CopyButton({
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
  onAcpPermissionSelect,
  hideMediaPreview = false,
  agentId = null,
  forceInline = false,
}: {
  toolData: NonNullable<ChatMessage["toolData"]>;
  isStreaming: boolean;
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
      className="pointer-events-none absolute z-[2] opacity-0 transition-opacity duration-150 ease-[ease] group-hover/tool-wrap:pointer-events-auto group-hover/tool-wrap:opacity-100 group-focus-within/tool-wrap:pointer-events-auto group-focus-within/tool-wrap:opacity-100 [@media(hover:none)]:pointer-events-auto [@media(hover:none)]:opacity-100"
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

function MessageBubble({
  message,
  agentId = null,
  composerLookups,
  onRegenerate,
  onDisableStreamUsage,
  onEditUserMessage,
  onWithdrawSteer,
  onForkAssistantMessage,
  forkDisabled,
  forkDisabledHint,
  onHitlDecision,
  compact,
  groupPosition = "only",
  showAvatar = true,
  onRunShellCommand,
  shellCommandDisabled,
  shellCommandDisabledTitle,
  readAloud = true,
}: MessageBubbleProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const serverTimezone = useServerTimezone();
  const user = useCurrentUser();
  const isOwnMessage =
    message.author == null ||
    (user != null && message.author.userId === user.id);
  const authorName = accountDisplayName(
    isOwnMessage
      ? user
      : {
          display_name: message.author?.displayName,
          username: message.author?.username,
        },
  );
  const userAvatarUrl = isOwnMessage
    ? user?.avatar_url
    : message.author?.avatarUrl;
  const userAvatarIcon = isOwnMessage
    ? user?.avatar_icon
    : message.author?.avatarIcon;
  const { agents, activeAgent } = useAgent();
  const isTeamRoom = isTeamAgent(activeAgent);
  const speakerId =
    rewritePeerSpeakerId(
      activeAgent?.agent_id,
      message.speakerAgentId || agentId,
    ) ||
    message.speakerAgentId ||
    agentId;
  const isTeamHostSpeaker = isTeamHostSpeakerId(
    isTeamRoom,
    speakerId,
    activeAgent?.agent_id,
  );
  const expert = useMemo(
    () =>
      resolveSpeakerFace(agents, activeAgent?.members, speakerId) ||
      (isTeamHostSpeaker || !isTeamRoom ? activeAgent : undefined),
    [speakerId, agents, activeAgent, isTeamHostSpeaker, isTeamRoom],
  );
  const shareFace = message.speakerFace;
  const faceName = expert?.name || shareFace?.name || undefined;
  const faceIconUrl = expert?.icon_url || shareFace?.iconUrl || undefined;
  const faceIconName = expert?.icon_name || shareFace?.iconName || undefined;
  const faceColor = expert?.color || shareFace?.color || undefined;
  const avatarTooltip = isTeamHostSpeaker
    ? t("chat.teamHostHover", {
        name: activeAgent?.name || faceName || "",
      })
    : faceName;
  const avatarProfileId = isTeamHostSpeaker
    ? activeAgent?.agent_id
    : speakerId || shareFace?.name;
  const userName = authorName || accountDisplayName(user);

  const [isEditing, setIsEditing] = useState(false);
  const [editText, setEditText] = useState(message.content);
  const editTextareaRef = useRef<HTMLTextAreaElement>(null);

  const { speakingId, speak } = useVoiceOutputContext();

  const handleEditSubmit = useCallback(() => {
    if (onEditUserMessage && editText.trim()) {
      onEditUserMessage(message.id, editText.trim());
    }
    setIsEditing(false);
  }, [onEditUserMessage, message.id, editText]);

  const handleEditCancel = useCallback(() => {
    setEditText(message.content);
    setIsEditing(false);
  }, [message.content]);

  // Grow the edit box with content so short/long messages both feel usable.
  useEffect(() => {
    if (!isEditing) return;
    const el = editTextareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(Math.max(el.scrollHeight, 120), 360)}px`;
  }, [isEditing, editText]);
  const showTurnUsage = hasTurnUsage(message);
  const errorDebugTags = useMemo(
    () => formatErrorDebugTags(message.errorInfo),
    [message.errorInfo],
  );

  const { textContent } = useMemo(
    () => deriveMessageContent(message),
    [message],
  );
  const speechText = useMemo(
    () => prepareSpeechText(textContent),
    [textContent],
  );

  if (message.hitlData) {
    const actions = message.hitlData.action_requests ?? [];
    const hitlStatus = message.hitlData.status ?? "pending";
    if (isAskHitl(actions)) {
      // Recoverable pending questions stay in ChatPage's composer dock.
      // Reconstructed history without pending_id stays in the transcript.
      if (hitlStatus === "pending" && message.hitlData.pending_id) return null;
      const questions = extractAskQuestions(actions);
      return (
        <div
          className={cn(
            MESSAGE_BUBBLE_BASE_CLASS,
            ASSISTANT_BUBBLE_CLASS,
            compact && "my-0",
          )}
        >
          <div className={ASSISTANT_BUBBLE_CONTENT_CLASS}>
            <AskQuestionCard questions={questions} status={hitlStatus} />
          </div>
        </div>
      );
    }
    return (
      <div
        className={cn(
          MESSAGE_BUBBLE_BASE_CLASS,
          ASSISTANT_BUBBLE_CLASS,
          compact && "my-0",
        )}
      >
        <div className={ASSISTANT_BUBBLE_CONTENT_CLASS}>
          <HitlApprovalCard
            actions={actions}
            status={hitlStatus}
            resolution={message.hitlData.resolution}
            pendingId={message.hitlData.pending_id}
            speakerName={
              isTeamRoom && !isTeamHostSpeaker ? expert?.name : undefined
            }
            onDecision={onHitlDecision}
          />
        </div>
      </div>
    );
  }

  const isUser = message.role === "user";
  const showUserComposerTags =
    isUser && !isEditing && hasUserComposerTags(message.composerContext);
  const isStreaming = message.status === "streaming";
  const hasToolData = !!message.toolData;
  const isError =
    message.status === "error" ||
    (!isUser && !hasToolData && isChatStreamError(textContent));
  const errorSource = isError
    ? message.errorInfo?.message?.trim() || textContent
    : textContent;
  const errorBodyText = isError
    ? formatChatStreamError(errorSource, t)
    : textContent;
  const errorAction = isError ? chatStreamErrorAction(errorSource) : null;
  const connectorAuthError =
    isError && isConnectorAuthError(message.errorInfo?.code, errorSource);
  const attachments = message.attachments || [];
  const imageAttachments = attachments.filter(
    (attachment) =>
      inferKindFromNameAndMime(
        attachment.mediaType,
        attachment.filename,
        attachment.kind,
      ) === "image",
  );
  const videoAttachments = attachments.filter(
    (attachment) =>
      inferKindFromNameAndMime(
        attachment.mediaType,
        attachment.filename,
        attachment.kind,
      ) === "video",
  );
  const audioAttachments = attachments.filter(
    (attachment) =>
      inferKindFromNameAndMime(
        attachment.mediaType,
        attachment.filename,
        attachment.kind,
      ) === "audio",
  );
  const fileAttachments = attachments.filter(
    (attachment) =>
      inferKindFromNameAndMime(
        attachment.mediaType,
        attachment.filename,
        attachment.kind,
      ) === "file",
  );
  const hasAttachments = attachments.length > 0;

  // Determine if this bubble is at the top/bottom of an assistant group
  const isLastInGroup = groupPosition === "last" || groupPosition === "only";

  // For skip-render checks: answer bubble only shows text and attachments.
  // An error still renders its box when the body is only a title.
  if (!isUser && !isError && !textContent && !hasAttachments) {
    return null;
  }

  if (
    !isUser &&
    !isError &&
    !hasAttachments &&
    textContent &&
    !textContent.trim()
  ) {
    return null;
  }

  const isGroupedAssistant =
    !isUser &&
    !isError &&
    (groupPosition === "first" ||
      groupPosition === "middle" ||
      groupPosition === "last");

  const showSender =
    (isUser || groupPosition === "first" || groupPosition === "only") &&
    (isUser || showAvatar);
  const senderAvatar = !showSender ? null : isUser ? (
    <Tooltip title={userName || undefined} mouseEnterDelay={0.35}>
      <MessageSender
        name={userName}
        avatar={
          <ProfileAvatar
            url={userAvatarUrl}
            icon={userAvatarIcon}
            kind="user"
            className="inline-flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-full select-none [&_img]:size-full [&_img]:object-cover [&_svg]:size-[18px]"
          />
        }
      />
    </Tooltip>
  ) : expert || shareFace || avatarProfileId ? (
    <ExpertMessageAvatar
      name={faceName || avatarProfileId}
      color={faceColor}
      iconName={faceIconName}
      iconUrl={faceIconUrl}
      tooltip={avatarTooltip}
      profileAgentId={avatarProfileId}
      managedRunner={managedRunnerId(expert)}
      {...incomingShareProps(expert)}
    />
  ) : null;

  return (
    <Message
      from={isUser ? "user" : "assistant"}
      className={cn(
        MESSAGE_BUBBLE_BASE_CLASS,
        isUser
          ? "animate-[chatFadeIn_0.25s_ease] max-md:grid-cols-[minmax(0,1fr)_var(--chat-msg-avatar-slot,44px)]"
          : ASSISTANT_BUBBLE_CLASS,
        showUserComposerTags && "gap-y-0",
        compact && "my-0",
      )}
    >
      {!isUser && senderAvatar ? (
        <div
          data-slot="avatar-col"
          className="col-start-1 flex min-w-0 justify-center justify-self-center max-md:col-start-1 max-md:row-start-1"
        >
          {senderAvatar}
        </div>
      ) : null}
      {showUserComposerTags ? (
        <UserMessageComposerTags
          context={message.composerContext}
          lookups={composerLookups}
        />
      ) : null}
      <MessageContent
        className={cn(
          "gap-0",
          isUser
            ? "col-start-2 min-w-0 max-w-[80%] justify-self-end max-md:col-start-1"
            : ASSISTANT_BUBBLE_CONTENT_CLASS,
          isError && "text-foreground",
          isUser && showUserComposerTags && "row-start-2",
        )}
      >
        {isUser ? (
          <div className="flex w-full items-start justify-end gap-1.5">
            <div className="flex flex-[0_1_auto] min-w-0 max-w-full flex-col items-end">
              {isEditing ? (
                <div className="box-border flex w-[min(560px,70vw)] min-w-[min(320px,100%)] max-w-full flex-col gap-2">
                  <Textarea
                    ref={editTextareaRef}
                    className="box-border max-h-[360px] min-h-[120px] w-full resize-y overflow-y-auto rounded-xl border-primary bg-background px-3.5 py-3 text-sm leading-relaxed text-foreground"
                    value={editText}
                    onChange={(e) => setEditText(e.target.value)}
                    autoFocus
                    rows={4}
                    onKeyDown={(e) => {
                      if (isImeComposing(e)) return;
                      if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault();
                        handleEditSubmit();
                      }
                      if (e.key === "Escape") handleEditCancel();
                    }}
                  />
                  <div className="flex justify-end gap-2">
                    <Button
                      size="sm"
                      variant="default"
                      onClick={handleEditSubmit}
                      type="button"
                    >
                      {t("common.save", "保存并重新发送")}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={handleEditCancel}
                      type="button"
                    >
                      {t("common.cancel", "取消")}
                    </Button>
                  </div>
                </div>
              ) : (
                <div
                  data-slot="bubble"
                  data-variant="muted"
                  data-align="end"
                  className="w-fit max-w-full min-w-0 overflow-hidden rounded-xl border border-transparent bg-muted px-3 py-2 text-sm leading-relaxed wrap-break-word whitespace-pre-wrap text-foreground"
                >
                  {imageAttachments.length > 0 && (
                    <ImageGallery images={imageAttachments} agentId={agentId} />
                  )}
                  {videoAttachments.length > 0 && (
                    <div className={MEDIA_LIST_CLASS}>
                      {videoAttachments.map((attachment, idx) => (
                        <ChatMediaPlayer
                          key={`${attachment.url}-${idx}`}
                          url={attachment.url}
                          filename={attachment.filename}
                          workspacePath={attachment.workspacePath}
                          mediaType={attachment.mediaType}
                          kind="video"
                          agentId={agentId}
                        />
                      ))}
                    </div>
                  )}
                  {audioAttachments.length > 0 && (
                    <div className={MEDIA_LIST_CLASS}>
                      {audioAttachments.map((attachment, idx) => (
                        <ChatMediaPlayer
                          key={`${attachment.url}-${idx}`}
                          url={attachment.url}
                          filename={attachment.filename}
                          workspacePath={attachment.workspacePath}
                          mediaType={attachment.mediaType}
                          kind="audio"
                          agentId={agentId}
                        />
                      ))}
                    </div>
                  )}
                  {fileAttachments.length > 0 && (
                    <FileAttachmentList
                      files={fileAttachments}
                      agentId={agentId}
                    />
                  )}
                  {message.content && <div>{message.content}</div>}
                </div>
              )}
            </div>
          </div>
        ) : (
          <>
            {isError ? (
              <div className="flex flex-col gap-2 rounded-xl border border-primary/35 bg-primary/5 px-3.5 py-3">
                <div className="flex items-center gap-1.5">
                  <span className="text-sm text-primary">⚠</span>
                  <span className="text-sm font-semibold text-primary">
                    {t("chat.errorOccurred", "出现错误")}
                  </span>
                </div>
                {errorBodyText && (
                  <div className="text-sm leading-relaxed break-words whitespace-pre-wrap text-foreground">
                    {errorBodyText}
                  </div>
                )}
                {errorDebugTags.length > 0 && (
                  <div className="mt-1 flex flex-wrap gap-1.5">
                    {errorDebugTags.map((tag) => (
                      <Badge
                        key={tag}
                        variant="outline"
                        className="rounded-full text-[10px] text-destructive select-text"
                      >
                        {tag}
                      </Badge>
                    ))}
                  </div>
                )}
                {(errorAction || onRegenerate || connectorAuthError) && (
                  <div className="flex flex-wrap gap-2 self-start">
                    {connectorAuthError ? (
                      <ConnectorAuthAction
                        details={message.errorInfo?.details}
                        onAuthorized={
                          onRegenerate
                            ? () => onRegenerate(message.id)
                            : undefined
                        }
                      />
                    ) : null}
                    {errorAction?.fix === "disable_stream_usage" &&
                    onDisableStreamUsage ? (
                      <Button
                        variant="outline"
                        size="sm"
                        className={ERROR_RETRY_BTN_CLASS}
                        onClick={() => {
                          void onDisableStreamUsage().then((ok) => {
                            if (ok) onRegenerate?.(message.id);
                          });
                        }}
                        type="button"
                      >
                        <RotateCcw className="size-3.5" />
                        {t(errorAction.labelKey)}
                      </Button>
                    ) : errorAction ? (
                      <Button
                        variant="outline"
                        size="sm"
                        className={ERROR_RETRY_BTN_CLASS}
                        onClick={() => navigate(errorAction.path)}
                        type="button"
                      >
                        <Settings className="size-3.5" />
                        {t(errorAction.labelKey)}
                      </Button>
                    ) : null}
                    {onRegenerate && (
                      <Button
                        variant="outline"
                        size="sm"
                        className={ERROR_RETRY_BTN_CLASS}
                        onClick={() => onRegenerate(message.id)}
                        type="button"
                      >
                        <RotateCcw className="size-3.5" />
                        {t("chat.retry", "重试")}
                      </Button>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <div
                className={cn(
                  "chat-assistant-text relative overflow-visible rounded-none border-0 bg-transparent px-0 py-0 text-sm leading-relaxed break-words text-foreground shadow-none",
                  isGroupedAssistant && "px-0 py-0.5",
                )}
              >
                {imageAttachments.length > 0 && (
                  <ImageGallery images={imageAttachments} agentId={agentId} />
                )}
                {videoAttachments.length > 0 && (
                  <div className={MEDIA_LIST_CLASS}>
                    {videoAttachments.map((attachment, idx) => (
                      <ChatMediaPlayer
                        key={`${attachment.url}-${idx}`}
                        url={attachment.url}
                        filename={attachment.filename}
                        workspacePath={attachment.workspacePath}
                        mediaType={attachment.mediaType}
                        kind="video"
                        agentId={agentId}
                      />
                    ))}
                  </div>
                )}
                {audioAttachments.length > 0 && (
                  <div className={MEDIA_LIST_CLASS}>
                    {audioAttachments.map((attachment, idx) => (
                      <ChatMediaPlayer
                        key={`${attachment.url}-${idx}`}
                        url={attachment.url}
                        filename={attachment.filename}
                        workspacePath={attachment.workspacePath}
                        mediaType={attachment.mediaType}
                        kind="audio"
                        agentId={agentId}
                      />
                    ))}
                  </div>
                )}
                {fileAttachments.length > 0 && (
                  <FileAttachmentList
                    files={fileAttachments}
                    agentId={agentId}
                  />
                )}
                {textContent && (
                  <MessageResponse>
                    <Markdown
                      content={textContent}
                      isStreaming={isStreaming}
                      onRunShellCommand={onRunShellCommand}
                      shellCommandDisabled={shellCommandDisabled}
                      shellCommandDisabledTitle={shellCommandDisabledTitle}
                    />
                  </MessageResponse>
                )}
              </div>
            )}
          </>
        )}
        {/* Meta row: last-in-group only. Timestamp shows on message hover.
            User time sits left of copy/edit; assistant time sits right of the icons. */}
        {isLastInGroup &&
          !hasToolData &&
          (message.timestamp > 0 ||
            showTurnUsage ||
            (isUser &&
              !isEditing &&
              Boolean(
                message.content || onEditUserMessage || message.steerPending,
              ))) && (
            <div
              className={cn(
                "mt-1.5 flex w-full max-w-full min-w-0 flex-wrap items-center gap-2 px-0 py-0 text-xs font-medium text-muted-foreground opacity-[0.72] transition-[opacity,color] duration-200 group-hover/msg-bubble:opacity-95 group-focus-within/msg-bubble:opacity-95",
                isUser && "flex-nowrap justify-end",
              )}
            >
              {isUser && message.timestamp > 0 && (
                <span className="hidden whitespace-nowrap select-none group-hover/msg-bubble:inline group-focus-within/msg-bubble:inline max-md:inline">
                  {formatMessageTime(message.timestamp, serverTimezone)}
                </span>
              )}
              {isUser &&
                !isEditing &&
                (message.content ||
                  onEditUserMessage ||
                  message.steerPending) && (
                  <MessageActions
                    className="m-0 flex items-center justify-end gap-1 p-0"
                    role="group"
                  >
                    {message.content ? (
                      <CopyButton text={message.content} />
                    ) : null}
                    {onWithdrawSteer && message.steerPending ? (
                      <MessageAction
                        className={USER_MSG_ACTION_BTN_CLASS}
                        onClick={() => onWithdrawSteer(message.id)}
                        tooltip={t("chat.steer.withdraw")}
                        label={t("chat.steer.withdraw")}
                      >
                        <Undo2 size={13} />
                      </MessageAction>
                    ) : null}
                    {onEditUserMessage ? (
                      <MessageAction
                        className={USER_MSG_ACTION_BTN_CLASS}
                        onClick={() => {
                          setEditText(message.content);
                          setIsEditing(true);
                        }}
                        tooltip={t("common.edit")}
                        label={t("common.edit")}
                      >
                        <Pencil size={13} />
                      </MessageAction>
                    ) : null}
                  </MessageActions>
                )}
              {!isUser && message.timestamp > 0 && (
                <div className="mt-0 flex max-w-full min-w-0 items-center gap-0.5 px-0 text-xs font-medium text-muted-foreground select-none">
                  {!isStreaming && textContent && (
                    <CopyButton
                      text={textContent}
                      className={ASSISTANT_MSG_ACTION_BTN_CLASS}
                      iconClassName="size-3.5"
                    />
                  )}
                  {!isUser && !isStreaming && readAloud && speechText && (
                    <MessageAction
                      className={cn(
                        ASSISTANT_MSG_ACTION_BTN_CLASS,
                        speakingId === message.id &&
                          "!border-primary !text-primary !opacity-100",
                      )}
                      onClick={(e) => {
                        e.stopPropagation();
                        speak(message.id, textContent);
                      }}
                      tooltip={t("voice.readAloud", "朗读")}
                    >
                      <Volume2 className="size-3.5" />
                    </MessageAction>
                  )}
                  {!isUser && !isStreaming && onRegenerate && (
                    <MessageAction
                      className={ASSISTANT_MSG_ACTION_BTN_CLASS}
                      onClick={() => onRegenerate(message.id)}
                      tooltip={t("chat.regenerate", "重新生成")}
                    >
                      <RotateCcw className="size-3.5" />
                    </MessageAction>
                  )}
                  {!isUser && !isStreaming && onForkAssistantMessage && (
                    <MessageAction
                      className={ASSISTANT_MSG_ACTION_BTN_CLASS}
                      onClick={() => onForkAssistantMessage(message.id)}
                      disabled={forkDisabled}
                      tooltip={
                        forkDisabled && forkDisabledHint
                          ? forkDisabledHint
                          : t("chat.forkFromHere")
                      }
                      label={t("chat.forkFromHere")}
                    >
                      <GitFork className="size-3.5" />
                    </MessageAction>
                  )}
                  {showTurnUsage && <TurnUsageInfo message={message} />}
                  <span className="hidden whitespace-nowrap group-hover/msg-bubble:inline group-focus-within/msg-bubble:inline max-md:inline">
                    {formatMessageTime(message.timestamp, serverTimezone)}
                  </span>
                </div>
              )}
              {!(message.timestamp > 0) && showTurnUsage && (
                <TurnUsageInfo message={message} />
              )}
            </div>
          )}
      </MessageContent>
      {isUser && senderAvatar ? (
        <div
          data-slot="avatar-col"
          className={cn(
            "col-start-3 flex min-w-0 justify-center justify-self-center max-md:col-start-2",
            showUserComposerTags && "row-start-2",
          )}
        >
          {senderAvatar}
        </div>
      ) : null}
    </Message>
  );
}

export default memo(MessageBubble);
