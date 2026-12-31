import type { ReactNode } from "react";
import { Tooltip, cn } from "@octop/ui";
import { Folder } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { KnowledgeDocument } from "@/api/modules/knowledgeBases";
import {
  OctopCard,
  OctopCardChips,
  OctopCardFooter,
  OctopCardFooterRight,
  OctopCardFooterStart,
  OctopCardHeader,
  OctopCardHeaderActions,
  OctopCardHint,
  OctopCardIcon,
  OctopCardNameRow,
  OctopCardState,
  OctopCardTitleBlock,
  octopCardStyles,
} from "@/components/OctopCard";
import { formatBytes } from "@/utils/embeddingDownload";
import { fileTreeIconSpec } from "@/utils/fileTreeIcon";
import { formatServerDateTime } from "@/utils/formatMessageTime";
import type { KnowledgeBrowsingMode } from "./knowledgeBrowserState";
import {
  knowledgeBasename,
  shouldOpenKnowledgeFolder,
  summarizeKnowledgeFolder,
} from "./knowledgeFolder";
import {
  FOLDER_ICON_COLOR,
  documentStatusStyle,
  fileExtensionLabel,
} from "./knowledgeBasesShared";

const DOC_FACTS_CLASS =
  "mx-4 mt-2 flex min-w-0 flex-col gap-0.5 text-xs leading-5 text-muted-foreground";
const DOC_FACT_ROW_CLASS =
  "flex min-w-0 items-center gap-1.5 overflow-hidden whitespace-nowrap [&>span]:shrink-0";
const DOC_FACT_DOT_CLASS = "shrink-0 text-muted-foreground";
const DOC_FACT_TIME_CLASS =
  "ml-auto min-w-0 shrink overflow-hidden text-right text-ellipsis text-muted-foreground";
const DOC_EXCERPT_CLASS =
  "mx-4 mt-1 mb-3 line-clamp-2 h-11 max-h-11 min-h-11 overflow-hidden text-[13px] leading-5.5 wrap-break-word text-foreground/85";
const DOC_EXCERPT_EMPTY_CLASS = "text-muted-foreground";

export function DocumentPath({ path }: { path?: string }) {
  return path?.includes("/") ? (
    <span
      className="block truncate text-xs leading-4 text-muted-foreground"
      title={path}
    >
      {path}
    </span>
  ) : null;
}

interface KnowledgeDocumentCardProps {
  document: KnowledgeDocument;
  showPath?: boolean;
  legacyDocuments?: KnowledgeDocument[];
  timeZone: string;
  browsingMode: KnowledgeBrowsingMode;
  excerptsById: Record<string, string>;
  excerptLoadingIds: Set<string>;
  onOpenFolder: (folderPath: string) => void;
  renderEntryName: (
    document: KnowledgeDocument,
    nameClass?: string,
    options?: { extension?: boolean; rename?: boolean },
  ) => ReactNode;
  renderDocumentQuickActions: (
    document: KnowledgeDocument,
    slot?: "start" | "end" | "all",
  ) => ReactNode;
  renderDocumentMenu: (document: KnowledgeDocument) => ReactNode;
}

