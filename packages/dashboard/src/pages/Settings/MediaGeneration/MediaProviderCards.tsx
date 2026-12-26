import { Button, Empty, Switch, Tooltip } from "@octop/ui";
import { Box, Images, Pencil, Trash2, Video, Zap } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  OctopCard,
  OctopCardFlag,
  OctopCardFooter,
  OctopCardFooterRight,
  OctopCardFooterStart,
  OctopCardHeader,
  OctopCardHeaderActions,
  OctopCardHint,
  OctopCardIcon,
  OctopCardId,
  OctopCardName,
  OctopCardNameRow,
  OctopCardState,
  OctopCardTitleBlock,
} from "@/components/OctopCard";
import type {
  MediaProviderName,
  MediaProviderPreset,
} from "@/api/modules/mediaGeneration";
import {
  providerLogo,
  providerRequiresApiKey,
  type MediaGenerationDraft,
  type MediaProviderDraft,
  type ProviderModalMode,
} from "./mediaProviderDraft";

const CATALOG_LOGO_CLASS = "block size-full object-contain";
const DETAIL_LIST_CLASS = "mx-4 mt-2.5 mb-3.5 flex min-w-0 flex-col gap-1.5";
const DETAIL_ROW_CLASS =
  "grid min-w-0 grid-cols-[76px_minmax(0,1fr)] items-center gap-2 max-md:grid-cols-[70px_minmax(0,1fr)]";
const DETAIL_LABEL_CLASS =
  "flex min-w-0 items-center gap-1.25 whitespace-nowrap text-xs text-muted-foreground [&_svg]:shrink-0";
const DETAIL_VALUE_CLASS =
  "min-w-0 truncate font-mono text-xs leading-normal text-muted-foreground";
const ICON_BTN_CLASS =
  "size-7.5! inline-flex items-center justify-center rounded-md! border border-input bg-card p-0! text-muted-foreground transition-[background-color,color,border-color,box-shadow] duration-150 hover:enabled:border-(--border-strong) hover:enabled:bg-muted hover:enabled:text-foreground hover:enabled:shadow-xs";

