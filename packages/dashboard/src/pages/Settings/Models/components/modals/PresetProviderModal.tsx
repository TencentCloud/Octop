/**
 * PresetProviderModal — create a cloud provider from a built-in preset (right-side drawer).
 * Local runtimes (Ollama / ONNX) use LocalServiceCard + ProviderConfigModal instead.
 */
import { useEffect, useMemo, useState } from "react";
import { Button, Divider, Form, Input } from "@/ui";
import {
  Sheet,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@octop/ui";
import { message } from "@/utils/message";

import { Download, Zap } from "lucide-react";
import { useTranslation } from "react-i18next";
import { request } from "../../../../../api/request";
import { enrichWizardModel, inferInputModalities } from "../../wizardModelMeta";
import type {
  ProviderModel,
  ProviderPreset,
  ProviderRow,
} from "../../useProviders";
import { isEmbeddingModel, isRerankModel } from "../../useProviders";
import { CodexOAuthConnect } from "../CodexOAuthConnect";
import { fetchProviderModels, testProviderDraft } from "../../providerApi";
import {
  MAGPIE_LOCAL_API_KEY,
  MAGPIE_PRESET_ID,
  isMagpieDefaultBaseUrl,
  magpieIntegrationExtra,
  magpieModelFromCatalog,
} from "../../magpie";
import { MagpieServerNotice } from "../MagpieServerNotice";
import { SetupDrawerSteps } from "../SetupDrawerSteps";
import { ModelListEditor } from "./ModelListEditor";
import { StreamUsageAdvanced } from "../StreamUsageAdvanced";
import { TestStreamHint } from "../TestStreamHint";
import {
  MODAL_FOOTER_CLASS,
  MODAL_FOOTER_LEFT_CLASS,
  MODAL_FOOTER_RIGHT_CLASS,
} from "../../modelStyles";

interface PresetProviderModalProps {
  preset: ProviderPreset;
  open: boolean;
  onClose: () => void;
  onSaved: () => void | Promise<void>;
}

interface PresetForm {
  name: string;
  display_name?: string;
  base_url: string;
  api_key?: string;
  kind: string;
  stream_usage?: boolean;
}

export function PresetProviderModal({
  preset,
  open,
  onClose,
  onSaved,
}: PresetProviderModalProps) {
  const { t } = useTranslation();
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [fetchingModels, setFetchingModels] = useState(false);
  const [draftModels, setDraftModels] = useState<ProviderModel[]>([]);
  const [form] = Form.useForm<PresetForm>();
  const isCodexOAuth = preset.auth_method === "codex_oauth";
  const isMagpie =
    preset.id === MAGPIE_PRESET_ID || preset.integration === "magpie";
  const baseUrlValue = Form.useWatch("base_url", form) as string | undefined;
  const embeddingLane =
    preset.purpose === "embedding" || preset.provider_variant === "embedding";
  const apiKey = Form.useWatch("api_key", form) as string | undefined;
  const canTest = !!apiKey?.trim();
  const setupStep = !apiKey?.trim()
    ? 0
    : draftModels.some((m) => m.enabled !== false)
      ? 2
      : 1;

  const draftProvider = useMemo<ProviderRow>(
    () => ({
      id: 0,
      name: (form.getFieldValue("name") as string | undefined) || preset.name,
      kind: preset.protocol,
      base_url:
        (form.getFieldValue("base_url") as string | undefined) ||
        preset.base_url,
      api_key: (form.getFieldValue("api_key") as string | undefined) || null,
      models: draftModels,
      note: null,
      enabled: true,
      purpose: embeddingLane ? "embedding" : "chat",
    }),
    [
      draftModels,
      embeddingLane,
      form,
      preset.base_url,
      preset.name,
      preset.protocol,
    ],
  );

  useEffect(() => {
    if (open && !isCodexOAuth) {
      const baseModels: ProviderModel[] = preset.models.map((m) => {
        const meta = enrichWizardModel(m, t);
        const ctx =
          m.context_window ?? m.max_input_tokens ?? meta.context_window;
        const entry: ProviderModel = {
          id: m.id,
          name: m.name,
          enabled: true,
          input: meta.input,
          thinking: null,
        };
        if (meta.reasoning) entry.reasoning = true;
        if (ctx) entry.context_window = ctx;
        if (meta.max_tokens) entry.max_tokens = meta.max_tokens;
        if (isRerankModel(m)) {
          entry.task = "rerank";
        } else if (isEmbeddingModel(m, embeddingLane)) {
          entry.embedding = true;
          entry.task = "embedding";
        }
        return entry;
      });
      setDraftModels(baseModels);
      form.resetFields();
      form.setFieldsValue({
        name: preset.name,
        base_url: preset.base_url,
        kind: preset.protocol,
        stream_usage: preset.protocol === "openai",
        ...(isMagpie
          ? { api_key: preset.default_api_key || MAGPIE_LOCAL_API_KEY }
          : {}),
      });
    }
  }, [open, preset, form, t, embeddingLane, isMagpie, isCodexOAuth]);

  useEffect(() => {
    if (!open || !isMagpie) return;
    const current = (form.getFieldValue("api_key") as string | undefined) || "";
    if (isMagpieDefaultBaseUrl(baseUrlValue)) {
      if (!current.trim()) {
        form.setFieldValue("api_key", MAGPIE_LOCAL_API_KEY);
      }
      return;
    }
    if (current.trim() === MAGPIE_LOCAL_API_KEY) {
      form.setFieldValue("api_key", "");
    }
  }, [open, isMagpie, baseUrlValue, form]);

  const handleFetchModels = async () => {
    if (isCodexOAuth) return;
    try {
      const values = await form.validateFields(["base_url", "api_key"]);
      const key = values.api_key?.trim();
      if (!key) {
        message.warning(t("models.pleaseEnterApiKey"));
        return;
      }
      setFetchingModels(true);
      const result = await fetchProviderModels({
        kind: "openai",
        api_key: key,
        base_url: values.base_url?.trim() || preset.base_url,
        name: preset.id,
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
      const fetched = (result.models ?? []).filter(
        (m) => !embeddingLane || isEmbeddingModel(m),
      );
      if (fetched.length === 0) {
        message.info(
          embeddingLane
            ? t("models.embeddingFetchModelsNone")
            : t("models.fetchModelsNoNew"),
        );
        return;
      }
      const existingIds = new Set(draftModels.map((m) => m.id));
      const missing: ProviderModel[] = fetched
        .filter((m) => !existingIds.has(m.id))
        .map((m) => {
          if (isMagpie) return magpieModelFromCatalog(m);
          return {
            id: m.id,
            name: m.name || m.id,
            enabled: false,
            input: embeddingLane
              ? ["text"]
              : inferInputModalities(m.id, m.input),
            thinking: null,
            ...(embeddingLane
              ? { embedding: true as const, task: "embedding" as const }
              : {}),
          };
        });
      if (missing.length === 0) {
        message.info(t("models.fetchModelsNoNew"));
        return;
      }
      setDraftModels((prev) => [...prev, ...missing]);
      message.success(t("models.fetchModelsMerged", { count: missing.length }));
    } catch (err) {
      if (err && typeof err === "object" && "errorFields" in err) return;
      message.error(
        err instanceof Error
          ? err.message
          : t("models.fetchModelsFailed", { error: "unknown" }),
      );
    } finally {
      setFetchingModels(false);
    }
  };

  const testDraftModel = async (
    modelId: string,
    apiMode?: ProviderModel["api_mode"],
    apiFallback?: ProviderModel["api_fallback"],
  ) => {
    const values = await form.validateFields(["name", "base_url", "api_key"]);
    const key = values.api_key?.trim();
    if (!key) {
      return { ok: false, error: t("models.pleaseEnterApiKey") };
    }
    const model = draftModels.find((m) => m.id === modelId);
    return testProviderDraft({
      name: values.name.trim(),
      kind: preset.protocol,
      api_key: key,
      base_url: values.base_url?.trim() || preset.base_url,
      model_id: modelId,
      api_mode: apiMode,
      api_fallback: apiFallback,
      embedding: embeddingLane || isEmbeddingModel(model),
      rerank: isRerankModel(model ?? { id: modelId }),
    });
  };

  const handleTest = async () => {
    if (isCodexOAuth) return;
    try {
      const values = await form.validateFields();
      const modelId =
        draftModels.find((m) => m.enabled !== false)?.id || draftModels[0]?.id;
      if (!modelId) {
        message.warning(t("models.testDraftNeedModel"));
        return;
      }
      const key = values.api_key?.trim();
      if (!key) {
        message.warning(t("models.pleaseEnterApiKey"));
        return;
      }
      setTesting(true);
      const result = await testDraftModel(
        modelId,
        draftModels.find((m) => m.id === modelId)?.api_mode,
        draftModels.find((m) => m.id === modelId)?.api_fallback,
      );
      if (result.ok) {
        if (result.fallback_used) {
          message.warning(t("models.apiFallbackTestUsed"));
        } else {
          message.success(
            t("models.testSuccess", {
              name:
                (values.display_name as string | undefined)?.trim() ||
                values.name,
              time: result.latency_ms ?? 0,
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
      if (err && typeof err === "object" && "errorFields" in err) return;
      message.error(
        err instanceof Error ? err.message : t("models.testFailedSimple"),
      );
    } finally {
      setTesting(false);
    }
  };

  const handleSubmit = async () => {
    if (isCodexOAuth) return;
    try {
      const values = await form.validateFields();
      if (isMagpie && draftModels.length === 0) {
        message.warning(t("models.magpieNoModels"));
        return;
      }
      setSaving(true);

      await request<ProviderRow>("/admin/providers", {
        method: "POST",
        body: JSON.stringify({
          name: values.name.trim(),
          display_name:
            (values.display_name as string | undefined)?.trim() || null,
          kind: preset.protocol,
          base_url: values.base_url?.trim() || null,
          api_key: values.api_key?.trim() || null,
          models: draftModels,
          purpose: embeddingLane ? "embedding" : "chat",
          ...(isMagpie ? { extra_json: magpieIntegrationExtra() } : {}),
          ...(preset.protocol === "openai" && !embeddingLane
            ? { stream_usage: values.stream_usage !== false }
            : {}),
        }),
      });
      const shownName =
        (values.display_name as string | undefined)?.trim() ||
        values.name.trim();
      message.success(
        embeddingLane
          ? t("models.embeddingProviderCreated", {
              name: shownName,
            })
          : t("models.providerCreatedSimple", { name: shownName }),
      );
      await onSaved();
      onClose();
    } catch (err) {
      if (err && typeof err === "object" && "errorFields" in err) return;
      const msg =
        err instanceof Error ? err.message : t("models.createFailedSimple");
      if (
        typeof msg === "string" &&
        (msg.includes("UNIQUE") || msg.includes("PROVIDER_NAME_TAKEN"))
      ) {
        message.error(t("models.presetNameExists"));
      } else {
        message.error(msg);
      }
    } finally {
      setSaving(false);
    }
  };

  const apiKeyPlaceholder = preset.api_key_prefix
    ? `${preset.api_key_prefix}...`
    : "sk-...";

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
            {t("models.setupPreset", { name: preset.name })}
          </SheetTitle>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 text-sm">
          {isCodexOAuth ? (
            <CodexOAuthConnect
              onSuccess={async () => {
                await onSaved();
                onClose();
              }}
            />
          ) : (
            <>
              <SetupDrawerSteps current={setupStep} />
              {isMagpie ? <MagpieServerNotice /> : null}
              <Form form={form} layout="vertical">
                <Form.Item
                  name="name"
                  label={t("models.nameLabel")}
                  rules={[{ required: true }]}
                >
                  <Input placeholder={preset.name} />
                </Form.Item>

                <Form.Item
                  name="display_name"
                  label={t("models.displayNameLabel")}
                  extra={t("models.displayNameHint", { name: preset.name })}
                >
                  <Input placeholder={preset.name} maxLength={100} allowClear />
                </Form.Item>

                <Form.Item name="kind" label={t("models.kindLabel")}>
                  <Input
                    disabled
                    style={{ color: "var(--muted-foreground)" }}
                  />
                </Form.Item>

                <Form.Item
                  name="base_url"
                  label="Base URL"
                  extra={
                    isMagpie
                      ? t("models.magpieAddressHint")
                      : t("models.baseUrlExtra")
                  }
                >
                  <Input placeholder={preset.base_url || "https://..."} />
                </Form.Item>

                <Form.Item
                  name="api_key"
                  label="API Key"
                  extra={
                    isMagpie && !isMagpieDefaultBaseUrl(baseUrlValue)
                      ? t("models.magpieRemoteKey")
                      : undefined
                  }
                  rules={[
                    {
                      required: true,
                      message: t("models.pleaseEnterApiKey"),
                    },
                  ]}
                >
                  <Input.Password
                    placeholder={apiKeyPlaceholder}
                    visibilityToggle
                  />
                </Form.Item>

                {preset.protocol === "openai" ? <StreamUsageAdvanced /> : null}
              </Form>

              <div style={{ marginBottom: 16 }}>
                <Button
                  icon={<Zap size={14} />}
                  loading={testing}
                  onClick={() => void handleTest()}
                >
                  {t("models.testConnection")}
                </Button>
                <Button
                  icon={<Download size={14} />}
                  loading={fetchingModels}
                  onClick={() => void handleFetchModels()}
                  style={{ marginLeft: 8 }}
                >
                  {t("models.fetchModels")}
                </Button>
                {preset.protocol === "openai" && !embeddingLane ? (
                  <TestStreamHint />
                ) : null}
              </div>

              <Divider orientation="left" style={{ fontSize: 13 }}>
                {t("models.manageModels")}
              </Divider>
              <ModelListEditor
                provider={draftProvider}
                models={draftModels}
                onModelsChange={setDraftModels}
                apiPrefix="/admin/providers"
                canTest={canTest}
                forcePurpose={embeddingLane ? "embedding" : undefined}
                onTestModel={(modelId, _modelName, apiMode, apiFallback) =>
                  testDraftModel(modelId, apiMode, apiFallback)
                }
              />
            </>
          )}
        </div>
        <SheetFooter className="shrink-0 flex-row items-center justify-end gap-2 border-t border-border">
          {isCodexOAuth ? (
            <Button onClick={onClose}>{t("common.cancel")}</Button>
          ) : (
            <div className={MODAL_FOOTER_CLASS}>
              <div className={MODAL_FOOTER_LEFT_CLASS} />
              <div className={MODAL_FOOTER_RIGHT_CLASS}>
                <Button onClick={onClose}>{t("common.cancel")}</Button>
                <Button
                  type="primary"
                  loading={saving}
                  onClick={() => void handleSubmit()}
                >
                  {t("common.create")}
                </Button>
              </div>
            </div>
          )}
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