export function KnowledgeDocumentCard({
  document,
  showPath,
  legacyDocuments,
  timeZone,
  browsingMode,
  excerptsById,
  excerptLoadingIds,
  onOpenFolder,
  renderEntryName,
  renderDocumentQuickActions,
  renderDocumentMenu,
}: KnowledgeDocumentCardProps) {
  const { t, i18n } = useTranslation();
  const name = knowledgeBasename(document.path || document.filename);
  const updatedLabel = formatServerDateTime(document.updated_at, timeZone);

  if (document.is_dir) {
    const folderPath = document.path || document.filename;
    const summary =
      browsingMode === "legacy" && legacyDocuments
        ? summarizeKnowledgeFolder(document, legacyDocuments)
        : null;
    const folderUpdatedAt = summary ? summary.updatedAt : document.updated_at;
    const folderUpdatedLabel =
      folderUpdatedAt > 0
        ? formatServerDateTime(folderUpdatedAt, timeZone)
        : "";
    const previewItems = summary
      ? summary.previewNames.join(i18n.language?.startsWith("zh") ? "、" : ", ")
      : "";
    const previewText = !summary
      ? ""
      : summary.previewNames.length === 0
        ? ""
        : summary.moreCount > 0
          ? t("knowledgeBases.folderPreviewMore", {
              items: previewItems,
              count: summary.moreCount,
            })
          : t("knowledgeBases.folderPreviewItems", {
              items: previewItems,
            });
    return (
      <OctopCard
        clickable
        aria-label={name}
        data-kb-card-kind="folder"
        data-kb-entry-id={document.id}
        className="min-h-0 cursor-pointer"
        onClick={(event) => {
          if (!shouldOpenKnowledgeFolder(true, event)) return;
          onOpenFolder(folderPath);
        }}
      >
        <OctopCardHeader centered>
          <OctopCardIcon
            aria-hidden
            style={{
              color: FOLDER_ICON_COLOR,
              background: `${FOLDER_ICON_COLOR}14`,
            }}
          >
            <Folder size={22} strokeWidth={2} />
          </OctopCardIcon>
          <OctopCardTitleBlock>
            <OctopCardNameRow>
              {renderEntryName(document, octopCardStyles.name, {
                extension: false,
                rename: false,
              })}
              <OctopCardState
                style={{
                  color: FOLDER_ICON_COLOR,
                  background: `${FOLDER_ICON_COLOR}14`,
                }}
              >
                {t("knowledgeBases.folder")}
              </OctopCardState>
            </OctopCardNameRow>
          </OctopCardTitleBlock>
          <OctopCardHeaderActions data-kb-doc-actions="">
            {renderDocumentMenu(document)}
          </OctopCardHeaderActions>
        </OctopCardHeader>
        <div className={DOC_FACTS_CLASS}>
          <div className={DOC_FACT_ROW_CLASS}>
            {summary ? (
              <>
                <span>
                  {t("knowledgeBases.folderFileCount", {
                    count: summary.fileCount,
                  })}
                </span>
                {summary.subfolderCount > 0 ? (
                  <>
                    <span className={DOC_FACT_DOT_CLASS} aria-hidden>
                      ·
                    </span>
                    <span>
                      {t("knowledgeBases.folderSubfolderCount", {
                        count: summary.subfolderCount,
                      })}
                    </span>
                  </>
                ) : null}
              </>
            ) : (
              <span>{t("knowledgeBases.folder")}</span>
            )}
            {folderUpdatedLabel ? (
              <span className={DOC_FACT_TIME_CLASS} title={folderUpdatedLabel}>
                {folderUpdatedLabel}
              </span>
            ) : null}
          </div>
        </div>
        <p
          className={cn(
            DOC_EXCERPT_CLASS,
            (!summary || !previewText) && DOC_EXCERPT_EMPTY_CLASS,
          )}
          title={previewText || undefined}
        >
          {summary
            ? previewText || t("knowledgeBases.folderEmptyExcerpt")
            : t("knowledgeBases.folderCardHint")}
        </p>
        <OctopCardFooter>
          <OctopCardFooterStart>
            <OctopCardHint>
              {t("knowledgeBases.clickToOpenFolder")}
            </OctopCardHint>
          </OctopCardFooterStart>
        </OctopCardFooter>
      </OctopCard>
    );
  }

  const spec = fileTreeIconSpec(name);
  const FormatIcon = spec.Icon;
  const typeLabel = fileExtensionLabel(name) || t("knowledgeBases.file");
  const hasCachedExcerpt = Object.prototype.hasOwnProperty.call(
    excerptsById,
    document.id,
  );
  const excerpt =
    browsingMode === "v2"
      ? hasCachedExcerpt
        ? excerptsById[document.id]
        : ""
      : document.chunk_excerpt?.trim() || "";
  const isLoadingExcerpt =
    browsingMode === "v2" &&
    document.status === "ready" &&
    !hasCachedExcerpt &&
    excerptLoadingIds.has(document.id);

  return (
    <OctopCard
      data-kb-card-kind="file"
      data-kb-entry-id={document.id}
      className="min-h-0"
    >
      <OctopCardHeader centered>
        <Tooltip
          title={
            <span>
              {name}
              <br />
              {t("knowledgeBases.fileType")} {typeLabel}
            </span>
          }
        >
          <span className="inline-flex shrink-0">
            <OctopCardIcon
              style={{
                color: spec.color,
                background: `${spec.color}14`,
              }}
            >
              <FormatIcon size={22} strokeWidth={2} />
            </OctopCardIcon>
          </span>
        </Tooltip>
        <OctopCardTitleBlock>
          <OctopCardNameRow>
            {renderEntryName(document, octopCardStyles.name, {
              extension: false,
              rename: false,
            })}
            <Tooltip
              title={
                document.error_message ||
                t(`knowledgeBases.statuses.${document.status}`)
              }
            >
              <OctopCardState style={documentStatusStyle(document.status)}>
                {t(`knowledgeBases.statusesShort.${document.status}`)}
              </OctopCardState>
            </Tooltip>
          </OctopCardNameRow>
          {showPath && <DocumentPath path={document.path} />}
        </OctopCardTitleBlock>
        <OctopCardHeaderActions>
          {renderDocumentMenu(document)}
        </OctopCardHeaderActions>
      </OctopCardHeader>
      <div className={DOC_FACTS_CLASS}>
        <div className={DOC_FACT_ROW_CLASS}>
          <span>{formatBytes(document.byte_size)}</span>
          <span className={DOC_FACT_DOT_CLASS} aria-hidden>
            ·
          </span>
          <span>
            {t("knowledgeBases.chunkCount", {
              count: document.chunk_count,
            })}
          </span>
          <span className={DOC_FACT_TIME_CLASS} title={updatedLabel}>
            {updatedLabel}
          </span>
        </div>
      </div>
      <p
        className={cn(DOC_EXCERPT_CLASS, !excerpt && DOC_EXCERPT_EMPTY_CLASS)}
        title={excerpt || undefined}
      >
        {excerpt ||
          (isLoadingExcerpt
            ? t("knowledgeBases.excerptLoading")
            : t("knowledgeBases.chunkExcerptEmpty"))}
      </p>
      <OctopCardFooter>
        <OctopCardFooterStart>
          <OctopCardChips
            data-kb-doc-actions=""
            onClick={(event) => event.stopPropagation()}
          >
            {renderDocumentQuickActions(document, "start")}
          </OctopCardChips>
        </OctopCardFooterStart>
        <OctopCardFooterRight
          data-kb-doc-actions=""
          onClick={(event) => event.stopPropagation()}
        >
          {renderDocumentQuickActions(document, "end")}
        </OctopCardFooterRight>
      </OctopCardFooter>
    </OctopCard>
  );
}
