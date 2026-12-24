import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { App, Collapse, Switch } from "antd";
import {
  BookOpen,
  CheckCircle,
  Info,
  RefreshCw,
  XCircle,
  AlertTriangle,
  Power,
  Sparkles,
} from "lucide-react";
import cx from "classnames";
import {
  updateApi,
  UpdateStatus,
  UpgradeProgress,
} from "../../../api/modules/update";
import Markdown from "../../../components/Markdown/LazyMarkdown";
import { useServiceRestartContext } from "../../../context/ServiceRestartContext";
import {
  clearStoredUpdateStatus,
  storeUpdateStatus,
} from "../../../utils/updateStatusCache";
import { TabPanelHeader } from "./TabPanelHeader";
import DesktopUpdatePanel from "./DesktopUpdatePanel";
import { isDesktopShell } from "../../../utils/desktopBridge";
import tabStyles from "./tabContent.module.less";
import styles from "./UpdateConfig.module.less";

/** Shell snippets shown in the manual upgrade guide (commands are locale-agnostic). */
const UPGRADE_GUIDE_CODE = {
  installerUnix: `curl -fsSL https://download.octop.cloud/octop/scripts/install.sh | bash`,
  installerWin: `irm https://download.octop.cloud/octop/scripts/install.ps1 | iex`,
  cli: `octop update
# or non-interactive:
octop update --yes
# pre-release (beta) requires --allow-prerelease:
# octop update --allow-prerelease --yes`,
  pip: `pip install -U octop
# optional extras, e.g. browser automation:
# pip install -U "octop[browser]"`,
  source: `cd Octop
git pull
make build-frontend
# or: cd dashboard && npm ci && npm run build && cd ..
pip install -e .
# with dev deps: make install  /  pip install -e ".[dev]"`,
  docker: `# Compose (from repo root; rebuild + recreate)
docker compose -f docker/docker-compose.yml up -d --build

# or rebuild the image then run with a persistent data volume
bash docker/docker_build.sh
docker run -d \\
  --name octop \\
  -p 8088:8088 \\
  -v octop-data:/data/.octop \\
  -e HOME=/data \\
  octop:latest`,
  restart: `# system service (systemd / launchd / Windows service)
octop service restart

# foreground process — stop the old process, then:
octop run`,
} as const;

type GuideMethodKey =
  | "ui"
  | "installer"
  | "cli"
  | "pip"
  | "source"
  | "docker"
  | "restart";

const GUIDE_METHOD_ORDER: GuideMethodKey[] = [
  "ui",
  "installer",
  "cli",
  "pip",
  "source",
  "docker",
  "restart",
];

function codeFor(key: GuideMethodKey): string | null {
  switch (key) {
    case "installer":
      return [
        `# macOS / Linux`,
        UPGRADE_GUIDE_CODE.installerUnix,
        ``,
        `# Windows (PowerShell)`,
        UPGRADE_GUIDE_CODE.installerWin,
      ].join("\n");
    case "cli":
      return UPGRADE_GUIDE_CODE.cli;
    case "pip":
      return UPGRADE_GUIDE_CODE.pip;
    case "source":
      return UPGRADE_GUIDE_CODE.source;
    case "docker":
      return UPGRADE_GUIDE_CODE.docker;
    case "restart":
      return UPGRADE_GUIDE_CODE.restart;
    default:
      return null;
  }
}

function UpgradeGuide() {
  const { t } = useTranslation();

  return (
    <section
      className={cx(styles.panel, styles.guide)}
      aria-label={t("advancedSettings.update.guideTitle")}
    >
      <div className={styles.panelTitleRow}>
        <span className={styles.panelTitleIcon}>
          <BookOpen size={16} />
        </span>
        <h3 className={styles.panelTitle}>
          {t("advancedSettings.update.guideTitle")}
        </h3>
      </div>
      <p className={styles.panelDesc}>
        {t("advancedSettings.update.guideIntro")}
      </p>
      <p className={styles.guideNote}>
        {t("advancedSettings.update.guideDataNote")}
      </p>
      <div className={styles.guideMethods}>
        {GUIDE_METHOD_ORDER.map((key) => {
          const code = codeFor(key);
          return (
            <div key={key} className={styles.guideMethod}>
              <p className={styles.guideMethodTitle}>
                {t(`advancedSettings.update.guide.${key}.title`)}
              </p>
              <p className={styles.guideMethodBody}>
                {t(`advancedSettings.update.guide.${key}.body`)}
              </p>
              {code && <pre className={styles.guideCode}>{code}</pre>}
            </div>
          );
        })}
      </div>
    </section>
  );
}

