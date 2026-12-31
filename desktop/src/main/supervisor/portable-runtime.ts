import { app } from "electron";
import { constants as fsConstants, existsSync, promises as fs } from "node:fs";
import { join } from "node:path";

import { resolveAppVersion } from "../app-version";
import { desktopLog } from "../log/desktop-log";
import {
  bundledDashboardDir,
  classifyRuntime,
  extractPortableZip,
  installedRuntimeDir,
  portableZipName,
  type BundledPortable,
  type LocalRuntime,
} from "./runtime-extractor";
import { sha256File } from "./sha256";
import { compareVersions } from "./version";

export interface PortableManifestFile {
  version: string;
  sha256: string;
}

export function dashboardRoot(portableDir: string): string {
  const override = (process.env.OCTOP_DASHBOARD_DIR ?? "").trim();
  if (override) return override;
  return bundledDashboardDir(portableDir);
}

/** Map to the green-pack naming used by desktop/portable (`darwin-arm64`, …). */
export function portablePlatformTag(): string {
  const arch = process.arch === "arm64" ? "arm64" : "amd64";
  if (process.platform === "darwin") return `darwin-${arch}`;
  if (process.platform === "win32") return `windows-${arch}`;
  return `linux-${arch}`;
}

export function portableZipPath(resourcesDir: string, appVersion: string): string {
  // CI places one zip at resources/portable.
  return join(resourcesDir, "portable", portableZipName(portablePlatformTag(), appVersion));
}

export async function readBundledPortable(resourcesDir: string): Promise<BundledPortable> {
  const manifest = JSON.parse(
    await fs.readFile(join(resourcesDir, "portable", "portable-version.json"), "utf8"),
  ) as PortableManifestFile;
  return { version: manifest.version, sha256: manifest.sha256 };
}

export async function readLocalRuntime(octopHome: string): Promise<LocalRuntime> {
  const versionPath = join(octopHome, "portable", "version.json");
  let version: string | null = null;
  try {
    const raw = JSON.parse(await fs.readFile(versionPath, "utf8")) as { version?: unknown };
    version = typeof raw.version === "string" ? raw.version : null;
  } catch {
    version = null;
  }
  const interpreterPath = join(
    octopHome,
    "portable",
    "runtime",
    process.platform === "win32" ? "python.exe" : "bin/python3",
  );
  let interpreterExists = false;
  try {
    // X_OK, not F_OK. A previous extract could leave `python3` as a mode-0666
    // text file where the archive stored a symlink. The path exists, spawn
    // fails with EACCES, and a same-version launch would otherwise skip
    // extraction forever. On Windows X_OK is the same check as F_OK.
    await fs.access(interpreterPath, fsConstants.X_OK);
    interpreterExists = true;
  } catch {
    interpreterExists = false;
  }
  return { version, interpreterExists };
}

/**
 * The one product version (shell + Dashboard + runtime share a release). Read
 * the bundled portable manifest first, then the dev runtime, and only then fall
 * back to `package.json` — see `app-version.ts` for why the placeholder there
 * must not win.
 */
export async function resolveProductVersion(resourcesDir: string): Promise<string> {
  return resolveAppVersion({
    readBundled: async () => (await readBundledPortable(resourcesDir)).version,
    readDevRuntime: async () => {
      const dir = (process.env.OCTOP_PORTABLE_DIR ?? "").trim();
      if (!dir) return null;
      const raw = JSON.parse(await fs.readFile(join(dir, "version.json"), "utf8")) as {
        version?: unknown;
      };
      return typeof raw.version === "string" ? raw.version : null;
    },
    readPackage: () => app.getVersion(),
  });
}

export async function writeLocalVersion(octopHome: string, version: string): Promise<void> {
  const dir = join(octopHome, "portable");
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(
    join(dir, "version.json"),
    JSON.stringify({ version, sha256: "" }, null, 2),
    "utf8",
  );
}

export type PortableRuntimeResult =
  | { ok: true; portableDir: string }
  | { ok: false; message: string; detail?: string };

export async function preparePortableRuntime(options: {
  octopHome: string;
  appVersion: string;
  resourcesDir: string;
  errorDetail: (detail?: string) => string | undefined;
}): Promise<PortableRuntimeResult> {
  const { octopHome, appVersion, resourcesDir, errorDetail } = options;

  // Local dev escape hatch: point at an already-extracted runtime (e.g. the one
  // `pnpm dev:runtime` writes to .dev-runtime) and skip bundling/extraction.
  // Packaged Windows (NSIS → resources/sidecar) and macOS (expanded before
  // signing → resources/portable) already contain the tree; do not unzip again.
  const devPortableDir = (process.env.OCTOP_PORTABLE_DIR ?? "").trim();
  let portableDir = devPortableDir;
  if (!portableDir) {
    const installed = installedRuntimeDir(resourcesDir, process.platform, existsSync);
    if (installed) {
      portableDir = installed;
      desktopLog().info(`runtime installed at ${installed}`);
    }
  }

  if (portableDir) {
    return { ok: true, portableDir };
  }

  // A package that still ships only the zip (not the Win/mac/Linux installers):
  // version guard (§2.3) then atomic extract into OCTOP_HOME. Must run BEFORE spawning Python.
  portableDir = join(octopHome, "portable");
  try {
    const bundled = await readBundledPortable(resourcesDir);
    const local = await readLocalRuntime(octopHome);
    const decision = classifyRuntime(bundled, local, compareVersions);

    desktopLog().info(
      `runtime ${decision.action} (${decision.reason}) bundled=${bundled.version} local=${local.version ?? "none"}`,
    );
    if (decision.action === "stop") {
      return {
        ok: false,
        message: `检测到本机运行时版本为 ${decision.localVersion}，当前安装的是 ${bundled.version}。这是手动覆盖安装的旧版，已停止启动，并保留了现有运行时。`,
        detail: errorDetail(`运行时目录: ${portableDir}`),
      };
    }

    if (decision.action === "extract" || decision.action === "replace") {
      const zip = portableZipPath(resourcesDir, appVersion);
      const digest = await sha256File(zip);
      if (digest !== bundled.sha256) {
        desktopLog().error(`portable zip sha256 mismatch file=${zip}`);
        return {
          ok: false,
          message: "随包运行时校验失败（SHA-256 不匹配），为避免执行被篡改的文件，已停止启动。",
          detail: errorDetail(`文件: ${zip}\n期望: ${bundled.sha256}\n实际: ${digest}`),
        };
      }
      extractPortableZip(zip, portableDir);
      await writeLocalVersion(octopHome, bundled.version);
    }
    return { ok: true, portableDir };
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    desktopLog().error(`portable runtime preparation failed: ${detail}`);
    return {
      ok: false,
      message: "准备便携运行时（解压或校验）时出错，已停止启动。",
      detail: errorDetail(detail),
    };
  }
}
