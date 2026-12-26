import { useCallback, useEffect, useMemo, useState } from "react";
import { App, Button, Card, Form, Select, Switch, Typography } from "@octop/ui";
import { Box, Images, Plus, RefreshCw, Video } from "lucide-react";
import { useTranslation } from "react-i18next";

import {
  mediaGenerationApi,
  type MediaProviderName,
  type MediaProviderPreset,
} from "@/api/modules/mediaGeneration";
import { message } from "@/utils/message";

const ROUTE_FIELD_CLASS =
  "min-w-0 rounded-[10px] border border-border bg-[color-mix(in_srgb,var(--muted)_55%,transparent)] p-3.5";
const ROUTE_FIELD_LABEL_CLASS =
  "mb-2.25 flex items-center gap-1.75 text-[13px] font-semibold text-muted-foreground [&_svg]:text-muted-foreground";

const { Text } = Typography;

import { MediaProviderCards } from "./MediaProviderCards";
import { MediaProviderModal } from "./MediaProviderModal";
import {
  buildProviderDraft,
  draftSettings,
  nextProviderId,
  normalizeProviderPreset,
  normalizeRoutes,
  providerInput,
  providerRequiresApiKey,
  type MediaGenerationDraft,
  type MediaProviderDraft,
  type ProviderFormValues,
  type ProviderModalMode,
} from "./mediaProviderDraft";

export type { MediaProviderDraft } from "./mediaProviderDraft";
export {
  buildProviderDraft,
  providerRequiresApiKey,
  trimmedFormString,
  validateMediaBaseUrl,
} from "./mediaProviderDraft";

