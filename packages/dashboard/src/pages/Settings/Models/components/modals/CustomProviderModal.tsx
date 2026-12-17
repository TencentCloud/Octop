/**
 * CustomProviderModal — create a new custom provider (right-side drawer).
 */
import { useEffect, useMemo, useState } from "react";
import { Button, Divider, Form, Input, Select } from "@/ui";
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
import type { ProviderModel, ProviderRow } from "../../useProviders";
import { isEmbeddingModel, isRerankModel } from "../../useProviders";
import { fetchProviderModels, testProviderDraft } from "../../providerApi";
import { inferInputModalities } from "../../wizardModelMeta";
import { SetupDrawerSteps } from "../SetupDrawerSteps";
import { ModelListEditor } from "./ModelListEditor";
import { StreamUsageAdvanced } from "../StreamUsageAdvanced";
import { TestStreamHint } from "../TestStreamHint";
import { isMagpieProvider, magpieIntegrationExtra } from "../../magpie";
import {
  MODAL_FOOTER_CLASS,
  MODAL_FOOTER_LEFT_CLASS,
  MODAL_FOOTER_RIGHT_CLASS,
} from "../../modelStyles";

interface CustomProviderModalProps {
  open: boolean;
  onClose: () => void;
  onSaved: () => void | Promise<void>;
  /** API path prefix for POST. Defaults to "/providers". */
  apiPrefix?: string;
  /** When ``embedding``, create an embedding-only provider (Models → 向量). */
  purpose?: "chat" | "embedding";
}

const CHAT_KINDS = [
  { value: "openai", labelKey: "kindOpenaiCompat" as const },
  { value: "anthropic", labelKey: "anthropic" as const },
  { value: "bedrock", labelKey: "bedrock" as const },
];

const EMBEDDING_KINDS = [
  { value: "openai", labelKey: "kindOpenaiCompat" as const },
];

