import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

import { EARLY_IPC } from "../shared/early-ipc";

const mockKey = "__OCTOP_PRELOAD_EARLY_TEST_MOCK__";
const state = {
  exposed: new Map<string, unknown>(),
  sendCalls: [] as Array<{ channel: string; args: unknown[] }>,
};
(globalThis as Record<string, unknown>)[mockKey] = state;

const electronMockSource = `
const state = globalThis[${JSON.stringify(mockKey)}];
export const contextBridge = {
  exposeInMainWorld(key, api) {
    state.exposed.set(key, api);
  },
};
export const ipcRenderer = {
  send(channel, ...args) {
    state.sendCalls.push({ channel, args });
  },
};
`;

const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "electron") {
      return {
        url: `data:text/javascript,${encodeURIComponent(electronMockSource)}`,
        shortCircuit: true,
      };
    }
    return nextResolve(specifier, context);
  },
});

await import("./early").finally(() => {
  hooks.deregister();
});

test("preload/early exposes only octopShell with restart()", () => {
  assert.deepEqual([...state.exposed.keys()], ["octopShell"]);
  const shell = state.exposed.get("octopShell") as { restart: () => void };
  assert.equal(typeof shell.restart, "function");

  shell.restart();
  assert.deepEqual(state.sendCalls, [{ channel: EARLY_IPC.restart, args: [] }]);
});
