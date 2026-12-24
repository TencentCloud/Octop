import type { KnowledgeBasesPageModel } from "./useKnowledgeBasesPage";
import {
  Alert,
  Empty,
  Progress,
  Tag,
  Tooltip,
  Tree,
  Typography,
  cn,
} from "@octop/ui";
import { ResizableTable } from "@/components/ResizableTable";
import { useTranslation } from "react-i18next";
import {
  ChevronLeft,
  ChevronRight,
  FilePlus,
  FileUp,
  Folder,
} from "lucide-react";
import {
  OctopCard,
  OctopCardChips,
  OctopCardFooter,
  OctopCardFooterRight,
  OctopCardFooterStart,
  OctopCardGrid,
  OctopCardHeader,
  OctopCardHeaderActions,
  OctopCardHint,
  OctopCardIcon,
  OctopCardNameRow,
  OctopCardState,
  OctopCardTitleBlock,
  octopCardStyles,
} from "@/components/OctopCard";
import { OctopEmptyMascot } from "@/components/EmptyState";
import StreamSetupGuide from "@/components/StreamSetupGuide/StreamSetupGuide";
import { formatBytes } from "@/utils/embeddingDownload";
import { fileTreeIconSpec } from "@/utils/fileTreeIcon";
import { formatServerDateTime } from "@/utils/formatMessageTime";
import { GRID_COUNT_CLASS } from "../Agent/Skills/skillStyles";
import {
  KNOWLEDGE_DOC_TREE_ROOT,
  knowledgeBasename,
  shouldOpenKnowledgeFolder,
  summarizeKnowledgeFolder,
} from "./knowledgeFolder";
import {
  type DocTreeNode,
  DocumentFormatIcon,
  FOLDER_ICON_COLOR,
  TABLE_ACTIONS_CLASS,
  TABLE_FILENAME_CLASS,
  documentStatusColor,
  documentStatusStyle,
  fileExtensionLabel,
} from "./knowledgeBasesShared";

