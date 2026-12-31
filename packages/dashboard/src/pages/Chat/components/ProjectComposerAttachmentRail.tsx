import { useImagePreview } from "@/components/ImagePreview/ImagePreviewContext";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  ClipboardType,
  FileArchive,
  FileCode2,
  FileSpreadsheet,
  FileText,
  Folder,
  X,
} from "lucide-react";
import { Spinner, Tooltip, cn } from "@octop/ui";
import { useTranslation } from "react-i18next";
import { useAuthImageSrc } from "@/hooks/useAuthImageSrc";
import type { KnowledgeBase } from "@/api/modules/knowledgeBases";
import { KnowledgeBaseAvatar } from "@/components/knowledgeIcons";
import { useChatFilePreview } from "../ChatFilePreviewContext";
import type { ChatAttachment } from "../hooks/useChat";
import {
  formatAttachmentSize,
  middleTruncateFilename,
} from "../utils/attachmentRules";
import { inferKindFromNameAndMime } from "../utils/chatAttachments";
import {
  ConnectorFace,
  type ChatConnectorOption,
} from "./ConnectorPickerPopover";
import { ChatMediaPlayer } from "./ChatMediaPlayer";
import ContextChip from "./ContextChip";
import { PastedTextPreviewModal } from "./PastedTextPreviewModal";

interface ProjectComposerAttachmentRailProps {
  agentId?: string | null;
  attachments: ChatAttachment[];
  uploading: boolean;
  selectedAttachmentId?: string | null;
  onSelectAttachment?: (id: string | null) => void;
  liveAnnouncement?: string;
  selectedConnectors: string[];
  selectedKnowledgeBaseIds: string[];
  availableConnectors?: ChatConnectorOption[];
  availableKnowledgeBases?: KnowledgeBase[];
  onRemoveAttachment: (indexOrId: number | string) => void;
  onPasteAsText?: (attachment: ChatAttachment) => void;
  onMarkUnavailable?: (id: string) => void;
  onFocusEditor?: () => void;
  onConnectorsChange?: (names: string[]) => void;
  onKnowledgeBaseIdsChange?: (ids: string[]) => void;
}

const IMAGE_TILE_BASE =
  "group/tile octop-chip-in relative max-h-28 max-w-56 min-h-14 min-w-14 shrink-0 overflow-hidden rounded-xl border bg-muted/40 leading-none transition-[border-color,box-shadow,background-color] outline-none";

const FILE_CARD_BASE =
  "group/tile octop-chip-in relative flex h-10 max-w-60 min-w-36 shrink-0 items-center gap-2 overflow-hidden rounded-xl border px-2 pr-7 transition-[border-color,box-shadow,background-color] outline-none";

const REMOVE_BTN_CLASS =
  "absolute top-1 right-1 flex size-4.5 cursor-pointer items-center justify-center rounded-full border-0 bg-black/60 p-0 text-white opacity-100 transition-opacity pointer-fine:opacity-0 hover:bg-black/80 group-hover/tile:opacity-100 group-focus-within/tile:opacity-100 focus-visible:opacity-100";

function fileExtLabel(filename?: string, mediaType?: string): string {
  const name = (filename || "").trim();
  const dot = name.lastIndexOf(".");
  if (dot > 0 && dot < name.length - 1) {
    return name.slice(dot + 1, dot + 9).toUpperCase();
  }
  const mime = (mediaType || "").split("/").pop();
  return mime ? mime.slice(0, 8).toUpperCase() : "FILE";
}

function fileIconFor(filename?: string, mediaType?: string) {
  const ext = fileExtLabel(filename, mediaType).toLowerCase();
  if (["zip", "tar", "gz", "7z", "rar"].includes(ext)) return FileArchive;
  if (["csv", "xlsx", "xls", "ods", "tsv"].includes(ext))
    return FileSpreadsheet;
  if (
    [
      "ts",
      "tsx",
      "js",
      "jsx",
      "py",
      "go",
      "rs",
      "java",
      "json",
      "yaml",
      "yml",
      "toml",
      "sh",
      "css",
      "html",
      "svg",
    ].includes(ext)
  ) {
    return FileCode2;
  }
  return FileText;
}

function useDelayedLoading(loading: boolean, delayMs = 200): boolean {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!loading) {
      setVisible(false);
      return;
    }
    const timer = window.setTimeout(() => setVisible(true), delayMs);
    return () => window.clearTimeout(timer);
  }, [loading, delayMs]);
  return visible;
}

