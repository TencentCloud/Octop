import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Sidebar's import graph reaches pdfjs, which reads DOMMatrix at load time.
vi.hoisted(() => {
  if (typeof globalThis.DOMMatrix === "undefined") {
    globalThis.DOMMatrix = class DOMMatrix {} as unknown as typeof DOMMatrix;
  }
});
import { LayoutModeProvider } from "../context/LayoutModeContext";
import { LAYOUT_MODE_KEY } from "./layoutModeStorage";
import { applyBranding, defaultBranding } from "../context/branding";
import Sidebar from "./Sidebar";
import styles from "./Sidebar.module.less";

vi.mock("../components/AvatarDropdown", () => ({
  default: () => null,
}));
vi.mock("../components/AppVersionBadge", () => ({
  default: () => null,
}));
vi.mock("../components/CurrentVersionBadge", () => ({
  default: () => null,
}));
vi.mock("../hooks/useUpdateStatus", () => ({
  useUpdateStatus: () => ({ hasUpdate: false }),
}));
vi.mock("../hooks/useServerCapabilities", () => ({
  useServerCapabilities: () => ({ mobileEnabled: false, loading: false }),
}));

function renderSidebar(opts: {
  collapsed: boolean;
  onToggle?: () => void;
  isMobile?: boolean;
}) {
  return render(
    <LayoutModeProvider>
      <MemoryRouter initialEntries={["/chat"]}>
        <Sidebar
          selectedKey="chat"
          collapsed={opts.collapsed}
          onToggle={opts.onToggle ?? (() => undefined)}
          isMobile={opts.isMobile ?? false}
        />
      </MemoryRouter>
    </LayoutModeProvider>,
  );
}

/**
 * Desktop fold control sits in the brand row, to the right of the version
 * and against the rail's right edge.
 */
describe("nav rail fold control", () => {
  beforeEach(() => {
    localStorage.removeItem(LAYOUT_MODE_KEY);
  });

  it("places the fold button at the end of the brand row", async () => {
    const onNavFold = vi.fn();
    const { container } = render(
      <LayoutModeProvider>
        <MemoryRouter initialEntries={["/chat"]}>
          <Sidebar
            selectedKey="chat"
            collapsed={false}
            onToggle={() => undefined}
            onNavFold={onNavFold}
            isMobile={false}
          />
        </MemoryRouter>
      </LayoutModeProvider>,
    );
    const button = screen.getByRole("button", { name: "收起导航栏" });
    const row = container.querySelector(`.${styles.brandRow}`);
    expect(row?.lastElementChild).toBe(button);
    expect(button).toHaveAttribute("aria-expanded", "true");
    expect(button.querySelector("svg")?.getAttribute("class")).toContain(
      "panel-left-close",
    );

    await userEvent.setup().click(button);
    expect(onNavFold).toHaveBeenCalledTimes(1);
  });

  it("aligns the expanded logo with navigation only when the version is hidden", () => {
    const { container } = renderSidebar({ collapsed: false });
    const row = container.querySelector<HTMLElement>(`.${styles.brandRow}`)!;
    const fold = row.lastElementChild;
    expect(row.querySelector(`.${styles.brandMeta}`)).toBeInTheDocument();
    try {
      act(() => applyBranding({ ...defaultBranding, show_version: false }));
      expect(row).toHaveClass(styles.brandRowAligned);
      expect(row.querySelector("img")).toHaveClass(styles.wordmark);
      expect(row.querySelector(`.${styles.brandMeta}`)).toBeNull();
      expect(row.lastElementChild).toBe(fold);
    } finally {
      act(() => applyBranding(defaultBranding));
    }
    expect(row).not.toHaveClass(styles.brandRowAligned);
    expect(row.querySelector(`.${styles.brandMeta}`)).toBeInTheDocument();
  });

  it("does not cover the mark when the rail is collapsed", () => {
    renderSidebar({ collapsed: true });
    expect(
      screen.queryByRole("button", { name: /收起导航栏|展开导航栏/ }),
    ).not.toBeInTheDocument();
  });

  it("leaves room for the traffic lights", () => {
    const { container } = renderSidebar({ collapsed: true });
    const rail = container.querySelector<HTMLElement>(`.${styles.navRail}`)!;
    expect(rail.style.minWidth).toContain(
      "var(--window-controls-inset-start, 0px)",
    );
    expect(rail.style.paddingLeft).toBe("");
    expect(
      container.querySelector(`.${styles.brandMarkCollapsed}`),
    ).toBeTruthy();
  });

  it("keeps the mobile close control in its drawer header", async () => {
    const onToggle = vi.fn();
    renderSidebar({ collapsed: false, isMobile: true, onToggle });
    expect(
      screen.queryByRole("button", { name: /收起导航栏|展开导航栏/ }),
    ).not.toBeInTheDocument();

    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "nav.collapseSidebar" }));
    expect(onToggle).toHaveBeenCalledTimes(1);
  });
});

describe("对话行上的会话开关", () => {
  beforeEach(() => {
    localStorage.removeItem(LAYOUT_MODE_KEY);
    localStorage.setItem("octop:chat-sidebar:open", "false");
  });

  it("用左右箭头按钮展开或收起对话历史", async () => {
    renderSidebar({ collapsed: false });
    const toggle = screen.getByRole("button", {
      name: /展开对话历史|收起对话历史/,
    });
    const wasOpen = toggle.getAttribute("aria-expanded") === "true";
    await userEvent.setup().click(toggle);
    expect(
      screen.getByRole("button", {
        name: wasOpen ? "展开对话历史" : "收起对话历史",
      }),
    ).toHaveAttribute("aria-expanded", wasOpen ? "false" : "true");
  });
});
