import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { TFunction } from "i18next";
import { describe, expect, it, vi } from "vitest";
import SidebarCollapsedIconNav from "./SidebarCollapsedIconNav";
import type { NavItem, NavSection } from "./sidebarNav";

/**
 * Collapsing the rail throws the row labels away, so each icon has to carry its
 * own name. Without it a screen reader announces "button, button, button" and
 * the visual tooltip is the only thing left to tell them apart.
 */

const labels: Record<string, string> = {
  "nav.chat": "对话",
  "nav.experts": "专家",
};

const t = ((key: string) => labels[key] ?? key) as unknown as TFunction;

const items: NavItem[] = [
  { key: "chat", path: "/chat", icon: <span />, labelKey: "nav.chat" },
  { key: "experts", path: "/experts", icon: <span />, labelKey: "nav.experts" },
];

function renderNav(selectedKey: string, onNavigate = vi.fn()) {
  render(
    <SidebarCollapsedIconNav
      items={items}
      selectedKey={selectedKey}
      onNavigate={onNavigate}
      role="user"
      hasUpdate={false}
      t={t}
    />,
  );
  return onNavigate;
}

describe("collapsed icon nav", () => {
  it("names every icon after its row label", () => {
    renderNav("chat");

    expect(screen.getByRole("button", { name: "对话" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "专家" })).toBeInTheDocument();
  });

  it("marks the current page and only the current page", () => {
    renderNav("experts");

    expect(screen.getByRole("button", { name: "专家" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(screen.getByRole("button", { name: "对话" })).not.toHaveAttribute(
      "aria-current",
    );
  });

  it.each([56, 68, 120])(
    "centers a fixed tile, not a full-bleed stripe, across a %ipx rail",
    (railWidth) => {
      const { container } = render(
        <div style={{ width: railWidth }}>
          <SidebarCollapsedIconNav
            items={items}
            selectedKey="chat"
            onNavigate={vi.fn()}
            role="user"
            hasUpdate={false}
            t={t}
          />
        </div>,
      );
      const stack = container.querySelector(
        '[data-slot="sidebar-collapsed-nav"]',
      );
      expect(stack).not.toBeNull();
      expect(stack?.parentElement).toHaveStyle({ width: `${railWidth}px` });
      for (const name of ["对话", "专家"]) {
        const button = screen.getByRole("button", { name });
        expect(button).toHaveAttribute(
          "data-slot",
          "sidebar-collapsed-nav-btn",
        );
        expect(button.parentElement).toBe(stack);
      }
      expect(screen.getByRole("button", { name: "对话" })).toHaveAttribute(
        "data-active",
        "true",
      );
      expect(screen.getByRole("button", { name: "专家" })).not.toHaveAttribute(
        "data-active",
      );
    },
  );

  it("navigates from an icon", async () => {
    const user = userEvent.setup();
    const onNavigate = renderNav("chat");

    await user.click(screen.getByRole("button", { name: "专家" }));
    expect(onNavigate).toHaveBeenCalledWith("/experts");
  });

  it("reveals an expand control on the chat icon when the list is closed", async () => {
    const onExpand = vi.fn();
    const onNavigate = vi.fn();
    render(
      <SidebarCollapsedIconNav
        items={items}
        selectedKey="chat"
        onNavigate={onNavigate}
        role="user"
        hasUpdate={false}
        t={t}
        expandChatRail={{
          label: "展开对话历史",
          hint: "展开对话历史 (⌘⇧B)",
          shortcut: "Meta+Shift+B",
          onExpand,
        }}
      />,
    );

    const chat = screen.getByRole("button", { name: "对话" });
    const expand = screen.getByRole("button", { name: "展开对话历史" });
    expect(chat.parentElement).toContainElement(expand);
    expect(expand).toHaveAttribute("aria-expanded", "false");
    expect(expand.className).toContain("opacity-0");
    expect(expand.className).toContain("group-hover/chat:opacity-100");
    expect(expand.querySelector("svg")?.getAttribute("class")).toContain(
      "arrow-left-right",
    );
    expect(chat.querySelector("span")?.className).toContain(
      "group-hover/chat:opacity-0",
    );

    await userEvent.setup().click(expand);
    expect(onExpand).toHaveBeenCalledTimes(1);
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it("inserts dividers strictly between adjacent non-empty sections", () => {
    const sections: NavSection[] = [
      {
        items: [
          { key: "chat", path: "/chat", icon: <span />, labelKey: "nav.chat" },
        ],
      },
      {
        id: "settings",
        groupKey: "nav.settings",
        items: [
          {
            key: "experts",
            path: "/experts",
            icon: <span />,
            labelKey: "nav.experts",
          },
        ],
      },
      {
        id: "admin",
        groupKey: "nav.admin",
        items: [
          {
            key: "models",
            path: "/admin/models",
            icon: <span />,
            labelKey: "nav.models",
          },
        ],
      },
    ];
    const { container } = render(
      <SidebarCollapsedIconNav
        sections={sections}
        selectedKey="chat"
        onNavigate={vi.fn()}
        role="admin"
        hasUpdate={false}
        t={t}
      />,
    );
    const stack = container.querySelector(
      '[data-slot="sidebar-collapsed-nav"]',
    )!;
    const children = Array.from(stack.children);
    expect(
      children.map(
        (el) => el.getAttribute("data-nav-key") ?? el.getAttribute("data-slot"),
      ),
    ).toEqual([
      "chat",
      "sidebar-collapsed-nav-divider",
      "experts",
      "sidebar-collapsed-nav-divider",
      "models",
    ]);
    for (const el of children) {
      expect(el.parentElement).toBe(stack);
    }
  });

  it("skips dividers for leading, middle, and trailing empty sections", () => {
    const sections: NavSection[] = [
      { id: "empty-start", items: [] },
      {
        items: [
          { key: "chat", path: "/chat", icon: <span />, labelKey: "nav.chat" },
        ],
      },
      { id: "empty-mid", items: [] },
      {
        id: "settings",
        items: [
          {
            key: "experts",
            path: "/experts",
            icon: <span />,
            labelKey: "nav.experts",
          },
        ],
      },
      { id: "empty-end", items: [] },
    ];
    const { container } = render(
      <SidebarCollapsedIconNav
        sections={sections}
        selectedKey="chat"
        onNavigate={vi.fn()}
        role="user"
        hasUpdate={false}
        t={t}
      />,
    );
    const stack = container.querySelector(
      '[data-slot="sidebar-collapsed-nav"]',
    )!;
    expect(
      Array.from(stack.children).map(
        (el) => el.getAttribute("data-nav-key") ?? el.getAttribute("data-slot"),
      ),
    ).toEqual(["chat", "sidebar-collapsed-nav-divider", "experts"]);
  });
});
