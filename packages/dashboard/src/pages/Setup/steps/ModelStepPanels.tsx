import type { Dispatch, RefObject, SetStateAction } from "react";
import type { TFunction } from "i18next";
import {
  Button,
  Divider,
  Form,
  Input,
  InputNumber,
  Select,
  Space,
  Switch,
  Typography,
} from "@/ui";
import type { FormInstance } from "@/ui";
import { Plus, Trash2, Zap } from "lucide-react";
import { cn } from "@octop/ui";
import { ModelMetaTags } from "../../Settings/Models/modelMeta";
import { enrichWizardModel } from "../../Settings/Models/wizardModelMeta";
import { type PresetGroup } from "../../Settings/Models/presetUtils";
import type {
  CustomFormValues,
  CustomModelEntry,
  PresetDisplayItem,
  PresetFormValues,
  ProviderPreset,
  SetupMode,
} from "./modelStepTypes";

const { Text } = Typography;

export const DELETE_FAB_CLASS =
  "absolute! right-1.5 bottom-1.5 top-auto left-auto z-2 size-6! p-0! inline-flex items-center justify-center opacity-75 hover:opacity-100";

const CUSTOM_KINDS = [
  { value: "openai", labelKey: "kindOpenaiCompat" as const },
  { value: "anthropic", labelKey: "anthropic" as const },
  { value: "bedrock", labelKey: "bedrock" as const },
];

const INPUT_TYPE_OPTIONS = [
  { value: "text", label: "inputTypeText" as const },
  { value: "image", label: "inputTypeImage" as const },
  { value: "audio", label: "inputTypeAudio" as const },
];

export interface ModelStepView {
  t: TFunction;
  addingCustomModel: boolean;
  addingPresetModel: boolean;
  apiKeySectionRef: RefObject<HTMLDivElement | null>;
  applyPreset: (preset: ProviderPreset) => void;
  customForm: FormInstance<CustomFormValues>;
  customModels: CustomModelEntry[];
  extraPresetModels: CustomModelEntry[];
  handleContinue: () => void | Promise<void>;
  handleDeselectAll: () => void;
  handleSelectAll: () => void;
  handleSelectedModelsChange: (ids: string[]) => void;
  handleTest: () => void | Promise<void>;
  isOllama: boolean;
  mode: SetupMode;
  modelForm: FormInstance;
  morePresetCount: number;
  preset: ProviderPreset | undefined;
  presetForm: FormInstance<PresetFormValues>;
  presets: ProviderPreset[];
  resetTest: () => void;
  selectedModelIds: string[];
  selectedPresetId: string;
  setAddingCustomModel: Dispatch<SetStateAction<boolean>>;
  setAddingPresetModel: Dispatch<SetStateAction<boolean>>;
  setCustomModels: Dispatch<SetStateAction<CustomModelEntry[]>>;
  setExtraPresetModels: Dispatch<SetStateAction<CustomModelEntry[]>>;
  setSelectedModelIds: Dispatch<SetStateAction<string[]>>;
  setShowAllPresets: Dispatch<SetStateAction<boolean>>;
  setVariantGroup: Dispatch<SetStateAction<PresetGroup | null>>;
  showAllPresets: boolean;
  testPassed: boolean;
  testing: boolean;
  variantGroup: PresetGroup | null;
  visibleDisplayItems: PresetDisplayItem[];
  onBack: () => void;
  onSkip: () => void;
}

export function renderFooter(view: ModelStepView) {
  const { t, handleContinue, handleTest, onBack, onSkip, testPassed, testing } =
    view;
  return (
    <div className="flex shrink-0 items-center justify-between gap-3 border-t border-border bg-card px-7 pt-4 pb-6">
      <Space>
        <Button onClick={onBack}>{t("wizard.back")}</Button>
        <Button onClick={onSkip}>{t("wizard.model.skip")}</Button>
      </Space>
      <Space>
        <Button
          htmlType="button"
          icon={<Zap size={14} />}
          loading={testing}
          onClick={() => void handleTest()}
        >
          {t("wizard.model.testButton")}
        </Button>
        <Button
          type="primary"
          disabled={!testPassed}
          onClick={() => void handleContinue()}
        >
          {t("wizard.model.continue")}
        </Button>
      </Space>
    </div>
  );
}

