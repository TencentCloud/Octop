import { useEffect, useMemo, useRef, useState } from "react";
import type { TFunction } from "i18next";
import { message } from "@/utils/message";
import {
  preferencesApi,
  type UserPreferences,
} from "@/api/modules/preferences";
import type { ResolvedModel } from "@/api/types";
import {
  modelNameLabel,
  modelOptionLabel,
  modelOptionValue,
  providerDisplayLabel,
} from "@/utils/modelOptions";

interface UseChatModelPickerParams {
  showModelPicker: boolean;
  availableModels?: ResolvedModel[];
  selectedModel?: string | null;
  reasoningMode: "auto" | "enabled" | "disabled";
  reasoningEffort: string | null;
  modelReasoning?: UserPreferences["model_reasoning"];
  onModelReasoningChange?: (
    modelReasoning: UserPreferences["model_reasoning"],
  ) => void;
  reasoningChange?: (
    mode: "auto" | "enabled" | "disabled",
    effort: string | null,
  ) => void;
  lockThreadSettings: boolean;
  t: TFunction;
}

export function useChatModelPicker({
  showModelPicker,
  availableModels,
  selectedModel,
  reasoningMode,
  reasoningEffort,
  modelReasoning,
  onModelReasoningChange,
  reasoningChange,
  lockThreadSettings,
  t,
}: UseChatModelPickerParams) {
  const [modelQuery, setModelQuery] = useState("");
  const [preferredModelRef, setPreferredModelRef] = useState<string | null>(
    null,
  );
  const [reasoningModelRef, setReasoningModelRef] = useState<string | null>(
    null,
  );
  const [localModelReasoning, setLocalModelReasoning] = useState<
    UserPreferences["model_reasoning"]
  >({});
  const reasoningSaveSeqRef = useRef(0);

  useEffect(() => {
    if (!showModelPicker) return;
    let cancelled = false;
    preferencesApi
      .get()
      .then((prefs) => {
        if (!cancelled) {
          setPreferredModelRef(prefs.preferred_model ?? null);
          setLocalModelReasoning(prefs.model_reasoning ?? {});
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [showModelPicker]);

  const reasoningModel = availableModels?.find(
    (model) => modelOptionValue(model) === reasoningModelRef,
  );
  const reasoningModelCapability = reasoningModel?.reasoning_config;

  const reasoningModeLabel = (mode: "auto" | "enabled" | "disabled") =>
    mode === "auto"
      ? t("chat.reasoningAuto", "自动")
      : mode === "enabled"
        ? t("chat.reasoningEnabled", "开启")
        : t("chat.reasoningDisabled", "关闭");

  const selectedModelTriggerLabel = selectedModel
    ? modelNameLabel(selectedModel, availableModels)
    : t("chat.modelAuto", "Auto");

  const modelQueryNormalized = modelQuery.trim().toLowerCase();

  const filteredModels = useMemo(
    () =>
      (availableModels ?? []).filter((model) => {
        if (!modelQueryNormalized) return true;
        return (
          modelOptionLabel(model)
            .toLowerCase()
            .includes(modelQueryNormalized) ||
          model.model.toLowerCase().includes(modelQueryNormalized) ||
          model.provider_name.toLowerCase().includes(modelQueryNormalized) ||
          (model.provider_display_name ?? "")
            .toLowerCase()
            .includes(modelQueryNormalized)
        );
      }),
    [availableModels, modelQueryNormalized],
  );

  const groupedFilteredModels = useMemo(() => {
    const groups = new Map<
      string,
      {
        key: string;
        provider_name: string;
        provider_kind: string;
        providerLabel: string;
        models: ResolvedModel[];
      }
    >();
    for (const model of filteredModels) {
      const key = `${model.provider_id}:${model.provider_name}`;
      let group = groups.get(key);
      if (!group) {
        group = {
          key,
          provider_name: model.provider_name,
          provider_kind: model.provider_kind,
          providerLabel: providerDisplayLabel(model),
          models: [],
        };
        groups.set(key, group);
      }
      group.models.push(model);
    }
    return Array.from(groups.values());
  }, [filteredModels]);

  const autoLabel = t("chat.modelAuto", "Auto");
  const preferredModel = (availableModels ?? []).find(
    (model) => modelOptionValue(model) === preferredModelRef,
  );
  const autoHint = preferredModel
    ? t("chat.modelAutoPreferredHint", {
        model: modelOptionLabel(preferredModel),
      })
    : t("chat.modelAutoHint", "Use agent default");

  const showAutoModel = !modelQueryNormalized
    ? true
    : autoLabel.toLowerCase().includes(modelQueryNormalized) ||
      autoHint.toLowerCase().includes(modelQueryNormalized);

  const effectiveModelReasoning = modelReasoning ?? localModelReasoning;

  const reasoningSummary = (model: ResolvedModel, active: boolean) => {
    const capability = model.reasoning_config;
    if (!capability) return null;
    if (capability.adapter === "status_only") {
      return t("chat.reasoningAlways", "始终推理");
    }
    if (active) {
      return reasoningMode === "disabled"
        ? reasoningModeLabel("disabled")
        : reasoningEffort || reasoningModeLabel(reasoningMode);
    }
    const saved = effectiveModelReasoning[modelOptionValue(model)];
    if (saved) {
      return saved.mode === "disabled"
        ? reasoningModeLabel("disabled")
        : saved.effort || reasoningModeLabel(saved.mode);
    }
    const defaultMode = capability.default_mode || "auto";
    return defaultMode === "disabled"
      ? reasoningModeLabel("disabled")
      : capability.default_effort || reasoningModeLabel(defaultMode);
  };

  const openModelReasoning = (modelRef: string) => {
    setReasoningModelRef(modelRef);
  };

  const isEditingSelectedModel =
    Boolean(reasoningModelRef) && reasoningModelRef === selectedModel;
  const savedReasoning = reasoningModelRef
    ? effectiveModelReasoning[reasoningModelRef]
    : undefined;
  const activeReasoningMode: "auto" | "enabled" | "disabled" =
    isEditingSelectedModel
      ? reasoningMode
      : savedReasoning?.mode ||
        reasoningModelCapability?.default_mode ||
        "auto";
  const activeReasoningEffort: string | null = isEditingSelectedModel
    ? reasoningEffort
    : savedReasoning !== undefined
      ? (savedReasoning.effort ?? null)
      : (reasoningModelCapability?.default_effort ?? null);

  const applyModelReasoningChange = (
    nextMode: "auto" | "enabled" | "disabled",
    nextEffort: string | null,
  ) => {
    if (!reasoningModelRef || lockThreadSettings) return;
    if (isEditingSelectedModel) {
      reasoningChange?.(nextMode, nextEffort);
      return;
    }
    const prevMap = effectiveModelReasoning;
    const nextMap: UserPreferences["model_reasoning"] = {
      ...prevMap,
      [reasoningModelRef]: { mode: nextMode, effort: nextEffort },
    };
    const seq = ++reasoningSaveSeqRef.current;
    setLocalModelReasoning(nextMap);
    onModelReasoningChange?.(nextMap);
    void preferencesApi
      .patch({ model_reasoning: nextMap })
      .then((prefs) => {
        if (seq !== reasoningSaveSeqRef.current) return;
        const synced = prefs.model_reasoning ?? nextMap;
        setLocalModelReasoning(synced);
        onModelReasoningChange?.(synced);
      })
      .catch(() => {
        if (seq !== reasoningSaveSeqRef.current) return;
        setLocalModelReasoning(prevMap);
        onModelReasoningChange?.(prevMap);
        message.error(t("common.saveFailed"));
      });
  };

  return {
    activeReasoningEffort,
    activeReasoningMode,
    applyModelReasoningChange,
    autoHint,
    autoLabel,
    filteredModels,
    groupedFilteredModels,
    modelQuery,
    openModelReasoning,
    preferredModelRef,
    reasoningModeLabel,
    reasoningModel,
    reasoningModelCapability,
    reasoningModelRef,
    reasoningSummary,
    selectedModelTriggerLabel,
    setModelQuery,
    setReasoningModelRef,
    showAutoModel,
  };
}
