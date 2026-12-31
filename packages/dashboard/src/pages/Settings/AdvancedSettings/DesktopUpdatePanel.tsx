import { clamp } from "es-toolkit";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Switch, cn } from "@octop/ui";
import { RefreshCw, Sparkles } from "lucide-react";
import { modal } from "@/utils/modal";
import {
  getDesktopBridge,
  type DesktopClientSettings,
  type DesktopUpdateCheckResult,
  type DesktopUpdatePhase,
  type DesktopUpdateProgress,
} from "@/utils/desktopBridge";
import { useUpdateStatus } from "@/hooks/useUpdateStatus";
import { TabPanelHeader } from "./TabPanelHeader";
import { PANEL_BODY_CLASS, PANEL_SHELL_CLASS } from "@/layouts/tabPanelLayout";
import {
  UPDATE_ACTIONS_CLASS,
  UPDATE_ALERT_BASE_CLASS,
  UPDATE_ALERT_ERROR_CLASS,
  UPDATE_BTN_PRIMARY_CLASS,
  UPDATE_BTN_SECONDARY_CLASS,
  UPDATE_NOT_CHECKED_CLASS,
  UPDATE_PANEL_CLASS,
  UPDATE_PANEL_TITLE_CLASS,
  UPDATE_PANEL_TITLE_ICON_CLASS,
  UPDATE_PANEL_TITLE_ROW_CLASS,
  UPDATE_STABLE_HINT_CLASS,
  UPDATE_STABLE_LABEL_CLASS,
  UPDATE_STABLE_ROW_CLASS,
  UPDATE_VERSION_BADGE_CLASS,
  UPDATE_VERSION_CARD_CLASS,
  UPDATE_VERSION_GRID_CLASS,
  UPDATE_VERSION_LABEL_CLASS,
  UPDATE_VERSION_VALUE_CLASS,
} from "./UpdateConfig";

const UPDATE_PHASES = new Set<DesktopUpdatePhase>([
  "downloading",
  "stopping",
  "installing",
  "error",
]);

function readProgress(
  payload: DesktopUpdateProgress,
): DesktopUpdateProgress | null {
  if (!payload || !UPDATE_PHASES.has(payload.phase)) return null;
  const raw = payload.percent;
  const percent =
    typeof raw === "number" && Number.isFinite(raw)
      ? clamp(Math.round(raw), 0, 100)
      : null;
  return { phase: payload.phase, percent };
}

/**
 * Desktop-shell update panel. The shell detects/downloads/installs the whole
 * release (shell + Dashboard + Python runtime); this panel only reads the shell
 * channel preference. Detection only lights the shared update icon; this page
 * is where the version and confirm dialog appear. It never calls the Python
 * self-update API.
 */
