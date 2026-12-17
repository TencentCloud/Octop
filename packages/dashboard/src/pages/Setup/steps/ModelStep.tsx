import { useEffect, useMemo, useRef, useState } from "react";
import { Form, Typography, Spin, Segmented } from "@/ui";
import { message } from "@/utils/message";

import { useTranslation } from "react-i18next";
import {
  renderCustomPanel,
  renderFooter,
  type ModelStepView,
} from "./ModelStepPanels";
import { renderPresetPanel } from "./ModelStepPresetPanel";
import type {
  CustomFormValues,
  CustomModelEntry,
  PresetFormValues,
  ProviderPreset,
  SetupMode,
  PresetDisplayItem,
  Props,
} from "./modelStepTypes";
import { request } from "../../../api/request";
import {
  wizardApi,
  wizardSession,
  resolveSetupProbeToken,
} from "../wizardClient";
import type { ProviderDraft, WizardProviderModel } from "../wizardClient";
import { enrichWizardModel } from "../../Settings/Models/wizardModelMeta";
import {
  groupPresets,
  isLocalPreset,
  isOverseasPreset,
  type PresetGroup,
} from "../../Settings/Models/presetUtils";
import type { ProviderPreset as AdminProviderPreset } from "../../Settings/Models/useProviders";

const { Text } = Typography;

/** Match admin/models: domestic cloud first; overseas + local behind "more". */
function buildWizardPresetDisplay(presets: ProviderPreset[]): {
  featured: PresetDisplayItem[];
  more: PresetDisplayItem[];
} {
  const asAdmin = (p: ProviderPreset) => p as AdminProviderPreset;
  const featuredCloud = presets.filter(
    (p) => !isLocalPreset(asAdmin(p)) && !isOverseasPreset(asAdmin(p)),
  );
  const overseasCloud = presets.filter(
    (p) => !isLocalPreset(asAdmin(p)) && isOverseasPreset(asAdmin(p)),
  );
  const local = presets.filter((p) => isLocalPreset(asAdmin(p)));

  const toItems = (list: ProviderPreset[]): PresetDisplayItem[] => {
    const { grouped, ungrouped } = groupPresets(list.map(asAdmin));
    return [
      ...grouped.map((group): PresetDisplayItem => ({ kind: "group", group })),
      ...ungrouped.map(
        (preset): PresetDisplayItem => ({
          kind: "single",
          preset: preset as ProviderPreset,
        }),
      ),
    ];
  };

  return {
    featured: toItems(featuredCloud),
    more: [
      ...toItems(overseasCloud),
      ...local.map((preset): PresetDisplayItem => ({ kind: "single", preset })),
    ],
  };
}

function defaultPresetFromItem(item: PresetDisplayItem): ProviderPreset {
  return item.kind === "group"
    ? (item.group.presets[0] as ProviderPreset)
    : item.preset;
}