export async function handleAddPresetModel(view: ModelStepView) {
  const {
    extraPresetModels,
    modelForm,
    preset,
    presetForm,
    resetTest,
    selectedModelIds,
    setAddingPresetModel,
    setExtraPresetModels,
    setSelectedModelIds,
  } = view;

  const values = await modelForm.validateFields();
  const id = (values.id as string).trim();
  if (
    extraPresetModels.some((m) => m.id === id) ||
    preset?.models.some((m) => m.id === id)
  ) {
    return;
  }
  const name = (values.model_display_name as string | undefined)?.trim() || id;
  const input: string[] = (values.input as string[] | undefined) || ["text"];
  const entry: CustomModelEntry = { id, name, input };
  if (values.context_window != null) {
    entry.context_window = values.context_window as number;
  }
  if (values.max_tokens != null) {
    entry.max_tokens = values.max_tokens as number;
  }
  if (values.reasoning) {
    entry.reasoning = true;
  }
  setExtraPresetModels((prev) => [...prev, entry]);
  resetTest();
  const nextSelected = [...selectedModelIds, id];
  setSelectedModelIds(nextSelected);
  presetForm.setFieldsValue({
    selectedModels: nextSelected,
  });
  modelForm.resetFields();
  setAddingPresetModel(false);
}

export async function handleAddCustomModel(view: ModelStepView) {
  const {
    customForm,
    customModels,
    modelForm,
    resetTest,
    setAddingCustomModel,
    setCustomModels,
  } = view;

  const values = await modelForm.validateFields();
  const id = (values.id as string).trim();
  if (customModels.some((m) => m.id === id)) return;
  const name = (values.model_display_name as string | undefined)?.trim() || id;
  const input: string[] = (values.input as string[] | undefined) || ["text"];
  const entry: CustomModelEntry = { id, name, input };
  if (values.context_window != null) {
    entry.context_window = values.context_window as number;
  }
  if (values.max_tokens != null) {
    entry.max_tokens = values.max_tokens as number;
  }
  if (values.reasoning) {
    entry.reasoning = true;
  }
  setCustomModels((prev) => [...prev, entry]);
  const providerName = String(customForm.getFieldValue("name") ?? "").trim();
  if (!providerName) {
    customForm.setFieldsValue({ name: id });
  }
  resetTest();
  modelForm.resetFields();
  setAddingCustomModel(false);
}

export function renderAddModelForm(
  view: ModelStepView,
  onAdd: () => void,
  onCancel: () => void,
) {
  const { t, modelForm } = view;
  return (
    <div className="mt-3 rounded-md border border-dashed border-input bg-muted p-4 max-md:p-3">
      <Form form={modelForm} layout="vertical" style={{ marginBottom: 0 }}>
        <Form.Item
          name="id"
          label={t("models.modelIdLabel")}
          rules={[{ required: true, message: t("models.modelIdLabel") }]}
          style={{ marginBottom: 12 }}
        >
          <Input placeholder={t("models.modelIdPlaceholder")} />
        </Form.Item>
        <Form.Item
          name="model_display_name"
          label={t("models.modelNameLabel")}
          style={{ marginBottom: 12 }}
        >
          <Input placeholder={t("models.modelNamePlaceholder")} />
        </Form.Item>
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
            style={{ flex: 1, marginBottom: 12 }}
          >
            <InputNumber
              min={0}
              style={{ width: "100%" }}
              placeholder="128000"
            />
          </Form.Item>
          <Form.Item
            name="max_tokens"
            label={t("models.maxTokens")}
            style={{ flex: 1, marginBottom: 12 }}
          >
            <InputNumber
              min={0}
              style={{ width: "100%" }}
              placeholder="16000"
            />
          </Form.Item>
        </div>
        <Form.Item
          name="reasoning"
          label={t("models.reasoning")}
          valuePropName="checked"
          style={{ marginBottom: 12 }}
        >
          <Switch size="small" />
        </Form.Item>
        <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
          <Button size="small" onClick={onCancel}>
            {t("common.cancel")}
          </Button>
          <Button type="primary" size="small" onClick={() => void onAdd()}>
            {t("models.addModel")}
          </Button>
        </div>
      </Form>
    </div>
  );
}

