import { afterEach, describe, expect, it } from "vitest";
import {
  LAYOUT_MODE_KEY,
  loadLayoutMode,
  saveLayoutMode,
} from "@/layouts/layoutModeStorage";

describe("layoutModeStorage", () => {
  afterEach(() => {
    localStorage.removeItem(LAYOUT_MODE_KEY);
  });

  it("defaults to classic layout", () => {
    expect(loadLayoutMode()).toBe("classic");
  });

  it("persists classic and project layout modes", () => {
    saveLayoutMode("project");
    expect(loadLayoutMode()).toBe("project");
    saveLayoutMode("classic");
    expect(loadLayoutMode()).toBe("classic");
  });

  it("migrates legacy minimal mode to project", () => {
    localStorage.setItem(LAYOUT_MODE_KEY, "minimal");
    expect(loadLayoutMode()).toBe("project");
    expect(localStorage.getItem(LAYOUT_MODE_KEY)).toBe("project");
  });

  it("ignores invalid stored values", () => {
    localStorage.setItem(LAYOUT_MODE_KEY, "weird");
    expect(loadLayoutMode()).toBe("classic");
  });
});
