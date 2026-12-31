import { useCallback, useEffect, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  FileArchive,
  FileCode2,
  FileSpreadsheet,
  FileText,
  X,
} from "lucide-react";
import { Image, Spinner, cn } from "@octop/ui";
import { useTranslation } from "react-i18next";
import { useAuthImageSrc } from "@/hooks/useAuthImageSrc";
import type { KnowledgeBase } from "@/api/modules/knowledgeBases";
import { KnowledgeBaseAvatar } from "@/components/knowledgeIcons";
import type { ChatAttachment } from "../hooks/useChat";
import { inferKindFromNameAndMime } from "../utils/chatAttachments";
import {
  ConnectorFace,
  type ChatConnectorOption,
} from "./ConnectorPickerPopover";
import { ChatMediaPlayer } from "./ChatMediaPlayer";
import ContextChip from "./ContextChip";

interface ProjectComposerAttachmentRailProps {
  attachments: ChatAttachment[];
  uploading: boolean;
  selectedConnectors: string[];
  selectedKnowledgeBaseIds: string[];
  availableConnectors?: ChatConnectorOption[];
  availableKnowledgeBases?: KnowledgeBase[];
  onRemoveAttachment: (index: number) => void;
  onConnectorsChange?: (names: string[]) => void;
  onKnowledgeBaseIdsChange?: (ids: string[]) => void;
}

const IMAGE_TILE_CLASS =
  "group/tile octop-chip-in relative size-15 shrink-0 overflow-hidden rounded-xl border border-border/40 bg-muted/40 leading-none dark:border-white/6";

const FILE_CARD_CLASS =
  "group/tile octop-chip-in relative flex h-15 max-w-60 min-w-44 shrink-0 items-center gap-2.5 overflow-hidden rounded-xl border border-border/40 bg-muted/45 px-2.5 pr-7 transition-colors hover:border-border/55 dark:border-white/6 dark:bg-white/4 dark:hover:border-white/10";

const REMOVE_BTN_CLASS =
  "absolute top-1 right-1 flex size-4.5 cursor-pointer items-center justify-center rounded-full border-0 bg-black/60 p-0 text-white opacity-0 transition-opacity hover:bg-black/80 group-hover/tile:opacity-100 focus-visible:opacity-100";

const PAGING_BTN_CLASS =
  "absolute top-1/2 z-10 flex size-6 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full border border-border/45 bg-popover/95 text-foreground shadow-sm transition-opacity hover:bg-accent dark:border-white/8 dark:bg-zinc-900/95";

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
    ].includes(ext)
  ) {
    return FileCode2;
  }
  return FileText;
}

function RailImageThumb({ url, alt }: { url: string; alt: string }) {
  const { t } = useTranslation();
  const { src, loadState } = useAuthImageSrc(url, alt);

  if (loadState === "loading") {
    return <div aria-hidden className="size-15 animate-pulse bg-muted/70" />;
  }
  if (loadState === "error" || !src) {
    return (
      <div
        className="flex size-15 items-center justify-center bg-destructive/10 p-1 text-center text-[10px] text-destructive"
        role="img"
        aria-label={alt || t("chat.imageLoadFailed")}
      >
        {t("chat.imageLoadFailed")}
      </div>
    );
  }
  return (
    <Image
      src={src}
      alt={alt}
      width={60}
      height={60}
      style={{ objectFit: "cover", display: "block" }}
      preview={{ mask: false }}
    />
  );
}