export function renderModelTileBody(
  view: ModelStepView,
  m: {
    id: string;
    name: string;
    input?: string[];
    context_window?: number | null;
    max_input_tokens?: number | null;
    max_tokens?: number | null;
    reasoning?: boolean | null;
    description?: string | null;
  },
  withBottomSpace = false,
) {
  const { t } = view;

  const meta = enrichWizardModel(m, t);
  return (
    <div
      className={cn(
        "flex w-full min-w-0 flex-col gap-1",
        withBottomSpace && "pb-5.5",
      )}
    >
      <span className="text-[13px] leading-[1.35] font-semibold wrap-break-word text-foreground">
        {m.name}
      </span>
      {m.name !== m.id && (
        <span className="font-mono text-[11px] leading-[1.3] break-all text-muted-foreground">
          {m.id}
        </span>
      )}
      <span className="line-clamp-2 text-[11px] leading-[1.4] text-muted-foreground">
        {meta.description}
      </span>
      <ModelMetaTags
        includeText
        input={meta.input}
        reasoning={meta.reasoning}
        context_window={meta.context_window}
        max_tokens={meta.max_tokens}
      />
    </div>
  );
}

export function renderCustomPanel(view: ModelStepView) {
  const {
    t,
    addingCustomModel,
    customForm,
    customModels,
    modelForm,
    resetTest,
    setAddingCustomModel,
    setCustomModels,
  } = view;
  return (
    <>
      <Form<CustomFormValues>
        form={customForm}
        layout="vertical"
        requiredMark={false}
        onValuesChange={resetTest}
        initialValues={{ kind: "openai" }}
      >
        <Form.Item
          name="name"
          label={t("wizard.model.providerName")}
          rules={[
            {
              required: true,
              message: t("wizard.model.providerNameRequired"),
            },
          ]}
        >
          <Input placeholder={t("models.namePlaceholder")} />
        </Form.Item>

        <Form.Item
          name="kind"
          label={t("models.kindLabel")}
          rules={[{ required: true, message: t("models.pleaseSelectKind") }]}
        >
          <Select
            options={CUSTOM_KINDS.map((k) => ({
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
          extra={t("models.baseUrlExtra")}
        >
          <Input placeholder="https://api.openai.com/v1" />
        </Form.Item>

        <Form.Item
          name="api_key"
          label="API Key"
          rules={[{ required: true, message: t("models.pleaseEnterApiKey") }]}
          getValueFromEvent={(e) =>
            typeof e === "string" ? e : String(e?.target?.value ?? "")
          }
        >
          <Input.Password placeholder="sk-..." autoComplete="new-password" />
        </Form.Item>

        <Divider style={{ margin: "8px 0 12px" }}>
          {t("models.initialModelsLabel")}
        </Divider>
        <Text
          type="secondary"
          style={{ fontSize: 12, display: "block", marginBottom: 8 }}
        >
          {t("models.initialModelsHint")}
        </Text>

        <div className="grid max-h-70 w-full grid-cols-[repeat(auto-fill,minmax(152px,1fr))] gap-2.5 overflow-y-auto p-0.5">
          {customModels.length === 0 ? (
            <div className="col-span-full px-4 py-7 text-center text-[13px] text-muted-foreground">
              {t("models.noModels")}
            </div>
          ) : (
            customModels.map((m) => (
              <div key={m.id} className="relative min-h-28">
                <div className="relative h-full min-h-28 rounded-md border border-input bg-card px-3 pt-3 pb-2.5">
                  {renderModelTileBody(view, m, true)}
                </div>
                <Button
                  type="text"
                  size="small"
                  danger
                  className={DELETE_FAB_CLASS}
                  icon={<Trash2 size={14} />}
                  onClick={() => {
                    resetTest();
                    setCustomModels((prev) =>
                      prev.filter((x) => x.id !== m.id),
                    );
                  }}
                />
              </div>
            ))
          )}
        </div>

        <Button
          type="dashed"
          block
          icon={<Plus size={14} />}
          onClick={() => setAddingCustomModel(true)}
          style={{
            marginTop: 12,
            display: addingCustomModel ? "none" : undefined,
          }}
        >
          {t("models.addModel")}
        </Button>
      </Form>
      {addingCustomModel &&
        renderAddModelForm(
          view,
          () => void handleAddCustomModel(view),
          () => {
            setAddingCustomModel(false);
            modelForm.resetFields();
          },
        )}
    </>
  );
}
