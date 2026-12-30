import { message } from "@octop/ui";
import { type DragEvent } from "react";
import {
  knowledgeBasesApi,
  type KnowledgeDocument,
} from "@/api/modules/knowledgeBases";
import {
  createEmptyFolderPageState,
  upsertDocumentInItems,
} from "./knowledgeBrowserState";
import { apiErrorMessage } from "@/utils/apiError";
import { saveBlobAsFile } from "@/utils/saveBlobAsFile";
import { getDocKind } from "@/utils/docKind";
import {
  joinKnowledgePath,
  knowledgeBasename,
  knowledgeFileNameParts,
} from "./knowledgeFolder";
import {
  canDownloadKnowledgeOriginal,
  canPreviewKnowledgeDocument,
  canRichPreviewKnowledgeDocument,
  isEditableKnowledgeDocument,
  isKnowledgeMarkdownDocument,
} from "@/utils/knowledgeDocPreview";
import { fileMatchesAccept } from "./knowledgeBasesShared";
import type { KnowledgeBasesState } from "./useKnowledgeBasesState";
import type { KnowledgeBasesDerived } from "./useKnowledgeBasesDerived";
import type { KnowledgeBasesLoaders } from "./useKnowledgeBasesLoaders";
import type { KnowledgeBasesBaseActions } from "./useKnowledgeBasesBaseActions";

