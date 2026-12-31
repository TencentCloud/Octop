import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import { selectedDevice, selectDevice, pinDevice } from "../deviceExecution";
import DevicePicker from "./DevicePicker";
import { bridgeApi } from "@/api/modules/bridge";

vi.mock("@/api/modules/bridge", () => ({
  bridgeApi: {
    inviteDevice: vi.fn(async () => ({
      code: "test-code",
      expires_in: 300,
      connection_id: "invite_1",
    })),
    cancelInvite: vi.fn(async () => {}),
    list: vi.fn(async () => [
      {
        device_role: "hub",
        is_owner: true,
        connection_id: "device_1",
        display_name: "Office PC",
        status: "connected",
      },
      {
        device_role: "hub",
        is_owner: true,
        connection_id: "device_2",
        display_name: "Laptop",
        status: "disconnected",
      },
      { connection_id: "bridge", display_name: "Peer", status: "connected" },
    ]),
  },
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (s: string) => s }),
}));
beforeEach(() => {
  sessionStorage.clear();
  vi.clearAllMocks();
  vi.mocked(bridgeApi.list).mockReset();
});

it("changes only the workspace for this chat, retaining an offline choice until explicitly changed", async () => {
  selectDevice("expert", "thread", "device_2");
  render(
    <MemoryRouter>
      <DevicePicker agentId="expert" threadId="thread" />
    </MemoryRouter>,
  );
  fireEvent.click(await screen.findByText("Laptop"));
  expect(
    await screen.findByRole("heading", { name: "devices.environment" }),
  ).toBeTruthy();
  expect(
    screen
      .getByRole("button", { name: "Laptop devices.offline", pressed: true })
      .hasAttribute("disabled"),
  ).toBe(true);
  expect(
    screen.getByRole("button", { name: "Office PC devices.online" }),
  ).toBeTruthy();
  expect(
    screen.getByRole("link", { name: "devices.manage" }).getAttribute("href"),
  ).toBe("/bridge/devices");
  expect(screen.queryByText("Peer")).toBeNull();
  expect(selectedDevice("expert", "thread")).toBe("device_2");
  fireEvent.click(await screen.findByText("Office PC"));
  expect(selectedDevice("expert", "thread")).toBe("device_1");
  expect(selectedDevice("expert", "other")).toBe("");
  fireEvent.click(screen.getByRole("button", { name: "Office PC" }));
  fireEvent.click(await screen.findByText("devices.server"));
  expect(selectedDevice("expert", "thread")).toBe("");
  expect(screen.getByRole("button", { name: "devices.server" })).toBeTruthy();
});
it("opens and cancels first-device pairing without leaving the cloud chat", async () => {
  vi.mocked(bridgeApi.list).mockResolvedValue([]);
  render(
    <MemoryRouter>
      <DevicePicker agentId="expert" threadId="thread" />
    </MemoryRouter>,
  );
  fireEvent.click(
    await screen.findByRole("button", { name: "devices.server" }),
  );
  expect(bridgeApi.inviteDevice).not.toHaveBeenCalled();
  fireEvent.click(
    await screen.findByRole("button", { name: "devices.invite" }),
  );
  await screen.findByText("test-code");
  expect(bridgeApi.inviteDevice).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole("button", { name: "devices.done" }));
  await waitFor(() =>
    expect(bridgeApi.cancelInvite).toHaveBeenCalledWith("invite_1"),
  );
  expect(selectedDevice("expert", "thread")).toBe("");
});
it("keeps the picker inert while a turn is streaming", async () => {
  render(
    <MemoryRouter>
      <DevicePicker agentId="expert" threadId="thread" disabled />
    </MemoryRouter>,
  );
  fireEvent.click(
    await screen.findByRole("button", { name: "devices.server" }),
  );
  expect(
    screen.queryByRole("heading", { name: "devices.environment" }),
  ).toBeNull();
});
it("pins the draft to its new thread and leaves subsequent drafts on the cloud", () => {
  selectDevice("expert", null, "device_1");
  pinDevice("expert", "new");
  expect(selectedDevice("expert", "new")).toBe("device_1");
  expect(selectedDevice("expert", null)).toBe("");
  expect(selectedDevice("other", "new")).toBe("");
});
