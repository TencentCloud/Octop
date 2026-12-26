import type { KnowledgeBasesPageModel } from "./useKnowledgeBasesPage";
import {
  knowledgeBasesApi,
  type KnowledgeDocument,
  type KnowledgeDocumentNavigationItem,
} from "@/api/modules/knowledgeBases";
import {
  Alert,
  Button,
  Empty,
  Input,
  Modal,
  Segmented,
  Spin,
  Tooltip,
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  cn,
} from "@octop/ui";
import {
  ChevronLeft,
  ChevronRight,
  Download,
  ListTree,
  Maximize2,
  Minimize2,
  Search,
  X,
} from "lucide-react";
import SegmentPreview from "./SegmentPreview";
import DocumentPreviewCore from "@/components/DocumentPreviewCore";
import DocumentPreviewLoading from "@/components/DocumentPreviewLoading";
import Markdown from "@/components/Markdown";
import { isImeComposing } from "@/utils/ime";
import { stripFrontmatter } from "@/utils/markdown";
import {
  MD_OUTLINE_ITEM_ACTIVE_CLASS,
  MD_OUTLINE_ITEM_CLASS,
  MD_PREVIEW_EMPTY_CLASS,
  MD_PREVIEW_META_CLASS,
  PREVIEW_MODAL_EXPAND_BTN_CLASS,
} from "./knowledgeBasesShared";

