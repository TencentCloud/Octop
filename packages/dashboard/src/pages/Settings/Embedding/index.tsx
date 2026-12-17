import { useState, useEffect, useCallback, useRef } from "react";
import { useTranslation } from "react-i18next";
import { App, Select, Input, Button, Radio, Spin, Progress, Alert } from "@/ui";

import { Download, CheckCircle, AlertCircle } from "lucide-react";
import { cn } from "@octop/ui";
import api from "../../../api";
import type { EmbeddingConfig } from "../../../api/types/embedding";
import { useEmbeddingDownloadWS } from "../../../hooks/useEmbeddingDownloadWS";
import {
  formatDuration,
  getDownloadSpeed,
  getDownloadTransferred,
} from "../../../utils/embeddingDownload";

const PAGE_CLASS = "mx-auto max-w-225 p-6 max-md:px-3 max-md:py-4";
const CARD_CLASS =
  "mb-6 rounded-lg border border-border bg-background p-6 transition-all duration-200 hover:border-input hover:shadow-md max-md:p-4";
const SECTION_TITLE_CLASS = "mt-0 mb-4 text-base font-semibold text-foreground";
const APPLIED_ITEM_CLASS =
  "flex flex-col gap-1.5 rounded-md border border-border bg-muted px-3.5 py-3";
const RADIO_OPTION_CLASS =
  "flex cursor-pointer items-start gap-3 rounded-md border border-border bg-muted px-4 py-3.5 transition-all duration-150 hover:border-primary hover:bg-accent";
const RADIO_CONTENT_CLASS =
  "flex flex-1 flex-col gap-1 transition-all duration-150 peer-checked:text-primary peer-checked:[&>span:first-child]:font-semibold peer-checked:[&>span:first-child]:text-primary";
const RADIO_LABEL_CLASS = "text-[15px] font-medium text-foreground";
const RADIO_DESC_CLASS = "text-[13px] leading-[1.4] text-muted-foreground";
const FORM_GROUP_CLASS = "mb-4 flex flex-col gap-2 last:mb-0";
const LABEL_CLASS = "text-sm font-medium text-foreground";
const INPUT_CLASS =
  "h-10 rounded-md text-sm focus:shadow-[0_0_0_2px_color-mix(in srgb, var(--ring) 25%, transparent)]";
const STATUS_BADGE_BASE =
  "inline-flex items-center rounded-xl px-2.5 py-1 text-xs font-medium";
const STATUS_BADGE_VARIANTS: Record<string, string> = {
  idle: "bg-muted text-muted-foreground",
  downloading: "bg-[rgba(59,130,246,0.1)] text-[#3b82f6]",
  loading: "bg-[rgba(245,158,11,0.12)] text-[#d97706]",
  done: "bg-[rgba(34,197,94,0.1)] text-[#22c55e]",
  failed: "bg-[rgba(239,68,68,0.1)] text-[#ef4444]",
};

