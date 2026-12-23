import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import styles from "../index.module.less";
import { isMacPlatform } from "../../../utils/railShortcuts";
import SearchTriggerButton from "../../../components/GlobalSearch/SearchTriggerButton";
import {
  isGlobalSearchOpen,
  closeGlobalSearch,
} from "../../../components/GlobalSearch/globalSearchSession";

vi.mock("../../../utils/railShortcuts", async (importOriginal) => {
  const actual = await importOriginal<
    typeof import("../../../utils/railShortcuts")
  >();
  return { ...actual, isMacPlatform: vi.fn() };
});

describe("sidebar search entry", () => {
  it.each([
    { mac: true, shortcut: "⌘K" },
    { mac: false, shortcut: "Ctrl+K" },
  ])(
    "keeps the muted label and $shortcut inside the same search box",
    ({ mac, shortcut }) => {
      vi.mocked(isMacPlatform).mockReturnValue(mac);
      closeGlobalSearch();
      render(<SearchTriggerButton />);
      const trigger = screen.getByRole("button", { name: "打开全局搜索" });
      const label = screen.getByText("搜索会话或文件");
      const key = screen.getByText(shortcut);
      expect(label).toHaveClass(styles.sessionSearchLabel);
      expect(key).toHaveClass(styles.sessionSearchShortcut);
      expect(key).toHaveAttribute("aria-hidden", "true");
      expect(label.parentElement).toBe(key.parentElement);
      expect(label.parentElement).toHaveClass(
        styles.sessionSearchInput,
        styles.sessionSearchTrigger,
      );
      expect(trigger).toContainElement(label);
      trigger.click();
      expect(isGlobalSearchOpen()).toBe(true);
      closeGlobalSearch();
    },
  );
});
