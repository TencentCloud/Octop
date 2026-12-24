import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { appConfigApi, brandingApi } from "../../../api/modules/appConfig";
import {
  applyBranding,
  defaultBranding,
  wordmark,
} from "../../../context/branding";
import AppVersionBadge from "../../../components/AppVersionBadge";
import CurrentVersionBadge from "../../../components/CurrentVersionBadge";
import { CHANNEL_ICONS } from "../../Agent/Channels/components/constants";
import AppConfigPanel from "./AppConfigPanel";
import BrandingSection from "./BrandingSection";

vi.mock("react-i18next", () => {
  const t = (key: string) => key;
  return { useTranslation: () => ({ t }) };
});
vi.mock("../../../context/ServiceRestartContext", () => ({
  useServiceRestartContext: () => ({ restartPhase: "idle" }),
}));
vi.mock("../../Agent/Workspace/components/CodeEditor", () => ({
  default: () => null,
}));
vi.mock("../../../api/modules/appConfig", () => ({
  appConfigApi: { get: vi.fn(), save: vi.fn(), saveRaw: vi.fn() },
  brandingApi: { save: vi.fn(), archive: vi.fn() },
}));
vi.mock("../../../utils/antdMessage", () => ({
  message: { success: vi.fn(), error: vi.fn() },
}));
vi.mock("../../../utils/saveBlobAsFile", () => ({ saveBlobAsFile: vi.fn() }));
vi.mock("../../../hooks/useCurrentUser", () => ({
  useCurrentUser: () => ({ role: "admin" }),
}));
vi.mock("../../../hooks/useUpdateStatus", () => ({
  useUpdateStatus: () => ({
    status: { current_version: "1.2.3", latest_version: "2.0.0" },
    hasUpdate: true,
  }),
}));

const custom = { ...defaultBranding, revision: "a".repeat(20), dark: true };
beforeEach(() => {
  vi.stubGlobal("BASE_URL", "");
  document.head.innerHTML =
    '<link rel="icon"><link rel="apple-touch-icon"><link rel="manifest">';
});
afterEach(() => {
  act(() => applyBranding(defaultBranding));
  document.head.innerHTML = "";
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it("saves branding inside app config while keeping the server draft untouched", async () => {
  vi.mocked(appConfigApi.get).mockResolvedValueOnce({
    path: "config.json",
    raw: "{}",
    valid: true,
    config: null,
    error: null,
    overrides: [],
    has_database_password: false,
    restart_available: false,
    service_mode: null,
  });
  vi.mocked(brandingApi.save).mockResolvedValueOnce({
    ...defaultBranding,
    show_version: false,
  });
  render(<AppConfigPanel />);
  await screen.findByText("config.json");
  const host = screen.getByLabelText("adminAppConfig.bindHost");
  fireEvent.change(host, { target: { value: "localhost" } });
  fireEvent.click(screen.getByRole("switch", { name: "branding.version" }));
  fireEvent.click(screen.getByText("branding.save"));
  await waitFor(() => expect(screen.queryByText("branding.cancel")).toBeNull());
  expect(brandingApi.save).toHaveBeenCalledOnce();
  expect(appConfigApi.save).not.toHaveBeenCalled();
  expect(appConfigApi.saveRaw).not.toHaveBeenCalled();
  expect(host).toHaveValue("localhost");
  expect(screen.getByText("adminAppConfig.unsaved")).toBeInTheDocument();
});

it("switches the wordmarks, both channel images and install links, then restores defaults", () => {
  const original = CHANNEL_ICONS.dashboard;
  const other = CHANNEL_ICONS.weixin;
  applyBranding(custom);
  expect(wordmark(custom, false)).toContain("slot=mark");
  expect(wordmark(custom, true)).toContain("slot=dark");
  expect(CHANNEL_ICONS.octopbot).toContain("slot=mark");
  expect(CHANNEL_ICONS.dashboard).toContain(custom.revision);
  expect(CHANNEL_ICONS.weixin).toBe(other);
  expect(document.querySelector('link[rel="icon"]')).toHaveAttribute(
    "type",
    "image/png",
  );
  expect(
    document
      .querySelector('link[rel="apple-touch-icon"]')
      ?.getAttribute("href"),
  ).toContain("slot=apple");
  expect(
    document.querySelector('link[rel="manifest"]')?.getAttribute("href"),
  ).toContain(custom.revision);
  applyBranding(defaultBranding);
  expect(CHANNEL_ICONS.dashboard).toBe(original);
  expect(document.querySelector('link[rel="icon"]')).toHaveAttribute(
    "href",
    "/favico.svg",
  );
});

it("saves version visibility without a logo and retains a number-free update action", async () => {
  vi.mocked(brandingApi.save).mockResolvedValueOnce({
    ...defaultBranding,
    show_version: false,
  });
  render(
    <MemoryRouter>
      <BrandingSection />
      <CurrentVersionBadge />
      <CurrentVersionBadge isMobile />
      <AppVersionBadge />
    </MemoryRouter>,
  );
  expect(screen.getAllByText("v1.2.3")).toHaveLength(2);
  fireEvent.click(screen.getByRole("switch"));
  expect(screen.getAllByText("v1.2.3")).toHaveLength(2);
  fireEvent.click(screen.getByText("branding.save"));
  await waitFor(() => expect(screen.queryByText("v1.2.3")).toBeNull());
  expect(screen.getByLabelText("nav.newVersionBadge")).toBeInTheDocument();
  expect([...vi.mocked(brandingApi.save).mock.calls[0][0].entries()]).toEqual([
    ["show_version", "false"],
  ]);
});

it("keeps the published brand on a failed save, and resets just the images on retry", async () => {
  applyBranding({ ...custom, show_version: false });
  vi.mocked(brandingApi.save)
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce({ ...defaultBranding, show_version: false });
  render(<BrandingSection />);
  fireEvent.click(screen.getByText("branding.reset"));
  const save = screen.getByText("branding.save").closest("button")!;
  fireEvent.click(save);
  await waitFor(() => expect(save).toBeEnabled());
  expect(CHANNEL_ICONS.dashboard).toContain(custom.revision);
  fireEvent.click(save);
  await waitFor(() =>
    expect(CHANNEL_ICONS.dashboard).not.toContain(custom.revision),
  );
  expect(
    Object.fromEntries(vi.mocked(brandingApi.save).mock.calls[1][0]),
  ).toEqual({ reset: "true", show_version: "false" });
});
