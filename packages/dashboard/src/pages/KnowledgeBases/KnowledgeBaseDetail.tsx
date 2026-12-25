import { lazy, Suspense } from "react";
import type { KnowledgeBasesPageModel } from "./useKnowledgeBasesPage";
import { KnowledgeBaseDocuments } from "./KnowledgeBaseDocuments";
import { KnowledgeHitTestPanel } from "./KnowledgeHitTestPanel";
import { knowledgeBasesApi } from "@/api/modules/knowledgeBases";
import { apiErrorMessage } from "@/utils/apiError";
import { Button, Segmented, Spin, cn } from "@octop/ui";
import {
  ChevronLeft,
  FilePlus,
  FileUp,
  FolderPlus,
  Globe,
  LayoutGrid,
  List as ListIcon,
  Signpost,
} from "lucide-react";
import {
  GRID_TOOLBAR_CLASS,
  GRID_TOOLBAR_RIGHT_CLASS,
  VIEW_MODE_LABEL_CLASS,
} from "../Agent/Skills/skillStyles";
import {
  type BaseView,
  PATH_BREADCRUMB_LABEL_CLASS,
} from "./knowledgeBasesShared";

const KnowledgeGraphModal = lazy(() => import("./KnowledgeGraphModal"));

export function KnowledgeBaseDetail({
  kbPage,
}: {
  kbPage: KnowledgeBasesPageModel;
}) {
  const {
    applyBaseConfig,
    baseView,
    browsingMode,
    canDropUpload,
    canWriteSelected,
    capability,
    detailLoading,
    docsView,
    documents,
    dragActive,
    folderCrumbs,
    folderEntries,
    graphActionsHost,
    graphAvailable,
    handleDocsDragEnter,
    handleDocsDragLeave,
    handleDocsDragOver,
    handleDocsDrop,
    isAtDocumentLimit,
    leaveBase,
    message,
    onDocsViewChange,
    openCreateTextDocument,
    openDocumentPreview,
    selected,
    setBaseView,
    setCurrentFolder,
    setFolderModalOpen,
    setFolderName,
    setGraphActionsHost,
    setWebModalOpen,
    setWebPreview,
    setWebUrl,
    supportedDocumentTypes,
    t,
    uploadBusy,
    uploadDocuments,
    uploadRef,
    uploadingThisBase,
  } = kbPage;

  const inspectHitDocument = async (docId: string) => {
    if (!selected) return;
    const localDoc =
      folderEntries.find((doc) => doc.id === docId) ??
      documents.find((doc) => doc.id === docId);
    if (localDoc) {
      void openDocumentPreview(localDoc, "chunks");
      return;
    }
    try {
      if (browsingMode === "v2") {
        const docs = await knowledgeBasesApi.batchDocuments(selected.id, {
          ids: [docId],
          view: "metadata",
        });
        const found = docs.find((doc) => doc.id === docId);
        if (found) {
          void openDocumentPreview(found, "chunks");
          return;
        }
      } else {
        const list = await knowledgeBasesApi.listDocuments(selected.id);
        const found = list.find((doc) => doc.id === docId);
        if (found) {
          void openDocumentPreview(found, "chunks");
          return;
        }
      }
      message.error(t("knowledgeBases.hitTestOpenDocumentFailed"));
    } catch (error) {
      message.error(
        apiErrorMessage(
          error,
          t("knowledgeBases.hitTestOpenDocumentFailed"),
          t,
        ),
      );
    }
  };

  const viewOptions: { value: BaseView; label: string }[] = [
    {
      value: "docs",
      label: t("knowledgeBases.docsView"),
    },
    {
      value: "hit-test",
      label: t("knowledgeBases.hitTestView"),
    },
    ...(graphAvailable
      ? [
          {
            value: "graph" as const,
            label: t("knowledgeBases.graphView"),
          },
        ]
      : []),
  ];
  return (
    <section
      className={cn(
        "flex h-full min-h-0 flex-auto flex-col",
        baseView === "graph" ? "overflow-visible" : "overflow-hidden",
      )}
    >
      {detailLoading ? (
        <div className="pointer-events-none absolute inset-0 z-3 flex items-start justify-center bg-[color-mix(in_srgb,var(--card)_72%,transparent)] pt-12">
          <Spin />
        </div>
      ) : null}
      {selected ? (
        <div
          className={cn(
            "relative flex h-full min-h-0 flex-1 flex-col",
            baseView === "graph" ? "overflow-visible" : "overflow-hidden",
            baseView === "docs" &&
              dragActive &&
              "rounded-lg outline-2 outline-dashed outline-ring -outline-offset-8",
          )}
          onDragEnter={baseView === "docs" ? handleDocsDragEnter : undefined}
          onDragLeave={baseView === "docs" ? handleDocsDragLeave : undefined}
          onDragOver={baseView === "docs" ? handleDocsDragOver : undefined}
          onDrop={baseView === "docs" ? handleDocsDrop : undefined}
        >
          {baseView === "docs" && dragActive && canDropUpload ? (
            <div
              className="pointer-events-none absolute inset-2 z-20 flex flex-col items-center justify-center gap-3 rounded-lg bg-[color-mix(in_srgb,var(--card)_82%,var(--primary)_18%)] text-[15px] font-semibold tracking-[0.01em] text-primary"
              aria-hidden
            >
              <FileUp size={36} strokeWidth={1.75} />
              <span>{t("knowledgeBases.dropToUpload")}</span>
            </div>
          ) : null}
          <div className={cn(GRID_TOOLBAR_CLASS, "m-0 mb-2")}>
            <div className="inline-flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
              <button
                type="button"
                className="m-0 inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border-0 bg-transparent p-0 text-muted-foreground hover:bg-accent hover:text-foreground"
                onClick={leaveBase}
                aria-label={t("knowledgeBases.backToList")}
              >
                <ChevronLeft size={18} />
              </button>
              <nav
                className="m-0 flex min-w-0 flex-[0_1_auto] flex-nowrap items-center overflow-hidden font-mono text-xs"
                aria-label={t("knowledgeBases.pathBreadcrumb")}
              >
                <Signpost
                  size={14}
                  className="mr-1.5 inline-flex shrink-0 items-center text-muted-foreground"
                  aria-hidden
                />
                {folderCrumbs.map((seg, index) => {
                  const isLast = index === folderCrumbs.length - 1;
                  return (
                    <span
                      key={`${seg.path}:${index}`}
                      className="inline-flex min-w-0 items-center"
                    >
                      {index > 0 ? (
                        <span
                          className="px-0.5 py-0 text-muted-foreground select-none"
                          aria-hidden
                        >
                          /
                        </span>
                      ) : null}
                      {isLast ? (
                        <span
                          className="inline-flex max-w-45 min-w-0 items-center overflow-hidden px-1 py-0.5 text-foreground"
                          title={seg.label}
                        >
                          <span className={PATH_BREADCRUMB_LABEL_CLASS}>
                            {seg.label}
                          </span>
                        </span>
                      ) : (
                        <button
                          type="button"
                          className="inline-flex max-w-40 min-w-0 cursor-pointer items-center overflow-hidden rounded border-0 bg-transparent px-1 py-0.5 [font:inherit] text-muted-foreground hover:bg-accent hover:text-primary"
                          onClick={() => {
                            setCurrentFolder(seg.path);
                            if (baseView !== "docs") {
                              setBaseView("docs");
                            }
                          }}
                          title={seg.label}
                        >
                          <span className={PATH_BREADCRUMB_LABEL_CLASS}>
                            {seg.label}
                          </span>
                        </button>
                      )}
                    </span>
                  );
                })}
              </nav>
              <Segmented
                className="ml-2 flex-none"
                size="small"
                value={baseView}
                onChange={(value) => setBaseView(value as BaseView)}
                options={viewOptions}
              />
            </div>
            <div className={GRID_TOOLBAR_RIGHT_CLASS}>
              {baseView === "docs" ? (
                <Segmented
                  size="small"
                  value={docsView}
                  onChange={onDocsViewChange}
                  options={[
                    {
                      value: "card",
                      label: (
                        <span className={VIEW_MODE_LABEL_CLASS}>
                          <LayoutGrid size={14} />
                          {t("knowledgeBases.viewCard")}
                        </span>
                      ),
                    },
                    {
                      value: "table",
                      label: (
                        <span className={VIEW_MODE_LABEL_CLASS}>
                          <ListIcon size={14} />
                          {t("knowledgeBases.viewTable")}
                        </span>
                      ),
                    },
                  ]}
                />
              ) : null}
              {baseView === "graph" ? (
                <div
                  ref={setGraphActionsHost}
                  className="flex min-w-0 items-center"
                />
              ) : null}
              {baseView === "docs" ? (
                <>
                  <input
                    ref={uploadRef}
                    className="hidden"
                    type="file"
                    multiple
                    accept={supportedDocumentTypes}
                    onChange={(event) =>
                      void uploadDocuments(event.target.files)
                    }
                  />
                  {canWriteSelected ? (
                    <Button
                      icon={<FolderPlus size={14} />}
                      onClick={() => {
                        setFolderName("");
                        setFolderModalOpen(true);
                      }}
                    >
                      {t("knowledgeBases.createFolder")}
                    </Button>
                  ) : null}
                  {canWriteSelected ? (
                    <Button
                      icon={<FilePlus size={14} />}
                      disabled={isAtDocumentLimit}
                      onClick={openCreateTextDocument}
                    >
                      {t("knowledgeBases.createFile")}
                    </Button>
                  ) : null}
                  {canWriteSelected ? (
                    <Button
                      icon={<Globe size={14} />}
                      disabled={isAtDocumentLimit}
                      onClick={() => {
                        setWebPreview(null);
                        setWebUrl("");
                        setWebModalOpen(true);
                      }}
                    >
                      {t("knowledgeBases.addWebPage")}
                    </Button>
                  ) : null}
                  {canWriteSelected ? (
                    <Button
                      type="primary"
                      icon={<FileUp size={14} />}
                      loading={uploadingThisBase}
                      disabled={isAtDocumentLimit || uploadBusy}
                      onClick={() => uploadRef.current?.click()}
                    >
                      {t("knowledgeBases.upload")}
                    </Button>
                  ) : null}
                </>
              ) : null}
            </div>
          </div>
          {baseView === "graph" ? (
            <div className="flex min-h-0 min-w-0 flex-auto flex-col overflow-visible">
              <Suspense fallback={<Spin />}>
                <KnowledgeGraphModal
                  embedded
                  open
                  kbId={selected.id}
                  kbName={selected.name}
                  canWrite={canWriteSelected}
                  canBuild={Boolean(capability?.graph?.usable)}
                  actionsHost={graphActionsHost}
                  onClose={() => setBaseView("docs")}
                />
              </Suspense>
            </div>
          ) : baseView === "hit-test" ? (
            <KnowledgeHitTestPanel
              base={selected}
              capability={capability}
              canWrite={canWriteSelected}
              onApplyConfig={(config) => applyBaseConfig(selected.id, config)}
              onInspectDocument={(docId) => void inspectHitDocument(docId)}
            />
          ) : (
            <KnowledgeBaseDocuments kbPage={kbPage} />
          )}
        </div>
      ) : null}
    </section>
  );
}
