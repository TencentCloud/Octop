import type {
  DecisionProvider,
  DecisionSettings,
} from "@/api/modules/decision";
import {
  defaultEndpoint,
  defaultModel,
  LAYA_AUTO,
  PRESETS,
  type PresetId,
} from "./decisionShared";

export interface ServiceDraft {
  endpoint: string;
  model: string;
  apiKey: string;
  apiKeySet: boolean;
  filledSavedKey: boolean;
  /** Provider whose stored key should be copied when apiKey is blank. */
  sourceProviderId: number | null;
  edited: boolean;
}

export function inferDecisionPreset(settings: DecisionSettings): PresetId {
  if (
    settings.provider === "custom" ||
    settings.provider === "microsoft" ||
    settings.provider === "laya" ||
    settings.provider === "jev"
  ) {
    return settings.provider;
  }
  return "jev";
}

export function blankDecisionDraft(): ServiceDraft {
  return {
    endpoint: "",
    model: "",
    apiKey: "",
    apiKeySet: false,
    filledSavedKey: false,
    sourceProviderId: null,
    edited: false,
  };
}

export function savedEndpointsFrom(
  settings: DecisionSettings,
): Record<PresetId, string> {
  const endpoints = { jev: "", microsoft: "", laya: "", custom: "" };
  for (const id of PRESETS) {
    const saved = settings.services?.find((item) => item.provider === id);
    endpoints[id] =
      saved?.endpoint ?? (settings.provider === id ? settings.endpoint : "");
  }
  return endpoints;
}

export function decisionDraftsFrom(
  settings: DecisionSettings,
): Record<PresetId, ServiceDraft> {
  const drafts = {
    jev: blankDecisionDraft(),
    microsoft: blankDecisionDraft(),
    laya: blankDecisionDraft(),
    custom: blankDecisionDraft(),
  };
  for (const id of PRESETS) {
    const saved = settings.services?.find((item) => item.provider === id);
    const selected = settings.provider === id;
    const endpoint = saved?.endpoint ?? (selected ? settings.endpoint : "");
    const model = saved?.model ?? (selected ? settings.model : "");
    drafts[id] = {
      endpoint,
      model: id === "laya" && endpoint && !model ? LAYA_AUTO : model,
      apiKey: "",
      apiKeySet:
        saved?.api_key_set ?? (selected ? settings.api_key_set : false),
      filledSavedKey: false,
      sourceProviderId: null,
      edited: false,
    };
  }
  const selected = inferDecisionPreset(settings);
  if (!drafts[selected].endpoint && !drafts[selected].model) {
    drafts[selected] = {
      ...drafts[selected],
      endpoint: defaultEndpoint(selected),
      model: defaultModel(selected),
    };
  }
  return drafts;
}

export function wireDecisionModel(preset: PresetId, model: string): string {
  const trimmed = model.trim();
  if (preset === "laya" && (trimmed === "" || trimmed === LAYA_AUTO)) return "";
  return trimmed;
}

export function decisionConnectionFor(
  preset: PresetId,
  endpoint: string,
  model: string,
): { provider: DecisionProvider; endpoint: string; model: string } {
  const provider: DecisionProvider =
    preset === "microsoft"
      ? "microsoft"
      : preset === "laya"
        ? "laya"
        : preset === "custom"
          ? "custom"
          : "jev";
  return {
    provider,
    endpoint: endpoint.trim(),
    model: wireDecisionModel(preset, model),
  };
}
