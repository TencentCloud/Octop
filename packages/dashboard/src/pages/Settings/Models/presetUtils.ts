import { sumBy } from "es-toolkit";
import type { ProviderPreset, ProviderRow } from "./useProviders";

export interface PresetGroup {
  groupKey: string;
  groupName: string;
  presets: ProviderPreset[];
}

/** Preset brand card order (swap Tencent Cloud / Aliyun vs pure alphabetical). */
const PRESET_GROUP_ORDER = [
  "tencent",
  "kimi",
  "minimax",
  "opencode",
  "siliconflow",
  "aliyun",
  "volcengine",
  "zhipu",
  "iflytek",
] as const;

function comparePresetGroups(a: PresetGroup, b: PresetGroup): number {
  const ai = PRESET_GROUP_ORDER.indexOf(
    a.groupKey as (typeof PRESET_GROUP_ORDER)[number],
  );
  const bi = PRESET_GROUP_ORDER.indexOf(
    b.groupKey as (typeof PRESET_GROUP_ORDER)[number],
  );
  const aRank = ai === -1 ? Number.MAX_SAFE_INTEGER : ai;
  const bRank = bi === -1 ? Number.MAX_SAFE_INTEGER : bi;
  if (aRank !== bRank) return aRank - bRank;
  return a.groupName.localeCompare(b.groupName);
}

const VARIANT_LABELS: Record<string, string> = {
  dashscope: "DashScope",
  dashscope_intl: "Singapore",
  dashscope_us: "US",
  open_platform: "Open Platform",
  open_platform_cn: "China",
  open_platform_intl: "International",
  coding_plan: "Coding Plan",
  coding_plan_cn: "Coding (CN)",
  coding_plan_intl: "Coding (Intl)",
  token_plan: "Token Plan",
  token_plan_enterprise_cn: "Token Enterprise (CN)",
  token_plan_intl: "Token (Intl)",
  hy_token_plan: "Hy Token Plan",
  hai: "HAI",
  embedding: "Embedding",
  china: "China",
  international: "International",
  zen_compatible: "Zen · Compatible",
  zen_anthropic: "Zen · Anthropic",
  go_compatible: "Go · Compatible",
  go_anthropic: "Go · Anthropic",
};

export function presetVariantLabel(preset: ProviderPreset): string {
  if (preset.provider_variant && VARIANT_LABELS[preset.provider_variant]) {
    return VARIANT_LABELS[preset.provider_variant];
  }
  return preset.name;
}

export function presetLogoId(preset: ProviderPreset): string {
  return preset.logo_id || preset.id;
}

/** Older embedding preset display names before the "Embeddings" suffix was dropped. */
const LEGACY_PRESET_NAMES: Record<string, string[]> = {
  "siliconflow-embedding-cn": ["SiliconFlow Embeddings"],
  "dashscope-embedding": ["DashScope Embeddings"],
};

// OAuth callbacks always upsert this exact provider name, including legacy rows.
export const CODEX_PROVIDER_NAME = "openai-codex";

export function findConfiguredProvider(
  preset: ProviderPreset,
  providers: ProviderRow[],
): ProviderRow | undefined {
  if (preset.id === CODEX_PROVIDER_NAME) {
    return providers.find((p) => p.name === CODEX_PROVIDER_NAME);
  }
  const aliases = new Set([
    preset.name,
    preset.id,
    ...(LEGACY_PRESET_NAMES[preset.id] ?? []),
  ]);
  return providers.find((p) => aliases.has(p.name));
}

export function groupPresets(presets: ProviderPreset[]): {
  grouped: PresetGroup[];
  ungrouped: ProviderPreset[];
} {
  const groupMap = new Map<string, PresetGroup>();
  const ungrouped: ProviderPreset[] = [];

  for (const preset of presets) {
    if (preset.provider_group) {
      const existing = groupMap.get(preset.provider_group);
      if (existing) {
        existing.presets.push(preset);
      } else {
        groupMap.set(preset.provider_group, {
          groupKey: preset.provider_group,
          groupName: preset.provider_group_name || preset.provider_group,
          presets: [preset],
        });
      }
    } else {
      ungrouped.push(preset);
    }
  }

  const grouped: PresetGroup[] = [];
  for (const group of groupMap.values()) {
    if (group.presets.length >= 2 || group.groupKey === "iflytek") {
      grouped.push(group);
    } else {
      ungrouped.push(...group.presets);
    }
  }

  grouped.sort(comparePresetGroups);
  ungrouped.sort((a, b) => a.name.localeCompare(b.name));
  return { grouped, ungrouped };
}

export function isPresetProvider(
  provider: ProviderRow,
  presets: ProviderPreset[],
): boolean {
  return presets.some(
    (preset) =>
      provider.name === preset.id ||
      (preset.id !== CODEX_PROVIDER_NAME && provider.name === preset.name),
  );
}

const LOCAL_PRESET_IDS = new Set(["ollama", "onnx"]);

export function isLocalPreset(preset: ProviderPreset): boolean {
  return LOCAL_PRESET_IDS.has(preset.id);
}

/** Presets / groups hidden behind "更多模型提供商" on admin Models (and setup). */
const OVERSEAS_PRESET_IDS = new Set([
  "openai",
  CODEX_PROVIDER_NAME,
  "anthropic",
  "gemini",
  "groq",
  "openrouter",
]);

