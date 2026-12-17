/**
 * ProviderConfigModal — edit existing provider + manage models + Ollama support
 * (right-side drawer).
 *
 * Extends the original octop ProviderConfigModal with:
 *   - Embedded ModelListEditor for per-model enable/disable/add/delete
 *   - Ollama section (only shown when kind=openai and name/base_url suggests Ollama)
 *     with local model list, download, and delete UI
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  App,
  Button,
  Divider,
  Form,
  Input,
  Modal,
  Progress,
  Select,
} from "@/ui";
import {
  Sheet,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@octop/ui";

import { Download, Key, Loader2, Trash2, X, Zap } from "lucide-react";
import { useTranslation } from "react-i18next";
import { request } from "../../../../../api/request";
import { ApiResponseError } from "../../../../../api/responseError";
import type { ProviderRow, ProviderModel } from "../../useProviders";
import {
  isEmbeddingModel,
  isRerankModel,
  providerDisplayName,
  providerHasCredential,
} from "../../useProviders";
import { fetchProviderModels, testProviderDraft } from "../../providerApi";
import { inferInputModalities } from "../../wizardModelMeta";
import { getProviderDocs } from "../../../../../assets/providers";
import { ollamaModelApi } from "../../../../../api/modules/ollamaModel";
import { onnxModelApi } from "../../../../../api/modules/onnxModel";
import {
  setOnnxDownloadProgressHandler,
  watchOnnxDownload,
} from "../../../../../api/modules/onnxDownloadWatcher";
import {
  CODEX_PROVIDER_NAME,
  looksLikeOllamaProvider,
  isOnnxProviderRow,
} from "../../presetUtils";
import {
  isMagpieProvider,
  magpieIntegrationExtra,
  magpieRefreshBody,
  magpieRefreshConnectionChanged,
  magpieRefreshLeavesDirty,
  planMagpieSync,
} from "../../magpie";
import { expandOllamaDownloadedIds } from "../../ollamaNames";
import { CodexOAuthConnect } from "../CodexOAuthConnect";
import { MagpieServerNotice } from "../MagpieServerNotice";
import { ModelListEditor } from "./ModelListEditor";
import { StreamUsageAdvanced } from "../StreamUsageAdvanced";
import { TestStreamHint } from "../TestStreamHint";
import {
  MODAL_FOOTER_CLASS,
  MODAL_FOOTER_LEFT_CLASS,
  MODAL_FOOTER_RIGHT_CLASS,
} from "../../modelStyles";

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

interface ProviderConfigForm {
  display_name?: string;
  base_url?: string;
  api_key?: string;
  model?: string;
  note?: string;
  kind: string;
  stream_usage?: boolean;
}

interface ProviderConfigModalProps {
  provider: ProviderRow;
  open: boolean;
  onClose: () => void;
  onSaved: () => void | Promise<void>;
  onOnnxDepsChange?: (available: boolean) => void;
  /** API path prefix for PATCH/test. Defaults to "/providers". */
  apiPrefix?: string;
}

