/**
 * ModelListEditor — edit the draft models list for a provider.
 *
 * Mutations stay local until the parent modal saves (PATCH full models array).
 * Connectivity tests still hit the live provider endpoint.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { App, Button, Form, Input, Select, Switch, Tooltip } from "@/ui";

import {
  Check,
  ChevronDown,
  ChevronUp,
  Download,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
  Zap,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { cn } from "@octop/ui";
import { request } from "../../../../../api/request";
import type { ResourceVisibilityMode } from "../../../../../api/modules/userGroups";
import {
  ResourceVisibilityFields,
  ResourceVisibilityGate,
} from "../../../../../components/ResourceVisibilityFields";
import type { ProviderRow, ProviderModel } from "../../useProviders";
import {
  isEmbeddingModel,
  isRerankModel,
  providerHasCredential,
} from "../../useProviders";
import { isOnnxProviderRow } from "../../presetUtils";
import { ModelMetaTags } from "../../modelMeta";
import { TokenCountInput } from "@/components/TokenCountInput";

const MODEL_LIST_EMPTY_CLASS =
  "p-6 text-center text-[13px] text-muted-foreground max-md:px-4 max-md:py-5";
const MODEL_ITEM_ID_CLASS =
  "overflow-hidden font-mono text-xs text-ellipsis whitespace-nowrap text-muted-foreground";

/** Common context-window sizes (absolute tokens). */
const CONTEXT_WINDOW_PRESETS = [
  8_000, 32_000, 64_000, 128_000, 200_000, 1_000_000,
] as const;

/** Common max-output sizes (absolute tokens). */
const MAX_TOKENS_PRESETS = [
  4_000, 8_000, 16_000, 32_000, 64_000, 128_000,
] as const;

const DEFAULT_CONTEXT_WINDOW = 128_000;

export interface LocalModelDownloadControl {
  /** Model ids already present on disk / in the local runtime. */
  downloadedIds: ReadonlySet<string> | readonly string[];
  /** Model ids currently downloading. */
  downloadingIds?: ReadonlySet<string> | readonly string[];
  onDownload: (modelId: string) => void;
  /** When true, enable switch is locked until the model is downloaded. */
  requireDownloadToEnable?: boolean;
}

interface ModelListEditorProps {
  provider: ProviderRow;
  models: ProviderModel[];
  onModelsChange: (models: ProviderModel[]) => void;
  /** API path prefix for test. Defaults to "/providers". */
  apiPrefix?: string;
  canTest?: boolean;
  catalogManaged?: boolean;
  /** Lock model purpose (embedding lane providers). */
  forcePurpose?: "chat" | "embedding";
  localDownload?: LocalModelDownloadControl;
  onTestModel?: (
    modelId: string,
    modelName: string,
    apiMode?: ProviderModel["api_mode"],
    apiFallback?: ProviderModel["api_fallback"],
  ) => Promise<{
    ok: boolean;
    latency_ms?: number;
    error?: string;
    fallback_used?: boolean;
    api_mode_used?: ProviderModel["api_mode"];
  }>;
}

const INPUT_TYPE_OPTIONS = [
  { value: "text", label: "inputTypeText" as const },
  { value: "image", label: "inputTypeImage" as const },
  { value: "audio", label: "inputTypeAudio" as const },
];

