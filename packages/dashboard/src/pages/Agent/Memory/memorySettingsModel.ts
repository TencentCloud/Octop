import type { ExtractConfig } from "../../../api/modules/memoryDashboard";
import {
  MODEL_AUTO_VALUE,
  defaultModelToForm,
} from "../../../utils/modelOptions";

export const MIN_IDLE_MINUTES = 1;
export const MIN_INTERVAL_HOURS = 0.1;
/** 0 means "automatic" on the wire: the backend normalizes it back to null. */
export const AUTO_SENTINEL = 0;
export const MAX_AUX_TIMEOUT_S = 3600;
export const MAX_AUX_TOKENS = 65536;

export function draftFromConfig(cfg?: ExtractConfig) {
  return {
    memoryEnabled: cfg?.memory_enabled ?? true,
    mode: cfg?.extract_trigger_mode ?? "idle",
    idleMinutes: Math.max(
      MIN_IDLE_MINUTES,
      Math.round(((cfg?.extract_idle_seconds ?? 300) / 60) * 10) / 10,
    ),
    intervalHours:
      Math.round(((cfg?.extract_interval_seconds ?? 21600) / 3600) * 10) / 10,
    auxModelMode:
      cfg?.aux_model_mode ?? (cfg?.aux_model ? "custom" : "inherit"),
    auxModel: defaultModelToForm(cfg?.aux_model),
    rulesMode:
      cfg?.extract_rules_mode ??
      (cfg?.extract_keep_rules || cfg?.extract_skip_rules
        ? "custom"
        : "inherit"),
    keepRules: cfg?.extract_keep_rules ?? "",
    skipRules: cfg?.extract_skip_rules ?? "",
    extractMaxTokens: Math.max(0, cfg?.extract_max_tokens ?? AUTO_SENTINEL),
    lightTimeoutS: Math.max(0, cfg?.extract_light_timeout_s ?? AUTO_SENTINEL),
    heavyTimeoutS: Math.max(0, cfg?.extract_heavy_timeout_s ?? AUTO_SENTINEL),
    thinking: cfg?.extract_thinking ?? "auto",
    maxRetries: cfg?.extract_max_retries ?? 2,
    retryBackoffS: cfg?.extract_retry_backoff_s ?? 1,
    extraBody: cfg?.extract_extra_body
      ? JSON.stringify(cfg.extract_extra_body, null, 2)
      : "",
  };
}

export type SettingsDraft = ReturnType<typeof draftFromConfig>;

export function effectiveDraft(draft: SettingsDraft) {
  return {
    ...draft,
    auxModel:
      draft.auxModelMode === "custom" ? draft.auxModel : MODEL_AUTO_VALUE,
    keepRules: draft.rulesMode === "custom" ? draft.keepRules : "",
    skipRules: draft.rulesMode === "custom" ? draft.skipRules : "",
  };
}
