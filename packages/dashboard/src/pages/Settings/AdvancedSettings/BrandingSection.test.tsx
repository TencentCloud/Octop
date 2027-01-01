import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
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
import { CHANNEL_ICONS } from "@/constants/channels";
import AppConfigPanel from "./AppConfigPanel";
import BrandingSection from "./BrandingSection";
import * as crop from "./logoCrop";

vi.mock("react-i18next", () => {
  const t = (key: string, options?: { slot?: string }) =>
    key === "branding.undoLabel" ? `${key} ${options?.slot}` : key;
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
  brandingApi: { save: vi.fn() },
}));
vi.mock("@/utils/message", () => ({
  message: { success: vi.fn(), error: vi.fn() },
}));
vi.mock("../../../hooks/useCurrentUser", () => ({
  useCurrentUser: () => ({ role: "admin" }),
}));
vi.mock("../../../hooks/useUpdateStatus", () => ({
  useUpdateStatus: () => ({
    status: { current_version: "1.2.3", latest_version: "2.0.0" },
    hasUpdate: true,
  }),
}));

const custom = {
  ...defaultBranding,
  revision: "a".repeat(20),
  mark: true,
  dark: true,
};
beforeEach(() => {
  vi.stubGlobal("BASE_URL", "");
  vi.stubGlobal(
    "URL",
    class extends URL {
      static createObjectURL = (file: File) =>
        "blob:preview-" + file.name.replace(/\.png$/, "");
      static revokeObjectURL = vi.fn();
    },
  );
  document.head.innerHTML =
    '<link rel="icon"><link rel="apple-touch-icon"><link rel="manifest">';
});
afterEach(() => {
  cleanup();
  act(() => applyBranding(defaultBranding));
  document.head.innerHTML = "";
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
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
  const branding = screen.getByRole("region", { name: "branding.title" });
  expect(host.closest("form")?.firstElementChild).toBe(branding);
  const headings = screen.getAllByRole("heading", { level: 4 });
  expect(headings[0]).toHaveTextContent("branding.title");
  expect(headings[1]).toHaveTextContent("adminAppConfig.sectionServer");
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
  expect(wordmark(custom, false)).toBe("/logo_horizontal_dark.png");
  expect(wordmark({ ...custom, use_mark: true }, false)).toContain("slot=mark");
  expect(wordmark({ ...custom, use_mark: true }, true)).toContain("slot=dark");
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

it("saves trimmed page titles separately from images and sends an explicit empty title on clear", async () => {
  const published = { ...custom, show_version: false, page_title: "研发中心" };
  applyBranding(published);
  const updated = { ...published, page_title: "产品团队 🐙" };
  vi.mocked(brandingApi.save)
    .mockResolvedValueOnce(updated)
    .mockResolvedValueOnce({ ...published, page_title: "" });
  render(<BrandingSection />);
  const input = screen.getByRole("textbox", { name: "branding.pageTitle" });
  const save = screen.getByRole("button", { name: "branding.save" });
  expect(input).toHaveValue(published.page_title);
  fireEvent.change(input, { target: { value: "  产品团队 🐙  " } });
  fireEvent.click(save);
  await waitFor(() => expect(input).toHaveValue(updated.page_title));
  expect(
    Object.fromEntries(vi.mocked(brandingApi.save).mock.calls[0][0]),
  ).toEqual({
    page_title: updated.page_title,
    show_version: "false",
  });
  fireEvent.change(input, { target: { value: "   " } });
  fireEvent.click(save);
  await waitFor(() => expect(input).toHaveValue(""));
  expect(vi.mocked(brandingApi.save).mock.calls[1][0].get("page_title")).toBe(
    "",
  );
  expect(save).toBeDisabled();
});

it("counts Unicode characters, keeps the title on logo reset and discards unsaved edits", () => {
  applyBranding({ ...custom, page_title: "团队助手" });
  render(<BrandingSection />);
  const input = screen.getByRole("textbox", { name: "branding.pageTitle" });
  const save = screen.getByRole("button", { name: "branding.save" });
  fireEvent.change(input, { target: { value: "🐙".repeat(65) } });
  expect(input).toHaveAttribute("aria-invalid", "true");
  expect(input).toHaveAccessibleDescription("branding.pageTitleTooLong");
  expect(save).toBeDisabled();
  const valid = "🐙".repeat(64);
  fireEvent.change(input, { target: { value: valid } });
  expect(input).toHaveAccessibleDescription("branding.pageTitleHint");
  expect(save).toBeEnabled();
  fireEvent.click(screen.getByText("branding.reset"));
  expect(input).toHaveValue(valid);
  fireEvent.click(screen.getByText("branding.cancel"));
  expect(input).toHaveValue("团队助手");
  expect(save).toBeDisabled();
  expect(brandingApi.save).not.toHaveBeenCalled();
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

it("allows a single wordmark without replacing the application icon", () => {
  const original = CHANNEL_ICONS.dashboard;
  const view = { ...custom, mark: false };
  applyBranding(view);
  expect(wordmark(view, true)).toContain("slot=dark");
  expect(wordmark(view, false)).toBe("/logo_horizontal_dark.png");
  expect(CHANNEL_ICONS.dashboard).toBe(original);
  expect(document.querySelector('link[rel="icon"]')).toHaveAttribute(
    "href",
    "/favico.svg",
  );
  expect(document.querySelector('link[rel="manifest"]')).toHaveAttribute(
    "href",
    "/manifest.json",
  );
});

function pickImage(slot: string, width: number, height: number) {
  vi.spyOn(crop, "readLogo").mockImplementationOnce(async (file) => ({
    width,
    height,
    file,
  }));
  fireEvent.change(document.getElementById("brand-" + slot)!, {
    target: {
      files: [new File(["test"], `${slot}.png`, { type: "image/png" })],
    },
  });
}

it("previews only the selected logo, links empty slots by opt-in and never covers an override", async () => {
  render(<BrandingSection />);
  const light = screen.getByAltText("branding.light");
  const dark = screen.getByAltText("branding.dark");
  const lightDefault = light.getAttribute("src");
  const darkDefault = dark.getAttribute("src");
  pickImage("mark", 512, 512);
  await waitFor(() =>
    expect(screen.getByAltText("branding.mark")).toHaveAttribute(
      "src",
      "blob:preview-mark",
    ),
  );
  expect(light).toHaveAttribute("src", lightDefault);
  expect(dark).toHaveAttribute("src", darkDefault);
  const reuse = screen.getByRole("checkbox");
  expect(reuse).not.toBeChecked();
  fireEvent.click(reuse);
  expect(light).toHaveAttribute("src", "blob:preview-mark");
  expect(dark).toHaveAttribute("src", "blob:preview-mark");
  pickImage("dark", 753, 289);
  await waitFor(() => expect(dark).toHaveAttribute("src", "blob:preview-dark"));
  fireEvent.click(reuse);
  expect(light).toHaveAttribute("src", lightDefault);
  expect(dark).toHaveAttribute("src", "blob:preview-dark");
  fireEvent.click(screen.getByText("branding.cancel"));
  expect(dark).toHaveAttribute("src", darkDefault);
});

it.each([
  ["mark", 640, 960],
  ["light", 500, 500],
  ["dark", 501, 100],
  ["light", 600, 200],
  ["dark", 500, 100],
] as const)(
  "waits for confirmation before changing %s with a %i × %i image",
  async (slot, width, height) => {
    applyBranding(custom);
    render(<BrandingSection />);
    const preview = screen.getByAltText("branding." + slot);
    const original = preview.getAttribute("src");
    pickImage(slot, width, height);
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    const slider = screen.getByRole("slider");
    expect(screen.queryByRole("radio")).toBeNull();
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(slider).toHaveValue("100");
    expect(slider).toHaveAttribute("min", "10");
    expect(slider).toHaveAttribute("max", "400");
    for (const value of [50, 100, 200, 75]) {
      fireEvent.change(slider, { target: { value } });
      expect(slider).toHaveValue(String(value));
      if (slot !== "mark")
        expect(screen.getByText("753 × 289 px")).toBeInTheDocument();
      expect(screen.queryByText(value + "%")).toBeNull();
      expect(slider).toHaveAttribute("aria-valuetext", value + "%");
    }
    fireEvent.click(screen.getByLabelText("branding.zoomIn"));
    expect(slider).toHaveValue("85");
    fireEvent.click(screen.getByLabelText("branding.zoomOut"));
    expect(slider).toHaveValue("75");
    fireEvent.click(screen.getByText("branding.recenter"));
    expect(slider).toHaveValue("100");
    expect(preview).toHaveAttribute("src", original);
    fireEvent.click(screen.getByText("branding.cancel"));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(preview).toHaveAttribute("src", original);
    expect(screen.getByText("branding.save").closest("button")).toBeDisabled();
    expect(brandingApi.save).not.toHaveBeenCalled();
  },
);

it("previews the desktop navigation alignment for the unsaved version setting", async () => {
  render(<BrandingSection />);
  fireEvent.click(screen.getByRole("switch"));
  pickImage("light", 600, 200);
  const dialog = await screen.findByRole("dialog");
  expect(
    dialog.querySelectorAll(
      '[data-brand-row][data-aligned="true"] [data-wordmark]',
    ),
  ).toHaveLength(2);
  fireEvent.click(within(dialog).getByText("branding.cancel"));
  fireEvent.click(screen.getByRole("switch"));
  pickImage("dark", 600, 200);
  const restored = await screen.findByRole("dialog");
  expect(restored.querySelectorAll("[data-brand-row]")).toHaveLength(2);
  expect(
    restored.querySelector('[data-brand-row][data-aligned="true"]'),
  ).toBeNull();
  expect(brandingApi.save).not.toHaveBeenCalled();
});

it("zooms with the wheel inside the crop stage and resets to the entire image", async () => {
  render(<BrandingSection />);
  pickImage("mark", 640, 960);
  const slider = await screen.findByRole("slider");
  const stage = screen.getByRole("group", { name: "branding.moveImage" });
  vi.spyOn(stage.firstElementChild!, "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, 0, 200, 200),
  );
  const wheel = (deltaY: number) =>
    fireEvent.wheel(stage, {
      deltaY,
      clientX: 100,
      clientY: 100,
      cancelable: true,
    });
  expect(wheel(-100)).toBe(false);
  expect(Number((slider as HTMLInputElement).value)).toBeGreaterThan(100);
  wheel(100);
  expect(slider).toHaveValue("100");
  wheel(100);
  expect(Number((slider as HTMLInputElement).value)).toBeLessThan(100);
  fireEvent.click(screen.getByText("branding.recenter"));
  expect(screen.getByText("960 × 960 px")).toBeInTheDocument();
  expect(brandingApi.save).not.toHaveBeenCalled();
});

it("rejects oversized images before offering a crop", async () => {
  render(<BrandingSection />);
  pickImage("mark", 4097, 3000);
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "branding.oversize",
  );
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByText("branding.save").closest("button")).toBeDisabled();
});

it("keeps the original for recropping and sends only the result on save", async () => {
  const file = new File(["cropped"], "logo.png", { type: "image/png" });
  const encode = vi
    .spyOn(crop, "exportLogo")
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce(file);
  vi.mocked(brandingApi.save).mockResolvedValueOnce(custom);
  render(<BrandingSection />);
  pickImage("mark", 640, 960);
  const zoom = await screen.findByRole("slider");
  fireEvent.change(zoom, { target: { value: 200 } });
  fireEvent.click(screen.getByText("branding.apply"));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "branding.emptyCrop",
  );
  expect(screen.queryByText("branding.pending")).toBeNull();
  await waitFor(() =>
    expect(
      screen.getByText("branding.apply").closest("button"),
    ).not.toHaveClass("ant-btn-loading"),
  );
  fireEvent.click(screen.getByText("branding.apply"));
  fireEvent.click(await screen.findByText("branding.adjust"));
  expect(await screen.findByRole("slider")).toHaveValue("200");
  expect(screen.getByText("480 × 480 px")).toBeInTheDocument();
  fireEvent.click(screen.getByText("branding.recenter"));
  expect(screen.getByText("960 × 960 px")).toBeInTheDocument();
  fireEvent.click(
    within(screen.getByRole("dialog")).getByText("branding.cancel"),
  );
  expect(encode).toHaveBeenCalledTimes(2);
  expect(brandingApi.save).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("branding.save"));
  await waitFor(() =>
    expect(screen.queryByText("branding.pending")).toBeNull(),
  );
  const payload = vi.mocked(brandingApi.save).mock.calls[0][0];
  expect(payload.get("mark")).toBe(file);
  expect(payload.has("light")).toBe(false);
  expect(payload.has("dark")).toBe(false);
});

it("undoes one direct preview without dropping a different logo or version change", async () => {
  applyBranding(custom);
  render(<BrandingSection />);
  fireEvent.click(screen.getByRole("switch"));
  pickImage("light", 1506, 578);
  await waitFor(() =>
    expect(screen.getByAltText("branding.light")).toHaveAttribute(
      "src",
      "blob:preview-light",
    ),
  );
  const original = screen.getByAltText("branding.mark").getAttribute("src");
  pickImage("mark", 512, 512);
  await waitFor(() =>
    expect(screen.getAllByText("branding.pending")).toHaveLength(2),
  );
  expect(screen.queryByRole("dialog")).toBeNull();
  fireEvent.click(
    screen.getByRole("button", { name: "branding.undoLabel branding.mark" }),
  );
  expect(screen.getByAltText("branding.mark")).toHaveAttribute("src", original);
  expect(screen.getByAltText("branding.light")).toHaveAttribute(
    "src",
    "blob:preview-light",
  );
  expect(screen.getByRole("switch")).not.toBeChecked();
  expect(brandingApi.save).not.toHaveBeenCalled();
});