function buildTooltipLines(
  attachment: ChatAttachment,
  t: ReturnType<typeof useTranslation>["t"],
): { line1: string; line2: string } {
  const name =
    attachment.filename || attachment.url || t("upload.attachment", "附件");
  const metaParts: string[] = [name];

  if (attachment.kind === "pasted_text") {
    const lines =
      attachment.lineCount ??
      (attachment.pastedText ? attachment.pastedText.split(/\r?\n/).length : 0);
    if (lines > 0) {
      metaParts.push(t("upload.pastedTextMeta", "{{lines}} 行", { lines }));
    }
  } else if (attachment.kind === "folder") {
    metaParts.push(t("upload.folderLabel", "文件夹"));
  }

  const sizeLabel = formatAttachmentSize(attachment.size);
  if (sizeLabel) metaParts.push(sizeLabel);

  if (attachment.width && attachment.height) {
    metaParts.push(`${attachment.width} × ${attachment.height}`);
  }

  let line2 = "";
  if (attachment.status === "error") {
    line2 = attachment.unavailable
      ? t(
          "upload.draftCopyMissing",
          "为这份草稿保存的副本已不在，请移除后重新添加",
        )
      : attachment.errorMessage || t("upload.cannotRead", "无法读取");
  } else if (attachment.status === "loading") {
    line2 = t("upload.reading", "正在读取…");
  } else if (attachment.deliveryMode === "image_fallback_file") {
    line2 =
      attachment.warningMessage ||
      t(
        "upload.delivery.fallbackFile",
        "当前模型不接受图片，会收到文件链接，可用它自己的工具打开",
      );
  } else if (attachment.deliveryMode === "image") {
    line2 = attachment.resizedTo
      ? t(
          "upload.delivery.imageResized",
          "以图片发送，已缩小到 {{w}} × {{h}}",
          {
            w: attachment.resizedTo.width,
            h: attachment.resizedTo.height,
          },
        )
      : t("upload.delivery.image", "以图片发送");
  } else if (attachment.deliveryMode === "inline_text") {
    line2 = t("upload.delivery.inlineText", "连同内容发送");
  } else if (attachment.deliveryMode === "appended_text") {
    line2 = t("upload.delivery.appendedText", "作为文本接在消息之后发送");
  } else if (attachment.deliveryMode === "folder_link") {
    line2 = t(
      "upload.delivery.folderLink",
      "以文件夹链接发送 · 智能体收到的是目录结构，而不是每个文件",
    );
  } else {
    line2 = t("upload.delivery.fileLink", "以文件链接发送");
  }

  return {
    line1: metaParts.join(" · "),
    line2,
  };
}

function AttachmentTooltipContent({
  attachment,
}: {
  attachment: ChatAttachment;
}) {
  const { t } = useTranslation();
  const { line1, line2 } = buildTooltipLines(attachment, t);
  return (
    <div className="flex max-w-72 flex-col gap-0.5 text-left text-xs leading-snug">
      <div className="font-medium break-all">{line1}</div>
      <div className="opacity-85">{line2}</div>
    </div>
  );
}

