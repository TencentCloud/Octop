/**
 * LocalServiceCard — always-on card for Ollama / ONNX local runtimes.
 *
 * No "create/setup" CTA. One service switch controls whether the runtime is on.
 * Opening settings auto-provisions the provider row when missing, then opens config.
 */
import { useEffect, useState } from "react";
import { Button, Card, Switch, Tag, Tooltip } from "@/ui";
import { message } from "@/utils/message";
import { Pencil } from "lucide-react";
import { useTranslation } from "react-i18next";
import { cn } from "@octop/ui";
import { request } from "../../../../../api/request";
import { ollamaModelApi } from "../../../../../api/modules/ollamaModel";
import { onnxModelApi } from "../../../../../api/modules/onnxModel";
import {
  getProviderLogo,
  customProviderLogo,
} from "../../../../../assets/providers";
import {
  OctopCard,
  OctopCardFooter,
  OctopCardFooterRight,
  OctopCardHeader,
  OctopCardHeaderActions,
  OctopCardIcon,
  OctopCardIconBtn,
  OctopCardName,
  OctopCardNameRow,
  OctopCardState,
  OctopCardTitleBlock,
} from "../../../../../components/OctopCard";
import type {
  ProviderModel,
  ProviderPreset,
  ProviderRow,
} from "../../useProviders";
import { presetLogoId } from "../../presetUtils";
import { ProviderConfigModal } from "../modals/ProviderConfigModal";
import {
  CARD_ACTION_BTN_CLASS,
  CARD_ACTIONS_CLASS,
  CARD_ACTIONS_LEFT_CLASS,
  CARD_ACTIONS_RIGHT_CLASS,
  CARD_ACTIONS_STATUS_CLASS,
  CARD_CONTENT_CLASS,
  CARD_HEADER_CLASS,
  CARD_INFO_CLASS,
  CARD_NAME_CLASS,
  CATALOG_FACTS_CLASS,
  CATALOG_LOGO_CLASS,
  INFO_EMPTY_CLASS,
  INFO_LABEL_CLASS,
  INFO_LABEL_MODELS_CLASS,
  INFO_ROW_CLASS,
  INFO_ROW_MODELS_CLASS,
  INFO_VALUE_CLASS,
  PROVIDER_CARD_CLASS,
  PROVIDER_CARD_ENABLED_CLASS,
  PROVIDER_CARD_ENABLED_HOVER_CLASS,
  PROVIDER_CARD_HOVER_CLASS,
  PROVIDER_CARD_NORMAL_CLASS,
  PROVIDER_LOGO_CLASS,
  STATUS_CONTAINER_CLASS,
  STATUS_DOT_ACTIVE_CLASS,
  STATUS_DOT_CLASS,
  STATUS_DOT_CONFIGURED_CLASS,
  STATUS_DOT_INACTIVE_CLASS,
  STATUS_TEXT_CLASS,
  STATUS_TEXT_CONFIGURED_CLASS,
  STATUS_TEXT_DISABLED_CLASS,
  STATUS_TEXT_ENABLED_CLASS,
} from "../../modelStyles";

interface LocalServiceCardProps {
  preset: ProviderPreset;
  provider: ProviderRow | null;
  onSaved: () => void | Promise<void>;
  isHover: boolean;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
  /** Expert-style catalog card. Chat models keep the existing card. */
  catalog?: boolean;
}

function presetModelsToRows(preset: ProviderPreset): ProviderModel[] {
  return preset.models.map((m) => ({
    id: m.id,
    name: m.name,
    enabled: false,
    embedding: preset.id === "onnx" ? true : undefined,
    task: preset.id === "onnx" ? "embedding" : undefined,
    input: m.input?.length ? m.input : ["text"],
    thinking: null,
  }));
}

