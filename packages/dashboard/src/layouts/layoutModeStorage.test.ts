import { afterEach, describe, expect, it } from "vitest";
import {
  LAYOUT_MODE_KEY,
  MINIMAL_NAV_PANE_KEY,
  MINIMAL_NEW_UI_PREVIEW_KEY,
  loadLayoutMode,
  loadMinimalNavPane,
  loadMinimalNewUiPreview,
  saveLayoutMode,
  saveMinimalNavPane,
  saveMinimalNewUiPreview,
} from "../../src/layouts/layoutModeStorage";

describe("layoutModeStorage", () => {
  afterEach(() => {
    localStorage.removeItem(LAYOUT_MODE_KEY);
    localStorage.removeItem(MINIMAL_NAV_PANE_KEY);
    localStorage.removeItem(MINIMAL_NEW_UI_PREVIEW_KEY);
  });

  it("defaults to classic layout and records pane", () => {
    expect(loadLayoutMode()).toBe("classic");
    expect(loadMinimalNavPane()).toBe("records");
    expect(loadMinimalNewUiPreview()).toBe(false);
  });

  it("persists layout mode, minimal pane, and new UI preview flag", () => {
    saveLayoutMode("minimal");
    saveMinimalNavPane("settings");
    saveMinimalNewUiPreview(true);
    expect(loadLayoutMode()).toBe("minimal");
    expect(loadMinimalNavPane()).toBe("settings");
    expect(loadMinimalNewUiPreview()).toBe(true);
  });

  it("migrates briefly-shipped chat/nav aliases", () => {
    localStorage.setItem(MINIMAL_NAV_PANE_KEY, "chat");
    expect(loadMinimalNavPane()).toBe("records");
    localStorage.setItem(MINIMAL_NAV_PANE_KEY, "nav");
    expect(loadMinimalNavPane()).toBe("settings");
  });

  it("ignores invalid stored values", () => {
    localStorage.setItem(LAYOUT_MODE_KEY, "weird");
    localStorage.setItem(MINIMAL_NAV_PANE_KEY, "other");
    expect(loadLayoutMode()).toBe("classic");
    expect(loadMinimalNavPane()).toBe("records");
  });
});
