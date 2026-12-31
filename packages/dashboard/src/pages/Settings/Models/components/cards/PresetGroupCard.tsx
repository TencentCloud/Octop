/**
 * PresetGroupCard — card for a multi-site brand (Kimi, MiniMax, Aliyun, …).
 *
 * Unconfigured: click opens site/variant picker, then PresetProviderModal.
 * Configured: segmented tabs switch between site-specific ProviderCards.
 */
import { useMemo, useState } from "react";
import {
  Card,
  Tag,
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  cn,
} from "@octop/ui";
import { useTranslation } from "react-i18next";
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
} from "@/components/OctopCard";
import type { ProviderPreset, ProviderRow } from "../../useProviders";
import {
  findConfiguredProvider,
  presetLogoId,
  presetVariantLabel,
  type PresetGroup,
} from "../../presetUtils";
import { ProviderCard } from "./ProviderCard";
import { PresetProviderModal } from "../modals/PresetProviderModal";
import { getProviderLogo, customProviderLogo } from "@/assets/providers";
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
  INFO_LABEL_CLASS,
  INFO_ROW_CLASS,
  INFO_VALUE_CLASS,
  PROVIDER_CARD_CLASS,
  PROVIDER_CARD_PRESET_CLASS,
  PROVIDER_CARD_PRESET_HOVER_CLASS,
  PROVIDER_LOGO_CLASS,
  STATUS_CONTAINER_CLASS,
  STATUS_DOT_CLASS,
  STATUS_DOT_INACTIVE_CLASS,
  STATUS_TEXT_CLASS,
  STATUS_TEXT_DISABLED_CLASS,
} from "../../modelStyles";

const SEG_BTN_CLASS =
  "cursor-pointer rounded-full border border-border bg-background px-3 py-1 text-xs text-muted-foreground transition-all duration-150 ease-in-out hover:border-input hover:text-foreground";
const SEG_BTN_ACTIVE_CLASS =
  "border-primary bg-primary/10 text-primary hover:border-primary hover:text-primary";

interface PresetGroupCardProps {
  group: PresetGroup;
  providers: ProviderRow[];
  onSaved: () => void | Promise<void>;
  isHover: boolean;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
  /** Expert-style catalog card. */
  catalog?: boolean;
}

