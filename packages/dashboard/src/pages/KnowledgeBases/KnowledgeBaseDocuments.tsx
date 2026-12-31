import type { KnowledgeBasesPageModel } from "./useKnowledgeBasesPage";
import {
  Alert,
  Empty,
  Input,
  Progress,
  Select,
  Spin,
  Tooltip,
  Tree,
  Typography,
  cn,
} from "@octop/ui";
import {
  ChevronLeft,
  ChevronRight,
  FilePlus,
  FileUp,
  Search,
} from "lucide-react";
import { OctopEmptyMascot } from "@/components/EmptyState";
import StreamSetupGuide from "@/components/StreamSetupGuide/StreamSetupGuide";
import { GRID_COUNT_CLASS } from "../Agent/Skills/skillStyles";
import { KNOWLEDGE_DOC_TREE_ROOT } from "./knowledgeFolder";
import { KnowledgeDocumentsView } from "./KnowledgeDocumentsView";
import { CENTERED_CLASS, type DocTreeNode } from "./knowledgeBasesShared";

export function KnowledgeBaseDocuments({
  kbPage,
}: {
  kbPage: KnowledgeBasesPageModel;
}) {
  const {
    browsingMode,
    canWriteSelected,
    capability,
    currentFolder,
    currentFolderHasMore,
    currentFolderLoading,
    currentFolderLoadingMore,
    docTreeCollapsed,
    docTreeData,
    docTreeExpanded,
    docTreeHeight,
    docTreeScrollRef,
    docTreeWidth,
    documentCap,
    documentQuery,
    documentSearch,
    documentStatus,
    setDocumentQuery,
    setDocumentStatus,
    currentPageKey,
    currentFolderPage,
    documents,
    excerptLoadingIds,
    excerptsById,
    fileCount,
    folderEntries,
    handleLoadMoreCurrentFolder,
    handleVisibleRangeChange,
    isAtDocumentLimit,
    isMobile,
    limits,
    loadTreeFolderPage,
    onDocTreeResizeStart,
    openCreateTextDocument,
    openDocumentPreview,
    renderDocumentMenu,
    renderDocumentQuickActions,
    renderEntryName,
    selectedIdRef,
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
    v2DocTreeData,
  } = kbPage;

  const uploadHint = t(
    capability?.ocr?.usable
      ? "knowledgeBases.uploadHintOcr"
      : "knowledgeBases.uploadHint",
    { sizeMb: Math.round(limits.max_document_bytes / (1024 * 1024)) },
  );
  const activeDocTreeData =
    browsingMode === "v2" && v2DocTreeData ? v2DocTreeData : docTreeData;

  return (
    <>
      <div className="m-0 mb-2 flex min-w-0 shrink-0 flex-wrap items-center gap-x-3 gap-y-2">
        <div className="flex min-w-0 items-center gap-2 max-sm:w-full">
          <Input
            className="w-64 min-w-0 max-sm:flex-1"
            prefix={<Search size={14} />}
            allowClear
            maxLength={200}
            value={documentQuery}
            aria-label={t("knowledgeBases.searchDocuments")}
            placeholder={t("knowledgeBases.searchDocuments")}
            onChange={(event) => setDocumentQuery(event.target.value)}
          />
          <Select
            className="w-32 shrink-0"
            aria-label={t("knowledgeBases.status")}
            value={documentStatus ?? "all"}
            options={[
              { value: "all", label: t("knowledgeBases.allStatuses") },
              ...["ready", "pending", "processing", "failed"].map((value) => ({
                value,
                label: t(`knowledgeBases.statuses.${value}`),
              })),
            ]}
            onChange={(value) =>
              setDocumentStatus(value === "all" ? undefined : value)
            }
          />
        </div>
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
            className="m-0 ml-auto hidden min-w-0 flex-1 text-right text-xs leading-normal lg:block"
            ellipsis
            title={uploadHint}
          >
            {uploadHint}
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
            <div
              ref={docTreeScrollRef}
              className="kb-doc-tree-scroll min-h-0 flex-1 overflow-auto px-2 pt-2 pb-3"
            >
              <Tree
                blockNode
                height={docTreeHeight}
                treeData={activeDocTreeData}
                loadData={
                  browsingMode === "v2"
                    ? (rawNode) => {
                        const baseId = selectedIdRef.current;
                        const node = rawNode as unknown as DocTreeNode;
                        if (!baseId || node.isLoadMore || !node.isDir) {
                          return Promise.resolve();
                        }
                        return loadTreeFolderPage(baseId, node.path);
                      }
                    : undefined
                }
                selectedKeys={[currentFolder || KNOWLEDGE_DOC_TREE_ROOT]}
                expandedKeys={docTreeExpanded}
                onExpand={(keys) => setDocTreeExpanded(keys.map(String))}
                onSelect={(_keys, info) => {
                  if (!info.selected) return;
                  const node = info.node as DocTreeNode;
                  if (node.isLoadMore) return;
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
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background px-3.5 pt-3 pb-4">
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
          {currentFolderLoading ? (
            <div className={CENTERED_CLASS}>
              <Spin />
            </div>
          ) : folderEntries.length === 0 ? (
            documentSearch ? (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description={
                  currentFolderPage?.error ||
                  t("knowledgeBases.noMatchingDocuments")
                }
              />
            ) : !currentFolder && fileCount === 0 ? (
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
          ) : (
            <KnowledgeDocumentsView
              key={currentPageKey}
              showPath={Boolean(documentSearch)}
              entries={folderEntries}
              legacyDocuments={
                browsingMode === "legacy" ? documents : undefined
              }
              viewMode={showDocsCards ? "card" : "table"}
              isMobile={isMobile}
              hasMore={currentFolderHasMore}
              loadingMore={currentFolderLoadingMore}
              timeZone={timeZone}
              browsingMode={browsingMode}
              excerptsById={excerptsById}
              excerptLoadingIds={excerptLoadingIds}
              onLoadMore={handleLoadMoreCurrentFolder}
              onVisibleRangeChange={handleVisibleRangeChange}
              onOpenFolder={setCurrentFolder}
              onOpenChunks={(document) =>
                void openDocumentPreview(document, "chunks")
              }
              renderEntryName={renderEntryName}
              renderDocumentQuickActions={renderDocumentQuickActions}
              renderDocumentMenu={renderDocumentMenu}
            />
          )}
        </div>
      </div>
    </>
  );
}
