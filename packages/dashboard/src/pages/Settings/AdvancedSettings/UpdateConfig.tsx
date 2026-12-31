import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { CodeBlock, Collapse, Switch, cn, Modal } from "@octop/ui";
import { copyText } from "@/utils/copyText";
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
import { updateApi, UpdateStatus, UpgradeProgress } from "@/api/modules/update";
import Markdown from "@/components/Markdown/LazyMarkdown";
import { useServiceRestartContext } from "@/context/ServiceRestartContext";
import {
  clearStoredUpdateStatus,
  storeUpdateStatus,
} from "@/utils/updateStatusCache";
import { TabPanelHeader } from "./TabPanelHeader";
import { PANEL_SHELL_CLASS } from "../../../layouts/tabPanelLayout";
import DesktopUpdatePanel from "./DesktopUpdatePanel";
import { isDesktopShell } from "@/utils/desktopBridge";

export const UPDATE_PANEL_CLASS =
  "min-w-0 rounded-xl border border-border bg-muted px-5 py-4.5";
export const UPDATE_PANEL_TITLE_ROW_CLASS = "mb-1.5 flex items-center gap-2";
export const UPDATE_PANEL_TITLE_ICON_CLASS =
  "flex shrink-0 text-muted-foreground";
export const UPDATE_PANEL_TITLE_CLASS =
  "m-0 text-[15px] leading-[1.35] font-semibold text-foreground";
export const UPDATE_STABLE_ROW_CLASS = "mb-4 flex items-start gap-3";
export const UPDATE_STABLE_LABEL_CLASS =
  "m-0 text-[13px] leading-[1.4] font-semibold text-foreground";
export const UPDATE_STABLE_HINT_CLASS =
  "mt-1 mb-0 text-xs leading-normal text-muted-foreground";
export const UPDATE_VERSION_GRID_CLASS =
  "mb-4 grid grid-cols-2 gap-3 max-[520px]:grid-cols-1";
export const UPDATE_VERSION_CARD_CLASS =
  "flex flex-col gap-1.5 rounded-[10px] border border-border bg-background px-4 py-3.5";
export const UPDATE_VERSION_LABEL_CLASS =
  "text-xs font-medium tracking-[0.02em] text-muted-foreground";
export const UPDATE_VERSION_VALUE_CLASS =
  "text-[20px] leading-tight font-bold tracking-[-0.02em] text-foreground tabular-nums";
export const UPDATE_NOT_CHECKED_CLASS =
  "text-sm font-normal text-muted-foreground";
export const UPDATE_VERSION_BADGE_CLASS =
  "inline-block w-fit rounded-full bg-[color-mix(in_srgb,var(--primary)_15%,transparent)] px-2 py-0.5 text-[11px] font-semibold text-primary";
export const UPDATE_ALERT_BASE_CLASS =
  "mb-3 flex items-start gap-2 rounded-lg px-3.5 py-2.5 text-[13px] leading-normal [&>svg]:mt-0.5 [&>svg]:shrink-0 [&_p]:m-0";
export const UPDATE_ALERT_ERROR_CLASS =
  "border border-[color-mix(in_srgb,#ef4444_30%,transparent)] bg-[color-mix(in_srgb,#ef4444_12%,transparent)] text-[#991b1b] dark:text-[#fca5a5]";
export const UPDATE_ACTIONS_CLASS = "mb-1 flex flex-wrap gap-2.5";
export const UPDATE_BTN_SECONDARY_CLASS =
  "inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-border bg-background px-3.5 py-2 text-[13px] font-medium text-foreground transition-all duration-150 hover:not-disabled:border-(--muted-foreground) hover:not-disabled:bg-muted disabled:cursor-not-allowed disabled:opacity-50";
export const UPDATE_BTN_PRIMARY_CLASS =
  "inline-flex cursor-pointer items-center gap-1.5 rounded-lg border-0 bg-primary px-4 py-2 text-[13px] font-semibold text-primary-foreground transition-opacity duration-150 hover:not-disabled:opacity-[0.88] disabled:cursor-not-allowed disabled:opacity-50";

const PANEL_DESC_CLASS =
  "mt-0 mb-4 text-[13px] leading-[1.55] text-muted-foreground";
const ALERT_WARN_CLASS =
  "border border-[color-mix(in_srgb,#f59e0b_30%,transparent)] bg-[color-mix(in_srgb,#f59e0b_12%,transparent)] text-[#92400e] dark:text-[#fcd34d]";
const ALERT_SUCCESS_CLASS =
  "border border-[color-mix(in_srgb,#22c55e_30%,transparent)] bg-[color-mix(in_srgb,#22c55e_12%,transparent)] text-[#166534] dark:text-[#86efac]";
const ALERT_INFO_CLASS =
  "border border-[color-mix(in_srgb,var(--primary)_25%,transparent)] bg-[color-mix(in_srgb,var(--primary)_10%,transparent)] text-muted-foreground";