function VariantPickerDrawer({
  group,
  providers,
  open,
  onClose,
  onSelect,
}: {
  group: PresetGroup;
  providers: ProviderRow[];
  open: boolean;
  onClose: () => void;
  onSelect: (preset: ProviderPreset) => void;
}) {
  const { t } = useTranslation();

  return (
    <Sheet
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
    >
      <SheetContent
        side="right"
        className="sm:max-w-none"
        style={{ width: 520, maxWidth: "100vw" }}
      >
        <SheetHeader className="shrink-0 border-b border-border pr-12">
          <SheetTitle className="min-w-0 truncate text-base leading-6">
            {t("models.selectVariant", { name: group.groupName })}
          </SheetTitle>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto p-4 text-sm">
          <div className="flex flex-col gap-2">
            {group.presets.map((preset) => {
              const configured = findConfiguredProvider(preset, providers);
              return (
                <div
                  key={preset.id}
                  className={cn(
                    "flex cursor-pointer flex-col gap-1 rounded-md border border-border px-3.5 py-3 transition-[border-color,background] duration-150 ease-in-out hover:border-primary hover:bg-primary/10",
                    configured &&
                      "cursor-not-allowed opacity-55 hover:border-border hover:bg-transparent",
                  )}
                  onClick={() => {
                    if (configured) return;
                    onClose();
                    onSelect(preset);
                  }}
                >
                  <span className="text-sm font-semibold text-foreground">
                    {presetVariantLabel(preset)}
                  </span>
                  <span className="text-xs break-all text-muted-foreground">
                    {preset.base_url}
                  </span>
                  {configured && (
                    <Tag color="success" style={{ marginLeft: 8 }}>
                      {t("models.configured")}
                    </Tag>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}

export function PresetGroupCard({
  group,
  providers,
  onSaved,
  isHover,
  onMouseEnter,
  onMouseLeave,
  catalog = false,
}: PresetGroupCardProps) {
  const { t } = useTranslation();
  const [variantPickerOpen, setVariantPickerOpen] = useState(false);
  const [setupPreset, setSetupPreset] = useState<ProviderPreset | null>(null);
  const [activeIdx, setActiveIdx] = useState(0);

  const configuredEntries = useMemo(
    () =>
      group.presets
        .map((preset) => ({
          preset,
          provider: findConfiguredProvider(preset, providers),
        }))
        .filter(
          (entry): entry is { preset: ProviderPreset; provider: ProviderRow } =>
            !!entry.provider,
        ),
    [group.presets, providers],
  );

  const logo =
    getProviderLogo(presetLogoId(group.presets[0])) ?? customProviderLogo;

  const variantDrawer = (
    <>
      <VariantPickerDrawer
        group={group}
        providers={providers}
        open={variantPickerOpen}
        onClose={() => setVariantPickerOpen(false)}
        onSelect={setSetupPreset}
      />
      {setupPreset && (
        <PresetProviderModal
          preset={setupPreset}
          open={!!setupPreset}
          onClose={() => setSetupPreset(null)}
          onSaved={onSaved}
        />
      )}
    </>
  );

  if (configuredEntries.length > 0) {
    const activeEntry = configuredEntries[activeIdx] ?? configuredEntries[0];
    return (
      <div className="flex flex-col gap-2.5 p-3 rounded-xl border border-border bg-muted">
        <div className="flex items-center gap-2 px-1">
          {logo && (
            <img
              src={logo}
              alt={group.groupName}
              className={PROVIDER_LOGO_CLASS}
            />
          )}
          <span className="text-sm font-semibold text-foreground">
            {group.groupName}
          </span>
          <Tag color="default" style={{ fontSize: 12, marginLeft: "auto" }}>
            {configuredEntries.length}/{group.presets.length}
          </Tag>
        </div>
        {configuredEntries.length > 1 && (
          <div className="flex flex-wrap gap-1.5 px-1">
            {configuredEntries.map((entry, idx) => (
              <button
                key={entry.preset.id}
                type="button"
                className={cn(
                  SEG_BTN_CLASS,
                  idx === activeIdx && SEG_BTN_ACTIVE_CLASS,
                )}
                onClick={() => setActiveIdx(idx)}
              >
                {presetVariantLabel(entry.preset)}
              </button>
            ))}
          </div>
        )}
        <ProviderCard
          catalog={catalog}
          provider={activeEntry.provider}
          logoId={presetLogoId(activeEntry.preset)}
          onSaved={onSaved}
          isHover={isHover}
          onMouseEnter={onMouseEnter}
          onMouseLeave={onMouseLeave}
          apiPrefix="/admin/providers"
        />
        <div className="flex justify-end px-0.5">
          <button
            type="button"
            className="cursor-pointer border-none bg-transparent p-0 text-xs text-primary transition-opacity duration-150 hover:opacity-75"
            onClick={() => setVariantPickerOpen(true)}
          >
            {t("models.addSiteVariant")}
          </button>
        </div>
        {variantDrawer}
      </div>
    );
  }

  if (catalog) {
    return (
      <>
        <OctopCard
          clickable
          onMouseEnter={onMouseEnter}
          onMouseLeave={onMouseLeave}
          onClick={() => setVariantPickerOpen(true)}
        >
          <OctopCardHeader centered>
            <OctopCardIcon style={{ background: "transparent" }}>
              <img
                src={logo}
                alt={group.groupName}
                className={CATALOG_LOGO_CLASS}
              />
            </OctopCardIcon>
            <OctopCardTitleBlock>
              <OctopCardNameRow>
                <OctopCardName>{group.groupName}</OctopCardName>
                <OctopCardState>
                  {t("models.presetNotConfigured")}
                </OctopCardState>
              </OctopCardNameRow>
            </OctopCardTitleBlock>
          </OctopCardHeader>
          <div className={CATALOG_FACTS_CLASS}>
            <div className={INFO_ROW_CLASS}>
              <span className={INFO_LABEL_CLASS}>
                {group.presets[0]?.protocol}
              </span>
            </div>
            <div className={INFO_ROW_CLASS}>
              <span className={INFO_LABEL_CLASS}>{t("models.sites")}:</span>
              <span className={INFO_VALUE_CLASS}>
                {t("models.sitesCount", { count: group.presets.length })}
              </span>
            </div>
            <div className={INFO_ROW_CLASS}>
              <span className={INFO_LABEL_CLASS}>{t("models.model")}:</span>
              <span className={INFO_VALUE_CLASS}>
                {t("models.chooseSiteFirst")}
              </span>
            </div>
          </div>
          <OctopCardFooter>
            <OctopCardFooterStart>
              <OctopCardHint>
                {t("models.setupPreset", { name: group.groupName })}
              </OctopCardHint>
            </OctopCardFooterStart>
          </OctopCardFooter>
        </OctopCard>
        {variantDrawer}
      </>
    );
  }

  return (
    <>
      <Card
        hoverable
        onMouseEnter={onMouseEnter}
        onMouseLeave={onMouseLeave}
        onClick={() => setVariantPickerOpen(true)}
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
                  alt={group.groupName}
                  className={PROVIDER_LOGO_CLASS}
                />
              )}
              {group.groupName}
            </span>
            <div className={STATUS_CONTAINER_CLASS}>
              <span
                className={cn(STATUS_DOT_CLASS, STATUS_DOT_INACTIVE_CLASS)}
              />
              <span
                className={cn(STATUS_TEXT_CLASS, STATUS_TEXT_DISABLED_CLASS)}
              >
                {t("models.presetNotConfigured")}
              </span>
            </div>
          </div>

          <div className={CARD_INFO_CLASS}>
            <div className={INFO_ROW_CLASS}>
              <span className={INFO_LABEL_CLASS}>{t("models.sites")}:</span>
              <span className={INFO_VALUE_CLASS}>
                {t("models.sitesCount", { count: group.presets.length })}
              </span>
            </div>
            <div className={INFO_ROW_CLASS}>
              <span className={INFO_LABEL_CLASS}>{t("models.model")}:</span>
              <span className={INFO_VALUE_CLASS}>
                {t("models.chooseSiteFirst")}
              </span>
            </div>
          </div>
        </div>

        <div className={CARD_ACTIONS_CLASS}>
          <div className={CARD_ACTIONS_LEFT_CLASS}>
            <Tag color="default" style={{ fontSize: 12 }}>
              {group.presets[0]?.protocol}
            </Tag>
          </div>
          <div className={CARD_ACTIONS_RIGHT_CLASS}>
            <span style={{ fontSize: 12, color: "var(--muted-foreground)" }}>
              {t("models.setupPreset", { name: group.groupName })}
            </span>
          </div>
        </div>
      </Card>
      {variantDrawer}
    </>
  );
}