export default function EmbeddingPage() {
  const { t } = useTranslation();
  const { modal, message } = App.useApp();

  // State management.
  const [config, setConfig] = useState<EmbeddingConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [applying, setApplying] = useState(false);
  const [presetModels, setPresetModels] = useState<string[]>([]);

  const { downloadState, refreshDownloadStatus } = useEmbeddingDownloadWS();
  const prevStatusRef = useRef<string | null>(null);

  // Load config and preset model list.
  useEffect(() => {
    const loadData = async () => {
      try {
        setLoading(true);
        const [cfg, models] = await Promise.all([
          api.getConfig(),
          api.getPresetModels(),
        ]);
        setConfig(cfg);
        setPresetModels(models);
      } catch (err) {
        message.error(t("embedding.loadError"));
        console.error(err);
      } finally {
        setLoading(false);
      }
    };
    loadData();
  }, [t]);

  // Handle download completion/failure notifications from status polling.
  useEffect(() => {
    if (!downloadState) return;

    const prev = prevStatusRef.current;
    const curr = downloadState.status;
    prevStatusRef.current = curr;

    if (prev === curr) return;

    if (curr === "done") {
      if (prev === "loading") {
        message.success(t("embedding.loadComplete"));
      } else if (prev === "downloading") {
        message.success(t("embedding.downloadComplete"));
      }
      api
        .getConfig()
        .then((cfg) => setConfig(cfg))
        .catch(console.error);
    } else if (curr === "failed") {
      const fallbackMessage =
        prev === "loading"
          ? t("embedding.loadFailed")
          : t("embedding.downloadFailed");
      message.error(downloadState.error || fallbackMessage);
    }
  }, [downloadState, t]);

  // Save config.
  const handleSaveConfig = useCallback(async () => {
    if (!config) return;
    try {
      setSaving(true);
      const updated = await api.updateConfig(config);
      setConfig(updated);
      message.success(t("common.saveSuccess"));
    } catch (err) {
      message.error(t("common.saveFailed"));
      console.error(err);
    } finally {
      setSaving(false);
    }
  }, [config, t]);

  const handleApplyConfig = useCallback(async () => {
    if (!config) return;
    try {
      setApplying(true);
      const updated = await api.applyConfig(config);
      setConfig(updated);
      const state = await refreshDownloadStatus();

      if (updated.provider === "local") {
        if (state?.status === "loading") {
          message.info(t("embedding.loadStarted"));
        } else if (state?.status === "downloading") {
          message.info(t("embedding.downloadStarted"));
        }
      } else {
        message.success(t("embedding.applySuccess"));
      }
    } catch (err) {
      message.error(t("common.saveFailed"));
      console.error(err);
    } finally {
      setApplying(false);
    }
  }, [config, refreshDownloadStatus, t]);

  const handleDisableVectorSearch = useCallback(() => {
    if (!config || config.provider === "none") return;
    modal.confirm({
      title: t("embedding.disableVectorConfirmTitle"),
      content: t("embedding.disableVectorConfirmDesc"),
      okText: t("common.disable"),
      cancelText: t("common.cancel"),
      okButtonProps: { danger: true },
      async onOk() {
        try {
          setApplying(true);
          const next = { ...config, provider: "none" as const };
          const updated = await api.applyConfig(next);
          setConfig(updated);
          message.success(t("embedding.disableVectorSuccess"));
          await refreshDownloadStatus();
        } catch (err) {
          message.error(t("common.saveFailed"));
          console.error(err);
        } finally {
          setApplying(false);
        }
      },
    });
  }, [config, refreshDownloadStatus, t]);

  // Trigger local model download; polling picks up backend status changes.
  const handleDownloadLocalModel = useCallback(async () => {
    try {
      await api.downloadLocalModel(config?.localModel || "");
      const state = await refreshDownloadStatus();
      if (state?.status === "loading") {
        message.info(t("embedding.loadStarted"));
      } else if (state?.status === "downloading") {
        message.info(t("embedding.downloadStarted"));
      }
    } catch (err) {
      message.error(t("embedding.downloadError"));
      console.error(err);
    }
  }, [config?.localModel, t, refreshDownloadStatus]);

  // Update a config field.
  const updateConfig = (field: keyof EmbeddingConfig, value: unknown) => {
    if (!config) return;
    setConfig({ ...config, [field]: value });
  };

  if (loading || !config) {
    return (
      <div className={PAGE_CLASS}>
        <Spin size="large" />
      </div>
    );
  }

  const isStatusBusy =
    downloadState?.status === "loading" ||
    downloadState?.status === "downloading";
  const appliedProvider = downloadState?.applied_provider ?? "none";
  const appliedModelName = downloadState?.applied_model_name || "-";
  const appliedStatus = (() => {
    if (!downloadState) return "idle";
    if (downloadState.applied_provider === "custom") {
      return downloadState.ready ? "done" : "failed";
    }
    if (downloadState.applied_provider === "none") {
      return "idle";
    }
    return downloadState.status;
  })();
  const appliedProviderLabel =
    appliedProvider === "local"
      ? t("embedding.modeLocal")
      : appliedProvider === "custom"
        ? t("embedding.modeCustom")
        : t("common.disabled");

  return (
    <div className={PAGE_CLASS}>
      <div className="mb-8 max-md:mb-5">
        <h2 className="mt-0 mb-2 text-2xl leading-[1.3] font-bold text-foreground max-md:text-[19px]">
          {t("embedding.title")}
        </h2>
        <p className="m-0 text-sm leading-normal text-muted-foreground">
          {t("embedding.description")}
        </p>
      </div>

      <Alert
        type="warning"
        showIcon
        message={t("embedding.vectorIndexWarning")}
        className="mb-6"
      />

      <div className="mb-6 rounded-lg border border-border bg-background px-6 py-5 max-md:p-4">
        <div className="mb-4 flex items-center justify-between gap-3">
          <h3 className={SECTION_TITLE_CLASS}>
            {t("embedding.currentApplied")}
          </h3>
          <span
            className={cn(
              STATUS_BADGE_BASE,
              STATUS_BADGE_VARIANTS[appliedStatus] ??
                STATUS_BADGE_VARIANTS.idle,
            )}
          >
            {appliedStatus === "loading"
              ? t("embedding.loading")
              : appliedStatus === "downloading"
                ? t("embedding.downloading")
                : appliedStatus === "done"
                  ? t("embedding.done")
                  : appliedStatus === "failed"
                    ? t("embedding.failed")
                    : t("embedding.idle")}
          </span>
        </div>
        <div className="grid grid-cols-2 gap-3 max-md:grid-cols-1">
          <div className={APPLIED_ITEM_CLASS}>
            <span className="text-xs text-muted-foreground">
              {t("embedding.provider")}
            </span>
            <span className="text-sm font-semibold wrap-break-word text-foreground">
              {appliedProviderLabel}
            </span>
          </div>
          <div className={APPLIED_ITEM_CLASS}>
            <span className="text-xs text-muted-foreground">
              {t("embedding.modelName")}
            </span>
            <span className="text-sm font-semibold wrap-break-word text-foreground">
              {appliedModelName}
            </span>
          </div>
        </div>
      </div>

      {/* Provider Radio Buttons */}
      <div className={CARD_CLASS}>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h3 className={cn(SECTION_TITLE_CLASS, "m-0 min-w-0 flex-1")}>
            {t("embedding.provider")}
          </h3>
          {config.provider !== "none" && (
            <Button
              danger
              type="default"
              onClick={handleDisableVectorSearch}
              disabled={saving || applying}
            >
              {t("embedding.disableVectorSearch")}
            </Button>
          )}
        </div>

        <Radio.Group
          orientation="vertical"
          name="provider"
          value={config.provider}
          onChange={(e) => updateConfig("provider", e.target.value)}
          className="gap-3"
        >
          {/* Option 1: None */}
          <Radio
            value="none"
            className={cn(
              RADIO_OPTION_CLASS,
              "w-full items-start [&>button]:mt-0.5 [&>label]:flex-1",
              config.provider === "none" && "border-primary bg-accent",
            )}
          >
            <div className={RADIO_CONTENT_CLASS}>
              <span
                className={cn(
                  RADIO_LABEL_CLASS,
                  config.provider === "none" && "font-semibold text-primary",
                )}
              >
                {t("common.disabled")}
              </span>
              <span className={RADIO_DESC_CLASS}>
                {t("embedding.modeNoneDesc")}
              </span>
            </div>
          </Radio>

          {/* Option 2: Local */}
          <Radio
            value="local"
            className={cn(
              RADIO_OPTION_CLASS,
              "w-full items-start [&>button]:mt-0.5 [&>label]:flex-1",
              config.provider === "local" && "border-primary bg-accent",
            )}
          >
            <div className={RADIO_CONTENT_CLASS}>
              <span
                className={cn(
                  RADIO_LABEL_CLASS,
                  config.provider === "local" && "font-semibold text-primary",
                )}
              >
                {t("embedding.modeLocal")}
              </span>
              <span className={RADIO_DESC_CLASS}>
                {t("embedding.modeLocalDesc")}
              </span>
            </div>
          </Radio>

          {/* Option 3: Custom */}
          <Radio
            value="custom"
            className={cn(
              RADIO_OPTION_CLASS,
              "w-full items-start [&>button]:mt-0.5 [&>label]:flex-1",
              config.provider === "custom" && "border-primary bg-accent",
            )}
          >
            <div className={RADIO_CONTENT_CLASS}>
              <span
                className={cn(
                  RADIO_LABEL_CLASS,
                  config.provider === "custom" && "font-semibold text-primary",
                )}
              >
                {t("embedding.modeCustom")}
              </span>
              <span className={RADIO_DESC_CLASS}>
                {t("embedding.modeCustomDesc")}
              </span>
            </div>
          </Radio>
        </Radio.Group>
      </div>

      {/* Local Mode Section */}
      {config.provider === "local" && (
        <div className={CARD_CLASS}>
          <h3 className={SECTION_TITLE_CLASS}>{t("embedding.localConfig")}</h3>

          <div className={FORM_GROUP_CLASS}>
            <label className={LABEL_CLASS}>{t("embedding.modelName")}</label>
            <Select
              value={config.localModel}
              onChange={(value) => updateConfig("localModel", value)}
              options={presetModels.map((model) => ({
                label: model,
                value: model,
              }))}
              placeholder={t("embedding.selectModel") || "Select a model"}
            />
            <span className="text-xs leading-[1.4] text-muted-foreground">
              {t("embedding.modelNameHint")}
            </span>
          </div>

          {/* Download status, shown only when polling state matches the selected localModel */}
          {downloadState &&
            (() => {
              const currentModel = config.localModel || "";
              const isActiveDownload =
                !!downloadState.model_name &&
                downloadState.model_name === currentModel;
              const displayStatus = isActiveDownload
                ? downloadState.status
                : "idle";
              return (
                <div className="mb-4 rounded-md border border-border bg-muted p-4">
                  <div className="mb-3 flex items-center justify-between">
                    <span className="text-sm font-medium text-foreground">
                      {t("embedding.downloadStatus")}
                    </span>
                    <span
                      className={cn(
                        STATUS_BADGE_BASE,
                        STATUS_BADGE_VARIANTS[displayStatus] ??
                          STATUS_BADGE_VARIANTS.idle,
                      )}
                    >
                      {displayStatus === "loading"
                        ? t("embedding.loading")
                        : displayStatus === "downloading"
                          ? t("embedding.downloading")
                          : displayStatus === "done"
                            ? t("embedding.done")
                            : displayStatus === "failed"
                              ? t("embedding.failed")
                              : t("embedding.idle")}
                    </span>
                  </div>

                  {displayStatus === "loading" && (
                    <div className="flex items-center gap-2 text-[13px] text-[#22c55e]">
                      <Spin size="small" />
                      <span>{t("embedding.loadStarted")}</span>
                    </div>
                  )}

                  {displayStatus === "downloading" && (
                    <>
                      <div className="mb-3">
                        <Progress
                          percent={Math.round(downloadState.progress * 100)}
                          status="active"
                        />
                      </div>
                      <div className="grid grid-cols-2 gap-x-3 gap-y-2 text-xs text-muted-foreground max-md:grid-cols-1">
                        <span>
                          {t("embedding.downloaded")}:{" "}
                          {getDownloadTransferred(downloadState)}
                        </span>
                        <span>
                          {t("embedding.speed")}:{" "}
                          {getDownloadSpeed(downloadState)}
                        </span>
                        <span>
                          {t("embedding.elapsed")}:{" "}
                          {formatDuration(downloadState.elapsed_seconds)}
                        </span>
                        <span>
                          {t("embedding.remaining")}:{" "}
                          {formatDuration(downloadState.eta_seconds)}
                        </span>
                      </div>
                    </>
                  )}

                  {displayStatus === "done" && (
                    <div className="flex items-center gap-2 text-[13px] text-[#22c55e]">
                      <CheckCircle size={16} />
                      <span>{t("embedding.ready")}</span>
                    </div>
                  )}

                  {displayStatus === "failed" && (
                    <div className="flex items-center gap-2 text-[13px] text-[#ef4444]">
                      <AlertCircle size={16} />
                      <span>
                        {downloadState.error || t("embedding.downloadFailed")}
                      </span>
                    </div>
                  )}
                </div>
              );
            })()}

          <Button
            type="primary"
            icon={<Download size={16} />}
            onClick={handleDownloadLocalModel}
            loading={isStatusBusy}
            disabled={isStatusBusy}
            className="h-10 w-full rounded-md text-sm"
          >
            {t("embedding.downloadModel")}
          </Button>
        </div>
      )}

      {/* Custom Mode Section */}
      {config.provider === "custom" && (
        <div className={CARD_CLASS}>
          <h3 className={SECTION_TITLE_CLASS}>{t("embedding.customConfig")}</h3>

          <div className={FORM_GROUP_CLASS}>
            <label className={LABEL_CLASS}>{t("embedding.apiKey")}</label>
            <Input.Password
              value={config.apiKey}
              onChange={(e) => updateConfig("apiKey", e.target.value)}
              placeholder="sk-xxx..."
              className={INPUT_CLASS}
            />
          </div>

          <div className={FORM_GROUP_CLASS}>
            <label className={LABEL_CLASS}>{t("embedding.baseUrl")}</label>
            <Input
              value={config.baseUrl}
              onChange={(e) => updateConfig("baseUrl", e.target.value)}
              placeholder="https://api.example.com/v1"
              className={INPUT_CLASS}
            />
          </div>

          <div className={FORM_GROUP_CLASS}>
            <label className={LABEL_CLASS}>{t("embedding.modelName")}</label>
            <Input
              value={config.modelName}
              onChange={(e) => updateConfig("modelName", e.target.value)}
              placeholder="text-embedding-3-small"
              className={INPUT_CLASS}
            />
          </div>

          <div className={FORM_GROUP_CLASS}>
            <label className={LABEL_CLASS}>{t("embedding.dimensions")}</label>
            <Input
              type="number"
              value={config.dimensions}
              onChange={(e) =>
                updateConfig("dimensions", parseInt(e.target.value) || 512)
              }
              min={1}
              className={INPUT_CLASS}
            />
          </div>
        </div>
      )}

      {/* Save Button */}
      <div className="mt-8 flex justify-end gap-3 border-t border-border pt-6 [&_button]:h-10 [&_button]:min-w-30 [&_button]:rounded-md [&_button]:text-sm max-md:mt-6 max-md:flex-col max-md:gap-2 max-md:pt-4 max-md:[&_button]:w-full">
        <Button
          onClick={handleSaveConfig}
          loading={saving}
          size="large"
          disabled={applying}
        >
          {t("common.save")}
        </Button>
        <Button
          type="primary"
          onClick={handleApplyConfig}
          loading={applying}
          size="large"
          disabled={saving}
        >
          {t("embedding.saveAndApply")}
        </Button>
      </div>
    </div>
  );
}
