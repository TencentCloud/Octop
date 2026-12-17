import type { Dispatch, RefObject, SetStateAction } from "react";
import { Button, Form, Input, Select, Switch } from "@/ui";
import type { FormInstance } from "@/ui";
import { ChevronDown, ChevronUp, Plus, Zap } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { ResourceVisibilityMode } from "../../../../../api/modules/userGroups";
import {
  ResourceVisibilityFields,
  ResourceVisibilityGate,
} from "../../../../../components/ResourceVisibilityFields";
import type { ProviderModel, ProviderRow } from "../../useProviders";
import { TokenCountInput } from "@/components/TokenCountInput";
import {
  CONTEXT_WINDOW_PRESETS,
  DEFAULT_CONTEXT_WINDOW,
  INPUT_TYPE_OPTIONS,
  MAX_TOKENS_PRESETS,
} from "./modelListPresets";

export function ModelEntryForm({
  formAnchorRef,
  form,
  isFormVisible,
  isEditing,
  catalogManaged,
  provider,
  embeddingOn,
  rerankOn,
  apiModeValue,
  showAdvanced,
  setShowAdvanced,
  showReasoningProtocol,
  setShowReasoningProtocol,
  modelVisibility,
  setModelVisibility,
  modelGroupIds,
  setModelGroupIds,
  hasApiKey,
  testingForm,
  handleTestFormModel,
  resetForm,
  handleEditModel,
  handleAddModel,
  startAdding,
}: {
  formAnchorRef: RefObject<HTMLDivElement | null>;
  form: FormInstance;
  isFormVisible: boolean;
  isEditing: boolean;
  catalogManaged: boolean;
  provider: ProviderRow;
  embeddingOn: boolean;
  rerankOn: boolean;
  apiModeValue: ProviderModel["api_mode"] | undefined;
  showAdvanced: boolean;
  setShowAdvanced: Dispatch<SetStateAction<boolean>>;
  showReasoningProtocol: boolean;
  setShowReasoningProtocol: Dispatch<SetStateAction<boolean>>;
  modelVisibility: ResourceVisibilityMode;
  setModelVisibility: Dispatch<SetStateAction<ResourceVisibilityMode>>;
  modelGroupIds: string[];
  setModelGroupIds: Dispatch<SetStateAction<string[]>>;
  hasApiKey: boolean;
  testingForm: boolean;
  handleTestFormModel: () => void | Promise<void>;
  resetForm: () => void;
  handleEditModel: () => void | Promise<void>;
  handleAddModel: () => void | Promise<void>;
  startAdding: () => void;
}) {
  const { t } = useTranslation();
  return (
    <>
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
                <p className="mt-0 mb-2.5 text-xs leading-normal text-muted-foreground">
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
    </>
  );
}
