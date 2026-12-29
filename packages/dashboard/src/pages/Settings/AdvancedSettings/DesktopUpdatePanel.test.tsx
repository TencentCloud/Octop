import { act, render, screen, within } from "@testing-library/react";
import { ModalProvider } from "@octop/ui";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DesktopUpdateProgress } from "@/utils/desktopBridge";
import DesktopUpdatePanel from "./DesktopUpdatePanel";

const installUpdate = vi.fn(() => Promise.resolve());
let progressListener: ((progress: DesktopUpdateProgress) => void) | undefined;

beforeEach(() => {
  installUpdate.mockClear();
  progressListener = undefined;
  window.octopDesktop = {
    getPlatformInfo: vi.fn(),
    openDirectoryPicker: vi.fn(),
    openFilePicker: vi.fn(),
    onBackendReady: () => () => {},
    setWindowChrome: () => {},
    clientSettings: {
      get: vi.fn().mockResolvedValue({
        launchAtLogin: false,
        closeBehavior: "quit",
        themeBackground: "system",
        stableOnly: true,
      }),
      set: vi.fn(),
    },
    session: {
      register: vi.fn(),
      renew: vi.fn(),
      revoke: vi.fn(),
    },
    checkForUpdates: vi.fn().mockResolvedValue({
      status: "update-available",
      currentVersion: "1.0.3b1",
      latestVersion: "v1.0.4",
      error: null,
    }),
    installUpdate,
    onUpdateProgress: (callback) => {
      progressListener = callback;
      return () => {
        progressListener = undefined;
      };
    },
  };
});

afterEach(() => {
  delete window.octopDesktop;
});

describe("<DesktopUpdatePanel />", () => {
  it("confirms in the page and only then asks the shell to install", async () => {
    const user = userEvent.setup();
    render(<DesktopUpdatePanel />, { wrapper: ModalProvider });

    expect(await screen.findByText("v1.0.4")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", {
        name: "advancedSettings.update.deviceLoginButton",
      }),
    ).not.toBeInTheDocument();

    await user.click(
      screen.getByRole("button", {
        name: "advancedSettings.update.upgradeButton",
      }),
    );

    const dialog = await screen.findByRole("dialog");
    expect(document.querySelector("[data-octop-confirm-host]")).toBeNull();
    expect(dialog).toHaveTextContent(
      "advancedSettings.update.shellConfirmTitle",
    );
    expect(dialog).toHaveTextContent(
      "advancedSettings.update.shellConfirmBody",
    );
    expect(installUpdate).not.toHaveBeenCalled();

    await user.click(
      within(dialog).getByRole("button", {
        name: "advancedSettings.update.later",
      }),
    );
    expect(installUpdate).not.toHaveBeenCalled();

    await user.click(
      screen.getByRole("button", {
        name: "advancedSettings.update.upgradeButton",
      }),
    );
    const again = await screen.findByRole("dialog");
    await user.click(
      within(again).getByRole("button", {
        name: "advancedSettings.update.upgradeButton",
      }),
    );
    expect(installUpdate).toHaveBeenCalledOnce();
    expect(installUpdate).toHaveBeenCalledWith();
  });

  it("shows shell progress on the page and stops the bar on failure", async () => {
    const user = userEvent.setup();
    render(<DesktopUpdatePanel />, { wrapper: ModalProvider });
    expect(await screen.findByText("v1.0.4")).toBeInTheDocument();
    expect(progressListener).toBeTypeOf("function");

    await user.click(
      screen.getByRole("button", {
        name: "advancedSettings.update.upgradeButton",
      }),
    );
    const dialog = await screen.findByRole("dialog");
    expect(document.querySelector("[data-octop-confirm-host]")).toBeNull();
    await user.click(
      within(dialog).getByRole("button", {
        name: "advancedSettings.update.upgradeButton",
      }),
    );

    act(() => {
      progressListener?.({ phase: "downloading", percent: 40.4 });
    });
    expect(screen.getByRole("progressbar")).toHaveAttribute(
      "aria-valuenow",
      "40",
    );
    expect(
      screen.getByText("advancedSettings.update.shellProgressDownloading"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "advancedSettings.update.upgrading" }),
    ).toBeDisabled();

    act(() => {
      progressListener?.({ phase: "stopping", percent: 12 });
    });
    expect(screen.getByRole("progressbar")).toHaveAttribute(
      "aria-valuenow",
      "12",
    );
    expect(
      screen.getByText("advancedSettings.update.shellProgressStopping"),
    ).toBeInTheDocument();

    act(() => {
      progressListener?.({ phase: "installing", percent: 100 });
    });
    expect(screen.getByRole("progressbar")).toHaveAttribute(
      "aria-valuenow",
      "100",
    );
    expect(
      screen.getByText("advancedSettings.update.shellProgressInstalling"),
    ).toBeInTheDocument();

    act(() => {
      progressListener?.({ phase: "error", percent: null });
    });
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
    expect(
      screen.getByText("advancedSettings.update.shellProgressError"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: "advancedSettings.update.upgradeButton",
      }),
    ).toBeEnabled();
  });
});