/** Brand groups that belong in the collapsed "more providers" section. */
const MORE_PROVIDER_GROUPS = new Set(["opencode"]);

export function isOverseasPreset(preset: ProviderPreset): boolean {
  if (OVERSEAS_PRESET_IDS.has(preset.id)) return true;
  if (
    preset.provider_group &&
    MORE_PROVIDER_GROUPS.has(preset.provider_group)
  ) {
    return true;
  }
  return preset.id === "opencode" || preset.id.startsWith("opencode-");
}

/**
 * Split cloud presets into default-visible (domestic / already configured)
 * and collapsed presets shown only after "更多模型提供商"
 * (overseas clouds + OpenCode).
 */
export function partitionCloudPresets(
  cloudPresets: ProviderPreset[],
  providers: ProviderRow[],
): {
  featured: { grouped: PresetGroup[]; ungrouped: ProviderPreset[] };
  more: { grouped: PresetGroup[]; ungrouped: ProviderPreset[] };
  moreCount: number;
} {
  const featuredList: ProviderPreset[] = [];
  const moreList: ProviderPreset[] = [];
  for (const preset of cloudPresets) {
    if (
      !isOverseasPreset(preset) ||
      findConfiguredProvider(preset, providers)
    ) {
      featuredList.push(preset);
    } else {
      moreList.push(preset);
    }
  }
  const featured = groupPresets(featuredList);
  const more = groupPresets(moreList);
  const moreCount =
    sumBy(more.grouped, (g) => g.presets.length) + more.ungrouped.length;
  return { featured, more, moreCount };
}

/** Local providers that do not require a real API key. */
export function isLocalNoKeyPresetId(presetId: string): boolean {
  return presetId === "ollama" || presetId === "onnx";
}

/** Stable placeholder api_key written when creating a local preset row. */
function localPresetApiKey(provider: { api_key?: string | null }): string {
  return (provider.api_key ?? "").trim().toLowerCase();
}

function providerNameKey(name: string | null | undefined): string {
  return (name ?? "").trim().toLowerCase();
}

export function isOnnxProviderRow(provider: {
  name: string;
  api_key?: string | null;
  purpose?: string | null;
}): boolean {
  if (localPresetApiKey(provider) === "onnx") return true;
  const n = providerNameKey(provider.name);
  return n === "onnx" || n === "onnx (local)";
}

/** Providers managed exclusively on the embedding Models tab. */
export function isEmbeddingLaneProvider(provider: {
  name: string;
  api_key?: string | null;
  purpose?: string | null;
  models?: { embedding?: boolean; task?: string }[];
}): boolean {
  if (isOnnxProviderRow(provider)) return true;
  if (provider.purpose === "embedding") return true;
  const models = provider.models ?? [];
  if (models.length === 0) return false;
  return models.every(
    (model) => model.embedding === true || model.task === "embedding",
  );
}

/** URL hint for Ollama management UI — not used for delete protection. */
export function isOllamaRuntimeUrl(baseUrl?: string | null): boolean {
  const raw = (baseUrl ?? "").trim().toLowerCase();
  if (!raw) return false;
  try {
    const href = raw.includes("://") ? raw : `http://${raw}`;
    const parsed = new URL(href);
    if (parsed.hostname === "ollama") return true;
    return parsed.port === "11434";
  } catch {
    return raw === "ollama";
  }
}

export function isOllamaProviderRow(provider: {
  name: string;
  base_url?: string | null;
  api_key?: string | null;
}): boolean {
  if (isOnnxProviderRow(provider)) return false;
  if (localPresetApiKey(provider) === "ollama") return true;
  const n = providerNameKey(provider.name);
  return n === "ollama" || n === "ollama (local)";
}

const LOCAL_OLLAMA_HOSTS = new Set([
  "localhost",
  "127.0.0.1",
  "::1",
  "[::1]",
  "0.0.0.0",
  "ollama",
]);

function isLocalOllamaBaseUrl(baseUrl?: string | null): boolean {
  const raw = (baseUrl ?? "").trim().toLowerCase();
  if (!raw) return true;
  try {
    const href = raw.includes("://") ? raw : `http://${raw}`;
    const parsed = new URL(href);
    return LOCAL_OLLAMA_HOSTS.has(parsed.hostname);
  } catch {
    return raw === "ollama";
  }
}

export function looksLikeOllamaProvider(provider: {
  name: string;
  base_url?: string | null;
  api_key?: string | null;
}): boolean {
  return isOllamaProviderRow(provider) || isOllamaRuntimeUrl(provider.base_url);
}

/**
 * True only when the provider targets the local/sidecar Ollama daemon managed
 * by `/ollama-models`. Remote Ollama servers skip local download checks.
 */
export function isLocalOllamaProvider(provider: {
  name: string;
  base_url?: string | null;
  api_key?: string | null;
}): boolean {
  if (!looksLikeOllamaProvider(provider)) return false;
  return isLocalOllamaBaseUrl(provider.base_url);
}

export function isLocalProviderRow(provider: {
  name: string;
  base_url?: string | null;
  api_key?: string | null;
}): boolean {
  return isOnnxProviderRow(provider) || isOllamaProviderRow(provider);
}