export function KnowledgeBaseDocuments({
  kbPage,
}: {
  kbPage: KnowledgeBasesPageModel;
}) {
  const { i18n } = useTranslation();
  const {
    canWriteSelected,
    capability,
    currentFolder,
    docTreeCollapsed,
    docTreeData,
    docTreeExpanded,
    docTreeWidth,
    documentCap,
    documents,
    fileCount,
    folderEntries,
    isAtDocumentLimit,
    isMobile,
    limits,
    onDocTreeResizeStart,
    openCreateTextDocument,
    openDocumentPreview,
    renderDocumentMenu,
    renderDocumentQuickActions,
    renderEntryName,
    setCurrentFolder,
    setDocTreeExpanded,
    showDocsCards,
    t,
    timeZone,
    toggleDocTree,
    uploadBusy,
    uploadRef,
    uploadState,
    uploadingThisBase,
  } = kbPage;
  return (
    <>
      <div className="m-0 mb-2 flex min-w-0 shrink-0 flex-nowrap items-center justify-between gap-x-4 gap-y-3">
        <span className={cn(GRID_COUNT_CLASS, "shrink-0 whitespace-nowrap")}>
          {documentCap === null
            ? t("knowledgeBases.documentCount", {
                count: fileCount,
              })
            : t("knowledgeBases.documentLimit", {
                count: fileCount,
                max: documentCap,
              })}
        </span>
        {canWriteSelected ? (
          <Typography.Text
            type="secondary"
            className="m-0 ml-auto block min-w-0 flex-auto text-right text-xs leading-normal"
            ellipsis={{ tooltip: true }}
          >
            {t(
              capability?.ocr?.usable
                ? "knowledgeBases.uploadHintOcr"
                : "knowledgeBases.uploadHint",
              {
                sizeMb: Math.round(limits.max_document_bytes / (1024 * 1024)),
              },
            )}
          </Typography.Text>
        ) : null}
      </div>
      <div
        className={cn(
          "flex min-h-0 min-w-0 flex-1 overflow-hidden",
          !isMobile && "rounded-lg border border-border bg-background",
        )}
      >
        {!isMobile && !docTreeCollapsed ? (
          <aside
            className="flex min-h-0 shrink-0 flex-col overflow-hidden bg-[color-mix(in_srgb,var(--muted)_88%,var(--card))]"
            style={{ width: docTreeWidth }}
            aria-label={t("knowledgeBases.docTree")}
          >
            <div className="mt-3 box-border flex h-9.5 shrink-0 items-center gap-1.5 border-b border-border px-3 py-0 text-sm leading-5.5 font-semibold text-muted-foreground">
              {t("knowledgeBases.folderTreeTitle")}
            </div>
            <div className="kb-doc-tree-scroll min-h-0 flex-1 overflow-auto px-2 pt-2 pb-3">
              <Tree
                blockNode
                treeData={docTreeData}
                selectedKeys={[currentFolder || KNOWLEDGE_DOC_TREE_ROOT]}
                expandedKeys={docTreeExpanded}
                onExpand={(keys) => setDocTreeExpanded(keys.map(String))}
                onSelect={(_keys, info) => {
                  if (!info.selected) return;
                  const node = info.node as DocTreeNode;
                  setCurrentFolder(node.path);
                }}
              />
            </div>
          </aside>
        ) : null}
        {!isMobile ? (
          <div
            data-split-divider=""
            className={cn(
              "relative z-2 m-0 shrink-0 self-stretch bg-transparent before:absolute before:top-2.5 before:bottom-2.5 before:left-1/2 before:w-px before:-translate-x-1/2 before:bg-(--border) before:content-['']",
              docTreeCollapsed ? "w-0 before:hidden" : "w-3",
            )}
          >
            {!docTreeCollapsed ? (
              <div
                className="absolute inset-0 z-1 cursor-col-resize after:absolute after:top-1/2 after:left-1/2 after:h-9 after:w-0.5 after:-translate-x-1/2 after:-translate-y-1/2 after:rounded-[2px] after:bg-(--border) after:opacity-0 after:transition-[opacity,background-color] after:duration-150 after:content-[''] hover:after:bg-(--muted-foreground) hover:after:opacity-100"
                role="separator"
                aria-orientation="vertical"
                aria-label={t("knowledgeBases.resizeDocTree")}
                onPointerDown={onDocTreeResizeStart}
              />
            ) : null}
            <Tooltip
              title={
                docTreeCollapsed
                  ? t("knowledgeBases.showDocTree")
                  : t("knowledgeBases.hideDocTree")
              }
            >
              <button
                type="button"
                className={cn(
                  "absolute top-1/2 z-3 inline-flex h-11 w-4.5 max-w-none -translate-y-1/2 cursor-pointer items-center justify-center rounded-[8px] border border-border bg-card p-0 text-muted-foreground shadow-[0_1px_4px_color-mix(in_srgb,var(--foreground)_8%,transparent)] hover:border-border hover:bg-muted hover:text-foreground",
                  docTreeCollapsed
                    ? "left-2 translate-x-0"
                    : "left-1/2 -translate-x-1/2",
                )}
                onClick={(event) => {
                  event.stopPropagation();
                  toggleDocTree();
                }}
                onMouseDown={(event) => event.stopPropagation()}
                aria-label={
                  docTreeCollapsed
                    ? t("knowledgeBases.showDocTree")
                    : t("knowledgeBases.hideDocTree")
                }
              >
                {docTreeCollapsed ? (
                  <ChevronRight size={14} strokeWidth={2} />
                ) : (
                  <ChevronLeft size={14} strokeWidth={2} />
                )}
              </button>
            </Tooltip>
          </div>
        ) : null}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-auto bg-background px-3.5 pt-3 pb-4">
          {uploadingThisBase && uploadState ? (
            <div className="m-0 mb-3 flex flex-col gap-0.5" aria-live="polite">
              <Typography.Text
                className="text-xs"
                ellipsis={{ tooltip: uploadState.filename }}
              >
                {uploadState.total > 1
                  ? t("knowledgeBases.uploadingMany", {
                      name: uploadState.filename,
                      index: uploadState.index,
                      total: uploadState.total,
                    })
                  : t("knowledgeBases.uploading", {
                      name: uploadState.filename,
                    })}
              </Typography.Text>
              <Progress
                percent={uploadState.percent}
                size="small"
                status="active"
              />
            </div>
          ) : null}
          {isAtDocumentLimit ? (
            <Alert
              className="m-0 mb-3"
              type="info"
              showIcon
              message={t("knowledgeBases.documentLimitReached", {
                count: documentCap ?? limits.max_docs_per_kb,
              })}
            />
          ) : null}
          {folderEntries.length === 0 ? (
            !currentFolder && documents.length === 0 ? (
              <StreamSetupGuide
                className="flex-1"
                wide
                plain
                icon={<OctopEmptyMascot />}
                title={t("knowledgeBases.emptyDocumentsTitle")}
                description={
                  canWriteSelected
                    ? t("knowledgeBases.emptyDocumentsDesc")
                    : t("knowledgeBases.emptyDocumentsReadonlyDesc")
                }
                steps={[
                  {
                    label: t("knowledgeBases.emptyDocumentsStepUpload"),
                    detail: t("knowledgeBases.emptyDocumentsStepUploadDetail"),
                  },
                  {
                    label: t("knowledgeBases.emptyDocumentsStepWrite"),
                    detail: t("knowledgeBases.emptyDocumentsStepWriteDetail"),
                  },
                  {
                    label: t("knowledgeBases.emptyDocumentsStepUse"),
                    detail: t("knowledgeBases.emptyDocumentsStepUseDetail"),
                  },
                ]}
                primaryAction={
                  canWriteSelected
                    ? {
                        label: t("knowledgeBases.upload"),
                        onClick: () => uploadRef.current?.click(),
                        icon: <FileUp size={14} />,
                        loading: uploadingThisBase,
                        disabled: isAtDocumentLimit || uploadBusy,
                      }
                    : undefined
                }
                secondaryAction={
                  canWriteSelected
                    ? {
                        label: t("knowledgeBases.createFile"),
                        onClick: openCreateTextDocument,
                        icon: <FilePlus size={14} />,
                        type: "default",
                        disabled: isAtDocumentLimit,
                      }
                    : undefined
                }
              />
            ) : (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description={t("knowledgeBases.emptyDocuments")}
              />
            )
          ) : showDocsCards ? (
            folderEntries.length === 0 ? (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description={t("knowledgeBases.emptyFolderFiles")}
              />
            ) : (
              <OctopCardGrid className="pt-1 pr-0 pb-4 pl-0">
                {folderEntries.map((document) => {
                  const name = knowledgeBasename(
                    document.path || document.filename,
                  );
                  if (document.is_dir) {
                    const summary = summarizeKnowledgeFolder(
                      document,
                      documents,
                    );
                    const updatedLabel =
                      summary.updatedAt > 0
                        ? formatServerDateTime(summary.updatedAt, timeZone)
                        : "";
                    const previewItems = summary.previewNames.join(
                      i18n.language?.startsWith("zh") ? "、" : ", ",
                    );
                    const previewText =
                      summary.previewNames.length === 0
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
                        key={document.id}
                        className="min-h-0"
                        aria-label={name}
                        clickable
                        onClick={(event) => {
                          if (shouldOpenKnowledgeFolder(true, event)) {
                            setCurrentFolder(
                              document.path || document.filename,
                            );
                          }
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
                        <div className="mx-4 mt-2 mb-0 flex min-w-0 flex-col gap-0.5 text-xs leading-5 text-muted-foreground">
                          <div className="flex min-w-0 items-center gap-1.5 overflow-hidden whitespace-nowrap [&>span]:shrink-0">
                            <span>
                              {t("knowledgeBases.folderFileCount", {
                                count: summary.fileCount,
                              })}
                            </span>
                            {summary.subfolderCount > 0 ? (
                              <>
                                <span
                                  className="shrink-0 text-muted-foreground"
                                  aria-hidden
                                >
                                  ·
                                </span>
                                <span>
                                  {t("knowledgeBases.folderSubfolderCount", {
                                    count: summary.subfolderCount,
                                  })}
                                </span>
                              </>
                            ) : null}
                            {updatedLabel ? (
                              <span
                                className="ml-auto min-w-0 shrink! overflow-hidden text-right text-ellipsis text-muted-foreground"
                                title={updatedLabel}
                              >
                                {updatedLabel}
                              </span>
                            ) : null}
                          </div>
                        </div>
                        <p
                          className="mx-4 mt-1 mb-3 line-clamp-2 min-h-11 overflow-hidden text-[13px] leading-[22px] wrap-break-word text-muted-foreground"
                          title={previewText || undefined}
                        >
                          {previewText ||
                            t("knowledgeBases.folderEmptyExcerpt")}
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
                  const typeLabel =
                    fileExtensionLabel(name) || t("knowledgeBases.file");
                  const updatedLabel = formatServerDateTime(
                    document.updated_at,
                    timeZone,
                  );
                  const excerpt = document.chunk_excerpt?.trim() || "";
                  return (
                    <OctopCard key={document.id} className="min-h-0">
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
                              <OctopCardState
                                style={documentStatusStyle(document.status)}
                              >
                                {t(
                                  `knowledgeBases.statusesShort.${document.status}`,
                                )}
                              </OctopCardState>
                            </Tooltip>
                          </OctopCardNameRow>
                        </OctopCardTitleBlock>
                        <OctopCardHeaderActions>
                          {renderDocumentMenu(document)}
                        </OctopCardHeaderActions>
                      </OctopCardHeader>
                      <div className="mx-4 mt-2 mb-0 flex min-w-0 flex-col gap-0.5 text-xs leading-5 text-muted-foreground">
                        <div className="flex min-w-0 items-center gap-1.5 overflow-hidden whitespace-nowrap [&>span]:shrink-0">
                          <span>{formatBytes(document.byte_size)}</span>
                          <span
                            className="shrink-0 text-muted-foreground"
                            aria-hidden
                          >
                            ·
                          </span>
                          <span>
                            {t("knowledgeBases.chunkCount", {
                              count: document.chunk_count,
                            })}
                          </span>
                          <span
                            className="ml-auto min-w-0 shrink! overflow-hidden text-right text-ellipsis text-muted-foreground"
                            title={updatedLabel}
                          >
                            {updatedLabel}
                          </span>
                        </div>
                      </div>
                      <p
                        className={cn(
                          "mx-4 mt-1 mb-3 line-clamp-2 min-h-11 overflow-hidden text-[13px] leading-[22px] wrap-break-word text-muted-foreground",
                          !excerpt && "text-muted-foreground",
                        )}
                        title={excerpt || undefined}
                      >
                        {excerpt || t("knowledgeBases.chunkExcerptEmpty")}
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
                })}
              </OctopCardGrid>
            )
          ) : (
            <ResizableTable
              storageKey="kb-documents"
              size="small"
              rowKey="id"
              pagination={false}
              scroll={{ x: 720 }}
              dataSource={folderEntries}
              onRow={(document) => ({
                onClick: document.is_dir
                  ? (event) => {
                      if (!shouldOpenKnowledgeFolder(true, event)) {
                        return;
                      }
                      setCurrentFolder(document.path || document.filename);
                    }
                  : undefined,
              })}
              locale={{
                emptyText: t("knowledgeBases.emptyDocuments"),
              }}
              columns={[
                {
                  title: t("knowledgeBases.filename"),
                  key: "filename",
                  ellipsis: true,
                  render: (_, document) => {
                    const name = knowledgeBasename(
                      document.path || document.filename,
                    );
                    return (
                      <span className={TABLE_FILENAME_CLASS}>
                        <DocumentFormatIcon
                          filename={name}
                          size={13}
                          className="inline-flex size-5.5 shrink-0 items-center justify-center rounded-[6px]"
                          isDir={document.is_dir}
                        />
                        {renderEntryName(document)}
                      </span>
                    );
                  },
                },
                {
                  title: t("knowledgeBases.entryType"),
                  key: "entry_type",
                  width: 88,
                  render: (_, document) =>
                    document.is_dir
                      ? t("knowledgeBases.folder")
                      : t("knowledgeBases.file"),
                },
                {
                  title: t("knowledgeBases.status"),
                  key: "status",
                  width: 100,
                  render: (_, document) =>
                    document.is_dir ? (
                      "—"
                    ) : (
                      <Tooltip title={document.error_message || undefined}>
                        <Tag color={documentStatusColor(document.status)}>
                          {t(`knowledgeBases.statusesShort.${document.status}`)}
                        </Tag>
                      </Tooltip>
                    ),
                },
                {
                  title: t("knowledgeBases.chunks"),
                  dataIndex: "chunk_count",
                  key: "chunk_count",
                  width: 80,
                  render: (chunkCount: number, document) =>
                    document.is_dir ? (
                      "—"
                    ) : (
                      <button
                        type="button"
                        className="cursor-pointer border-0 bg-transparent p-0 [font:inherit] text-primary"
                        disabled={!chunkCount}
                        onClick={(event) => {
                          event.stopPropagation();
                          void openDocumentPreview(document, "chunks");
                        }}
                      >
                        {chunkCount}
                      </button>
                    ),
                },
                {
                  title: t("knowledgeBases.updatedAt"),
                  dataIndex: "updated_at",
                  key: "updated_at",
                  width: 170,
                  render: (updatedAt: number) =>
                    formatServerDateTime(updatedAt, timeZone),
                },
                {
                  title: t("common.actions"),
                  key: "actions",
                  width: 280,
                  render: (_, document) => (
                    <div
                      className={TABLE_ACTIONS_CLASS}
                      data-kb-doc-actions=""
                      onClick={(event) => event.stopPropagation()}
                    >
                      <OctopCardChips>
                        {renderDocumentQuickActions(document)}
                      </OctopCardChips>
                      {renderDocumentMenu(document)}
                    </div>
                  ),
                },
              ]}
            />
          )}
        </div>
      </div>
    </>
  );
}