export default function ModelStep({ onBack, onSkip, onContinue }: Props) {
  const { t } = useTranslation();
  const [presetForm] = Form.useForm<PresetFormValues>();
  const [customForm] = Form.useForm<CustomFormValues>();
  const [modelForm] = Form.useForm();
  const [presets, setPresets] = useState<ProviderPreset[]>([]);
  const [loadingPresets, setLoadingPresets] = useState(true);
  const [mode, setMode] = useState<SetupMode>("preset");
  const [selectedPresetId, setSelectedPresetId] = useState<string>("");
  const [showAllPresets, setShowAllPresets] = useState(false);
  const [customModels, setCustomModels] = useState<CustomModelEntry[]>([]);
  const [addingCustomModel, setAddingCustomModel] = useState(false);
  const [addingPresetModel, setAddingPresetModel] = useState(false);
  const [extraPresetModels, setExtraPresetModels] = useState<
    CustomModelEntry[]
  >([]);
  const [selectedModelIds, setSelectedModelIds] = useState<string[]>([]);
  const [testing, setTesting] = useState(false);
  const [testPassed, setTestPassed] = useState(false);
  const [variantGroup, setVariantGroup] = useState<PresetGroup | null>(null);
  const apiKeySectionRef = useRef<HTMLDivElement>(null);

  const resetTest = () => setTestPassed(false);

  const scrollToApiKey = () => {
    // Wait for Modal close / form re-render before scrolling.
    window.setTimeout(() => {
      apiKeySectionRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "center",
      });
      const input =
        apiKeySectionRef.current?.querySelector<HTMLInputElement>("input");
      input?.focus({ preventScroll: true });
    }, 120);
  };

  useEffect(() => {
    let cancelled = false;
    setLoadingPresets(true);
    request<ProviderPreset[]>("/setup/presets")
      .then((data) => {
        if (!cancelled && Array.isArray(data) && data.length > 0) {
          setPresets(data);
          const { featured } = buildWizardPresetDisplay(data);
          const initial =
            (featured[0] ? defaultPresetFromItem(featured[0]) : null) ??
            data[0];
          setSelectedPresetId(initial.id);
          const modelIds = initial.models.map((m) => m.id);
          setSelectedModelIds(modelIds);
          presetForm.setFieldsValue({
            name: initial.name,
            base_url: initial.base_url,
            selectedModels: modelIds,
          });
        }
      })
      .catch(() => {
        if (!cancelled) setPresets([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingPresets(false);
      });
    return () => {
      cancelled = true;
    };
  }, [presetForm]);

  useEffect(() => {
    if (!loadingPresets && presets.length === 0) {
      setMode("custom");
    }
  }, [loadingPresets, presets.length]);

  useEffect(() => {
    if (mode === "custom") {
      customForm.setFieldsValue({ kind: "openai" });
    }
  }, [mode, customForm]);

  const preset = useMemo(
    () => presets.find((p) => p.id === selectedPresetId) ?? presets[0],
    [presets, selectedPresetId],
  );

  const { featuredDisplayItems, moreDisplayItems } = useMemo(() => {
    const { featured, more } = buildWizardPresetDisplay(presets);
    return { featuredDisplayItems: featured, moreDisplayItems: more };
  }, [presets]);

  const visibleDisplayItems = showAllPresets
    ? [...featuredDisplayItems, ...moreDisplayItems]
    : featuredDisplayItems;

  const morePresetCount = moreDisplayItems.reduce(
    (n, item) => n + (item.kind === "group" ? item.group.presets.length : 1),
    0,
  );

  const isOllama = preset?.id === "ollama";

  const applyPreset = (p: ProviderPreset) => {
    resetTest();
    setSelectedPresetId(p.id);
    setExtraPresetModels([]);
    const modelIds = p.models.map((m) => m.id);
    setSelectedModelIds(modelIds);
    presetForm.setFieldsValue({
      name: p.name,
      base_url: p.base_url,
      selectedModels: modelIds,
      api_key: undefined,
    });
    scrollToApiKey();
  };

  const handleSelectAll = () => {
    if (!preset) return;
    const modelIds = preset.models.map((m) => m.id);
    setSelectedModelIds(modelIds);
    presetForm.setFieldsValue({ selectedModels: modelIds });
    resetTest();
  };

  const handleDeselectAll = () => {
    setSelectedModelIds([]);
    presetForm.setFieldsValue({ selectedModels: [] });
    resetTest();
  };

  const handleSelectedModelsChange = (ids: string[]) => {
    setSelectedModelIds(ids);
    presetForm.setFieldsValue({ selectedModels: ids });
    resetTest();
  };

  const buildWizardModels = (
    entries: Array<{
      id: string;
      name: string;
      input?: string[];
      reasoning?: boolean;
    }>,
  ): WizardProviderModel[] =>
    entries.map((m) => {
      const model: WizardProviderModel = {
        id: m.id,
        name: m.name,
        enabled: true,
        input: m.input?.length ? m.input : ["text"],
        thinking: null,
      };
      if (m.reasoning) model.reasoning = true;
      return model;
    });

  type DraftCollectResult =
    | { ok: true; draft: ProviderDraft }
    | { ok: false; message: string; field?: string };

  const collectPresetDraft = (
    formValues?: Partial<PresetFormValues>,
  ): DraftCollectResult => {
    if (!preset) {
      return { ok: false, message: t("models.noProvidersHint") };
    }

    const values = formValues ?? presetForm.getFieldsValue(true);
    const name = String(values.name ?? "").trim() || preset.name;
    const apiKey = String(values.api_key ?? "").trim();
    const baseUrl = String(values.base_url ?? "").trim() || undefined;

    if (!name) {
      return {
        ok: false,
        message: t("wizard.model.providerNameRequired"),
        field: "name",
      };
    }
    if (!isOllama && !apiKey) {
      return {
        ok: false,
        message: t("models.pleaseEnterApiKey"),
        field: "api_key",
      };
    }
    if (selectedModelIds.length === 0) {
      return { ok: false, message: t("models.addModelFirst") };
    }

    const selectedIds = new Set(selectedModelIds);
    const modelEntries = buildWizardModels(
      preset.models
        .filter((m) => selectedIds.has(m.id))
        .map((m) => {
          const meta = enrichWizardModel(m, t);
          return {
            id: m.id,
            name: m.name,
            input: meta.input,
            ...(meta.reasoning ? { reasoning: true } : {}),
          };
        }),
    );

    for (const extra of extraPresetModels) {
      if (
        selectedIds.has(extra.id) &&
        !modelEntries.some((m) => m.id === extra.id)
      ) {
        modelEntries.push(...buildWizardModels([extra]));
      }
    }

    if (modelEntries.length === 0) {
      return { ok: false, message: t("models.addModelFirst") };
    }

    return {
      ok: true,
      draft: {
        name,
        type: preset.protocol,
        api_key: apiKey || (isOllama ? "ollama" : ""),
        base_url: baseUrl,
        models: modelEntries,
      },
    };
  };

  const collectCustomDraft = (
    formValues?: Partial<CustomFormValues>,
  ): DraftCollectResult => {
    const values = formValues ?? customForm.getFieldsValue(true);
    const name =
      String(values.name ?? "").trim() || (customModels[0]?.id ?? "").trim();
    const kind = String(values.kind ?? "").trim();
    const apiKey = String(values.api_key ?? "").trim();
    const baseUrl = String(values.base_url ?? "").trim() || undefined;

    if (!name) {
      return {
        ok: false,
        message: t("wizard.model.providerNameRequired"),
        field: "name",
      };
    }
    if (!kind) {
      return {
        ok: false,
        message: t("models.pleaseSelectKind"),
        field: "kind",
      };
    }
    if (customModels.length === 0) {
      return { ok: false, message: t("models.addModelFirst") };
    }
    if (!apiKey) {
      return {
        ok: false,
        message: t("models.pleaseEnterApiKey"),
        field: "api_key",
      };
    }

    return {
      ok: true,
      draft: {
        name,
        type: kind,
        api_key: apiKey,
        base_url: baseUrl,
        models: buildWizardModels(customModels),
      },
    };
  };

  const buildPresetDraft = async (): Promise<ProviderDraft | null> => {
    let values: PresetFormValues;
    try {
      values = await presetForm.validateFields();
    } catch {
      return null;
    }
    const result = collectPresetDraft(values);
    if (!result.ok) {
      message.error(result.message);
      if (result.field) presetForm.scrollToField(result.field);
      return null;
    }
    return result.draft;
  };

  const buildCustomDraft = async (): Promise<ProviderDraft | null> => {
    let values: CustomFormValues;
    try {
      values = await customForm.validateFields();
    } catch {
      return null;
    }
    const result = collectCustomDraft(values);
    if (!result.ok) {
      message.error(result.message);
      if (result.field) customForm.scrollToField(result.field);
      return null;
    }
    return result.draft;
  };

  const handleContinuePreset = async () => {
    const draft = await buildPresetDraft();
    if (!draft) return;
    wizardSession.saveDraft({ provider: draft });
    onContinue(draft);
  };

  const handleContinueCustom = async () => {
    const draft = await buildCustomDraft();
    if (!draft) return;
    wizardSession.saveDraft({ provider: draft });
    onContinue(draft);
  };

  const handleTest = async () => {
    const probeToken = await resolveSetupProbeToken();
    if (!probeToken) {
      message.error(t("wizard.sessionExpired"));
      return;
    }

    let validatedValues: PresetFormValues | CustomFormValues;
    try {
      validatedValues =
        mode === "preset"
          ? await presetForm.validateFields()
          : await customForm.validateFields();
    } catch (err) {
      if (err && typeof err === "object" && "errorFields" in err) return;
      return;
    }

    const result =
      mode === "preset"
        ? collectPresetDraft(validatedValues as PresetFormValues)
        : collectCustomDraft(validatedValues as CustomFormValues);
    if (!result.ok) {
      message.warning(result.message);
      if (result.field) {
        if (mode === "preset") {
          presetForm.scrollToField(result.field);
        } else {
          customForm.scrollToField(result.field);
        }
      }
      return;
    }

    const draft = result.draft;
    setTesting(true);
    resetTest();
    try {
      const result = await wizardApi.testProvider(
        {
          name: draft.name,
          type: draft.type,
          api_key: draft.api_key,
          base_url: draft.base_url,
          model_id: draft.models[0].id,
        },
        probeToken,
      );
      if (result.ok) {
        message.success(
          t("models.testSuccess", {
            name: draft.models[0].name,
            time: result.latency_ms ?? 0,
          }),
        );
        setTestPassed(true);
      } else {
        message.error(
          t("wizard.model.testFailed", { error: result.error ?? "unknown" }),
        );
      }
    } catch (err) {
      message.error(
        t("wizard.model.testFailed", {
          error: err instanceof Error ? err.message : String(err),
        }),
      );
    } finally {
      setTesting(false);
    }
  };

  const handleContinue = async () => {
    if (!testPassed) {
      message.warning(t("wizard.model.testFirstHint"));
      return;
    }
    try {
      if (mode === "preset") {
        await handleContinuePreset();
      } else {
        await handleContinueCustom();
      }
    } catch (err) {
      if (err && typeof err === "object" && "errorFields" in err) return;
    }
  };

  const stepView: ModelStepView = {
    t,
    onBack,
    onSkip,
    addingCustomModel,
    addingPresetModel,
    apiKeySectionRef,
    applyPreset,
    customForm,
    customModels,
    extraPresetModels,
    handleContinue,
    handleDeselectAll,
    handleSelectAll,
    handleSelectedModelsChange,
    handleTest,
    isOllama,
    mode,
    modelForm,
    morePresetCount,
    preset,
    presetForm,
    presets,
    resetTest,
    selectedModelIds,
    selectedPresetId,
    setAddingCustomModel,
    setAddingPresetModel,
    setCustomModels,
    setExtraPresetModels,
    setSelectedModelIds,
    setShowAllPresets,
    setVariantGroup,
    showAllPresets,
    testPassed,
    testing,
    variantGroup,
    visibleDisplayItems,
  };

  if (loadingPresets) {
    return (
      <div style={{ textAlign: "center", padding: 32 }}>
        <Spin />
      </div>
    );
  }

  if (!preset && mode === "preset" && !loadingPresets) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="shrink-0 px-7 pt-6 pb-0">
          <div
            style={{
              fontSize: 16,
              fontWeight: 600,
              color: "var(--foreground)",
              marginBottom: 4,
            }}
          >
            {t("wizard.stepModel")}
          </div>
          <Text type="secondary" style={{ fontSize: 13 }}>
            {t("models.noProvidersHint")}
          </Text>
        </div>
        <div className="shrink-0 px-7 pt-4 pb-0">
          <Segmented<SetupMode>
            block
            value="custom"
            onChange={(v) => setMode(v)}
            options={[
              {
                label: t("wizard.model.presetTab"),
                value: "preset",
                disabled: true,
              },
              { label: t("wizard.model.customTab"), value: "custom" },
            ]}
          />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-7 py-4">
          {renderCustomPanel(stepView)}
        </div>
        {renderFooter(stepView)}
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="shrink-0 px-7 pt-6 pb-0">
        <div
          style={{
            fontSize: 16,
            fontWeight: 600,
            color: "var(--foreground)",
            marginBottom: 4,
          }}
        >
          {t("wizard.stepModel")}
        </div>
        <Text type="secondary" style={{ fontSize: 13 }}>
          {t("wizard.model.intro")}
        </Text>
      </div>

      <div className="shrink-0 px-7 pt-4 pb-0">
        <Segmented<SetupMode>
          block
          value={mode}
          onChange={(v) => {
            setMode(v);
            resetTest();
            setAddingCustomModel(false);
            setAddingPresetModel(false);
            modelForm.resetFields();
          }}
          options={[
            { label: t("wizard.model.presetTab"), value: "preset" },
            { label: t("wizard.model.customTab"), value: "custom" },
          ]}
        />
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-7 py-4">
        <div hidden={mode !== "preset"}>{renderPresetPanel(stepView)}</div>
        <div hidden={mode !== "custom"}>{renderCustomPanel(stepView)}</div>
      </div>

      {renderFooter(stepView)}
    </div>
  );
}
