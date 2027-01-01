import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { EARLY_IPC } from "./early-ipc";
import { IPC_CHANNELS } from "./ipc-contract";

test("IPC_CHANNELS values are unique and namespaced with octop:", () => {
  const values = Object.values(IPC_CHANNELS);
  assert.ok(values.length > 0);
  const unique = new Set(values);
  assert.equal(unique.size, values.length, "IPC_CHANNELS must not contain duplicate channel names");
  for (const channel of values) {
    assert.match(channel, /^octop:[a-z0-9:-]+$/);
  }
});

test("EARLY_IPC does not collide with IPC_CHANNELS and matches preload/index.ts", () => {
  const mainChannels = new Set<string>(Object.values(IPC_CHANNELS));
  for (const channel of Object.values(EARLY_IPC)) {
    assert.match(channel, /^octop:[a-z0-9:-]+$/);
    assert.equal(
      mainChannels.has(channel),
      false,
      `EARLY_IPC channel "${channel}" must stay separate from IPC_CHANNELS`,
    );
  }

  // preload/index.ts keeps the restart channel inline to avoid a shared Rollup chunk.
  const preloadIndex = readFileSync(new URL("../preload/index.ts", import.meta.url), "utf8");
  assert.ok(
    preloadIndex.includes(`ipcRenderer.send("${EARLY_IPC.restart}")`),
    "preload/index.ts restart channel must stay in sync with EARLY_IPC.restart",
  );
});
