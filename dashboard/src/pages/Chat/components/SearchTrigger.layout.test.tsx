import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import SearchTriggerButton from "../../../components/GlobalSearch/SearchTriggerButton";
import {
  isGlobalSearchOpen,
  closeGlobalSearch,
} from "../../../components/GlobalSearch/globalSearchSession";

vi.mock("../../../utils/railShortcuts", async (importOriginal) => {
  const actual = await importOriginal<
    typeof import("../../../utils/railShortcuts")
  >();
  return { ...actual, isMacPlatform: () => true };
});

describe("sidebar search entry", () => {
  it("opens the shared search panel from the classic or compact trigger", async () => {
    closeGlobalSearch();
    render(<SearchTriggerButton />);
    const trigger = screen.getByRole("button", { name: "打开全局搜索" });
    expect(trigger).toHaveTextContent("搜索会话或文件");
    trigger.click();
    expect(isGlobalSearchOpen()).toBe(true);
    closeGlobalSearch();
  });
});
