import type {
  MediaGenerationSettings,
  MediaProviderInput,
  MediaProviderName,
  MediaProviderPreset,
  MediaProviderSettings,
} from "@/api/modules/mediaGeneration";
import { customProviderLogo, getProviderLogo } from "@/assets/providers";

export interface MediaProviderDraft extends MediaProviderSettings {
  api_key: string;
}

export interface MediaGenerationDraft extends Omit<
  MediaGenerationSettings,
  "providers"
> {
  providers: MediaProviderDraft[];
}

export type ProviderModalMode = "create" | "edit";

export interface ProviderFormValues {
  provider: MediaProviderName;
  display_name: string;
  base_url: string;
  api_key: string;
  image_enabled: boolean;
  video_enabled: boolean;
  three_d_enabled: boolean;
  image_model: string;
  video_model: string;
  three_d_model: string;
}

export function nextProviderId(
  provider: MediaProviderName,
  providers: MediaProviderDraft[],
): string {
  const ids = new Set(providers.map((item) => item.id));
  const base = `${provider}-default`;
  if (!ids.has(base)) return base;
  let suffix = 2;
  while (ids.has(`${provider}-${suffix}`)) suffix += 1;
  return `${provider}-${suffix}`;
}

/**
 * Ant Design hands back whatever a mounted input produced, so a string field
 * is only a string when its input was rendered. The image/video model inputs
 * unmount when their tool switch is off, which makes them absent from
 * ``validateFields()``; read every field defensively instead of calling
 * ``.trim()`` on a value the form never supplied.
 */
export function trimmedFormString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/**
 * Build the provider draft a modal action (save, verify, test) should submit.
 *
 * ``validated`` holds the fields ``validateFields()`` returned — only the
 * currently mounted ones. ``stored`` is the whole form store, which also keeps
 * the preserved value of an unmounted field. The model inputs disappear from
 * the form when "启用生图工具"/"启用生视频工具" is switched off, and without
 * the fallback the model was read as ``undefined``, ``.trim()`` threw, and
 * every button in the modal silently did nothing.
 */
export function buildProviderDraft(
  editingProvider: MediaProviderDraft,
  validated: Partial<ProviderFormValues>,
  stored: Partial<ProviderFormValues>,
): MediaProviderDraft {
  const merged = { ...stored, ...validated };
  return {
    ...editingProvider,
    ...validated,
    display_name: trimmedFormString(validated.display_name),
    base_url: trimmedFormString(validated.base_url),
    image_model: trimmedFormString(merged.image_model),
    video_model: trimmedFormString(merged.video_model),
    three_d_enabled:
      typeof merged.three_d_enabled === "boolean"
        ? merged.three_d_enabled
        : editingProvider.three_d_enabled,
    three_d_model: trimmedFormString(merged.three_d_model),
    api_key: trimmedFormString(validated.api_key),
  };
}

export function providerInput(
  provider: MediaProviderDraft,
): MediaProviderInput {
  return {
    id: provider.id,
    provider: provider.provider,
    display_name: provider.display_name,
    enabled: provider.enabled,
    base_url: provider.base_url,
    image_enabled: provider.image_enabled,
    video_enabled: provider.video_enabled,
    three_d_enabled: provider.three_d_enabled,
    image_model: provider.image_model,
    video_model: provider.video_model,
    three_d_model: provider.three_d_model,
    api_key: provider.api_key.trim() || null,
  };
}

export function normalizeProviderPreset(
  preset: MediaProviderPreset,
): MediaProviderPreset {
  return {
    ...preset,
    image_models: Array.isArray(preset.image_models) ? preset.image_models : [],
    video_models: Array.isArray(preset.video_models) ? preset.video_models : [],
    three_d_models: Array.isArray(preset.three_d_models)
      ? preset.three_d_models
      : [],
  };
}

export function draftSettings(
  settings: MediaGenerationSettings,
): MediaGenerationDraft {
  return {
    ...settings,
    default_image_provider: settings.default_image_provider ?? null,
    default_video_provider: settings.default_video_provider ?? null,
    default_three_d_provider: settings.default_three_d_provider ?? null,
    providers: (Array.isArray(settings.providers)
      ? settings.providers
      : []
    ).map((provider) => ({
      ...provider,
      image_model: provider.image_model ?? "",
      video_model: provider.video_model ?? "",
      three_d_enabled: Boolean(provider.three_d_enabled),
      three_d_model: provider.three_d_model ?? "",
      api_key: "",
    })),
  };
}

export function hasCredential(provider: MediaProviderDraft): boolean {
  return provider.api_key_set || Boolean(provider.api_key.trim());
}

export function normalizeRoutes(
  providers: MediaProviderDraft[],
  imageRoute: string | null,
  videoRoute: string | null,
  threeDRoute: string | null,
): Pick<
  MediaGenerationDraft,
  | "default_image_provider"
  | "default_video_provider"
  | "default_three_d_provider"
> {
  const imageProviders = providers.filter(
    (item) => item.enabled && item.image_enabled && hasCredential(item),
  );
  const videoProviders = providers.filter(
    (item) => item.enabled && item.video_enabled && hasCredential(item),
  );
  const threeDProviders = providers.filter(
    (item) => item.enabled && item.three_d_enabled && hasCredential(item),
  );
  return {
    default_image_provider: imageProviders.some(
      (item) => item.id === imageRoute,
    )
      ? imageRoute
      : (imageProviders[0]?.id ?? null),
    default_video_provider: videoProviders.some(
      (item) => item.id === videoRoute,
    )
      ? videoRoute
      : (videoProviders[0]?.id ?? null),
    default_three_d_provider: threeDProviders.some(
      (item) => item.id === threeDRoute,
    )
      ? threeDRoute
      : (threeDProviders[0]?.id ?? null),
  };
}

export function providerLogo(provider: MediaProviderName): string {
  return getProviderLogo(provider) ?? customProviderLogo;
}
