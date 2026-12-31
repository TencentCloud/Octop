import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

import { IPC_CHANNELS } from "../../shared/ipc-contract";
import type { RegisterIpcContext } from "./register-ipc";

interface MockWebContents {
  mainFrame: object;
  destroyed: boolean;
  isDestroyed: () => boolean;
  isFocused: () => boolean;
}

interface MockWindow {
  destroyed: boolean;
  visible: boolean;
  isDestroyed: () => boolean;
  isVisible: () => boolean;
}

interface MockElectronState {
  locale: string;
  dashboard: boolean;
  window: MockWindow | null;
  dialogResult: { canceled: boolean; filePaths: string[] };
  dialogCalls: unknown[][];
  handlers: Map<string, (...args: unknown[]) => unknown>;
  onHandlers: Map<string, (...args: unknown[]) => unknown>;
}

const mockKey = "__OCTOP_REGISTER_IPC_TEST_MOCK__";
const state: MockElectronState = {
  locale: "en-US",
  dashboard: true,
  window: null,
  dialogResult: { canceled: false, filePaths: [] },
  dialogCalls: [],
  handlers: new Map(),
  onHandlers: new Map(),
};
(globalThis as Record<string, unknown>)[mockKey] = state;

const electronMockSource = `
const state = globalThis[${JSON.stringify(mockKey)}];
export const app = {};
export const Menu = {};
export const BrowserWindow = { fromWebContents: () => state.window };
export const dialog = {
  async showOpenDialog(...args) {
    state.dialogCalls.push(args);
    return state.dialogResult;
  },
};
export const ipcMain = {
  handle(channel, listener) {
    state.handlers.set(channel, listener);
  },
  on(channel, listener) {
    state.onHandlers.set(channel, listener);
  },
  removeHandler(channel) {
    state.handlers.delete(channel);
  },
};
export const nativeTheme = {};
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

const { registerIpcHandlers } = await import("./register-ipc").finally(() => {
  hooks.deregister();
});

type OpenDirectoryPickerHandler = (event: {
  sender: MockWebContents;
  senderFrame: object | null;
}) => Promise<string | null>;

function createSender(): MockWebContents {
  const sender: MockWebContents = {
    mainFrame: { url: "http://127.0.0.1/" },
    destroyed: false,
    isDestroyed() {
      return sender.destroyed;
    },
    isFocused() {
      return true;
    },
  };
  return sender;
}

function createWindow(
  overrides: Partial<Pick<MockWindow, "destroyed" | "visible">> = {},
): MockWindow {
  const win: MockWindow = {
    destroyed: overrides.destroyed ?? false,
    visible: overrides.visible ?? true,
    isDestroyed() {
      return win.destroyed;
    },
    isVisible() {
      return win.visible;
    },
  };
  return win;
}

function resetPickerState(): void {
  state.dashboard = true;
  state.window = createWindow();
  state.dialogResult = { canceled: false, filePaths: ["selected-folder"] };
  state.dialogCalls.length = 0;
}

async function invokeOpenDirectoryPicker(event: {
  sender: MockWebContents;
  senderFrame: object | null;
}): Promise<string | null> {
  const handler = state.handlers.get(IPC_CHANNELS.openDirectoryPicker) as
    | OpenDirectoryPickerHandler
    | undefined;
  assert.ok(handler, "openDirectoryPicker handler should be registered");
  return handler(event);
}

registerIpcHandlers({
  getAppVersion: () => "0.0.0",
  getSettingsStore: () => { throw new Error("unexpected settings access"); },
  getDeviceSession: () => null,
  getWsRelay: () => null,
  updater: {} as RegisterIpcContext["updater"],
  starDocuments: new WeakMap(),
  allowLocalStar: () => false,
  isDashboard: () => state.dashboard,
  isLiveControl: () => false,
  onCloseBehaviorChange: () => {},
});

test("openDirectoryPicker returns the chosen directory for a trusted dashboard window", async () => {
  resetPickerState();
  const sender = createSender();
  const picked = await invokeOpenDirectoryPicker({
    sender,
    senderFrame: sender.mainFrame,
  });
  assert.equal(picked, "selected-folder");
  assert.equal(state.dialogCalls.length, 1);
  assert.equal(state.dialogCalls[0]?.[0], state.window);
  assert.deepEqual(state.dialogCalls[0]?.[1], {
    properties: ["openDirectory", "createDirectory"],
  });
});

test("openDirectoryPicker returns null when the dialog is canceled", async () => {
  resetPickerState();
  state.dialogResult = { canceled: true, filePaths: ["selected-folder"] };
  const sender = createSender();
  assert.equal(
    await invokeOpenDirectoryPicker({ sender, senderFrame: sender.mainFrame }),
    null,
  );
  assert.equal(state.dialogCalls.length, 1);
});

test("openDirectoryPicker ignores non-dashboard senders and subframes", async () => {
  resetPickerState();
  const dashboardSender = createSender();
  state.dashboard = false;
  assert.equal(
    await invokeOpenDirectoryPicker({
      sender: dashboardSender,
      senderFrame: dashboardSender.mainFrame,
    }),
    null,
  );

  state.dashboard = true;
  const sender = createSender();
  assert.equal(
    await invokeOpenDirectoryPicker({
      sender,
      senderFrame: { url: "http://127.0.0.1/frame" },
    }),
    null,
  );
  assert.equal(state.dialogCalls.length, 0);
});

test("openDirectoryPicker returns null for a destroyed window", async () => {
  resetPickerState();
  state.window = createWindow({ destroyed: true });
  const sender = createSender();
  assert.equal(
    await invokeOpenDirectoryPicker({ sender, senderFrame: sender.mainFrame }),
    null,
  );
  assert.equal(state.dialogCalls.length, 0);
});
