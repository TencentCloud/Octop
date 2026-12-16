/**
 * Models — admin-only provider management page.
 *
 * Admins can create, edit, enable/disable, test, and delete providers.
 * All providers are globally available to every agent.
 *
 * Layout:
 *  1. Preset providers (from /providers/presets) — shows configured ones via
 *     ProviderCard, unconfigured ones as "click to set up" cards.
 *  2. Custom providers — any configured provider whose name doesn't match a preset.
 *  3. Embedding tab — ONNX + purpose=embedding providers (scheme A).
 */
import { useMemo, useState } from "react";
import { Button, Divider, Empty, Space, Tabs, Typography } from "@/ui";
import { Plus, RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router-dom";
import PageShell from "../../../layouts/PageShell";
import { useCurrentUser } from "../../../hooks/useCurrentUser";
import { userCan } from "../../../utils/permissions";
import { useProviders, type ProviderRow } from "./useProviders";
import { isEmbeddingProvider, providerHasCredential } from "./useProviders";
import {
  groupPresets,
  isLocalPreset,
  isPresetProvider,
  partitionCloudPresets,
} from "./presetUtils";
import type { PresetGroup } from "./presetUtils";
import type { ProviderPreset } from "./useProviders";
import {
  CustomProviderModal,
  ActiveModelPool,
  LoadingState,
  PresetGroupCard,
  PresetProviderCard,
  ProviderCard,
} from "./components";
import { EmbeddingSettingsPanel } from "./components/EmbeddingSettingsPanel";
import { MediaGenerationSettingsPanel } from "../MediaGeneration";
import { VoiceSettingsPanel } from "../Voice";
import { SearchSettingsPanel } from "../SearchConfig";
import { DecisionSettingsPanel } from "./components/DecisionSettingsPanel";

const PROVIDER_CARDS_CLASS =
  "mb-4 grid grid-cols-[repeat(auto-fill,minmax(320px,1fr))] gap-4 max-md:grid-cols-1 max-md:gap-3";

type ModelCategory =
  | "chat"
  | "embedding"
  | "generation"
  | "voice"
  | "search"
  | "decision";

function resolveModelCategory(
  requestedTab: string | null,
  canChat: boolean,
  canEmbedding: boolean,
  canGeneration: boolean,
  canVoice: boolean,
  canSearch: boolean,
  canDecision: boolean,
): ModelCategory {
  if (requestedTab === "embedding" && canEmbedding) return "embedding";
  if (requestedTab === "generation" && canGeneration) return "generation";
  if (requestedTab === "decision" && canDecision) return "decision";
  if (requestedTab === "voice" && canVoice) return "voice";
  if (requestedTab === "search" && canSearch) return "search";
  if ((requestedTab === "chat" || requestedTab === null) && canChat) {
    return "chat";
  }
  if (canChat) return "chat";
  if (canEmbedding) return "embedding";
  if (canGeneration) return "generation";
  if (canVoice) return "voice";
  if (canDecision) return "decision";
  if (canSearch) return "search";
  return "chat";
}

const { Title } = Typography;

export default function ModelsPage() {
  const { t } = useTranslation();
  const user = useCurrentUser();
  const canProviders = userCan(user, "providers");
  const canOllama = userCan(user, "ollama_models");
  const canOnnx = userCan(user, "onnx_models");
  const canGeneration = userCan(user, "model_generation");
  const canDecision = userCan(user, "model_decision");
  const canVoice = userCan(user, "voice");
  const canSearch = userCan(user, "search");
  const canChat = canProviders || canOllama;
  const canEmbedding = canProviders || canOnnx;
  const {
    providers,
    presets,
    resolvedModels,
    activeModel,
    modelReasoning,
    loading,
    error,
    fetchAll,
  } = useProviders();
  const [hoveredCard, setHoveredCard] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [showMoreProviders, setShowMoreProviders] = useState(false);
  const [searchParams, setSearchParams] = useSearchParams();
  const modelCategory = resolveModelCategory(
    searchParams.get("tab"),
    canChat,
    canEmbedding,
    canGeneration,
    canVoice,
    canSearch,
    canDecision,
  );
  const setModelCategory = (next: string) => {
    const updated = new URLSearchParams(searchParams);
    if (
      next === "embedding" ||
      next === "generation" ||
      next === "voice" ||
      next === "search" ||
      next === "decision"
    ) {
      updated.set("tab", next);
    } else updated.delete("tab");
    setSearchParams(updated, { replace: true });
  };

  const {
    featured: cloudFeatured,
    more: cloudMore,
    moreCount: moreProvidersCount,
  } = useMemo(
    () =>
      partitionCloudPresets(
        presets.filter(
          (p) =>
            !isLocalPreset(p) &&
            p.purpose !== "embedding" &&
            p.provider_variant !== "embedding",
        ),
        providers,
      ),
    [presets, providers],
  );
  const localPresets = useMemo(
    () =>
      groupPresets(
        presets.filter((p) => {
          if (!isLocalPreset(p)) return false;
          // ONNX lives on the embedding tab.
          if (p.id === "onnx") return false;
          if (p.id === "ollama") return canOllama;
          return canOllama;
        }),
      ),
    [presets, canOllama],
  );
  const showCloudTab = canProviders;
  const showLocalTab =
    canOllama &&
    (localPresets.grouped.length > 0 || localPresets.ungrouped.length > 0);
  const showPresetSection = showCloudTab || showLocalTab;

  const renderPresetCards = (
    grouped: PresetGroup[],
    singles: ProviderPreset[],
  ) => (
    <>
      {grouped.map((group) => (
        <PresetGroupCard
          key={group.groupKey}
          catalog
          group={group}
          providers={providers}
          onSaved={fetchAll}
          isHover={hoveredCard === `group-${group.groupKey}`}
          onMouseEnter={() => setHoveredCard(`group-${group.groupKey}`)}
          onMouseLeave={() => setHoveredCard(null)}
        />
      ))}
      {singles.map((preset) => (
        <PresetProviderCard
          key={preset.id}
          catalog
          preset={preset}
          providers={providers}
          onSaved={fetchAll}
          isHover={hoveredCard === `preset-${preset.id}`}
          onMouseEnter={() => setHoveredCard(`preset-${preset.id}`)}
          onMouseLeave={() => setHoveredCard(null)}
        />
      ))}
    </>
  );

  const renderPresetGrid = (
    grouped: PresetGroup[],
    singles: ProviderPreset[],
  ) => {
    if (grouped.length === 0 && singles.length === 0) {
      return (
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description={t("models.noPresetProvidersInTab")}
        />
      );
    }
    return (
      <div className={PROVIDER_CARDS_CLASS}>
        {renderPresetCards(grouped, singles)}
      </div>
    );
  };

  const renderCloudPresetGrid = () => {
    const hasFeatured =
      cloudFeatured.grouped.length > 0 || cloudFeatured.ungrouped.length > 0;
    const hasMore = moreProvidersCount > 0;
    if (!hasFeatured && !hasMore) {
      return (
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description={t("models.noPresetProvidersInTab")}
        />
      );
    }
    return (
      <>
        {(hasFeatured || showMoreProviders) && (
          <div className={PROVIDER_CARDS_CLASS}>
            {renderPresetCards(cloudFeatured.grouped, cloudFeatured.ungrouped)}
            {showMoreProviders &&
              renderPresetCards(cloudMore.grouped, cloudMore.ungrouped)}
          </div>
        )}
        {hasMore && (
          <Button
            type="link"
            size="small"
            className="-mt-1 mb-3 block w-full text-[13px]"
            onClick={() => setShowMoreProviders((v) => !v)}
          >
            {showMoreProviders
              ? t("models.hideMoreProviders")
              : t("models.showMoreProviders", { count: moreProvidersCount })}
          </Button>
        )}
      </>
    );
  };

  // Custom chat providers only — embedding-only rows live on the embedding tab.
  const customProviders = useMemo<ProviderRow[]>(() => {
    return providers
      .filter((p) => !isPresetProvider(p, presets) && !isEmbeddingProvider(p))
      .sort((a, b) => {
        if (a.enabled !== b.enabled) return a.enabled ? -1 : 1;
        return a.id - b.id;
      });
  }, [providers, presets]);

  const hasContent = presets.length > 0 || providers.length > 0;

  return (
    <PageShell.Tabbed
      title={t("pageShell.models.title")}
      subtitle={t("pageShell.models.subtitle")}
      actions={
        modelCategory === "chat" || modelCategory === "embedding" ? (
          <Space>
            <Button
              icon={<RefreshCw size={14} />}
              onClick={() => void fetchAll()}
            >
              {t("common.refresh")}
            </Button>
          </Space>
        ) : null
      }
      tabBar={
        <Tabs
          className="shrink-0 [&_[data-slot=tabs-header]]:mb-1"
          activeKey={modelCategory}
          onChange={setModelCategory}
          items={[
            ...(canChat
              ? [
                  {
                    key: "chat",
                    label: t("models.chatModelsTab"),
                  },
                ]
              : []),
            ...(canEmbedding
              ? [
                  {
                    key: "embedding",
                    label: t("models.embeddingModelsTab"),
                  },
                ]
              : []),
            ...(canGeneration
              ? [
                  {
                    key: "generation",
                    label: t("models.generationModelsTab"),
                  },
                ]
              : []),
            ...(canVoice
              ? [
                  {
                    key: "voice",
                    label: t("models.voiceModelsTab"),
                  },
                ]
              : []),
            ...(canDecision
              ? [
                  {
                    key: "decision",
                    label: t("models.decisionModelsTab"),
                  },
                ]
              : []),
            ...(canSearch
              ? [
                  {
                    key: "search",
                    label: t("models.searchModelsTab"),
                  },
                ]
              : []),
          ]}
        />
      }
    >
      {modelCategory === "generation" ? (
        <MediaGenerationSettingsPanel />
      ) : modelCategory === "voice" ? (
        <VoiceSettingsPanel />
      ) : modelCategory === "search" ? (
        <SearchSettingsPanel />
      ) : modelCategory === "decision" ? (
        <DecisionSettingsPanel
          openRouterProviderId={
            providers.find(
              (provider) =>
                providerHasCredential(provider) &&
                (provider.name === "openrouter" ||
                  (provider.base_url ?? "").includes("openrouter.ai")),
            )?.id
          }
        />
      ) : modelCategory === "embedding" ? (
        loading ? (
          <LoadingState message={t("models.loadingProviders")} />
        ) : error ? (
          <LoadingState message={error} error onRetry={() => void fetchAll()} />
        ) : (
          <EmbeddingSettingsPanel
            providers={providers}
            presets={presets}
            canProviders={canProviders}
            canOnnx={canOnnx}
            onSaved={fetchAll}
          />
        )
      ) : loading ? (
        <LoadingState message={t("models.loadingProviders")} />
      ) : error ? (
        <LoadingState message={error} error onRetry={() => void fetchAll()} />
      ) : !hasContent ? (
        <Empty description={t("models.noProvidersHint")} />
      ) : (
        <>
          <ActiveModelPool
            resolvedModels={resolvedModels}
            activeModel={activeModel}
            modelReasoning={modelReasoning}
            providers={providers}
            onSaved={fetchAll}
          />

          <Divider style={{ margin: "24px 0" }} />

          {showPresetSection && (
            <>
              <Title level={5} style={{ marginBottom: 12 }}>
                {t("models.presetProviders")}
              </Title>
              <Tabs
                items={[
                  showCloudTab
                    ? {
                        key: "cloud",
                        label: t("models.presetCloud"),
                        children: renderCloudPresetGrid(),
                      }
                    : null,
                  showLocalTab
                    ? {
                        key: "local",
                        label: t("models.presetLocal"),
                        children: renderPresetGrid(
                          localPresets.grouped,
                          localPresets.ungrouped,
                        ),
                      }
                    : null,
                ].filter((item) => item !== null)}
              />
            </>
          )}

          {canProviders && (
            <>
              {(presets.length > 0 || customProviders.length > 0) && (
                <Divider style={{ margin: "20px 0" }} />
              )}
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  marginBottom: 12,
                }}
              >
                <Title level={5} style={{ margin: 0 }}>
                  {t("models.customProviders")}
                </Title>
                <Button
                  type="primary"
                  icon={<Plus size={14} />}
                  onClick={() => setAddOpen(true)}
                >
                  {t("models.addCustomProvider")}
                </Button>
              </div>
              {customProviders.length > 0 ? (
                <div className={PROVIDER_CARDS_CLASS}>
                  {customProviders.map((p) => (
                    <ProviderCard
                      key={p.id}
                      catalog
                      provider={p}
                      onSaved={fetchAll}
                      isHover={hoveredCard === String(p.id)}
                      onMouseEnter={() => setHoveredCard(String(p.id))}
                      onMouseLeave={() => setHoveredCard(null)}
                      apiPrefix="/admin/providers"
                    />
                  ))}
                </div>
              ) : (
                <Empty
                  image={Empty.PRESENTED_IMAGE_SIMPLE}
                  description={t("models.noCustomProvidersHint")}
                />
              )}
            </>
          )}
        </>
      )}

      {modelCategory === "chat" && (
        <CustomProviderModal
          open={addOpen && canProviders}
          onClose={() => setAddOpen(false)}
          onSaved={fetchAll}
          apiPrefix="/admin/providers"
        />
      )}
    </PageShell.Tabbed>
  );
}