export function CustomProviderModal({
  open,
  onClose,
  onSaved,
  apiPrefix = "/providers",
  purpose = "chat",
}: CustomProviderModalProps) {
  const { t } = useTranslation();
  const embeddingLane = purpose === "embedding";
  const kinds = embeddingLane ? EMBEDDING_KINDS : CHAT_KINDS;
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [fetchingModels, setFetchingModels] = useState(false);
  const [form] = Form.useForm<{
    name: string;
    display_name?: string;
    kind: string;
    base_url?: string;
    api_key?: string;
    note?: string;
    stream_usage?: boolean;
  }>();
  const name = Form.useWatch("name", form) as string | undefined;
  const kind = Form.useWatch("kind", form) as string | undefined;
  const baseUrl = Form.useWatch("base_url", form) as string | undefined;
  const apiKey = Form.useWatch("api_key", form) as string | undefined;
  const magpieShaped = isMagpieProvider({ name, base_url: baseUrl });
  const [models, setModels] = useState<ProviderModel[]>([]);
  const canTest = !!apiKey?.trim();
  const setupStep = !apiKey?.trim()
    ? 0
    : models.some((m) => m.enabled !== false)
      ? 2
      : 1;

  const draftProvider = useMemo<ProviderRow>(
    () => ({
      id: 0,
      name: name || "draft",
      kind: kind || "openai",
      base_url: baseUrl || null,
      api_key: apiKey || null,
      models,
      note: null,
      enabled: true,
      purpose: embeddingLane ? "embedding" : "chat",
    }),
    [apiKey, baseUrl, embeddingLane, kind, models, name],
  );

  useEffect(() => {
    if (open) {
      form.resetFields();
      form.setFieldsValue({ kind: "openai", stream_usage: false });
      setModels([]);
    }
  }, [open, form]);

  const testDraftModel = async (
    modelId: string,
    apiMode?: ProviderModel["api_mode"],
    apiFallback?: ProviderModel["api_fallback"],
  ) => {
    const values = await form.validateFields([
      "name",
      "kind",
      "api_key",
      "base_url",
    ]);
    const key = (values.api_key as string | undefined)?.trim();
    if (!key) {
      return { ok: false, error: t("models.pleaseEnterApiKey") };
    }
    const model = models.find((m) => m.id === modelId);
    return testProviderDraft({
      name: (values.name || "draft").trim(),
      kind: values.kind,
      api_key: key,
      base_url: values.base_url?.trim() || null,
      model_id: modelId,
      api_mode: apiMode,
      api_fallback: apiFallback,
      embedding: embeddingLane || isEmbeddingModel(model),
      rerank: isRerankModel(model ?? { id: modelId }),
    });
  };

  const handleFetchModels = async () => {
    try {
      const values = await form.validateFields(["kind", "api_key", "base_url"]);
      if ((values.kind as string) !== "openai") {
        message.warning(t("models.fetchModelsUnsupportedKind"));
        return;
      }
      const apiKey = (values.api_key as string | undefined)?.trim();
      if (!apiKey) {
        message.warning(t("models.pleaseEnterApiKey"));
        return;
      }
      setFetchingModels(true);
      const result = await fetchProviderModels({
        kind: "openai",
        api_key: apiKey,
        base_url: (values.base_url as string | undefined)?.trim() || null,
      });
      if (!result.ok) {
        message.error(
          t("models.fetchModelsFailed", {
            error: result.error ?? "unknown",
          }),
        );
        return;
      }
      const remote: ProviderModel[] = (result.models ?? [])
        .filter((m) => !embeddingLane || isEmbeddingModel(m))
        .map((m) => ({
          id: m.id,
          name: m.name || m.id,
          enabled: false,
          input:
            embeddingLane || isEmbeddingModel(m)
              ? ["text"]
              : inferInputModalities(m.id, m.input),
          thinking: null,
          ...(embeddingLane
            ? { embedding: true as const, task: "embedding" as const }
            : {}),
        }));
      let addedCount = 0;
      setModels((prev) => {
        const existing = new Set(prev.map((m) => m.id));
        const added = remote.filter((m) => !existing.has(m.id));
        addedCount = added.length;
        return [...prev, ...added];
      });
      if (addedCount === 0) {
        message.info(
          embeddingLane
            ? t("models.embeddingFetchModelsNone")
            : t("models.fetchModelsNoNew"),
        );
      } else {
        message.success(t("models.fetchModelsMerged", { count: addedCount }));
      }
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

  const handleSubmit = async () => {
    try {
      const values = await form.validateFields();
      setSaving(true);

      const modelEntries = models.map((m) => {
        const entry: Record<string, unknown> = {
          id: m.id,
          name: m.name,
          enabled: m.enabled,
          input: m.input?.length ? m.input : ["text"],
          thinking: null,
        };
        if (m.max_tokens != null) entry.max_tokens = m.max_tokens;
        if (m.context_window != null) entry.context_window = m.context_window;
        if (m.reasoning) entry.reasoning = true;
        if (isRerankModel(m)) {
          entry.task = "rerank";
        } else if (isEmbeddingModel(m, embeddingLane)) {
          entry.embedding = true;
          entry.task = "embedding";
        }
        return entry;
      });

      await request<ProviderRow>(apiPrefix, {
        method: "POST",
        body: JSON.stringify({
          name: (values.name as string).trim(),
          display_name:
            (values.display_name as string | undefined)?.trim() || null,
          kind: values.kind as string,
          base_url: (values.base_url as string | undefined)?.trim() || null,
          api_key: (values.api_key as string | undefined)?.trim() || null,
          models: modelEntries.length > 0 ? modelEntries : [],
          note: (values.note as string | undefined)?.trim() || null,
          purpose: embeddingLane ? "embedding" : "chat",
          ...(magpieShaped ? { extra_json: magpieIntegrationExtra() } : {}),
          ...((values.kind as string) === "openai" && !embeddingLane
            ? { stream_usage: values.stream_usage === true }
            : {}),
        }),
      });
      const shownName =
        (values.display_name as string | undefined)?.trim() ||
        (values.name as string).trim();
      message.success(
        embeddingLane
          ? t("models.embeddingProviderCreated", {
              name: shownName,
            })
          : t("models.providerCreatedSimple", {
              name: shownName,
            }),
      );
      await onSaved();
      onClose();
    } catch (error) {
      if (error && typeof error === "object" && "errorFields" in error) return;
      const errMsg =
        error instanceof Error ? error.message : t("models.createFailedSimple");
      message.error(errMsg);
    } finally {
      setSaving(false);
    }
  };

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
            {embeddingLane
              ? t("models.addEmbeddingProvider")
              : t("models.addCustomProvider")}
          </SheetTitle>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 text-sm">
          {embeddingLane ? <SetupDrawerSteps current={setupStep} /> : null}
          <Form
            form={form}
            layout="vertical"
            style={embeddingLane ? undefined : { marginTop: 16 }}
          >
            <Form.Item
              name="name"
              label={t("models.nameLabel")}
              rules={[{ required: true, message: t("models.pleaseEnterName") }]}
            >
              <Input
                placeholder={
                  embeddingLane
                    ? t("models.embeddingNamePlaceholder")
                    : t("models.namePlaceholder")
                }
              />
            </Form.Item>

            <Form.Item
              name="display_name"
              label={t("models.displayNameLabel")}
              extra={t("models.displayNameHint", {
                name: name?.trim() || t("models.namePlaceholder"),
              })}
            >
              <Input
                placeholder={name?.trim() || t("models.namePlaceholder")}
                maxLength={100}
                allowClear
              />
            </Form.Item>

            <Form.Item
              name="kind"
              label={t("models.kindLabel")}
              rules={[
                { required: true, message: t("models.pleaseSelectKind") },
              ]}
            >
              <Select
                options={kinds.map((k) => ({
                  value: k.value,
                  label:
                    k.value === "openai"
                      ? t("models.kindOpenaiCompat")
                      : k.value === "anthropic"
                        ? "Anthropic"
                        : "AWS Bedrock",
                }))}
              />
            </Form.Item>

            <Form.Item
              name="base_url"
              label="Base URL"
              extra={
                <>
                  <div>
                    {embeddingLane
                      ? t("models.embeddingBaseUrlExtra")
                      : t("models.baseUrlExtra")}
                  </div>
                  {magpieShaped ? (
                    <div>{t("models.magpieAddressHint")}</div>
                  ) : null}
                </>
              }
            >
              <Input placeholder="https://api.openai.com/v1" />
            </Form.Item>

            <Form.Item name="api_key" label="API Key">
              <Input.Password placeholder="sk-..." visibilityToggle />
            </Form.Item>

            {kind === "openai" && (
              <Form.Item style={{ marginBottom: 12 }}>
                <Button
                  icon={<Download size={14} />}
                  loading={fetchingModels}
                  onClick={() => void handleFetchModels()}
                >
                  {fetchingModels
                    ? t("models.fetchingModels")
                    : t("models.fetchModels")}
                </Button>
              </Form.Item>
            )}

            <Form.Item name="note" label={t("models.noteLabel")}>
              <Input.TextArea
                rows={2}
                placeholder={t("models.notePlaceholder")}
              />
            </Form.Item>

            {kind === "openai" && !embeddingLane ? (
              <StreamUsageAdvanced />
            ) : null}
          </Form>

          <div style={{ marginBottom: 16 }}>
            <Button
              size="small"
              icon={<Zap size={12} />}
              loading={testing}
              onClick={async () => {
                try {
                  setTesting(true);
                  const modelId =
                    models.find((m) => m.enabled !== false)?.id ||
                    models[0]?.id;
                  if (!modelId) {
                    message.warning(t("models.testDraftNeedModel"));
                    return;
                  }
                  const result = await testDraftModel(
                    modelId,
                    models.find((m) => m.id === modelId)?.api_mode,
                    models.find((m) => m.id === modelId)?.api_fallback,
                  );
                  if (result.ok) {
                    if (result.fallback_used) {
                      message.warning(t("models.apiFallbackTestUsed"));
                    } else {
                      const latency =
                        result.latency_ms != null
                          ? t("models.testConnectionLatency", {
                              time: result.latency_ms,
                            })
                          : "";
                      message.success(
                        t("models.testConnectionSuccess", {
                          name: name || "draft",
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
                } finally {
                  setTesting(false);
                }
              }}
            >
              {t("models.testConnection")}
            </Button>
            {kind === "openai" && (
              <Button
                size="small"
                icon={<Download size={12} />}
                loading={fetchingModels}
                onClick={() => void handleFetchModels()}
                style={{ marginLeft: 8 }}
              >
                {t("models.fetchModels")}
              </Button>
            )}
            {kind === "openai" && !embeddingLane ? <TestStreamHint /> : null}
          </div>

          <Divider orientation="left" style={{ fontSize: 13 }}>
            {t("models.manageModels")}
          </Divider>
          <ModelListEditor
            provider={draftProvider}
            models={models}
            onModelsChange={setModels}
            apiPrefix={apiPrefix}
            canTest={canTest}
            forcePurpose={embeddingLane ? "embedding" : undefined}
            onTestModel={(modelId, _modelName, apiMode, apiFallback) =>
              testDraftModel(modelId, apiMode, apiFallback)
            }
          />
        </div>
        <SheetFooter className="shrink-0 flex-row items-center justify-end gap-2 border-t border-border">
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
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
