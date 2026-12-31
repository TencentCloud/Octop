/**
 * ProviderConfigModal — edit existing provider + manage models + Ollama support
 * (right-side drawer).
 *
 * Extends the original octop ProviderConfigModal with:
 *   - Embedded ModelListEditor for per-model enable/disable/add/delete
 *   - Ollama section (only shown when kind=openai and name/base_url suggests Ollama)
 *     with local model list, download, and delete UI
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Form, message, Modal } from "@octop/ui";

import { useTranslation } from "react-i18next";
import { request } from "@/api/request";
import { ApiResponseError } from "@/api/responseError";
import { ollamaModelApi } from "@/api/modules/ollamaModel";
import { onnxModelApi } from "@/api/modules/onnxModel";
import {
  setOnnxDownloadProgressHandler,
  watchOnnxDownload,
} from "@/api/modules/onnxDownloadWatcher";
import { expandOllamaDownloadedIds } from "../../ollamaNames";

const POLL_INTERVAL_MS = 3000;

interface OllamaModelResponse {
  name: string;
  size: number;
  digest?: string | null;
  modified_at?: string | null;
}

interface OllamaDownloadTaskResponse {
  task_id: string;
  status: string;
  name: string;
  error?: string | null;
  result?: OllamaModelResponse | null;
}

type LocalRuntimeArgs = {
  apiPrefix: string;
  downloadProgressModel: string;
  downloadProgressOpen: boolean;
  draftModels: import("../../useProviders").ProviderModel[];
  form: import("@octop/ui").FormInstance;
  isOllama: boolean;
  isOnnx: boolean;
  onOnnxDepsChange?: (available: boolean) => void;
  onSaved: () => void | Promise<void>;
  onnxSizeById: Record<string, number>;
  open: boolean;
  provider: import("../../useProviders").ProviderRow;
  setDownloadProgress: import("react").Dispatch<
    import("react").SetStateAction<number>
  >;
  setDownloadProgressLabel: import("react").Dispatch<
    import("react").SetStateAction<string>
  >;
  setDownloadProgressModel: import("react").Dispatch<
    import("react").SetStateAction<string>
  >;
  setDownloadProgressOpen: import("react").Dispatch<
    import("react").SetStateAction<boolean>
  >;
  setDownloadedIds: import("react").Dispatch<
    import("react").SetStateAction<string[]>
  >;
  setDownloadingIds: import("react").Dispatch<
    import("react").SetStateAction<string[]>
  >;
  setDraftModels: import("react").Dispatch<
    import("react").SetStateAction<import("../../useProviders").ProviderModel[]>
  >;
  setFormDirty: import("react").Dispatch<
    import("react").SetStateAction<boolean>
  >;
  setOnnxSizeById: import("react").Dispatch<
    import("react").SetStateAction<Record<string, number>>
  >;
};

export function useProviderLocalModels(args: LocalRuntimeArgs) {
  const { t } = useTranslation();
  const {
    apiPrefix,
    downloadProgressModel,
    downloadProgressOpen,
    draftModels,
    form,
    isOllama,
    isOnnx,
    onOnnxDepsChange,
    onSaved,
    onnxSizeById,
    open,
    provider,
    setDownloadProgress,
    setDownloadProgressLabel,
    setDownloadProgressModel,
    setDownloadProgressOpen,
    setDownloadedIds,
    setDownloadingIds,
    setDraftModels,
    setFormDirty,
    setOnnxSizeById,
  } = args;
  // === Ollama states ===
  const [downloadForm] = Form.useForm();
  const [ollamaModels, setOllamaModels] = useState<OllamaModelResponse[]>([]);
  const [loadingOllama, setLoadingOllama] = useState(false);
  const [ollamaUnavailable, setOllamaUnavailable] = useState(false);
  const [ollamaTasks, setOllamaTasks] = useState<OllamaDownloadTaskResponse[]>(
    [],
  );
  const [ollamaModelsDir, setOllamaModelsDir] = useState("");
  const [ollamaServiceLoaded, setOllamaServiceLoaded] = useState(false);
  const [savingModelsDir, setSavingModelsDir] = useState(false);
  const ollamaPollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const ollamaNotifiedRef = useRef<Set<string>>(new Set());

  const enableModelAfterDownload = useCallback(
    async (modelId: string) => {
      const currentDefault = (
        form.getFieldValue("model") as string | undefined
      )?.trim();
      const nextModels = draftModels.some((m) => m.id === modelId)
        ? draftModels.map((m) =>
            m.id === modelId ? { ...m, enabled: true } : m,
          )
        : [
            ...draftModels,
            {
              id: modelId,
              name: modelId,
              enabled: true,
              ...(isOnnx
                ? { embedding: true as const, task: "embedding" as const }
                : {}),
              input: ["text"],
              thinking: null,
            },
          ];
      setDraftModels(nextModels);
      setFormDirty(true);
      const defaultModel = currentDefault || modelId;
      if (!currentDefault) {
        form.setFieldValue("model", modelId);
      }
      try {
        await request(`${apiPrefix}/${provider.id}`, {
          method: "PATCH",
          body: JSON.stringify({
            models: nextModels,
            model: defaultModel,
          }),
        });
        await onSaved();
      } catch (err) {
        message.warning(
          err instanceof Error
            ? err.message
            : t("models.enableAfterDownloadFailed"),
        );
      }
    },
    [
      apiPrefix,
      draftModels,
      form,
      isOnnx,
      onSaved,
      provider.id,
      setDraftModels,
      setFormDirty,
      t,
    ],
  );

  const stopOllamaPolling = useCallback(() => {
    if (ollamaPollRef.current) {
      clearInterval(ollamaPollRef.current);
      ollamaPollRef.current = null;
    }
  }, []);

  const fetchOllamaModels = useCallback(async () => {
    setLoadingOllama(true);
    setOllamaUnavailable(false);
    try {
      const data = await request<OllamaModelResponse[]>("/ollama-models");
      const list = Array.isArray(data) ? data : [];
      setOllamaModels(list);
      setDownloadedIds(expandOllamaDownloadedIds(list.map((m) => m.name)));
      setOllamaUnavailable(false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (
        (err instanceof ApiResponseError && err.status === 503) ||
        msg.includes("503") ||
        msg.includes("connect")
      ) {
        setOllamaUnavailable(true);
      }
      setOllamaModels([]);
      setDownloadedIds([]);
    } finally {
      setLoadingOllama(false);
    }
  }, [setDownloadedIds]);

  const pollOllamaDownloads = useCallback(async () => {
    try {
      const tasks = await request<OllamaDownloadTaskResponse[]>(
        "/ollama-models/download-status",
      );
      const taskList = Array.isArray(tasks) ? tasks : [];
      const active = taskList.filter(
        (tk) => tk.status === "pending" || tk.status === "downloading",
      );
      const terminal = taskList.filter(
        (tk) =>
          tk.status === "completed" ||
          tk.status === "failed" ||
          tk.status === "cancelled",
      );

      let needsRefresh = false;
      for (const task of terminal) {
        if (!ollamaNotifiedRef.current.has(task.task_id)) {
          ollamaNotifiedRef.current.add(task.task_id);
          if (task.status === "completed") {
            void enableModelAfterDownload(task.name);
            message.success(t("models.localDownloadSuccess"));
            needsRefresh = true;
          } else if (task.status === "cancelled") {
            message.info(t("models.localDownloadCancelled"));
          } else {
            message.error(task.error || t("models.localDownloadFailed"));
          }
        }
      }

      if (needsRefresh) {
        await onSaved();
        await fetchOllamaModels();
      }

      setOllamaTasks(active);
      if (active.length === 0) stopOllamaPolling();
    } catch {
      /* ignore polling errors */
    }
  }, [
    enableModelAfterDownload,
    t,
    onSaved,
    fetchOllamaModels,
    stopOllamaPolling,
  ]);

  const startOllamaPolling = useCallback(() => {
    if (ollamaPollRef.current) return;
    ollamaPollRef.current = setInterval(
      () => void pollOllamaDownloads(),
      POLL_INTERVAL_MS,
    );
  }, [pollOllamaDownloads]);

  useEffect(() => {
    if (!open || !isOllama) return;

    void fetchOllamaModels();
    downloadForm.resetFields();
    ollamaNotifiedRef.current.clear();
    setOllamaServiceLoaded(false);

    void ollamaModelApi
      .getService()
      .then((st) => {
        setOllamaModelsDir(st.models_dir || "");
      })
      .catch(() => {})
      .finally(() => {
        setOllamaServiceLoaded(true);
      });

    void request<OllamaDownloadTaskResponse[]>("/ollama-models/download-status")
      .then((tasks) => {
        const active = (Array.isArray(tasks) ? tasks : []).filter(
          (tk) => tk.status === "pending" || tk.status === "downloading",
        );
        setOllamaTasks(active);
        if (active.length > 0) startOllamaPolling();
      })
      .catch(() => {});

    return () => stopOllamaPolling();
  }, [
    open,
    isOllama,
    fetchOllamaModels,
    downloadForm,
    startOllamaPolling,
    stopOllamaPolling,
  ]);

  const handleSaveOllamaModelsDir = async () => {
    if (!ollamaServiceLoaded) return;
    setSavingModelsDir(true);
    try {
      const st = await ollamaModelApi.setModelsDir(ollamaModelsDir.trim());
      setOllamaModelsDir(st.models_dir || "");
      message.success(t("models.ollamaModelsDirSaved"));
      await fetchOllamaModels();
    } catch (err) {
      message.error(
        err instanceof Error
          ? err.message
          : t("models.ollamaModelsDirSaveFailed"),
      );
    } finally {
      setSavingModelsDir(false);
    }
  };

  const handleOllamaDownload = async () => {
    try {
      const values = await downloadForm.validateFields();
      const task = await request<OllamaDownloadTaskResponse>(
        "/ollama-models/download",
        {
          method: "POST",
          body: JSON.stringify({
            name: (values as { name: string }).name.trim(),
          }),
        },
      );
      setOllamaTasks((prev) => [...prev, task]);
      downloadForm.resetFields();
      startOllamaPolling();
    } catch (err) {
      if (err && typeof err === "object" && "errorFields" in err) return;
      message.error(
        err instanceof Error ? err.message : t("models.localDownloadFailed"),
      );
    }
  };

  const handleOllamaDelete = (model: OllamaModelResponse) => {
    Modal.confirm({
      title: t("models.localDeleteModel"),
      content: t("models.localDeleteConfirm", { name: model.name }),
      okText: t("common.delete"),
      okButtonProps: { danger: true },
      cancelText: t("common.cancel"),
      onOk: async () => {
        try {
          await request(`/ollama-models/${encodeURIComponent(model.name)}`, {
            method: "DELETE",
          });
          message.success(t("models.localModelDeleted", { name: model.name }));
          await onSaved();
          await fetchOllamaModels();
        } catch (err) {
          message.error(
            err instanceof Error ? err.message : t("models.localDeleteFailed"),
          );
        }
      },
    });
  };

  const handleCancelOllamaDownload = (task: OllamaDownloadTaskResponse) => {
    Modal.confirm({
      title: t("models.localCancelDownload"),
      content: t("models.localCancelDownloadConfirm", { repo: task.name }),
      okText: t("models.localCancelDownload"),
      okButtonProps: { danger: true },
      cancelText: t("common.cancel"),
      onOk: async () => {
        try {
          await request(`/ollama-models/download/${task.task_id}`, {
            method: "DELETE",
          });
          message.success(t("models.localDownloadCancelled"));
          setOllamaTasks((prev) =>
            prev.filter((tk) => tk.task_id !== task.task_id),
          );
        } catch (err) {
          message.error(
            err instanceof Error
              ? err.message
              : t("models.localCancelDownloadFailed"),
          );
        }
      },
    });
  };

  const refreshDownloadedIds = useCallback(async () => {
    try {
      if (isOllama) {
        const data = await request<OllamaModelResponse[]>("/ollama-models");
        const list = Array.isArray(data) ? data : [];
        setOllamaModels(list);
        setDownloadedIds(expandOllamaDownloadedIds(list.map((m) => m.name)));
        setOllamaUnavailable(false);
      } else if (isOnnx) {
        const st = await onnxModelApi.getStatus();
        setDownloadedIds(st.local_models || []);
        onOnnxDepsChange?.(st.deps_available !== false);
      }
    } catch (err) {
      if (isOllama) {
        const msg = err instanceof Error ? err.message : String(err);
        if (
          (err instanceof ApiResponseError && err.status === 503) ||
          msg.includes("503") ||
          msg.includes("connect") ||
          msg.includes("disabled")
        ) {
          setOllamaUnavailable(true);
        }
        setOllamaModels([]);
        setDownloadedIds([]);
      }
    }
  }, [isOllama, isOnnx, onOnnxDepsChange, setDownloadedIds]);

  const formatSizeGb = useCallback(
    (sizeGb?: number | null) => {
      if (sizeGb == null || Number.isNaN(sizeGb)) {
        return t("models.localDownloadSizeUnknown");
      }
      if (sizeGb < 0.01) return `${Math.round(sizeGb * 1024)} MB`;
      if (sizeGb < 1) return `${(sizeGb * 1024).toFixed(0)} MB`;
      return `${sizeGb.toFixed(2)} GB`;
    },
    [t],
  );

  const handleOnnxDownloadTerminal = useCallback(
    async (modelId: string, status: string, error?: string | null) => {
      setDownloadingIds((prev) => prev.filter((id) => id !== modelId));
      setDownloadProgressOpen(false);
      await refreshDownloadedIds();
      if (status === "done") {
        await enableModelAfterDownload(modelId);
        message.success(t("models.onnxDownloadDone", { model: modelId }));
      } else {
        message.error(error || t("models.onnxDownloadFailed"));
      }
    },
    [
      enableModelAfterDownload,
      refreshDownloadedIds,
      setDownloadProgressOpen,
      setDownloadingIds,
      t,
    ],
  );

  const dismissDownloadProgressToBackground = useCallback(() => {
    setDownloadProgressOpen(false);
    setOnnxDownloadProgressHandler(undefined);
    message.info(t("models.localDownloadBackground"));
  }, [setDownloadProgressOpen, t]);

  const runOnnxDownloadWithProgress = useCallback(
    async (modelId: string) => {
      setDownloadingIds((prev) =>
        prev.includes(modelId) ? prev : [...prev, modelId],
      );
      setDownloadProgressModel(modelId);
      setDownloadProgress(0);
      setDownloadProgressLabel(t("models.localDownloadPreparing"));
      setDownloadProgressOpen(true);
      try {
        await onnxModelApi.download(modelId);
        watchOnnxDownload({
          modelId,
          onProgress: (d) => {
            const pct = Math.max(
              0,
              Math.min(100, Math.round((d.progress || 0) * 100)),
            );
            setDownloadProgress(pct);
            if (d.status === "loading") {
              setDownloadProgressLabel(
                t("models.onnxDownloadLoading", { model: modelId }),
              );
            } else if (d.status === "downloading") {
              setDownloadProgressLabel(
                t("models.onnxDownloading", { model: modelId }),
              );
            }
          },
          onTerminal: (d) =>
            handleOnnxDownloadTerminal(modelId, d.status, d.error),
        });
      } catch (err) {
        setDownloadingIds((prev) => prev.filter((id) => id !== modelId));
        setDownloadProgressOpen(false);
        message.error(
          err instanceof Error ? err.message : t("models.onnxDownloadFailed"),
        );
      }
    },
    [
      handleOnnxDownloadTerminal,
      setDownloadProgress,
      setDownloadProgressLabel,
      setDownloadProgressModel,
      setDownloadProgressOpen,
      setDownloadingIds,
      t,
    ],
  );

  // If progress UI remounts / reopens while a watch is running, re-attach handler.
  useEffect(() => {
    if (!downloadProgressOpen) return;
    setOnnxDownloadProgressHandler((d) => {
      const pct = Math.max(
        0,
        Math.min(100, Math.round((d.progress || 0) * 100)),
      );
      setDownloadProgress(pct);
      const modelId = d.model_name || downloadProgressModel;
      if (d.status === "loading") {
        setDownloadProgressLabel(
          t("models.onnxDownloadLoading", { model: modelId }),
        );
      } else if (d.status === "downloading") {
        setDownloadProgressLabel(
          t("models.onnxDownloading", { model: modelId }),
        );
      }
    });
    return () => setOnnxDownloadProgressHandler(undefined);
  }, [
    downloadProgressOpen,
    downloadProgressModel,
    setDownloadProgress,
    setDownloadProgressLabel,
    t,
  ]);

  // Keep backend watch alive across config-modal close; only stop if still idle.
  useEffect(() => {
    return () => {
      // Do not stopWatchingOnnxDownload on unmount — backend download continues
      // and the module-level watcher will still fire onTerminal (toast).
      setOnnxDownloadProgressHandler(undefined);
    };
  }, []);

  const handleLocalModelDownload = useCallback(
    async (modelId: string) => {
      if (isOllama) {
        Modal.confirm({
          title: t("models.localDownloadConfirmTitle"),
          content: t("models.localDownloadConfirmOllama", { name: modelId }),
          okText: t("models.localDownloadModel"),
          cancelText: t("common.cancel"),
          onOk: async () => {
            setDownloadingIds((prev) =>
              prev.includes(modelId) ? prev : [...prev, modelId],
            );
            try {
              const task = await ollamaModelApi.downloadOllamaModel({
                name: modelId,
              });
              setOllamaTasks((prev) => [...prev, task]);
              message.info(t("models.localDownloading", { repo: modelId }));
              startOllamaPolling();
            } catch (err) {
              message.error(
                err instanceof Error
                  ? err.message
                  : t("models.localDownloadFailed"),
              );
            } finally {
              setDownloadingIds((prev) => prev.filter((id) => id !== modelId));
            }
          },
        });
        return;
      }

      if (!isOnnx) return;

      let sizeGb = onnxSizeById[modelId];
      try {
        const meta = await onnxModelApi.getModelMeta(modelId);
        if (meta.size_gb != null) {
          sizeGb = meta.size_gb;
          setOnnxSizeById((prev) => ({ ...prev, [modelId]: meta.size_gb! }));
        }
      } catch {
        /* use cached / unknown */
      }

      Modal.confirm({
        title: t("models.localDownloadConfirmTitle"),
        content: t("models.localDownloadConfirmOnnx", {
          name: modelId,
          size: formatSizeGb(sizeGb),
        }),
        okText: t("models.localDownloadModel"),
        cancelText: t("common.cancel"),
        onOk: () => {
          void runOnnxDownloadWithProgress(modelId);
        },
      });
    },
    [
      formatSizeGb,
      isOllama,
      isOnnx,
      onnxSizeById,
      runOnnxDownloadWithProgress,
      setDownloadingIds,
      setOnnxSizeById,
      startOllamaPolling,
      t,
    ],
  );

  useEffect(() => {
    if (!open) return;
    if (isOllama || isOnnx) {
      void refreshDownloadedIds();
    }
    if (isOnnx) {
      void onnxModelApi
        .getCatalog()
        .then((items) => {
          const map: Record<string, number> = {};
          for (const it of items || []) {
            if (it.size_gb != null) map[it.id] = it.size_gb;
          }
          setOnnxSizeById(map);
        })
        .catch(() => {});
    }
  }, [open, isOllama, isOnnx, refreshDownloadedIds, setOnnxSizeById]);
  return {
    dismissDownloadProgressToBackground,
    downloadForm,
    handleCancelOllamaDownload,
    handleLocalModelDownload,
    handleOllamaDelete,
    handleOllamaDownload,
    handleSaveOllamaModelsDir,
    loadingOllama,
    ollamaModels,
    ollamaModelsDir,
    ollamaServiceLoaded,
    ollamaTasks,
    ollamaUnavailable,
    savingModelsDir,
    setOllamaModelsDir,
  };
}
