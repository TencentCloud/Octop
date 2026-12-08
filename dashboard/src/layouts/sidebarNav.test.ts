import { describe, expect, it } from "vitest";
import {
  SIDEBAR_GROUPED_NAV_KEYS,
  SIDEBAR_NAV_KEYS,
  buildNavSections,
  isGroupedNavKey,
  navItemLabel,
} from "./sidebarNav";
import type { OctopUser } from "../api/modules/auth";

const adminUser = {
  id: 1,
  username: "admin",
  role: "admin",
  permissions: ["*"],
} as OctopUser;

describe("sidebarNav", () => {
  it("marks catalog keys as grouped", () => {
    for (const key of SIDEBAR_GROUPED_NAV_KEYS) {
      expect(isGroupedNavKey(key)).toBe(true);
    }
    expect(isGroupedNavKey("chat")).toBe(false);
    expect(isGroupedNavKey("experts")).toBe(false);
  });

  it("places grouped keys only under sections with groupKey", () => {
    const sections = buildNavSections(adminUser, { mobileEnabled: true });
    const flatKeys = new Set(
      sections
        .filter((s) => !s.groupKey)
        .flatMap((s) => s.items.map((i) => i.key)),
    );
    const groupedKeys = new Set(
      sections
        .filter((s) => s.groupKey)
        .flatMap((s) => s.items.map((i) => i.key)),
    );
    for (const key of groupedKeys) {
      expect(isGroupedNavKey(key)).toBe(true);
      expect(flatKeys.has(key)).toBe(false);
    }
    for (const key of flatKeys) {
      expect(isGroupedNavKey(key)).toBe(false);
    }
  });

  it("covers every catalog key from the admin nav", () => {
    const keys = buildNavSections(adminUser, { mobileEnabled: true }).flatMap(
      (section) => section.items.map((item) => item.key),
    );
    expect(new Set(keys)).toEqual(new Set(SIDEBAR_NAV_KEYS));
    const grouped = buildNavSections(adminUser, { mobileEnabled: true }).filter(
      (section) => section.id,
    );
    expect(grouped.map((section) => section.id)).toEqual([
      "settings",
      "control",
      "admin",
    ]);
  });

  it("opens Memory through Personalization for users with memory access", () => {
    const user = {
      ...adminUser,
      role: "user" as const,
      permissions: ["memory"],
    };
    const items = buildNavSections(user).flatMap((section) => section.items);

    expect(items.map(({ key, path }) => [key, path])).toEqual([
      ["chat", "/chat"],
      ["personalization", "/personalization/memory"],
    ]);
  });

  it("appends extension nav items with locale label resolution", () => {
    const sections = buildNavSections(adminUser, {
      mobileEnabled: false,
      locale: "zh-CN",
      extensionNavItems: [
        {
          key: "ext:board",
          path: "/board",
          label: "Board",
          labels: { zh: "看板", en: "Board" },
          icon: "kanban",
          group: "top",
          full_page: false,
        },
        {
          key: "ext:ops",
          path: "/ops",
          label: "Ops",
          group: "control",
          full_page: true,
        },
      ],
    });
    const topItem = sections[0]?.items.find((i) => i.key === "ext:board");
    expect(topItem).toBeDefined();
    expect(topItem?.path).toBe("/ext/board");
    expect(topItem?.fullPage).toBe(false);
    expect(navItemLabel(topItem!, (k) => k)).toBe("看板");

    const controlSection = sections.find((s) => s.id === "control");
    const opsItem = controlSection?.items.find((i) => i.key === "ext:ops");
    expect(opsItem?.path).toBe("/ops");
    expect(opsItem?.fullPage).toBe(true);
    expect(navItemLabel(opsItem!, (k) => k)).toBe("Ops");
  });
});
