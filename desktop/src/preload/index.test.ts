import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

import { EARLY_IPC } from "../shared/early-ipc";
import { IPC_CHANNELS } from "../shared/ipc-contract";
import type { OctopDesktopBridge } from "./index";

interface MockElectronState {
  exposed: Map<string, unknown>;
  invokeCalls: Array<{ channel: string; args: unknown[] }>;
  sendCalls: Array<{ channel: string; args: unknown[] }>;
  sendSyncCalls: Array<{ channel: string; args: unknown[] }>;
  listeners: Map<string, Set<(...args: unknown[]) => void>>;
  invokeResult: unknown;
  sendSyncResult: unknown;
}

const mockKey = "__OCTOP_PRELOAD_INDEX_TEST_MOCK__";
const state: MockElectronState = {
  exposed: new Map(),
  invokeCalls: [],
  sendCalls: [],
  sendSyncCalls: [],
  listeners: new Map(),
  invokeResult: undefined,
  sendSyncResult: { baseUrl: "ws://127.0.0.1:4567/tok", token: "tok" },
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
  invoke(channel, ...args) {
    state.invokeCalls.push({ channel, args });
    return Promise.resolve(state.invokeResult);
  },
  send(channel, ...args) {
    state.sendCalls.push({ channel, args });
  },
  sendSync(channel, ...args) {
    state.sendSyncCalls.push({ channel, args });
    return state.sendSyncResult;
  },
  on(channel, listener) {
    let set = state.listeners.get(channel);
    if (!set) {
      set = new Set();
      state.listeners.set(channel, set);
    }
    set.add(listener);
  },
  removeListener(channel, listener) {
    state.listeners.get(channel)?.delete(listener);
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

await import("./index").finally(() => {
  hooks.deregister();
});

function getBridge(): OctopDesktopBridge {
  const bridge = state.exposed.get("octopDesktop");
  assert.ok(bridge && typeof bridge === "object", "octopDesktop bridge should be exposed");
  return bridge as OctopDesktopBridge;
}

function resetCalls(): void {
  state.invokeCalls.length = 0;
  state.sendCalls.length = 0;
  state.sendSyncCalls.length = 0;
  state.invokeResult = undefined;
}

test("preload/index exposes octopDesktop and octopShell without leaking restart onto octopDesktop", () => {
  const desktop = getBridge();
  const shell = state.exposed.get("octopShell") as { restart: () => void } | undefined;
  assert.ok(shell && typeof shell.restart === "function");
  assert.equal("restart" in desktop, false);

  resetCalls();
  shell.restart();
  assert.deepEqual(state.sendCalls, [{ channel: EARLY_IPC.restart, args: [] }]);
});

test("the GitHub bridge permits a status probe but no star without a trusted click", async () => {
  resetCalls();
  const { githubStar } = getBridge();
  state.invokeResult = { kind: "web" };
  assert.deepEqual(await githubStar.check(), state.invokeResult);
  assert.equal(await githubStar.star("untrusted"), "unknown");
  assert.deepEqual(state.invokeCalls, [{ channel: IPC_CHANNELS.githubStarCheck, args: [] }]);
});

test("invoke-based bridge methods forward to their exact IPC_CHANNELS", async () => {
  const desktop = getBridge();
  resetCalls();

  state.invokeResult = { platform: "darwin", arch: "arm64", isDesktop: true };
  assert.deepEqual(await desktop.getPlatformInfo(), state.invokeResult);
  assert.deepEqual(state.invokeCalls.at(-1), {
    channel: IPC_CHANNELS.getPlatformInfo,
    args: [],
  });

  state.invokeResult = "/tmp/dir";
  assert.equal(await desktop.openDirectoryPicker(), "/tmp/dir");
  assert.deepEqual(state.invokeCalls.at(-1), {
    channel: IPC_CHANNELS.openDirectoryPicker,
    args: [],
  });

  state.invokeResult = "/tmp/file.txt";
  assert.equal(await desktop.openFilePicker(), "/tmp/file.txt");
  assert.deepEqual(state.invokeCalls.at(-1), {
    channel: IPC_CHANNELS.openFilePicker,
    args: [],
  });

  state.invokeResult = {
    launchAtLogin: true,
    closeBehavior: "tray",
    themeBackground: "dark",
    stableOnly: false,
  };
  assert.deepEqual(await desktop.clientSettings.get(), state.invokeResult);
  assert.deepEqual(state.invokeCalls.at(-1), {
    channel: IPC_CHANNELS.clientSettingsGet,
    args: [],
  });

  await desktop.clientSettings.set({ stableOnly: true });
  assert.deepEqual(state.invokeCalls.at(-1), {
    channel: IPC_CHANNELS.clientSettingsSet,
    args: [{ stableOnly: true }],
  });

  await desktop.windowsMenu.model();
  assert.deepEqual(state.invokeCalls.at(-1), {
    channel: IPC_CHANNELS.windowsMenuModel,
    args: [],
  });

  await desktop.windowsMenu.invoke("edit.copy");
  assert.deepEqual(state.invokeCalls.at(-1), {
    channel: IPC_CHANNELS.windowsMenuInvoke,
    args: ["edit.copy"],
  });

  await desktop.checkForUpdates();
  assert.deepEqual(state.invokeCalls.at(-1), {
    channel: IPC_CHANNELS.checkForUpdates,
    args: [],
  });

  await desktop.installUpdate();
  assert.deepEqual(state.invokeCalls.at(-1), {
    channel: IPC_CHANNELS.installUpdate,
    args: [],
  });

  await desktop.session.register("tok-1");
  assert.deepEqual(state.invokeCalls.at(-1), {
    channel: IPC_CHANNELS.sessionRegister,
    args: ["tok-1"],
  });

  await desktop.session.renew();
  assert.deepEqual(state.invokeCalls.at(-1), {
    channel: IPC_CHANNELS.sessionRenew,
    args: [],
  });

  await desktop.session.revoke("tok-2");
  assert.deepEqual(state.invokeCalls.at(-1), {
    channel: IPC_CHANNELS.sessionRevoke,
    args: ["tok-2"],
  });
});

test("window chrome & Linux windowControls send expected IPC messages", async () => {
  const desktop = getBridge();
  resetCalls();

  desktop.setWindowChrome({ mode: "dark", scheme: "system" });
  desktop.windowControls.minimize();
  desktop.windowControls.toggleMaximize();
  desktop.windowControls.close();

  assert.deepEqual(state.sendCalls, [
    { channel: IPC_CHANNELS.windowChromeTheme, args: [{ mode: "dark", scheme: "system" }] },
    { channel: IPC_CHANNELS.windowMinimize, args: [] },
    { channel: IPC_CHANNELS.windowToggleMaximize, args: [] },
    { channel: IPC_CHANNELS.windowClose, args: [] },
  ]);

  state.invokeResult = true;
  assert.equal(await desktop.windowControls.isMaximized(), true);
  assert.deepEqual(state.invokeCalls.at(-1), {
    channel: IPC_CHANNELS.windowIsMaximized,
    args: [],
  });
});

test("event subscriptions deliver payloads and remove listeners on unsubscribe", () => {
  const desktop = getBridge();
  const readyEvents: Array<{ ok: boolean }> = [];
  const maximizedEvents: boolean[] = [];
  const fullscreenEvents: boolean[] = [];
  const progressEvents: Array<{ phase: string; percent: number | null }> = [];

  const offReady = desktop.onBackendReady((payload) => readyEvents.push(payload));
  const offMax = desktop.windowControls.onMaximizedChange((v) => maximizedEvents.push(v));
  const offFull = desktop.onWindowFullscreenChange((v) => fullscreenEvents.push(v));
  const offProgress = desktop.onUpdateProgress((payload) => progressEvents.push(payload));

  for (const fn of state.listeners.get(IPC_CHANNELS.onBackendReady) ?? []) {
    fn({}, { ok: true });
  }
  for (const fn of state.listeners.get(IPC_CHANNELS.windowMaximized) ?? []) {
    fn({}, true);
  }
  for (const fn of state.listeners.get(IPC_CHANNELS.windowChromeFullscreen) ?? []) {
    fn({}, true);
  }
  for (const fn of state.listeners.get(IPC_CHANNELS.updateProgress) ?? []) {
    fn({}, { phase: "downloading", percent: 40 });
  }

  assert.deepEqual(readyEvents, [{ ok: true }]);
  assert.deepEqual(maximizedEvents, [true]);
  assert.deepEqual(fullscreenEvents, [true]);
  assert.deepEqual(progressEvents, [{ phase: "downloading", percent: 40 }]);

  offReady();
  offMax();
  offFull();
  offProgress();

  assert.equal(state.listeners.get(IPC_CHANNELS.onBackendReady)?.size ?? 0, 0);
  assert.equal(state.listeners.get(IPC_CHANNELS.windowMaximized)?.size ?? 0, 0);
  assert.equal(state.listeners.get(IPC_CHANNELS.windowChromeFullscreen)?.size ?? 0, 0);
  assert.equal(state.listeners.get(IPC_CHANNELS.updateProgress)?.size ?? 0, 0);
});

test("wsEndpoint queries ipcRenderer.sendSync once and memoises the result", () => {
  const desktop = getBridge();
  resetCalls();

  const first = desktop.wsEndpoint();
  const second = desktop.wsEndpoint();

  assert.deepEqual(first, { baseUrl: "ws://127.0.0.1:4567/tok", token: "tok" });
  assert.strictEqual(first, second);
  assert.deepEqual(state.sendSyncCalls, [{ channel: IPC_CHANNELS.wsEndpoint, args: [] }]);
});
