import { useState, useEffect, useCallback, useRef } from "react";
import { useTranslation } from "react-i18next";
import { App, Select, Input, Button, Spin, Progress, Alert } from "@/ui";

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
import { MEMORY_COLOR_VARS } from "./memoryStyles";

const CARD_CLASS =
  "mb-4 rounded-lg border border-border bg-background p-6 transition-all duration-200 hover:border-input hover:shadow-md max-md:p-4";
const SECTION_TITLE_CLASS =
  "m-0 mb-4 text-[15px] font-semibold text-foreground";
const RADIO_OPTION_CLASS =
  "flex cursor-pointer items-start gap-3 rounded-md border border-border bg-muted px-4 py-3 transition-all duration-150 hover:border-primary hover:bg-accent";
const RADIO_SELECTED_CLASS =
  "!border-[var(--primary)] !bg-[var(--accent)]";
const RADIO_CONTENT_CLASS = "flex flex-1 flex-col gap-[3px]";
const RADIO_LABEL_CLASS =
  "text-sm font-medium text-foreground";
const RADIO_DESC_CLASS =
  "text-[13px] leading-[1.4] text-muted-foreground";
const FORM_GROUP_CLASS = "mb-4 flex flex-col gap-1.5 last:mb-0";
const LABEL_CLASS = "text-sm font-medium text-foreground";
const INPUT_CLASS =
  "h-[38px] rounded-md text-sm focus:shadow-[0_0_0_2px_color-mix(in srgb, var(--ring) 25%, transparent)]";
const HINT_CLASS = "text-xs leading-[1.4] text-muted-foreground";
const DOWNLOAD_STATUS_CLASS =
  "mb-3.5 rounded-md border border-border bg-muted px-4 py-3.5";
const STATUS_HEADER_CLASS = "mb-2.5 flex items-center justify-between";
const STATUS_LABEL_CLASS =
  "text-[13px] font-medium text-foreground";
const STATUS_BADGE_BASE =
  "inline-flex items-center rounded-xl px-2.5 py-[3px] text-xs font-medium";
const STATUS_BADGE_VARIANTS: Record<string, string> = {
  idle: "bg-muted text-muted-foreground",
  downloading: "bg-[var(--mem-wash)] text-[var(--mem-accent)]",
  loading: "bg-[var(--mem-warn-bg)] text-[var(--mem-warn)]",
  done: "bg-[var(--mem-canvas)] text-[var(--mem-muted)]",
  failed: "bg-destructive/10 text-[var(--mem-danger)]",
};
const STATUS_SUCCESS_CLASS =
  "flex items-center gap-1.5 text-[13px] text-[var(--mem-muted)]";

