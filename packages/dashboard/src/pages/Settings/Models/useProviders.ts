/**
 * useProviders — admin model management hook.
 *
 * Fetches all providers and presets via the admin endpoints.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { request } from "../../../api/request";
import { providerApi } from "../../../api/modules/provider";
import { preferencesApi } from "../../../api/modules/preferences";
import type { ResolvedModel } from "../../../api/types";

export type { ResolvedModel };

export interface ProviderModel {
  id: string;
  name: string;
  enabled: boolean;
  input?: string[];
  thinking?: boolean | null;
  reasoning?: boolean;
  reasoning_config?: ResolvedModel["reasoning_config"];
  context_window?: number;
  max_tokens?: number;
  api_mode?: "chat_completions" | "responses";
  api_fallback?: "none" | "chat_completions";
  /** Embedding-only: excluded from chat picker and auto-route. */
  embedding?: boolean;
  task?: string;
  visibility?: "all" | "groups";
  group_ids?: string[];
}

type ModelFlags = Pick<ProviderModel, "id" | "embedding" | "task">;

/** Keep provider catalog inference in sync with providers/model_flags.py. */
export function isRerankModel(model: ModelFlags): boolean {
  return (
    model.task?.trim().toLowerCase() === "rerank" ||
    model.id.toLowerCase().includes("rerank")
  );
}

export function isEmbeddingModel(
  model: ModelFlags | undefined,
  embeddingService = false,
): boolean {
  if (!model || isRerankModel(model)) return false;
  return (
    embeddingService ||
    model.embedding === true ||
    model.task?.trim().toLowerCase() === "embedding" ||
    ["embed", "bge-", "e5-", "gte-"].some((hint) =>
      model.id.toLowerCase().includes(hint),
    )
  );
}

export interface ProviderPresetModel {
  id: string;
  name: string;
  max_input_tokens?: number | null;
  context_window?: number | null;
  max_tokens?: number | null;
  input?: string[];
  reasoning?: boolean | null;
  description?: string | null;
  embedding?: boolean;
  task?: string;
}

export interface ProviderPreset {
  id: string;
  name: string;
  base_url: string;
  protocol: string;
  api_key_prefix: string;
  models: ProviderPresetModel[];
  vendor?: string;
  vendor_name?: string;
  variant?: string;
  provider_group?: string;
  provider_group_name?: string;
  provider_variant?: string;
  logo_id?: string;
  auth_method?: string;
  /** Embedding-only presets appear on the embedding Models tab. */
  purpose?: "chat" | "embedding";
  /** Octop-owned integration id, such as ``magpie``. */
  integration?: string;
  /** Filled only for the local Magpie preset. Remote addresses must not use it. */
  default_api_key?: string;
}

export interface ProviderRow {
  id: number;
  name: string;
  /** Optional UI display label stored in extra_json; falls back to name. */
  display_name?: string | null;
  kind: string;
  base_url: string | null;
  api_key: string | null;
  /** True when a credential is stored. The value itself is not returned. */
  api_key_set?: boolean;
  models: ProviderModel[];
  note: string | null;
  enabled: boolean;
  /** Saved connection-test model. Empty means the form stays blank. */
  model?: string | null;
  /** Resolved: custom defaults off, bundled presets default on. */
  stream_usage?: boolean;
  /** UI lane: embedding providers are managed on the embedding Models tab. */
  purpose?: "chat" | "embedding";
  /** Set when the provider was saved as a named integration such as Magpie. */
  integration?: string;
}

/** User-facing provider label: editable display_name when set, else immutable name. */
export function providerDisplayName(
  provider: Pick<ProviderRow, "name" | "display_name">,
): string {
  const custom = (provider.display_name ?? "").trim();
  return custom || provider.name;
}

/** True when the provider has a stored credential or a local placeholder key. */
export function providerHasCredential(provider: {
  api_key?: string | null;
  api_key_set?: boolean;
}): boolean {
  return Boolean(provider.api_key_set || provider.api_key);
}