export default function DesktopUpdatePanel() {
  const { t } = useTranslation();
  const { status, refreshStatus } = useUpdateStatus();
  const [settings, setSettings] = useState<DesktopClientSettings | null>(null);
  const [checking, setChecking] = useState(false);
  const [starting, setStarting] = useState(false);
  const [progress, setProgress] = useState<DesktopUpdateProgress | null>(null);
  const result: DesktopUpdateCheckResult | null = useMemo(
    () =>
      status
        ? {
            status: status.error
              ? "error"
              : status.has_update
                ? "update-available"
                : "up-to-date",
            currentVersion: status.current_version,
            latestVersion: status.latest_version,
            error: status.error,
          }
        : null,
    [status],
  );

  useEffect(() => {
    void getDesktopBridge()
      ?.clientSettings.get()
      .then(setSettings)
      .catch(() => {});
  }, []);

  useEffect(() => {
    return getDesktopBridge()?.onUpdateProgress?.((payload) => {
      setProgress(readProgress(payload));
    });
  }, []);

  const handleStableOnlyChange = useCallback(
    async (checked: boolean) => {
      const next = await getDesktopBridge()?.clientSettings.set({
        stableOnly: checked,
      });
      if (next) setSettings(next);
      await refreshStatus(true);
    },
    [refreshStatus],
  );

  const handleCheck = useCallback(async () => {
    setChecking(true);
    try {
      await refreshStatus(true);
    } finally {
      setChecking(false);
    }
  }, [refreshStatus]);

  const handleUpgrade = useCallback(() => {
    const latest = result?.latestVersion;
    if (!latest) return;
    // Close immediately. Progress is rendered on this page from shell events;
    // failures stay on the shell's system dialog. Awaiting installUpdate would
    // pin this modal open for the whole download.
    modal.confirm({
      title: t("advancedSettings.update.shellConfirmTitle", {
        version: latest,
      }),
      content: t("advancedSettings.update.shellConfirmBody", {
        current: result?.currentVersion || "—",
      }),
      okText: t("advancedSettings.update.upgradeButton"),
      cancelText: t("advancedSettings.update.later"),
      onOk: () => {
        setStarting(true);
        setProgress(null);
        void getDesktopBridge()
          ?.installUpdate()
          ?.then(() => {
            // Success quits the shell. A resolved call stopped before that
            // (already current, or a failure the shell already reported).
            setStarting(false);
          })
          .catch(() => {
            setStarting(false);
            setProgress({ phase: "error", percent: null });
          });
      },
    });
  }, [result, t]);

  const hasUpdate = result?.status === "update-available";
  const upgrading =
    starting || (progress != null && progress.phase !== "error");
  const progressLabel =
    progress?.phase === "stopping"
      ? t("advancedSettings.update.shellProgressStopping", {
          percent: progress.percent ?? 0,
        })
      : progress?.phase === "installing"
        ? t("advancedSettings.update.shellProgressInstalling")
        : t("advancedSettings.update.shellProgressDownloading", {
            percent: progress?.percent ?? 0,
          });

  return (
    <div className={cn(PANEL_SHELL_CLASS, "w-full")}>
      <TabPanelHeader
        icon={<RefreshCw size={22} />}
        title={t("advancedSettings.update.title")}
        description={t("advancedSettings.update.shellManaged")}
      />
      <div className={PANEL_BODY_CLASS}>
        <section
          className={cn(UPDATE_PANEL_CLASS, "max-w-160")}
          aria-label={t("advancedSettings.update.panelTitle")}
        >
          <div className={UPDATE_PANEL_TITLE_ROW_CLASS}>
            <span className={UPDATE_PANEL_TITLE_ICON_CLASS}>
              <Sparkles size={16} />
            </span>
            <h3 className={UPDATE_PANEL_TITLE_CLASS}>
              {t("advancedSettings.update.panelTitle")}
            </h3>
          </div>

          <div className={UPDATE_STABLE_ROW_CLASS}>
            <Switch
              checked={settings?.stableOnly !== false}
              onChange={(checked) => void handleStableOnlyChange(checked)}
              disabled={checking || upgrading}
            />
            <div className="min-w-0">
              <p className={UPDATE_STABLE_LABEL_CLASS}>
                {t("advancedSettings.update.stableOnlyLabel")}
              </p>
              <p className={UPDATE_STABLE_HINT_CLASS}>
                {t("advancedSettings.update.stableOnlyHint")}
              </p>
            </div>
          </div>

          <div className={UPDATE_VERSION_GRID_CLASS}>
            <div className={UPDATE_VERSION_CARD_CLASS}>
              <span className={UPDATE_VERSION_LABEL_CLASS}>
                {t("advancedSettings.update.currentVersion")}
              </span>
              <span className={UPDATE_VERSION_VALUE_CLASS}>
                {result?.currentVersion || "—"}
              </span>
            </div>
            <div className={UPDATE_VERSION_CARD_CLASS}>
              <span className={UPDATE_VERSION_LABEL_CLASS}>
                {t("advancedSettings.update.latestVersion")}
              </span>
              <span className={UPDATE_VERSION_VALUE_CLASS}>
                {result?.latestVersion ?? (
                  <span className={UPDATE_NOT_CHECKED_CLASS}>
                    {t("advancedSettings.update.notChecked")}
                  </span>
                )}
              </span>
              <div className="flex flex-wrap gap-1.5">
                {hasUpdate && (
                  <span className={UPDATE_VERSION_BADGE_CLASS}>
                    {t("advancedSettings.update.updateAvailable")}
                  </span>
                )}
              </div>
            </div>
          </div>

          {result?.status === "error" && (
            <div
              className={cn(UPDATE_ALERT_BASE_CLASS, UPDATE_ALERT_ERROR_CLASS)}
            >
              <span>{result.error}</span>
            </div>
          )}

          <div className={UPDATE_ACTIONS_CLASS}>
            <button
              type="button"
              className={UPDATE_BTN_SECONDARY_CLASS}
              onClick={() => void handleCheck()}
              disabled={checking || upgrading}
            >
              <RefreshCw
                size={14}
                className={checking ? "animate-spin" : undefined}
              />
              {checking
                ? t("advancedSettings.update.checking")
                : t("advancedSettings.update.checkButton")}
            </button>

            {hasUpdate && (
              <button
                type="button"
                className={UPDATE_BTN_PRIMARY_CLASS}
                onClick={handleUpgrade}
                disabled={upgrading}
              >
                {upgrading
                  ? t("advancedSettings.update.upgrading")
                  : t("advancedSettings.update.upgradeButton")}
              </button>
            )}
          </div>

          {progress?.phase === "error" && (
            <div className="mt-3 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              <span>{t("advancedSettings.update.shellProgressError")}</span>
            </div>
          )}

          {progress && progress.phase !== "error" && (
            <div className="mt-3 flex flex-col gap-1.5">
              <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <RefreshCw size={13} className="animate-spin" />
                <span>{progressLabel}</span>
              </div>
              <div
                className="h-1.5 w-full overflow-hidden rounded-full bg-muted"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={progress.percent ?? 0}
                aria-label={progressLabel}
              >
                <div
                  className="h-full rounded-full bg-primary transition-[width] duration-200"
                  style={{ width: `${progress.percent ?? 0}%` }}
                />
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