export function ModelListEditor({
  provider,
  models,
  onModelsChange,
  apiPrefix = "/providers",
  canTest,
  catalogManaged = false,
  forcePurpose,
  localDownload,
  onTestModel,
}: ModelListEditorProps) {
  const { t } = useTranslation();
  const { modal, message } = App.useApp();
  const downloadedSet = (() => {
    if (!localDownload) return null;
    const raw = localDownload.downloadedIds;
    return raw instanceof Set ? raw : new Set(raw);
  })();
  const downloadingSet = (() => {
    if (!localDownload?.downloadingIds) return new Set<string>();
    const raw = localDownload.downloadingIds;
    return raw instanceof Set ? raw : new Set(raw);
  })();
  const requireDownload = !!localDownload?.requireDownloadToEnable;
  const [adding, setAdding] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [editingModelId, setEditingModelId] = useState<string | null>(null);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [showReasoningProtocol, setShowReasoningProtocol] = useState(false);
  const [modelVisibility, setModelVisibility] =
    useState<ResourceVisibilityMode>("all");
  const [modelGroupIds, setModelGroupIds] = useState<string[]>([]);
  const [testingIds, setTestingIds] = useState<Set<string>>(new Set());
  const [testResults, setTestResults] = useState<
    Map<string, "success" | "failure">
  >(new Map());
  const [testingForm, setTestingForm] = useState(false);
  const [form] = Form.useForm();
  const formAnchorRef = useRef<HTMLDivElement>(null);
  const isOnnx = isOnnxProviderRow(provider);
  const apiModeValue = Form.useWatch("api_mode", form);
  const lockedPurpose =
    forcePurpose ??
    (provider.purpose === "embedding" ? "embedding" : undefined);
  const embeddingService = isOnnx || lockedPurpose === "embedding";
  const draftId = Form.useWatch("id", form) as string | undefined;
  const draftModel = models.find((m) => m.id === editingModelId) ?? {
    id: draftId ?? "",
  };
  const embeddingOn = isEmbeddingModel(draftModel, embeddingService);
  const rerankOn = isRerankModel(draftModel);

  const handleToggleEnabled = (
    modelId: string,
    _modelName: string,
    enabled: boolean,
  ) => {
    if (
      enabled &&
      requireDownload &&
      downloadedSet &&
      !downloadedSet.has(modelId)
    ) {
      message.warning(t("models.downloadBeforeEnable"));
      return;
    }
    onModelsChange(
      models.map((m) => (m.id === modelId ? { ...m, enabled } : m)),
    );
  };

  const handleRemoveModel = (modelId: string, modelName: string) => {
    modal.confirm({
      title: t("models.removeModel"),
      content: t("models.removeModelConfirm", {
        name: modelName,
        provider: provider.display_name?.trim() || provider.name,
      }),
      okText: t("common.delete"),
      okButtonProps: { danger: true },
      cancelText: t("common.cancel"),
      onOk: () => {
        onModelsChange(models.filter((m) => m.id !== modelId));
        if (editingModelId === modelId) resetForm();
        message.success(t("models.modelRemoved", { name: modelName }));
      },
    });
  };

  const runTest = async (
    modelId: string,
    modelName: string,
    embedding?: boolean,
    apiMode?: ProviderModel["api_mode"],
    apiFallback?: ProviderModel["api_fallback"],
  ): Promise<{
    ok: boolean;
    latency_ms?: number;
    error?: string;
    fallback_used?: boolean;
    api_mode_used?: ProviderModel["api_mode"];
  }> => {
    if (onTestModel) {
      return onTestModel(modelId, modelName, apiMode, apiFallback);
    }
    const model = models.find((m) => m.id === modelId);
    const isEmbedding = embedding ?? (isOnnx || isEmbeddingModel(model));
    return request<{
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
        embedding: isEmbedding,
        rerank: isRerankModel(model ?? { id: modelId }),
      }),
    });
  };

  const handleTestModel = async (modelId: string, modelName: string) => {
    setTestingIds((prev) => new Set(prev).add(modelId));
    try {
      const result = await runTest(
        modelId,
        modelName,
        undefined,
        models.find((m) => m.id === modelId)?.api_mode,
        models.find((m) => m.id === modelId)?.api_fallback,
      );
      if (result.ok) {
        if (result.fallback_used) {
          message.warning(t("models.apiFallbackTestUsed"));
        } else {
          message.success(
            t("models.testSuccess", {
              name: modelName,
              time: result.latency_ms ?? 0,
            }),
          );
        }
        setTestResults((prev) => new Map(prev).set(modelId, "success"));
      } else {
        message.error(
          t("models.testFailed", { error: result.error ?? "unknown" }),
        );
        setTestResults((prev) => new Map(prev).set(modelId, "failure"));
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      message.error(t("models.testFailed", { error: msg }));
      setTestResults((prev) => new Map(prev).set(modelId, "failure"));
    } finally {
      setTestingIds((prev) => {
        const next = new Set(prev);
        next.delete(modelId);
        return next;
      });
      setTimeout(() => {
        setTestResults((prev) => {
          const next = new Map(prev);
          next.delete(modelId);
          return next;
        });
      }, 2000);
    }
  };

  const handleTestFormModel = async () => {
    const modelId = (form.getFieldValue("id") as string | undefined)?.trim();
    if (!modelId) {
      message.warning(t("models.modelIdLabel"));
      return;
    }
    if (!(canTest ?? providerHasCredential(provider))) {
      message.warning(t("models.testRequiresAuth"));
      return;
    }
    setTestingForm(true);
    try {
      const apiMode = form.getFieldValue("api_mode") as
        | ProviderModel["api_mode"]
        | undefined;
      const apiFallback =
        apiMode === "responses"
          ? (form.getFieldValue("api_fallback") as
              | ProviderModel["api_fallback"]
              | undefined)
          : "none";
      const result = await runTest(
        modelId,
        modelId,
        embeddingOn,
        apiMode,
        apiFallback,
      );
      const modelName =
        (form.getFieldValue("name") as string | undefined)?.trim() || modelId;
      if (result.ok) {
        if (result.fallback_used) {
          message.warning(t("models.apiFallbackTestUsed"));
        } else {
          message.success(
            t("models.testSuccess", {
              name: modelName,
              time: result.latency_ms ?? 0,
            }),
          );
        }
      } else {
        message.error(
          t("models.testFailed", { error: result.error ?? "unknown" }),
        );
      }
    } catch (err) {
      message.error(t("models.testFailed", { error: String(err) }));
    } finally {
      setTestingForm(false);
    }
  };

  const buildModelEntry = (values: Record<string, unknown>): ProviderModel => {
    const id = (values.id as string).trim();
    const name = (values.name as string | undefined)?.trim() || id;
    const entry: ProviderModel = {
      id,
      name,
      enabled: true,
      input: ["text"],
      thinking: null,
    };
    entry.visibility = modelVisibility === "groups" ? "groups" : "all";
    entry.group_ids = modelVisibility === "groups" ? [...modelGroupIds] : [];
    if (rerankOn) {
      entry.task = "rerank";
      return entry;
    }
    if (embeddingOn) {
      entry.embedding = true;
      entry.task = "embedding";
      return entry;
    }
    if (values.input != null) {
      entry.input = (values.input as string[] | undefined) || ["text"];
    }
    if (values.context_window != null)
      entry.context_window = values.context_window as number;
    if (values.max_tokens != null)
      entry.max_tokens = values.max_tokens as number;
    entry.api_mode =
      (values.api_mode as ProviderModel["api_mode"] | undefined) ||
      "chat_completions";
    entry.api_fallback =
      entry.api_mode === "responses"
        ? (values.api_fallback as ProviderModel["api_fallback"] | undefined) ??
          "none"
        : "none";
    if (values.reasoning != null) entry.reasoning = values.reasoning as boolean;
    if (values.reasoning === true) {
      const efforts = (values.reasoning_efforts as string[] | undefined) || [];
      entry.reasoning_config = {
        supported: true,
        toggle: values.reasoning_toggle !== false,
        default_mode:
          (values.reasoning_default_mode as "auto" | "enabled" | "disabled") ||
          "auto",
        efforts,
        default_effort:
          (values.reasoning_default_effort as string | undefined) || null,
        effort_type:
          (values.reasoning_effort_type as "enum" | "token_budget") || "enum",
        adapter:
          (values.reasoning_adapter as
            | "status_only"
            | "thinking"
            | "thinking_nested_effort"
            | "openai_reasoning_effort"
            | "anthropic_adaptive"
            | "anthropic_budget"
            | "dashscope"
            | "openrouter") || "thinking",
      };
    }
    return entry;
  };

  const handleAddModel = async () => {
    try {
      const values = await form.validateFields();
      if (modelVisibility === "groups" && modelGroupIds.length === 0) {
        message.error(t("resourceVisibility.needGroup"));
        return;
      }
      const entry = buildModelEntry(values as Record<string, unknown>);
      if (models.some((m) => m.id === entry.id)) {
        message.error(t("models.initialModelDuplicate", { name: entry.id }));
        return;
      }
      if (requireDownload) {
        entry.enabled = false;
      }
      onModelsChange([...models, entry]);
      message.success(t("models.modelAdded", { name: entry.name }));
      resetForm();
    } catch (err) {
      if (err && typeof err === "object" && "errorFields" in err) return;
    }
  };

  const handleEditModel = async () => {
    if (!editingModelId) return;
    try {
      const values = await form.validateFields();
      if (modelVisibility === "groups" && modelGroupIds.length === 0) {
        message.error(t("resourceVisibility.needGroup"));
        return;
      }
      const entry = buildModelEntry(values as Record<string, unknown>);
      const existing = models.find((m) => m.id === editingModelId);
      if (existing) {
        entry.enabled = existing.enabled;
      }
      onModelsChange(models.map((m) => (m.id === editingModelId ? entry : m)));
      message.success(t("models.modelUpdated", { name: entry.name }));
      resetForm();
    } catch (err) {
      if (err && typeof err === "object" && "errorFields" in err) return;
    }
  };

  const startEditing = (model: ProviderModel & Record<string, unknown>) => {
    setAdding(false);
    setEditingModelId(model.id);
    form.setFieldsValue({
      id: model.id,
      name: model.name,
      context_window:
        (model as Record<string, unknown>).context_window ?? undefined,
      max_tokens: (model as Record<string, unknown>).max_tokens ?? undefined,
      api_mode: model.api_mode ?? "chat_completions",
      api_fallback: model.api_fallback ?? "none",
      reasoning: (model as Record<string, unknown>).reasoning ?? undefined,
      reasoning_toggle: model.reasoning_config?.toggle ?? true,
      reasoning_efforts: model.reasoning_config?.efforts ?? [],
      reasoning_default_mode: model.reasoning_config?.default_mode ?? "auto",
      reasoning_default_effort:
        model.reasoning_config?.default_effort ?? undefined,
      reasoning_effort_type: model.reasoning_config?.effort_type ?? "enum",
      reasoning_adapter: model.reasoning_config?.adapter ?? "thinking",
      input: model.input ?? ["text"],
    });
    setModelVisibility(model.visibility === "groups" ? "groups" : "all");
    setModelGroupIds(model.group_ids ?? []);
    const hasAdvanced = (model as Record<string, unknown>).reasoning != null;
    setShowAdvanced(hasAdvanced);
    const cfg = model.reasoning_config;
    setShowReasoningProtocol(
      Boolean(
        (cfg?.efforts?.length ?? 0) > 0 ||
          cfg?.default_effort ||
          (cfg?.adapter && cfg.adapter !== "thinking") ||
          (cfg?.effort_type && cfg.effort_type !== "enum"),
      ),
    );
  };

  const startAdding = () => {
    setEditingModelId(null);
    form.resetFields();
    setAdding(true);
    setShowAdvanced(false);
    setShowReasoningProtocol(false);
    setModelVisibility("all");
    setModelGroupIds([]);
    form.setFieldsValue({
      context_window: DEFAULT_CONTEXT_WINDOW,
      input: ["text"],
    });
  };

  const resetForm = () => {
    setAdding(false);
    setEditingModelId(null);
    setShowAdvanced(false);
    setShowReasoningProtocol(false);
    setModelVisibility("all");
    setModelGroupIds([]);
    form.resetFields();
  };

  const isEditing = editingModelId !== null;
  const isFormVisible = adding || isEditing;
  const hasApiKey = canTest ?? providerHasCredential(provider);

  useEffect(() => {
    if (!isFormVisible) return;
    const el = formAnchorRef.current;
    if (!el) return;
    const frame = window.requestAnimationFrame(() => {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [isFormVisible, editingModelId, adding]);

  const filteredModels = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    if (!query) return models;
    return models.filter(
      (m) =>
        m.id.toLowerCase().includes(query) ||
        m.name.toLowerCase().includes(query),
    );
  }, [models, searchQuery]);

  return (
    <div>
      {models.length > 0 && (
        <Input
          allowClear
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          prefix={<Search size={14} />}
          placeholder={t("models.searchModelsPlaceholder")}
          style={{ marginTop: 12 }}
        />
      )}
      <div className="mt-2 max-h-[360px] overflow-y-auto rounded-md border border-border max-md:max-h-[280px]">
        {models.length === 0 ? (
          <div className={MODEL_LIST_EMPTY_CLASS}>{t("models.noModels")}</div>
        ) : filteredModels.length === 0 ? (
          <div className={MODEL_LIST_EMPTY_CLASS}>
            {t("models.noMatchingModels")}
          </div>
        ) : (
          filteredModels.map((m) => {
            const isCurrentEditing = editingModelId === m.id;
            const isEnabled = m.enabled !== false;
            const isTesting = testingIds.has(m.id);
            const isDownloaded = downloadedSet ? downloadedSet.has(m.id) : true;
            const isDownloading = downloadingSet.has(m.id);
            const enableLocked = requireDownload && !isDownloaded;
            const embedding = isEmbeddingModel(m, embeddingService);
            return (
              <div
                key={m.id}
                className={cn(
                  "flex items-center justify-between border-b border-border px-4 py-2.5 transition-[background] duration-150 last:border-b-0 hover:bg-accent max-md:px-3 max-md:py-2",
                  isCurrentEditing &&
                    "border-l-[3px] border-l-primary bg-accent",
                  !isEnabled && "opacity-55",
                )}
              >
                <Tooltip
                  title={
                    enableLocked ? t("models.downloadBeforeEnable") : undefined
                  }
                >
                  <Switch
                    size="small"
                    checked={isEnabled && !enableLocked}
                    disabled={enableLocked}
                    onChange={(checked) =>
                      handleToggleEnabled(m.id, m.name, checked)
                    }
                    className="mr-2 shrink-0 max-md:mr-1.5"
                  />
                </Tooltip>
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span
                    className={cn(
                      "text-sm font-medium text-foreground",
                      !isEnabled && "text-muted-foreground",
                    )}
                  >
                    {m.name}
                  </span>
                  {m.name !== m.id && (
                    <span className={MODEL_ITEM_ID_CLASS}>{m.id}</span>
                  )}
                  {localDownload && (
                    <span className={MODEL_ITEM_ID_CLASS}>
                      {isDownloaded
                        ? t("models.localModelDownloaded")
                        : t("models.notDownloaded")}
                    </span>
                  )}
                  {embedding || isRerankModel(m) ? (
                    <span className={MODEL_ITEM_ID_CLASS}>
                      {t(
                        embedding
                          ? "models.embeddingOnlyTag"
                          : "models.rerankOnlyTag",
                      )}
                    </span>
                  ) : (
                    <ModelMetaTags
                      includeText
                      input={m.input}
                      context_window={m.context_window}
                      max_tokens={m.max_tokens}
                      reasoning={m.reasoning}
                    />
                  )}
                </div>
                <div className="ml-3 flex shrink-0 items-center gap-1 max-md:ml-2 max-md:gap-0.5">
                  {localDownload && !isDownloaded && (
                    <Button
                      type="text"
                      size="small"
                      icon={<Download size={14} />}
                      loading={isDownloading}
                      onClick={() => localDownload.onDownload(m.id)}
                      title={t("models.localDownloadModel")}
                      style={{ marginRight: 4 }}
                    />
                  )}
                  {hasApiKey &&
                    (isTesting ? (
                      <Button
                        type="text"
                        size="small"
                        loading
                        style={{ marginRight: 4 }}
                      />
                    ) : testResults.get(m.id) === "success" ? (
                      <Check
                        size={14}
                        style={{
                          color: "#52c41a",
                          marginRight: 8,
                        }}
                      />
                    ) : testResults.get(m.id) === "failure" ? (
                      <X
                        size={14}
                        style={{
                          color: "#ff4d4f",
                          marginRight: 8,
                        }}
                      />
                    ) : (
                      <Button
                        type="text"
                        size="small"
                        icon={<Zap size={14} />}
                        onClick={() => handleTestModel(m.id, m.name)}
                        title={t("models.testConnection")}
                        style={{ marginRight: 4 }}
                      />
                    ))}
                  <Button
                    type="text"
                    size="small"
                    icon={<Pencil size={14} />}
                    title={t("models.editModel")}
                    aria-label={t("models.editModel")}
                    onClick={() =>
                      startEditing(m as ProviderModel & Record<string, unknown>)
                    }
                    disabled={isCurrentEditing}
                  />
                  {!catalogManaged && (
                    <Button
                      type="text"
                      size="small"
                      danger
                      icon={<Trash2 size={14} />}
                      onClick={() => handleRemoveModel(m.id, m.name)}
                    />
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      {isFormVisible ? (
        <div
          ref={formAnchorRef}
          className="mt-3 rounded-md border border-dashed border-input bg-muted p-4 max-md:p-3"
        >
          <Form form={form} layout="vertical" style={{ marginBottom: 0 }}>
            <Form.Item
              name="id"
              label={t("models.modelIdLabel")}
              rules={[{ required: true, message: t("models.modelIdLabel") }]}
              style={{ marginBottom: 12 }}
            >
              <Input
                placeholder={t("models.modelIdPlaceholder")}
                disabled={isEditing}
              />
            </Form.Item>
            <Form.Item
              name="name"
              label={t("models.modelNameLabel")}
              style={{ marginBottom: 12 }}
            >
              <Input placeholder={t("models.modelNamePlaceholder")} />
            </Form.Item>

            <Form.Item
              label={t("models.modelPurpose")}
              style={{ marginBottom: 12 }}
            >
              {t(
                rerankOn
                  ? "models.rerankOnlyTag"
                  : embeddingOn
                  ? "models.purposeEmbedding"
                  : "models.purposeChat",
              )}
            </Form.Item>

            {embeddingOn || rerankOn ? null : (
              <>
                {provider.kind !== "anthropic" &&
                  provider.kind !== "bedrock" && (
                    <Form.Item
                      name="api_mode"
                      label={t("models.apiMode")}
                      extra={t("models.apiModeHint")}
                      initialValue="chat_completions"
                      style={{ marginBottom: 12 }}
                    >
                      <Select
                        disabled={catalogManaged}
                        options={[
                          {
                            value: "chat_completions",
                            label: t("models.apiModeChatCompletions"),
                          },
                          {
                            value: "responses",
                            label: t("models.apiModeResponses"),
                          },
                        ]}
                      />
                    </Form.Item>
                  )}
                {provider.kind !== "anthropic" &&
                  provider.kind !== "bedrock" &&
                  apiModeValue === "responses" && (
                    <Form.Item
                      name="api_fallback"
                      label={t("models.apiFallback")}
                      extra={t("models.apiFallbackHint")}
                      initialValue="none"
                      style={{ marginBottom: 12 }}
                    >
                      <Select
                        disabled={catalogManaged}
                        options={[
                          {
                            value: "none",
                            label: t("models.apiFallbackNone"),
                          },
                          {
                            value: "chat_completions",
                            label: t("models.apiFallbackChatCompletions"),
                          },
                        ]}
                      />
                    </Form.Item>
                  )}
                <Form.Item
                  name="input"
                  label={t("models.inputTypes")}
                  initialValue={["text"]}
                  style={{ marginBottom: 12 }}
                >
                  <Select
                    mode="multiple"
                    allowClear
                    placeholder={t("models.inputTypes")}
                    options={INPUT_TYPE_OPTIONS.map((opt) => ({
                      value: opt.value,
                      label: t(`models.${opt.label}`),
                    }))}
                  />
                </Form.Item>

                <div style={{ display: "flex", gap: 12 }}>
                  <Form.Item
                    name="context_window"
                    label={t("models.contextWindow")}
                    extra={t("models.contextWindowHint")}
                    initialValue={DEFAULT_CONTEXT_WINDOW}
                    style={{ flex: 1, marginBottom: 12 }}
                  >
                    <TokenCountInput
                      presets={CONTEXT_WINDOW_PRESETS}
                      placeholder={t("models.contextWindowPlaceholder")}
                    />
                  </Form.Item>
                  <Form.Item
                    name="max_tokens"
                    label={t("models.maxTokens")}
                    style={{ flex: 1, marginBottom: 12 }}
                  >
                    <TokenCountInput
                      presets={MAX_TOKENS_PRESETS}
                      placeholder={t("models.maxTokensPlaceholder")}
                    />
                  </Form.Item>
                </div>

                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 6,
                    marginBottom: showAdvanced ? 8 : 12,
                  }}
                >
                  <Button
                    type="link"
                    size="small"
                    style={{ padding: 0 }}
                    icon={
                      showAdvanced ? (
                        <ChevronUp size={14} />
                      ) : (
                        <ChevronDown size={14} />
                      )
                    }
                    onClick={() => setShowAdvanced(!showAdvanced)}
                  >
                    {showAdvanced
                      ? t("models.hideAdvanced")
                      : t("models.showAdvanced")}
                  </Button>
                </div>

                {showAdvanced && (
                  <div
                    style={{
                      background: "var(--muted)",
                      borderRadius: 6,
                      padding: "12px 12px 4px",
                      marginBottom: 12,
                    }}
                  >
                    <Form.Item
                      name="reasoning"
                      label={t("models.reasoning")}
                      valuePropName="checked"
                      style={{ marginBottom: 10 }}
                    >
                      <Switch size="small" />
                    </Form.Item>
                    <Form.Item noStyle shouldUpdate>
                      {({ getFieldValue }) =>
                        getFieldValue("reasoning") ? (
                          <>
                            <div style={{ display: "flex", gap: 12 }}>
                              <Form.Item
                                name="reasoning_toggle"
                                label={t("models.reasoningToggle", "允许开关")}
                                extra={t("models.reasoningToggleHint")}
                                valuePropName="checked"
                                initialValue
                                style={{ flex: 1, marginBottom: 10 }}
                              >
                                <Switch size="small" />
                              </Form.Item>
                              <Form.Item
                                name="reasoning_default_mode"
                                label={t("models.reasoningDefault", "默认思考")}
                                initialValue="auto"
                                style={{ flex: 1, marginBottom: 10 }}
                              >
                                <Select
                                  options={[
                                    {
                                      value: "auto",
                                      label: t("chat.reasoningAuto", "自动"),
                                    },
                                    {
                                      value: "enabled",
                                      label: t("chat.reasoningEnabled", "开启"),
                                    },
                                    {
                                      value: "disabled",
                                      label: t(
                                        "chat.reasoningDisabled",
                                        "关闭",
                                      ),
                                    },
                                  ]}
                                />
                              </Form.Item>
                            </div>
                            <Button
                              type="link"
                              size="small"
                              style={{ padding: 0, marginBottom: 8 }}
                              icon={
                                showReasoningProtocol ? (
                                  <ChevronUp size={14} />
                                ) : (
                                  <ChevronDown size={14} />
                                )
                              }
                              onClick={() =>
                                setShowReasoningProtocol((prev) => !prev)
                              }
                            >
                              {showReasoningProtocol
                                ? t("models.hideCustomReasoning")
                                : t("models.customReasoning")}
                            </Button>
                            {showReasoningProtocol ? (
                              <>
                                <Form.Item
                                  name="reasoning_efforts"
                                  label={t(
                                    "models.reasoningEfforts",
                                    "支持的思考强度",
                                  )}
                                  style={{ marginBottom: 10 }}
                                >
                                  <Select
                                    mode="tags"
                                    tokenSeparators={[","]}
                                    placeholder="low, medium, high, max, xhigh"
                                  />
                                </Form.Item>
                                <div style={{ display: "flex", gap: 12 }}>
                                  <Form.Item
                                    name="reasoning_default_effort"
                                    label={t(
                                      "models.reasoningDefaultEffort",
                                      "默认强度",
                                    )}
                                    style={{ flex: 1, marginBottom: 10 }}
                                  >
                                    <Input placeholder="high" />
                                  </Form.Item>
                                  <Form.Item
                                    name="reasoning_effort_type"
                                    label={t(
                                      "models.reasoningEffortType",
                                      "强度类型",
                                    )}
                                    initialValue="enum"
                                    style={{ flex: 1, marginBottom: 10 }}
                                  >
                                    <Select
                                      options={[
                                        {
                                          value: "enum",
                                          label: t(
                                            "models.reasoningEffortEnum",
                                            "强度档位",
                                          ),
                                        },
                                        {
                                          value: "token_budget",
                                          label: t(
                                            "models.reasoningEffortBudget",
                                            "Token 预算",
                                          ),
                                        },
                                      ]}
                                    />
                                  </Form.Item>
                                </div>
                                <Form.Item
                                  name="reasoning_adapter"
                                  label={t(
                                    "models.reasoningAdapter",
                                    "推理协议",
                                  )}
                                  initialValue="thinking"
                                  style={{ marginBottom: 10 }}
                                >
                                  <Select
                                    options={[
                                      {
                                        value: "status_only",
                                        label: t(
                                          "models.reasoningAdapterStatusOnly",
                                          "仅标记（始终推理）",
                                        ),
                                      },
                                      {
                                        value: "openai_reasoning_effort",
                                        label: t(
                                          "models.reasoningAdapterOpenAI",
                                          "OpenAI / Gemini / Groq",
                                        ),
                                      },
                                      {
                                        value: "anthropic_adaptive",
                                        label: t(
                                          "models.reasoningAdapterAnthropicAdaptive",
                                          "Anthropic Adaptive",
                                        ),
                                      },
                                      {
                                        value: "anthropic_budget",
                                        label: t(
                                          "models.reasoningAdapterAnthropicBudget",
                                          "Anthropic Token Budget",
                                        ),
                                      },
                                      {
                                        value: "thinking",
                                        label: t(
                                          "models.reasoningAdapterThinking",
                                          "DeepSeek / GLM / Kimi",
                                        ),
                                      },
                                      {
                                        value: "thinking_nested_effort",
                                        label: t(
                                          "models.reasoningAdapterNestedEffort",
                                          "TokenHub 嵌套强度",
                                        ),
                                      },
                                      {
                                        value: "dashscope",
                                        label: t(
                                          "models.reasoningAdapterDashScope",
                                          "DashScope / 阿里云",
                                        ),
                                      },
                                      {
                                        value: "openrouter",
                                        label: t(
                                          "models.reasoningAdapterOpenRouter",
                                          "OpenRouter",
                                        ),
                                      },
                                    ]}
                                  />
                                </Form.Item>
                              </>
                            ) : null}
                          </>
                        ) : null
                      }
                    </Form.Item>
                  </div>
                )}
              </>
            )}

            <ResourceVisibilityGate
              allowOwner={false}
              visibility={modelVisibility === "groups" ? "groups" : "all"}
            >
              <div className="mt-1 mb-3 rounded-md border border-border bg-muted p-3">
                <div className="mb-1 text-[13px] font-medium text-foreground">
                  {t("resourceVisibility.groupAccess")}
                </div>
                <p className="mt-0 mb-2.5 text-xs leading-[1.5] text-muted-foreground">
                  {t("resourceVisibility.groupAccessHint")}
                </p>
                <ResourceVisibilityFields
                  allowOwner={false}
                  visibility={modelVisibility === "groups" ? "groups" : "all"}
                  groupIds={modelGroupIds}
                  onChange={(next) => {
                    const nextVisibility =
                      next.visibility === "groups" ? "groups" : "all";
                    setModelVisibility(nextVisibility);
                    setModelGroupIds(
                      nextVisibility === "groups" ? next.groupIds : [],
                    );
                  }}
                />
              </div>
            </ResourceVisibilityGate>

            <div
              style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}
            >
              {hasApiKey && (
                <Button
                  size="small"
                  icon={<Zap size={14} />}
                  loading={testingForm}
                  onClick={() => void handleTestFormModel()}
                >
                  {t("models.testConnection")}
                </Button>
              )}
              <Button size="small" onClick={resetForm}>
                {t("common.cancel")}
              </Button>
              <Button
                type="primary"
                size="small"
                onClick={() =>
                  void (isEditing ? handleEditModel() : handleAddModel())
                }
              >
                {isEditing ? t("models.saveEdit") : t("models.addModel")}
              </Button>
            </div>
          </Form>
        </div>
      ) : catalogManaged ? null : (
        <Button
          type="dashed"
          block
          icon={<Plus size={14} />}
          onClick={startAdding}
          style={{ marginTop: 12 }}
        >
          {t("models.addModel")}
        </Button>
      )}
    </div>
  );
}