function RailImageThumb({
  attachment,
  label,
  onOpen,
  onMarkUnavailable,
}: {
  attachment: ChatAttachment;
  label: string;
  onOpen: (thumbnail: HTMLImageElement | null) => void;
  onMarkUnavailable?: (id: string) => void;
}) {
  const { t } = useTranslation();
  const localSrc = attachment.localPreviewUrl || "";
  const remoteUrl = localSrc ? "" : attachment.url;
  const { src: authSrc, loadState } = useAuthImageSrc(
    remoteUrl,
    attachment.filename || "preview",
  );
  const src = localSrc || authSrc;
  const showSpinner = useDelayedLoading(
    attachment.status === "loading" || (!localSrc && loadState === "loading"),
    200,
  );
  const markedRef = useRef(false);

  useEffect(() => {
    if (
      !localSrc &&
      attachment.url &&
      attachment.status === "ready" &&
      loadState === "error" &&
      attachment.id &&
      !markedRef.current
    ) {
      markedRef.current = true;
      onMarkUnavailable?.(attachment.id);
    }
  }, [
    attachment.id,
    attachment.status,
    attachment.url,
    loadState,
    localSrc,
    onMarkUnavailable,
  ]);

  if (attachment.status === "error") {
    return (
      <div
        className="flex h-16 w-28 flex-col items-center justify-center gap-1 bg-destructive/10 px-2 text-center text-[10px] text-destructive"
        role="img"
        aria-label={
          attachment.errorMessage || t("upload.cannotRead", "无法读取")
        }
      >
        <AlertCircle size={15} />
        <span className="truncate max-w-full">
          {attachment.unavailable
            ? t("upload.unavailable", "已不可用")
            : attachment.errorMessage || t("upload.cannotRead", "无法读取")}
        </span>
      </div>
    );
  }

  return (
    <div className="relative flex max-h-28 max-w-56 items-center justify-center overflow-hidden">
      {src ? (
        <button
          type="button"
          onClick={(event) => onOpen(event.currentTarget.querySelector("img"))}
          aria-label={label}
          className="block cursor-zoom-in focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
        >
          <img
            src={src}
            alt=""
            className="block h-auto w-auto max-h-28 max-w-56 object-contain"
          />
        </button>
      ) : (
        <div aria-hidden className="h-16 w-24 bg-muted/70" />
      )}

      {showSpinner && (
        <div
          data-testid="attachment-image-loading-overlay"
          className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/35"
        >
          <Spinner className="size-4 text-white" />
        </div>
      )}

      {attachment.warningMessage && (
        <span
          data-testid="attachment-warning-badge"
          title={attachment.warningMessage}
          className="pointer-events-none absolute bottom-1 left-1 flex size-4.5 items-center justify-center rounded-full bg-amber-500/95 text-white shadow-sm"
        >
          <AlertTriangle size={10} strokeWidth={2.5} />
        </span>
      )}
    </div>
  );
}

