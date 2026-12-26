import { app, BrowserWindow, dialog, net, shell } from "electron";
import { spawn } from "node:child_process";
import { promises as fs } from "node:fs";
import { join } from "node:path";

import {
  IPC_CHANNELS,
  type ShellUpdatePhase,
  type UpdateCheckResult,
} from "../../shared/ipc-contract";
import type { WsRelay } from "../protocol/ws-relay";
import type { ClientSettingsStore } from "../storage/client-settings";
import type { SidecarSupervisor } from "../supervisor/sidecar";
import { downloadToFile } from "./download";
import { installUpdate, type InstallOutcome, type InstallerKind } from "./installer";
import {
  channelHeadTag,
  manifestFromDownloadsResponse,
  platformAssetKey,
  selectRelease,
  type DownloadManifest,
  type SelectedRelease,
} from "./update-coordinator";

const UPDATE_ENDPOINT = "https://octop.cloud/api/downloads";

/** Upgrade wait. Same window as OCTOP_UPDATE_GRACE_SECONDS in installer.nsh. */
export const UPDATE_STOP_GRACE_MS = 5 * 60 * 1000;

function errorMessageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

async function showShellMessage(
  win: BrowserWindow | null,
  message: string,
  detail: string,
): Promise<void> {
  const options = { type: "info" as const, buttons: ["好"], message, detail, noLink: true };
  if (win) await dialog.showMessageBox(win, options);
  else await dialog.showMessageBox(options);
}

async function showShellError(
  win: BrowserWindow | null,
  message: string,
  detail: string,
): Promise<void> {
  const options = {
    type: "error" as const,
    buttons: ["好"],
    message,
    detail,
    noLink: true,
  };
  if (win) await dialog.showMessageBox(win, options);
  else await dialog.showMessageBox(options);
}

/** Temp staging area for installers — never inside OCTOP_HOME (user data). */
function updateDownloadDir(): string {
  return join(app.getPath("temp"), "octop-update");
}

function sendUpdateProgress(
  win: BrowserWindow | null,
  phase: ShellUpdatePhase,
  percent: number | null,
): void {
  if (!win || win.isDestroyed()) return;
  const bounded =
    percent == null || !Number.isFinite(percent)
      ? null
      : Math.max(0, Math.min(100, Math.round(percent)));
  win.webContents.send(IPC_CHANNELS.updateProgress, { phase, percent: bounded });
}

async function handOffToInstaller(kind: InstallerKind, path: string): Promise<void> {
  if (kind === "appimage") await fs.chmod(path, 0o755);
  if (process.platform === "win32" && (kind === "exe" || kind === "msi")) {
    // NSIS/MSI must replace the running shell: start the installer detached and
    // let this process exit right after (§6.3 step 3).
    spawn(path, [], { detached: true, stdio: "ignore" }).unref();
    return;
  }
  const failure = await shell.openPath(path);
  if (failure) throw new Error(failure);
}

export interface ShellUpdaterDeps {
  getAppVersion: () => string;
  getSettingsStore: () => ClientSettingsStore;
  getSupervisor: () => SidecarSupervisor | null;
  getWsRelay: () => WsRelay | null;
  setApiAdmissionClosed: (closed: boolean) => void;
  startBackend: () => Promise<boolean>;
}

export interface ShellUpdater {
  checkForUpdates: () => Promise<UpdateCheckResult>;
  installShellUpdate: (sender: Electron.WebContents) => Promise<void>;
}

