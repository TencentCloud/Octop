/**
 * ProviderConfigModal — edit existing provider + manage models + Ollama support
 * (right-side drawer).
 *
 * Extends the original octop ProviderConfigModal with:
 *   - Embedded ModelListEditor for per-model enable/disable/add/delete
 *   - Ollama section (only shown when kind=openai and name/base_url suggests Ollama)
 *     with local model list, download, and delete UI
 */
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { Form, message, Modal } from "@octop/ui";

import { Key } from "lucide-react";
import { useTranslation } from "react-i18next";
import { request } from "@/api/request";
import type { ProviderRow, ProviderModel } from "../../useProviders";
import {
  isEmbeddingModel,
  isRerankModel,
  providerHasCredential,
} from "../../useProviders";
import { fetchProviderModels, testProviderDraft } from "../../providerApi";
import { inferInputModalities } from "../../wizardModelMeta";
import { getProviderDocs } from "@/assets/providers";
import { onnxModelApi } from "@/api/modules/onnxModel";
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

import { ProviderConfigSheet } from "./ProviderConfigSheet";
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

export function ProviderConfigModal({
  provider,
  open,
  onClose,
  onSaved,
  onOnnxDepsChange,
  apiPrefix = "/providers",
}: ProviderConfigModalProps) {
  const { t } = useTranslation();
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

  const hydrateProviderForm = useEffectEvent(() => {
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
  });

  useEffect(() => {
    if (!open) return;
    // Only hydrate when the modal opens (or provider id changes), so
    // background refreshes / local model toggles do not reset the form.
    hydrateProviderForm();
  }, [open, provider.id]);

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
    Modal.confirm({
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
        provider.purpose === "embedding" || isOnnx || isEmbeddingModel(model);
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
        Modal.confirm({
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
    <ProviderConfigSheet
      apiPrefix={apiPrefix}
      provider={provider}
      open={open}
      onClose={onClose}
      onSaved={onSaved}
      onOnnxDepsChange={onOnnxDepsChange}
      form={form}
      draftModels={draftModels}
      setDraftModels={setDraftModels}
      isOllama={isOllama}
      isOnnx={isOnnx}
      isMagpie={isMagpie}
      isCodexOAuth={isCodexOAuth}
      needsOAuth={needsOAuth}
      hasApiKey={hasApiKey}
      downloadedIds={downloadedIds}
      setDownloadedIds={setDownloadedIds}
      downloadingIds={downloadingIds}
      setDownloadingIds={setDownloadingIds}
      onnxSizeById={onnxSizeById}
      setOnnxSizeById={setOnnxSizeById}
      downloadProgressOpen={downloadProgressOpen}
      setDownloadProgressOpen={setDownloadProgressOpen}
      downloadProgress={downloadProgress}
      setDownloadProgress={setDownloadProgress}
      downloadProgressLabel={downloadProgressLabel}
      setDownloadProgressLabel={setDownloadProgressLabel}
      downloadProgressModel={downloadProgressModel}
      setDownloadProgressModel={setDownloadProgressModel}
      setFormDirty={setFormDirty}
      formDirty={formDirty}
      saving={saving}
      testing={testing}
      fetchingModels={fetchingModels}
      apiKeyExtra={apiKeyExtra}
      apiKeyPlaceholder={apiKeyPlaceholder}
      defaultModelOptions={defaultModelOptions}
      handleModelsChange={handleModelsChange}
      handleSubmit={handleSubmit}
      handleRevoke={handleRevoke}
      handleTest={handleTest}
      handleFetchModels={handleFetchModels}
      setCodexReady={setCodexReady}
    />
  );
}