export function ProjectComposerAttachmentRail({
  attachments,
  uploading,
  selectedConnectors,
  selectedKnowledgeBaseIds,
  availableConnectors,
  availableKnowledgeBases,
  onRemoveAttachment,
  onConnectorsChange,
  onKnowledgeBaseIdsChange,
}: ProjectComposerAttachmentRailProps) {
  const { t } = useTranslation();
  const railRef = useRef<HTMLDivElement>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const hasContent =
    attachments.length > 0 ||
    uploading ||
    selectedConnectors.length > 0 ||
    selectedKnowledgeBaseIds.length > 0;

  const updateScrollState = useCallback(() => {
    const el = railRef.current;
    if (!el) return;
    setCanScrollLeft(el.scrollLeft > 2);
    setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 2);
  }, []);

  useEffect(() => {
    if (!hasContent) return;
    const el = railRef.current;
    if (!el) return;
    updateScrollState();

    const ro =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(updateScrollState)
        : null;
    ro?.observe(el);

    const onWheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      if (el.scrollWidth <= el.clientWidth + 2) return;
      e.preventDefault();
      el.scrollLeft += e.deltaY;
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    el.addEventListener("scroll", updateScrollState, { passive: true });
    return () => {
      ro?.disconnect();
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("scroll", updateScrollState);
    };
  }, [hasContent, attachments.length, uploading, updateScrollState]);

  if (!hasContent) return null;

  const pageBy = (dir: -1 | 1) => {
    const el = railRef.current;
    if (!el) return;
    el.scrollBy({
      left: dir * Math.max(180, el.clientWidth * 0.7),
      behavior: "smooth",
    });
  };

  const imageAttachments = attachments.filter(
    (a) =>
      inferKindFromNameAndMime(a.mediaType, a.filename, a.kind) === "image",
  );

  return (
    <div
      data-testid="project-attachment-rail"
      className="relative mb-1.5 flex items-center"
    >
      {canScrollLeft && (
        <button
          type="button"
          aria-label={t("common.previous", "向左滚动")}
          onClick={() => pageBy(-1)}
          className={cn(PAGING_BTN_CLASS, "left-0")}
        >
          <ChevronLeft size={13} />
        </button>
      )}

      <div
        ref={railRef}
        className="flex min-w-0 flex-1 items-center gap-2 overflow-x-auto pt-1 pb-1 scrollbar-none [&::-webkit-scrollbar]:hidden"
      >
        {imageAttachments.length > 0 ? (
          <Image.PreviewGroup>
            {attachments.map((attachment, idx) =>
              inferKindFromNameAndMime(
                attachment.mediaType,
                attachment.filename,
                attachment.kind,
              ) === "image" ? (
                <div
                  key={`${attachment.url}-${idx}`}
                  className={IMAGE_TILE_CLASS}
                >
                  <RailImageThumb
                    url={attachment.url}
                    alt={attachment.filename || "preview"}
                  />
                  <button
                    type="button"
                    aria-label={t("common.remove", "移除")}
                    onClick={() => onRemoveAttachment(idx)}
                    className={REMOVE_BTN_CLASS}
                  >
                    <X size={11} />
                  </button>
                </div>
              ) : null,
            )}
          </Image.PreviewGroup>
        ) : null}

        {attachments.map((attachment, idx) => {
          const kind = inferKindFromNameAndMime(
            attachment.mediaType,
            attachment.filename,
            attachment.kind,
          );
          if (kind === "image") return null;
          if (kind === "video" || kind === "audio") {
            return (
              <div
                key={`${attachment.url}-${idx}`}
                className={
                  kind === "video"
                    ? "group/tile octop-chip-in relative shrink-0 overflow-hidden rounded-xl border border-border/40 leading-none dark:border-white/6"
                    : FILE_CARD_CLASS
                }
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
                  onClick={() => onRemoveAttachment(idx)}
                  className={REMOVE_BTN_CLASS}
                >
                  <X size={11} />
                </button>
              </div>
            );
          }
          const FileIcon = fileIconFor(
            attachment.filename,
            attachment.mediaType,
          );
          const ext = fileExtLabel(attachment.filename, attachment.mediaType);
          return (
            <div key={`${attachment.url}-${idx}`} className={FILE_CARD_CLASS}>
              <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-sky-500/12 text-sky-600 dark:bg-sky-400/14 dark:text-sky-300">
                <FileIcon size={15} strokeWidth={1.9} />
              </span>
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="truncate text-xs font-medium text-foreground">
                  {attachment.filename || attachment.url}
                </span>
                <span className="truncate text-[10px] tracking-wide text-muted-foreground">
                  {ext}
                </span>
              </div>
              <button
                type="button"
                aria-label={t("common.remove", "移除")}
                onClick={() => onRemoveAttachment(idx)}
                className={REMOVE_BTN_CLASS}
              >
                <X size={11} />
              </button>
            </div>
          );
        })}

        {uploading && (
          <div className={FILE_CARD_CLASS} data-testid="project-uploading-card">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted/70">
              <Spinner className="size-4 text-primary" />
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="truncate text-xs font-medium text-foreground">
                {t("upload.uploading", "正在上传…")}
              </span>
              <div className="h-1 w-full overflow-hidden rounded-full bg-muted">
                <div className="h-full w-2/5 animate-pulse rounded-full bg-primary/70" />
              </div>
            </div>
          </div>
        )}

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
                    selectedKnowledgeBaseIds.filter((baseId) => baseId !== id),
                  )
                }
              />
            );
          })}
      </div>

      {canScrollRight && (
        <button
          type="button"
          aria-label={t("common.next", "向右滚动")}
          onClick={() => pageBy(1)}
          className={cn(PAGING_BTN_CLASS, "right-0")}
        >
          <ChevronRight size={13} />
        </button>
      )}
    </div>
  );
}
