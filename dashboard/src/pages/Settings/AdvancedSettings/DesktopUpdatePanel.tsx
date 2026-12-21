import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Switch } from "antd";
import { RefreshCw, Sparkles } from "lucide-react";
import { modal } from "../../../utils/antdModal";
import {
  getDesktopBridge,
  type DesktopClientSettings,
  type DesktopUpdateCheckResult,
  type DesktopUpdatePhase,
  type DesktopUpdateProgress,
} from "../../../utils/desktopBridge";
import { useUpdateStatus } from "../../../hooks/useUpdateStatus";
import { TabPanelHeader } from "./TabPanelHeader";
import tabStyles from "./tabContent.module.less";
import styles from "./UpdateConfig.module.less";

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
      ? Math.max(0, Math.min(100, Math.round(raw)))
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
  const result: DesktopUpdateCheckResult | null = status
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
    : null;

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
    <div className={`${tabStyles.panelShell} ${styles.container}`}>
      <TabPanelHeader
        icon={<RefreshCw size={22} />}
        title={t("advancedSettings.update.title")}
        description={t("advancedSettings.update.shellManaged")}
      />

      <div className={tabStyles.panelBody}>
        <section
          className={`${styles.panel} ${styles.panelConstrained}`}
          aria-label={t("advancedSettings.update.panelTitle")}
        >
          <div className={styles.panelTitleRow}>
            <span className={styles.panelTitleIcon}>
              <Sparkles size={16} />
            </span>
            <h3 className={styles.panelTitle}>
              {t("advancedSettings.update.panelTitle")}
            </h3>
          </div>

          <div className={styles.stableOnlyRow}>
            <Switch
              checked={settings?.stableOnly !== false}
              onChange={(checked) => void handleStableOnlyChange(checked)}
              disabled={checking || upgrading}
            />
            <div className={styles.stableOnlyCopy}>
              <p className={styles.stableOnlyLabel}>
                {t("advancedSettings.update.stableOnlyLabel")}
              </p>
              <p className={styles.stableOnlyHint}>
                {t("advancedSettings.update.stableOnlyHint")}
              </p>
            </div>
          </div>

          <div className={styles.versionGrid}>
            <div className={styles.versionCard}>
              <span className={styles.versionLabel}>
                {t("advancedSettings.update.currentVersion")}
              </span>
              <span className={styles.versionValue}>
                {result?.currentVersion || "—"}
              </span>
            </div>
            <div className={styles.versionCard}>
              <span className={styles.versionLabel}>
                {t("advancedSettings.update.latestVersion")}
              </span>
              <span className={styles.versionValue}>
                {result?.latestVersion ?? (
                  <span className={styles.notChecked}>
                    {t("advancedSettings.update.notChecked")}
                  </span>
                )}
              </span>
              <div className={styles.versionBadges}>
                {hasUpdate && (
                  <span className={styles.badge}>
                    {t("advancedSettings.update.updateAvailable")}
                  </span>
                )}
              </div>
            </div>
          </div>

          {result?.status === "error" && (
            <div className={`${styles.alert} ${styles.alertError}`}>
              <span>{result.error}</span>
            </div>
          )}

          <div className={styles.actions}>
            <button
              type="button"
              className={styles.btnSecondary}
              onClick={() => void handleCheck()}
              disabled={checking || upgrading}
            >
              <RefreshCw
                size={14}
                className={checking ? styles.spinning : undefined}
              />
              {checking
                ? t("advancedSettings.update.checking")
                : t("advancedSettings.update.checkButton")}
            </button>

            {hasUpdate && (
              <button
                type="button"
                className={styles.btnPrimary}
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
            <div className={`${styles.alert} ${styles.alertError}`}>
              <span>{t("advancedSettings.update.shellProgressError")}</span>
            </div>
          )}

          {progress && progress.phase !== "error" && (
            <div className={styles.progressSection}>
              <div className={styles.progressLabel}>
                <RefreshCw size={13} className={styles.spinning} />
                <span>{progressLabel}</span>
              </div>
              <div
                className={styles.progressBar}
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={progress.percent ?? 0}
                aria-label={progressLabel}
              >
                <div
                  className={styles.progressFill}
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
