import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { SidecarSupervisor } from "./sidecar";

/**
 * §6.3 refuses an install unless Python exited BY ITSELF with code 0, so `stop`
 * has to distinguish "honoured SIGTERM" from "had to be SIGKILLed".
 *
 * That distinction only exists on POSIX: Windows has no SIGTERM to honour, and
 * `process-tree.ts` reaps the tree with `taskkill /T /F` instead, where "did the
 * child handle the signal" is not a question that can be asked. The three tests
 * below therefore carry `posixOnly` rather than pretending the platforms agree —
 * the Windows teardown path is covered by hand, not here.
 */
const posixOnly =
  process.platform === "win32"
    ? { skip: "POSIX signal semantics; Windows reaps via taskkill /T /F" }
    : {};

async function removeTemp(dir: string): Promise<void> {
  const deadline = Date.now() + 2_000;
  for (;;) {
    try {
      await rm(dir, { recursive: true, force: true });
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if ((code !== "EBUSY" && code !== "EPERM" && code !== "ENOTEMPTY") || Date.now() >= deadline) throw error;
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 50));
    }
  }
}

async function waitForFile(path: string, timeoutMs = 3_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (existsSync(path)) return;
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 20));
  }
  throw new Error(`timed out waiting for ${path}`);
}

async function withSupervisor(
  handler: string,
  fn: (supervisor: SidecarSupervisor) => Promise<void>,
): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), "octop-sidecar-"));
  const marker = join(dir, "ready");
  // The marker file tells us the signal handler is installed before we signal.
  const script = [
    "const fs = require('node:fs');",
    `process.on('SIGTERM', () => { ${handler} });`,
    "fs.writeFileSync(process.argv[1], 'ready');",
    "setInterval(() => {}, 1000);",
  ].join("");
  const supervisor = new SidecarSupervisor({
    executable: process.execPath,
    args: ["-e", script, marker],
    env: process.env,
    cwd: dir,
    port: 1,
  });
  try {
    supervisor.start();
    await waitForFile(marker);
    await fn(supervisor);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test("stop() reports a clean exit when the child exits 0 on SIGTERM", posixOnly, async () => {
  await withSupervisor("process.exit(0);", async (supervisor) => {
    const exit = await supervisor.stop(5_000);
    assert.deepEqual(exit, { clean: true, exitCode: 0 });
  });
});

test("stop() reports clean exit 0 when the child exits on stdin EOF", async () => {
  const dir = await mkdtemp(join(tmpdir(), "octop-sidecar-"));
  const marker = join(dir, "ready");
  const script = [
    "const fs = require('node:fs');",
    "process.on('SIGTERM', () => {});",
    "process.stdin.resume();",
    "process.stdin.on('end', () => process.exit(0));",
    "fs.writeFileSync(process.argv[1], 'ready');",
  ].join("");
  const supervisor = new SidecarSupervisor({
    executable: process.execPath,
    args: ["-e", script, marker],
    env: process.env,
    cwd: dir,
    port: 1,
  });
  try {
    supervisor.start();
    await waitForFile(marker);
    const exit = await supervisor.stop(5_000);
    assert.deepEqual(exit, { clean: true, exitCode: 0 });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("stop() reports unclean when the child ignores SIGTERM", posixOnly, async () => {
  await withSupervisor("/* keep running */", async (supervisor) => {
    const exit = await supervisor.stop(300);
    assert.equal(exit.clean, false);
    assert.equal(exit.exitCode, null);
  });
});

test("stop() reports unclean when the child exits non-zero", posixOnly, async () => {
  await withSupervisor("process.exit(3);", async (supervisor) => {
    const exit = await supervisor.stop(5_000);
    assert.deepEqual(exit, { clean: false, exitCode: 3 });
  });
});

test("start() on a non-executable interpreter fails without an uncaught exception", posixOnly, async () => {
  const dir = await mkdtemp(join(tmpdir(), "octop-sidecar-"));
  const executable = join(dir, "python3");
  await writeFile(executable, "python3.12", { mode: 0o666 });
  const supervisor = new SidecarSupervisor({
    executable,
    args: ["run"],
    env: process.env,
    cwd: dir,
    port: 1,
  });
  try {
    supervisor.start();
    const deadline = Date.now() + 2_000;
    while (supervisor.isRunning() && Date.now() < deadline) {
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 20));
    }
    assert.equal(supervisor.isRunning(), false);
    assert.match(supervisor.outputTail(), /EACCES/);
  } finally {
    await supervisor.stop(200);
    await rm(dir, { recursive: true, force: true });
  }
});

test("stop() is a no-op when the sidecar was never started", async () => {
  const supervisor = new SidecarSupervisor({
    executable: process.execPath,
    args: ["-e", "setInterval(() => {}, 1000);"],
    env: process.env,
    cwd: process.cwd(),
    port: 1,
  });
  assert.deepEqual(await supervisor.stop(50), { clean: true, exitCode: null });
});

test("outputTail keeps the end of the child's stderr", async () => {
  const dir = await mkdtemp(join(tmpdir(), "octop-sidecar-"));
  const marker = join(dir, "ready");
  const script = [
    "const fs = require('node:fs');",
    "process.stderr.write('x'.repeat(80000) + 'END');",
    "fs.writeFileSync(process.argv[1], 'ready');",
    "setInterval(() => {}, 1000);",
  ].join("");
  const supervisor = new SidecarSupervisor({
    executable: process.execPath,
    args: ["-e", script, marker],
    env: process.env,
    cwd: dir,
    port: 1,
  });
  try {
    supervisor.start();
    await waitForFile(marker);
    const deadline = Date.now() + 3_000;
    while (!supervisor.outputTail().endsWith("END") && Date.now() < deadline) {
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 20));
    }
    const tail = supervisor.outputTail();
    assert.equal(tail.endsWith("END"), true);
    assert.ok(tail.length <= 64 * 1024);
    assert.ok(tail.length > "END".length);
  } finally {
    await supervisor.stop(1_000);
    await removeTemp(dir);
  }
});

test("stop() is a no-op after the child already exited", async () => {
  const dir = await mkdtemp(join(tmpdir(), "octop-sidecar-"));
  const marker = join(dir, "ready");
  const supervisor = new SidecarSupervisor({
    executable: process.execPath,
    args: ["-e", "require('node:fs').writeFileSync(process.argv[1], 'ready');", marker],
    env: process.env,
    cwd: dir,
    port: 1,
  });
  try {
    supervisor.start();
    await waitForFile(marker);
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 100));
    assert.deepEqual(await supervisor.stop(50), { clean: true, exitCode: null });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
