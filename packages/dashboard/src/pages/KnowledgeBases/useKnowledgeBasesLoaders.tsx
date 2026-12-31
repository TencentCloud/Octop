import { clamp } from "es-toolkit";
import { message } from "@octop/ui";
import { useCallback, useEffect, type SetStateAction } from "react";
import {
  knowledgeBasesApi,
  type KnowledgeBase,
  type KnowledgeCapability,
} from "@/api/modules/knowledgeBases";
import { knowledgeQueryKeys } from "@/lib/queryClient";
import { apiErrorMessage, isNotFoundApiError } from "@/utils/apiError";
import { KNOWLEDGE_DOC_TREE_ROOT } from "./knowledgeFolder";
import {
  KB_STATUS_POLL_BACKOFF_MS,
  KB_STATUS_POLL_BATCH_SIZE,
  KB_STATUS_POLL_DELAY_MS,
  applyStatusRowsToItems,
  isForbiddenApiError,
  pollBackoffDelayMs,
  selectPollBatch,
} from "./knowledgeBrowserState";
import { useKnowledgeBrowserLoaders } from "./useKnowledgeBrowserLoaders";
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
    currentPageKey,
    documentSearch,
    detailRequestGate,
    documents,
    folderEntries,
    folderPages,
    graphAvailable,
    inBase,
    onnxDownloadTimer,
    onnxExpandedRef,
    queries,
    user,
    resetBrowserCaches,
    selected,
    selectedIdRef,
    setBaseView,
    setCatalog,
    setCurrentFolder,
    setDetailLoading,
    setDocTreeExpanded,
    setDocuments,
    setDownloadProgress,
    setDownloadProgressLabel,
    setDownloadProgressOpen,
    setFeatureOptionsLoading,
    setFolderPages,
    setGraphProviders,
    setInBase,
    setOcrRemoteProviders,
    setOnnxDownloading,
    setOnnxExpanded,
    setOnnxExpanding,
    setRemoteProviders,
    setRerankProviders,
    setSelected,
    statusPollCursorRef,
    statusPollFailuresRef,
    statusPollInflightRef,
    t,
  } = kbPage;

  const { client, bases, capability } = queries;
  const userId = user?.id ?? null;

  // Mutations either return the updated rows/settings or ask for a fresh list.
  // Fence off any older background read before writing the mutation result.
  const setBases = useCallback(
    (next: SetStateAction<KnowledgeBase[]>) => {
      const queryKey = knowledgeQueryKeys.bases(userId);
      void client.cancelQueries({ queryKey });
      client.setQueryData<KnowledgeBase[]>(queryKey, (rows) =>
        typeof next === "function" ? next(rows ?? []) : next,
      );
    },
    [client, userId],
  );
  const setCapability = useCallback(
    (next: SetStateAction<KnowledgeCapability | null>) => {
      const queryKey = knowledgeQueryKeys.capability(userId);
      void client.cancelQueries({ queryKey });
      client.setQueryData<KnowledgeCapability>(
        queryKey,
        (current) =>
          (typeof next === "function" ? next(current ?? null) : next) ??
          undefined,
      );
    },
    [client, userId],
  );
  const loadBases = useCallback(
    () =>
      client.invalidateQueries({ queryKey: knowledgeQueryKeys.bases(userId) }),
    [client, userId],
  );
  const loadCapability = useCallback(
    () =>
      client.invalidateQueries({
        queryKey: knowledgeQueryKeys.capability(userId),
      }),
    [client, userId],
  );

  useEffect(() => {
    const rows = bases.data;
    if (rows) {
      setSelected((current) =>
        current && !rows.some((row) => row.id === current.id) ? null : current,
      );
    }
  }, [bases.data, setSelected]);

  const loadError = bases.error ?? capability.error;
  useEffect(() => {
    if (loadError) {
      message.error(
        apiErrorMessage(loadError, t("knowledgeBases.loadFailed"), t),
      );
    }
  }, [loadError, t]);

  const handleBaseForbidden = useCallback(() => {
    resetBrowserCaches();
    setSelected(null);
    setDocuments([]);
    setInBase(false);
    setBaseView("docs");
    void loadBases();
  }, [
    loadBases,
    resetBrowserCaches,
    setBaseView,
    setDocuments,
    setInBase,
    setSelected,
  ]);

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
    [
      onnxExpandedRef,
      setCatalog,
      setFeatureOptionsLoading,
      setOnnxExpanded,
      setOnnxExpanding,
      setRemoteProviders,
      t,
    ],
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
  }, [setOcrRemoteProviders, t]);

  const loadRerankOptions = useCallback(async () => {
    try {
      const options = await knowledgeBasesApi.getRerankOptions();
      setRerankProviders(options.providers);
    } catch (error) {
      message.error(apiErrorMessage(error, t("knowledgeBases.loadFailed"), t));
    }
  }, [setRerankProviders, t]);

  const loadGraphOptions = useCallback(async () => {
    try {
      const options = await knowledgeBasesApi.getGraphOptions();
      setGraphProviders(options.remote);
    } catch (error) {
      message.error(apiErrorMessage(error, t("knowledgeBases.loadFailed"), t));
    }
  }, [setGraphProviders, t]);

  const stopOnnxDownloadWatch = useCallback(() => {
    if (onnxDownloadTimer.current) {
      clearInterval(onnxDownloadTimer.current);
      onnxDownloadTimer.current = null;
    }
  }, [onnxDownloadTimer]);

  const applyOnnxDownloadProgress = useCallback(
    (modelId: string, status: string, progress: number) => {
      const pct = clamp(Math.round((progress || 0) * 100), 0, 100);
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
    [setDownloadProgress, setDownloadProgressLabel, t],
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
          void loadCapability();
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
    [
      loadCapability,
      loadEmbeddingOptions,
      onnxExpandedRef,
      setDownloadProgressOpen,
      setOnnxDownloading,
      stopOnnxDownloadWatch,
      t,
    ],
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
    [
      applyOnnxDownloadProgress,
      finishOnnxDownload,
      onnxDownloadTimer,
      stopOnnxDownloadWatch,
    ],
  );

  useEffect(() => () => stopOnnxDownloadWatch(), [stopOnnxDownloadWatch]);

  const {
    loadFolderPage,
    loadTreeFolderPage,
    v2DocTreeData,
    handleLoadMoreCurrentFolder,
    handleVisibleRangeChange,
  } = useKnowledgeBrowserLoaders(kbPage, handleBaseForbidden);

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
    [
      browsingMode,
      detailRequestGate,
      loadFolderPage,
      resetBrowserCaches,
      setDetailLoading,
      setDocuments,
      setInBase,
      setSelected,
      t,
    ],
  );

  useEffect(() => {
    setCurrentFolder("");
    setDocTreeExpanded([KNOWLEDGE_DOC_TREE_ROOT]);
  }, [selected?.id, setCurrentFolder, setDocTreeExpanded]);

  useEffect(() => {
    if (!graphAvailable && baseView === "graph") setBaseView("docs");
  }, [baseView, graphAvailable, setBaseView]);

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
  }, [currentFolder, setDocTreeExpanded]);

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
  }, [
    baseView,
    browsingMode,
    currentFolder,
    folderPages,
    inBase,
    loadFolderPage,
    selected,
  ]);

  // If capability settled to v2 or legacy while a base is already open, load it.
  useEffect(() => {
    if (!inBase || !selected || baseView !== "docs") return;
    if (
      browsingMode === "legacy" &&
      documents.length === 0 &&
      !kbPage.detailLoading
    ) {
      void loadDetail(selected.id, { silent: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- run on browsingMode settle
  }, [browsingMode]);

  useEffect(() => {
    const activeEntries = browsingMode === "v2" ? folderEntries : documents;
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
          const byId = new Map(rows.map((row) => [row.id, row]));
          let next = prev;
          // Keep the cached directory current when clearing a search after indexing.
          for (const key of new Set([currentPageKey, currentFolder])) {
            const page = prev[key];
            if (!page) continue;
            const { items, changed } = applyStatusRowsToItems(page.items, byId);
            if (changed) next = { ...next, [key]: { ...page, items } };
          }
          return next;
        });
        // A status transition can remove the last item (including the cursor) from a page.
        if (
          documentSearch?.status &&
          rows.some((row) => row.status !== documentSearch.status)
        ) {
          void loadFolderPage(baseId, currentFolder, {
            search: documentSearch,
          });
        }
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
          backoff ||
            KB_STATUS_POLL_BACKOFF_MS[KB_STATUS_POLL_BACKOFF_MS.length - 1],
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
  }, [
    browsingMode,
    currentFolder,
    currentPageKey,
    documentSearch,
    loadFolderPage,
    documents,
    folderEntries,
    handleBaseForbidden,
    loadDetail,
    selected,
  ]);
  return {
    setBases,
    setCapability,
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