function formatFileSize(bytes: number): string {
  if (bytes === 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  return `${(bytes / Math.pow(1024, i)).toFixed(1)} ${units[i]}`;
}

export function ProviderConfigModal({
  provider,
  open,
  onClose,
  onSaved,
  onOnnxDepsChange,
  apiPrefix = "/providers",
}: ProviderConfigModalProps) {
  const { t } = useTranslation();
  const { modal, message } = App.useApp();
  const [saving, setSaving] = useState(false);
  const [formDirty, setFormDirty] = useState(false);
  const [testing, setTesting] = useState(false);
  const [fetchingModels, setFetchingModels] = useState(false);
  const [form] = Form.useForm<ProviderConfigForm>();
  const [draftModels, setDraftModels] = useState<ProviderModel[]>([]);

  const isCodexOAuth = provider.name === CODEX_PROVIDER_NAME;
  const [codexReady, setCodexReady] = useState(false);
  const hasApiKey = providerHasCredential(provider);
  const needsOAuth = isCodexOAuth && !(codexReady && hasApiKey);
  const isOllama = looksLikeOllamaProvider(provider);
  const isOnnx = isOnnxProviderRow(provider);
  const isMagpie = isMagpieProvider(provider);
  const [downloadedIds, setDownloadedIds] = useState<string[]>([]);
  const [downloadingIds, setDownloadingIds] = useState<string[]>([]);
  const [onnxSizeById, setOnnxSizeById] = useState<Record<string, number>>({});
  const [downloadProgressOpen, setDownloadProgressOpen] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState(0);
  const [downloadProgressLabel, setDownloadProgressLabel] = useState("");
  const [downloadProgressModel, setDownloadProgressModel] = useState("");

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
    [apiPrefix, draftModels, form, isOnnx, onSaved, provider.id, t],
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
  }, []);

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
    modal.confirm({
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
    modal.confirm({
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
  }, [isOllama, isOnnx, onOnnxDepsChange]);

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
    [enableModelAfterDownload, refreshDownloadedIds, t],
  );

  const dismissDownloadProgressToBackground = useCallback(() => {
    setDownloadProgressOpen(false);
    setOnnxDownloadProgressHandler(undefined);
    message.info(t("models.localDownloadBackground"));
  }, [t]);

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
    [handleOnnxDownloadTerminal, t],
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
  }, [downloadProgressOpen, downloadProgressModel, t]);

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
        modal.confirm({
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

      modal.confirm({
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
  }, [open, isOllama, isOnnx, refreshDownloadedIds]);

  // ======================== Form ========================

  const apiKeyExtra = useMemo(() => {
    const hint = hasApiKey
      ? t("models.apiKeyExtraConfigured")
      : t("models.apiKeyExtraOptional");
    const nameSlug = provider.name.toLowerCase().replace(/\s+/g, "-");
    const docsUrl =
      getProviderDocs(provider.name) ??
      getProviderDocs(provider.name.toLowerCase()) ??
      getProviderDocs(nameSlug);
    if (!docsUrl) return hint;
    return (
      <>
        {hint}{" "}
        <a
          href={docsUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="text-xs whitespace-nowrap text-primary no-underline transition-opacity duration-150 ease-in-out hover:underline hover:opacity-80"
        >
          <Key size={12} style={{ marginRight: 4 }} />
          {t("models.getApiKey")}
        </a>
      </>
    );
  }, [hasApiKey, provider.name, t]);

  const apiKeyPlaceholder = useMemo(() => {
    if (hasApiKey) return t("models.apiKeyPlaceholderKeep");
    return "sk-...";
  }, [hasApiKey, t]);

  useEffect(() => {
    if (!open) return;
    // Only hydrate when the modal opens (or provider id changes), so
    // background refreshes / local model toggles do not reset the form.
    const savedModel = (provider.model ?? "").trim();
    form.setFieldsValue({
      display_name: provider.display_name ?? "",
      kind: provider.kind,
      base_url: provider.base_url ?? "",
      api_key: undefined,
      note: provider.note ?? "",
      stream_usage: provider.stream_usage !== false,
    });
    // undefined is skipped by setFieldsValue, so an empty default has to be
    // reset or the previous provider's model stays selected.
    if (savedModel) form.setFieldValue("model", savedModel);
    else form.resetFields(["model"]);
    setDraftModels(
      (provider.models ?? []).map((m) => ({
        ...m,
        enabled: m.enabled !== false,
      })),
    );
    setFormDirty(false);
  }, [open, provider.id, form]);

  // The account catalog is saved on the server while this drawer remains open.
  // Keep unsaved edits to surviving models, never resurrect a retired id.
  const previousCatalog = useRef(provider.models);
  useEffect(() => {
    const previous = previousCatalog.current;
    previousCatalog.current = provider.models;
    if (!isCodexOAuth || !open || previous === provider.models) return;
    const saved = new Map(previous.map((model) => [model.id, model]));
    setDraftModels((draft) => {
      const edits = new Map(
        draft
          .filter((m) => {
            const old = saved.get(m.id);
            return (
              old &&
              JSON.stringify({ ...old, enabled: old.enabled !== false }) !==
                JSON.stringify(m)
            );
          })
          .map((m) => [m.id, m]),
      );
      return provider.models.map((m) => edits.get(m.id) ?? m);
    });
    const selected = form.getFieldValue("model");
    if (
      selected &&
      !provider.models.some((m) => m.id === selected && m.enabled !== false)
    ) {
      form.setFieldValue("model", null);
    }
  }, [form, isCodexOAuth, open, provider.models]);

  const handleModelsChange = (models: ProviderModel[]) => {
    setDraftModels(models);
    setFormDirty(true);
  };

  const handleSubmit = async () => {
    try {
      const values = await form.validateFields();
      setSaving(true);

      const payload: Record<string, unknown> = {};
      const trimmedDisplayName = (values.display_name ?? "").trim();
      if (trimmedDisplayName !== (provider.display_name ?? "").trim())
        payload.display_name = trimmedDisplayName || null;
      if (values.kind !== provider.kind) payload.kind = values.kind;
      // OAuth owns the endpoint and credentials, even after an account switch.
      if (!isCodexOAuth) {
        if ((values.base_url ?? "") !== (provider.base_url ?? ""))
          payload.base_url = values.base_url?.trim() || null;
        if (values.api_key !== undefined && values.api_key !== "")
          payload.api_key = values.api_key.trim();
      }
      if ((values.note ?? "") !== (provider.note ?? ""))
        payload.note = values.note?.trim() || null;
      const embeddingLane = provider.purpose === "embedding" || isOnnx;
      if (
        !isOnnx &&
        !embeddingLane &&
        provider.kind === "openai" &&
        Boolean(values.stream_usage) !== (provider.stream_usage !== false)
      ) {
        payload.stream_usage = Boolean(values.stream_usage);
      }
      // default model
      const existingDefault = (provider.model ?? "").trim();
      if ((values.model ?? "").trim() !== existingDefault)
        payload.model = values.model?.trim() || null;

      const modelsForSave =
        embeddingLane && !isOnnx
          ? draftModels.map((m) =>
              isEmbeddingModel(m, true)
                ? { ...m, embedding: true, task: "embedding" }
                : m,
            )
          : draftModels;
      const modelsChanged =
        JSON.stringify(
          (provider.models ?? []).map((m) => ({
            ...m,
            enabled: m.enabled !== false,
          })),
        ) !== JSON.stringify(modelsForSave);
      if (modelsChanged) {
        payload.models = modelsForSave;
      }

      if (Object.keys(payload).length === 0) {
        message.info(t("models.noChanges"));
        setSaving(false);
        return;
      }

      await request(`${apiPrefix}/${provider.id}`, {
        method: "PATCH",
        body: JSON.stringify(payload),
      });
      message.success(
        t("models.providerConfigSaved", {
          name: trimmedDisplayName || provider.name,
        }),
      );
      await onSaved();
      setFormDirty(false);
      onClose();
    } catch (err) {
      if (err && typeof err === "object" && "errorFields" in err) return;
      message.error(
        err instanceof Error ? err.message : t("common.saveFailed"),
      );
    } finally {
      setSaving(false);
    }
  };

  const handleRevoke = () => {
    const displayLabel = provider.display_name?.trim() || provider.name;
    modal.confirm({
      title: t("models.revokeConfirmTitle"),
      content: t("models.revokeConfirmContentSimple", { name: displayLabel }),
      okText: t("models.revoke"),
      okButtonProps: { danger: true },
      cancelText: t("common.cancel"),
      onOk: async () => {
        try {
          await request(`${apiPrefix}/${provider.id}`, {
            method: "PATCH",
            body: JSON.stringify({ api_key: null }),
          });
          await onSaved();
          onClose();
          message.success(
            t("models.authorizationRevokedSimpleAlt", { name: displayLabel }),
          );
        } catch (err) {
          message.error(
            err instanceof Error ? err.message : t("models.revokeFailedSimple"),
          );
        }
      },
    });
  };

  const handleTest = async () => {
    setTesting(true);
    try {
      const values = form.getFieldsValue();
      const modelId =
        (values.model as string | undefined)?.trim() ||
        draftModels.find((m) => m.enabled !== false)?.id ||
        draftModels[0]?.id;
      if (!modelId) {
        message.warning(t("models.testDraftNeedModel"));
        return;
      }

      if (isOnnx) {
        if (!downloadedIds.includes(modelId)) {
          message.warning(t("models.onnxTestNeedDownload"));
          return;
        }
        const result = await onnxModelApi.test(modelId);
        if (result.ok) {
          const latency =
            result.latency_ms != null
              ? t("models.testConnectionLatency", {
                  time: Math.round(result.latency_ms),
                })
              : "";
          message.success(
            t("models.testConnectionSuccess", {
              name: modelId,
              latency,
            }),
          );
        } else {
          message.error(
            t("models.testConnectionFailed", {
              error: result.error ?? "unknown",
            }),
          );
        }
        return;
      }

      const draftApiKey = (values.api_key as string | undefined)?.trim();
      const draftBaseUrl = (values.base_url as string | undefined)?.trim();
      const useDraft =
        !!draftApiKey ||
        (!!draftBaseUrl && draftBaseUrl !== (provider.base_url ?? ""));

      if (useDraft && !draftApiKey && !hasApiKey) {
        message.warning(t("models.pleaseEnterApiKey"));
        return;
      }

      const model = draftModels.find((m) => m.id === modelId);
      const embedding =
        provider.purpose === "embedding" || isEmbeddingModel(model);
      const rerank = isRerankModel(model ?? { id: modelId });
      const apiMode = model?.api_mode;
      const apiFallback = model?.api_fallback;
      const result =
        useDraft || !hasApiKey
          ? await testProviderDraft({
              name: provider.name,
              kind: provider.kind,
              api_key: draftApiKey || undefined,
              provider_id: draftApiKey ? undefined : provider.id,
              base_url: draftBaseUrl || provider.base_url,
              model_id: modelId,
              api_mode: apiMode,
              api_fallback: apiFallback,
              embedding,
              rerank,
            })
          : await request<{
              ok: boolean;
              latency_ms?: number;
              error?: string;
              fallback_used?: boolean;
              api_mode_used?: ProviderModel["api_mode"];
            }>(`${apiPrefix}/${provider.id}/test`, {
              method: "POST",
              body: JSON.stringify({
                model_id: modelId,
                api_mode: apiMode,
                api_fallback: apiFallback,
                embedding,
                rerank,
              }),
            });

      if (result.ok) {
        if (result.fallback_used) {
          message.warning(t("models.apiFallbackTestUsed"));
        } else {
          const latency =
            result.latency_ms != null
              ? t("models.testConnectionLatency", { time: result.latency_ms })
              : "";
          const displayLabel =
            (
              form.getFieldValue("display_name") as string | undefined
            )?.trim() ||
            provider.display_name?.trim() ||
            provider.name;
          message.success(
            t("models.testConnectionSuccess", {
              name: displayLabel,
              latency,
            }),
          );
        }
      } else {
        message.error(
          t("models.testConnectionFailed", {
            error: result.error ?? "unknown",
          }),
        );
      }
    } catch (err) {
      message.error(
        err instanceof Error ? err.message : t("models.testFailedSimple"),
      );
    } finally {
      setTesting(false);
    }
  };

  const handleFetchModels = async () => {
    try {
      if (isOnnx) {
        setFetchingModels(true);
        const catalog = await onnxModelApi.getCatalog();
        const existingIds = new Set(draftModels.map((m) => m.id));
        const missing = (catalog || []).filter((m) => !existingIds.has(m.id));
        if (missing.length === 0) {
          message.info(t("models.fetchModelsNoNew"));
          return;
        }
        const added: ProviderModel[] = missing.map((m) => ({
          id: m.id,
          name: m.name || m.id,
          enabled: false,
          embedding: true,
          task: "embedding",
          input: ["text"],
          thinking: null,
        }));
        setDraftModels((prev) => [...prev, ...added]);
        setFormDirty(true);
        const sizeMap: Record<string, number> = {};
        for (const it of catalog || []) {
          if (it.size_gb != null) sizeMap[it.id] = it.size_gb;
        }
        setOnnxSizeById((prev) => ({ ...prev, ...sizeMap }));
        message.success(
          t("models.fetchModelsMerged", { count: missing.length }),
        );
        return;
      }

      const values = form.getFieldsValue();
      const kind = (values.kind as string | undefined) ?? provider.kind;
      if (kind !== "openai") {
        message.warning(t("models.fetchModelsUnsupportedKind"));
        return;
      }
      const draftApiKey = (values.api_key as string | undefined)?.trim();
      const draftBaseUrl = (values.base_url as string | undefined)?.trim();
      if (!draftApiKey && !hasApiKey) {
        message.warning(t("models.pleaseEnterApiKey"));
        return;
      }

      setFetchingModels(true);
      const result = await fetchProviderModels({
        kind: "openai",
        api_key: draftApiKey || undefined,
        provider_id: draftApiKey ? undefined : provider.id,
        base_url: draftBaseUrl || provider.base_url,
        name: provider.name,
        extra_json: isMagpie ? magpieIntegrationExtra() : undefined,
      });
      if (!result.ok) {
        message.error(
          t("models.fetchModelsFailed", {
            error: result.error ?? "unknown",
          }),
        );
        return;
      }
      if (isMagpie) {
        const plan = planMagpieSync(draftModels, result.models ?? []);
        if (plan.added.length === 0 && plan.removed.length === 0) {
          message.info(t("models.magpieRefreshUnchanged"));
          return;
        }
        const refreshBody = magpieRefreshBody({
          models: plan.models,
          savedBaseUrl: provider.base_url,
          draftBaseUrl,
          draftApiKey,
        });
        const lines = [
          plan.removed.length > 0 &&
          plan.added.length === 0 &&
          plan.models.length === 0
            ? t("models.magpieRefreshRemoveAll")
            : "",
          plan.added.length > 0
            ? t("models.magpieRefreshAdded", { models: plan.added.join(", ") })
            : "",
          plan.removed.length > 0
            ? t("models.magpieRefreshRemoved", {
                models: plan.removed.join(", "),
              })
            : "",
          plan.removed.length > 0 ? t("models.magpieRefreshPins") : "",
          magpieRefreshConnectionChanged(refreshBody)
            ? t("models.magpieRefreshConnection")
            : "",
        ].filter(Boolean);
        modal.confirm({
          title: t("models.magpieRefreshTitle"),
          content: lines.join("\n"),
          okText: t("common.confirm"),
          cancelText: t("common.cancel"),
          onOk: async () => {
            // Keep the catalog tied to the connection used for its fetch.
            const body = refreshBody;
            await request(`${apiPrefix}/${provider.id}`, {
              method: "PATCH",
              body: JSON.stringify(body),
            });
            setDraftModels(plan.models);
            const current = form.getFieldsValue();
            setFormDirty(
              magpieRefreshLeavesDirty(
                body,
                {
                  display_name: provider.display_name,
                  base_url: provider.base_url,
                  note: provider.note,
                  model: provider.model,
                  kind: provider.kind,
                  stream_usage: provider.stream_usage,
                },
                {
                  display_name: current.display_name as string | undefined,
                  base_url: current.base_url as string | undefined,
                  api_key: current.api_key as string | undefined,
                  note: current.note as string | undefined,
                  model: current.model as string | undefined,
                  kind: current.kind as string | undefined,
                  stream_usage: current.stream_usage as boolean | undefined,
                },
              ),
            );
            message.success(t("models.magpieRefreshSaved"));
            await onSaved();
          },
        });
        return;
      }
      const fetched = result.models ?? [];
      if (isOllama && fetched.length > 0) {
        setDownloadedIds((prev) =>
          expandOllamaDownloadedIds([...prev, ...fetched.map((m) => m.id)]),
        );
      }
      if (fetched.length === 0) {
        message.info(t("models.fetchModelsNoNew"));
        return;
      }

      const existingIds = new Set(draftModels.map((m) => m.id));
      const missing = fetched.filter((m) => !existingIds.has(m.id));
      if (missing.length === 0) {
        message.info(t("models.fetchModelsNoNew"));
        return;
      }

      const added: ProviderModel[] = missing.map((m) => ({
        id: m.id,
        name: m.name || m.id,
        enabled: false,
        input:
          provider.purpose === "embedding" || isEmbeddingModel(m)
            ? ["text"]
            : inferInputModalities(m.id, m.input),
        thinking: null,
      }));
      setDraftModels((prev) => [...prev, ...added]);
      setFormDirty(true);
      message.success(t("models.fetchModelsMerged", { count: missing.length }));
    } catch (err) {
      message.error(
        err instanceof Error
          ? err.message
          : t("models.fetchModelsFailed", { error: "unknown" }),
      );
    } finally {
      setFetchingModels(false);
    }
  };

  const savedDefaultModel = (provider.model ?? "").trim();
  const defaultModelOptions = useMemo(() => {
    const source =
      isOllama || isOnnx
        ? draftModels.filter((m) => downloadedIds.includes(m.id))
        : draftModels;
    const options = source.map((m) => ({
      value: m.id,
      label: m.name !== m.id ? `${m.name} (${m.id})` : m.id,
    }));
    if (
      savedDefaultModel &&
      !options.some((option) => option.value === savedDefaultModel)
    ) {
      options.unshift({ value: savedDefaultModel, label: savedDefaultModel });
    }
    return options;
  }, [draftModels, downloadedIds, isOllama, isOnnx, savedDefaultModel]);

  return (
    <Sheet
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
    >
      <SheetContent
        side="right"
        className="sm:max-w-none"
        style={{ width: 640, maxWidth: "100vw" }}
      >
        <SheetHeader className="shrink-0 border-b border-border pr-12">
          <SheetTitle className="min-w-0 truncate text-base leading-none">
            {t("models.configureProviderTitle", {
              name: providerDisplayName(provider),
            })}
          </SheetTitle>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 text-sm">
          {isMagpie ? <MagpieServerNotice /> : null}
          {isCodexOAuth && open && (
            <div className="mb-4">
              <CodexOAuthConnect
                hasBinding={hasApiKey}
                onSuccess={onSaved}
                onReadyChange={setCodexReady}
              />
            </div>
          )}
          {/* ===== Provider connection form ===== */}
          <Form
            form={form}
            layout="vertical"
            onValuesChange={() => setFormDirty(true)}
          >
            <Form.Item
              name="display_name"
              label={t("models.displayNameLabel")}
              extra={t("models.displayNameHint", { name: provider.name })}
            >
              <Input placeholder={provider.name} maxLength={100} allowClear />
            </Form.Item>

            <Form.Item
              name="kind"
              label={t("models.kindLabel")}
              rules={[{ required: true }]}
            >
              <Input disabled style={{ color: "var(--muted-foreground)" }} />
            </Form.Item>

            {!isOnnx && !isCodexOAuth && (
              <>
                <Form.Item
                  name="base_url"
                  label="Base URL"
                  extra={
                    isMagpie
                      ? t("models.magpieAddressHint")
                      : t("models.baseUrlExtra")
                  }
                >
                  <Input placeholder="https://api.openai.com/v1" />
                </Form.Item>

                <Form.Item name="api_key" label="API Key" extra={apiKeyExtra}>
                  <Input.Password
                    placeholder={apiKeyPlaceholder}
                    visibilityToggle
                  />
                </Form.Item>
              </>
            )}

            {/* Default model — Select from the models list, or type freely */}
            <Form.Item
              name="model"
              label={t("models.defaultModelLabel")}
              extra={
                isOnnx
                  ? t("models.defaultModelDownloadedOnly")
                  : t(
                      "models.defaultModelExtra",
                      "测试连接时使用此模型；留空则使用第一个已启用的模型",
                    )
              }
            >
              {draftModels.length ? (
                <Select
                  showSearch
                  allowClear
                  placeholder={
                    isOllama || isOnnx
                      ? t("models.defaultModelDownloadedOnly")
                      : t("models.defaultModelPlaceholder")
                  }
                  options={defaultModelOptions}
                  notFoundContent={
                    isOllama || isOnnx
                      ? t("models.defaultModelNeedDownload")
                      : undefined
                  }
                />
              ) : (
                <Input placeholder={t("models.defaultModelPlaceholder")} />
              )}
            </Form.Item>

            <Form.Item name="note" label={t("models.noteLabel")}>
              <Input.TextArea
                rows={2}
                placeholder={t("models.notePlaceholder")}
              />
            </Form.Item>

            {!isOnnx && provider.kind === "openai" ? (
              <StreamUsageAdvanced />
            ) : null}
          </Form>

          <div style={{ marginBottom: 16 }}>
            <Button
              size="small"
              icon={<Zap size={12} />}
              loading={testing}
              disabled={needsOAuth || (isCodexOAuth && !draftModels.length)}
              onClick={handleTest}
            >
              {t("models.testConnection")}
            </Button>
            {!isCodexOAuth && (
              <Button
                size="small"
                icon={<Download size={12} />}
                loading={fetchingModels}
                onClick={() => void handleFetchModels()}
                style={{ marginLeft: 8 }}
              >
                {isMagpie ? t("models.magpieRefresh") : t("models.fetchModels")}
              </Button>
            )}
            {!isOnnx && provider.kind === "openai" ? <TestStreamHint /> : null}
          </div>

          {/* ===== Models section ===== */}
          <Divider orientation="left" style={{ fontSize: 13 }}>
            {t("models.manageModels")}
          </Divider>

          <ModelListEditor
            provider={provider}
            models={draftModels}
            onModelsChange={handleModelsChange}
            catalogManaged={isCodexOAuth}
            canTest={isCodexOAuth ? !needsOAuth : undefined}
            apiPrefix={apiPrefix}
            forcePurpose={
              provider.purpose === "embedding" || isOnnx
                ? "embedding"
                : undefined
            }
            localDownload={
              isOllama || isOnnx
                ? {
                    downloadedIds,
                    downloadingIds,
                    onDownload: (id) => void handleLocalModelDownload(id),
                    requireDownloadToEnable: true,
                  }
                : undefined
            }
          />

          <Modal
            open={downloadProgressOpen}
            title={t("models.localDownloadProgressTitle")}
            onCancel={dismissDownloadProgressToBackground}
            closable
            maskClosable
            destroyOnHidden={false}
            footer={
              <Button onClick={dismissDownloadProgressToBackground}>
                {t("models.localDownloadContinueBackground")}
              </Button>
            }
          >
            <div style={{ marginBottom: 8, fontSize: 13 }}>
              {downloadProgressLabel || downloadProgressModel}
            </div>
            <Progress percent={downloadProgress} status="active" />
            <div
              style={{
                marginTop: 8,
                fontSize: 12,
                color: "var(--muted-foreground)",
              }}
            >
              {t("models.localDownloadBackgroundHint")}
            </div>
          </Modal>

          {/* ===== Ollama local models section ===== */}
          {isOllama && (
            <>
              <Divider
                orientation="left"
                style={{ fontSize: 13, marginTop: 24 }}
              >
                {t("models.ollamaLocalModels")}
              </Divider>

              <div style={{ marginBottom: 12 }}>
                <div style={{ fontSize: 13, marginBottom: 6 }}>
                  {t("models.ollamaModelsDir")}
                </div>
                <div style={{ display: "flex", gap: 8 }}>
                  <Input
                    value={ollamaModelsDir}
                    onChange={(e) => setOllamaModelsDir(e.target.value)}
                    placeholder={t("models.ollamaModelsDirPlaceholder")}
                  />
                  <Button
                    loading={savingModelsDir || !ollamaServiceLoaded}
                    disabled={!ollamaServiceLoaded}
                    onClick={() => void handleSaveOllamaModelsDir()}
                  >
                    {t("models.ollamaModelsDirApply")}
                  </Button>
                </div>
                <div
                  style={{
                    fontSize: 12,
                    color: "var(--muted-foreground)",
                    marginTop: 4,
                  }}
                >
                  {t("models.ollamaModelsDirHint")}
                </div>
              </div>

              {ollamaUnavailable ? (
                <div
                  style={{
                    fontSize: 12,
                    color: "var(--muted-foreground)",
                    padding: "8px 0",
                  }}
                >
                  {t("models.ollamaUnavailable")}
                </div>
              ) : loadingOllama ? (
                <div style={{ padding: "8px 0", fontSize: 12 }}>
                  <Loader2 size={12} style={{ marginRight: 6 }} />
                  {t("models.loading")}
                </div>
              ) : (
                <>
                  {/* Local models list */}
                  {ollamaModels.length > 0 && (
                    <div style={{ marginBottom: 12 }}>
                      {ollamaModels.map((m) => (
                        <div
                          key={m.name}
                          style={{
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "space-between",
                            padding: "6px 0",
                            borderBottom: "1px solid var(--border)",
                          }}
                        >
                          <div>
                            <span style={{ fontSize: 13, fontWeight: 500 }}>
                              {m.name}
                            </span>
                            {m.size > 0 && (
                              <span
                                style={{
                                  fontSize: 11,
                                  color: "var(--muted-foreground)",
                                  marginLeft: 8,
                                }}
                              >
                                {formatFileSize(m.size)}
                              </span>
                            )}
                          </div>
                          <Button
                            type="text"
                            size="small"
                            danger
                            icon={<Trash2 size={14} />}
                            onClick={() => handleOllamaDelete(m)}
                          />
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Active download tasks */}
                  {ollamaTasks.map((task) => (
                    <div
                      key={task.task_id}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 8,
                        padding: "6px 0",
                        borderBottom: "1px solid var(--border)",
                      }}
                    >
                      <Loader2 size={12} />
                      <span style={{ fontSize: 13, flex: 1 }}>
                        {t("models.localDownloading", { repo: task.name })}
                      </span>
                      <Button
                        type="text"
                        size="small"
                        danger
                        icon={<X size={14} />}
                        onClick={() => handleCancelOllamaDownload(task)}
                      />
                    </div>
                  ))}
                </>
              )}

              {/* Download form */}
              <Form
                form={downloadForm}
                layout="inline"
                style={{ marginTop: 12, gap: 8 }}
              >
                <Form.Item
                  name="name"
                  rules={[{ required: true }]}
                  style={{ flex: 1 }}
                >
                  <Input
                    placeholder={t("models.ollamaModelNamePlaceholder")}
                    style={{ width: "100%" }}
                  />
                </Form.Item>
                <Form.Item>
                  <Button
                    type="primary"
                    icon={<Download size={14} />}
                    onClick={handleOllamaDownload}
                  >
                    {t("models.localDownloadModel")}
                  </Button>
                </Form.Item>
              </Form>
            </>
          )}
        </div>
        <SheetFooter className="shrink-0 flex-row items-center justify-end gap-2 border-t border-border">
          <div className={MODAL_FOOTER_CLASS}>
            <div className={MODAL_FOOTER_LEFT_CLASS}>
              {hasApiKey && !isOnnx && !needsOAuth && (
                <Button danger size="small" onClick={handleRevoke}>
                  {t("models.revokeAuthorization")}
                </Button>
              )}
            </div>
            <div className={MODAL_FOOTER_RIGHT_CLASS}>
              <Button onClick={onClose}>{t("common.cancel")}</Button>
              <Button
                type="primary"
                loading={saving}
                disabled={!formDirty}
                onClick={handleSubmit}
              >
                {t("common.save")}
              </Button>
            </div>
          </div>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
