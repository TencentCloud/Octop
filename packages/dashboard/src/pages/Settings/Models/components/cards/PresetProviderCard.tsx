/**
 * PresetProviderCard — card for a built-in preset provider.
 *
 * Local runtimes (Ollama / ONNX): always LocalServiceCard, no create CTA.
 * Only Ollama exposes a service switch.
 * Cloud presets:
 *  - Not configured → gray card; click opens PresetProviderModal
 *  - Configured → ProviderCard
 */
import { useState } from "react";
import { Card, Tag } from "@/ui";
import { useTranslation } from "react-i18next";
import { cn } from "@octop/ui";
import {
  OctopCard,
  OctopCardFooter,
  OctopCardFooterStart,
  OctopCardHeader,
  OctopCardHint,
  OctopCardIcon,
  OctopCardName,
  OctopCardNameRow,
  OctopCardState,
  OctopCardTitleBlock,
} from "../../../../../components/OctopCard";
import type { ProviderRow, ProviderPreset } from "../../useProviders";
import {
  findConfiguredProvider,
  isLocalPreset,
  presetLogoId,
} from "../../presetUtils";
import { ProviderCard } from "./ProviderCard";
import { LocalServiceCard } from "./LocalServiceCard";
import { PresetProviderModal } from "../modals/PresetProviderModal";
import {
  getProviderLogo,
  customProviderLogo,
} from "../../../../../assets/providers";
import {
  CARD_ACTIONS_CLASS,
  CARD_ACTIONS_LEFT_CLASS,
  CARD_ACTIONS_RIGHT_CLASS,
  CARD_CONTENT_CLASS,
  CARD_HEADER_CLASS,
  CARD_INFO_CLASS,
  CARD_NAME_CLASS,
  CATALOG_FACTS_CLASS,
  CATALOG_LOGO_CLASS,
  INFO_EMPTY_CLASS,
  INFO_LABEL_CLASS,
  INFO_ROW_CLASS,
  INFO_VALUE_CLASS,
  PROVIDER_CARD_CLASS,
  PROVIDER_CARD_PRESET_CLASS,
  PROVIDER_CARD_PRESET_HOVER_CLASS,
  PROVIDER_LOGO_CLASS,
} from "../../modelStyles";

interface PresetProviderCardProps {
  preset: ProviderPreset;
  /** All configured providers so we can detect if this preset is already set up. */
  providers: ProviderRow[];
  onSaved: () => void | Promise<void>;
  isHover: boolean;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
  /** Expert-style catalog card. Chat models keep the existing card. */
  catalog?: boolean;
}

