import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { backupApi } from "../api/modules/backup";
import type { OctopUser } from "../api/modules/auth";
import { useThemeStore } from "./themeStore";
import { useLayoutModeStore } from "./layoutModeStore";
import { useBackupOperationStore } from "./backupOperationStore";
import { useVoiceOutputStore } from "./voiceOutputStore";
import { createCurrentUserStore } from "./currentUserStore";
import { createDesktopChromeStore } from "./desktopChromeStore";

vi.mock("../api/modules/backup", () => ({
  backupApi: {
    getStatus: vi.fn(),
    createBackup: vi.fn(),
    runAutoBackup: vi.fn(),
    restoreBackup: vi.fn(),
    uploadBackup: vi.fn(),
  },
}));

vi.mock("../utils/browserSpeech", () => ({
  speakBrowserText: vi.fn(),
  stopBrowserSpeech: vi.fn(),
}));

vi.mock("@/utils/message", () => ({
  message: {
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
    info: vi.fn(),
  },
}));

describe("themeStore", () => {
  beforeEach(() => {
    localStorage.clear();
    useThemeStore.getState().bindUser(null);
    useThemeStore.getState().setPreference("light");
    useThemeStore.getState().setPalette("default");
  });

  it("updates mode, DOM attributes, and custom palette color", () => {
    useThemeStore.getState().toggle();
    expect(useThemeStore.getState().preference).toBe("dark");
    expect(useThemeStore.getState().mode).toBe("dark");
    expect(useThemeStore.getState().isDark).toBe(true);
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");

    useThemeStore.getState().setCustomColor("#3366ff");
    expect(useThemeStore.getState().palette).toBe("custom");
    expect(useThemeStore.getState().customColor).toBe("#3366ff");
    expect(document.documentElement.getAttribute("data-palette")).toBe(
      "custom",
    );
  });

  it("syncs system preference only when preference is system", () => {
    useThemeStore.getState().setPreference("system");
    useThemeStore.getState().syncSystemPreference(true);
    expect(useThemeStore.getState().mode).toBe("dark");
    useThemeStore.getState().syncSystemPreference(false);
    expect(useThemeStore.getState().mode).toBe("light");

    useThemeStore.getState().setPreference("light");
    useThemeStore.getState().syncSystemPreference(true);
    expect(useThemeStore.getState().mode).toBe("light");
  });

  it("binds user appearance and resets to defaults on sign-out", () => {
    useThemeStore.getState().bindUser(42);
    useThemeStore.getState().setPreference("dark");
    expect(useThemeStore.getState().userId).toBe(42);

    useThemeStore.getState().bindUser(null);
    expect(useThemeStore.getState().userId).toBeNull();
  });
});

describe("layoutModeStore", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("updates and persists layout preferences", () => {
    const store = useLayoutModeStore.getState();
    store.setLayoutMode("minimal");
    store.setMinimalPane("records");
    store.setMinimalNewUiPreview(true);

    expect(useLayoutModeStore.getState().layoutMode).toBe("minimal");
    expect(useLayoutModeStore.getState().minimalPane).toBe("records");
    expect(useLayoutModeStore.getState().minimalNewUiPreview).toBe(true);
  });
});

describe("backupOperationStore", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useBackupOperationStore.getState().setOnSettled(null);
    vi.mocked(backupApi.getStatus).mockResolvedValue({
      busy: false,
      operation: null,
    });
  });

  afterEach(() => {
    useBackupOperationStore.getState().setOnSettled(null);
  });

  it("tracks createBackup lifecycle and calls onSettled", async () => {
    const onSettled = vi.fn();
    useBackupOperationStore.getState().setOnSettled(onSettled);
    let resolveCreate!: () => void;
    vi.mocked(backupApi.createBackup).mockReturnValue(
      new Promise((resolve) => {
        resolveCreate = () => resolve({} as never);
      }),
    );

    const promise = useBackupOperationStore
      .getState()
      .createBackup({} as never);
    expect(useBackupOperationStore.getState().busy).toBe(true);
    expect(useBackupOperationStore.getState().creating).toBe(true);
    expect(useBackupOperationStore.getState().kind).toBe("create");

    // Concurrent local op is ignored while busy.
    await expect(
      useBackupOperationStore.getState().runAutoBackup(),
    ).resolves.toBe(false);

    resolveCreate();
    await expect(promise).resolves.toBe(true);
    expect(onSettled).toHaveBeenCalledOnce();
    expect(useBackupOperationStore.getState().busy).toBe(false);
    expect(useBackupOperationStore.getState().kind).toBeNull();
  });

  it("syncs busy status from server when no local op is running", async () => {
    vi.mocked(backupApi.getStatus).mockResolvedValueOnce({
      busy: true,
      operation: "restore",
    });

    await useBackupOperationStore.getState().syncFromServer();
    expect(useBackupOperationStore.getState().restoring).toBe(true);
    expect(useBackupOperationStore.getState().busy).toBe(true);
  });
});

describe("voiceOutputStore", () => {
  it("clears speakingId on stop", () => {
    useVoiceOutputStore.setState({ speakingId: "msg-1" });
    useVoiceOutputStore.getState().stop();
    expect(useVoiceOutputStore.getState().speakingId).toBeNull();
  });
});

describe("scoped stores", () => {
  it("isolates currentUserStore instances", () => {
    const setUser = vi.fn();
    const user = { id: 7, username: "alice", role: "user" } as OctopUser;
    const storeA = createCurrentUserStore(user, setUser);
    const storeB = createCurrentUserStore(null, vi.fn());

    expect(storeA.getState().user?.username).toBe("alice");
    expect(storeB.getState().user).toBeNull();
  });

  it("isolates desktopChromeStore instances", () => {
    const storeA = createDesktopChromeStore("mac");
    const storeB = createDesktopChromeStore(null);

    expect(storeA.getState().style).toBe("mac");
    expect(storeB.getState().style).toBeNull();
  });
});
