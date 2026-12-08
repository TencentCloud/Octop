import { Image } from "@/ui";
import { cn, Spinner } from "@octop/ui";
import { X, FileText, Cpu } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useAuthImageSrc } from "../../../hooks/useAuthImageSrc";
import type { ChatAttachment } from "../hooks/useChat";
import type { KnowledgeBase } from "../../../api/modules/knowledgeBases";
import { KnowledgeBaseAvatar } from "../../KnowledgeBases/knowledgeIcons";
import {
  ConnectorFace,
  type ChatConnectorOption,
} from "./ConnectorPickerPopover";
import { inferKindFromNameAndMime } from "../utils/chatAttachments";
import { ChatMediaPlayer } from "./ChatMediaPlayer";
import ContextChip from "./ContextChip";
import {
  modelNameLabel,
  type ModelPickerOption,
} from "../../../utils/modelOptions";

const PREVIEW_BOX_CLASS =
  "octop-chip-in relative size-16 shrink-0 overflow-hidden rounded-md border border-border leading-none";
const PREVIEW_CARD_CLASS =
  "octop-chip-in relative flex max-w-[240px] min-w-0 items-center rounded-md border border-border bg-muted/50 py-3 pr-8 pl-3";
const REMOVE_BTN_CLASS =
  "absolute top-1 right-1 flex size-4 cursor-pointer items-center justify-center rounded-full border-0 bg-black/60 p-0 leading-none text-white transition-colors hover:bg-black/80";

interface ChatInputPreviewBarProps {
  attachments: ChatAttachment[];
  uploading: boolean;
  selectedConnectors: string[];
  selectedKnowledgeBaseIds: string[];
  selectedModel?: string | null;
  availableModels?: readonly ModelPickerOption[];
  availableConnectors?: ChatConnectorOption[];
  availableKnowledgeBases?: KnowledgeBase[];
  onRemoveAttachment: (index: number) => void;
  onConnectorsChange?: (names: string[]) => void;
  onKnowledgeBaseIdsChange?: (ids: string[]) => void;
  onModelChange?: (model: string | null) => void;
}

function ComposerImagePreview({
  url,
  alt,
  className,
}: {
  url: string;
  alt: string;
  className?: string;
}) {
  const { t } = useTranslation();
  const { src, loadState } = useAuthImageSrc(url, alt);

  if (loadState === "loading") {
    return (
      <div
        aria-hidden
        className={className ? `${className} bg-muted` : "bg-muted"}
      />
    );
  }

  if (loadState === "error" || !src) {
    return (
      <div
        className={cn(
          "flex items-center justify-center bg-destructive/10 p-1 text-center text-[10px] text-destructive",
          className,
        )}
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
      width={64}
      height={64}
      style={{ objectFit: "cover", display: "block" }}
      preview={{ mask: false }}
    />
  );
}

export default function ChatInputPreviewBar({
  attachments,
  uploading,
  selectedConnectors,
  selectedKnowledgeBaseIds,
  availableConnectors,
  availableKnowledgeBases,
  onRemoveAttachment,
  onConnectorsChange,
  onKnowledgeBaseIdsChange,
  selectedModel,
  availableModels,
  onModelChange,
}: ChatInputPreviewBarProps) {
  // Show the chip whenever a model is explicitly selected, mirroring how
  // connectors behave — not only when it differs from the
  // agent default (that was the old "override" behavior).
  const selectedModelValue = (selectedModel || "").trim();
  const showModelChip = selectedModelValue.length > 0 && !!onModelChange;

  const hasContent =
    attachments.length > 0 ||
    uploading ||
    selectedConnectors.length > 0 ||
    selectedKnowledgeBaseIds.length > 0 ||
    showModelChip;

  if (!hasContent) return null;

  const imageAttachments = attachments.filter(
    (attachment) =>
      inferKindFromNameAndMime(
        attachment.mediaType,
        attachment.filename,
        attachment.kind,
      ) === "image",
  );

  return (
    <div className="chat-thin-scrollbar flex shrink-0 gap-2 overflow-x-auto pt-2 pb-1">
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
                className={PREVIEW_BOX_CLASS}
              >
                <ComposerImagePreview
                  url={attachment.url}
                  alt={attachment.filename || "preview"}
                  className="block size-16 object-cover"
                />
                <button
                  className={REMOVE_BTN_CLASS}
                  onClick={() => onRemoveAttachment(idx)}
                  type="button"
                >
                  <X size={12} />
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
                  ? "octop-chip-in relative shrink-0 overflow-hidden rounded-md border border-border leading-none"
                  : PREVIEW_CARD_CLASS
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
                className={REMOVE_BTN_CLASS}
                onClick={() => onRemoveAttachment(idx)}
                type="button"
              >
                <X size={12} />
              </button>
            </div>
          );
        }
        return (
          <div key={`${attachment.url}-${idx}`} className={PREVIEW_CARD_CLASS}>
            <div className="flex min-w-0 items-center gap-2">
              <FileText
                size={14}
                className="shrink-0 text-muted-foreground"
              />
              <span className="block min-w-0 overflow-hidden text-ellipsis whitespace-nowrap text-xs text-foreground">
                {attachment.filename || attachment.url}
              </span>
            </div>
            <button
              className={REMOVE_BTN_CLASS}
              onClick={() => onRemoveAttachment(idx)}
              type="button"
            >
              <X size={12} />
            </button>
          </div>
        );
      })}
      {uploading && (
        <div className={PREVIEW_BOX_CLASS}>
          <div className="flex size-full items-center justify-center bg-muted">
            <Spinner className="size-5 text-primary" />
          </div>
        </div>
      )}
      {availableConnectors &&
        onConnectorsChange &&
        selectedConnectors.map((name) => {
          const c = availableConnectors.find((x) => x.mcp_server_name === name);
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
                onConnectorsChange(selectedConnectors.filter((n) => n !== name))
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
      {showModelChip && (
        <ContextChip
          variant="model"
          icon={<Cpu size={12} strokeWidth={2.2} aria-hidden />}
          label={modelNameLabel(selectedModelValue, availableModels)}
          onRemove={() => onModelChange?.(null)}
        />
      )}
    </div>
  );
}
