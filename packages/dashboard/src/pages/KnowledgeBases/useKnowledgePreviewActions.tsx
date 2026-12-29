import { useCallback, useEffect } from "react";
import { Dropdown, Tooltip, cn, type MenuProps } from "@octop/ui";
import {
  Download,
  Eye,
  ExternalLink,
  Folder,
  FolderInput,
  Globe,
  MoreHorizontal,
  Pencil,
  PencilLine,
  RefreshCw,
  Trash2,
} from "lucide-react";
import {
  knowledgeBasesApi,
  type KnowledgeDocument,
} from "@/api/modules/knowledgeBases";
import { OctopCardChip, OctopCardMoreBtn } from "@/components/OctopCard";
import { OctopEmptyMascot } from "@/components/EmptyState";
import { apiErrorMessage } from "@/utils/apiError";
import { knowledgeBasename } from "./knowledgeFolder";
import { resolveKnowledgeDeepLink } from "./knowledgeDeepLink";
import {
  canDownloadKnowledgeOriginal,
  canPreviewKnowledgeDocument,
  isEditableKnowledgeDocument,
} from "@/utils/knowledgeDocPreview";
import { type TextDocumentFormat } from "./TextDocumentEditorModal";
import {
  CATALOG_VIEW_STORAGE_KEY,
  DOCS_VIEW_STORAGE_KEY,
  EMPTY_LAYOUT_CLASS,
  fileExtensionLabel,
} from "./knowledgeBasesShared";
import type { KnowledgeBasesState } from "./useKnowledgeBasesState";
import type { KnowledgeBasesDerived } from "./useKnowledgeBasesDerived";
import type { KnowledgeBasesLoaders } from "./useKnowledgeBasesLoaders";
import type { KnowledgeBasesBaseActions } from "./useKnowledgeBasesBaseActions";
import type { KnowledgeBasesDocumentActions } from "./useKnowledgeDocumentActions";