export default function UpdateConfig() {
  // The desktop shell owns detection/download/install; show the shell panel and
  // never mount the Python self-update flow.
  if (isDesktopShell()) return <DesktopUpdatePanel />;
  return <ServerUpdateConfig />;
}

function ServerUpdateConfig() {
  const { t } = useTranslation();
  const { modal } = App.useApp();
  const [status, setStatus] = useState<UpdateStatus | null>(null);
  const [savingStableOnly, setSavingStableOnly] = useState(false);
  const [checking, setChecking] = useState(false);
  const [upgrading, setUpgrading] = useState(false);
  const [progress, setProgress] = useState<UpgradeProgress | null>(null);
  const { restartPhase, isRestarting, requestRestart, executeRestart } =
    useServiceRestartContext();
  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pollFailRef = useRef(0);
  const autoRestartedRef = useRef(false);

  useEffect(() => {
    updateApi
      .getUpdateStatus()
      .then((next) => {
        storeUpdateStatus(next);
        setStatus(next);
      })
      .catch(() => {});
    return () => {
      if (pollTimerRef.current) clearTimeout(pollTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (progress?.status !== "complete" || !status?.desktop) return;
    if (restartPhase !== "idle" || autoRestartedRef.current) return;
    autoRestartedRef.current = true;
    void executeRestart();
  }, [progress?.status, status?.desktop, restartPhase, executeRestart]);

  const handleCheck = useCallback(async () => {
    setChecking(true);
    try {
      const result = await updateApi.checkForUpdates();
      storeUpdateStatus(result);
      setStatus(result);
    } catch {
      // network error – keep existing status
    } finally {
      setChecking(false);
    }
  }, []);

  const pollProgress = useCallback(async (taskId: string) => {
    try {
      const prog = await updateApi.getUpgradeProgress(taskId);
      pollFailRef.current = 0;
      setProgress(prog);
      if (prog.status === "running") {
        pollTimerRef.current = setTimeout(() => pollProgress(taskId), 800);
      } else {
        setUpgrading(false);
        if (prog.status === "complete" || prog.status === "error") {
          clearStoredUpdateStatus();
          updateApi
            .getUpdateStatus()
            .then((next) => {
              storeUpdateStatus(next);
              setStatus(next);
            })
            .catch(() => {});
        }
      }
    } catch (err: unknown) {
      pollFailRef.current += 1;
      if (pollFailRef.current < 5) {
        pollTimerRef.current = setTimeout(() => pollProgress(taskId), 800);
        return;
      }
      setUpgrading(false);
      const message = err instanceof Error ? err.message : String(err);
      setProgress({
        task_id: taskId,
        status: "error",
        stage: "error",
        percent: null,
        new_version: null,
        success: false,
        error: message,
        mirror_errors: null,
      });
    }
  }, []);

  const handleStableOnlyChange = useCallback(async (checked: boolean) => {
    setSavingStableOnly(true);
    try {
      const next = await updateApi.patchSettings(checked);
      storeUpdateStatus(next);
      setStatus(next);
    } catch {
      // keep current switch state from last successful status
    } finally {
      setSavingStableOnly(false);
    }
  }, []);

  const runUpgrade = useCallback(async () => {
    setUpgrading(true);
    setProgress(null);
    pollFailRef.current = 0;
    autoRestartedRef.current = false;
    try {
      const started = await updateApi.triggerUpgrade(status?.latest_version);
      setProgress({
        task_id: started.task_id,
        status: "running",
        stage: "starting",
        percent: 0,
        new_version: null,
        success: null,
        error: null,
        mirror_errors: null,
      });
      pollProgress(started.task_id);
    } catch (err: unknown) {
      setUpgrading(false);
      const msg = err instanceof Error ? err.message : String(err);
      setProgress({
        task_id: "",
        status: "error",
        stage: null,
        percent: null,
        new_version: null,
        success: false,
        error: msg,
        mirror_errors: null,
      });
      clearStoredUpdateStatus();
      updateApi
        .getUpdateStatus()
        .then((next) => {
          storeUpdateStatus(next);
          setStatus(next);
        })
        .catch(() => {});
    }
  }, [pollProgress, status?.latest_version]);

  const handleUpgrade = useCallback(() => {
    if (status?.latest_is_prerelease) {
      modal.confirm({
        title: t("advancedSettings.update.prereleaseConfirmTitle"),
        content: t("advancedSettings.update.prereleaseConfirmBody", {
          version: status.latest_version,
        }),
        okText: t("advancedSettings.update.upgradeButton"),
        cancelText: t("advancedSettings.update.prereleaseConfirmCancel"),
        onOk: () => runUpgrade(),
      });
      return;
    }
    void runUpgrade();
  }, [modal, runUpgrade, status, t]);

  const stageLabel = (stage: string | null) => {
    switch (stage) {
      case "starting":
        return t("advancedSettings.update.stageStarting");
      case "downloading":
        return t("advancedSettings.update.stageDownloading");
      case "installing":
        return t("advancedSettings.update.stageInstalling");
      default:
        return t("advancedSettings.update.upgrading");
    }
  };

  const upgradeFinished =
    progress && (progress.status === "complete" || progress.status === "error");
  const isServiceMode = !!status?.service_mode;
  const restartUiLocked = restartPhase !== "idle" && restartPhase !== "timeout";

  return (
    <div className={cx(tabStyles.panelShell, styles.container)}>
      <TabPanelHeader
        icon={<RefreshCw size={22} />}
        title={t("advancedSettings.update.title")}
        description={t("advancedSettings.update.description")}
      />

      <div className={styles.layout}>
        {/* In-place version check & upgrade */}
        <section
          className={cx(styles.panel, styles.serverPanel)}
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
          <p className={styles.panelDesc}>
            {t("advancedSettings.update.panelDesc")}
          </p>

          <div className={styles.stableOnlyRow}>
            <Switch
              checked={status?.stable_only !== false}
              onChange={(checked) => void handleStableOnlyChange(checked)}
              disabled={savingStableOnly || checking || upgrading}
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
                {status?.current_version ?? "—"}
              </span>
            </div>
            <div className={styles.versionCard}>
              <span className={styles.versionLabel}>
                {t("advancedSettings.update.latestVersion")}
              </span>
              <span className={styles.versionValue}>
                {status?.latest_version ?? (
                  <span className={styles.notChecked}>
                    {t("advancedSettings.update.notChecked")}
                  </span>
                )}
              </span>
              <div className={styles.versionBadges}>
                {status?.latest_is_prerelease && status?.latest_version && (
                  <span className={styles.betaBadge}>
                    {t("advancedSettings.update.prereleaseBadge")}
                  </span>
                )}
                {status?.has_update && (
                  <span className={styles.badge}>
                    {t("advancedSettings.update.updateAvailable")}
                  </span>
                )}
              </div>
            </div>
          </div>

          {status?.latest_is_prerelease && status.latest_version && (
            <div className={cx(styles.alert, styles.alertWarn)}>
              <AlertTriangle size={15} />
              <span>
                {t("advancedSettings.update.prereleaseHint", {
                  version: status.latest_version,
                })}
              </span>
            </div>
          )}

          {status?.is_editable && (
            <div className={cx(styles.alert, styles.alertWarn)}>
              <AlertTriangle size={15} />
              <span>{t("advancedSettings.update.editableHint")}</span>
            </div>
          )}

          {status?.error && (
            <div className={cx(styles.alert, styles.alertError)}>
              <XCircle size={15} />
              <span>
                {status.error_code
                  ? t(`advancedSettings.update.errors.${status.error_code}`, {
                      defaultValue: status.error,
                    })
                  : status.error}
              </span>
            </div>
          )}

          {status?.source && status.source !== "pypi.org" && !status.error && (
            <div className={cx(styles.alert, styles.alertInfo)}>
              <Info size={15} />
              <span>
                {t("advancedSettings.update.mirrorSource", {
                  source: status.source,
                })}
              </span>
            </div>
          )}

          <div className={styles.actions}>
            <button
              type="button"
              className={styles.btnSecondary}
              onClick={handleCheck}
              disabled={checking || upgrading || restartUiLocked}
            >
              <RefreshCw
                size={14}
                className={checking ? styles.spinning : undefined}
              />
              {checking
                ? t("advancedSettings.update.checking")
                : t("advancedSettings.update.checkButton")}
            </button>

            {isServiceMode && (
              <button
                type="button"
                className={styles.btnSecondary}
                onClick={requestRestart}
                disabled={checking || upgrading || restartUiLocked}
              >
                <Power size={14} />
                {isRestarting
                  ? t("advancedSettings.update.restarting")
                  : t("advancedSettings.update.restartServiceBtn")}
              </button>
            )}

            {status?.has_update && !status.is_editable && !upgradeFinished && (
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

          {progress && (
            <div className={styles.progressSection}>
              {progress.status === "running" && (
                <>
                  <div className={styles.progressLabel}>
                    <RefreshCw size={13} className={styles.spinning} />
                    <span>{stageLabel(progress.stage)}</span>
                  </div>
                  <div className={styles.progressBar}>
                    <div
                      className={styles.progressFill}
                      style={{ width: `${progress.percent ?? 10}%` }}
                    />
                  </div>
                </>
              )}

              {progress.status === "complete" && (
                <>
                  <div className={cx(styles.alert, styles.alertSuccess)}>
                    <CheckCircle size={15} />
                    <span>
                      {t("advancedSettings.update.upgradeSuccess")}
                      {progress.new_version && ` → v${progress.new_version}`}
                    </span>
                  </div>

                  {restartPhase === "idle" &&
                    !status?.desktop &&
                    (isServiceMode ? (
                      <div className={cx(styles.alert, styles.alertInfo)}>
                        <AlertTriangle size={15} />
                        <div className={styles.restartRow}>
                          <p>{t("advancedSettings.update.restartHint")}</p>
                          <button
                            type="button"
                            className={styles.btnPrimary}
                            onClick={requestRestart}
                          >
                            <Power size={14} />
                            {t("advancedSettings.update.restartServiceBtn")}
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className={cx(styles.alert, styles.alertInfo)}>
                        <AlertTriangle size={15} />
                        <div>
                          <p>{t("advancedSettings.update.restartHint")}</p>
                          <div className={styles.commandBlock}>
                            <code>octop service restart</code>
                            <span className={styles.commandSep}>/</span>
                            <code>octop run</code>
                          </div>
                        </div>
                      </div>
                    ))}
                </>
              )}

              {progress.status === "error" && (
                <div className={cx(styles.alert, styles.alertError)}>
                  <XCircle size={15} />
                  <div>
                    <p>
                      {t("advancedSettings.update.upgradeFailed")}:{" "}
                      {progress.error}
                    </p>
                    {progress.mirror_errors &&
                      progress.mirror_errors.length > 0 && (
                        <div className={styles.mirrorErrors}>
                          <p className={styles.mirrorErrorsTitle}>
                            {t("advancedSettings.update.mirrorErrorsTitle")}
                          </p>
                          <ul className={styles.mirrorErrorsList}>
                            {progress.mirror_errors.map((err) => (
                              <li key={err}>
                                <code>{err}</code>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    <p className={styles.manualHint}>
                      {t("advancedSettings.update.manualUpgradeHint")}
                    </p>
                  </div>
                </div>
              )}
            </div>
          )}

          {status?.has_update && status.release_notes && (
            <Collapse
              className={styles.releaseNotes}
              defaultActiveKey={["changelog"]}
              items={[
                {
                  key: "changelog",
                  label: t("advancedSettings.update.releaseNotes"),
                  children: <Markdown content={status.release_notes} />,
                },
              ]}
            />
          )}
        </section>

        <UpgradeGuide />
      </div>
    </div>
  );
}
