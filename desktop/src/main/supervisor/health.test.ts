import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";

import { monitorHealth, waitForHealth } from "./health";

test("a probe that ignores cancellation still cannot outlive the startup deadline", async () => {
  const ready = await waitForHealth(() => new Promise(() => {}), { timeoutMs: 40 });
  assert.equal(ready, false);
});

test("a stalled attempt is aborted and the next valid response can still win", async () => {
  let attempts = 0;
  const ready = await waitForHealth(async (signal) => {
    attempts++;
    if (attempts === 1) await delay(10_000, undefined, { signal });
    return { ok: true, body: { ok: attempts > 2 } };
  }, { timeoutMs: 5_000, intervalMs: 5 });
  assert.equal(ready, true);
  assert.equal(attempts, 3);
});

test("a healthy monitor expires without collecting samples", async () => {
  const samples: number[] = [];
  await monitorHealth(
    async () => ({ ok: true, body: { ok: true } }),
    new AbortController().signal,
    (index) => samples.push(index),
    { intervalMs: 5, durationMs: 100 },
  );
  assert.deepEqual(samples, []);
});

test("the first-chat monitor resets on success, then samples a sustained stall only three times", async () => {
  let attempts = 0;
  const samples: number[][] = [];
  await monitorHealth(async () => {
    attempts++;
    return { ok: true, body: { ok: attempts === 3 } };
  }, new AbortController().signal, (index) => samples.push([attempts, index]), {
    intervalMs: 5,
    durationMs: 2_000,
  });
  assert.deepEqual(samples, [[6, 1], [7, 2], [8, 3]]);
});

test("stopping the first-chat monitor aborts a pending read and suppresses late samples", async () => {
  const stop = new AbortController();
  const samples: number[] = [];
  let attempts = 0;
  await monitorHealth(async (signal) => {
    if (++attempts === 3) {
      setTimeout(() => stop.abort(), 10);
      await delay(10_000, undefined, { signal });
    }
    return { ok: false };
  }, stop.signal, (index) => samples.push(index), { intervalMs: 5, durationMs: 2_000 });
  assert.equal(attempts, 3);
  assert.deepEqual(samples, []);
});