export function PresetProviderCard({
  preset,
  providers,
  onSaved,
  isHover,
  onMouseEnter,
  onMouseLeave,
  catalog = false,
}: PresetProviderCardProps) {
  const { t } = useTranslation();
  const [modalOpen, setModalOpen] = useState(false);

  const configured = findConfiguredProvider(preset, providers);
  const logo = getProviderLogo(presetLogoId(preset)) ?? customProviderLogo;

  if (isLocalPreset(preset)) {
    return (
      <LocalServiceCard
        preset={preset}
        provider={configured ?? null}
        onSaved={onSaved}
        isHover={isHover}
        onMouseEnter={onMouseEnter}
        onMouseLeave={onMouseLeave}
        catalog={catalog}
      />
    );
  }

  if (configured) {
    return (
      <ProviderCard
        provider={configured}
        onSaved={onSaved}
        isHover={isHover}
        onMouseEnter={onMouseEnter}
        onMouseLeave={onMouseLeave}
        apiPrefix="/admin/providers"
        catalog={catalog}
      />
    );
  }

  if (catalog) {
    return (
      <>
        <OctopCard
          clickable
          onMouseEnter={onMouseEnter}
          onMouseLeave={onMouseLeave}
          onClick={() => setModalOpen(true)}
        >
          <OctopCardHeader centered>
            <OctopCardIcon style={{ background: "transparent" }}>
              <img
                src={logo}
                alt={preset.name}
                className={CATALOG_LOGO_CLASS}
              />
            </OctopCardIcon>
            <OctopCardTitleBlock>
              <OctopCardNameRow>
                <OctopCardName>{preset.name}</OctopCardName>
                <OctopCardState
                  style={{
                    color: "#fa8c16",
                    background: "rgba(250, 140, 22, 0.12)",
                  }}
                >
                  {t("models.presetPendingSetup")}
                </OctopCardState>
              </OctopCardNameRow>
            </OctopCardTitleBlock>
          </OctopCardHeader>
          <div className={CATALOG_FACTS_CLASS}>
            <div className={INFO_ROW_CLASS}>
              <span className={INFO_LABEL_CLASS}>{preset.protocol}</span>
            </div>
            <div className={INFO_ROW_CLASS}>
              <span className={INFO_LABEL_CLASS}>Base URL:</span>
              {preset.base_url ? (
                <span className={INFO_VALUE_CLASS} title={preset.base_url}>
                  {preset.base_url}
                </span>
              ) : (
                <span className={INFO_EMPTY_CLASS}>{t("models.notSet")}</span>
              )}
            </div>
            <div className={INFO_ROW_CLASS}>
              <span className={INFO_LABEL_CLASS}>{t("models.model")}:</span>
              <span className={INFO_VALUE_CLASS}>
                {preset.models.length > 0
                  ? t("models.modelsCount", { count: preset.models.length })
                  : t("models.noModels")}
              </span>
            </div>
          </div>
          <OctopCardFooter>
            <OctopCardFooterStart>
              <OctopCardHint>
                {t("models.clickToSetupPreset", { name: preset.name })}
              </OctopCardHint>
            </OctopCardFooterStart>
          </OctopCardFooter>
        </OctopCard>
        <PresetProviderModal
          preset={preset}
          open={modalOpen}
          onClose={() => setModalOpen(false)}
          onSaved={onSaved}
        />
      </>
    );
  }

  return (
    <>
      <Card
        hoverable
        onMouseEnter={onMouseEnter}
        onMouseLeave={onMouseLeave}
        onClick={() => setModalOpen(true)}
        className={cn(
          PROVIDER_CARD_CLASS,
          PROVIDER_CARD_PRESET_CLASS,
          isHover && PROVIDER_CARD_PRESET_HOVER_CLASS,
        )}
        classNames={{ body: "flex flex-col" }}
      >
        <div className={CARD_CONTENT_CLASS}>
          <div className={CARD_HEADER_CLASS}>
            <span className={CARD_NAME_CLASS}>
              {logo && (
                <img
                  src={logo}
                  alt={preset.name}
                  className={PROVIDER_LOGO_CLASS}
                />
              )}
              {preset.name}
            </span>
            <Tag className="!m-0 !rounded !border !border-[var(--border)] !bg-[var(--muted)] !text-[11px] !leading-[18px] !text-[var(--muted-foreground)]">
              {t("models.presetPendingSetup")}
            </Tag>
          </div>

          <div className={CARD_INFO_CLASS}>
            <div className={INFO_ROW_CLASS}>
              <span className={INFO_LABEL_CLASS}>Base URL:</span>
              {preset.base_url ? (
                <span className={INFO_VALUE_CLASS} title={preset.base_url}>
                  {preset.base_url}
                </span>
              ) : (
                <span className={INFO_EMPTY_CLASS}>{t("models.notSet")}</span>
              )}
            </div>
            <div className={INFO_ROW_CLASS}>
              <span className={INFO_LABEL_CLASS}>{t("models.model")}:</span>
              <span className={INFO_VALUE_CLASS}>
                {preset.models.length > 0
                  ? t("models.modelsCount", { count: preset.models.length })
                  : t("models.noModels")}
              </span>
            </div>
          </div>
        </div>

        <div className={CARD_ACTIONS_CLASS}>
          <div className={CARD_ACTIONS_LEFT_CLASS}>
            <Tag color="default" style={{ fontSize: 11 }}>
              {preset.protocol}
            </Tag>
          </div>
          <div className={CARD_ACTIONS_RIGHT_CLASS}>
            <span style={{ fontSize: 12, color: "var(--muted-foreground)" }}>
              {t("models.setupPreset", { name: preset.name })}
            </span>
          </div>
        </div>
      </Card>

      <PresetProviderModal
        preset={preset}
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        onSaved={onSaved}
      />
    </>
  );
}