/** True when this provider belongs on the embedding Models tab. */
export function isEmbeddingProvider(provider: ProviderRow): boolean {
  if (provider.purpose === "embedding") return true;
  const models = provider.models ?? [];
  if (models.length === 0) return false;
  return models.every((model) => isEmbeddingModel(model));
}

export interface UseProvidersResult {
  providers: ProviderRow[];
  presets: ProviderPreset[];
  resolvedModels: ResolvedModel[];
  activeModel: { provider_name: string; model: string };
  modelReasoning: Record<
    string,
    { mode: "auto" | "enabled" | "disabled"; effort?: string | null }
  >;
  loading: boolean;
  error: string | null;
  fetchAll: () => Promise<void>;
}

export function useProviders(): UseProvidersResult {
  const { t } = useTranslation();
  const [providers, setProviders] = useState<ProviderRow[]>([]);
  const [presets, setPresets] = useState<ProviderPreset[]>([]);
  const [resolvedModels, setResolvedModels] = useState<ResolvedModel[]>([]);
  const [activeModel, setActiveModel] = useState({
    provider_name: "",
    model: "",
  });
  const [modelReasoning, setModelReasoning] = useState<
    UseProvidersResult["modelReasoning"]
  >({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const hasLoadedRef = useRef(false);
  const latestFetch = useRef(0);

  const fetchAll = useCallback(async () => {
    const fetchId = ++latestFetch.current;
    // Only show full-page loading on first load so open config modals
    // are not unmounted by subsequent refreshes.
    if (!hasLoadedRef.current) setLoading(true);
    setError(null);
    try {
      const settled = await Promise.allSettled([
        request<ProviderRow[]>("/admin/providers"),
        request<ProviderPreset[]>("/providers/presets"),
        providerApi.listResolvedModels(),
        preferencesApi.get(),
      ]);
      if (fetchId !== latestFetch.current) return;
      const rows =
        settled[0].status === "fulfilled" && Array.isArray(settled[0].value)
          ? settled[0].value
          : [];
      const presetList =
        settled[1].status === "fulfilled" && Array.isArray(settled[1].value)
          ? settled[1].value
          : [];
      const resolved =
        settled[2].status === "fulfilled" && Array.isArray(settled[2].value)
          ? settled[2].value
          : [];
      const preferences =
        settled[3].status === "fulfilled" ? settled[3].value : null;

      if (
        settled[0].status === "rejected" &&
        settled[1].status === "rejected"
      ) {
        throw settled[0].reason instanceof Error
          ? settled[0].reason
          : new Error(t("models.loadProvidersFailed"));
      }

      const normalized = rows.map((r) => ({
        ...r,
        models: Array.isArray(r.models) ? r.models : [],
      }));
      setProviders(normalized);
      setPresets(presetList);
      setResolvedModels(resolved);
      // Only an explicit per-user preference is starred. The global active
      // model is a separate fallback and must not look selected here.
      const preferredParts = (preferences?.preferred_model || "").split("/");
      setActiveModel(
        preferredParts.length > 1
          ? {
              provider_name: preferredParts[0],
              model: preferredParts.slice(1).join("/"),
            }
          : { provider_name: "", model: "" },
      );
      setModelReasoning(preferences?.model_reasoning || {});
    } catch (err) {
      if (fetchId !== latestFetch.current) return;
      const msg =
        err instanceof Error ? err.message : t("models.loadProvidersFailed");
      console.error("Failed to load providers:", err);
      setError(msg);
    } finally {
      if (fetchId === latestFetch.current) {
        hasLoadedRef.current = true;
        setLoading(false);
      }
    }
  }, [t]);

  useEffect(() => {
    void fetchAll();
  }, [fetchAll]);

  return {
    providers,
    presets,
    resolvedModels,
    activeModel,
    modelReasoning,
    loading,
    error,
    fetchAll,
  };
}