export function MediaProviderCards({
  config,
  presetMap,
  presetDisplayName,
  unconfiguredPresets,
  saving,
  testing,
  openCreateModal,
  openProviderModal,
  handleToggleProvider,
  handleDeleteProvider,
  handleTest,
}: {
  config: MediaGenerationDraft;
  presetMap: Map<MediaProviderName, MediaProviderPreset>;
  presetDisplayName: (preset: MediaProviderPreset) => string;
  unconfiguredPresets: MediaProviderPreset[];
  saving: boolean;
  testing: string | null;
  openCreateModal: (providerName?: MediaProviderName) => void;
  openProviderModal: (
    mode: ProviderModalMode,
    provider: MediaProviderDraft,
  ) => void;
  handleToggleProvider: (
    providerId: string,
    enabled: boolean,
  ) => void | Promise<void>;
  handleDeleteProvider: (provider: MediaProviderDraft) => void;
  handleTest: (
    provider: MediaProviderDraft,
    kind: "credentials" | "image" | "video" | "3d",
  ) => void | Promise<void>;
}) {
  const { t } = useTranslation();
  return (
    <>
      {config.providers.length === 0 && unconfiguredPresets.length === 0 ? (
        <Empty description={t("mediaGeneration.noProviders")} />
      ) : (
        <div className="grid min-w-0 grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-x-3 gap-y-4 *:min-w-0 max-sm:grid-cols-[minmax(0,1fr)] max-sm:gap-3">
          {config.providers.map((provider) => {
            const requiresKey = providerRequiresApiKey(
              provider.provider,
              presetMap.get(provider.provider),
            );
            const statusReady = !requiresKey || provider.api_key_set;
            const logo = providerLogo(provider.provider);
            return (
              <OctopCard
                key={provider.id}
                clickable
                onClick={() => openProviderModal("edit", provider)}
                style={{ opacity: provider.enabled ? 1 : 0.65 }}
              >
                <OctopCardHeader>
                  <OctopCardIcon style={{ background: "transparent" }}>
                    <img
                      src={logo}
                      alt={provider.display_name}
                      className={CATALOG_LOGO_CLASS}
                    />
                  </OctopCardIcon>
                  <OctopCardTitleBlock>
                    <OctopCardNameRow>
                      <OctopCardName>{provider.display_name}</OctopCardName>
                      <OctopCardState
                        style={
                          statusReady
                            ? {
                                color: "#52c41a",
                                background: "rgba(82, 196, 26, 0.12)",
                              }
                            : {
                                color: "#8c8c8c",
                                background: "rgba(140, 140, 140, 0.12)",
                              }
                        }
                      >
                        {t(
                          provider.api_key_set
                            ? "mediaGeneration.authorized"
                            : statusReady
                              ? "mediaGeneration.configured"
                              : "mediaGeneration.unauthorized",
                        )}
                      </OctopCardState>
                    </OctopCardNameRow>
                    <OctopCardId
                      value={provider.id}
                      label={t("mediaGeneration.routeId")}
                    />
                  </OctopCardTitleBlock>
                  <OctopCardHeaderActions
                    onClick={(event) => event.stopPropagation()}
                  >
                    <Switch
                      size="small"
                      checked={provider.enabled}
                      loading={saving}
                      onChange={(enabled) =>
                        void handleToggleProvider(provider.id, enabled)
                      }
                    />
                  </OctopCardHeaderActions>
                </OctopCardHeader>

                <div className={DETAIL_LIST_CLASS}>
                  <div className={DETAIL_ROW_CLASS}>
                    <span className={DETAIL_LABEL_CLASS}>Base URL</span>
                    <span
                      className={DETAIL_VALUE_CLASS}
                      title={provider.base_url}
                    >
                      {provider.base_url}
                    </span>
                  </div>
                  {provider.image_enabled && (
                    <div className={DETAIL_ROW_CLASS}>
                      <span className={DETAIL_LABEL_CLASS}>
                        <Images size={13} />
                        {t("mediaGeneration.image")}
                      </span>
                      <span
                        className={DETAIL_VALUE_CLASS}
                        title={provider.image_model}
                      >
                        {provider.image_model}
                      </span>
                    </div>
                  )}
                  {provider.video_enabled && (
                    <div className={DETAIL_ROW_CLASS}>
                      <span className={DETAIL_LABEL_CLASS}>
                        <Video size={13} />
                        {t("mediaGeneration.video")}
                      </span>
                      <span
                        className={DETAIL_VALUE_CLASS}
                        title={provider.video_model}
                      >
                        {provider.video_model}
                      </span>
                    </div>
                  )}
                  {provider.three_d_enabled && (
                    <div className={DETAIL_ROW_CLASS}>
                      <span className={DETAIL_LABEL_CLASS}>
                        <Box size={13} />
                        {t("mediaGeneration.threeD")}
                      </span>
                      <span
                        className={DETAIL_VALUE_CLASS}
                        title={provider.three_d_model}
                      >
                        {provider.three_d_model}
                      </span>
                    </div>
                  )}
                </div>

                <OctopCardFooter>
                  <OctopCardFooterStart>
                    <span className="text-xs whitespace-nowrap text-muted-foreground">
                      {t(
                        provider.enabled
                          ? "mediaGeneration.enabledStatus"
                          : "mediaGeneration.disabledStatus",
                      )}
                    </span>
                  </OctopCardFooterStart>
                  <OctopCardFooterRight>
                    <Tooltip title={t("mediaGeneration.testCredentials")}>
                      <Button
                        type="text"
                        size="small"
                        className={ICON_BTN_CLASS}
                        icon={<Zap size={14} />}
                        loading={testing === `${provider.id}:credentials`}
                        disabled={!statusReady}
                        onClick={(event) => {
                          event.stopPropagation();
                          void handleTest(provider, "credentials");
                        }}
                      />
                    </Tooltip>
                    <Tooltip title={t("mediaGeneration.editProvider")}>
                      <Button
                        type="text"
                        size="small"
                        className={ICON_BTN_CLASS}
                        icon={<Pencil size={14} />}
                        onClick={(event) => {
                          event.stopPropagation();
                          openProviderModal("edit", provider);
                        }}
                      />
                    </Tooltip>
                    <Tooltip title={t("common.delete")}>
                      <Button
                        danger
                        type="text"
                        size="small"
                        className={ICON_BTN_CLASS}
                        icon={<Trash2 size={14} />}
                        onClick={(event) => {
                          event.stopPropagation();
                          handleDeleteProvider(provider);
                        }}
                      />
                    </Tooltip>
                  </OctopCardFooterRight>
                </OctopCardFooter>
              </OctopCard>
            );
          })}

          {unconfiguredPresets.map((preset) => {
            const label = presetDisplayName(preset);
            const imageModels = Array.isArray(preset.image_models)
              ? preset.image_models
              : [];
            const videoModels = Array.isArray(preset.video_models)
              ? preset.video_models
              : [];
            const threeDModels = Array.isArray(preset.three_d_models)
              ? preset.three_d_models
              : [];
            return (
              <OctopCard
                key={`preset-${preset.provider}`}
                clickable
                onClick={() => openCreateModal(preset.provider)}
              >
                <OctopCardHeader>
                  <OctopCardIcon style={{ background: "transparent" }}>
                    <img
                      src={providerLogo(preset.provider)}
                      alt={label}
                      className={CATALOG_LOGO_CLASS}
                    />
                  </OctopCardIcon>
                  <OctopCardTitleBlock>
                    <OctopCardNameRow>
                      <OctopCardName>{label}</OctopCardName>
                      <OctopCardState
                        style={{
                          color: "#fa8c16",
                          background: "rgba(250, 140, 22, 0.12)",
                        }}
                      >
                        {t("mediaGeneration.notConfigured")}
                      </OctopCardState>
                    </OctopCardNameRow>
                    <OctopCardId
                      value={preset.provider}
                      label={t("mediaGeneration.providerType")}
                      copyable={false}
                    />
                  </OctopCardTitleBlock>
                  <OctopCardHeaderActions>
                    <OctopCardFlag>{t("mediaGeneration.preset")}</OctopCardFlag>
                  </OctopCardHeaderActions>
                </OctopCardHeader>
                <div className={DETAIL_LIST_CLASS}>
                  <div className={DETAIL_ROW_CLASS}>
                    <span className={DETAIL_LABEL_CLASS}>Base URL</span>
                    <span
                      className={DETAIL_VALUE_CLASS}
                      title={preset.base_url}
                    >
                      {preset.base_url}
                    </span>
                  </div>
                  <div className={DETAIL_ROW_CLASS}>
                    <span className={DETAIL_LABEL_CLASS}>
                      <Images size={13} />
                      {t("mediaGeneration.image")}
                    </span>
                    <span className={DETAIL_VALUE_CLASS} title={imageModels[0]}>
                      {imageModels[0]}
                    </span>
                  </div>
                  <div className={DETAIL_ROW_CLASS}>
                    <span className={DETAIL_LABEL_CLASS}>
                      <Video size={13} />
                      {t("mediaGeneration.video")}
                    </span>
                    <span
                      className={DETAIL_VALUE_CLASS}
                      title={
                        videoModels[0] ||
                        t("mediaGeneration.customModelCardValue")
                      }
                    >
                      {videoModels[0] ||
                        t("mediaGeneration.customModelCardValue")}
                    </span>
                  </div>
                  {threeDModels.length > 0 && (
                    <div className={DETAIL_ROW_CLASS}>
                      <span className={DETAIL_LABEL_CLASS}>
                        <Box size={13} />
                        {t("mediaGeneration.threeD")}
                      </span>
                      <span
                        className={DETAIL_VALUE_CLASS}
                        title={threeDModels[0]}
                      >
                        {threeDModels[0]}
                      </span>
                    </div>
                  )}
                </div>
                <OctopCardFooter>
                  <OctopCardFooterStart>
                    <OctopCardHint>
                      {t("mediaGeneration.setupProvider")}
                    </OctopCardHint>
                  </OctopCardFooterStart>
                </OctopCardFooter>
              </OctopCard>
            );
          })}
        </div>
      )}
    </>
  );
}
