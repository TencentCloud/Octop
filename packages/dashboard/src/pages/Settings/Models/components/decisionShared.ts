export const OPENROUTER_DECISIONS = "https://openrouter.ai/api/alpha/decisions";
export const JEV_MODEL = "typesafe/jev-1.13";
export const MICROSOFT_MODEL = "microsoft/microsoft-decision-1";
export const LAYA_ENDPOINT = "http://127.0.0.1:8000/v1/systemone";
export const LAYA_AUTO = "auto";

export type PresetId = "jev" | "microsoft" | "laya" | "custom";

export const PRESETS: PresetId[] = ["jev", "microsoft", "laya", "custom"];

export const JEV_MODELS = [JEV_MODEL, "~typesafe/jev-latest"];
export const MICROSOFT_MODELS = [MICROSOFT_MODEL];

export function defaultEndpoint(preset: PresetId): string {
  if (preset === "laya") return LAYA_ENDPOINT;
  if (preset === "custom") return "";
  return OPENROUTER_DECISIONS;
}

export function defaultModel(preset: PresetId): string {
  if (preset === "jev") return JEV_MODEL;
  if (preset === "microsoft") return MICROSOFT_MODEL;
  if (preset === "laya") return LAYA_AUTO;
  return "";
}