export function KnowledgePreviewModal({
  kbPage,
}: {
  kbPage: KnowledgeBasesPageModel;
}) {
  const {
    chunkError,
    chunkData,
    chunkLoading,
    downloadDocumentOriginal,
    fetchPreviewBlob,
    isMobile,
    isRichPreview,
    jumpMdFind,
    loadDocumentChunks,
    mdActiveOutlineIndex,
    setMdActiveOutlineIndex,
    mdBodyRef,
    mdFindHitCount,
    mdFindIndex,
    mdFindInputRef,
    mdFindOpen,
    mdFindQuery,
    mdOutlineItems,
    mdOutlineOpen,
    openDocumentPreview,
    previewAsMarkdown,
    previewDocId,
    previewFileAvailable,
    previewFilename,
    previewHasOriginal,
    previewKind,
    previewLoading,
    previewMaximized,
    previewMode,
    previewNavIndex,
    previewOpen,
    previewText,
    previewableDocs,
    requestClosePreview,
    scrollToMdHeading,
    selected,
    setMdFindIndex,
    setMdFindOpen,
    setMdFindQuery,
    setMdOutlineOpen,
    setPreviewMode,
    t,
    togglePreviewFullscreen,
  } = kbPage;

  // Bind on the scrolling element itself. The lazy modal portal may mount after the text arrives.
  const updateOutline = (host: HTMLDivElement) => {
    if (!mdOutlineItems.length) return;
    const top = host.getBoundingClientRect().top + 12;
    let active = 0;
    const headings = host.querySelectorAll("h1,h2,h3,h4,h5,h6");
    for (let i = 0; i < headings.length; i += 1) {
      if (headings[i].getBoundingClientRect().top > top) break;
      active = i;
    }
    setMdActiveOutlineIndex(Math.min(active, mdOutlineItems.length - 1));
  };

  const openNavItem = async (
    item: KnowledgeDocument | KnowledgeDocumentNavigationItem,
  ) => {
    if ("kb_id" in item) {
      await openDocumentPreview(item);
      return;
    }
    const existing =
      kbPage.folderEntries.find((d) => d.id === item.id) ??
      kbPage.documents.find((d) => d.id === item.id);
    if (existing) {
      await openDocumentPreview(existing);
      return;
    }
    if (!kbPage.selected) return;
    try {
      const rows = await knowledgeBasesApi.batchDocuments(kbPage.selected.id, {
        ids: [item.id],
        view: "metadata",
      });
      if (rows[0]) await openDocumentPreview(rows[0]);
    } catch {
      // Ignore navigation metadata failure; keep current preview open.
    }
  };

  return (
    <Modal
      title={
        <div className="flex min-w-0 items-center gap-1">
          <span
            className="min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap"
            title={previewFilename || undefined}
          >
            {previewFilename || t("knowledgeBases.previewDocument")}
          </span>
          <Segmented
            size="small"
            value={previewMode}
            onChange={(value) => {
              const next = value === "chunks" ? "chunks" : "file";
              setPreviewMode(next);
              if (
                next === "chunks" &&
                selected &&
                previewDocId &&
                !chunkData?.chunks.length
              ) {
                void loadDocumentChunks(selected.id, previewDocId);
              }
            }}
            options={[
              {
                label: t("knowledgeBases.previewFile"),
                value: "file",
                disabled: !previewFileAvailable,
              },
              { label: t("knowledgeBases.previewChunks"), value: "chunks" },
            ]}
          />
          {previewNavIndex >= 0 ? (
            <span className="mr-1 inline-flex items-center gap-0.5">
              <Tooltip title={t("knowledgeBases.previewPrev")}>
                <button
                  type="button"
                  className={PREVIEW_MODAL_EXPAND_BTN_CLASS}
                  aria-label={t("knowledgeBases.previewPrev")}
                  disabled={previewNavIndex <= 0}
                  onClick={() => {
                    const prev = previewableDocs[previewNavIndex - 1];
                    if (prev) void openNavItem(prev);
                  }}
                >
                  <ChevronLeft size={14} strokeWidth={2} aria-hidden />
                </button>
              </Tooltip>
              <span className="min-w-12 text-center text-xs text-muted-foreground tabular-nums">
                {previewNavIndex + 1} / {previewableDocs.length}
              </span>
              <Tooltip title={t("knowledgeBases.previewNext")}>
                <button
                  type="button"
                  className={PREVIEW_MODAL_EXPAND_BTN_CLASS}
                  aria-label={t("knowledgeBases.previewNext")}
                  disabled={previewNavIndex >= previewableDocs.length - 1}
                  onClick={() => {
                    const next = previewableDocs[previewNavIndex + 1];
                    if (next) void openNavItem(next);
                  }}
                >
                  <ChevronRight size={14} strokeWidth={2} aria-hidden />
                </button>
              </Tooltip>
            </span>
          ) : null}
          <Tooltip
            title={
              previewMaximized
                ? t("knowledgeBases.exitFullscreen")
                : t("knowledgeBases.enterFullscreen")
            }
          >
            <button
              type="button"
              className={PREVIEW_MODAL_EXPAND_BTN_CLASS}
              aria-label={
                previewMaximized
                  ? t("knowledgeBases.exitFullscreen")
                  : t("knowledgeBases.enterFullscreen")
              }
              onClick={togglePreviewFullscreen}
            >
              {previewMaximized ? (
                <Minimize2 size={14} strokeWidth={2} aria-hidden />
              ) : (
                <Maximize2 size={14} strokeWidth={2} aria-hidden />
              )}
            </button>
          </Tooltip>
          <Tooltip title={t("common.close", "关闭")}>
            <button
              type="button"
              className={PREVIEW_MODAL_EXPAND_BTN_CLASS}
              aria-label={t("common.close", "关闭")}
              onClick={requestClosePreview}
            >
              <X size={14} strokeWidth={2} aria-hidden />
            </button>
          </Tooltip>
        </div>
      }
      open={previewOpen}
      onCancel={requestClosePreview}
      closable={false}
      footer={
        previewDocId && previewHasOriginal ? (
          <Button
            icon={<Download size={14} />}
            onClick={() =>
              void downloadDocumentOriginal(previewDocId, previewFilename)
            }
          >
            {t("knowledgeBases.downloadOriginal")}
          </Button>
        ) : null
      }
      width={
        previewMaximized ? "100vw" : isRichPreview ? "min(1200px, 92vw)" : 720
      }
      centered={!previewMaximized}
      destroyOnHidden
      className={previewMaximized ? "m-0! max-w-[100vw]! pb-0!" : undefined}
      wrapClassName="!m-0"
      style={
        previewMaximized
          ? { top: 0, maxWidth: "100vw" }
          : // Cap the dialog itself (antd paddings + responsive margins from
            // styles/layout.css stack on top of the content max-height).
            { maxHeight: "calc(100vh - 48px)" }
      }
      classNames={{
        content: previewMaximized
          ? "!m-0 flex h-screen flex-col rounded-none bg-background"
          : "!m-0 flex max-h-[calc(100vh-48px)] flex-col",
      }}
      styles={{
        // Mobile modal margins otherwise size the header to its long filename.
        header: { width: "100%", minWidth: 0 },
        body: {
          // Desired height only — the content flex column + max-height
          // shrinks this when the viewport cannot fit it, so the wrap never
          // grows a scrollbar.
          height: previewMaximized ? undefined : "78vh",
          flex: previewMaximized ? "1 1 auto" : "0 1 auto",
          minHeight: 0,
          padding: 12,
          overflow: "hidden",
          display: "flex",
          flexDirection: "column",
        },
      }}
    >
      {previewMode === "chunks" ? (
        <div className="flex min-h-0 flex-auto flex-col gap-2.5 overflow-auto">
          {chunkLoading ? (
            <Spin />
          ) : chunkError ? (
            <Alert type="error" showIcon message={chunkError} />
          ) : !chunkData?.chunks.length ? (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description={t("knowledgeBases.chunksEmpty")}
            />
          ) : (
            <SegmentPreview data={chunkData} />
          )}
        </div>
      ) : previewKind && previewDocId ? (
        <div
          className="flex h-full min-h-0 flex-1 flex-col overflow-hidden rounded-md border border-border bg-background fullscreen:rounded-none fullscreen:border-0 fullscreen:bg-background"
          data-preview-fullscreen-root=""
        >
          <DocumentPreviewCore
            key={previewDocId}
            kind={previewKind}
            filename={previewFilename}
            fetchBlob={fetchPreviewBlob}
            onDownload={
              previewHasOriginal
                ? () =>
                    void downloadDocumentOriginal(previewDocId, previewFilename)
                : undefined
            }
          />
        </div>
      ) : previewAsMarkdown ? (
        <div
          className="flex h-full min-h-0 flex-1 flex-col fullscreen:box-border fullscreen:rounded-none fullscreen:border-0 fullscreen:bg-background fullscreen:p-3"
          data-preview-fullscreen-root=""
        >
          <div className="flex flex-none items-center gap-2 border-b border-border bg-background px-2.5 py-1">
            <Tooltip
              title={
                mdOutlineItems.length === 0
                  ? t("knowledgeBases.mdOutlineEmpty")
                  : t("knowledgeBases.mdOutline")
              }
            >
              <span className="inline-flex">
                <button
                  type="button"
                  className={PREVIEW_MODAL_EXPAND_BTN_CLASS}
                  aria-label={t("knowledgeBases.mdOutline")}
                  disabled={mdOutlineItems.length === 0}
                  onClick={() => setMdOutlineOpen((v) => !v)}
                >
                  <ListTree size={14} strokeWidth={2} aria-hidden />
                </button>
              </span>
            </Tooltip>
            {mdOutlineItems.length > 0 ? (
              <span className={MD_PREVIEW_META_CLASS}>
                {t("knowledgeBases.mdOutlineCount", {
                  count: mdOutlineItems.length,
                })}
              </span>
            ) : null}
            <span className="min-w-2 flex-auto" />
            {mdFindOpen ? (
              <span className="inline-flex max-w-full items-center gap-1">
                <Input
                  ref={mdFindInputRef}
                  size="small"
                  allowClear
                  value={mdFindQuery}
                  placeholder={t("knowledgeBases.mdFindPlaceholder")}
                  onChange={(event) => {
                    setMdFindQuery(event.target.value);
                    setMdFindIndex(0);
                  }}
                  onPressEnter={(event) => {
                    if (!isImeComposing(event)) jumpMdFind(1);
                  }}
                  onKeyDown={(event) => {
                    if (isImeComposing(event)) return;
                    if (event.key === "Escape") {
                      event.stopPropagation();
                      setMdFindOpen(false);
                      setMdFindQuery("");
                    }
                  }}
                  className="w-40"
                />
                <span className={MD_PREVIEW_META_CLASS}>
                  {mdFindHitCount === 0
                    ? "0"
                    : `${Math.min(mdFindIndex + 1, mdFindHitCount)} / ${mdFindHitCount}`}
                </span>
                <button
                  type="button"
                  className={PREVIEW_MODAL_EXPAND_BTN_CLASS}
                  aria-label={t("knowledgeBases.mdFindPrev")}
                  disabled={mdFindHitCount === 0}
                  onClick={() => jumpMdFind(-1)}
                >
                  <ChevronLeft size={14} strokeWidth={2} aria-hidden />
                </button>
                <button
                  type="button"
                  className={PREVIEW_MODAL_EXPAND_BTN_CLASS}
                  aria-label={t("knowledgeBases.mdFindNext")}
                  disabled={mdFindHitCount === 0}
                  onClick={() => jumpMdFind(1)}
                >
                  <ChevronRight size={14} strokeWidth={2} aria-hidden />
                </button>
              </span>
            ) : (
              <Tooltip title={t("knowledgeBases.mdFind")}>
                <button
                  type="button"
                  className={PREVIEW_MODAL_EXPAND_BTN_CLASS}
                  aria-label={t("knowledgeBases.mdFind")}
                  onClick={() => {
                    setMdFindOpen(true);
                    window.setTimeout(() => mdFindInputRef.current?.focus(), 0);
                  }}
                >
                  <Search size={14} strokeWidth={2} aria-hidden />
                </button>
              </Tooltip>
            )}
          </div>
          <div className="flex min-h-0 flex-1 flex-row">
            {mdOutlineOpen && mdOutlineItems.length > 0 && !isMobile ? (
              <nav
                className="w-56 max-w-[40%] flex-none overflow-auto overscroll-contain border-r border-border bg-background px-1 pt-1.5 pb-3"
                aria-label={t("knowledgeBases.mdOutline")}
              >
                {mdOutlineItems.map((item, index) => (
                  <button
                    key={index}
                    type="button"
                    className={cn(
                      MD_OUTLINE_ITEM_CLASS,
                      index === mdActiveOutlineIndex &&
                        MD_OUTLINE_ITEM_ACTIVE_CLASS,
                    )}
                    style={{ paddingLeft: 10 + (item.level - 1) * 14 }}
                    title={item.title}
                    onClick={() => scrollToMdHeading(item)}
                  >
                    {item.title}
                  </button>
                ))}
              </nav>
            ) : null}
            {isMobile ? (
              <Sheet
                open={mdOutlineOpen && mdOutlineItems.length > 0}
                onOpenChange={(nextOpen) => {
                  if (!nextOpen) setMdOutlineOpen(false);
                }}
              >
                <SheetContent
                  side="left"
                  className="sm:max-w-none"
                  style={{ width: 280, maxWidth: "100vw" }}
                >
                  <SheetHeader className="shrink-0 border-b border-border pr-12">
                    <SheetTitle className="min-w-0 truncate text-base leading-none">
                      {t("knowledgeBases.mdOutline")}
                    </SheetTitle>
                  </SheetHeader>
                  <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4 text-sm">
                    {mdOutlineItems.map((item, index) => (
                      <button
                        key={index}
                        type="button"
                        className={cn(
                          MD_OUTLINE_ITEM_CLASS,
                          index === mdActiveOutlineIndex &&
                            MD_OUTLINE_ITEM_ACTIVE_CLASS,
                        )}
                        style={{ paddingLeft: 10 + (item.level - 1) * 14 }}
                        title={item.title}
                        onClick={() => {
                          scrollToMdHeading(item);
                          setMdOutlineOpen(false);
                        }}
                      >
                        {item.title}
                      </button>
                    ))}
                  </div>
                </SheetContent>
              </Sheet>
            ) : null}
            <div
              className="relative h-full min-h-0 flex-1 overflow-auto overscroll-contain rounded-md border border-border bg-background px-5 pt-4 pb-6"
              ref={mdBodyRef}
              onScroll={(event) => updateOutline(event.currentTarget)}
            >
              {previewLoading ? (
                <DocumentPreviewLoading phase="file" />
              ) : previewText.trim() &&
                previewText !== t("knowledgeBases.previewEmpty") ? (
                <Markdown content={stripFrontmatter(previewText)} />
              ) : (
                <span className={MD_PREVIEW_EMPTY_CLASS}>
                  {t("knowledgeBases.previewEmpty")}
                </span>
              )}
            </div>
          </div>
        </div>
      ) : previewLoading ? (
        <DocumentPreviewLoading phase="file" />
      ) : (
        <pre className="m-0 h-full min-h-0 flex-1 overflow-auto rounded-md border border-border bg-muted px-3.5 py-3 text-[13px] leading-[1.6] wrap-break-word whitespace-pre-wrap text-foreground">
          {previewText}
        </pre>
      )}
    </Modal>
  );
}
