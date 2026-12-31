import { message } from "@octop/ui";
import { useCallback, useEffect, useMemo } from "react";
import { Folder } from "lucide-react";
import { knowledgeBasesApi } from "@/api/modules/knowledgeBases";
import { apiErrorMessage } from "@/utils/apiError";
import { KNOWLEDGE_DOC_TREE_ROOT, knowledgeBasename } from "./knowledgeFolder";
import {
  KB_EXCERPT_BATCH_SIZE,
  KB_PAGE_SIZE,
  createEmptyFolderPageState,
  extractTreeFoldersFromAllPage,
  isAbortError,
  isCursorInvalidApiError,
  isForbiddenApiError,
  mergePageItems,
  shouldAcceptExcerptResponse,
} from "./knowledgeBrowserState";
import {
  DOC_TREE_FOLDER_ICON_CLASS,
  DOC_TREE_NAME_CLASS,
  DOC_TREE_NODE_CLASS,
  treeLoadMoreKey,
  type DocTreeNode,
} from "./knowledgeBasesShared";
import type { KnowledgeBasesState } from "./useKnowledgeBasesState";
import type { KnowledgeBasesDerived } from "./useKnowledgeBasesDerived";

export function useKnowledgeBrowserLoaders(
  kbPage: KnowledgeBasesState & KnowledgeBasesDerived,
  handleBaseForbidden: () => void,
) {
  const {
    baseView,
    browsingGenRef,
    browsingMode,
    currentFolder,
    currentPageKey,
    documentSearch,
    inBase,
    excerptCacheRef,
    excerptInflightRef,
    excerptSyncTick,
    folderAbortRef,
    folderEntries,
    folderGenRef,
    folderPages,
    getDocEpoch,
    selected,
    selectedIdRef,
    setExcerptLoadingIds,
    setExcerptsById,
    setFolderPages,
    setTreeFolderPages,
    setVisibleRange,
    showDocsCards,
    t,
    treeAbortRef,
    treeFolderPages,
    treeGenRef,
    visibleRange,
  } = kbPage;

  const loadFolderPage = useCallback(
    async (
      baseId: string,
      folder: string,
      options?: {
        afterId?: string | null;
        silent?: boolean;
        search?: KnowledgeBasesDerived["documentSearch"];
        retryOnCursorInvalid?: boolean;
      },
    ) => {
      const key = options?.search?.key ?? folder;
      const afterId = options?.afterId ?? null;
      const isLoadMore = Boolean(afterId);
      const gen = (folderGenRef.current.get(key) ?? 0) + 1;
      folderGenRef.current.set(key, gen);
      folderAbortRef.current.get(key)?.abort();
      const ctrl = new AbortController();
      folderAbortRef.current.set(key, ctrl);
      const scopeGen = browsingGenRef.current;

      if (!options?.silent) {
        setFolderPages((prev) => {
          const existing = prev[key] ?? createEmptyFolderPageState();
          return {
            ...prev,
            [key]: {
              ...existing,
              loading: isLoadMore ? existing.loading : true,
              loadingMore: isLoadMore ? true : existing.loadingMore,
              error: null,
            },
          };
        });
      }

      try {
        const rows = await knowledgeBasesApi.listDocuments(baseId, folder, {
          limit: KB_PAGE_SIZE,
          afterId: afterId || undefined,
          kind: "all",
          q: options?.search?.q,
          status: options?.search?.status,
          includeExcerpt: false,
          signal: ctrl.signal,
        });
        if (
          ctrl.signal.aborted ||
          browsingGenRef.current !== scopeGen ||
          folderGenRef.current.get(key) !== gen ||
          selectedIdRef.current !== baseId
        ) {
          return;
        }
        const hasMore = rows.length >= KB_PAGE_SIZE;
        const nextAfterId = hasMore
          ? (rows[rows.length - 1]?.id ?? null)
          : null;
        setFolderPages((prev) => {
          const existing = prev[key] ?? createEmptyFolderPageState();
          return {
            ...prev,
            [key]: {
              ...existing,
              items: isLoadMore ? mergePageItems(existing.items, rows) : rows,
              hasMore,
              nextAfterId,
              loading: false,
              loadingMore: false,
              loaded: true,
              stale: false,
              reindexPendingCalibration: false,
              error: null,
            },
          };
        });
      } catch (error) {
        if (isAbortError(error)) return;
        if (
          ctrl.signal.aborted ||
          browsingGenRef.current !== scopeGen ||
          folderGenRef.current.get(key) !== gen ||
          selectedIdRef.current !== baseId
        ) {
          return;
        }
        if (isForbiddenApiError(error)) {
          handleBaseForbidden();
          message.error(
            apiErrorMessage(error, t("knowledgeBases.loadFailed"), t),
          );
          return;
        }
        if (
          isLoadMore &&
          isCursorInvalidApiError(error) &&
          options?.retryOnCursorInvalid !== false
        ) {
          await loadFolderPage(baseId, folder, {
            search: options?.search,
            silent: options?.silent,
            retryOnCursorInvalid: false,
          });
          return;
        }
        const errorText = apiErrorMessage(
          error,
          t("knowledgeBases.loadFailed"),
          t,
        );
        setFolderPages((prev) => {
          const existing = prev[key] ?? createEmptyFolderPageState();
          return {
            ...prev,
            [key]: {
              ...existing,
              loading: false,
              loadingMore: false,
              error: errorText,
            },
          };
        });
        if (!options?.silent) message.error(errorText);
      } finally {
        if (folderAbortRef.current.get(key) === ctrl) {
          folderAbortRef.current.delete(key);
        }
      }
    },
    [
      browsingGenRef,
      folderAbortRef,
      folderGenRef,
      handleBaseForbidden,
      selectedIdRef,
      setFolderPages,
      t,
    ],
  );

  // Only retain the active search. Refetch after a detail refresh (e.g. a mutation).
  useEffect(() => {
    if (
      !inBase ||
      !selected ||
      browsingMode !== "v2" ||
      baseView !== "docs" ||
      !documentSearch
    )
      return;
    const { key } = documentSearch;
    const controllers = folderAbortRef.current;
    const generations = folderGenRef.current;
    void loadFolderPage(selected.id, currentFolder, { search: documentSearch });
    return () => {
      controllers.get(key)?.abort();
      controllers.delete(key);
      generations.delete(key);
      setFolderPages((prev) => {
        if (!prev[key]) return prev;
        const next = { ...prev };
        delete next[key];
        return next;
      });
    };
  }, [
    baseView,
    browsingMode,
    currentFolder,
    documentSearch,
    folderAbortRef,
    folderGenRef,
    inBase,
    loadFolderPage,
    selected,
    setFolderPages,
  ]);

  const loadTreeFolderPage = useCallback(
    async (
      baseId: string,
      folder: string,
      options?: { afterId?: string | null; retryOnCursorInvalid?: boolean },
    ) => {
      const afterId = options?.afterId ?? null;
      const isLoadMore = Boolean(afterId);
      const gen = (treeGenRef.current.get(folder) ?? 0) + 1;
      treeGenRef.current.set(folder, gen);
      treeAbortRef.current.get(folder)?.abort();
      const ctrl = new AbortController();
      treeAbortRef.current.set(folder, ctrl);
      const scopeGen = browsingGenRef.current;

      setTreeFolderPages((prev) => {
        const existing = prev[folder] ?? {
          folders: [],
          hasMore: false,
          nextAfterId: null,
          loading: false,
          loadingMore: false,
          loaded: false,
        };
        return {
          ...prev,
          [folder]: {
            ...existing,
            loading: !isLoadMore,
            loadingMore: isLoadMore,
          },
        };
      });

      try {
        const rows = await knowledgeBasesApi.listDocuments(baseId, folder, {
          limit: KB_PAGE_SIZE,
          afterId: afterId || undefined,
          kind: "folders",
          includeExcerpt: false,
          signal: ctrl.signal,
        });
        if (
          browsingGenRef.current !== scopeGen ||
          treeGenRef.current.get(folder) !== gen ||
          selectedIdRef.current !== baseId
        ) {
          return;
        }
        const foldersOnly = rows.filter((row) => row.is_dir);
        const hasMore = rows.length >= KB_PAGE_SIZE;
        const nextAfterId = hasMore
          ? (rows[rows.length - 1]?.id ?? null)
          : null;
        setTreeFolderPages((prev) => {
          const existing = prev[folder];
          return {
            ...prev,
            [folder]: {
              folders:
                isLoadMore && existing
                  ? mergePageItems(existing.folders, foldersOnly)
                  : foldersOnly,
              hasMore,
              nextAfterId,
              loading: false,
              loadingMore: false,
              loaded: true,
            },
          };
        });
      } catch (error) {
        if (isAbortError(error)) return;
        if (
          browsingGenRef.current !== scopeGen ||
          treeGenRef.current.get(folder) !== gen ||
          selectedIdRef.current !== baseId
        ) {
          return;
        }
        if (isForbiddenApiError(error)) {
          handleBaseForbidden();
          return;
        }
        if (
          isLoadMore &&
          isCursorInvalidApiError(error) &&
          options?.retryOnCursorInvalid !== false
        ) {
          await loadTreeFolderPage(baseId, folder, {
            retryOnCursorInvalid: false,
          });
          return;
        }
        setTreeFolderPages((prev) => {
          const existing = prev[folder];
          if (!existing) return prev;
          return {
            ...prev,
            [folder]: { ...existing, loading: false, loadingMore: false },
          };
        });
      } finally {
        if (treeAbortRef.current.get(folder) === ctrl) {
          treeAbortRef.current.delete(folder);
        }
      }
    },
    [
      browsingGenRef,
      handleBaseForbidden,
      selectedIdRef,
      setTreeFolderPages,
      treeAbortRef,
      treeGenRef,
    ],
  );

  const v2DocTreeData = useMemo<DocTreeNode[] | null>(() => {
    if (browsingMode !== "v2") return null;
    const resolveSlice = (folder: string) => {
      const explicit = treeFolderPages[folder];
      if (explicit?.loaded) return explicit;
      const fromAll = extractTreeFoldersFromAllPage(folderPages[folder]);
      if (fromAll) {
        return {
          folders: fromAll.folders,
          hasMore: fromAll.hasMore,
          nextAfterId: fromAll.nextAfterId,
          loading: false,
          loadingMore: false,
          loaded: true,
        };
      }
      return null;
    };

    const buildNodes = (folder: string): DocTreeNode[] | undefined => {
      const slice = resolveSlice(folder);
      if (!slice) return undefined;
      const nodes: DocTreeNode[] = slice.folders.map((row) => {
        const path = row.path || row.filename;
        const name = knowledgeBasename(path);
        const childSlice = resolveSlice(path);
        const children = buildNodes(path);
        const isLeaf = Boolean(
          childSlice && childSlice.folders.length === 0 && !childSlice.hasMore,
        );
        return {
          key: path,
          path,
          isDir: true,
          isLeaf,
          title: (
            <span className={DOC_TREE_NODE_CLASS}>
              <Folder
                size={13}
                className={DOC_TREE_FOLDER_ICON_CLASS}
                aria-hidden
              />
              <span className={DOC_TREE_NAME_CLASS} title={name}>
                {name}
              </span>
            </span>
          ),
          children,
        };
      });

      if (slice.hasMore && slice.nextAfterId) {
        const afterId = slice.nextAfterId;
        nodes.push({
          key: treeLoadMoreKey(folder),
          path: folder,
          isDir: false,
          isLeaf: true,
          selectable: false,
          isLoadMore: true,
          title: (
            <button
              type="button"
              className="cursor-pointer border-0 bg-transparent p-0 text-xs text-primary hover:not-disabled:underline disabled:cursor-not-allowed disabled:opacity-60"
              disabled={slice.loadingMore}
              onClick={(event) => {
                event.stopPropagation();
                const baseId = selectedIdRef.current;
                if (!baseId) return;
                void loadTreeFolderPage(baseId, folder, { afterId });
              }}
            >
              {slice.loadingMore
                ? t("knowledgeBases.loadingMore")
                : t("knowledgeBases.loadMore")}
            </button>
          ),
        });
      }
      return nodes;
    };

    const rootSlice = resolveSlice("");
    return [
      {
        key: KNOWLEDGE_DOC_TREE_ROOT,
        path: "",
        isDir: true,
        isLeaf: Boolean(
          rootSlice && rootSlice.folders.length === 0 && !rootSlice.hasMore,
        ),
        title: (
          <span className={DOC_TREE_NODE_CLASS}>
            <Folder
              size={13}
              className={DOC_TREE_FOLDER_ICON_CLASS}
              aria-hidden
            />
            <span className={DOC_TREE_NAME_CLASS}>
              {t("knowledgeBases.documents")}
            </span>
          </span>
        ),
        children: buildNodes(""),
      },
    ];
  }, [
    browsingMode,
    folderPages,
    loadTreeFolderPage,
    selectedIdRef,
    t,
    treeFolderPages,
  ]);

  const handleLoadMoreCurrentFolder = useCallback(() => {
    const baseId = selectedIdRef.current;
    if (!baseId || browsingMode !== "v2") return;
    const page = folderPages[currentPageKey];
    if (!page || !page.hasMore || !page.nextAfterId || page.loadingMore) return;
    void loadFolderPage(baseId, currentFolder, {
      afterId: page.nextAfterId,
      search: documentSearch,
    });
  }, [
    browsingMode,
    currentFolder,
    currentPageKey,
    documentSearch,
    folderPages,
    loadFolderPage,
    selectedIdRef,
  ]);

  const handleVisibleRangeChange = useCallback(
    (range: { startIndex: number; endIndex: number }) => {
      setVisibleRange((prev) =>
        prev.startIndex === range.startIndex && prev.endIndex === range.endIndex
          ? prev
          : range,
      );
    },
    [setVisibleRange],
  );

  // Lazy excerpt fetch for visible ready card entries in v2 mode.
  useEffect(() => {
    if (browsingMode !== "v2" || !showDocsCards || baseView !== "docs") return;
    const baseId = selected?.id;
    if (!baseId) return;
    const start = Math.max(0, visibleRange.startIndex);
    const end = Math.min(folderEntries.length - 1, visibleRange.endIndex);
    if (end < start) return;
    const candidates = folderEntries
      .slice(start, end + 1)
      .filter((doc) => {
        if (doc.is_dir || doc.status !== "ready") return false;
        if (excerptInflightRef.current.has(doc.id)) return false;
        const cached = excerptCacheRef.current.get(doc.id);
        const epoch = getDocEpoch(doc.id);
        return (
          !cached ||
          cached.updatedAt !== doc.updated_at ||
          cached.epoch !== epoch
        );
      })
      .slice(0, KB_EXCERPT_BATCH_SIZE);
    if (candidates.length === 0) return;

    const scopeGen = browsingGenRef.current;
    const requestMeta = new Map(
      candidates.map((doc) => [
        doc.id,
        { updatedAt: doc.updated_at, epoch: getDocEpoch(doc.id) },
      ]),
    );
    for (const doc of candidates) excerptInflightRef.current.add(doc.id);
    setExcerptLoadingIds((prev) => {
      const next = new Set(prev);
      for (const doc of candidates) next.add(doc.id);
      return next;
    });

    void knowledgeBasesApi
      .batchDocuments(
        baseId,
        {
          ids: candidates.map((doc) => doc.id),
          view: "excerpt",
        },
        {},
      )
      .then((rows) => {
        if (
          browsingGenRef.current !== scopeGen ||
          selectedIdRef.current !== baseId
        ) {
          return;
        }
        const byId = new Map(rows.map((row) => [row.id, row]));
        setExcerptsById((prev) => {
          let changed = false;
          const next = { ...prev };
          for (const doc of candidates) {
            const meta = requestMeta.get(doc.id);
            const row = byId.get(doc.id);
            if (!meta) continue;
            const currentEpoch = getDocEpoch(doc.id);
            const latestDoc = folderEntries.find((d) => d.id === doc.id);
            if (
              !row ||
              !shouldAcceptExcerptResponse({
                requestBaseGeneration: scopeGen,
                currentBaseGeneration: browsingGenRef.current,
                requestKbId: baseId,
                currentKbId: selectedIdRef.current,
                document: latestDoc,
                responseRow: row,
                requestDocEpoch: meta.epoch,
                currentDocEpoch: currentEpoch,
              })
            ) {
              continue;
            }
            const excerpt = row.chunk_excerpt?.trim() || "";
            excerptCacheRef.current.set(doc.id, {
              excerpt,
              updatedAt: latestDoc?.updated_at ?? meta.updatedAt,
              epoch: currentEpoch,
            });
            if (next[doc.id] !== excerpt) {
              next[doc.id] = excerpt;
              changed = true;
            }
          }
          return changed ? next : prev;
        });
      })
      .catch((error) => {
        if (isForbiddenApiError(error) && selectedIdRef.current === baseId) {
          handleBaseForbidden();
        }
      })
      .finally(() => {
        for (const doc of candidates) excerptInflightRef.current.delete(doc.id);
        setExcerptLoadingIds((prev) => {
          let changed = false;
          const next = new Set(prev);
          for (const doc of candidates) {
            if (next.delete(doc.id)) changed = true;
          }
          return changed ? next : prev;
        });
      });
  }, [
    baseView,
    browsingGenRef,
    browsingMode,
    excerptCacheRef,
    excerptInflightRef,
    excerptSyncTick,
    folderEntries,
    getDocEpoch,
    handleBaseForbidden,
    selected?.id,
    selectedIdRef,
    setExcerptLoadingIds,
    setExcerptsById,
    showDocsCards,
    visibleRange.endIndex,
    visibleRange.startIndex,
  ]);

  return {
    loadFolderPage,
    loadTreeFolderPage,
    v2DocTreeData,
    handleLoadMoreCurrentFolder,
    handleVisibleRangeChange,
  };
}