export function MediaGenerationSettingsPanel() {
  const { t } = useTranslation();
  const { modal } = App.useApp();
  const [form] = Form.useForm<ProviderFormValues>();
  const [config, setConfig] = useState<MediaGenerationDraft | null>(null);
  const [presets, setPresets] = useState<MediaProviderPreset[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState<string | null>(null);
  const [fetchingModels, setFetchingModels] = useState(false);
  const [fetchedModels, setFetchedModels] = useState<{
    image_models: string[];
    video_models: string[];
    three_d_models: string[];
  } | null>(null);
  const [providerModalOpen, setProviderModalOpen] = useState(false);
  const [providerModalMode, setProviderModalMode] =
    useState<ProviderModalMode>("create");
  const [editingProvider, setEditingProvider] =
    useState<MediaProviderDraft | null>(null);

  const fetchConfig = useCallback(async () => {
    setLoading(true);
    try {
      const [settings, providerPresets] = await Promise.all([
        mediaGenerationApi.get(),
        mediaGenerationApi.getPresets(),
      ]);
      setConfig(draftSettings(settings));
      setPresets(
        (Array.isArray(providerPresets) ? providerPresets : []).map(
          normalizeProviderPreset,
        ),
      );
    } catch (err) {
      message.error(t("mediaGeneration.loadError"));
      console.error(err);
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void fetchConfig();
  }, [fetchConfig]);

  const presetMap = useMemo(
    () => new Map(presets.map((preset) => [preset.provider, preset])),
    [presets],
  );

  const persist = useCallback(
    async (next: MediaGenerationDraft): Promise<boolean> => {
      setSaving(true);
      try {
        const saved = await mediaGenerationApi.save({
          enabled: next.enabled,
          providers: next.providers.map(providerInput),
          default_image_provider: next.default_image_provider,
          default_video_provider: next.default_video_provider,
          default_three_d_provider: next.default_three_d_provider,
        });
        setConfig(draftSettings(saved));
        message.success(t("mediaGeneration.saved"));
        return true;
      } catch (err) {
        message.error(
          err instanceof Error ? err.message : t("mediaGeneration.saveFailed"),
        );
        return false;
      } finally {
        setSaving(false);
      }
    },
    [t],
  );

  const presetDisplayName = useCallback(
    (preset: MediaProviderPreset): string =>
      preset.provider === "openai-compatible"
        ? t("mediaGeneration.openaiCompatibleName")
        : preset.display_name,
    [t],
  );

  const makeProvider = useCallback(
    (providerName: MediaProviderName): MediaProviderDraft | null => {
      if (!config) return null;
      const preset = presetMap.get(providerName);
      if (!preset) return null;
      const imageModels = Array.isArray(preset.image_models)
        ? preset.image_models
        : [];
      const videoModels = Array.isArray(preset.video_models)
        ? preset.video_models
        : [];
      const threeDModels = Array.isArray(preset.three_d_models)
        ? preset.three_d_models
        : [];
      const supportsThreeD = threeDModels.length > 0;
      return {
        id: nextProviderId(providerName, config.providers),
        provider: providerName,
        display_name: presetDisplayName(preset),
        enabled: true,
        base_url: preset.base_url,
        image_enabled: imageModels.length > 0,
        video_enabled: videoModels.length > 0,
        three_d_enabled: supportsThreeD,
        image_model: imageModels[0] || "",
        video_model: videoModels[0] || "",
        three_d_model: threeDModels[0] || "",
        api_key_set: false,
        configured: false,
        api_key: "",
        clear_api_key: false,
      };
    },
    [config, presetDisplayName, presetMap],
  );

  const openProviderModal = (
    mode: ProviderModalMode,
    provider: MediaProviderDraft,
  ) => {
    setProviderModalMode(mode);
    setEditingProvider(provider);
    setFetchedModels(null);
    form.setFieldsValue({
      provider: provider.provider,
      display_name: provider.display_name,
      base_url: provider.base_url,
      api_key: "",
      clear_api_key: false,
      image_enabled: provider.image_enabled,
      video_enabled: provider.video_enabled,
      three_d_enabled: provider.three_d_enabled,
      image_model: provider.image_model,
      video_model: provider.video_model,
      three_d_model: provider.three_d_model,
    });
    setProviderModalOpen(true);
  };

  const openCreateModal = (providerName: MediaProviderName = "volcengine") => {
    const provider = makeProvider(providerName);
    if (provider) openProviderModal("create", provider);
  };

  const handleProviderTypeChange = (providerName: MediaProviderName) => {
    const next = makeProvider(providerName);
    if (!next) return;
    setEditingProvider(next);
    setFetchedModels(null);
    form.setFieldsValue({
      provider: next.provider,
      display_name: next.display_name,
      base_url: next.base_url,
      clear_api_key: false,
      image_enabled: next.image_enabled,
      video_enabled: next.video_enabled,
      three_d_enabled: next.three_d_enabled,
      image_model: next.image_model,
      video_model: next.video_model,
      three_d_model: next.three_d_model,
    });
  };

  const providerFromForm = async (
    fields?: Array<keyof ProviderFormValues>,
  ): Promise<MediaProviderDraft | null> => {
    if (!editingProvider) return null;
    try {
      const values = fields
        ? await form.validateFields(fields)
        : await form.validateFields();
      // `validateFields()` only covers mounted fields, and the model inputs
      // unmount when their tool switch is off. Read the preserved store values
      // back in so a disabled tool keeps the model it was configured with.
      const stored = form.getFieldsValue(true) as Partial<ProviderFormValues>;
      return buildProviderDraft(editingProvider, values, stored);
    } catch (err) {
      if (
        err &&
        typeof err === "object" &&
        "errorFields" in err &&
        Array.isArray(err.errorFields) &&
        err.errorFields.length > 0
      ) {
        const firstField = (
          err.errorFields[0] as { name?: Array<string | number> }
        ).name;
        if (firstField?.length) {
          form.scrollToField(firstField);
        }
      }
      return null;
    }
  };

  const handleSaveProvider = async () => {
    if (!config) return;
    const provider = await providerFromForm();
    if (!provider) return;
    const providers =
      providerModalMode === "create"
        ? [...config.providers, provider]
        : config.providers.map((item) =>
            item.id === provider.id ? provider : item,
          );
    const routes = normalizeRoutes(
      providers,
      config.default_image_provider,
      config.default_video_provider,
      config.default_three_d_provider,
      presetMap,
    );
    if (await persist({ ...config, providers, ...routes })) {
      setProviderModalOpen(false);
    }
  };

  const handleTest = async (
    provider: MediaProviderDraft,
    kind: "credentials" | "image" | "video" | "3d",
  ) => {
    const testId = `${provider.id}:${kind}`;
    setTesting(testId);
    try {
      const result = await mediaGenerationApi.test({
        kind,
        provider: providerInput(provider),
      });
      if (!result.ok) {
        message.error(result.error || t("mediaGeneration.testFailed"));
        return;
      }
      message.success(
        t(
          kind === "credentials"
            ? "mediaGeneration.testSuccess"
            : kind === "image"
              ? "mediaGeneration.imageTestSuccess"
              : kind === "video"
                ? "mediaGeneration.videoTestSuccess"
                : "mediaGeneration.threeDTestSuccess",
        ),
      );
    } catch (err) {
      message.error(
        err instanceof Error ? err.message : t("mediaGeneration.testFailed"),
      );
    } finally {
      setTesting(null);
    }
  };

  const handleModalTest = async (
    kind: "credentials" | "image" | "video" | "3d",
  ) => {
    const fields: Array<keyof ProviderFormValues> = [
      "display_name",
      "base_url",
      "api_key",
    ];
    if (kind === "image") fields.push("image_model");
    if (kind === "video") fields.push("video_model");
    if (kind === "3d") fields.push("three_d_model");
    const provider = await providerFromForm(fields);
    if (provider) await handleTest(provider, kind);
  };

  const handleFetchModels = async () => {
    const provider = await providerFromForm([
      "display_name",
      "base_url",
      "api_key",
    ]);
    if (!provider) return;
    setFetchingModels(true);
    try {
      const result = await mediaGenerationApi.fetchModels(
        providerInput(provider),
      );
      if (!result.ok) {
        message.error(result.error || t("mediaGeneration.fetchModelsFailed"));
        return;
      }
      const imageModels = Array.isArray(result.image_models)
        ? result.image_models
        : [];
      const videoModels = Array.isArray(result.video_models)
        ? result.video_models
        : [];
      const threeDModels = Array.isArray(result.three_d_models)
        ? result.three_d_models
        : [];
      setFetchedModels({
        image_models: imageModels,
        video_models: videoModels,
        three_d_models: threeDModels,
      });
      if (threeDModels.length > 0) {
        message.success(
          t("mediaGeneration.fetchModelsSuccess", {
            imageCount: imageModels.length,
            videoCount: videoModels.length,
            threeDCount: threeDModels.length,
          }),
        );
      } else {
        message.success(
          t("mediaGeneration.fetchModelsSuccessNo3d", {
            imageCount: imageModels.length,
            videoCount: videoModels.length,
          }),
        );
      }
    } catch (err) {
      message.error(
        err instanceof Error
          ? err.message
          : t("mediaGeneration.fetchModelsFailed"),
      );
    } finally {
      setFetchingModels(false);
    }
  };

  const handleToggleProvider = async (providerId: string, enabled: boolean) => {
    if (!config) return;
    const providers = config.providers.map((item) =>
      item.id === providerId ? { ...item, enabled } : item,
    );
    const routes = normalizeRoutes(
      providers,
      config.default_image_provider,
      config.default_video_provider,
      config.default_three_d_provider,
      presetMap,
    );
    await persist({ ...config, providers, ...routes });
  };

  const handleDeleteProvider = (provider: MediaProviderDraft) => {
    if (!config) return;
    modal.confirm({
      title: t("mediaGeneration.deleteProviderTitle"),
      content: t("mediaGeneration.deleteProviderConfirm", {
        name: provider.display_name,
      }),
      okText: t("common.delete"),
      okButtonProps: { danger: true },
      cancelText: t("common.cancel"),
      onOk: async () => {
        const providers = config.providers.filter(
          (item) => item.id !== provider.id,
        );
        const routes = normalizeRoutes(
          providers,
          config.default_image_provider,
          config.default_video_provider,
          config.default_three_d_provider,
          presetMap,
        );
        await persist({ ...config, providers, ...routes });
      },
    });
  };

  const configuredTypes = new Set(
    config?.providers.map((provider) => provider.provider) ?? [],
  );
  const unconfiguredPresets = presets.filter(
    (preset) => !configuredTypes.has(preset.provider),
  );
  const imageRoutes =
    config?.providers
      .filter((provider) => provider.enabled && provider.image_enabled)
      .map((provider) => ({
        value: provider.id,
        label: `${provider.display_name} · ${provider.image_model}`,
      })) ?? [];
  const videoRoutes =
    config?.providers
      .filter((provider) => provider.enabled && provider.video_enabled)
      .map((provider) => ({
        value: provider.id,
        label: `${provider.display_name} · ${provider.video_model}`,
      })) ?? [];
  const threeDRoutes =
    config?.providers
      .filter((provider) => provider.enabled && provider.three_d_enabled)
      .map((provider) => ({
        value: provider.id,
        label: `${provider.display_name} · ${provider.three_d_model}`,
      })) ?? [];

  const modalPreset = editingProvider
    ? presetMap.get(editingProvider.provider)
    : undefined;
  const modalImageModels =
    fetchedModels?.image_models ?? modalPreset?.image_models ?? [];
  const modalVideoModels =
    fetchedModels?.video_models ?? modalPreset?.video_models ?? [];
  const modalThreeDModels =
    fetchedModels?.three_d_models ?? modalPreset?.three_d_models ?? [];
  const modalSupportsThreeD = (modalPreset?.three_d_models?.length ?? 0) > 0;
  const modalRequiresApiKey = editingProvider
    ? providerRequiresApiKey(editingProvider.provider, modalPreset)
    : true;
  const modalAllowHttp =
    modalPreset?.allow_http ??
    editingProvider?.provider === "openai-compatible";
  const watchedApiKey = Form.useWatch("api_key", form) ?? "";
  const modalHasKey = editingProvider
    ? !modalRequiresApiKey ||
      editingProvider.api_key_set ||
      Boolean(watchedApiKey.trim())
    : false;
  const modalImageEnabled = Form.useWatch("image_enabled", form) ?? true;
  const modalVideoEnabled = Form.useWatch("video_enabled", form) ?? true;
  const modalThreeDEnabled = Form.useWatch("three_d_enabled", form) ?? false;

  if (loading || !config) {
    return <Text type="secondary">{t("mediaGeneration.loading")}</Text>;
  }

  return (
    <>
      <Card className="mb-7 overflow-hidden rounded-lg border border-border bg-[radial-gradient(circle_at_100%_0,color-mix(in_srgb,var(--primary)_7%,transparent),transparent_38%),var(--background)]">
        <div className="mb-4.5 flex items-start justify-between gap-5 max-md:flex-col max-md:gap-3">
          <div className="flex min-w-0 items-start gap-3">
            <span className="flex size-9.5 shrink-0 items-center justify-center rounded-[10px] bg-primary/10 text-primary">
              <Images size={19} />
            </span>
            <div>
              <h2 className="m-0 text-[18px] leading-[1.4] font-[650] text-foreground">
                {t("mediaGeneration.routingTitle")}
              </h2>
              <p className="mt-0.75 mb-0 max-w-180 text-[13px] leading-[1.6] text-muted-foreground">
                {t("mediaGeneration.routingDescription")}
              </p>
            </div>
          </div>
          <label className="flex min-h-9.5 shrink-0 items-center gap-2 text-[13px] whitespace-nowrap text-muted-foreground max-md:min-h-0">
            <Switch
              size="small"
              checked={config.enabled}
              onChange={(enabled) => setConfig({ ...config, enabled })}
            />
            <span>{t("mediaGeneration.enable")}</span>
          </label>
        </div>

        <div className="grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] gap-3 max-md:grid-cols-1">
          <div className={ROUTE_FIELD_CLASS}>
            <div className={ROUTE_FIELD_LABEL_CLASS}>
              <Images size={14} />
              <span>{t("mediaGeneration.defaultImageRoute")}</span>
            </div>
            <Select
              allowClear
              style={{ width: "100%" }}
              value={config.default_image_provider}
              options={imageRoutes}
              placeholder={t("mediaGeneration.selectDefaultImageRoute")}
              onChange={(value) =>
                setConfig({
                  ...config,
                  default_image_provider: value || null,
                })
              }
            />
          </div>
          <div className={ROUTE_FIELD_CLASS}>
            <div className={ROUTE_FIELD_LABEL_CLASS}>
              <Video size={14} />
              <span>{t("mediaGeneration.defaultVideoRoute")}</span>
            </div>
            <Select
              allowClear
              style={{ width: "100%" }}
              value={config.default_video_provider}
              options={videoRoutes}
              placeholder={t("mediaGeneration.selectDefaultVideoRoute")}
              onChange={(value) =>
                setConfig({
                  ...config,
                  default_video_provider: value || null,
                })
              }
            />
          </div>
          <div className={ROUTE_FIELD_CLASS}>
            <div className={ROUTE_FIELD_LABEL_CLASS}>
              <Box size={14} />
              <span>{t("mediaGeneration.defaultThreeDRoute")}</span>
            </div>
            <Select
              allowClear
              style={{ width: "100%" }}
              value={config.default_three_d_provider}
              options={threeDRoutes}
              placeholder={t("mediaGeneration.selectDefaultThreeDRoute")}
              onChange={(value) =>
                setConfig({
                  ...config,
                  default_three_d_provider: value || null,
                })
              }
            />
          </div>
        </div>

        <div className="mt-4 flex items-center justify-end gap-2 max-md:justify-stretch max-md:[&>button]:flex-1">
          <Button
            icon={<RefreshCw size={14} />}
            onClick={() => void fetchConfig()}
          >
            {t("common.refresh")}
          </Button>
          <Button
            type="primary"
            loading={saving}
            onClick={() => void persist(config)}
          >
            {t("mediaGeneration.saveRouting")}
          </Button>
        </div>
      </Card>

      <div className="mb-3.5 flex items-start justify-between gap-5 max-md:flex-col max-md:gap-3 max-md:[&>button]:w-full">
        <div>
          <h2 className="m-0 text-[18px] leading-[1.45] font-[650] text-foreground">
            {t("mediaGeneration.providerSectionTitle")}
          </h2>
          <p className="mt-0.75 mb-0 max-w-190 text-[13px] leading-[1.6] text-muted-foreground">
            {t("mediaGeneration.providerSectionDescription")}
          </p>
        </div>
        <Button icon={<Plus size={14} />} onClick={() => openCreateModal()}>
          {t("mediaGeneration.addProvider")}
        </Button>
      </div>

      <MediaProviderCards
        config={config}
        presetMap={presetMap}
        presetDisplayName={presetDisplayName}
        unconfiguredPresets={unconfiguredPresets}
        saving={saving}
        testing={testing}
        openCreateModal={openCreateModal}
        openProviderModal={openProviderModal}
        handleToggleProvider={handleToggleProvider}
        handleDeleteProvider={handleDeleteProvider}
        handleTest={handleTest}
      />
      <MediaProviderModal
        form={form}
        presets={presets}
        presetDisplayName={presetDisplayName}
        providerModalOpen={providerModalOpen}
        setProviderModalOpen={setProviderModalOpen}
        providerModalMode={providerModalMode}
        editingProvider={editingProvider}
        saving={saving}
        testing={testing}
        fetchingModels={fetchingModels}
        modalHasKey={modalHasKey}
        modalRequiresApiKey={modalRequiresApiKey}
        modalAllowHttp={modalAllowHttp}
        modalSupportsThreeD={modalSupportsThreeD}
        modalImageEnabled={modalImageEnabled}
        modalVideoEnabled={modalVideoEnabled}
        modalThreeDEnabled={modalThreeDEnabled}
        modalImageModels={modalImageModels}
        modalVideoModels={modalVideoModels}
        modalThreeDModels={modalThreeDModels}
        handleProviderTypeChange={handleProviderTypeChange}
        handleSaveProvider={handleSaveProvider}
        handleFetchModels={handleFetchModels}
        handleModalTest={handleModalTest}
      />
    </>
  );
}

export default MediaGenerationSettingsPanel;