export function useKnowledgePreviewActions(
  kbPage: KnowledgeBasesState &
    KnowledgeBasesDerived &
    KnowledgeBasesLoaders &
    KnowledgeBasesBaseActions &
    KnowledgeBasesDocumentActions,
) {
  const {
    bases,
    browsingMode,
    canWriteSelected,
    currentFolder,
    deepLinkConsumedRef,
    deleteDocument,
    detailLoading,
    documents,
    downloadDocumentOriginal,
    featureEnabled,
    handleBaseForbidden,
    loadDetail,
    loading,
    message,
    modal,
    openDocumentPreview,
    openMoveEntry,
    openRenameFile,
    openRenameFolder,
    previewDocId,
    rebuildDocument,
    refetchWebPage,
    refreshingPage,
    searchParams,
    selectBase,
    selected,
    setCatalogView,
    setCurrentFolder,
    setDocsView,
    setNavigationDocs,
    setSearchParams,
    setTextEditorContent,
    setTextEditorDocId,
    setTextEditorFormat,
    setTextEditorLoading,
    setTextEditorMode,
    setTextEditorName,
    setTextEditorOpen,
    setTextEditorSaving,
    t,
    textEditorDocId,
    textEditorMode,
    usable,
  } = kbPage;
  // Depend on selected.id (not the whole selected object). Silent indexing
  // polls call setSelected(base) every 2.5s with a new object reference; that
  // used to recreate fetchBlob and re-run DocumentPreviewCore's load effect,
  // aborting slow Office parsers (docx/pptx/xlsx) while fast PDF survived.
  const selectedId = selected?.id;
  const fetchPreviewBlob = useCallback(
    async (
      onProgress?: (loaded: number, total: number) => void,
      signal?: AbortSignal,
    ) => {
      if (!selectedId || !previewDocId) {
        throw new Error("missing knowledge document preview target");
      }
      return knowledgeBasesApi.fetchDocumentFile(
        selectedId,
        previewDocId,
        "inline",
        onProgress,
        signal,
      );
    },
    [selectedId, previewDocId],
  );

  useEffect(() => {
    const kb = searchParams.get("kb");
    const doc = searchParams.get("doc");
    if (!kb || !doc) return;
    const key = `${kb}:${doc}`;
    if (deepLinkConsumedRef.current === key) return;
    if (bases.length === 0) return;

    const clearDeepLinkParams = () => {
      const next = new URLSearchParams(searchParams);
      next.delete("kb");
      next.delete("doc");
      setSearchParams(next, { replace: true });
    };

    const base = bases.find((row) => row.id === kb);
    if (!base) {
      deepLinkConsumedRef.current = key;
      message.error(t("chat.citationDeepLinkFailed"));
      clearDeepLinkParams();
      return;
    }

    if (selected?.id !== kb) {
      selectBase(base);
      return;
    }

    if (browsingMode === "v2") {
      if (detailLoading) return;
      const inCurrent = kbPage.folderEntries.find((row) => row.id === doc);
      if (inCurrent) {
        deepLinkConsumedRef.current = key;
        setCurrentFolder(currentFolder);
        void openDocumentPreview(inCurrent);
        void knowledgeBasesApi
          .listDocumentNavigation(kb)
          .then((nav) => setNavigationDocs(nav))
          .catch(() => undefined);
        clearDeepLinkParams();
        return;
      }
      deepLinkConsumedRef.current = key;
      void knowledgeBasesApi
        .batchDocuments(kb, { ids: [doc], view: "metadata" })
        .then((rows) => {
          const target = rows[0];
          if (!target) {
            message.error(t("chat.citationDeepLinkFailed"));
            return;
          }
          const folder = target.path
            ? target.path.split("/").slice(0, -1).join("/")
            : "";
          setCurrentFolder(folder);
          void openDocumentPreview(target);
          void knowledgeBasesApi
            .listDocumentNavigation(kb)
            .then((nav) => setNavigationDocs(nav))
            .catch(() => undefined);
        })
        .catch(() => {
          message.error(t("chat.citationDeepLinkFailed"));
        })
        .finally(() => {
          clearDeepLinkParams();
        });
      return;
    }

    if (detailLoading) return;

    const resolved = resolveKnowledgeDeepLink({
      kb,
      doc,
      bases,
      documents,
    });
    if (!resolved) {
      deepLinkConsumedRef.current = key;
      message.error(t("chat.citationDeepLinkFailed"));
      clearDeepLinkParams();
      return;
    }

    deepLinkConsumedRef.current = key;
    setCurrentFolder(resolved.folder);
    const full = documents.find((row) => row.id === resolved.document.id);
    if (full) {
      void openDocumentPreview(full);
    }
    clearDeepLinkParams();
    // selectBase / openDocumentPreview are stable-enough for this one-shot deep link;
    // including them would re-fire while loadDetail is in flight.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- deep-link one-shot
  }, [
    bases,
    browsingMode,
    detailLoading,
    documents,
    handleBaseForbidden,
    message,
    searchParams,
    selected?.id,
    setSearchParams,
    t,
  ]);

  const openCreateTextDocument = () => {
    setTextEditorMode("create");
    setTextEditorDocId(null);
    setTextEditorName("");
    setTextEditorFormat("md");
    setTextEditorContent("");
    setTextEditorLoading(false);
    setTextEditorOpen(true);
  };

  const openEditTextDocument = async (document: KnowledgeDocument) => {
    if (!selected) return;
    setTextEditorMode("edit");
    setTextEditorDocId(document.id);
    setTextEditorName(document.filename);
    setTextEditorFormat(
      document.filename.toLowerCase().endsWith(".txt") ||
        document.content_type === "text/plain"
        ? "txt"
        : "md",
    );
    setTextEditorContent("");
    setTextEditorOpen(true);
    setTextEditorLoading(true);
    try {
      const payload = await knowledgeBasesApi.getTextDocument(
        selected.id,
        document.id,
      );
      setTextEditorContent(payload.text);
      setTextEditorName(payload.filename);
      setTextEditorFormat(
        payload.content_type === "text/plain" ||
          payload.filename.toLowerCase().endsWith(".txt")
          ? "txt"
          : "md",
      );
    } catch (error) {
      setTextEditorOpen(false);
      message.error(
        apiErrorMessage(error, t("knowledgeBases.editDocumentFailed"), t),
      );
    } finally {
      setTextEditorLoading(false);
    }
  };

  const saveTextDocument = async (values: {
    name: string;
    format: TextDocumentFormat;
    content: string;
  }) => {
    if (!selected) return;
    setTextEditorSaving(true);
    try {
      if (textEditorMode === "create") {
        await knowledgeBasesApi.createTextDocument(selected.id, {
          name: values.name,
          format: values.format,
          content: values.content,
          path: currentFolder || undefined,
        });
        message.success(t("knowledgeBases.createFileSuccess"));
      } else if (textEditorDocId) {
        await knowledgeBasesApi.updateTextDocument(
          selected.id,
          textEditorDocId,
          values.content,
        );
        message.success(t("knowledgeBases.editDocumentSuccess"));
      }
      setTextEditorOpen(false);
      await loadDetail(selected.id);
    } catch (error) {
      message.error(
        apiErrorMessage(
          error,
          textEditorMode === "create"
            ? t("knowledgeBases.createFileFailed")
            : t("knowledgeBases.editDocumentFailed"),
          t,
        ),
      );
    } finally {
      setTextEditorSaving(false);
    }
  };

  const documentMenuItems = (
    document: KnowledgeDocument,
  ): MenuProps["items"] => {
    const sourceItems: MenuProps["items"] = [];
    if (!document.is_dir && document.source_url?.startsWith("https://")) {
      const sourceUrl = document.source_url;
      sourceItems.push({
        key: "source",
        icon: <ExternalLink size={14} />,
        label: t("knowledgeBases.openSourcePage"),
        onClick: ({ domEvent }) => {
          domEvent.stopPropagation();
          window.open(sourceUrl, "_blank", "noopener,noreferrer");
        },
      });
    }
    if (!canWriteSelected) return sourceItems;
    const confirmDelete = () => {
      modal.confirm({
        title: document.is_dir
          ? t("knowledgeBases.deleteFolderConfirm")
          : t("knowledgeBases.deleteDocumentConfirm"),
        okText: t("common.delete"),
        cancelText: t("common.cancel"),
        okButtonProps: { danger: true },
        onOk: () => deleteDocument(document.id),
      });
    };
    const items: MenuProps["items"] = [
      {
        key: "rename",
        icon: <PencilLine size={14} />,
        label: document.is_dir
          ? t("knowledgeBases.renameFolder")
          : t("knowledgeBases.renameFile"),
        onClick: ({ domEvent }) => {
          domEvent.stopPropagation();
          if (document.is_dir) openRenameFolder(document);
          else openRenameFile(document);
        },
      },
    ];
    if (!document.is_dir) {
      items.push({
        key: "rebuild",
        icon: <RefreshCw size={14} />,
        label: t("knowledgeBases.rebuildDocument"),
        onClick: ({ domEvent }) => {
          domEvent.stopPropagation();
          modal.confirm({
            title: t("knowledgeBases.rebuildDocumentConfirm"),
            okText: t("common.confirm"),
            cancelText: t("common.cancel"),
            onOk: () => rebuildDocument(document.id),
          });
        },
      });
    }
    if (sourceItems.length) {
      items.push(
        {
          key: "refetch",
          disabled:
            !!refreshingPage || !["ready", "failed"].includes(document.status),
          icon: <Globe size={14} />,
          label: t("knowledgeBases.refetchWebPage"),
          onClick: ({ domEvent }) => {
            domEvent.stopPropagation();
            void refetchWebPage(document.id);
          },
        },
        ...sourceItems,
      );
    }
    items.push(
      {
        key: "move",
        icon: <FolderInput size={14} />,
        label: t("knowledgeBases.moveEntry"),
        onClick: ({ domEvent }) => {
          domEvent.stopPropagation();
          void openMoveEntry(document);
        },
      },
      { type: "divider" },
      {
        key: "delete",
        danger: true,
        icon: <Trash2 size={14} />,
        label: t("common.delete"),
        onClick: ({ domEvent }) => {
          domEvent.stopPropagation();
          confirmDelete();
        },
      },
    );
    return items;
  };

  const renderDocumentMenu = (document: KnowledgeDocument) => {
    const items = documentMenuItems(document);
    if (!items?.length) return null;
    return (
      <Dropdown menu={{ items }} trigger={["click"]} placement="bottomRight">
        <OctopCardMoreBtn
          aria-label={t("common.more")}
          onClick={(event) => event.stopPropagation()}
        >
          <MoreHorizontal size={15} />
        </OctopCardMoreBtn>
      </Dropdown>
    );
  };

  const renderDocumentQuickActions = (
    document: KnowledgeDocument,
    slot: "start" | "end" | "all" = "all",
  ) => {
    const canPreview = canPreviewKnowledgeDocument(document);
    const canDownload = canDownloadKnowledgeOriginal(document);
    const canEdit =
      canWriteSelected &&
      !document.is_dir &&
      isEditableKnowledgeDocument(document);
    if (document.is_dir) {
      if (slot === "end") return null;
      return (
        <OctopCardChip
          onClick={(event) => {
            event.stopPropagation();
            setCurrentFolder(document.path || document.filename);
          }}
        >
          <Folder size={12} />
          {t("knowledgeBases.openFolder")}
        </OctopCardChip>
      );
    }
    const preview =
      slot === "end" ? null : (
        <Tooltip
          title={
            canPreview ? undefined : t("knowledgeBases.previewUnsupported")
          }
        >
          <span>
            <OctopCardChip
              disabled={!canPreview}
              onClick={(event) => {
                event.stopPropagation();
                if (canPreview) void openDocumentPreview(document);
              }}
            >
              <Eye size={12} />
              {t("knowledgeBases.previewDocument")}
            </OctopCardChip>
          </span>
        </Tooltip>
      );
    const download =
      slot === "end" || !canDownload ? null : (
        <OctopCardChip
          onClick={(event) => {
            event.stopPropagation();
            void downloadDocumentOriginal(document.id, document.filename);
          }}
        >
          <Download size={12} />
          {t("knowledgeBases.downloadOriginal")}
        </OctopCardChip>
      );
    const edit =
      slot === "start" || !canEdit ? null : (
        <OctopCardChip
          onClick={(event) => {
            event.stopPropagation();
            void openEditTextDocument(document);
          }}
        >
          <Pencil size={12} />
          {t("knowledgeBases.editDocument")}
        </OctopCardChip>
      );
    return (
      <>
        {preview}
        {download}
        {edit}
      </>
    );
  };

  const renderEntryName = (
    document: KnowledgeDocument,
    nameClass?: string,
    options?: { extension?: boolean; rename?: boolean },
  ) => {
    const showExtension = options?.extension !== false;
    const showRename = options?.rename !== false;
    const name = knowledgeBasename(document.path || document.filename);
    const ext =
      showExtension && !document.is_dir ? fileExtensionLabel(name) : "";
    return (
      <>
        <span className="group/filename inline-flex max-w-full min-w-0 flex-[0_1_auto] items-center gap-0.5">
          <span
            className={cn(
              "min-w-0 overflow-hidden text-ellipsis whitespace-nowrap",
              nameClass,
            )}
            title={document.path || name}
          >
            {name}
          </span>
          {showRename && canWriteSelected && !document.is_dir ? (
            <Tooltip title={t("knowledgeBases.renameFile")}>
              <button
                type="button"
                className="m-0 inline-flex size-4.5 flex-none cursor-pointer items-center justify-center rounded border-0 bg-transparent p-0 text-muted-foreground hover:bg-muted hover:text-primary [@media(hover:hover)_and_(pointer:fine)]:hidden [@media(hover:hover)_and_(pointer:fine)]:group-hover/filename:inline-flex [@media(hover:hover)_and_(pointer:fine)]:group-focus-within/filename:inline-flex"
                data-kb-doc-actions=""
                aria-label={t("knowledgeBases.renameFile")}
                onClick={(event) => {
                  event.stopPropagation();
                  openRenameFile(document);
                }}
              >
                <PencilLine size={13} strokeWidth={2} aria-hidden />
              </button>
            </Tooltip>
          ) : null}
        </span>
        {ext ? (
          <span className="shrink-0 rounded bg-muted px-1.25 py-0 text-[11.5px] leading-[18px] font-semibold tracking-[0.02em] text-muted-foreground">
            {ext}
          </span>
        ) : null}
      </>
    );
  };

  const showEnableGuide = !loading && !featureEnabled;
  const showUnavailableBanner = !loading && featureEnabled && !usable;
  const showEmptyGuide = !loading && usable && bases.length === 0;
  const emptyLayoutClassName = EMPTY_LAYOUT_CLASS;
  const setupMascot = <OctopEmptyMascot />;

  const onCatalogViewChange = (value: string | number) => {
    const mode = value === "table" ? "table" : "card";
    setCatalogView(mode);
    localStorage.setItem(CATALOG_VIEW_STORAGE_KEY, mode);
  };

  const onDocsViewChange = (value: string | number) => {
    const mode = value === "table" ? "table" : "card";
    setDocsView(mode);
    localStorage.setItem(DOCS_VIEW_STORAGE_KEY, mode);
  };
  return {
    selectedId,
    fetchPreviewBlob,
    openCreateTextDocument,
    openEditTextDocument,
    saveTextDocument,
    documentMenuItems,
    renderDocumentMenu,
    renderDocumentQuickActions,
    renderEntryName,
    showEnableGuide,
    showUnavailableBanner,
    showEmptyGuide,
    emptyLayoutClassName,
    setupMascot,
    onCatalogViewChange,
    onDocsViewChange,
  };
}

export type KnowledgeBasesPreviewActions = ReturnType<
  typeof useKnowledgePreviewActions
>;