const CODE_INLINE_CLASS =
  "rounded bg-[color-mix(in_srgb,var(--foreground)_10%,transparent)] px-1.5 py-0.5 font-mono text-xs";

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
      className={cn(
        UPDATE_PANEL_CLASS,
        "flex h-full min-h-0 flex-col overflow-hidden max-[960px]:h-auto max-[960px]:overflow-visible",
      )}
      aria-label={t("advancedSettings.update.guideTitle")}
    >
      <div className={cn(UPDATE_PANEL_TITLE_ROW_CLASS, "shrink-0")}>
        <span className={UPDATE_PANEL_TITLE_ICON_CLASS}>
          <BookOpen size={16} />
        </span>
        <h3 className={UPDATE_PANEL_TITLE_CLASS}>
          {t("advancedSettings.update.guideTitle")}
        </h3>
      </div>
      <p className={cn(PANEL_DESC_CLASS, "shrink-0")}>
        {t("advancedSettings.update.guideIntro")}
      </p>
      <p className="mt-0 mb-3.5 shrink-0 rounded-lg border border-[color-mix(in_srgb,var(--primary)_20%,transparent)] bg-[color-mix(in_srgb,var(--primary)_8%,transparent)] px-3 py-2.5 text-[12.5px] leading-[1.55] text-muted-foreground">
        {t("advancedSettings.update.guideDataNote")}
      </p>
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto pr-1.5 [scrollbar-gutter:stable] max-[960px]:flex-none max-[960px]:overflow-visible max-[960px]:pr-0">
        {GUIDE_METHOD_ORDER.map((key) => {
          const code = codeFor(key);
          return (
            <div
              key={key}
              className="flex flex-col gap-1.5 rounded-[10px] border border-border bg-background px-3.5 py-3"
            >
              <p className="m-0 text-[13px] font-semibold text-foreground">
                {t(`advancedSettings.update.guide.${key}.title`)}
              </p>
              <p className="m-0 text-[12.5px] leading-[1.55] text-muted-foreground">
                {t(`advancedSettings.update.guide.${key}.body`)}
              </p>
              {code && (
                <CodeBlock
                  className="mt-0.5"
                  language="bash"
                  code={code}
                  wrap
                  copyText={copyText}
                  copyLabel={t("common.copy")}
                  copiedLabel={t("common.copied")}
                />
              )}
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
      Modal.confirm({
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
  }, [runUpgrade, status, t]);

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
    <div className={cn(PANEL_SHELL_CLASS, "w-full")}>
      <TabPanelHeader
        icon={<RefreshCw size={22} />}
        title={t("advancedSettings.update.title")}
        description={t("advancedSettings.update.description")}
      />

      <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] grid-rows-[minmax(0,1fr)] items-stretch gap-5 overflow-hidden pr-3 pb-3 max-[960px]:flex max-[960px]:flex-col max-[960px]:overflow-y-auto max-md:flex-none max-md:overflow-visible max-md:p-0">
        {/* In-place version check & upgrade */}
        <section
          className={cn(
            UPDATE_PANEL_CLASS,
            "max-h-full self-start overflow-y-auto max-[960px]:max-h-none max-[960px]:self-stretch max-[960px]:overflow-visible",
          )}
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
          <p className={PANEL_DESC_CLASS}>
            {t("advancedSettings.update.panelDesc")}
          </p>

          <div className={UPDATE_STABLE_ROW_CLASS}>
            <Switch
              checked={status?.stable_only !== false}
              onChange={(checked) => void handleStableOnlyChange(checked)}
              disabled={savingStableOnly || checking || upgrading}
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
                {status?.current_version ?? "—"}
              </span>
            </div>
            <div className={UPDATE_VERSION_CARD_CLASS}>
              <span className={UPDATE_VERSION_LABEL_CLASS}>
                {t("advancedSettings.update.latestVersion")}
              </span>
              <span className={UPDATE_VERSION_VALUE_CLASS}>
                {status?.latest_version ?? (
                  <span className={UPDATE_NOT_CHECKED_CLASS}>
                    {t("advancedSettings.update.notChecked")}
                  </span>
                )}
              </span>
              <div className="flex flex-wrap gap-1.5">
                {status?.latest_is_prerelease && status?.latest_version && (
                  <span className="inline-block w-fit rounded-full bg-[color-mix(in_srgb,#f59e0b_16%,transparent)] px-2 py-0.5 text-[11px] font-semibold text-[#92400e] dark:text-[#fcd34d]">
                    {t("advancedSettings.update.prereleaseBadge")}
                  </span>
                )}
                {status?.has_update && (
                  <span className={UPDATE_VERSION_BADGE_CLASS}>
                    {t("advancedSettings.update.updateAvailable")}
                  </span>
                )}
              </div>
            </div>
          </div>

          {status?.latest_is_prerelease && status.latest_version && (
            <div className={cn(UPDATE_ALERT_BASE_CLASS, ALERT_WARN_CLASS)}>
              <AlertTriangle size={15} />
              <span>
                {t("advancedSettings.update.prereleaseHint", {
                  version: status.latest_version,
                })}
              </span>
            </div>
          )}

          {status?.is_editable && (
            <div className={cn(UPDATE_ALERT_BASE_CLASS, ALERT_WARN_CLASS)}>
              <AlertTriangle size={15} />
              <span>{t("advancedSettings.update.editableHint")}</span>
            </div>
          )}

          {status?.error && (
            <div
              className={cn(UPDATE_ALERT_BASE_CLASS, UPDATE_ALERT_ERROR_CLASS)}
            >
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
            <div className={cn(UPDATE_ALERT_BASE_CLASS, ALERT_INFO_CLASS)}>
              <Info size={15} />
              <span>
                {t("advancedSettings.update.mirrorSource", {
                  source: status.source,
                })}
              </span>
            </div>
          )}

          <div className={UPDATE_ACTIONS_CLASS}>
            <button
              type="button"
              className={UPDATE_BTN_SECONDARY_CLASS}
              onClick={handleCheck}
              disabled={checking || upgrading || restartUiLocked}
            >
              <RefreshCw
                size={14}
                className={checking ? "animate-spin" : undefined}
              />
              {checking
                ? t("advancedSettings.update.checking")
                : t("advancedSettings.update.checkButton")}
            </button>

            {isServiceMode && (
              <button
                type="button"
                className={UPDATE_BTN_SECONDARY_CLASS}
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

          {progress && (
            <div className="mt-3.5">
              {progress.status === "running" && (
                <>
                  <div className="mb-2 flex items-center gap-2 text-[13px] text-muted-foreground">
                    <RefreshCw size={13} className="animate-spin" />
                    <span>{stageLabel(progress.stage)}</span>
                  </div>
                  <div className="mb-3 h-1.5 overflow-hidden rounded-[3px] bg-(--border)">
                    <div
                      className="h-full min-w-[6%] rounded-[3px] bg-primary transition-[width] duration-400 ease-in-out"
                      style={{ width: `${progress.percent ?? 10}%` }}
                    />
                  </div>
                </>
              )}

              {progress.status === "complete" && (
                <>
                  <div
                    className={cn(UPDATE_ALERT_BASE_CLASS, ALERT_SUCCESS_CLASS)}
                  >
                    <CheckCircle size={15} />
                    <span>
                      {t("advancedSettings.update.upgradeSuccess")}
                      {progress.new_version && ` → v${progress.new_version}`}
                    </span>
                  </div>

                  {restartPhase === "idle" &&
                    !status?.desktop &&
                    (isServiceMode ? (
                      <div
                        className={cn(
                          UPDATE_ALERT_BASE_CLASS,
                          ALERT_INFO_CLASS,
                        )}
                      >
                        <AlertTriangle size={15} />
                        <div className="flex flex-col gap-2.5 [&_button]:self-start [&_p]:m-0">
                          <p>{t("advancedSettings.update.restartHint")}</p>
                          <button
                            type="button"
                            className={UPDATE_BTN_PRIMARY_CLASS}
                            onClick={requestRestart}
                          >
                            <Power size={14} />
                            {t("advancedSettings.update.restartServiceBtn")}
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div
                        className={cn(
                          UPDATE_ALERT_BASE_CLASS,
                          ALERT_INFO_CLASS,
                        )}
                      >
                        <AlertTriangle size={15} />
                        <div>
                          <p>{t("advancedSettings.update.restartHint")}</p>
                          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                            <code className={CODE_INLINE_CLASS}>
                              octop service restart
                            </code>
                            <span className="text-xs text-muted-foreground">
                              /
                            </span>
                            <code className={CODE_INLINE_CLASS}>octop run</code>
                          </div>
                        </div>
                      </div>
                    ))}
                </>
              )}

              {progress.status === "error" && (
                <div
                  className={cn(
                    UPDATE_ALERT_BASE_CLASS,
                    UPDATE_ALERT_ERROR_CLASS,
                  )}
                >
                  <XCircle size={15} />
                  <div>
                    <p>
                      {t("advancedSettings.update.upgradeFailed")}:{" "}
                      {progress.error}
                    </p>
                    {progress.mirror_errors &&
                      progress.mirror_errors.length > 0 && (
                        <div className="mt-2">
                          <p className="mt-0 mb-1 text-xs font-semibold opacity-90">
                            {t("advancedSettings.update.mirrorErrorsTitle")}
                          </p>
                          <ul className="m-0 pl-4.5 text-xs leading-[1.45] wrap-break-word opacity-85 [&_code]:font-mono [&_code]:text-[11px]">
                            {progress.mirror_errors.map((err) => (
                              <li key={err}>
                                <code className={CODE_INLINE_CLASS}>{err}</code>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    <p className="mt-1.5 text-xs opacity-75">
                      {t("advancedSettings.update.manualUpgradeHint")}
                    </p>
                  </div>
                </div>
              )}
            </div>
          )}

          {status?.has_update && status.release_notes && (
            <Collapse
              className="mt-3.5"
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
