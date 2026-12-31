/** Common context-window sizes (absolute tokens). */
export const CONTEXT_WINDOW_PRESETS = [
  8_000, 32_000, 64_000, 128_000, 200_000, 1_000_000,
] as const;

/** Common max-output sizes (absolute tokens). */
export const MAX_TOKENS_PRESETS = [
  4_000, 8_000, 16_000, 32_000, 64_000, 128_000,
] as const;

export const DEFAULT_CONTEXT_WINDOW = 128_000;

export const INPUT_TYPE_OPTIONS = [
  { value: "text", label: "inputTypeText" as const },
  { value: "image", label: "inputTypeImage" as const },
  { value: "audio", label: "inputTypeAudio" as const },
];