export function ProjectComposerAttachmentRail({
  agentId,
  attachments,
  uploading,
  selectedAttachmentId = null,
  onSelectAttachment,
  liveAnnouncement = "",
  selectedConnectors,
  selectedKnowledgeBaseIds,
  availableConnectors,
  availableKnowledgeBases,
  onRemoveAttachment,
  onPasteAsText,
  onMarkUnavailable,
  onFocusEditor,
  onConnectorsChange,
  onKnowledgeBaseIdsChange,
}: ProjectComposerAttachmentRailProps) {
  const { t } = useTranslation();
  const filePreview = useChatFilePreview();
  const imagePreview = useImagePreview();
  const itemRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const [previewPasted, setPreviewPasted] = useState<ChatAttachment | null>(
    null,
  );
  const [rovingIndex, setRovingIndex] = useState(0);

  const hasContent =
    attachments.length > 0 ||
    uploading ||
    selectedConnectors.length > 0 ||
    selectedKnowledgeBaseIds.length > 0;

  useEffect(() => {
    if (!selectedAttachmentId) return;
    const el = itemRefs.current.get(selectedAttachmentId);
    if (el && typeof el.scrollIntoView === "function") {
      el.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  }, [selectedAttachmentId]);

  useEffect(() => {
    if (rovingIndex >= attachments.length && attachments.length > 0) {
      setRovingIndex(attachments.length - 1);
    }
  }, [attachments.length, rovingIndex]);

  const openAttachmentPreview = useCallback(
    (attachment: ChatAttachment) => {
      if (attachment.status === "error") return;
      if (attachment.kind === "pasted_text") {
        setPreviewPasted(attachment);
        return;
      }
      if (
        (attachment.kind === "file" || attachment.kind === "folder") &&
        attachment.workspacePath &&
        filePreview
      ) {
        filePreview.openFilePreview(
          attachment.workspacePath,
          agentId ?? undefined,
        );
      }
    },
    [agentId, filePreview],
  );

  const handleItemKeyDown = useCallback(
    (e: React.KeyboardEvent, idx: number, attachment: ChatAttachment) => {
      if (e.key === "ArrowRight") {
        e.preventDefault();
        const nextIdx = Math.min(attachments.length - 1, idx + 1);
        setRovingIndex(nextIdx);
        const nextKey = attachments[nextIdx]?.id ?? `${nextIdx}`;
        onSelectAttachment?.(attachments[nextIdx]?.id ?? null);
        itemRefs.current.get(nextKey)?.focus();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        const prevIdx = Math.max(0, idx - 1);
        setRovingIndex(prevIdx);
        const prevKey = attachments[prevIdx]?.id ?? `${prevIdx}`;
        onSelectAttachment?.(attachments[prevIdx]?.id ?? null);
        itemRefs.current.get(prevKey)?.focus();
      } else if (e.key === "Home") {
        e.preventDefault();
        setRovingIndex(0);
        const firstKey = attachments[0]?.id ?? "0";
        onSelectAttachment?.(attachments[0]?.id ?? null);
        itemRefs.current.get(firstKey)?.focus();
      } else if (e.key === "End") {
        e.preventDefault();
        const lastIdx = attachments.length - 1;
        setRovingIndex(lastIdx);
        const lastKey = attachments[lastIdx]?.id ?? `${lastIdx}`;
        onSelectAttachment?.(attachments[lastIdx]?.id ?? null);
        itemRefs.current.get(lastKey)?.focus();
      } else if (e.key === "Backspace" || e.key === "Delete") {
        e.preventDefault();
        e.stopPropagation();
        const nextAfterRemove =
          attachments.length <= 1
            ? null
            : idx < attachments.length - 1
              ? attachments[idx + 1]
              : attachments[idx - 1];
        onRemoveAttachment(attachment.id ?? idx);
        if (!nextAfterRemove) {
          onFocusEditor?.();
        } else {
          const nextKey = nextAfterRemove.id ?? "";
          requestAnimationFrame(() => {
            if (nextKey) itemRefs.current.get(nextKey)?.focus();
          });
        }
      } else if (e.key === "Enter" || e.key === " ") {
        if (attachment.kind !== "image") {
          e.preventDefault();
          openAttachmentPreview(attachment);
        }
      }
    },
    [
      attachments,
      onFocusEditor,
      onRemoveAttachment,
      onSelectAttachment,
      openAttachmentPreview,
    ],
  );

  const isImage = (attachment: ChatAttachment) =>
    inferKindFromNameAndMime(
      attachment.mediaType,
      attachment.filename,
      attachment.kind,
    ) === "image";
  const imageAttachments = attachments.filter(isImage);

  const previewImage = (
    attachment: ChatAttachment,
    thumbnail: HTMLImageElement | null,
  ) => {
    const gallery = imageAttachments.flatMap((item, index) =>
      item.status !== "error" && (item.localPreviewUrl || item.url)
        ? [
            {
              item,
              image: {
                src: item.localPreviewUrl || item.url,
                name: t("chat.imagePreview.numbered", { number: index + 1 }),
                filename: item.filename,
                size:
                  item.resizedTo && item.localPreviewUrl
                    ? undefined
                    : item.size,
              },
            },
          ]
        : [],
    );
    const index = gallery.findIndex(({ item }) => item === attachment);
    if (index >= 0)
      imagePreview?.open(
        gallery.map(({ image }) => image),
        index,
        thumbnail,
      );
  };

  if (!hasContent && !liveAnnouncement) return null;

  return (
    <>
      <div
        role="status"
        aria-live="polite"
        data-testid="attachment-live-region"
        className="sr-only"
      >
        {liveAnnouncement}
      </div>

      {hasContent && (
        <div
          data-testid="project-attachment-rail"
          role="listbox"
          aria-label={t("upload.attachmentTray", "附件栏")}
          className="relative mb-1.5 flex max-h-42 flex-wrap items-start gap-2 overflow-y-auto pt-1 pb-1"
        >
          {attachments.map((attachment, idx) => {
            if (!isImage(attachment)) return null;
            const name = t("chat.imagePreview.numbered", {
              number: imageAttachments.indexOf(attachment) + 1,
            });
            const { line2 } = buildTooltipLines(attachment, t);
            const key = attachment.id || `${attachment.url}-${idx}`;
            const isSelected = Boolean(
              selectedAttachmentId && attachment.id === selectedAttachmentId,
            );
            const isError = attachment.status === "error";
            return (
              <Tooltip
                key={key}
                title={<AttachmentTooltipContent attachment={attachment} />}
                mouseEnterDelay={0.25}
              >
                <div
                  ref={(node) => {
                    if (node) itemRefs.current.set(key, node);
                    else itemRefs.current.delete(key);
                  }}
                  role="option"
                  aria-selected={isSelected}
                  tabIndex={idx === rovingIndex ? 0 : -1}
                  data-testid="attachment-image-card"
                  data-status={attachment.status ?? "ready"}
                  data-selected={isSelected ? "true" : undefined}
                  onFocus={() => setRovingIndex(idx)}
                  onKeyDown={(e) => {
                    if (
                      e.target === e.currentTarget &&
                      (e.key === "Enter" || e.key === " ")
                    ) {
                      e.preventDefault();
                      previewImage(
                        attachment,
                        e.currentTarget.querySelector("img"),
                      );
                      return;
                    }
                    handleItemKeyDown(e, idx, attachment);
                  }}
                  className={cn(
                    IMAGE_TILE_BASE,
                    isError
                      ? "border-destructive ring-1 ring-destructive/30"
                      : isSelected
                        ? "border-primary bg-primary/8 ring-2 ring-primary/25"
                        : "border-border/40 dark:border-white/6",
                  )}
                >
                  <RailImageThumb
                    attachment={attachment}
                    label={`${name}, ${line2}`}
                    onOpen={(thumbnail) => previewImage(attachment, thumbnail)}
                    onMarkUnavailable={onMarkUnavailable}
                  />
                  <button
                    type="button"
                    aria-label={t("chat.imagePreview.remove", { name })}
                    onClick={(e) => {
                      e.stopPropagation();
                      onRemoveAttachment(attachment.id ?? idx);
                      onFocusEditor?.();
                    }}
                    className={REMOVE_BTN_CLASS}
                  >
                    <X size={11} />
                  </button>
                </div>
              </Tooltip>
            );
          })}

          {attachments.map((attachment, idx) => {
            const kind = inferKindFromNameAndMime(
              attachment.mediaType,
              attachment.filename,
              attachment.kind,
            );
            if (kind === "image") return null;
            const key = attachment.id || `${attachment.url}-${idx}`;
            const isSelected = Boolean(
              selectedAttachmentId && attachment.id === selectedAttachmentId,
            );
            const isError = attachment.status === "error";
            const isLoading = attachment.status === "loading";

            if (kind === "video" || kind === "audio") {
              return (
                <div
                  key={key}
                  ref={(node) => {
                    if (node) itemRefs.current.set(key, node);
                    else itemRefs.current.delete(key);
                  }}
                  role="option"
                  aria-selected={isSelected}
                  tabIndex={idx === rovingIndex ? 0 : -1}
                  onFocus={() => setRovingIndex(idx)}
                  onKeyDown={(e) => handleItemKeyDown(e, idx, attachment)}
                  className={cn(
                    kind === "video"
                      ? "group/tile octop-chip-in relative shrink-0 overflow-hidden rounded-xl border leading-none"
                      : FILE_CARD_BASE,
                    isSelected
                      ? "border-primary bg-primary/8 ring-2 ring-primary/25"
                      : "border-border/40 dark:border-white/6",
                  )}
                >
                  <ChatMediaPlayer
                    url={attachment.url}
                    filename={attachment.filename}
                    workspacePath={attachment.workspacePath}
                    mediaType={attachment.mediaType}
                    kind={kind}
                    compact
                  />
                  <button
                    type="button"
                    aria-label={t("common.remove", "移除")}
                    onClick={() => onRemoveAttachment(attachment.id ?? idx)}
                    className={REMOVE_BTN_CLASS}
                  >
                    <X size={11} />
                  </button>
                </div>
              );
            }

            const IconComponent = isError
              ? AlertCircle
              : kind === "folder"
                ? Folder
                : kind === "pasted_text"
                  ? ClipboardType
                  : fileIconFor(attachment.filename, attachment.mediaType);

            const displayTitle = middleTruncateFilename(
              attachment.filename || attachment.url || "",
              24,
            );
            const subtitle = isLoading
              ? t("upload.reading", "正在读取…")
              : isError
                ? attachment.unavailable
                  ? t("upload.unavailable", "已不可用")
                  : attachment.errorMessage ||
                    t("upload.cannotRead", "无法读取")
                : kind === "folder"
                  ? attachment.fileCount && attachment.fileCount > 0
                    ? t("upload.folderCount", "文件夹 · {{count}} 项", {
                        count: attachment.fileCount,
                      })
                    : t("upload.folderLabel", "文件夹")
                  : kind === "pasted_text"
                    ? t("upload.pastedTextMeta", "{{lines}} 行", {
                        lines:
                          attachment.lineCount ??
                          attachment.pastedText?.split(/\r?\n/).length ??
                          0,
                      })
                    : formatAttachmentSize(attachment.size) ||
                      fileExtLabel(attachment.filename, attachment.mediaType);

            return (
              <Tooltip
                key={key}
                title={<AttachmentTooltipContent attachment={attachment} />}
                mouseEnterDelay={0.25}
              >
                <div
                  ref={(node) => {
                    if (node) itemRefs.current.set(key, node);
                    else itemRefs.current.delete(key);
                  }}
                  role="option"
                  aria-selected={isSelected}
                  tabIndex={idx === rovingIndex ? 0 : -1}
                  data-testid={
                    kind === "folder"
                      ? "attachment-folder-card"
                      : kind === "pasted_text"
                        ? "attachment-pasted-text-card"
                        : "attachment-file-card"
                  }
                  data-status={attachment.status ?? "ready"}
                  data-selected={isSelected ? "true" : undefined}
                  onFocus={() => setRovingIndex(idx)}
                  onKeyDown={(e) => handleItemKeyDown(e, idx, attachment)}
                  onClick={() => openAttachmentPreview(attachment)}
                  className={cn(
                    FILE_CARD_BASE,
                    "cursor-pointer",
                    isError
                      ? "border-destructive bg-destructive/5 text-destructive"
                      : isSelected
                        ? "border-primary bg-primary/8 ring-2 ring-primary/25"
                        : "border-border/40 bg-muted/45 hover:border-border/55 dark:border-white/6 dark:bg-white/4 dark:hover:border-white/10",
                  )}
                >
                  <span
                    className={cn(
                      "flex size-6 shrink-0 items-center justify-center rounded-md",
                      isError
                        ? "bg-destructive/15 text-destructive"
                        : kind === "folder"
                          ? "bg-amber-500/12 text-amber-600 dark:bg-amber-400/14 dark:text-amber-300"
                          : kind === "pasted_text"
                            ? "bg-violet-500/12 text-violet-600 dark:bg-violet-400/14 dark:text-violet-300"
                            : "bg-sky-500/12 text-sky-600 dark:bg-sky-400/14 dark:text-sky-300",
                    )}
                  >
                    {isLoading ? (
                      <Spinner className="size-3.5 text-primary" />
                    ) : (
                      <IconComponent size={13} strokeWidth={1.9} />
                    )}
                  </span>
                  <div className="flex min-w-0 flex-1 flex-col leading-tight">
                    <span
                      className={cn(
                        "truncate text-[11px] font-medium",
                        isError ? "text-destructive" : "text-foreground",
                      )}
                    >
                      {displayTitle}
                    </span>
                    <span
                      className={cn(
                        "truncate text-[10px]",
                        isError
                          ? "text-destructive/90"
                          : "text-muted-foreground",
                      )}
                    >
                      {subtitle}
                    </span>
                  </div>
                  <button
                    type="button"
                    aria-label={t("common.remove", "移除")}
                    onClick={(e) => {
                      e.stopPropagation();
                      onRemoveAttachment(attachment.id ?? idx);
                    }}
                    className={REMOVE_BTN_CLASS}
                  >
                    <X size={11} />
                  </button>
                </div>
              </Tooltip>
            );
          })}

          {availableConnectors &&
            onConnectorsChange &&
            selectedConnectors.map((name) => {
              const c = availableConnectors.find(
                (x) => x.mcp_server_name === name,
              );
              if (!c) return null;
              return (
                <ContextChip
                  key={name}
                  variant="connector"
                  icon={
                    <ConnectorFace
                      kind={c.kind}
                      avatarIcon={c.avatar_icon}
                      avatarUrl={c.avatar_url}
                      size={16}
                    />
                  }
                  label={c.label}
                  onRemove={() =>
                    onConnectorsChange(
                      selectedConnectors.filter((n) => n !== name),
                    )
                  }
                />
              );
            })}

          {availableKnowledgeBases &&
            onKnowledgeBaseIdsChange &&
            selectedKnowledgeBaseIds.map((id) => {
              const knowledgeBase = availableKnowledgeBases.find(
                (base) => base.id === id,
              );
              if (!knowledgeBase) return null;
              return (
                <ContextChip
                  key={id}
                  variant="knowledge"
                  icon={
                    <KnowledgeBaseAvatar
                      iconUrl={knowledgeBase.icon_url}
                      iconName={knowledgeBase.icon_name}
                      size={knowledgeBase.icon_url?.trim() ? 18 : 12}
                    />
                  }
                  label={knowledgeBase.name}
                  onRemove={() =>
                    onKnowledgeBaseIdsChange(
                      selectedKnowledgeBaseIds.filter(
                        (baseId) => baseId !== id,
                      ),
                    )
                  }
                />
              );
            })}
        </div>
      )}

      <PastedTextPreviewModal
        attachment={previewPasted}
        open={Boolean(previewPasted)}
        onClose={() => setPreviewPasted(null)}
        onPasteAsText={(att) => onPasteAsText?.(att)}
      />
    </>
  );
}
