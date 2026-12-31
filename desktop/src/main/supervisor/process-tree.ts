import { spawn, type ChildProcess, type SpawnOptions } from "node:child_process";
import { join } from "node:path";

/**
 * Spawn the Python sidecar as its own process group (POSIX) and tear it down
 * task-safely: graceful stop first, then the whole tree on timeout (§3.1/§3.4).
 */

export interface SidecarLaunch {
  executable: string;
  args: string[];
  env: NodeJS.ProcessEnv;
  cwd: string;
}

/** Build the child env, pinning loopback + assigned port and never writing config. */
export function buildSidecarEnv(
  base: NodeJS.ProcessEnv,
  options: {
    octopHome: string;
    portableDir: string;
    port: number;
    bindHost: string;
  },
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...base };
  env.OCTOP_HOME = options.octopHome;
  env.OCTOP_GREEN_PACKAGES = joinPortable(options.portableDir);
  env.OCTOP_BIND_HOST = options.bindHost;
  env.OCTOP_PORT = String(options.port);
  env.OCTOP_DESKTOP_SHELL = "1";
  env.OCTOP_SHELL_SHUTDOWN_STDIN = "1";
  env.PYTHONNOUSERSITE = "1";
  // Bytecode must not be written next to the sources. On macOS those sources
  // live inside the app bundle; on Windows they live in the install dir.
  env.PYTHONPYCACHEPREFIX = join(options.octopHome, "pyc");
  // Desktop builds have no account system: the wizard password gate is off, so
  // a fresh install never shows the setup password. The frontend reads
  // `wizard_password_required` from /api/setup/status and hides the field on its
  // own; nothing here is UI-specific.
  //
  // The access-token TTL stays at the server default: the Dashboard renews it
  // while in use (sliding renewal) and the shell holds a device credential for
  // cold starts, so a long-lived token is no longer needed to avoid a sign-in
  // wall.
  env.OCTOP_REQUIRE_SETUP_PASSWORD = "0";
  // The launch.py bootstrap handles runtime + .pth itself; an inherited
  // PYTHONPATH would shadow the bundled site-packages, so drop it.
  delete env.PYTHONPATH;
  return env;
}

function joinPortable(portableDir: string): string {
  return join(portableDir, "packages");
}

export function spawnSidecar(launch: SidecarLaunch): ChildProcess {
  const options: SpawnOptions = { cwd: launch.cwd, env: launch.env, stdio: ["pipe", "pipe", "pipe"] };
  if (process.platform !== "win32") {
    options.detached = true; // own process group → kill the whole tree with one signal
  }
  return spawn(launch.executable, launch.args, options);
}

/** Send SIGTERM to the whole process group (POSIX) or taskkill /T /F on SIGKILL (Windows). */
export function signalTree(child: ChildProcess, signal: "SIGTERM" | "SIGKILL"): void {
  if (child.pid === undefined || !isRunning(child)) return;
  if (process.platform === "win32") {
    // Graceful shutdown on Windows uses stdin EOF; taskkill without /F cannot
    // signal a consoleless Python process.
    if (signal !== "SIGKILL") return;
    const killer = spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
      stdio: "ignore",
      windowsHide: true,
      timeout: 1_500,
    });
    // If taskkill is unavailable, at least terminate the child we still own.
    // Replacement additionally requires the listener to have been released.
    const fallback = (): void => {
      if (isRunning(child)) child.kill("SIGKILL");
    };
    killer.once("error", fallback);
    killer.once("exit", (code) => {
      if (code !== 0) fallback();
    });
    return;
  }
  try {
    process.kill(-child.pid, signal);
  } catch {
    // Group already gone — nothing left to signal.
  }
}

export function isRunning(child: ChildProcess): boolean {
  return child.exitCode === null && child.signalCode === null;
}
