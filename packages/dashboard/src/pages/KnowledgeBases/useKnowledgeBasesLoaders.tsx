import { useCallback, useEffect, useMemo } from "react";
import { Folder } from "lucide-react";
import {
  knowledgeBasesApi,
  type KnowledgeCapability,
} from "@/api/modules/knowledgeBases";
import { apiErrorMessage, isNotFoundApiError } from "@/utils/apiError";
import {
  KNOWLEDGE_DOC_TREE_ROOT,
  knowledgeBasename,
} from "./knowledgeFolder";
import {
  KB_EXCERPT_BATCH_SIZE,
  KB_PAGE_SIZE,
  KB_STATUS_POLL_BACKOFF_MS,
  KB_STATUS_POLL_BATCH_SIZE,
  KB_STATUS_POLL_DELAY_MS,
  applyStatusRowsToItems,
  createEmptyFolderPageState,
  extractTreeFoldersFromAllPage,
  isAbortError,
  isCursorInvalidApiError,
  isForbiddenApiError,
  mergePageItems,
  pollBackoffDelayMs,
  selectPollBatch,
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

export function useKnowledgeBasesLoaders(
  kbPage: KnowledgeBasesState & KnowledgeBasesDerived,
) {
  const {
    baseView,
    browsingGenRef,
    browsingMode,
    currentFolder,
    detailRequestGate,
    documents,
    excerptCacheRef,
    excerptInflightRef,
    excerptSyncTick,
    folderAbortRef,
    folderEntries,
    folderGenRef,
    folderPages,
    getDocEpoch,
    graphAvailable,
    inBase,
    message,
    onnxDownloadTimer,
    onnxExpandedRef,
    resetBrowserCaches,
    selected,
    selectedIdRef,
    setBaseView,
    setBases,
    setCapability,
    setCapabilityStatus,
    setCatalog,
    setCurrentFolder,
    setDetailLoading,
    setDocTreeExpanded,
    setDocuments,
    setDownloadProgress,
    setDownloadProgressLabel,
    setDownloadProgressOpen,
    setExcerptLoadingIds,
    setExcerptsById,
    setFeatureBackend,
    setFeatureEnabledDraft,
    setFeatureModel,
    setFeatureOptionsLoading,
    setFeatureProviderId,
    setFolderPages,
    setGraphProviders,
    setInBase,
    setLoading,
    setOcrBackend,
    setOcrEnabledDraft,
    setOcrModel,
    setOcrProviderId,
    setOcrRemoteProviders,
    setOnnxDownloading,
    setOnnxExpanded,
    setOnnxExpanding,
    setRemoteProviders,
    setRerankEnabledDraft,
    setRerankModel,
    setRerankProviderId,
    setRerankProviders,
    setSelected,
    setTreeFolderPages,
    setVisibleRange,
    showDocsCards,
    statusPollCursorRef,
    statusPollFailuresRef,
    statusPollInflightRef,
    t,
    treeAbortRef,
    treeFolderPages,
    treeGenRef,
    visibleRange,
  } = kbPage;

  const handleBaseForbidden = useCallback(() => {
    resetBrowserCaches();
    setSelected(null);
    setDocuments([]);
    setInBase(false);
    setBaseView("docs");
    void loadBases();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- loadBases defined below
  }, [resetBrowserCaches]);
  const loadBases = useCallback(async () => {
    try {
      const rows = await knowledgeBasesApi.list();
      setBases(rows);
      setSelected((current) =>
        current && !rows.some((row) => row.id === current.id) ? null : current,
      );
    } catch (error) {
      message.error(apiErrorMessage(error, t("knowledgeBases.loadFailed"), t));
    }
  }, [t]);

  const loadCapability = useCallback(async (): Promise<
    KnowledgeCapability | null
  > => {
    setCapabilityStatus("loading");
    try {
      const nextCapability = await knowledgeBasesApi.getCapability();
      setCapability(nextCapability);
      setCapabilityStatus("ready");
      setFeatureModel(nextCapability.selected_model || undefined);
      setFeatureBackend(nextCapability.backend);
      setFeatureProviderId(nextCapability.provider_id || undefined);
      setFeatureEnabledDraft(Boolean(nextCapability.feature_enabled));
      setOcrEnabledDraft(Boolean(nextCapability.ocr?.enabled));
      setOcrBackend(nextCapability.ocr?.backend ?? "onnx");
      setOcrModel(nextCapability.ocr?.model || "rapidocr");
      setOcrProviderId(nextCapability.ocr?.provider_id || undefined);
      setRerankEnabledDraft(Boolean(nextCapability.rerank?.enabled));
      setRerankProviderId(nextCapability.rerank?.provider_id || undefined);
      setRerankModel(nextCapability.rerank?.model || undefined);
      return nextCapability;
    } catch (error) {
      setCapabilityStatus("error");
      message.error(apiErrorMessage(error, t("knowledgeBases.loadFailed"), t));
      return null;
    }
  }, [t]);

  const loadEmbeddingOptions = useCallback(
    async (allOnnx = false) => {
      if (allOnnx) {
        setOnnxExpanding(true);
      } else {
        setFeatureOptionsLoading(true);
      }
      try {
        const options = await knowledgeBasesApi.getEmbeddingOptions({
          allOnnx,
        });
        setCatalog(options.onnx);
        setRemoteProviders(options.remote);
        if (allOnnx) {
          onnxExpandedRef.current = true;
          setOnnxExpanded(true);
        }
        return options;
      } catch (error) {
        message.error(
          apiErrorMessage(error, t("knowledgeBases.loadFailed"), t),
        );
        return undefined;
      } finally {
        setFeatureOptionsLoading(false);
        setOnnxExpanding(false);
      }
    },
    [t],
  );

  const loadOcrOptions = useCallback(async () => {
    try {
      const options = await knowledgeBasesApi.getOcrOptions();
      setOcrRemoteProviders(options.remote);
      return options;
    } catch (error) {
      message.error(apiErrorMessage(error, t("knowledgeBases.loadFailed"), t));
      return undefined;
    }
  }, [t]);

  const loadRerankOptions = useCallback(async () => {
    try {
      const options = await knowledgeBasesApi.getRerankOptions();
      setRerankProviders(options.providers);
    } catch (error) {
      message.error(apiErrorMessage(error, t("knowledgeBases.loadFailed"), t));
    }
  }, [t]);

  const loadGraphOptions = useCallback(async () => {
    try {
      const options = await knowledgeBasesApi.getGraphOptions();
      setGraphProviders(options.remote);
    } catch (error) {
      message.error(apiErrorMessage(error, t("knowledgeBases.loadFailed"), t));
    }
  }, [message, t]);

  const stopOnnxDownloadWatch = useCallback(() => {
    if (onnxDownloadTimer.current) {
      clearInterval(onnxDownloadTimer.current);
      onnxDownloadTimer.current = null;
    }
  }, []);

  const applyOnnxDownloadProgress = useCallback(
    (modelId: string, status: string, progress: number) => {
      const pct = Math.max(0, Math.min(100, Math.round((progress || 0) * 100)));
      setDownloadProgress(pct);
      if (status === "loading") {
        setDownloadProgressLabel(
          t("models.onnxDownloadLoading", { model: modelId }),
        );
      } else if (status === "downloading") {
        setDownloadProgressLabel(
          t("models.onnxDownloading", { model: modelId }),
        );
      } else {
        setDownloadProgressLabel(t("models.localDownloadPreparing"));
      }
    },
    [t],
  );

  const finishOnnxDownload = useCallback(
    async (modelId: string, status: string, error?: string | null) => {
      stopOnnxDownloadWatch();
      setOnnxDownloading(false);
      setDownloadProgressOpen(false);
      await loadEmbeddingOptions(onnxExpandedRef.current);
      if (status === "done") {
        try {
          await knowledgeBasesApi.activateOnnx(modelId);
          message.success(t("knowledgeBases.onnxServiceEnabled"));
        } catch (activateError) {
          message.success(t("models.onnxDownloadDone", { model: modelId }));
          message.warning(
            apiErrorMessage(
              activateError,
              t("knowledgeBases.featureSaveFailed"),
              t,
            ),
          );
        }
        return;
      }
      message.error(error || t("models.onnxDownloadFailed"));
    },
    [loadEmbeddingOptions, stopOnnxDownloadWatch, t],
  );

  const watchOnnxDownloadStatus = useCallback(
    (modelId: string) => {
      stopOnnxDownloadWatch();
      let inFlight = false;
      let stopped = false;
      const tick = async () => {
        if (inFlight || stopped) return;
        inFlight = true;
        try {
          const state = await knowledgeBasesApi.getOnnxDownloadStatus();
          applyOnnxDownloadProgress(
            state.model_name || modelId,
            state.status,
            state.progress,
          );
          if (state.status === "done" || state.status === "failed") {
            stopped = true;
            stopOnnxDownloadWatch();
            await finishOnnxDownload(
              state.model_name || modelId,
              state.status,
              state.error,
            );
          }
        } catch (error) {
          stopped = true;
          stopOnnxDownloadWatch();
          await finishOnnxDownload(
            modelId,
            "failed",
            error instanceof Error ? error.message : String(error),
          );
        } finally {
          inFlight = false;
        }
      };
      onnxDownloadTimer.current = setInterval(() => {
        void tick();
      }, 500);
      void tick();
    },
    [applyOnnxDownloadProgress, finishOnnxDownload, stopOnnxDownloadWatch],
  );

  useEffect(() => () => stopOnnxDownloadWatch(), [stopOnnxDownloadWatch]);

  const loadFolderPage = useCallback(
    async (
      baseId: string,
      folder: string,
      options?: {
        afterId?: string | null;
        silent?: boolean;
        retryOnCursorInvalid?: boolean;
      },
    ) => {
      const afterId = options?.afterId ?? null;
      const isLoadMore = Boolean(afterId);
      const gen = (folderGenRef.current.get(folder) ?? 0) + 1;
      folderGenRef.current.set(folder, gen);
      folderAbortRef.current.get(folder)?.abort();
      const ctrl = new AbortController();
      folderAbortRef.current.set(folder, ctrl);
      const scopeGen = browsingGenRef.current;

      if (!options?.silent) {
        setFolderPages((prev) => {
          const existing = prev[folder] ?? createEmptyFolderPageState();
          return {
            ...prev,
            [folder]: {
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
          includeExcerpt: false,
          signal: ctrl.signal,
        });
        if (
          browsingGenRef.current !== scopeGen ||
          folderGenRef.current.get(folder) !== gen ||
          selectedIdRef.current !== baseId
        ) {
          return;
        }
        const hasMore = rows.length >= KB_PAGE_SIZE;
        const nextAfterId = hasMore ? (rows[rows.length - 1]?.id ?? null) : null;
        setFolderPages((prev) => {
          const existing = prev[folder] ?? createEmptyFolderPageState();
          return {
            ...prev,
            [folder]: {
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
          browsingGenRef.current !== scopeGen ||
          folderGenRef.current.get(folder) !== gen ||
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
          const existing = prev[folder] ?? createEmptyFolderPageState();
          return {
            ...prev,
            [folder]: {
              ...existing,
              loading: false,
              loadingMore: false,
              error: errorText,
            },
          };
        });
        if (!options?.silent) message.error(errorText);
      } finally {
        if (folderAbortRef.current.get(folder) === ctrl) {
          folderAbortRef.current.delete(folder);
        }
      }
    },
    [handleBaseForbidden, message, t],
  );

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
        const nextAfterId = hasMore ? (rows[rows.length - 1]?.id ?? null) : null;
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
    [handleBaseForbidden],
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
  }, [browsingMode, folderPages, loadTreeFolderPage, t, treeFolderPages]);

  const handleLoadMoreCurrentFolder = useCallback(() => {
    const baseId = selectedIdRef.current;
    if (!baseId || browsingMode !== "v2") return;
    const page = folderPages[currentFolder];
    if (!page || !page.hasMore || !page.nextAfterId || page.loadingMore) return;
    void loadFolderPage(baseId, currentFolder, { afterId: page.nextAfterId });
  }, [browsingMode, currentFolder, folderPages, loadFolderPage]);

  const handleVisibleRangeChange = useCallback(
    (range: { startIndex: number; endIndex: number }) => {
      setVisibleRange((prev) =>
        prev.startIndex === range.startIndex && prev.endIndex === range.endIndex
          ? prev
          : range,
      );
    },
    [],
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
        return !cached || cached.updatedAt !== doc.updated_at || cached.epoch !== epoch;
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
    browsingMode,
    excerptSyncTick,
    folderEntries,
    getDocEpoch,
    handleBaseForbidden,
    selected?.id,
    showDocsCards,
    visibleRange.endIndex,
    visibleRange.startIndex,
  ]);

  const loadDetail = useCallback(
    async (
      id: string,
      options?: { silent?: boolean; folder?: string; skipDocuments?: boolean },
    ) => {
      const requestId = detailRequestGate.current.begin();
      if (!options?.silent) setDetailLoading(true);
      const targetFolder = options?.folder ?? "";
      const skipDocs = Boolean(options?.skipDocuments);
      try {
        if (browsingMode === "v2") {
          const [base] = await Promise.all([
            knowledgeBasesApi.get(id),
            skipDocs
              ? Promise.resolve()
              : loadFolderPage(id, targetFolder, { silent: options?.silent }),
          ]);
          if (!detailRequestGate.current.isCurrent(requestId)) return;
          setSelected(base);
          return;
        }
        if (browsingMode === "legacy") {
          const [base, nextDocuments] = await Promise.all([
            knowledgeBasesApi.get(id),
            knowledgeBasesApi.listDocuments(id, undefined, {}),
          ]);
          if (!detailRequestGate.current.isCurrent(requestId)) return;
          setSelected(base);
          setDocuments(nextDocuments);
          return;
        }
        const base = await knowledgeBasesApi.get(id);
        if (!detailRequestGate.current.isCurrent(requestId)) return;
        setSelected(base);
      } catch (error) {
        if (!detailRequestGate.current.isCurrent(requestId)) return;
        if (isNotFoundApiError(error) || isForbiddenApiError(error)) {
          resetBrowserCaches();
          setSelected(null);
          setDocuments([]);
          setInBase(false);
          return;
        }
        if (!options?.silent) {
          message.error(
            apiErrorMessage(error, t("knowledgeBases.loadFailed"), t),
          );
        }
      } finally {
        if (
          !options?.silent &&
          detailRequestGate.current.isCurrent(requestId)
        ) {
          setDetailLoading(false);
        }
      }
    },
    [browsingMode, loadFolderPage, message, resetBrowserCaches, t],
  );

  useEffect(() => {
    setCurrentFolder("");
    setDocTreeExpanded([KNOWLEDGE_DOC_TREE_ROOT]);
  }, [selected?.id]);

  useEffect(() => {
    if (!graphAvailable && baseView === "graph") setBaseView("docs");
  }, [baseView, graphAvailable]);

  useEffect(() => {
    setDocTreeExpanded((prev) => {
      const keys = new Set(prev);
      keys.add(KNOWLEDGE_DOC_TREE_ROOT);
      let acc = "";
      for (const part of currentFolder.split("/").filter(Boolean)) {
        acc = acc ? `${acc}/${part}` : part;
        keys.add(acc);
      }
      const next = [...keys];
      if (next.every((key) => prev.includes(key))) return prev;
      return next;
    });
  }, [currentFolder]);

  useEffect(() => {
    void Promise.all([loadBases(), loadCapability()]).finally(() =>
      setLoading(false),
    );
  }, [loadBases, loadCapability]);

  // Load folder page lazily when navigating to a folder in v2 mode.
  useEffect(() => {
    if (!inBase || !selected || browsingMode !== "v2" || baseView !== "docs") {
      return;
    }
    const existing = folderPages[currentFolder];
    if (existing && (existing.loaded || existing.loading) && !existing.stale) {
      return;
    }
    void loadFolderPage(selected.id, currentFolder);
  }, [baseView, browsingMode, currentFolder, folderPages, inBase, loadFolderPage, selected]);

  // If capability settled to v2 or legacy while a base is already open, load it.
  useEffect(() => {
    if (!inBase || !selected || baseView !== "docs") return;
    if (browsingMode === "legacy" && documents.length === 0 && !kbPage.detailLoading) {
      void loadDetail(selected.id, { silent: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- run on browsingMode settle
  }, [browsingMode]);

  useEffect(() => {
    const activeEntries =
      browsingMode === "v2" ? folderEntries : documents;
    const indexingIds = activeEntries
      .filter(
        (document) =>
          !document.is_dir &&
          (document.status === "pending" || document.status === "processing"),
      )
      .map((document) => document.id);
    if (!selected || indexingIds.length === 0) return;

    if (browsingMode !== "v2") {
      const timer = window.setInterval(() => {
        void loadDetail(selected.id, { silent: true });
      }, KB_STATUS_POLL_DELAY_MS);
      return () => window.clearInterval(timer);
    }

    let cancelled = false;
    let timer: number | null = null;
    const baseId = selected.id;
    const folder = currentFolder;
    const scopeGen = browsingGenRef.current;

    const scheduleNext = (delay: number) => {
      if (cancelled) return;
      timer = window.setTimeout(() => void tick(), delay);
    };

    const tick = async () => {
      if (cancelled || document.visibilityState === "hidden") {
        scheduleNext(KB_STATUS_POLL_DELAY_MS);
        return;
      }
      if (statusPollInflightRef.current) {
        scheduleNext(KB_STATUS_POLL_DELAY_MS);
        return;
      }
      const { batch, nextCursor } = selectPollBatch(
        indexingIds,
        statusPollCursorRef.current,
        KB_STATUS_POLL_BATCH_SIZE,
      );
      statusPollCursorRef.current = nextCursor;
      if (batch.length === 0) return;
      statusPollInflightRef.current = true;
      try {
        const rows = await knowledgeBasesApi.batchDocuments(baseId, {
          ids: batch,
          view: "status",
        });
        if (
          cancelled ||
          browsingGenRef.current !== scopeGen ||
          selectedIdRef.current !== baseId
        ) {
          return;
        }
        statusPollFailuresRef.current = 0;
        setFolderPages((prev) => {
          const page = prev[folder];
          if (!page) return prev;
          const byId = new Map(rows.map((row) => [row.id, row]));
          const nextItems = applyStatusRowsToItems(page.items, byId).items;
          if (nextItems === page.items) return prev;
          return { ...prev, [folder]: { ...page, items: nextItems } };
        });
        const newlyReady = rows
          .filter((row) => row.status === "ready")
          .map((row) => row.id);
        if (newlyReady.length > 0) {
          kbPage.invalidateExcerpts(newlyReady);
        }
        scheduleNext(KB_STATUS_POLL_DELAY_MS);
      } catch (error) {
        if (isForbiddenApiError(error) && selectedIdRef.current === baseId) {
          handleBaseForbidden();
          return;
        }
        statusPollFailuresRef.current += 1;
        const backoff = pollBackoffDelayMs(statusPollFailuresRef.current);
        scheduleNext(
          backoff || KB_STATUS_POLL_BACKOFF_MS[KB_STATUS_POLL_BACKOFF_MS.length - 1],
        );
      } finally {
        statusPollInflightRef.current = false;
      }
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        if (timer !== null) {
          window.clearTimeout(timer);
          timer = null;
        }
        void tick();
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    scheduleNext(KB_STATUS_POLL_DELAY_MS);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisibilityChange);
      if (timer !== null) window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- polling uses current snapshot
  }, [browsingMode, currentFolder, documents, folderEntries, handleBaseForbidden, loadDetail, selected]);
  return {
    loadBases,
    loadCapability,
    loadEmbeddingOptions,
    loadOcrOptions,
    loadRerankOptions,
    loadGraphOptions,
    stopOnnxDownloadWatch,
    applyOnnxDownloadProgress,
    finishOnnxDownload,
    watchOnnxDownloadStatus,
    loadDetail,
    loadFolderPage,
    loadTreeFolderPage,
    v2DocTreeData,
    handleBaseForbidden,
    handleLoadMoreCurrentFolder,
    handleVisibleRangeChange,
  };
}

export type KnowledgeBasesLoaders = ReturnType<typeof useKnowledgeBasesLoaders>;
