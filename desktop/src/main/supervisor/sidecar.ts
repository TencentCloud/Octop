import type { ChildProcess } from "node:child_process";
import { HEALTH_TIMEOUT_MS, monitorHealth, waitForHealth, type HealthProbe } from "./health";
import { isRunning, signalTree, spawnSidecar } from "./process-tree";
import { waitForPortRelease } from "./random-port";

/**
 * Owns ONE sidecar process per app launch (§3.1/§3.3). It spawns the Python
 * runtime on an OS-assigned loopback port, waits for ``/api/health``, and tears
 * down only that process tree on exit.
 */

export interface SidecarConfig {
  executable: string;
  args: string[];
  env: NodeJS.ProcessEnv;
  cwd: string;
  port: number;
  /** Fired once, after the child has exited. ``output`` is the retained tail. */
  onExit?: (notice: SidecarExitNotice) => void;
  /** Enables a short post-readiness monitor. Never restarts a live child. */
  onStall?: (sample: number) => void;
}

export interface SidecarExitNotice {
  code: number | null;
  signal: NodeJS.Signals | null;
  requested: boolean;
  output: string;
}

/** Recent sidecar stdout/stderr kept for a startup failure. Not a second octop.log. */
const OUTPUT_TAIL_MAX = 64 * 1024;

export interface SidecarExit {
  /** ``true`` only when the process exited by itself with code 0 (§6.3). */
  clean: boolean;
  exitCode: number | null;
}

export class SidecarSupervisor {
  private child: ChildProcess | null = null;
  private port: number;
  private tail = "";
  private failed = false;
  private notifiedExit = false;
  private readonly config: SidecarConfig;
  private readonly cancellation = new AbortController();
  private stopping?: Promise<SidecarExit>;

  // Plain field assignment (no TS parameter property) keeps this module loadable
  // by Node's strip-only TypeScript mode, so the tests can import it directly.
  constructor(config: SidecarConfig) {
    this.config = config;
    this.port = config.port;
  }

  start(): void {
    if (this.child) throw new Error("Sidecar already started");
    this.child = spawnSidecar(this.config);
    this.child.stdin?.on("error", () => {});
    this.child.stdout?.on("data", (chunk: unknown) => this.note(chunk));
    this.child.stderr?.on("data", (chunk: unknown) => this.note(chunk));
    // An unhandled 'error' (EACCES, ENOENT) becomes an uncaught exception and
    // Electron's native dialog. Record it so the health check fails immediately.
    this.child.on("error", (err: Error) => {
      this.note(`${err.name}: ${err.message}\n`);
      // An error after spawn (for example a failed kill) is not proof of exit.
      if (this.child?.pid !== undefined) return;
      this.failed = true;
      this.notifyExit(null, null);
    });
    this.child.on("exit", (code, signal) => {
      this.notifyExit(code, signal);
    });
  }

  private notifyExit(code: number | null, signal: NodeJS.Signals | null): void {
    if (this.notifiedExit) return;
    this.notifiedExit = true;
    const requested = this.cancellation.signal.aborted;
    this.cancellation.abort();
    this.config.onExit?.({ code, signal, requested, output: this.tail });
  }

  /** Stdout/stderr retained from this process, capped at 64 KiB. */
  outputTail(): string {
    return this.tail;
  }

  private note(chunk: unknown): void {
    const text = typeof chunk === "string" ? chunk : Buffer.isBuffer(chunk) ? chunk.toString("utf8") : "";
    if (!text) return;
    this.tail = (this.tail + text).slice(-OUTPUT_TAIL_MAX);
  }

  get pid(): number | undefined {
    return this.child?.pid;
  }

  private readonly probe: HealthProbe = async (signal) => {
    const res = await fetch(`http://127.0.0.1:${this.port}/api/health`, {
      cache: "no-store",
      redirect: "error",
      signal,
    });
    if (!res.ok) {
      await res.body?.cancel();
      return { ok: false };
    }
    return { ok: true, body: await res.json() };
  };

  private sample(): void {
    // The Windows stdin watcher runs independently of asyncio. EOF still stops it.
    const input = this.child?.stdin;
    if (this.config.onStall && input?.writable) input.write("?");
  }

  /** Poll only THIS process's port until ``/api/health`` matches the contract. */
  async waitUntilReady(timeoutMs = HEALTH_TIMEOUT_MS): Promise<boolean> {
    if (!this.isRunning()) return false;
    const { signal } = this.cancellation;
    const ready = await waitForHealth(this.probe, { timeoutMs, signal });
    if (signal.aborted) return false;
    if (!ready) {
      this.sample();
      await this.stop();
      return false;
    }
    const { onStall } = this.config;
    if (onStall) {
      void monitorHealth(this.probe, signal, (sample) => {
        this.sample();
        onStall(sample);
      });
    }
    return true;
  }

  async canReplace(): Promise<boolean> {
    return !this.isRunning() && waitForPortRelease(this.port);
  }

  isRunning(): boolean {
    return this.child !== null && !this.failed && isRunning(this.child);
  }

  /**
   * Graceful stop, then force-kill the whole tree after a grace window (§3.4).
   * The result tells the update flow whether Python really exited on its own:
   * a SIGKILLed (or non-zero) sidecar must never be replaced under (§6.3).
   */
  stop(graceMs = 5_000): Promise<SidecarExit> {
    if (this.stopping) return this.stopping;
    const child = this.child;
    if (!child || !this.isRunning()) {
      return Promise.resolve({ clean: !child || child.exitCode === 0, exitCode: null });
    }
    this.cancellation.abort();
    this.stopping = this.stopChild(child, graceMs).finally(() => {
      // A failed taskkill can be retried. Never turn a forced exit into a clean one.
      if (this.isRunning()) this.stopping = undefined;
    });
    return this.stopping;
  }

  private async stopChild(child: ChildProcess, graceMs: number): Promise<SidecarExit> {
    try {
      child.stdin?.end();
    } catch {
      // Pipe already closed.
    }
    signalTree(child, "SIGTERM");
    await this.waitForExit(child, graceMs);
    if (this.isRunning()) {
      signalTree(child, "SIGKILL");
      // taskkill returns before the process is gone. Windows will not delete a
      // directory that is still that process's cwd, so wait for the exit.
      await this.waitForExit(child, 2_000);
      return { clean: false, exitCode: null };
    }
    return { clean: child.exitCode === 0, exitCode: child.exitCode };
  }

  private async waitForExit(child: ChildProcess, ms: number): Promise<void> {
    if (!this.isRunning()) return;
    await new Promise<void>((resolve) => {
      const done = (): void => {
        clearTimeout(timer);
        child.off("exit", done);
        resolve();
      };
      const timer = setTimeout(done, ms);
      child.once("exit", done);
    });
  }
}