export function LocalServiceCard({
  preset,
  provider,
  onSaved,
  isHover,
  onMouseEnter,
  onMouseLeave,
  catalog = false,
}: LocalServiceCardProps) {
  const { t } = useTranslation();
  const isOnnx = preset.id === "onnx";
  const [serviceEnabled, setServiceEnabled] = useState(false);
  const [serviceRunning, setServiceRunning] = useState(false);
  const [serviceBusy, setServiceBusy] = useState(false);
  const [depsAvailable, setDepsAvailable] = useState(true);
  const [depsInstallFailed, setDepsInstallFailed] = useState(false);
  const [ensuring, setEnsuring] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [row, setRow] = useState<ProviderRow | null>(provider);

  useEffect(() => {
    setRow(provider);
  }, [provider]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        if (isOnnx) {
          const st = await onnxModelApi.getStatus();
          if (!cancelled) {
            setServiceEnabled(st.enabled);
            setServiceRunning(st.ready || st.enabled);
            setDepsAvailable(st.deps_available !== false);
            setDepsInstallFailed(false);
          }
        } else {
          const st = await ollamaModelApi.getService();
          if (!cancelled) {
            setServiceEnabled(st.enabled);
            setServiceRunning(st.running);
            setDepsAvailable(true);
            setDepsInstallFailed(false);
          }
        }
      } catch {
        if (!cancelled) {
          setServiceEnabled(false);
          setServiceRunning(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isOnnx, provider?.id]);

  const ensureProvider = async (): Promise<ProviderRow> => {
    if (row) return row;
    setEnsuring(true);
    try {
      const created = await request<ProviderRow>("/admin/providers", {
        method: "POST",
        body: JSON.stringify({
          name: preset.name,
          kind: preset.protocol,
          base_url: preset.base_url || null,
          api_key: preset.id,
          models: presetModelsToRows(preset),
          enabled: false,
          ...(isOnnx ? { purpose: "embedding" as const } : {}),
        }),
      });
      setRow(created);
      await onSaved();
      return created;
    } finally {
      setEnsuring(false);
    }
  };

  const handleServiceToggle = async (next: boolean) => {
    setServiceBusy(true);
    try {
      const ensured = await ensureProvider();
      if (isOnnx) {
        const st = await onnxModelApi.setService(next);
        setServiceEnabled(st.enabled);
        setServiceRunning(st.ready || st.enabled);
        setDepsAvailable(st.deps_available !== false);
        setDepsInstallFailed(false);
      } else {
        const st = await ollamaModelApi.setService(next);
        setServiceEnabled(st.enabled);
        setServiceRunning(st.running);
      }
      await request(`/admin/providers/${ensured.id}`, {
        method: "PATCH",
        body: JSON.stringify({ enabled: next }),
      });
      await onSaved();
      message.success(
        next
          ? t("models.localServiceStarted")
          : t("models.localServiceStopped"),
      );
    } catch (err) {
      if (isOnnx && next) {
        setDepsInstallFailed(true);
        setDepsAvailable(false);
      }
      message.error(
        err instanceof Error
          ? err.message
          : t("models.localServiceToggleFailed"),
      );
    } finally {
      setServiceBusy(false);
    }
  };

  const handleOpenSettings = async (e?: React.MouseEvent) => {
    e?.stopPropagation();
    try {
      await ensureProvider();
      setModalOpen(true);
    } catch (err) {
      message.error(
        err instanceof Error ? err.message : t("models.createFailedSimple"),
      );
    }
  };

  const logo = getProviderLogo(presetLogoId(preset)) ?? customProviderLogo;
  const models = row?.models ?? preset.models;
  const baseUrl = row?.base_url ?? preset.base_url;

  const serviceLabel = serviceRunning
    ? t("models.localServiceRunning")
    : serviceEnabled
    ? t("models.localServiceOn")
    : t("models.localServiceOff");
  const serviceTone = serviceRunning
    ? "success"
    : serviceEnabled
    ? "info"
    : "neutral";

  if (catalog) {
    return (
      <>
        <OctopCard
          clickable
          onMouseEnter={onMouseEnter}
          onMouseLeave={onMouseLeave}
          onClick={() => void handleOpenSettings()}
        >
          <OctopCardHeader>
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
                <OctopCardState tone={serviceTone}>
                  {serviceLabel}
                </OctopCardState>
                {isOnnx ? (
                  <OctopCardState>{t("models.laneLocal")}</OctopCardState>
                ) : null}
              </OctopCardNameRow>
            </OctopCardTitleBlock>
            <OctopCardHeaderActions
              onClick={(event) => event.stopPropagation()}
            >
              <Tooltip title={t("models.localServiceHint")}>
                <Switch
                  size="small"
                  checked={serviceEnabled}
                  loading={serviceBusy || ensuring}
                  onChange={(c) => void handleServiceToggle(c)}
                />
              </Tooltip>
            </OctopCardHeaderActions>
          </OctopCardHeader>
          <div className={CATALOG_FACTS_CLASS}>
            {!isOnnx && (
              <div className={INFO_ROW_CLASS}>
                <span className={INFO_LABEL_CLASS}>Base URL:</span>
                {baseUrl ? (
                  <span className={INFO_VALUE_CLASS} title={baseUrl}>
                    {baseUrl}
                  </span>
                ) : (
                  <span className={INFO_EMPTY_CLASS}>
                    {t("models.localRuntime")}
                  </span>
                )}
              </div>
            )}
            <div className={INFO_ROW_MODELS_CLASS}>
              <span className={INFO_LABEL_MODELS_CLASS}>
                {t("models.model")}:
              </span>
              <span className={INFO_VALUE_CLASS}>
                {models.length > 0
                  ? t("models.modelsCount", { count: models.length })
                  : t("models.noModels")}
              </span>
            </div>
            {isOnnx && !depsAvailable ? (
              <div className={INFO_ROW_CLASS}>
                <span
                  className={INFO_EMPTY_CLASS}
                  style={{ whiteSpace: "normal" }}
                >
                  {depsInstallFailed
                    ? t("models.onnxDepsInstallFailed")
                    : t("models.onnxDepsPending")}
                </span>
              </div>
            ) : null}
          </div>
          <OctopCardFooter>
            <OctopCardFooterRight>
              <Tooltip title={t("models.settings")}>
                <OctopCardIconBtn
                  aria-label={t("models.settings")}
                  disabled={ensuring}
                  onClick={(event) => {
                    event.stopPropagation();
                    void handleOpenSettings(event);
                  }}
                >
                  <Pencil size={14} />
                </OctopCardIconBtn>
              </Tooltip>
            </OctopCardFooterRight>
          </OctopCardFooter>
        </OctopCard>
        {row && (
          <ProviderConfigModal
            provider={row}
            open={modalOpen}
            onClose={() => setModalOpen(false)}
            onSaved={async () => {
              await onSaved();
            }}
            apiPrefix="/admin/providers"
          />
        )}
      </>
    );
  }

  return (
    <>
      <Card
        hoverable
        onMouseEnter={onMouseEnter}
        onMouseLeave={onMouseLeave}
        onClick={() => void handleOpenSettings()}
        className={cn(
          PROVIDER_CARD_CLASS,
          serviceEnabled
            ? PROVIDER_CARD_ENABLED_CLASS
            : PROVIDER_CARD_NORMAL_CLASS,
          isHover &&
            (serviceEnabled
              ? PROVIDER_CARD_ENABLED_HOVER_CLASS
              : PROVIDER_CARD_HOVER_CLASS),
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
              <span title={preset.name}>{preset.name}</span>
              {isOnnx ? (
                <Tag className="!m-0 !ml-1.5 !rounded-[3px] !px-[5px] !py-0 align-middle !text-[10px] !leading-4 font-medium">
                  {t("models.laneLocal")}
                </Tag>
              ) : null}
            </span>
            <div className={STATUS_CONTAINER_CLASS}>
              <span
                className={cn(
                  STATUS_DOT_CLASS,
                  serviceRunning
                    ? STATUS_DOT_ACTIVE_CLASS
                    : serviceEnabled
                    ? STATUS_DOT_CONFIGURED_CLASS
                    : STATUS_DOT_INACTIVE_CLASS,
                )}
              />
              <span
                className={cn(
                  STATUS_TEXT_CLASS,
                  serviceRunning
                    ? STATUS_TEXT_ENABLED_CLASS
                    : serviceEnabled
                    ? STATUS_TEXT_CONFIGURED_CLASS
                    : STATUS_TEXT_DISABLED_CLASS,
                )}
              >
                {serviceRunning
                  ? t("models.localServiceRunning")
                  : serviceEnabled
                  ? t("models.localServiceOn")
                  : t("models.localServiceOff")}
              </span>
            </div>
          </div>

          <div className={CARD_INFO_CLASS}>
            {!isOnnx && (
              <div className={INFO_ROW_CLASS}>
                <span className={INFO_LABEL_CLASS}>Base URL:</span>
                {baseUrl ? (
                  <span className={INFO_VALUE_CLASS} title={baseUrl}>
                    {baseUrl}
                  </span>
                ) : (
                  <span className={INFO_EMPTY_CLASS}>
                    {t("models.localRuntime")}
                  </span>
                )}
              </div>
            )}
            <div className={INFO_ROW_MODELS_CLASS}>
              <span className={INFO_LABEL_MODELS_CLASS}>
                {t("models.model")}:
              </span>
              <span className={INFO_VALUE_CLASS}>
                {models.length > 0
                  ? t("models.modelsCount", { count: models.length })
                  : t("models.noModels")}
              </span>
            </div>
            {isOnnx && !depsAvailable && (
              <div className={INFO_ROW_CLASS}>
                <span
                  className={INFO_EMPTY_CLASS}
                  style={{ whiteSpace: "normal", lineHeight: 1.4 }}
                >
                  {depsInstallFailed
                    ? t("models.onnxDepsInstallFailed")
                    : t("models.onnxDepsPending")}
                </span>
              </div>
            )}
          </div>
        </div>

        <div className={CARD_ACTIONS_CLASS}>
          <div className={CARD_ACTIONS_LEFT_CLASS}>
            <Tooltip title={t("models.localServiceHint")}>
              <Switch
                size="small"
                checked={serviceEnabled}
                loading={serviceBusy || ensuring}
                onChange={(c) => void handleServiceToggle(c)}
                onClick={(_, e) => e.stopPropagation()}
              />
            </Tooltip>
            <span className={CARD_ACTIONS_STATUS_CLASS}>
              {t("models.localServiceLabel")}
            </span>
          </div>
          <div className={CARD_ACTIONS_RIGHT_CLASS}>
            <Tooltip title={t("models.settings")}>
              <Button
                type="text"
                size="small"
                loading={ensuring}
                onClick={(e) => {
                  e.stopPropagation();
                  void handleOpenSettings(e);
                }}
                className={CARD_ACTION_BTN_CLASS}
                icon={<Pencil size={14} />}
              />
            </Tooltip>
          </div>
        </div>
      </Card>

      {row && (
        <ProviderConfigModal
          provider={row}
          open={modalOpen}
          onClose={() => setModalOpen(false)}
          onSaved={async () => {
            await onSaved();
          }}
          apiPrefix="/admin/providers"
        />
      )}
    </>
  );
}
