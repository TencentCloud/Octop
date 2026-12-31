import { beforeEach, expect, it, vi } from "vitest";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import DevicesPage from "./index";
const api = vi.hoisted(() => ({
  desktop: false,
  list: vi.fn(),
  inviteDevice: vi.fn(),
  cancelInvite: vi.fn(),
  pairDevice: vi.fn(),
  setDeviceAccess: vi.fn(),
  connect: vi.fn(),
  error: vi.fn(),
  pick: vi.fn(),
}));
vi.mock("@/utils/desktopBridge", () => ({
  isDesktopShell: () => api.desktop,
  getDesktopBridge: () => ({ openDirectoryPicker: api.pick }),
}));
vi.mock("@/api/modules/bridge", () => ({ bridgeApi: api }));
vi.mock("@/utils/message", () => ({
  message: { error: api.error, success: vi.fn() },
}));
vi.mock("react-i18next", () => {
  const t = (k: string) => k;
  return { useTranslation: () => ({ t, i18n: { language: "en" } }) };
});
vi.mock("@/layouts/PageShell", () => ({
  default: ({
    actions,
    children,
    title,
  }: React.PropsWithChildren<{ actions: React.ReactNode; title: string }>) => (
    <>
      <h1>{title}</h1>
      {actions}
      {children}
    </>
  ),
}));
beforeEach(() => {
  vi.clearAllMocks();
  api.list.mockResolvedValue([]);
  api.inviteDevice.mockResolvedValue({
    connection_id: "invite-1",
    code: "test-code",
    expires_in: 300,
  });
  api.cancelInvite.mockResolvedValue(undefined);
});
async function showPage(desktop: boolean) {
  api.desktop = desktop;
  await act(async () => {
    render(
      <MemoryRouter>
        <DevicesPage />
      </MemoryRouter>,
    );
  });
}
it("cancels an unused invitation when its panel closes", async () => {
  await showPage(false);
  expect(screen.getByRole("heading", { name: "devices.title" })).toBeTruthy();
  expect(screen.queryByText("devices.pair")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "devices.invite" }));
  await screen.findByText("test-code");
  fireEvent.click(screen.getByRole("button", { name: "devices.done" }));
  await waitFor(() =>
    expect(api.cancelInvite).toHaveBeenCalledWith("invite-1"),
  );
});

it("cancels only the closed invitation when a later dialog opens", async () => {
  api.inviteDevice
    .mockResolvedValueOnce({
      connection_id: "invite-old",
      code: "old-code",
      expires_in: 300,
    })
    .mockResolvedValueOnce({
      connection_id: "invite-new",
      code: "new-code",
      expires_in: 300,
    });
  await showPage(false);
  fireEvent.click(screen.getByRole("button", { name: "devices.invite" }));
  await screen.findByText("old-code");
  fireEvent.click(screen.getByRole("button", { name: "devices.done" }));
  await waitFor(() =>
    expect(api.cancelInvite).toHaveBeenCalledWith("invite-old"),
  );
  expect(screen.queryByText("old-code")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "devices.invite" }));
  await screen.findByText("new-code");
  expect(api.cancelInvite).toHaveBeenCalledTimes(1);
  expect(api.cancelInvite).not.toHaveBeenCalledWith("invite-new");
  fireEvent.click(screen.getByRole("button", { name: "devices.done" }));
  await waitFor(() =>
    expect(api.cancelInvite).toHaveBeenCalledWith("invite-new"),
  );
});

it("does not treat an unrelated connected device as a successful invite", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  try {
    await showPage(false);
    fireEvent.click(screen.getByRole("button", { name: "devices.invite" }));
    await screen.findByText("test-code");
    api.list.mockResolvedValue([
      {
        connection_id: "other-hub",
        device_role: "hub",
        display_name: "Other PC",
        status: "connected",
        is_owner: true,
      },
    ]);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(api.list.mock.calls.length).toBeGreaterThan(1);
    expect(screen.getByText("test-code")).toBeTruthy();
    expect(api.cancelInvite).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});
it("pairs without selecting experts and explains the default grant", async () => {
  await showPage(true);
  expect(screen.queryByText("devices.invite")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "devices.pair" }));
  const button = await screen.findByRole("button", {
    name: "devices.authorize",
  });
  const code = "a".repeat(24);
  for (const [field, value] of [
    ["url", "https://example.com"],
    ["name", "Test PC"],
    ["code", code],
  ]) {
    fireEvent.change(screen.getByLabelText("devices." + field), {
      target: { value },
    });
  }
  expect(screen.queryByText("Shared expert")).toBeNull();
  expect(screen.queryByText("Remote expert")).toBeNull();
  expect(screen.queryByText("My expert")).toBeNull();
  expect(screen.getByPlaceholderText("devices.defaultDirectory")).toBeTruthy();
  expect(button.hasAttribute("disabled")).toBe(false);
  fireEvent.click(button);
  await waitFor(() =>
    expect(api.pairDevice).toHaveBeenCalledWith({
      server_url: "https://example.com",
      name: "Test PC",
      code,
      directory: "",
      execute: false,
    }),
  );
});

it("opens access from a legacy switch and connects only after saving", async () => {
  api.list.mockResolvedValue([
    {
      connection_id: "device_1",
      device_role: "computer",
      display_name: "PC",
      auto_reconnect: false,
      status: "disconnected",
    },
  ]);
  await showPage(true);
  fireEvent.click(screen.getByLabelText("devices.enabled"));
  const button = await screen.findByRole("button", {
    name: "devices.saveAndConnect",
  });
  expect(api.connect).not.toHaveBeenCalled();
  fireEvent.click(button);
  await waitFor(() => expect(api.connect).toHaveBeenCalledWith("device_1"));
  expect(api.setDeviceAccess).toHaveBeenCalledWith("device_1", {
    directory: "",
    execute: false,
  });
});

it("keeps the selection on cancel and reports picker errors", async () => {
  await showPage(true);
  fireEvent.click(screen.getByRole("button", { name: "devices.pair" }));
  const browse = await screen.findByText("devices.browse");
  api.pick
    .mockResolvedValueOnce("chosen-folder")
    .mockResolvedValueOnce(null)
    .mockRejectedValueOnce(new Error());
  fireEvent.click(browse);
  await screen.findByDisplayValue("chosen-folder");
  await act(async () => {
    fireEvent.click(browse);
  });
  expect(api.error).not.toHaveBeenCalled();
  fireEvent.click(browse);
  await waitFor(() =>
    expect(api.error).toHaveBeenCalledWith("devices.browseFailed"),
  );
  expect(screen.getByDisplayValue("chosen-folder")).toBeTruthy();
});

it("requires explicit permission before enabling commands", async () => {
  api.list.mockResolvedValue([
    {
      connection_id: "device_1",
      device_role: "computer",
      display_name: "PC",
      device_directory: "folder",
      device_execute: false,
      status: "connected",
    },
  ]);
  await showPage(true);
  fireEvent.click(screen.getByRole("button", { name: "devices.access" }));
  const toggle = await screen.findByLabelText("devices.execute");
  expect(toggle.getAttribute("aria-checked")).toBe("false");
  expect(screen.queryByText("Shared expert")).toBeNull();
  fireEvent.click(toggle);
  fireEvent.click(screen.getByRole("button", { name: "common.save" }));
  await waitFor(() =>
    expect(api.setDeviceAccess).toHaveBeenCalledWith("device_1", {
      directory: "folder",
      execute: true,
    }),
  );
});