export function createShellUpdater(deps: ShellUpdaterDeps): ShellUpdater {
  let updateInFlight = false;

  async function fetchUpdateManifest(): Promise<{
    manifest: DownloadManifest;
    stableOnly: boolean;
  }> {
    const settings = deps.getSettingsStore().load();
    const res = await net.fetch(UPDATE_ENDPOINT, { cache: "no-store" });
    if (!res.ok) throw new Error(`downloads endpoint returned ${res.status}`);
    return {
      manifest: manifestFromDownloadsResponse(await res.json()),
      stableOnly: settings.stableOnly,
    };
  }

  async function resolveSelectedRelease(): Promise<SelectedRelease | null> {
    const { manifest, stableOnly } = await fetchUpdateManifest();
    return selectRelease(
      manifest,
      deps.getAppVersion(),
      platformAssetKey(process.platform, process.arch),
      stableOnly,
    );
  }

  /** Stop Python cleanly and restart it when the installer never took over. */
  async function restartBackend(win: BrowserWindow | null): Promise<void> {
    const ready = await deps.startBackend();
    if (ready) {
      deps.setApiAdmissionClosed(false);
      win?.webContents.reload();
    }
  }

  async function runShellUpdate(
    win: BrowserWindow | null,
    selected: SelectedRelease,
  ): Promise<InstallOutcome> {
    updateInFlight = true;
    sendUpdateProgress(win, "downloading", 0);
    try {
      const dir = updateDownloadDir();
      // Start from an empty staging dir so an aborted earlier attempt cannot be
      // mistaken for (or re-used as) this download.
      await fs.rm(dir, { recursive: true, force: true });
      await fs.mkdir(dir, { recursive: true });
      let lastDownloadPercent = 0;
      const outcome = await installUpdate(selected, {
        download: async (plan) => {
          const dest = join(dir, plan.filename);
          await downloadToFile(plan.url, dest, net.fetch, {
            onProgress: (received, total) => {
              if (total <= 0) return;
              win?.setProgressBar(received / total);
              const percent = Math.round((received / total) * 100);
              if (percent === lastDownloadPercent) return;
              lastDownloadPercent = percent;
              sendUpdateProgress(win, "downloading", percent);
            },
          });
          return dest;
        },
        // §6.1 assets carry no digest; the URL is already pinned to https on
        // download.octop.cloud by isValidAssetUrl() before it reaches this point.
        verify: async () => true,
        stopSidecar: async () => {
          // §6.3 step 1 — refuse new API admissions, then ask Python to exit.
          // Quit keeps the short default grace. An upgrade waits the same
          // OCTOP_UPDATE_GRACE_SECONDS the Windows installer waits for this
          // process, so a busy sidecar can still exit 0. The settings page
          // advances by elapsed time; Windows pulses the taskbar.
          deps.setApiAdmissionClosed(true);
          deps.getWsRelay()?.closeConnections();
          const supervisor = deps.getSupervisor();
          if (!supervisor) return { clean: true, exitCode: null };
          win?.setProgressBar(process.platform === "win32" ? 2 : 1);
          sendUpdateProgress(win, "stopping", 0);
          const started = Date.now();
          let lastPercent = 0;
          const ticker = setInterval(() => {
            const elapsed = Date.now() - started;
            const percent = Math.min(99, Math.round((elapsed / UPDATE_STOP_GRACE_MS) * 100));
            if (percent === lastPercent) return;
            lastPercent = percent;
            sendUpdateProgress(win, "stopping", percent);
          }, 250);
          try {
            const exit = await supervisor.stop(UPDATE_STOP_GRACE_MS);
            if (exit.clean && !(await supervisor.canReplace())) return { ...exit, clean: false };
            return exit;
          } finally {
            clearInterval(ticker);
          }
        },
        handOff: (kind, installerPath) => {
          sendUpdateProgress(win, "installing", 100);
          return handOffToInstaller(kind, installerPath);
        },
        onHandOffFailure: async () => {
          await restartBackend(win);
        },
      });
      if (!outcome.ok && outcome.reason === "unclean-exit") {
        await restartBackend(win);
      }
      return outcome;
    } finally {
      win?.setProgressBar(-1);
      updateInFlight = false;
    }
  }

  return {
    async checkForUpdates(): Promise<UpdateCheckResult> {
      const appVersion = deps.getAppVersion();
      try {
        const { manifest, stableOnly } = await fetchUpdateManifest();
        const platform = platformAssetKey(process.platform, process.arch);
        // Channel head is what the page shows, even when it is not an upgrade.
        // The installable selection still has to be newer and carry a local asset.
        const listed = channelHeadTag(manifest, stableOnly);
        const selected = selectRelease(manifest, appVersion, platform, stableOnly);
        if (!selected) {
          return {
            status: "up-to-date",
            currentVersion: appVersion,
            latestVersion: listed,
            error: null,
          };
        }
        return {
          status: "update-available",
          currentVersion: appVersion,
          latestVersion: selected.tag,
          error: null,
        };
      } catch (err) {
        return {
          status: "error",
          currentVersion: appVersion,
          latestVersion: null,
          error: errorMessageOf(err),
        };
      }
    },

    async installShellUpdate(sender: Electron.WebContents): Promise<void> {
      // The page already confirmed. Ignore every argument and re-select the
      // release here, so the renderer cannot name a package URL (§6.2).
      if (updateInFlight) return;
      const appVersion = deps.getAppVersion();
      const win = BrowserWindow.fromWebContents(sender) ?? BrowserWindow.getAllWindows()[0] ?? null;

      let selected: SelectedRelease | null;
      try {
        selected = await resolveSelectedRelease();
      } catch (err) {
        await showShellError(win, "检查更新失败", errorMessageOf(err));
        return;
      }
      if (!selected) {
        await showShellMessage(win, "已是最新版本", `当前版本 ${appVersion}。`);
        return;
      }

      const outcome = await runShellUpdate(win, selected);
      if (!outcome.ok) {
        sendUpdateProgress(win, "error", null);
        await showShellError(win, "升级失败", outcome.message);
        return;
      }
      // §6.3 step 3: the installer owns the rest — hand it our exit.
      app.quit();
    },
  };
}