export function useKnowledgeDocumentActions(
  kbPage: KnowledgeBasesState &
    KnowledgeBasesDerived &
    KnowledgeBasesLoaders &
    KnowledgeBasesBaseActions,
) {
  const {
    bases,
    browsingMode,
    canWriteSelected,
    chunkRequestRef,
    currentFolder,
    documentCap,
    dragActive,
    dragDepthRef,
    fileCount,
    folderName,
    invalidateExcerpts,
    isAtDocumentLimit,
    limits,
    loadBases,
    loadDetail,
    moveBases,
    moveDestination,
    moveTarget,
    previewDocId,
    previewTextAbortRef,
    refreshingPage,
    renameName,
    renameTarget,
    selected,
    selectedIdRef,
    setChunkError,
    setChunkData,
    setChunkLoading,
    setDragActive,
    setFolderModalOpen,
    setFolderName,
    setFolderPages,
    setMdActiveOutlineIndex,
    setMdFindHitCount,
    setMdFindIndex,
    setMdFindOpen,
    setMdFindQuery,
    setMdOutlineOpen,
    setMoveDestination,
    setMoveDocsByBase,
    setMoveLoading,
    setMoveTarget,
    setMoving,
    setPreviewAsMarkdown,
    setPreviewDocId,
    setPreviewFileAvailable,
    setPreviewFilename,
    setPreviewHasOriginal,
    setPreviewKind,
    setPreviewLoading,
    setPreviewMode,
    setPreviewOpen,
    setPreviewText,
    setRefreshingPage,
    setRenameModalOpen,
    setRenameName,
    setRenameTarget,
    setTreeFolderPages,
    setUploadState,
    setWebAction,
    setWebModalOpen,
    setWebPreview,
    setWebUrl,
    supportedDocumentTypes,
    t,
    uploadInFlightRef,
    uploadRef,
    uploadState,
    usable,
    webAction,
    webPreview,
    webUrl,
  } = kbPage;
  const uploadDocuments = async (files: FileList | File[] | null) => {
    if (!selected || !files || !usable || isAtDocumentLimit) return;
    if (uploadInFlightRef.current) return;
    const baseId = selected.id;
    const remaining =
      documentCap === null
        ? Number.POSITIVE_INFINITY
        : Math.max(0, documentCap - fileCount);
    const incoming = Array.from(files);
    const matched = incoming.filter((file) =>
      fileMatchesAccept(file, supportedDocumentTypes),
    );
    const skippedType = incoming.length - matched.length;
    if (skippedType > 0) {
      message.warning(
        t("knowledgeBases.dropUploadUnsupported", { count: skippedType }),
      );
    }
    const chosen = matched.slice(0, remaining);
    if (chosen.length === 0) return;
    if (documentCap !== null && matched.length > remaining) {
      message.warning(
        t("knowledgeBases.documentLimitReached", {
          count: documentCap,
        }),
      );
    }
    const oversized = chosen.filter(
      (file) => file.size > limits.max_document_bytes,
    );
    if (oversized.length > 0) {
      message.error(
        t("knowledgeBases.documentTooLarge", {
          sizeMb: Math.round(limits.max_document_bytes / (1024 * 1024)),
        }),
      );
      if (uploadRef.current) uploadRef.current.value = "";
      return;
    }
    uploadInFlightRef.current = true;
    try {
      for (const [index, file] of chosen.entries()) {
        setUploadState({
          baseId,
          filename: file.name,
          index: index + 1,
          total: chosen.length,
          percent: 0,
        });
        const uploaded = await knowledgeBasesApi.uploadDocument(
          baseId,
          file,
          joinKnowledgePath(currentFolder, file.name),
          (percent) =>
            setUploadState((current) =>
              current &&
              current.baseId === baseId &&
              current.filename === file.name
                ? { ...current, percent }
                : current,
            ),
        );
        if (selectedIdRef.current === baseId) {
          if (
            browsingMode === "v2" &&
            uploaded &&
            typeof uploaded === "object"
          ) {
            setFolderPages((prev) => {
              const existing =
                prev[currentFolder] ?? createEmptyFolderPageState();
              return {
                ...prev,
                [currentFolder]: {
                  ...existing,
                  loaded: true,
                  items: upsertDocumentInItems(existing.items, uploaded),
                },
              };
            });
          } else if (browsingMode !== "v2" && index < chosen.length - 1) {
            // Show each finished file while remaining ones upload (legacy mode).
            void loadDetail(baseId, { silent: true, folder: currentFolder });
          }
        }
      }
      if (selectedIdRef.current === baseId) {
        await loadDetail(baseId, { folder: currentFolder });
      }
      await loadBases();
      message.success(t("knowledgeBases.uploaded"));
    } catch (error) {
      message.error(
        apiErrorMessage(error, t("knowledgeBases.uploadFailed"), t),
      );
    } finally {
      uploadInFlightRef.current = false;
      setUploadState((current) =>
        current?.baseId === baseId ? null : current,
      );
      if (uploadRef.current) uploadRef.current.value = "";
    }
  };

  const uploadingThisBase = uploadState?.baseId === selected?.id;
  const uploadBusy = uploadState !== null;
  const canDropUpload =
    canWriteSelected && usable && !isAtDocumentLimit && !uploadBusy;

  const resetDragActive = () => {
    dragDepthRef.current = 0;
    setDragActive(false);
  };

  const handleDocsDragEnter = (event: DragEvent<HTMLDivElement>) => {
    if (!canDropUpload) return;
    if (![...event.dataTransfer.types].includes("Files")) return;
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current += 1;
    setDragActive(true);
  };

  const handleDocsDragLeave = (event: DragEvent<HTMLDivElement>) => {
    if (!canDropUpload && !dragActive) return;
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setDragActive(false);
  };

  const handleDocsDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (!canDropUpload) return;
    if (![...event.dataTransfer.types].includes("Files")) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = "copy";
  };

  const handleDocsDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    resetDragActive();
    if (!canDropUpload) return;
    void uploadDocuments(event.dataTransfer.files);
  };

  const createFolder = async () => {
    if (!selected) return;
    const name = folderName.trim();
    if (!name) return;
    try {
      await knowledgeBasesApi.createFolder(
        selected.id,
        joinKnowledgePath(currentFolder, name),
      );
      setFolderModalOpen(false);
      setFolderName("");
      if (browsingMode === "v2") {
        setTreeFolderPages({});
      }
      await loadDetail(selected.id, { silent: true, folder: currentFolder });
    } catch (error) {
      message.error(
        apiErrorMessage(error, t("knowledgeBases.createFolderFailed"), t),
      );
    }
  };

  const addWebPage = async (action: "preview" | "add" = "add") => {
    if (!selected || webAction) return;
    const url = webUrl.trim();
    if (!url) return;
    setWebAction(action);
    try {
      if (action === "preview") {
        const preview = await knowledgeBasesApi.previewWebPage(
          selected.id,
          url,
        );
        if (selectedIdRef.current === selected.id) setWebPreview(preview);
        return;
      }
      await knowledgeBasesApi.addWebPage(selected.id, {
        preview_hash: webPreview?.preview_hash,
        url,
        ...(currentFolder ? { path: currentFolder } : {}),
      });
      message.success(t("knowledgeBases.addWebPageSuccess"));
      setWebModalOpen(false);
      setWebUrl("");
      if (selectedIdRef.current === selected.id)
        await loadDetail(selected.id, { silent: true });
    } catch (error) {
      setWebPreview(null);
      message.error(
        apiErrorMessage(error, t("knowledgeBases.addWebPageFailed"), t),
      );
    } finally {
      setWebAction(null);
    }
  };

  const refetchWebPage = async (documentId: string) => {
    if (!selected || refreshingPage) return;
    setRefreshingPage(documentId);
    const done = message.loading(t("knowledgeBases.refetchWebPagePending"), 0);
    try {
      const { changed } = await knowledgeBasesApi.refetchWebPage(
        selected.id,
        documentId,
      );
      message.success(
        t(
          changed
            ? "knowledgeBases.refetchWebPageSuccess"
            : "knowledgeBases.refetchWebPageUnchanged",
        ),
      );
      if (selectedIdRef.current === selected.id)
        await loadDetail(selected.id, { silent: true });
    } catch (error) {
      message.error(
        apiErrorMessage(error, t("knowledgeBases.refetchWebPageFailed"), t),
      );
    } finally {
      done();
      setRefreshingPage(null);
    }
  };

  const openRenameFolder = (document: KnowledgeDocument) => {
    setRenameTarget(document);
    setRenameName(knowledgeBasename(document.path || document.filename));
    setRenameModalOpen(true);
  };

  const openRenameFile = (document: KnowledgeDocument) => {
    const current = knowledgeBasename(document.path || document.filename);
    setRenameTarget(document);
    setRenameName(knowledgeFileNameParts(current).stem);
    setRenameModalOpen(true);
  };

  const renameEntry = async () => {
    if (!selected || !renameTarget) return;
    const trimmed = renameName.trim();
    if (!trimmed) return;
    const current = knowledgeBasename(
      renameTarget.path || renameTarget.filename,
    );
    const next = renameTarget.is_dir
      ? trimmed
      : `${trimmed}${knowledgeFileNameParts(current).suffix}`;
    if (next === current) {
      setRenameModalOpen(false);
      return;
    }
    const renamingFile = !renameTarget.is_dir;
    try {
      await knowledgeBasesApi.renameDocument(
        selected.id,
        renameTarget.id,
        next,
      );
      setRenameModalOpen(false);
      setRenameTarget(null);
      setRenameName("");
      if (previewDocId === renameTarget.id) setPreviewFilename(next);
      await loadDetail(selected.id);
      message.success(
        t(
          renamingFile
            ? "knowledgeBases.renameFileSuccess"
            : "knowledgeBases.renameFolderSuccess",
        ),
      );
    } catch (error) {
      message.error(
        apiErrorMessage(
          error,
          t(
            renamingFile
              ? "knowledgeBases.renameFileFailed"
              : "knowledgeBases.renameFolderFailed",
          ),
          t,
        ),
      );
    }
  };

  const openMoveEntry = async (document: KnowledgeDocument) => {
    setMoveTarget(document);
    setMoveDestination(null);
    if (browsingMode === "v2") {
      // KnowledgeMoveModal lazily loads writable base folders in v2 mode.
      setMoveDocsByBase({});
      setMoveLoading(false);
      return;
    }
    const others = moveBases.filter((base) => base.id !== selected?.id);
    if (!others.length) {
      setMoveDocsByBase({});
      return;
    }
    setMoveLoading(true);
    const loaded = await Promise.allSettled(
      others.map((base) => knowledgeBasesApi.listDocuments(base.id)),
    );
    const byBase: Record<string, KnowledgeDocument[]> = {};
    loaded.forEach((result, index) => {
      if (result.status === "fulfilled")
        byBase[others[index].id] = result.value;
    });
    setMoveDocsByBase(byBase);
    setMoveLoading(false);
  };

  const moveEntry = async (destinationOverride?: {
    kbId: string;
    path: string;
  }) => {
    const dest = destinationOverride ?? moveDestination;
    if (!selected || !moveTarget || dest === null) return;
    setMoving(true);
    try {
      await knowledgeBasesApi.moveDocument(
        selected.id,
        moveTarget.id,
        dest.path,
        dest.kbId,
      );
      setMoveTarget(null);
      if (browsingMode === "v2") {
        setFolderPages({});
        setTreeFolderPages({});
        invalidateExcerpts("all");
      }
      await loadDetail(selected.id, { folder: currentFolder });
      const destBase = bases.find((base) => base.id === dest.kbId);
      if (destBase && destBase.id !== selected.id) {
        await loadBases();
        message.success(
          t("knowledgeBases.moveSuccessTo", { name: destBase.name }),
        );
      } else {
        message.success(t("knowledgeBases.moveSuccess"));
      }
    } catch (error) {
      message.error(apiErrorMessage(error, t("knowledgeBases.moveFailed"), t));
    } finally {
      setMoving(false);
    }
  };

  const deleteDocument = async (documentId: string) => {
    if (!selected) return;
    try {
      await knowledgeBasesApi.deleteDocument(selected.id, documentId);
      if (browsingMode === "v2") {
        setTreeFolderPages({});
        invalidateExcerpts([documentId]);
      }
      await loadDetail(selected.id, { folder: currentFolder });
      await loadBases();
    } catch (error) {
      message.error(
        apiErrorMessage(error, t("knowledgeBases.deleteFailed"), t),
      );
    }
  };

  const rebuildDocument = async (documentId: string) => {
    if (!selected) return;
    try {
      await knowledgeBasesApi.reindexDocument(selected.id, documentId);
      message.success(t("knowledgeBases.rebuildDocumentSuccess"));
      if (browsingMode === "v2") {
        invalidateExcerpts([documentId]);
      }
      await loadDetail(selected.id, { folder: currentFolder });
    } catch (error) {
      message.error(
        apiErrorMessage(error, t("knowledgeBases.rebuildDocumentFailed"), t),
      );
    }
  };

  const loadDocumentChunks = async (kbId: string, documentId: string) => {
    const request = ++chunkRequestRef.current;
    setChunkLoading(true);
    setChunkError(null);
    try {
      const body = await knowledgeBasesApi.listDocumentChunks(kbId, documentId);
      if (chunkRequestRef.current !== request) return;
      setChunkData(body);
    } catch (error) {
      if (chunkRequestRef.current !== request) return;
      setChunkData(null);
      setChunkError(
        apiErrorMessage(error, t("knowledgeBases.chunksFailed"), t),
      );
    } finally {
      if (chunkRequestRef.current === request) setChunkLoading(false);
    }
  };

  const openDocumentPreview = async (
    document: KnowledgeDocument,
    mode: "file" | "chunks" = "file",
  ) => {
    if (!selected || document.is_dir) return;
    const filePreview = canPreviewKnowledgeDocument(document);
    const chunkPreview = (document.chunk_count ?? 0) > 0;
    if (mode === "file" && !filePreview) return;
    if (!filePreview && !chunkPreview) return;
    const rich = canRichPreviewKnowledgeDocument(document);
    const kind = rich ? getDocKind(document.filename) : null;
    const asMarkdown = isKnowledgeMarkdownDocument(document);
    previewTextAbortRef.current?.abort();
    const abort = new AbortController();
    previewTextAbortRef.current = abort;
    setPreviewOpen(true);
    setPreviewFilename(document.filename);
    setPreviewKind(kind);
    setPreviewDocId(document.id);
    setPreviewHasOriginal(canDownloadKnowledgeOriginal(document));
    setPreviewAsMarkdown(asMarkdown);
    setPreviewText("");
    setMdOutlineOpen(true);
    setMdActiveOutlineIndex(0);
    setMdFindOpen(false);
    setMdFindQuery("");
    setMdFindIndex(0);
    setMdFindHitCount(0);
    setPreviewFileAvailable(filePreview);
    setPreviewMode(filePreview ? mode : "chunks");
    setChunkData(null);
    setChunkError(null);
    if (mode === "chunks" || !filePreview) {
      void loadDocumentChunks(selected.id, document.id);
    }
    if (!filePreview) {
      setPreviewLoading(false);
      setPreviewText("");
      return;
    }
    if (kind) {
      setPreviewLoading(false);
      return;
    }
    setPreviewLoading(true);
    try {
      // Prefer raw UTF-8 for editable text so markdown preview matches the file.
      if (asMarkdown || isEditableKnowledgeDocument(document)) {
        const payload = await knowledgeBasesApi.getTextDocument(
          selected.id,
          document.id,
        );
        if (abort.signal.aborted) return;
        setPreviewFilename(payload.filename);
        setPreviewText(
          payload.text.trim() ? payload.text : t("knowledgeBases.previewEmpty"),
        );
      } else {
        const preview = await knowledgeBasesApi.previewDocument(
          selected.id,
          document.id,
        );
        if (abort.signal.aborted) return;
        setPreviewFilename(preview.filename);
        setPreviewText(
          preview.text.trim() ? preview.text : t("knowledgeBases.previewEmpty"),
        );
      }
    } catch (error) {
      if (abort.signal.aborted) return;
      setPreviewOpen(false);
      message.error(
        apiErrorMessage(error, t("knowledgeBases.previewFailed"), t),
      );
    } finally {
      if (!abort.signal.aborted) setPreviewLoading(false);
    }
  };

  const downloadDocumentOriginal = async (
    documentId: string,
    filename: string,
  ) => {
    if (!selected) return;
    try {
      const blob = await knowledgeBasesApi.fetchDocumentFile(
        selected.id,
        documentId,
        "attachment",
      );
      await saveBlobAsFile(blob, filename || "download");
    } catch (error) {
      message.error(
        apiErrorMessage(error, t("knowledgeBases.downloadOriginalFailed"), t),
      );
    }
  };

  return {
    uploadDocuments,
    uploadingThisBase,
    uploadBusy,
    canDropUpload,
    resetDragActive,
    handleDocsDragEnter,
    handleDocsDragLeave,
    handleDocsDragOver,
    handleDocsDrop,
    createFolder,
    addWebPage,
    refetchWebPage,
    openRenameFolder,
    openRenameFile,
    renameEntry,
    openMoveEntry,
    moveEntry,
    deleteDocument,
    rebuildDocument,
    loadDocumentChunks,
    openDocumentPreview,
    downloadDocumentOriginal,
  };
}

export type KnowledgeBasesDocumentActions = ReturnType<
  typeof useKnowledgeDocumentActions
>;