export default function VectorSearchConfig() {
  const { t } = useTranslation();
  const { modal, message } = App.useApp();

  const [config, setConfig] = useState<EmbeddingConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [applying, setApplying] = useState(false);
  const [presetModels, setPresetModels] = useState<string[]>([]);
  // Downloaded model list, persisted to localStorage so service restarts do not lose state.
  const [downloadedModels, setDownloadedModels] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem("lc_downloaded_models") || "[]");
    } catch {
      return [];
    }
  });

  // Download status via polling/WebSocket hook; keep refreshing after completion for later downloads.
  const { downloadState, refreshDownloadStatus } = useEmbeddingDownloadWS();
  // Track previous status to avoid duplicate notifications after remounts.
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
        // Preserve provider as returned by the backend; defaults are handled server-side.
        setConfig(cfg);
        setPresetModels(models);
      } catch (err) {
        message.error(t("memory.vs.loadError"));
        console.error(err);
      } finally {
        setLoading(false);
      }
    };
    loadData();
  }, [t]);

  // Save config.
  const handleSaveConfig = useCallback(async () => {
    if (!config) return;
    try {
      setSaving(true);
      const updated = await api.updateConfig(config);
      setConfig(updated);
      message.success(t("memory.vs.saveSuccess"));
    } catch (err) {
      message.error(t("common.saveFailed") || "Save failed");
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
          message.info(t("memory.vs.loadStarted"));
        } else if (state?.status === "downloading") {
          message.info(t("memory.vs.downloadStarted"));
        }
      } else {
        message.success(t("memory.vs.applySuccess"));
      }
    } catch (err) {
      message.error(t("common.saveFailed") || "Save failed");
      console.error(err);
    } finally {
      setApplying(false);
    }
  }, [config, refreshDownloadStatus, t]);

  /** Disable vector search in one action by applying provider=none immediately. */
  const handleDisableVectorSearch = useCallback(() => {
    if (!config || config.provider === "none") return;
    modal.confirm({
      title: t("memory.vs.disableVectorConfirmTitle"),
      content: t("memory.vs.disableVectorConfirmDesc"),
      okText: t("common.disable"),
      cancelText: t("common.cancel"),
      okButtonProps: { danger: true },
      async onOk() {
        try {
          setApplying(true);
          const next = { ...config, provider: "none" as const };
          const updated = await api.applyConfig(next);
          setConfig(updated);
          message.success(t("memory.vs.disableVectorSuccess"));
          await refreshDownloadStatus();
        } catch (err) {
          message.error(t("common.saveFailed") || "Save failed");
          console.error(err);
        } finally {
          setApplying(false);
        }
      },
    });
  }, [config, refreshDownloadStatus, t]);

  // Download completion/failure notifications.
  // prevStatusRef prevents duplicate notifications after remounts.
  useEffect(() => {
    if (!downloadState) return;
    const prev = prevStatusRef.current;
    const curr = downloadState.status;
    prevStatusRef.current = curr;

    // Trigger only on status changes to done/failed to avoid repeated toasts.
    if (prev === curr) return;

    if (curr === "done") {
      // Persist downloaded model name.
      const modelName = downloadState.model_name || config?.localModel || "";
      if (modelName) {
        setDownloadedModels((prev) => {
          const next = prev.includes(modelName) ? prev : [...prev, modelName];
          localStorage.setItem("lc_downloaded_models", JSON.stringify(next));
          return next;
        });
      }
      if (prev === "loading") {
        message.success(t("memory.vs.loadComplete"));
      } else if (prev === "downloading") {
        message.success(t("memory.vs.downloadComplete"));
      }
    } else if (curr === "failed") {
      const fallbackMessage =
        prev === "loading"
          ? t("memory.vs.loadFailed")
          : t("memory.vs.downloadFailed");
      message.error(downloadState.error || fallbackMessage);
    }
  }, [downloadState, t, config?.localModel]);

  // Trigger model download.
  const handleDownloadModel = useCallback(async () => {
    try {
      await api.downloadLocalModel(config?.localModel || "");
      const state = await refreshDownloadStatus();
      if (state?.status === "loading") {
        message.info(t("memory.vs.loadStarted"));
      } else if (state?.status === "downloading") {
        message.info(t("memory.vs.downloadStarted"));
      }
    } catch (err) {
      message.error(t("memory.vs.downloadFailed"));
      console.error(err);
    }
  }, [config?.localModel, t, refreshDownloadStatus]);

  const handleDeleteModel = useCallback(async () => {
    const currentModel = config?.localModel || "";
    if (!currentModel) return;

    modal.confirm({
      title: t("memory.vs.deleteModelCacheTitle"),
      content: t("memory.vs.deleteModelCacheDesc", { model: currentModel }),
      okText: t("common.delete"),
      okType: "danger",
      cancelText: t("common.cancel"),
      async onOk() {
        try {
          await api.deleteLocalModel(currentModel);
          setDownloadedModels((prev) => {
            const next = prev.filter((m) => m !== currentModel);
            localStorage.setItem("lc_downloaded_models", JSON.stringify(next));
            return next;
          });
          message.success(t("memory.vs.deleteModelCacheSuccess"));
          await refreshDownloadStatus();
        } catch (err) {
          // 409: current model is being activated, so the backend refuses deletion.
          message.error(t("memory.vs.deleteModelCacheFailed"));
          console.error(err);
        }
      },
    });
  }, [config?.localModel, refreshDownloadStatus, t]);

  // Update a config field.
  const updateConfig = (field: keyof EmbeddingConfig, value: unknown) => {
    if (!config) return;
    setConfig({ ...config, [field]: value });
  };

  if (loading || !config) {
    return (
      <div className="flex items-center justify-center py-[60px]">
        <Spin size="large" />
      </div>
    );
  }

  const currentModel = config.localModel;
  const isDownloaded = downloadedModels.includes(currentModel);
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
      ? t("memory.vs.modeLocal")
      : appliedProvider === "custom"
      ? t("memory.vs.modeCustom")
      : t("common.disabled");

  return (
    <div
      className={cn(
        MEMORY_COLOR_VARS,
        "max-w-[860px] py-6 max-md:py-4",
      )}
    >
      <div className="mb-6">
        <p className="m-0 text-sm leading-[1.6] text-muted-foreground">
          {t("memory.vs.description")}
        </p>
      </div>

      <Alert
        type="warning"
        showIcon
        message={t("memory.vs.vectorIndexWarning")}
        className="mb-4 max-w-[860px]"
      />

      <div className="mb-4 rounded-lg border border-border bg-background px-6 py-[18px] max-md:p-4">
        <div className="mb-3.5 flex items-center justify-between gap-3">
          <h3 className={SECTION_TITLE_CLASS}>
            {t("memory.vs.currentApplied")}
          </h3>
          <span
            className={cn(
              STATUS_BADGE_BASE,
              STATUS_BADGE_VARIANTS[appliedStatus] ?? STATUS_BADGE_VARIANTS.idle,
            )}
          >
            {appliedStatus === "loading"
              ? t("memory.vs.loading")
              : appliedStatus === "downloading"
              ? t("memory.vs.downloading")
              : appliedStatus === "done"
              ? t("memory.vs.done")
              : appliedStatus === "failed"
              ? t("memory.vs.failed")
              : t("memory.vs.idle")}
          </span>
        </div>
        <div className="grid grid-cols-2 gap-3 max-md:grid-cols-1">
          <div className="flex flex-col gap-1.5 rounded-md border border-border bg-muted px-3.5 py-3">
            <span className="text-xs text-muted-foreground">
              {t("memory.vs.engine")}
            </span>
            <span className="text-sm font-semibold break-words text-foreground">
              {appliedProviderLabel}
            </span>
          </div>
          <div className="flex flex-col gap-1.5 rounded-md border border-border bg-muted px-3.5 py-3">
            <span className="text-xs text-muted-foreground">
              {t("memory.vs.modelName")}
            </span>
            <span className="text-sm font-semibold break-words text-foreground">
              {appliedModelName}
            </span>
          </div>
        </div>
      </div>

      {/* Search engine selection */}
      <div className={CARD_CLASS}>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h3 className={cn(SECTION_TITLE_CLASS, "m-0 min-w-0 flex-1")}>
            {t("memory.vs.engine")}
          </h3>
          {config.provider !== "none" && (
            <Button
              danger
              type="default"
              onClick={handleDisableVectorSearch}
              disabled={saving || applying}
            >
              {t("memory.vs.disableVectorSearch")}
            </Button>
          )}
        </div>

        <div className="flex flex-col gap-2.5">
          {/* Disabled */}
          <label
            className={cn(
              RADIO_OPTION_CLASS,
              config.provider === "none" && RADIO_SELECTED_CLASS,
            )}
          >
            <input
              type="radio"
              name="vs-provider"
              value="none"
              className="mt-[3px] shrink-0 cursor-pointer"
              checked={config.provider === "none"}
              onChange={() => updateConfig("provider", "none")}
            />
            <div className={RADIO_CONTENT_CLASS}>
              <span
                className={cn(
                  RADIO_LABEL_CLASS,
                  config.provider === "none" &&
                    "font-semibold text-primary",
                )}
              >
                {t("common.disabled")}
              </span>
              <span className={RADIO_DESC_CLASS}>
                {t("memory.vs.modeNoneDesc")}
              </span>
            </div>
          </label>

          {/* Local model */}
          <label
            className={cn(
              RADIO_OPTION_CLASS,
              config.provider === "local" && RADIO_SELECTED_CLASS,
            )}
          >
            <input
              type="radio"
              name="vs-provider"
              value="local"
              className="mt-[3px] shrink-0 cursor-pointer"
              checked={config.provider === "local"}
              onChange={() => updateConfig("provider", "local")}
            />
            <div className={RADIO_CONTENT_CLASS}>
              <span
                className={cn(
                  RADIO_LABEL_CLASS,
                  config.provider === "local" &&
                    "font-semibold text-primary",
                )}
              >
                {t("memory.vs.modeLocal")}
              </span>
              <span className={RADIO_DESC_CLASS}>
                {t("memory.vs.modeLocalDesc")}
              </span>
            </div>
          </label>

          {/* Third-party service */}
          <label
            className={cn(
              RADIO_OPTION_CLASS,
              config.provider === "custom" && RADIO_SELECTED_CLASS,
            )}
          >
            <input
              type="radio"
              name="vs-provider"
              value="custom"
              className="mt-[3px] shrink-0 cursor-pointer"
              checked={config.provider === "custom"}
              onChange={() => updateConfig("provider", "custom")}
            />
            <div className={RADIO_CONTENT_CLASS}>
              <span
                className={cn(
                  RADIO_LABEL_CLASS,
                  config.provider === "custom" &&
                    "font-semibold text-primary",
                )}
              >
                {t("memory.vs.modeCustom")}
              </span>
              <span className={RADIO_DESC_CLASS}>
                {t("memory.vs.modeCustomDesc")}
              </span>
            </div>
          </label>
        </div>
      </div>

      {/* Local model config block */}
      {config.provider === "local" && (
        <div className={CARD_CLASS}>
          <h3 className={SECTION_TITLE_CLASS}>{t("memory.vs.localConfig")}</h3>

          <div className={FORM_GROUP_CLASS}>
            <label className={LABEL_CLASS}>{t("memory.vs.modelName")}</label>
            <Select
              value={config.localModel}
              onChange={(value) => updateConfig("localModel", value)}
              options={presetModels.map((model) => ({
                label: model,
                value: model,
              }))}
              placeholder={t("memory.vs.selectModel") || "Select a model"}
            />
            <span className={HINT_CLASS}>{t("memory.vs.modelNameHint")}</span>
          </div>

          {/* Download status */}
          {(() => {
            const currentModel = config?.localModel || "";
            const isDownloaded = downloadedModels.includes(currentModel);
            const isActiveDownload =
              !!downloadState?.model_name &&
              downloadState.model_name === currentModel;
            if (
              downloadState &&
              downloadState.status === "loading" &&
              isActiveDownload
            ) {
              return (
                <div className={DOWNLOAD_STATUS_CLASS}>
                  <div className={STATUS_HEADER_CLASS}>
                    <span className={STATUS_LABEL_CLASS}>
                      {t("memory.vs.downloadStatus")}
                    </span>
                    <span
                      className={cn(
                        STATUS_BADGE_BASE,
                        STATUS_BADGE_VARIANTS.loading,
                      )}
                    >
                      {t("memory.vs.loading")}
                    </span>
                  </div>
                  <div className={STATUS_SUCCESS_CLASS}>
                    <Spin size="small" />
                    <span>{t("memory.vs.loadStarted")}</span>
                  </div>
                </div>
              );
            }
            // Active download: prefer showing progress.
            if (
              downloadState &&
              downloadState.status === "downloading" &&
              isActiveDownload
            ) {
              return (
                <div className={DOWNLOAD_STATUS_CLASS}>
                  <div className={STATUS_HEADER_CLASS}>
                    <span className={STATUS_LABEL_CLASS}>
                      {t("memory.vs.downloadStatus")}
                    </span>
                    <span
                      className={cn(
                        STATUS_BADGE_BASE,
                        STATUS_BADGE_VARIANTS.downloading,
                      )}
                    >
                      {t("memory.vs.downloading")}
                    </span>
                  </div>
                  <div className="mb-2.5">
                    <Progress
                      percent={Math.round(downloadState.progress * 100)}
                      status="active"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-x-3 gap-y-2 text-xs text-muted-foreground max-md:grid-cols-1">
                    <span>
                      {t("memory.vs.downloaded")}:{" "}
                      {getDownloadTransferred(downloadState)}
                    </span>
                    <span>
                      {t("memory.vs.speed")}: {getDownloadSpeed(downloadState)}
                    </span>
                    <span>
                      {t("memory.vs.elapsed")}:{" "}
                      {formatDuration(downloadState.elapsed_seconds)}
                    </span>
                    <span>
                      {t("memory.vs.remaining")}:{" "}
                      {formatDuration(downloadState.eta_seconds)}
                    </span>
                  </div>
                </div>
              );
            }
            // Download failed.
            if (
              downloadState &&
              downloadState.status === "failed" &&
              isActiveDownload
            ) {
              return (
                <div className={DOWNLOAD_STATUS_CLASS}>
                  <div className={STATUS_HEADER_CLASS}>
                    <span className={STATUS_LABEL_CLASS}>
                      {t("memory.vs.downloadStatus")}
                    </span>
                    <span
                      className={cn(
                        STATUS_BADGE_BASE,
                        STATUS_BADGE_VARIANTS.failed,
                      )}
                    >
                      {t("memory.vs.failed")}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 text-[13px] text-[var(--mem-danger)]">
                    <AlertCircle size={15} />
                    <span>
                      {downloadState.error || t("memory.vs.downloadFailed")}
                    </span>
                  </div>
                </div>
              );
            }
            // Ready: backend reports done or localStorage records it as downloaded.
            const isReady =
              (downloadState &&
                downloadState.status === "done" &&
                isActiveDownload) ||
              isDownloaded;
            if (isReady) {
              return (
                <div className={DOWNLOAD_STATUS_CLASS}>
                  <div className={STATUS_HEADER_CLASS}>
                    <span className={STATUS_LABEL_CLASS}>
                      {t("memory.vs.downloadStatus")}
                    </span>
                    <span
                      className={cn(
                        STATUS_BADGE_BASE,
                        STATUS_BADGE_VARIANTS.done,
                      )}
                    >
                      {t("memory.vs.done")}
                    </span>
                  </div>
                  <div className={STATUS_SUCCESS_CLASS}>
                    <CheckCircle size={15} />
                    <span>{t("memory.vs.ready")}</span>
                  </div>
                </div>
              );
            }
            // Not downloaded.
            return (
              <div className={DOWNLOAD_STATUS_CLASS}>
                <div className={STATUS_HEADER_CLASS}>
                  <span className={STATUS_LABEL_CLASS}>
                    {t("memory.vs.downloadStatus")}
                  </span>
                  <span
                    className={cn(
                      STATUS_BADGE_BASE,
                      STATUS_BADGE_VARIANTS.idle,
                    )}
                  >
                    {t("memory.vs.idle")}
                  </span>
                </div>
                <p className={HINT_CLASS}>
                  {t("memory.vs.notDownloadedHint")}
                </p>
              </div>
            );
          })()}

          <Button
            icon={<Download size={15} />}
            onClick={handleDownloadModel}
            loading={isStatusBusy}
            disabled={isStatusBusy}
            className="h-[38px] w-full rounded-md text-sm"
          >
            {t("memory.vs.downloadModel")}
          </Button>

          {isDownloaded && (
            <Button
              danger
              onClick={handleDeleteModel}
              disabled={isStatusBusy}
              className="h-[38px] w-full rounded-md text-sm"
              style={{ marginTop: 12 }}
            >
              {t("memory.vs.deleteModelBtn")}
            </Button>
          )}
        </div>
      )}
      {/* Third-party service config block */}
      {config.provider === "custom" && (
        <div className={CARD_CLASS}>
          <h3 className={SECTION_TITLE_CLASS}>
            {t("memory.vs.customConfig")}
          </h3>

          <div className={FORM_GROUP_CLASS}>
            <label className={LABEL_CLASS}>{t("memory.vs.apiKey")}</label>
            <Input.Password
              value={config.apiKey}
              onChange={(e) => updateConfig("apiKey", e.target.value)}
              placeholder="sk-..."
              className={INPUT_CLASS}
            />
          </div>

          <div className={FORM_GROUP_CLASS}>
            <label className={LABEL_CLASS}>{t("memory.vs.baseUrl")}</label>
            <Input
              value={config.baseUrl}
              onChange={(e) => updateConfig("baseUrl", e.target.value)}
              placeholder="https://api.openai.com/v1"
              className={INPUT_CLASS}
            />
          </div>

          <div className={FORM_GROUP_CLASS}>
            <label className={LABEL_CLASS}>
              {t("memory.vs.modelNameLabel")}
            </label>
            <Input
              value={config.modelName}
              onChange={(e) => updateConfig("modelName", e.target.value)}
              placeholder="text-embedding-3-small"
              className={INPUT_CLASS}
            />
          </div>

          <div className={FORM_GROUP_CLASS}>
            <label className={LABEL_CLASS}>{t("memory.vs.dimensions")}</label>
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

      {/* Save buttons */}
      <div className="mt-6 flex justify-end gap-3 border-t border-border pt-5 [&_button]:h-[38px] [&_button]:min-w-[100px] [&_button]:rounded-md [&_button]:text-sm">
        <Button onClick={handleSaveConfig} loading={saving} disabled={applying}>
          {t("common.save")}
        </Button>
        <Button
          type="primary"
          onClick={handleApplyConfig}
          loading={applying}
          disabled={saving}
        >
          {t("memory.vs.saveAndApply")}
        </Button>
      </div>
    </div>
  );
}
